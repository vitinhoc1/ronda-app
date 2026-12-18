// Interpretação de prontuário/evoluções colados do MeV (texto, PDF ou OCR).
// Distribui o conteúdo nos campos; nada é inventado: campos ausentes ficam vazios.

import type { ISODate, VitalSigns } from './types';
import { stripHtml, foldSameLength } from './labs/parse';
import { parseBRDate } from './util';

export type SectionKey =
  | 'identificacao' | 'dih' | 'hd' | 'ap' | 'meds' | 'alergias' | 'hpma' | 'procedimentos' | 'atb'
  | 'dispositivos' | 'evolucao' | 'sinaisVitais' | 'exameFisico' | 'labs' | 'complementares'
  | 'condutas' | 'pendencias' | 'cirurgicos' | 'habitos' | 'familiares' | 'interconsultas';

const HEADERS: [RegExp, SectionKey][] = [
  [/^IDENTIFICA[CÇ][AÃ]O|^ID\b/, 'identificacao'],
  [/^DIH\b|^DIA DE INTERNA[CÇ][AÃ]O|^DATA DE INTERNA[CÇ][AÃ]O|^D\.?I\.?H\.?\b/, 'dih'],
  [/^HD\b|^H\.D\.|^HIP[OÓ]TESES? DIAGN[OÓ]STICAS?|^DIAGN[OÓ]STICOS?\b/, 'hd'],
  [/^AP\b|^A\.P\.|^ANTECEDENTES PESSOAIS|^COMORBIDADES|^DPE?\b|^DOEN[CÇ]AS (PR[EÉ]VIAS|PR[EÉ]-?EXISTENTES|DE BASE)|^PATOLOGIAS (PR[EÉ]VIAS|DE BASE)|^ANTECEDENTES(?! (CIR|FAM))\b/, 'ap'],
  [/^ANTECEDENTES CIR[UÚ]RGICOS|^AC\b|^CIRURGIAS PR[EÉ]VIAS/, 'cirurgicos'],
  [/^ANTECEDENTES FAMILIARES|^AF\b/, 'familiares'],
  [/^H[AÁ]BITOS( E V[IÍ]CIOS)?|^HV\b|^TABAGISMO|^ETILISMO/, 'habitos'],
  [/^MEU\b|^MUC\b|^MUD\b|^MEDICA[CÇ][OÕ]ES (DE USO CONT[IÍ]NUO|EM USO|DOMICILIARES)|^MEDICAMENTOS EM USO|^USO CONT[IÍ]NUO/, 'meds'],
  [/^ALERGIAS?\b/, 'alergias'],
  [/^HPMA\b|^HMA\b|^HDA\b|^H\.D\.A\.|^H\.?M\.?A\.?\b|^HIST[OÓ]RIA (PREGRESSA )?DA MOL[EÉ]STIA ATUAL|^HIST[OÓ]RIA CL[IÍ]NICA|^QP\b|^QUEIXA PRINCIPAL/, 'hpma'],
  [/^PROCEDIMENTOS?( CIR[UÚ]RGICOS?)?\b|^CIRURGIAS?( REALIZADAS?)?\b|^PO\b/, 'procedimentos'],
  [/^ATB\b|^ANTIBI[OÓ]TICO(TERAPIA|S)?/, 'atb'],
  [/^DISPOSITIVOS?\b|^DRENOS?\b|^ACESSOS?\b/, 'dispositivos'],
  [/^EVOLU[CÇ][AÃ]O\b(?!.*(DIURNA|NOTURNA|M[EÉ]DICA))|^S\b|^SUBJETIVO/, 'evolucao'],
  [/^SSVV|^SINAIS VITAIS|^SV\b|^DADOS VITAIS|^CONTROLES?\b/, 'sinaisVitais'],
  [/^EF\b|^E\.F\.|^(AO )?EXAME F[IÍ]SICO|^O\b|^OBJETIVO/, 'exameFisico'],
  [/^LABS?\b|^LABORAT[OÓ]RIO|^EXAMES LABORATORIAIS|^EXAMES DE LABORAT/, 'labs'],
  [/^EXAMES COMPLEMENTARES|^EXAMES DE IMAGEM|^IMAGEM|^COMPLEMENTARES/, 'complementares'],
  [/^(CD|CONDUTAS?) (POR|COM|SEGUNDO|CONFORME)\b[^:]{0,60}(?=:|$)|^(CD|CONDUTAS?)( (ORIENTADA|DISCUTIDA|DEFINIDA|PROPOSTA|DISCUTIDO|ORIENTADO)S?\b[^:]{0,60}(?=:|$))?|^PLANO\b|^P\b/, 'condutas'],
  [/^PEND[EÊ]NCIAS?\b/, 'pendencias'],
];

export interface ParsedEvolutionBlock {
  date?: ISODate;
  time?: string;
  title?: string;
  sections: Partial<Record<SectionKey, string>>;
  raw: string;
}

export interface ParsedRecord {
  identification: { name?: string; age?: number; sex?: 'M' | 'F'; bed?: string; atendimento?: string; prontuario?: string; birthDate?: ISODate };
  admitDate?: ISODate;
  blocks: ParsedEvolutionBlock[]; // ordenadas da mais antiga para a mais recente
  latest?: ParsedEvolutionBlock;
  merged: Partial<Record<SectionKey, string>>;
  vitals?: VitalSigns;
  warnings: string[];
}

const EVO_HEADER = /^(?:.{0,40}?)(EVOLU[CÇ][AÃ]O( M[EÉ]DICA| DIURNA| NOTURNA| CIRURGIA| DA CIRURGIA| CL[IÍ]NICA)?|NOTA DE ADMISS|ADMISS[AÃ]O (CIRURGIA|M[EÉ]DICA|HOSPITALAR)|INTERCONSULTA|PASSAGEM DE PLANT)/;
const STRONG_HEADER = /EVOLU[CÇ][AÃ]O (M[EÉ]DICA|DIURNA|NOTURNA)|NOTA DE ADMISS|ADMISS[AÃ]O (CIRURGIA|M[EÉ]DICA|HOSPITALAR)/;
const DATE_TIME = /(\d{1,2}\/\d{1,2}\/\d{2,4})(?:\s*(?:[-àas,]|ÀS)?\s*(\d{1,2})[:h](\d{2}))?/i;

/** Divide o documento em blocos de evolução datados. */
export function splitEvolutions(text: string): ParsedEvolutionBlock[] {
  const lines = text.split('\n');
  const blocks: { start: number; date?: ISODate; time?: string; title?: string }[] = [];
  lines.forEach((l, i) => {
    const f = foldSameLength(l.trim());
    if (f.length > 120) return;
    const h = f.match(EVO_HEADER);
    if (!h) return;
    if (/^EVOLU[CÇ][AÃ]O\s*:/.test(f) && !STRONG_HEADER.test(f)) return; // seção, não cabeçalho
    let dm = l.match(DATE_TIME);
    const strong = STRONG_HEADER.test(f);
    if (!dm && !strong) return;
    // procura data nas 2 linhas seguintes
    for (let k = 1; !dm && k <= 2 && i + k < lines.length; k++) {
      if (/^\s*(DATA|EM|REALIZAD)/i.test(lines[i + k]) || lines[i + k].trim().length < 30) dm = lines[i + k].match(DATE_TIME);
    }
    blocks.push({ start: i, date: dm ? parseBRDate(dm[1]) : undefined, time: dm?.[2] ? `${dm[2].padStart(2, '0')}:${dm[3]}` : undefined, title: l.trim() });
  });
  if (!blocks.length) {
    // Sem cabeçalhos: bloco único; usa a primeira data "isolada" como referência
    // só "DATA: dd/mm/aaaa" ou linha que começa com "EM dd/mm/aaaa" — não "realizado no ambulatório em 22/09"
    const dm = text.match(/\bDATA(?: D[AO] (?:EVOLU[CÇ][AÃ]O|ATENDIMENTO|VISITA))?\s*:\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i) ?? text.match(/^[\s#•*-]*EM\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\s*$/im);
    return [{ date: parseBRDate(dm?.[1]), sections: splitSections(text), raw: text }];
  }
  const out: ParsedEvolutionBlock[] = [];
  if (blocks[0].start > 0) {
    const pre = lines.slice(0, blocks[0].start).join('\n');
    if (pre.trim().length > 20) out.push({ sections: splitSections(pre), raw: pre, title: 'Cabeçalho' });
  }
  blocks.forEach((b, bi) => {
    const end = bi + 1 < blocks.length ? blocks[bi + 1].start : lines.length;
    const raw = lines.slice(b.start + 1, end).join('\n');
    out.push({ date: b.date, time: b.time, title: b.title, sections: splitSections(raw), raw });
  });
  // ordena por data (sem data mantém posição relativa, no início)
  return out
    .map((b, i) => ({ b, i }))
    .sort((x, y) => {
      const kx = x.b.date ? `${x.b.date}${x.b.time ?? ''}` : '';
      const ky = y.b.date ? `${y.b.date}${y.b.time ?? ''}` : '';
      if (!kx || !ky) return x.i - y.i;
      return kx < ky ? -1 : kx > ky ? 1 : x.i - y.i;
    })
    .map((x) => x.b);
}

/** Marcadores de tópico no início/fim da linha: "# HDA:", "• COMORBIDADES:", "# SMU #". */
const LEAD_MARK = /^[\s#•*>●▪◦·º°]+|^-\s*(?=[A-Z0-9À-Ú])/;
const TRAIL_MARK = /\s*#+\s*$/;
/** Cabeçalhos que costumam vir no meio da linha ("CIRURGIAS PRÉVIAS: NEGA HÁBITOS E VÍCIOS: NEGA"). */
const INLINE_HEADER = /(?:^|[\s|•;])(?=(H[AÁ]BITOS( E V[IÍ]CIOS)?|ALERGIAS?|MEDICA[CÇ][OÕ]ES (EM USO|DE USO CONT[IÍ]NUO)|MUC|MEU|DPE|CIRURGIAS PR[EÉ]VIAS|ANTECEDENTES (CIR[UÚ]RGICOS|FAMILIARES|PESSOAIS)|COMORBIDADES|HDA|HPMA|HD|CD|EXAME F[IÍ]SICO|SSVV|SINAIS VITAIS)\s*:)/g;

/** Quebra a linha antes de cabeçalhos no meio dela. */
function splitInline(line: string): string[] {
  const f = foldSameLength(line);
  const cuts: number[] = [];
  INLINE_HEADER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_HEADER.exec(f))) {
    const at = m.index + m[0].length;
    // "AO EXAME FÍSICO:" é um título só (não corta depois de "AO")
    if (at > 0 && !/(^|\s)AO\s$/.test(f.slice(Math.max(0, at - 4), at))) cuts.push(at);
    if (m[0].length === 0) INLINE_HEADER.lastIndex++;
  }
  if (!cuts.length) return [line];
  const out: string[] = [];
  let prev = 0;
  for (const c of cuts) { out.push(line.slice(prev, c)); prev = c; }
  out.push(line.slice(prev));
  return out.map((s) => s.replace(/[\s|•;]+$/, '').trim()).filter(Boolean);
}

/** Separa um bloco nas seções reconhecidas pelos cabeçalhos "HD:", "AP:" etc. */
export function splitSections(text: string): Partial<Record<SectionKey, string>> {
  const out: Partial<Record<SectionKey, string>> = {};
  const add = (k: SectionKey, v: string) => { if (v) out[k] = out[k] ? `${out[k]}\n${v}` : v; };
  let cur: SectionKey | undefined;
  const lines = text.split('\n')
    .flatMap((l) => splitInline(l.replace(LEAD_MARK, '').replace(TRAIL_MARK, '')))
    .map((l) => l.replace(LEAD_MARK, '').trim())
    .filter(Boolean);
  const roles = traumaRoles(lines);
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const f = foldSameLength(line);
    // Admissão de trauma (ATLS): avaliação primária ABCDE, secundária e AMPLE
    const role = roles[li];
    if (role === 'abcde' || role === 'secundario') { add('exameFisico', line); cur = 'exameFisico'; continue; }
    if (role) {
      const body = line.replace(/^[A-Z]\s*[-–:]\s*/, '').trim();
      if (role === 'A') { add('alergias', body); cur = 'alergias'; }
      else if (role === 'M') { add('meds', body); cur = 'meds'; }
      else if (role === 'P') {
        // "NEGA PATOLOGIAS DE BASE, NEGA CIRURGIAS PRÉVIAS." → antecedentes / cirúrgicos
        const parts = body.split(/[,;.]\s*/).map((x) => x.trim()).filter(Boolean);
        const cir = parts.filter((x) => /CIRURGI|OPERAD|OPERA[CÇ]/i.test(x));
        if (cir.length && cir.length < parts.length) {
          add('ap', parts.filter((x) => !cir.includes(x)).join(', '));
          add('cirurgicos', cir.join(', '));
        } else add(cir.length ? 'cirurgicos' : 'ap', body);
        cur = 'ap';
      } else {
        const label = role === 'L' ? 'L (última refeição)' : role === 'E' ? 'E (eventos/ambiente)' : 'A (ambiente/eventos)';
        add('hpma', `AMPLE ${label}: ${body}`);
        cur = 'hpma';
      }
      continue;
    }
    // Linha de sinais vitais solta: "PA: 160/90 FC: 92 SAT: 97 DX: 101"
    if (cur !== 'exameFisico' && cur !== 'sinaisVitais' && isVitalsLine(f)) { add('sinaisVitais', line); cur = 'sinaisVitais'; continue; }
    // "# DIH 11/12" (sem dois-pontos)
    if (/^D\.?I\.?H\.?\s+\d{1,2}\/\d{1,2}/.test(f)) { out.dih = line.replace(/^D\.?I\.?H\.?\s+/i, ''); cur = 'dih'; continue; }
    // "# IC CARDIOLOGIA PELO DR …: (RESPOSTA IC: …)" — interconsultas
    if (/^(IC|INTERCONSULTAS?)\s+(COM |DA |DE |COM A )?[A-Z]{4,}/.test(f)) {
      out.interconsultas = out.interconsultas ? `${out.interconsultas}\n${line}` : line;
      cur = 'interconsultas';
      continue;
    }
    // "AP:" / "AP (22/08/25):" de anatomopatológico (laudo com data ou texto de patologia logo depois)
    const apm = f.match(AP_PATO);
    if (apm && (apm[1] || PATO_WORDS.test(foldSameLength(lines.slice(li, li + 4).join(' ').toUpperCase())))) {
      const date = apm[1]?.replace(/[()\s]/g, '');
      const body = line.slice(apm[0].length).replace(/^[\s:\-–]+/, '').trim();
      add('complementares', `${date ? `${date} - ` : ''}ANATOMOPATOLÓGICO:${body ? ` ${body}` : ''}`);
      cur = 'complementares';
      continue;
    }
    // Parágrafo de história sem título logo depois da HD/DIH ("PACIENTE … REFERE … HÁ 4 DIAS"): é a HPMA
    if ((cur === 'hd' || cur === 'dih' || cur === 'identificacao' || !cur) && !out.hpma && f.length >= 80 && NARRATIVE.test(f) && !HEADERS.some(([re]) => re.test(f) && /^[^:]{0,40}:/.test(f))) {
      add('hpma', line);
      cur = 'hpma';
      continue;
    }
    // Dentro do exame físico, "AP:" (ausculta pulmonar), "AC:" (cardíaca) etc. não são antecedentes
    if (cur === 'exameFisico' && /^(AP|AC|ACV|AR|ABD|EXT|NEURO|PELE)\s*:/.test(f)) {
      out.exameFisico = `${out.exameFisico ?? ''}\n${line}`.trim();
      continue;
    }
    // "NEGA ALERGIAS" sem cabeçalho
    if (/^(NEGA|NEGOU|NAO TEM|SEM|DESCONHECE) ALERGIAS?\b/.test(f)) {
      out.alergias = out.alergias ? `${out.alergias}\n${line}` : line;
      cur = 'alergias';
      continue;
    }
    let matched: SectionKey | undefined;
    let rest = line;
    for (const [re, key] of HEADERS) {
      const m = f.match(re);
      if (!m) continue;
      const after = f.slice(m[0].length);
      // Cabeçalho precisa vir com ':' / '-' ou ocupar a linha toda (siglas curtas exigem ':')
      const short = m[0].length <= 3;
      const sep = after.match(/^[^:\-–A-Z0-9]*[:\-–]\s*/);
      if (sep || (!short && /^\s*$/.test(after)) || (!short && /^\s*\(/.test(after))) {
        matched = key;
        rest = line.slice(m[0].length + (sep ? sep[0].length : 0)).replace(/^\s*\([^)]*\)\s*:?\s*/, '').trim();
        // "CD ORIENTADA POR DRA X:" → mantém quem orientou
        const by = key === 'condutas' ? line.slice(0, m[0].length).match(/^\S+\s+(.+)$/)?.[1] : undefined;
        if (by) rest = `(${by.trim()})${rest ? `\n${rest}` : ''}`;
        break;
      }
    }
    if (matched) {
      cur = matched;
      out[cur] = out[cur] ? `${out[cur]}\n${rest}`.trim() : rest;
    } else if (cur) {
      out[cur] = out[cur] ? `${out[cur]}\n${line}` : line;
    }
  }
  for (const k of Object.keys(out) as SectionKey[]) {
    out[k] = out[k]!.split('\n').map((l) => l.replace(/[\s|]+$/, '')).join('\n').trim();
    if (!out[k]) delete out[k];
  }
  return out;
}

/** "AP:" de anatomopatológico, com data opcional: "AP:", "AP ( 22/08/25) -", "AP: 25/02/26 -". */
const AP_PATO = /^(?:AP|A\.P\.|ANATOMOPATOL[OÓ]GICO|ANATOMO PATOL[OÓ]GICO|HISTOPATOL[OÓ]GICO)\s*(?:[:\-–]\s*)?(\(?\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*\)?)?\s*[:\-–]?/;
const PATO_WORDS = /ADENOCARCINOMA|CARCINOMA|NEOPLASIA|DISPLASIA|LINFONODO|MARGE(M|NS) CIRURGIC|FRAGMENTOS? DE|MUCOSA|MALIGNIDADE|ADENOMA|ATIPIA|CRIPTITE|GRANULOMA|METASTASE|INVADE|DIFERENCIADO|PT\d|T\d\s*P?N\d/;
/** Linha de história clínica (narrativa), para reconhecer a HPMA sem título. */
const NARRATIVE = /\b(PACIENTE|PCTE|PTE|REFERE|RELATA|QUEIXA|ENCAMINHAD[OA]|DEU ENTRADA|COMPARECE|ADMITID[OA]|INICIOU|HA \d+ (DIAS?|SEMANAS?|MESES|ANOS?|HORAS?))\b/;

/** Linha que é só sinais vitais (≥ 2 parâmetros com número). */
function isVitalsLine(f: string): boolean {
  if (!/^(PA|PAS|FC|FR|SAT|SPO2|TAX|TEMP|HGT|DXT?)\b/.test(f)) return false;
  const n = f.match(/\b(PA|PAS|PAD|PAM|FC|FR|SATO2|SAT|SPO2|TAX|TEMP|HGT|DXT?|GLIC)\s*:?\s*\d/g)?.length ?? 0;
  return n >= 2;
}

type TraumaRole = 'abcde' | 'secundario' | 'A' | 'M' | 'P' | 'L' | 'E' | 'A2';

/**
 * Reconhece, por sequência, a avaliação primária ("A: … B: … C: … D: … E: …")
 * e o AMPLE ("A - …", "M - …", "P - …", "L - …", "A/E - …"). Exige a sequência
 * para não confundir com "A:" isolado (ex.: avaliação do SOAP).
 */
function traumaRoles(lines: string[]): (TraumaRole | undefined)[] {
  const roles: (TraumaRole | undefined)[] = lines.map(() => undefined);
  const letter = (l: string, sep: RegExp) => { const m = foldSameLength(l).match(/^([A-Z])\s*([-–:])\s*\S/); return m && sep.test(m[2]) ? m[1] : undefined; };
  for (let i = 0; i < lines.length; i++) {
    // ABCDE
    if (letter(lines[i], /:/) === 'A') {
      let j = i; const seq: string[] = [];
      while (j < lines.length && seq.length < 5 && letter(lines[j], /:/) === 'ABCDE'[seq.length]) { seq.push(letter(lines[j], /:/)!); j++; }
      if (seq.length >= 4) {
        for (let k = i; k < j; k++) roles[k] = 'abcde';
        if (j < lines.length && /^(EXAME |AVALIACAO )?SECUNDARI[OA]\b/.test(foldSameLength(lines[j]))) roles[j] = 'secundario';
        i = j - 1;
        continue;
      }
    }
    // AMPLE
    if (letter(lines[i], /[-–]/) === 'A') {
      const want = ['A', 'M', 'P', 'L'];
      let j = i;
      while (j < lines.length && j - i < 4 && letter(lines[j], /[-–]/) === want[j - i]) j++;
      if (j - i >= 3) {
        const tags: TraumaRole[] = ['A', 'M', 'P', 'L'];
        for (let k = i; k < j; k++) roles[k] = tags[k - i];
        const last = j - i === 4 && j < lines.length ? letter(lines[j], /[-–]/) : undefined;
        if (last === 'A' || last === 'E') { roles[j] = last === 'A' ? 'A2' : 'E'; j++; }
        i = j - 1;
      }
    }
  }
  for (let i = 0; i < lines.length; i++) {
    if (!roles[i] && /^(EXAME |AVALIACAO )?(PRIMARI[OA]|SECUNDARI[OA])\s*:/.test(foldSameLength(lines[i])) && roles.includes('abcde')) roles[i] = 'secundario';
  }
  return roles;
}

export function parseVitals(text: string | undefined): VitalSigns | undefined {
  if (!text) return undefined;
  const f = foldSameLength(text);
  const v: VitalSigns = {};
  // valor único ("FC 92") ou faixa do período ("FC 76–84", dos controles): guardada como escrita
  const num = '(\\d+(?:[.,]\\d+)?(?:\\s*[–—-]\\s*\\d+(?:[.,]\\d+)?)?)';
  const g = (re: RegExp) => f.match(re)?.[1]?.replace(/\./g, ',').replace(/\s*[–—-]\s*/, '–');
  const pa = f.match(/\b(?:PA|P\.A\.|PRESSAO ARTERIAL)\s*:?\s*(\d{2,3})\s*[X/]\s*(\d{2,3})/);
  if (pa) { v.pas = pa[1]; v.pad = pa[2]; }
  v.pas ??= g(new RegExp(`\\bPAS\\s*:?\\s*${num}`));
  v.pad ??= g(new RegExp(`\\bPAD\\s*:?\\s*${num}`));
  v.pam = g(new RegExp(`\\bPAM\\s*:?\\s*${num}`));
  v.fc = g(new RegExp(`\\b(?:FC|F\\.C\\.|FREQUENCIA CARDIACA)\\s*:?\\s*${num}`));
  v.fr = g(new RegExp(`\\b(?:FR|F\\.R\\.|FREQUENCIA RESPIRATORIA)\\s*:?\\s*${num}`));
  v.temp = g(new RegExp(`\\b(?:TAX|TEMP|T\\.?AX|TEMPERATURA|T)\\s*:?\\s*${num}`));
  v.sat = g(new RegExp(`\\b(?:SATO2|SAT|SPO2|SO2)\\s*:?\\s*${num}`));
  v.glic = g(new RegExp(`\\b(?:HGT|GLIC|DXT?|GLICEMIA|GC)\\s*:?\\s*${num}`));
  if (!v.pam && v.pas && v.pad) {
    const pam = Math.round((+v.pas + 2 * +v.pad) / 3);
    if (Number.isFinite(pam)) v.pam = String(pam);
  }
  const has = Object.values(v).some(Boolean);
  return has ? v : undefined;
}

export function formatVitals(v: VitalSigns | undefined): string {
  if (!v) return '';
  const parts: string[] = [];
  if (v.temp) parts.push(`TEMP ${v.temp}`);
  if (v.fc) parts.push(`FC ${v.fc}`);
  if (v.fr) parts.push(`FR ${v.fr}`);
  if (v.pas) parts.push(`PAS ${v.pas}`);
  if (v.pad) parts.push(`PAD ${v.pad}`);
  if (v.pam) parts.push(`PAM ${v.pam}`);
  if (v.sat) parts.push(`SAT ${v.sat}%`);
  if (v.glic) parts.push(`GLIC ${v.glic}`);
  return parts.join(' | ');
}

export function parseIdentification(text: string): ParsedRecord['identification'] {
  const f = foldSameLength(text);
  const id: ParsedRecord['identification'] = {};
  const nm = text.match(/(?:PACIENTE|NOME)\s*:?\s*([A-ZÀ-Ýa-zà-ÿ' ]{5,80}?)(?=\s{2,}|\s*[,;|\n]|\s+(?:IDADE|SEXO|DN|NASC|LEITO|PRONT|ATEND|\d))/i);
  if (nm) id.name = nm[1].trim();
  const age = f.match(/\b(?:IDADE\s*:?\s*)?(\d{1,3})\s*(?:ANOS|A)\b/);
  if (age && +age[1] <= 120) id.age = +age[1];
  const sex = f.match(/\bSEXO\s*:?\s*(MASCULINO|FEMININO|M|F)\b/);
  if (sex) id.sex = sex[1][0] as 'M' | 'F';
  const bed = f.match(/\bLEITO\s*:?\s*([A-Z0-9 \-]{1,12}?)(?=\s{2,}|\s*[,;|\n]|$)/m);
  if (bed) id.bed = bed[1].trim();
  const at = f.match(/\bATEND(?:IMENTO)?\.?\s*(?:N[º°O]?)?\s*:?\s*(\d{4,})/);
  if (at) id.atendimento = at[1];
  const pr = f.match(/\bPRONT(?:UARIO)?\.?\s*(?:N[º°O]?)?\s*:?\s*(\d{4,})/);
  if (pr) id.prontuario = pr[1];
  const dn = f.match(/\b(?:DN|NASC(?:IMENTO)?|DATA DE NASCIMENTO)\.?\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
  if (dn) id.birthDate = parseBRDate(dn[1]);
  return id;
}

function joinVitals(main?: VitalSigns, extra?: VitalSigns): VitalSigns | undefined {
  if (!main) return extra;
  if (!extra) return main;
  const out: VitalSigns = { ...main };
  for (const [k, v] of Object.entries(extra) as [keyof VitalSigns, string][]) if (v && !out[k]) out[k] = v;
  // PAM do exame físico não combina com PAS/PAD de outra medida
  if (main.pas && !main.pam) delete out.pam;
  return out;
}

/** Sinais vitais da seção SSVV/CONTROLES; faixas ("FC 52–61") ficam como faixa, nunca um valor só. */
function pointVitals(text: string | undefined): VitalSigns | undefined {
  return parseVitals(text);
}

/** Texto antes da primeira seção (onde ficam nome, idade, leito): evita pegar "HÁ 4 ANOS" da história. */
function headerText(text: string): string {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => {
    const f = foldSameLength(l.replace(LEAD_MARK, '').trim());
    return HEADERS.some(([re, key]) => key !== 'identificacao' && re.test(f) && /^[^:]{0,60}:/.test(f));
  });
  return (i < 0 ? text : lines.slice(0, i).join('\n')).slice(0, 1500);
}

/**
 * Interpreta o prontuário completo: evoluções datadas, a mais recente como
 * atual; antecedentes e HPMA preservados (primeiro registro com conteúdo).
 */
export function parseRecord(input: string): ParsedRecord {
  const text = stripHtml(input).replace(/\r/g, '');
  const blocks = splitEvolutions(text);
  const warnings: string[] = [];
  const latest = [...blocks].reverse().find((b) => b.date) ?? blocks[blocks.length - 1];

  // Antecedentes/HPMA: do primeiro bloco que tiver; demais do mais recente
  const firstWith = (k: SectionKey) => blocks.find((b) => b.sections[k])?.sections[k];
  const lastWith = (k: SectionKey) => [...blocks].reverse().find((b) => b.sections[k])?.sections[k];
  const merged: Partial<Record<SectionKey, string>> = {};
  const historical: SectionKey[] = ['hpma', 'familiares'];
  const allKeys = new Set<SectionKey>(blocks.flatMap((b) => Object.keys(b.sections) as SectionKey[]));
  for (const k of allKeys) {
    if (historical.includes(k)) merged[k] = firstWith(k);
    else if (k === 'exameFisico' || k === 'sinaisVitais' || k === 'evolucao' || k === 'condutas') merged[k] = latest?.sections[k];
    else merged[k] = lastWith(k);
  }
  for (const k of Object.keys(merged) as SectionKey[]) if (!merged[k]) delete merged[k];

  const identification = parseIdentification(merged.identificacao ?? headerText(text));
  const dihM = foldSameLength(merged.dih ?? text).match(/(?:DIH|INTERNA[CÇ][AÃ]O|ADMISS[AÃ]O)\s*(?:EM)?\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/);
  let admitDate = parseBRDate(dihM?.[1] ?? merged.dih?.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/)?.[0]);
  if (!admitDate && merged.dih) {
    // "DIH 11/12": sem ano — o mais recente que não esteja no futuro
    const m = merged.dih.match(/^(\d{1,2})\/(\d{1,2})(?!\/)/);
    if (m) {
      const now = new Date();
      let y = now.getFullYear();
      if (+m[2] > now.getMonth() + 1 || (+m[2] === now.getMonth() + 1 && +m[1] > now.getDate())) y--;
      admitDate = parseBRDate(`${m[1]}/${m[2]}/${y}`);
    }
  }

  if (blocks.length > 1 && !latest?.date) warnings.push('Não foi possível identificar a data da evolução mais recente.');
  if (!admitDate) warnings.push('Data de internação não identificada: confirme antes de salvar.');
  if (blocks.length > 1 && blocks.filter((b) => !b.date && b.title !== 'Cabeçalho').length) warnings.push('Há evoluções sem data identificada.');

  return {
    identification,
    admitDate,
    blocks,
    latest,
    merged,
    // CONTROLES/SSVV são os sinais vitais do dia (faixas como escritas); o exame físico só completa o que faltar
    vitals: joinVitals(pointVitals(latest?.sections.sinaisVitais ?? merged.sinaisVitais), parseVitals((latest?.sections.exameFisico ?? merged.exameFisico ?? '').split('\n').slice(0, 2).join(' '))),
    warnings,
  };
}

/** Extrai procedimentos com data: "COLECISTECTOMIA VLP (14/12/2026)". */
export function parseProcedures(text: string | undefined): { name: string; date?: ISODate }[] {
  if (!text) return [];
  return text
    .split(/\n|;/)
    .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
    .filter((l) => l.length > 3)
    .map((l) => {
      const dm = l.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})/);
      const name = l.replace(/\(?\s*(EM\s*)?\d{1,2}\/\d{1,2}\/\d{2,4}\s*\)?/i, '').replace(/[-–]\s*(D0|\d+º?)\s*PO\b.*$/i, '').replace(/[\s,:\-–]+$/, '').trim();
      return { name, date: parseBRDate(dm?.[1]) };
    })
    .filter((p) => p.name.length > 2);
}

/** Extrai antibióticos: "CEFTRIAXONA (D1 = 12/12/2026)" / "METRONIDAZOL desde 10/12". */
export function parseAntibiotics(text: string | undefined, ref?: ISODate): { drug: string; start?: ISODate }[] {
  if (!text) return [];
  if (/^\s*(NEGA|SEM|NAO|NÃO|NENHUM)/i.test(text)) return [];
  return text
    .split(/\n|;|,(?![^(]*\))|(?:^|\s)[-•*]\s+|\s\+\s/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2)
    .map((l) => {
      let dm = l.match(/(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1];
      if (!dm && ref) {
        const short = l.match(/(\d{1,2})\/(\d{1,2})(?!\/)/);
        if (short) dm = `${short[1]}/${short[2]}/${ref.slice(0, 4)}`;
      }
      const drug = l.replace(/\(.*?\)/g, '').replace(/\b(D\d+|DIA \d+|DESDE|INICIO|INÍCIO|EM)\b.*$/i, '').replace(/\d{1,2}\/\d{1,2}(\/\d{2,4})?/g, '').replace(/[\s,:\-–=]+$/, '').trim();
      return { drug, start: parseBRDate(dm) };
    })
    .filter((a) => a.drug.length > 2);
}
