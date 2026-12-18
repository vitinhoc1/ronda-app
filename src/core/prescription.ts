// Leitura de prescrições médicas exportadas do sistema do hospital (PDF, foto ou texto).
// Apenas organiza o que está escrito: não cria, altera nem sugere itens de prescrição.

import type { ISODate, Prescription, PrescriptionCategory, PrescriptionItem, PrescriptionKind } from './types';
import { parseBRDate, uid, upper } from './util';
import { foldSameLength, stripHtml } from './labs/parse';

export interface ParsedPrescription {
  date?: ISODate;
  items: PrescriptionItem[];
  /** Linhas descartadas como cabeçalho/rodapé (para conferência). */
  skipped: string[];
}

const HEADER = /^(PRESCRI[CÇ][AÃ]O|PACIENTE|NOME|ATENDIMENTO|PRONTU[AÁ]RIO|REGISTRO|LEITO|QUARTO|SETOR|UNIDADE|CONV[EÊ]NIO|IDADE|NASC|DATA|VALIDADE|IN[IÍ]CIO|M[EÉ]DICO|DR\.?|DRA\.?|CRM|ASSINAT|P[AÁ]GINA|PAG\.|EMISS[AÃ]O|IMPRESS|HOSPITAL|PESO|ALTURA|ALERGIA|DIAGN[OÓ]STICO|CID\b|ENFERM|FARM[AÁ]CIA|APRAZAMENTO|HOR[AÁ]RIOS?\s*$|ITEM\b|DESCRI[CÇ][AÃ]O\b|DOSE\b|VIA\b|FREQ)/;
const ITEM_START = /^\s*(\d{1,3})\s*[-.)–:]\s+(.+)$/;

const SN = /\b(S\s*\/\s*N\b|SN\b|SE NECESS[AÁ]RIO|SOS\b|PRN\b|SE\s+[A-Z])/;
/** A critério médico: o médico decide na hora se/quando administrar. */
export const ACM = /\b(A CRIT[EÉ]RIO M[EÉ]DICO|ACM)\b/;
const CONTINUOUS = /\b(CONT[IÍ]NUO|CONTINUAMENTE|EM BIC|BOMBA DE INFUS[AÃ]O|\d+(?:[.,]\d+)?\s*ML\s*\/\s*H(ORA)?)\b/;
const FREQ = /\b(DE\s+)?(\d{1,2}\s*\/\s*\d{1,2}\s*H(ORAS)?|\d{1,2}\s*X\s*(AO|\/|POR)\s*DIA|A CADA\s+\d{1,2}\s*H(ORAS)?|\d{1,2}\s*\/\s*\d{1,2}\b|DOSE [UÚ]NICA|AGORA|1\s*X\s*\/?\s*DIA|EM JEJUM|PELA MANH[AÃ]|[AÀ] NOITE|AO DEITAR|ANTES DAS REFEI[CÇ][OÕ]ES|NAS REFEI[CÇ][OÕ]ES)\b/;
const ROUTE = /\b(EV|IV|VO|SC|IM|SNE|SNG|GTT|VR|ID|INALAT[OÓ]RI[AO]|INAL|T[OÓ]PICO|T[OÓ]PICA|SUBLINGUAL|SL|INTRAVENOS[AO]|ORAL|SUBCUT[AÂ]NE[AO]|INTRAMUSCULAR|RETAL|NASAL|OFT[AÁ]LMICO)\b/;
const DIET = /^(DIETA|JEJUM|NPO|DIETA ZERO|VO ZERO|LIBERAR DIETA|DIETA (LIVRE|LIQUIDA|PASTOSA|BRANDA|GERAL|ENTERAL|PARENTERAL)|NUTRI[CÇ][AÃ]O (ENTERAL|PARENTERAL)|NPT|NE\b|[AÁ]GUA\b|SUPLEMENTO)/;
const FLUID = /^(SORO|SF\b|SG\b|SGF|SF ?0[,.]9|SOLU[CÇ][AÃ]O FISIOL|RINGER|RL\b|PLASMA-?LYTE|HIDRATA[CÇ][AÃ]O|ALBUMINA|CONCENTRADO DE HEM|CH\b|PLASMA|CRIOPRECIPIT|PLAQUETAS)/;
const CARE = /^(SSVV|SINAIS VITAIS|CURATIVO|CUIDADOS|DEC[UÚ]BITO|CABECEIRA|MUDAN[CÇ]A DE DEC|CONTROLE|BALAN[CÇ]O|DIURESE|GLICEMIA CAPILAR|HGT|DEXTRO|MONITORIZA|MONITOR|OXIG[EÊ]NIO|O2\b|CATETER (NASAL|DE O2)|M[AÁ]SCARA|FISIOTERAPIA|DEAMBULA|REPOUSO|ISOLAMENTO|PRECAU[CÇ]|MEIAS|COMPRESS[AÃ]O PNEUM|SONDA|MANTER|PESAR|PESO|AVISAR|COMUNICAR|ACOMPANHANTE|BANHO|ASPIRA[CÇ][AÃ]O|INSPIR[OÔ]METRO|EXERC[IÍ]CIOS|ORIENTA)/;
const HOURS_LABEL = /HOR[AÁ]RIOS?\s*:?\s*((?:(?:2[0-4]|[01]?\d)(?::\d{2})?\s*H?\s*[-,;/e]?\s*){1,8})/;
const TRAILING_HOURS = /((?:\s+(?:2[0-4]|[01]\d)(?::\d{2})?\s*H?){1,8})\s*$/;

function cleanLine(l: string): string {
  return l.replace(/\s+/g, ' ').replace(/^[•*·-]\s*/, '').trim();
}

function findDate(lines: string[]): ISODate | undefined {
  const pri: (string | undefined)[] = [];
  for (const l of lines) {
    const f = foldSameLength(l.toUpperCase());
    if (/NASC/.test(f)) continue;
    const m = f.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})/);
    if (!m) continue;
    if (/(DATA|PRESCRI|VALIDADE|INICIO|REFERENTE|DIA)\b/.test(f)) pri.unshift(m[1]);
    else pri.push(m[1]);
  }
  for (const d of pri) { const p = parseBRDate(d); if (p) return p; }
  return undefined;
}

/** Nome do item para comparação entre dias: texto antes da primeira dose/número/via. */
export function itemName(text: string): string {
  const f = foldSameLength(upper(text));
  const cut = f.search(/\s(\d|\(|-|EV\b|IV\b|VO\b|SC\b|IM\b|SNE\b|DE\s+\d|A CADA|SE\b|S\/N|CONFORME)/);
  const base = (cut > 2 ? f.slice(0, cut) : f).replace(/[^A-Z0-9 %]/g, ' ').replace(/\s+/g, ' ').trim();
  return base.split(' ').slice(0, 4).join(' ');
}

/**
 * Frequência contínua ("CONTÍNUO", "CONTINUA", "EM BIC", "10 ML/H") → "CONTÍNUO" (ou "CONTÍNUA"),
 * com a vazão quando escrita ("CONTÍNUO 10 ML/H"). A vazão nunca vira horário.
 */
export function continuousFrequency(text: string): string | undefined {
  const f = foldSameLength(upper(text));
  const fem = /\bCONTINUA\b/.test(f) && !/\bCONTINUO\b/.test(f);
  if (!fem && !CONTINUOUS.test(f)) return undefined;
  const rate = f.match(/(\d+(?:[.,]\d+)?)\s*ML\s*\/\s*H(?:ORA)?\b/);
  return (fem ? 'CONTÍNUA' : 'CONTÍNUO') + (rate ? ` ${rate[1]} ML/H` : '');
}

export function classifyItem(text: string): Omit<PrescriptionItem, 'id' | 'text' | 'name'> {
  const t = upper(text);
  const f = foldSameLength(t);
  let category: PrescriptionCategory = 'medicamento';
  if (DIET.test(f)) category = 'dieta';
  else if (FLUID.test(f)) category = 'hidratacao';
  else if (CARE.test(f)) category = 'cuidado';

  const route = f.match(ROUTE)?.[1];
  const freqM = f.match(FREQ);
  const cont = (category === 'hidratacao' || category === 'medicamento') ? continuousFrequency(t) : undefined;
  const frequency = freqM ? t.substr(freqM.index!, freqM[0].length).trim() : cont;
  const acm = ACM.test(f);
  const snM = acm ? null : f.match(SN);
  let condition: string | undefined;
  if (snM) {
    const i = snM.index!;
    // condição: do marcador até o fim da frase (sem os horários)
    condition = t.slice(i).replace(TRAILING_HOURS, '').replace(/[.;]\s*$/, '').trim().slice(0, 80);
  }
  let times: string[] | undefined;
  const hl = f.match(HOURS_LABEL);
  const th = hl ? undefined : (frequency || snM) ? f.match(TRAILING_HOURS) : undefined;
  const raw = cont && !freqM && !hl ? undefined : hl?.[1] ?? th?.[1]; // vazão (ML/H) não é horário
  if (raw) {
    const hs = raw.match(/(2[0-4]|[01]?\d)(?::(\d{2}))?/g);
    if (hs) times = hs.map((h) => { const [hh, mm] = h.split(':'); return `${hh.padStart(2, '0')}${mm ? ':' + mm : 'h'}`; });
  }

  let kind: PrescriptionKind;
  if (acm && category !== 'dieta' && category !== 'cuidado') kind = 'acm';
  else if (snM) kind = 'sn';
  else if (CONTINUOUS.test(f) && (category === 'hidratacao' || category === 'medicamento')) kind = 'continuo';
  else if (category === 'dieta' || category === 'cuidado') kind = 'cuidado';
  else kind = 'horario';
  return { kind, category, route, frequency, condition, times };
}

export function parsePrescription(input: string): ParsedPrescription {
  const text = stripHtml(input).replace(/\r/g, '');
  const lines = text.split('\n').map(cleanLine).filter(Boolean);
  const date = findDate(lines);
  const numbered = lines.filter((l) => ITEM_START.test(l)).length >= 2;
  const raw: string[] = [];
  const skipped: string[] = [];
  let inItems = false;
  for (const l of lines) {
    const f = foldSameLength(l.toUpperCase());
    const m = l.match(ITEM_START);
    if (numbered) {
      if (m) { raw.push(m[2]); inItems = true; continue; }
      if (HEADER.test(f) || /CRM\s*\d|ASSINAD|P[AÁ]GINA \d/.test(f)) { skipped.push(l); continue; }
      if (inItems && raw.length) raw[raw.length - 1] += ' ' + l; // continuação do item anterior
      else skipped.push(l);
    } else {
      if (HEADER.test(f) || /CRM\s*\d|ASSINAD|P[AÁ]GINA \d/.test(f) || l.length < 3) { skipped.push(l); continue; }
      raw.push(l);
    }
  }
  const items: PrescriptionItem[] = raw.map((r) => {
    const t = upper(cleanLine(r));
    const c = classifyItem(t);
    // dieta: um item por dia, comparado como "DIETA" (zero → líquida aparece como alterado)
    return { id: uid('rx_'), text: t, name: c.category === 'dieta' ? 'DIETA' : itemName(t), ...c };
  });
  return { date, items, skipped };
}

export type ItemChange = 'novo' | 'alterado' | 'mantido';

const norm = (s: string) => foldSameLength(s.toUpperCase()).replace(/HOR[AÁ]RIOS?:?.*$/, '').replace(/[^A-Z0-9%/,.]/g, '');
/** Chave de comparação: texto + quantidade, via e frequência (leitura estruturada). */
const key = (i: PrescriptionItem) => norm(i.text) + '|' + norm([i.dose, i.route, i.frequency].filter(Boolean).join(' '));

/**
 * Junta itens de outra prescrição (complementar) aos já existentes: o que já está lá
 * (mesmo texto, quantidade, via e frequência) não é repetido.
 */
export function mergePrescriptionItems(existing: PrescriptionItem[], incoming: PrescriptionItem[]): { items: PrescriptionItem[]; added: number; repeated: number } {
  // mesmo conteúdo, escrito em ordem/campos diferentes ("CEFTRIAXONA 1G EV" + 12/12H = "CEFTRIAXONA 1G EV 12/12H")
  const tokens = (i: PrescriptionItem) => [...new Set(foldSameLength(upper([i.text, i.dose, i.route, i.frequency].filter(Boolean).join(' '))).split(/[^A-Z0-9%/,.]+/).filter(Boolean))].sort().join(' ') + `|${i.kind}`;
  const have = new Set(existing.flatMap((i) => [key(i), tokens(i)]));
  const items = [...existing];
  let added = 0, repeated = 0;
  for (const i of incoming) {
    if (have.has(tokens(i))) { repeated++; continue; }
    const k = key(i);
    if (have.has(k)) { repeated++; continue; }
    have.add(k); have.add(tokens(i));
    items.push(i);
    added++;
  }
  return { items, added, repeated };
}

/** Linha completa do item: texto + quantidade, via, frequência, horários e condição (quando lidos separadamente). */
export function itemLine(i: PrescriptionItem): string {
  if (!i.dose && !i.route && !i.atbDay && !i.diluent) return i.text; // leitura em texto livre: o texto já traz tudo
  const parts = [i.atbDay ? `(${i.atbDay}) ${i.text}` : i.text];
  const freq = i.kind === 'acm' && !ACM.test(foldSameLength(upper(i.frequency ?? ''))) ? [i.frequency, 'ACM'].filter(Boolean).join(' ') : i.frequency;
  const det = [i.dose, i.route, freq, i.times?.length ? `(${i.times.join(' ')})` : ''].filter(Boolean).join(' ');
  if (det) parts.push(det);
  if (i.diluent) parts.push(`+ ${i.diluent}`);
  if (i.condition) parts.push(i.condition);
  if (i.obs) parts.push(`OBS: ${i.obs}`);
  return parts.join(' – ');
}

/** Compara com a prescrição anterior: itens novos, alterados, mantidos e suspensos. */
export function comparePrescriptions(current: PrescriptionItem[], previous?: Prescription): { changes: Map<string, ItemChange>; suspended: PrescriptionItem[] } {
  const changes = new Map<string, ItemChange>();
  if (!previous) return { changes, suspended: [] };
  const prevByName = new Map<string, PrescriptionItem[]>();
  for (const p of previous.items) prevByName.set(p.name, [...(prevByName.get(p.name) ?? []), p]);
  const used = new Set<string>();
  for (const c of current) {
    const cands = (prevByName.get(c.name) ?? []).filter((p) => !used.has(p.id));
    if (!cands.length) { changes.set(c.id, 'novo'); continue; }
    const same = cands.find((p) => key(p) === key(c) && p.kind === c.kind);
    const match = same ?? cands[0];
    used.add(match.id);
    changes.set(c.id, same ? 'mantido' : 'alterado');
  }
  const suspended = previous.items.filter((p) => !used.has(p.id));
  return { changes, suspended };
}

export const KIND_LABEL: Record<PrescriptionKind, string> = { horario: 'Horário', sn: 'Se necessário', acm: 'A critério médico (ACM)', continuo: 'Contínuo', cuidado: 'Dieta e cuidados' };
export const KIND_ORDER: PrescriptionKind[] = ['horario', 'continuo', 'sn', 'acm', 'cuidado'];

/** Texto da prescrição organizado, para copiar. */
export function formatPrescription(p: Prescription): string {
  const out: string[] = [`PRESCRIÇÃO – ${p.date.split('-').reverse().join('/')}`];
  for (const k of KIND_ORDER) {
    const its = p.items.filter((i) => i.kind === k);
    if (!its.length) continue;
    out.push(`${KIND_LABEL[k].toUpperCase()}:`);
    for (const i of its) out.push(`- ${itemLine(i)}`);
  }
  return out.join('\n');
}
