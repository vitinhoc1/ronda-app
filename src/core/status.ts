// Símbolos de status ao lado do nome do paciente (como no sistema do hospital).
// Marcação manual do médico + detecção a partir do que já está registrado (prescrição do dia,
// pendências solicitadas ou concluídas no dia). Nada é inferido de texto livre fora disso.
import type { Admission, ISODate, Prescription, StatusFlag } from './types';
import { toISODate } from './util';

export interface StatusDef { flag: StatusFlag; icon: string; label: string; /** vale só para o dia (false = fica até ser removido) */ daily: boolean }

export const STATUS_DEFS: StatusDef[] = [
  { flag: 'prescricao', icon: '💊', label: 'Prescrição do dia feita', daily: true },
  { flag: 'labs', icon: '🧪', label: 'Exames laboratoriais solicitados', daily: true },
  { flag: 'imagem', icon: '🩻', label: 'Exame de imagem solicitado', daily: true },
  { flag: 'endoscopia', icon: '🔦', label: 'EDA / colonoscopia solicitada', daily: true },
  { flag: 'interconsulta', icon: '🧑‍🧒', label: 'Interconsulta solicitada', daily: true },
  { flag: 'transfusao', icon: '🩸', label: 'Transfusão prescrita', daily: true },
  { flag: 'alta', icon: '❌', label: 'Alta', daily: true },
  { flag: 'cross', icon: '©️', label: 'Inserido na regulação CROSS', daily: false },
];
export const STATUS_BY_FLAG = new Map(STATUS_DEFS.map((d) => [d.flag, d]));

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** Ordem importa: endoscopia antes de imagem (EDA não é imagem radiológica); prescrição por último. */
const TASK_RULES: [StatusFlag, RegExp][] = [
  ['transfusao', /TRANSFUS|HEMOTRANSF|CONCENTRADO DE (HEMACIAS|PLAQUETAS)|PLASMA FRESCO|CRIOPRECIPITADO/],
  ['cross', /\bCROSS?(AR|ADO|ADA)?\b|\bREGULACAO\b(?! GLIC)|\bREGULAR VAGA\b/],
  ['alta', /^ALTA\b|\b(DAR|DADA|DE|RECEBE|RECEBEU|SUMARIO DE|RELATORIO DE|ORIENTACOES DE) ALTA\b/],
  ['endoscopia', /\b(EDA|ENDOSCOPIA|COLONO|COLONOSCOPIA|CPRE|RETOSSIGMOIDOSCOPIA|ECOENDOSCOPIA|ENTEROSCOPIA)\b/],
  ['interconsulta', /PARECER|INTERCONSULTA|\bIC\b|AVALIACAO (DA|DO|DE|COM)\b|SOLICITAR (A )?(CARDIO|NEFRO|NEURO|VASCULAR|CLINICA|INFECTO|UROLOGIA|GINECO|HEMATO|PNEUMO|ORTOPEDIA|PSIQUIATRIA)/],
  ['imagem', /\b(TC|TCS|TOMOGRAFIA|ANGIOTC|USG|US|ULTRASSOM|ULTRASSONOGRAFIA|ECOGRAFIA|RX|RAIO[ -]?X|RADIOGRAFIA|RM|RNM|RESSONANCIA|COLANGIORRESSONANCIA|DOPPLER|ECOCARDIOGRAMA|ECOCARDIO|CINTILOGRAFIA|ARTERIOGRAFIA|PET)\b/],
  ['labs', /\b(HEMOGRAMA|LABORATORI\w*|EXAMES LAB\w*|LABS?|BIOQUIMICA|ELETROLITOS|FUNCAO RENAL|FUNCAO HEPATICA|PCR|GASOMETRIA|COAGULOGRAMA|CULTURAS?|HEMOCULTURAS?|UROCULTURA|LACTATO|AMILASE|LIPASE|TROPONINA|CREATININA|UREIA|ALBUMINA|MARCADORES|CEA|CA ?19-?9|TAP|TTPA|INR|RNI)\b/],
  ['prescricao', /PRESCRI|PRESCREV|\bRX DO DIA\b/],
];
/** Alta não confirmada: "previsão de alta" etc. não acende ❌. */
const ALTA_NOT_DONE = /PREVISA|PROVAVEL|PROGRAMA|PLANEJA|POSSIVEL|AVALIAR ALTA/;
/** Só acendem quando a pendência é concluída (solicitar não basta). */
const DONE_ONLY = new Set<StatusFlag>(['prescricao', 'alta']);

/** Classifica o texto de uma pendência/item (primeira regra que casar). */
export function flagFromText(text: string): StatusFlag | undefined {
  const t = norm(text);
  const f = TASK_RULES.find(([flag, re]) => re.test(t) && !(flag === 'alta' && ALTA_NOT_DONE.test(t)))?.[0];
  return f;
}

const RX_TRANSFUSION = /TRANSFUS|HEMOTRANSF|CONCENTRADO DE (HEMACIAS|PLAQUETAS)|\bCH\b.*\bUI?\b|PLASMA FRESCO|CRIOPRECIPITADO/;

export interface StatusInfo { flag: StatusFlag; icon: string; label: string; manual: boolean; auto?: string }

/**
 * Símbolos ativos na data:
 * - manual: marcados pelo médico (diários só valem na data marcada; CROSS vale até ser removido);
 * - prescrição: há prescrição importada com a data;
 * - transfusão: item da prescrição do dia com hemocomponente;
 * - pendências: em "solicitado" (exames, pareceres, CROSS) ou concluídas na data (inclui prescrição e alta).
 */
export function statusOf(a: Admission, date: ISODate, prescriptions: Prescription[] = []): StatusInfo[] {
  const manual = new Set((a.statusMarks ?? []).filter((m) => (STATUS_BY_FLAG.get(m.flag)?.daily ? m.date === date : m.date <= date)).map((m) => m.flag));
  const auto = new Map<StatusFlag, string>();
  const rx = prescriptions.find((p) => p.date === date);
  if (rx) {
    auto.set('prescricao', 'prescrição importada');
    if (rx.items.some((i) => RX_TRANSFUSION.test(norm(i.text)))) auto.set('transfusao', 'item na prescrição do dia');
  }
  for (const t of a.tasks) {
    if (t.deletedAt) continue;
    const f = flagFromText(t.text);
    if (!f || auto.has(f)) continue;
    if (t.state === 'requested' && !DONE_ONLY.has(f)) auto.set(f, `pendência solicitada: ${t.text}`);
    else if (t.state === 'done' && t.doneAt) {
      const d = toISODate(new Date(t.doneAt));
      const valid = STATUS_BY_FLAG.get(f)?.daily ? d === date : d <= date;
      if (valid) auto.set(f, `pendência concluída: ${t.text}`);
    }
  }
  if (a.status === 'discharged') auto.set('alta', 'internação encerrada por alta');
  return STATUS_DEFS.filter((d) => manual.has(d.flag) || auto.has(d.flag)).map((d) => ({ flag: d.flag, icon: d.icon, label: d.label, manual: manual.has(d.flag), auto: auto.get(d.flag) }));
}

/** Alterna a marcação manual (diária na data; CROSS a partir da data até ser desmarcado). */
export function toggleMark(a: Admission, flag: StatusFlag, date: ISODate): void {
  const daily = STATUS_BY_FLAG.get(flag)?.daily ?? true;
  const list = a.statusMarks ?? [];
  const has = list.some((m) => m.flag === flag && (daily ? m.date === date : true));
  a.statusMarks = has
    ? list.filter((m) => !(m.flag === flag && (daily ? m.date === date : true)))
    : [...list, { flag, date, at: new Date().toISOString() }];
}

export function statusIcons(a: Admission, date: ISODate, prescriptions: Prescription[] = []): string {
  return statusOf(a, date, prescriptions).map((s) => s.icon).join('');
}
