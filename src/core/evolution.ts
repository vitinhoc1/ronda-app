// Geração de textos (evolução, prontuário, passagem de plantão) a partir dos
// dados confirmados. Só usa o que está registrado; campos vazios ficam vazios.

import { txHandoffLine, txLine } from './transfusion';
import { formatOutput, outputOn } from './outputs';
import type { Admission, ImagingReport, ISODate, LabResult, Patient, Prescription, Sector, Settings, VitalSigns } from './types';
import { statusIcons } from './status';
import { bedLabel } from './beds';
import { formatLabLine, formatSelectedDates, currentLabs, lineItems, abnormality } from './labs/format';
import { formatImagingHeader } from './imaging';
import { formatVitals } from './prontuario';
import { latestVitalBatch, vitalsBlock } from './vitals';
import { openTasks } from './tasks';
import { deviceDayInfo, devicesToReview } from './devices';
import { deltaAlerts } from './labs/delta';
import { foldSameLength } from './labs/parse';
import { addDays, ageFrom, daysBetween, dihDay, fmtBR, poDay, poLabel, upper } from './util';

export interface EvolutionDraftInput {
  date: ISODate;
  evolucao: string;
  sinaisVitais?: VitalSigns;
  exameFisico: string;
  condutas: string;
  labDates: ISODate[];
  imagingIds: string[];
  procedureIds: string[];
  includeTasks: boolean;
}

export interface Ctx {
  patient: Patient;
  admission: Admission;
  labs: LabResult[];
  imaging: ImagingReport[];
  sectors: Sector[];
  dihAs: 0 | 1;
  /** Para os símbolos de status (💊 etc.). */
  prescriptions?: Prescription[];
  /** Dias para reavaliar a retirada de cada tipo de dispositivo (Ajustes). */
  deviceReview?: Settings['deviceReview'];
}

/** "SVD D5 (REAVALIAR)" de cada dispositivo em uso (para a passagem de plantão). */
function deviceDayList(c: Ctx, ref: ISODate): string[] {
  const review = new Set(devicesToReview(c.admission, ref, c.deviceReview).map((x) => x.d.id));
  return c.admission.devices.filter((d) => !d.removedAt).map((d) => {
    const i = deviceDayInfo(d, ref, c.deviceReview);
    return `${upper([d.kind, d.site].filter(Boolean).join(' '))}${i.label ? ` ${i.label}` : ''}${review.has(d.id) ? ' (REAVALIAR RETIRADA)' : ''}`;
  });
}

export function ageText(p: Patient, ref: ISODate): string {
  const a = ageFrom(p.birthDate, ref, p.age);
  return a === undefined ? '' : `${a} ANOS`;
}

export function procedureLines(a: Admission, ref: ISODate, ids?: string[]): string[] {
  return a.procedures
    .filter((p) => (ids ? ids.includes(p.id) : p.showInEvolution) && p.status !== 'cancelado')
    .sort((x, y) => (x.date ?? '') < (y.date ?? '') ? -1 : 1)
    .map((p) => {
      const d = p.date ? ` (${fmtBR(p.date)})` : '';
      if (p.status === 'programado' || p.status === 'adiado') return `- ${upper(p.name)}${d} – ${upper(p.status)}`;
      const po = poDay(p.date, ref);
      return `- ${upper(p.name)}${d}${po !== undefined ? ` – ${poLabel(po)}` : ''}`;
    });
}

export function antibioticLines(a: Admission, ref: ISODate): string[] {
  return a.antibiotics
    .filter((x) => x.active)
    .map((x) => {
      const day = x.start ? daysBetween(x.start, ref) + 1 : undefined;
      const parts = [upper(x.drug)];
      if (x.start) parts.push(`(INÍCIO ${fmtBR(x.start)}${day && day > 0 ? ` – D${day}` : ''}${x.plannedDays ? `/${x.plannedDays}` : ''})`);
      return `- ${parts.join(' ')}`;
    });
}

/** Dispositivos em uso; com `ref`, acrescenta o débito registrado naquele dia (aba Débitos). */
export function deviceLines(a: Admission, ref?: ISODate): string[] {
  return a.devices
    .filter((d) => !d.removedAt)
    .map((d) => {
      const r = ref ? outputOn(a, d.id, ref) : undefined;
      const deb = r && formatOutput(r) ? ` – DÉBITO ${fmtBR(ref)}: ${formatOutput(r)}` : '';
      const day = ref ? deviceDayInfo(d, ref).label : '';
      return `- ${upper([d.kind, d.site].filter(Boolean).join(' '))}${d.insertedAt ? ` (${fmtBR(d.insertedAt)}${day ? ` – ${day}` : ''})` : ''}${d.notes ? ` – ${upper(d.notes)}` : ''}${deb}`;
    });
}

function joinLines(l: string[]): string {
  return l.join('\n');
}

export function identificationLine(c: Ctx, ref: ISODate): string {
  const p = c.patient;
  const parts = [upper(p.name), ageText(p, ref), p.sex === 'M' ? 'MASCULINO' : p.sex === 'F' ? 'FEMININO' : '', upper(bedLabel(c.admission.bedKey, c.sectors, c.admission.bedRaw))];
  if (c.admission.atendimento) parts.push(`ATEND. ${c.admission.atendimento}`);
  if (p.prontuario) parts.push(`PRONT. ${p.prontuario}`);
  return parts.filter(Boolean).join(', ');
}

export function dihLine(c: Ctx, ref: ISODate): string {
  const d = dihDay(c.admission.admitDate, ref, c.dihAs);
  if (!c.admission.admitDate) return '';
  return `${d !== undefined ? `${d}º DIH` : ''} (INTERNAÇÃO EM ${fmtBR(c.admission.admitDate)})`.trim();
}

export function diagnosesText(a: Admission): string {
  const c = a.clinical;
  const l: string[] = [];
  if (c.diagnosisMain) l.push(`- ${upper(c.diagnosisMain)}`);
  if (c.diagnosesSecondary) c.diagnosesSecondary.split('\n').filter(Boolean).forEach((x) => l.push(`- ${upper(x.replace(/^[-•]\s*/, ''))}`));
  if (c.complications) l.push(`- COMPLICAÇÕES: ${upper(c.complications)}`);
  if (c.investigating) l.push(`- EM INVESTIGAÇÃO: ${upper(c.investigating)}`);
  return joinLines(l);
}

export function imagingText(list: ImagingReport[]): string {
  return [...list]
    .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? -1 : 1))
    .map((r) => `${formatImagingHeader(r.title, r.date)}\n${upper(r.summary)}`)
    .join('\n\n');
}

export function buildEvolution(c: Ctx, input: EvolutionDraftInput, opts: { uppercase: boolean } = { uppercase: true }): string {
  const a = c.admission;
  const ref = input.date;
  const cl = a.clinical;
  const U = (s: string | undefined) => (opts.uppercase ? upper(s ?? '') : s ?? '').trim();
  const sec = (title: string, body: string) => `${title}:\n${body.trim()}`;
  const labs = formatSelectedDates(c.labs, input.labDates);
  const imaging = imagingText(c.imaging.filter((r) => input.imagingIds.includes(r.id)));
  const tasks = input.includeTasks ? openTasks(a.tasks).map((t) => `- ${U(t.text)}${t.state === 'requested' ? ' (SOLICITADO)' : ''}`).join('\n') : '';

  return [
    'CIRURGIA GERAL – EVOLUÇÃO DIURNA',
    `DATA: ${fmtBR(ref)}`,
    '',
    sec('IDENTIFICAÇÃO', identificationLine(c, ref)),
    sec('DIA DE INTERNAÇÃO HOSPITALAR', dihLine(c, ref)),
    sec('HIPÓTESES DIAGNÓSTICAS', diagnosesText(a)),
    sec('ANTECEDENTES PESSOAIS', U([cl.comorbidities, cl.surgicalHistory ? `ANTECEDENTES CIRÚRGICOS: ${cl.surgicalHistory}` : '', cl.habits].filter(Boolean).join('\n'))),
    sec('MEDICAÇÕES DE USO CONTÍNUO', U(cl.meds)),
    sec('ALERGIAS', U(cl.allergies)),
    sec('HISTÓRIA DA MOLÉSTIA ATUAL', U(cl.hpma)),
    sec('PROCEDIMENTOS CIRÚRGICOS', procedureLines(a, ref, input.procedureIds).join('\n')),
    sec('ANTIBIOTICOTERAPIA', antibioticLines(a, ref).join('\n')),
    sec('DISPOSITIVOS', deviceLines(a, ref).join('\n')),
    sec('EVOLUÇÃO', U(input.evolucao)),
    sec('SINAIS VITAIS', formatVitals(input.sinaisVitais)),
    sec('EXAME FÍSICO', U(input.exameFisico)),
    sec('EXAMES LABORATORIAIS', [labs, txLine(a.transfusions, addDays(ref, -7), ref)].filter(Boolean).join('\n')),
    sec('EXAMES COMPLEMENTARES', imaging),
    sec('CONDUTAS', U(input.condutas)),
    sec('PENDÊNCIAS', tasks),
  ].join('\n\n');
}

/** Prontuário estruturado completo (aba Prontuário → copiar). */
export function buildRecordText(c: Ctx, ref: ISODate, labDate?: ISODate): string {
  const a = c.admission;
  const cl = a.clinical;
  const lastEvo = [...a.evolutions].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const lastCd = lastConduct(a);
  const ex = [...a.physicalExams].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const v = [...a.vitals].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const cur = labDate ? { date: labDate } : currentLabs(c.labs, ref);
  const out = [
    `IDENTIFICAÇÃO: ${identificationLine(c, ref)}`,
    `DIH: ${dihLine(c, ref)}`,
    `HD:\n${diagnosesText(a)}`,
    `HPMA:\n${upper(cl.hpma ?? '')}`,
    `AP:\n${upper([cl.comorbidities, cl.surgicalHistory && `ANTECEDENTES CIRÚRGICOS: ${cl.surgicalHistory}`, cl.previousAdmissions && `INTERNAÇÕES ANTERIORES: ${cl.previousAdmissions}`, cl.meds && `MUC: ${cl.meds}`, cl.allergies && `ALERGIAS: ${cl.allergies}`, cl.habits, cl.familyHistory && `AF: ${cl.familyHistory}`].filter(Boolean).join('\n'))}`,
    `PROCEDIMENTOS CIRÚRGICOS:\n${procedureLines(a, ref, a.procedures.map((p) => p.id)).join('\n')}`,
    `ANTIBIOTICOTERAPIA:\n${antibioticLines(a, ref).join('\n')}`,
    `DISPOSITIVOS:\n${deviceLines(a, ref).join('\n')}`,
    `SINAIS VITAIS${v ? ` (${fmtBR(v.date)})` : ''}: ${formatVitals(v)}${a.vitalSeries?.length ? `\n${vitalsBlock(latestVitalBatch(a.vitalSeries))}` : ''}`,
    `EXAME FÍSICO${ex ? ` (${fmtBR(ex.date)})` : ''}:\n${ex ? physicalExamText(ex) : ''}`,
    `EVOLUÇÃO${lastEvo ? ` (${fmtBR(lastEvo.date)})` : ''}:\n${lastEvo ? lastEvo.sections?.evolucao ?? '' : 'AINDA NÃO REGISTRADA'}`,
    `EXAMES LABORATORIAIS:\n${[cur.date ? formatLabLine(c.labs, cur.date) : '', txLine(a.transfusions, addDays(ref, -7), ref)].filter(Boolean).join('\n')}`,
    `EXAMES COMPLEMENTARES:\n${imagingText(c.imaging)}`,
    `ÚLTIMA CONDUTA${lastCd ? ` (${fmtBR(lastCd.date)})` : ''}:\n${upper(lastCd?.text ?? '')}`,
    `PENDÊNCIAS:\n${openTasks(a.tasks).map((t) => `- ${upper(t.text)}${t.state === 'requested' ? ' (SOLICITADO)' : ''}`).join('\n')}`,
  ];
  return out.join('\n\n');
}

export function physicalExamText(e: { geral?: string; neuro?: string; cardio?: string; resp?: string; abdome?: string; ferida?: string; extremidades?: string; outros?: string }): string {
  const parts: [string, string | undefined][] = [
    ['GERAL', e.geral], ['NEURO', e.neuro], ['ACV', e.cardio], ['AR', e.resp], ['ABDOME', e.abdome],
    ['FO', e.ferida], ['EXTREMIDADES', e.extremidades], ['OUTROS', e.outros],
  ];
  return parts.filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${upper(v!.trim())}`).join('\n');
}

export function lastConduct(a: Admission) {
  return [...a.conducts].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
}

/** Passagem de plantão, na sequência física dos leitos. */
export function buildHandoff(items: Ctx[], ref: ISODate): string {
  const blocks = items.map((c) => {
    const a = c.admission;
    const p = c.patient;
    const procs = a.procedures.filter((x) => x.status === 'realizado');
    const lastProc = procs.sort((x, y) => ((x.date ?? '') < (y.date ?? '') ? 1 : -1))[0];
    const po = lastProc ? poDay(lastProc.date, ref) : undefined;
    const cur = currentLabs(c.labs, ref);
    const altered = lineItems(cur.results).filter((i) => abnormality(i.r)).map((i) => i.text);
    const lastEvo = [...a.evolutions].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
    const lastCd = lastConduct(a);
    const lines = [
      `${statusIcons(a, ref, c.prescriptions) ? statusIcons(a, ref, c.prescriptions) + ' ' : ''}${upper(bedLabel(a.bedKey, c.sectors, a.bedRaw))} – ${upper(p.name)}${ageText(p, ref) ? `, ${ageText(p, ref)}` : ''}`,
      a.clinical.diagnosisMain ? `HD: ${upper(a.clinical.diagnosisMain)}` : '',
      lastProc ? `PROCEDIMENTO: ${upper(lastProc.name)}${lastProc.date ? ` (${fmtBR(lastProc.date)})` : ''}${po !== undefined ? ` – ${poLabel(po)}` : ''}` : '',
      deviceDayList(c, ref).length ? `DISPOSITIVOS: ${deviceDayList(c, ref).join('; ')}` : '',
      lastEvo?.sections?.evolucao ? `ESTADO (${fmtBR(lastEvo.date)}): ${upper(lastEvo.sections.evolucao).slice(0, 280)}` : '',
      altered.length ? `LABS ALTERADOS (${fmtBR(cur.date)}): ${altered.join(' | ')}` : '',
      txHandoffLine(a.transfusions, c.labs, ref),
      lastCd ? `CONDUTA (${fmtBR(lastCd.date)}): ${upper(lastCd.text).slice(0, 280)}` : '',
      openTasks(a.tasks).length ? `PENDÊNCIAS: ${openTasks(a.tasks).map((t) => upper(t.text) + (t.state === 'requested' ? ' (SOLICITADO)' : '')).join('; ')}` : '',
    ];
    return lines.filter(Boolean).join('\n');
  });
  return [`PASSAGEM DE PLANTÃO – CIRURGIA GERAL – ${fmtBR(ref)}`, ...blocks].join('\n\n');
}

/** Iniciais do nome ("MARIA FICTÍCIA DE SOUZA" → "M.F.S."), sem partículas. */
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter((w) => !/^(D[AEO]S?|E)$/i.test(w)).map((w) => `${w[0].toUpperCase()}.`).join('');
}

/** Remove do texto livre o que identifica o paciente: palavras do nome, números de atendimento/prontuário e outros números longos. */
export function deidentify(text: string, p: Patient, a: Admission): string {
  const F = (x: string) => foldSameLength(x.toUpperCase());
  let out = text;
  const words = p.name.split(/\s+/).filter((w) => w.length >= 3 && !/^(D[AEO]S?)$/i.test(w));
  for (const w of words) {
    const re = new RegExp(`(^|[^A-Z0-9])(${F(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Z0-9])`, 'g');
    const f = F(out);
    let m: RegExpExecArray | null;
    let acc = out;
    while ((m = re.exec(f))) { const i = m.index + m[1].length; acc = acc.slice(0, i) + '\u0000'.repeat(m[2].length) + acc.slice(i + m[2].length); }
    out = acc;
  }
  out = out.replace(/\u0000+/g, '***');
  for (const n of [a.atendimento, p.prontuario].filter(Boolean) as string[]) out = out.split(n).join('***');
  return out.replace(/\b\d{6,}\b/g, '***');
}

/**
 * Passagem de plantão para o grupo da equipe (WhatsApp): sem nome, atendimento, prontuário ou
 * data de nascimento — leito, iniciais e idade. Formatação do WhatsApp (*negrito*).
 */
export function buildHandoffShare(items: Ctx[], ref: ISODate): string {
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, '')}…` : t);
  const blocks = items.map((c) => {
    const a = c.admission;
    const p = c.patient;
    const clean = (t: string) => deidentify(upper(t).replace(/\s*\n\s*/g, ' '), p, a);
    const procs = a.procedures.filter((x) => x.status === 'realizado');
    const lastProc = procs.sort((x, y) => ((x.date ?? '') < (y.date ?? '') ? 1 : -1))[0];
    const po = lastProc ? poDay(lastProc.date, ref) : undefined;
    const cur = currentLabs(c.labs, ref);
    const altered = lineItems(cur.results).filter((i) => abnormality(i.r)).map((i) => i.text);
    const deltas = deltaAlerts(c.labs).filter((d) => d.cur.collectedDate >= addDays(ref, -1)).map((d) => d.text);
    const lastCd = lastConduct(a);
    const bed = upper(bedLabel(a.bedKey, c.sectors, a.bedRaw));
    const tasks = openTasks(a.tasks);
    const lines = [
      `*${bed}* – ${initials(p.name)}${ageText(p, ref) ? `, ${ageText(p, ref)}` : ''}`,
      a.clinical.diagnosisMain ? `HD: ${cut(clean(a.clinical.diagnosisMain), 200)}` : '',
      lastProc ? `PO: ${cut(clean(lastProc.name), 120)}${po !== undefined ? ` – ${poLabel(po)}` : ''}` : '',
      deviceDayList(c, ref).length ? `DISP: ${deviceDayList(c, ref).join('; ')}` : '',
      altered.length ? `LABS (${fmtBR(cur.date).slice(0, 5)}): ${altered.join(' | ')}` : '',
      deltas.length ? `⚠️ VARIAÇÃO: ${deltas.join('; ')}` : '',
      txHandoffLine(a.transfusions, c.labs, ref),
      lastCd ? `CD: ${cut(clean(lastCd.text), 240)}` : '',
      tasks.length ? `PENDÊNCIAS: ${tasks.map((t) => clean(t.text) + (t.dueAt ? ` (ATÉ ${t.dueAt.slice(11, 16)})` : '') + (t.state === 'requested' ? ' (SOLICITADO)' : '')).join('; ')}` : '',
    ];
    return lines.filter(Boolean).join('\n');
  });
  return [`*PASSAGEM DE PLANTÃO – ${fmtBR(ref)}*`, '_Sem identificação completa: leito, iniciais e idade._', ...blocks].join('\n\n');
}

// ---------- Texto: maiúsculas, abreviações, correções ----------

const COMMON_FIXES: [RegExp, string][] = [
  [/\bflatus\b/gi, 'flatos'], [/\bcolecistecomia\b/gi, 'colecistectomia'], [/\blaparatomia\b/gi, 'laparotomia'],
  [/\bapendicetomia\b/gi, 'apendicectomia'], [/\bhemodinamicamnete\b/gi, 'hemodinamicamente'],
  [/\bantibiotico(s?)\b/gi, 'antibiótico$1'], [/\bsecrecao\b/gi, 'secreção'], [/\bevolucao\b/gi, 'evolução'],
  [/\bdescompressao\b/gi, 'descompressão'], [/\bpos[- ]?operatorio\b/gi, 'pós-operatório'], [/\babdomem\b/gi, 'abdome'],
  [/\bperistalse\b/gi, 'peristalse'], [/\bdeiscencia\b/gi, 'deiscência'], [/\bcolecao\b/gi, 'coleção'],
  [/\bhiperemia\b/gi, 'hiperemia'], [/\bnauseas\b/gi, 'náuseas'], [/\bvomitos\b/gi, 'vômitos'], [/\bdieta zero\b/gi, 'dieta zero'],
  [/\b(\d+)\s*o\s*po\b/gi, '$1º PO'],
];

export function applyAbbreviations(text: string, abbr: { from: string; to: string }[]): string {
  let out = text;
  for (const { from, to } of abbr) {
    if (!from.trim()) continue;
    const re = new RegExp(`\\b${from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    out = out.replace(re, to);
  }
  return out;
}

export function correctText(text: string): string {
  let out = text;
  for (const [re, rep] of COMMON_FIXES) out = out.replace(re, rep);
  return out.replace(/ {2,}/g, ' ').replace(/\s+([,.;:])/g, '$1');
}
