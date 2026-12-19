// Hemotransfusões: registro (componente + unidades), marcadores nas curvas e controle
// hematimétrico (valor medido antes e depois). Só valores medidos: nada é estimado ou interpretado.
import type { HemoComponent, ISODate, LabResult, Transfusion } from './types';
import { foldSameLength } from './labs/parse';
import { shortDateYear } from './util';

export const HEMO: Record<HemoComponent, { label: string; name: string; codes: string[] }> = {
  CH: { label: 'CH', name: 'Concentrado de hemácias', codes: ['HB', 'HT'] },
  CP: { label: 'CP', name: 'Concentrado de plaquetas', codes: ['PLAQ'] },
  PFC: { label: 'PFC', name: 'Plasma fresco congelado', codes: ['RNI', 'TP', 'TTPA', 'FIB'] },
  CRIO: { label: 'CRIO', name: 'Crioprecipitado', codes: ['FIB', 'TTPA'] },
};
export const HEMO_ORDER: HemoComponent[] = ['CH', 'CP', 'PFC', 'CRIO'];

/** "2 CH", "1 CP". */
export const txLabel = (t: Pick<Transfusion, 'units' | 'component'>) => `${t.units} ${HEMO[t.component].label}`;

/** Transfusões do mesmo dia somadas por componente: "2 CH + 1 CP". */
export function txDayLabel(list: Transfusion[]): string {
  const sum = new Map<HemoComponent, number>();
  for (const t of list) sum.set(t.component, (sum.get(t.component) ?? 0) + t.units);
  return HEMO_ORDER.filter((c) => sum.has(c)).map((c) => `${sum.get(c)} ${HEMO[c].label}`).join(' + ');
}

/**
 * Texto livre → transfusões: "RECEBEU 2CH", "2 CH + 1 CP", "1 CONCENTRADO DE PLAQUETAS",
 * "2 BOLSAS DE CH", "4 UI PFC". Sem número não vira registro (não se inventa a quantidade).
 */
export function parseTransfusionText(text: string): { component: HemoComponent; units: number }[] {
  const f = foldSameLength(text.toUpperCase());
  const out: { component: HemoComponent; units: number }[] = [];
  const comp = (w: string): HemoComponent | undefined => {
    if (/^(CH|CHAD|CONCENTRADOS? DE HEMACIAS|HEMACIAS)/.test(w)) return 'CH';
    if (/^(CP|CPAF|CONCENTRADOS? DE PLAQUETAS|PLAQUETAS|AFERESE)/.test(w)) return 'CP';
    if (/^(PFC|PLASMA)/.test(w)) return 'PFC';
    if (/^CRIO/.test(w)) return 'CRIO';
    return undefined;
  };
  const re = /(\d{1,2})\s*(?:UI?\b|UNIDADES?|BOLSAS?)?\s*(?:DE\s+)?(CHAD|CH|CPAF|CP|PFC|CRIO\w*|CONCENTRADOS? DE (?:HEMACIAS|PLAQUETAS)|HEMACIAS|PLAQUETAS|PLASMA(?: FRESCO)?(?: CONGELADO)?|AFERESE)\b/g;
  for (const m of f.matchAll(re)) {
    const c = comp(m[2]);
    const n = Number(m[1]);
    if (c && n > 0 && n <= 20) out.push({ component: c, units: n });
  }
  return out;
}

const tOf = (date: ISODate, time?: string) => `${date}T${time ?? '12:00'}`;
/** Início da transfusão para comparar com as coletas (sem hora: meio-dia, ou 00:00 se foi antes das coletas do dia). */
const txStart = (t: Pick<Transfusion, 'date' | 'time' | 'beforeLabs' | 'gapAfter'>) => t.gapAfter ?? `${t.date}T${t.time ?? (t.beforeLabs ? '00:00' : '12:00')}`;

export interface TxResponse { code: string; before?: LabResult; after?: LabResult; delta?: number }

/**
 * Controle hematimétrico de uma transfusão: para cada exame ligado ao componente (CH → HB e HT,
 * CP → plaquetas…), a última coleta antes e a primeira depois (até a transfusão seguinte do mesmo
 * componente). Coleta do mesmo dia sem hora fica "antes" se a transfusão também não tem hora.
 */
export function txResponse(t: Transfusion, labs: LabResult[], all: Transfusion[] = []): TxResponse[] {
  const start = txStart(t);
  const next = all.filter((x) => x.id !== t.id && x.component === t.component && txStart(x) > start).map((x) => txStart(x)).sort()[0];
  return HEMO[t.component].codes.map((code) => {
    const rs = labs.filter((r) => r.code === code && r.value !== null).sort((a, b) => (tOf(a.collectedDate, a.collectedTime) < tOf(b.collectedDate, b.collectedTime) ? -1 : 1));
    const before = rs.filter((r) => tOf(r.collectedDate, r.collectedTime) <= start).pop();
    const after = rs.find((r) => tOf(r.collectedDate, r.collectedTime) > start && (!next || tOf(r.collectedDate, r.collectedTime) <= next));
    const delta = before && after ? Math.round(((after.value as number) - (before.value as number)) * 100) / 100 : undefined;
    return { code, before, after, delta };
  }).filter((r) => r.before || r.after);
}

/** Marcadores das curvas: um por dia e componente, só nas curvas dos exames ligados a ele.
 * Com os exames, cada marcador ganha a posição `t` (ms) entre a coleta de antes e a de depois
 * do exame principal (HB para CH, PLAQ para CP…), para não ficar em cima de um valor. */
export function txChartEvents(list: Transfusion[] | undefined, labs?: LabResult[]): { date: ISODate; label: string; codes: string[]; kind: 'tx'; t?: number }[] {
  const by = new Map<string, Transfusion[]>();
  for (const t of list ?? []) { const k = `${t.date}|${t.component}|${t.gapAfter ?? ''}`; by.set(k, [...(by.get(k) ?? []), t]); }
  return [...by.values()].map((g) => {
    const ev = { date: g[0].date, label: txDayLabel(g), codes: HEMO[g[0].component].codes, kind: 'tx' as const };
    return labs ? { ...ev, t: txChartPos(g[0], labs, list ?? []) } : ev;
  });
}

const ms = (key: string) => new Date(`${key}:00`).getTime();
const HOUR = 3600000;

/** Posição da transfusão na curva: no dia dela, mas sempre entre a coleta de antes e a de depois. */
export function txChartPos(t: Transfusion, labs: LabResult[], all: Transfusion[] = []): number {
  const main = HEMO[t.component].codes;
  const r = txResponse(t, labs.filter((x) => x.code === main.find((c) => labs.some((l) => l.code === c && l.value !== null))), all)[0];
  const day = ms(t.time ? `${t.date}T${t.time}` : `${t.date}T12:00`);
  const b = r?.before ? ms(tOf(r.before.collectedDate, r.before.collectedTime)) : undefined;
  const a = r?.after ? ms(tOf(r.after.collectedDate, r.after.collectedTime)) : undefined;
  if (b !== undefined && a !== undefined) {
    const margin = (a - b) * 0.2;
    return day > b + margin && day < a - margin ? day : (b + a) / 2;
  }
  if (b !== undefined) return Math.max(day, b + 8 * HOUR);
  if (a !== undefined) return Math.min(day, a - 8 * HOUR);
  return day;
}

/** Espaços entre coletas consecutivas do exame principal, para escolher onde fica a transfusão. */
export function txGaps(t: Pick<Transfusion, 'component' | 'date'>, labs: LabResult[], days = 4): { after: string; before: LabResult; next: LabResult }[] {
  const code = HEMO[t.component].codes.find((c) => labs.some((l) => l.code === c && l.value !== null));
  if (!code) return [];
  const rs = labs.filter((r) => r.code === code && r.value !== null).sort((x, y) => (tOf(x.collectedDate, x.collectedTime) < tOf(y.collectedDate, y.collectedTime) ? -1 : 1));
  const d = ms(`${t.date}T12:00`);
  const out: { after: string; before: LabResult; next: LabResult }[] = [];
  for (let i = 0; i + 1 < rs.length; i++) {
    const k0 = tOf(rs[i].collectedDate, rs[i].collectedTime), k1 = tOf(rs[i + 1].collectedDate, rs[i + 1].collectedTime);
    if (k0 === k1) continue;
    if (ms(k1) < d - days * 24 * HOUR || ms(k0) > d + days * 24 * HOUR) continue;
    out.push({ after: k0, before: rs[i], next: rs[i + 1] });
  }
  return out;
}

/** Linha para o texto copiado: "HEMOTRANSFUSÕES: 15/12 2 CH; 16/12 1 CP". */
export function txLine(list: Transfusion[] | undefined, from?: ISODate, to?: ISODate): string {
  const xs = (list ?? []).filter((t) => (!from || t.date >= from) && (!to || t.date <= to)).sort((a, b) => (tOf(a.date, a.time) < tOf(b.date, b.time) ? -1 : 1));
  if (!xs.length) return '';
  const days = [...new Set(xs.map((t) => t.date))];
  return `HEMOTRANSFUSÕES: ${days.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)} ${txDayLabel(xs.filter((t) => t.date === d))}`).join('; ')}`;
}

/**
 * Linha da passagem de plantão: transfusões dos últimos `days` dias (até a data de referência),
 * somadas por dia e componente, com o exame principal de controle medido antes → depois
 * ("🩸 TRANSFUSÃO: 17/12 2 CH (HB 6,8 → 8,9); 17/12 1 CP (PLAQ 18000 → aguarda coleta)").
 */
export function txHandoffLine(list: Transfusion[] | undefined, labs: LabResult[], ref: ISODate, days = 3): string {
  const d0 = new Date(`${ref}T12:00:00`);
  d0.setDate(d0.getDate() - (days - 1));
  const from = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const xs = (list ?? []).filter((t) => t.date >= from && t.date <= ref);
  if (!xs.length) return '';
  const groups = new Map<string, Transfusion[]>();
  for (const t of [...xs].sort((a, b) => (tOf(a.date, a.time) < tOf(b.date, b.time) ? -1 : 1))) {
    const k = `${t.date}|${t.component}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const parts = [...groups.values()].map((g) => {
    const first = g[0];
    const last = g[g.length - 1];
    const code = HEMO[first.component].codes[0];
    // antes da primeira bolsa do dia → primeira coleta depois da última
    const before = txResponse(first, labs, list).find((r) => r.code === code)?.before;
    const after = txResponse(last, labs, list).find((r) => r.code === code)?.after;
    const resp = before || after ? ` (${code} ${before ? before.display : 'sem coleta antes'} → ${after ? after.display : 'aguarda coleta'})` : '';
    return `${first.date.slice(8, 10)}/${first.date.slice(5, 7)} ${txDayLabel(g)}${resp}`;
  });
  return `🩸 TRANSFUSÃO: ${parts.join('; ')}`;
}

/** Transfusão encontrada no texto dos exames/evolução, para conferir antes de registrar. */
export interface FoundTransfusion {
  date?: ISODate;
  component: HemoComponent;
  units: number;
  /** "PÓS 2 CH": as coletas do mesmo dia foram depois da transfusão. */
  beforeLabs: boolean;
  /** Motivo para não marcar sozinho (ex.: parece solicitação/reserva, "CP" sem contexto). */
  doubt?: string;
  /** Linha de onde veio. */
  line: string;
}

const PLANNED = /\b(SOLICIT\w*|RESERV\w*|PROGRAM\w*|INDICAD\w*|INDICO|PRESCREV\w*|PRESCRIT\w*|AGUARD\w*|PEDIR|PEDID\w*|SE NECESS\w*|CRUZAD\w*|TIPAGEM|SN\b|S\/N|CASO\b|OFERTAR|PROGRAMAR|REPOR)\b/;
const TX_CONTEXT = /\b(TRANSFUN\w*|TRANSFUS\w*|HEMOTRANSF\w*|RECEB\w*|BOLSAS?|POS|APOS|PLAQ\w*|CONCENTRADO)\b/;

function lineDate(f: string, ref: ISODate): ISODate | undefined {
  const m = f.match(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/);
  if (!m) return undefined;
  const d = +m[1], mo = +m[2];
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return undefined;
  // sem ano: o da referência ("28/12" lido em janeiro é do ano anterior)
  const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : shortDateYear(d, mo, ref);
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Hemotransfusão escrita junto dos exames: "- 15/12: 2CH | HB 8,0", "16/12 (PÓS 2 CH): HB 8,4",
 * "17/12: RECEBEU 1 CP", "RECEBEU 2 BOLSAS DE CH" (na linha de uma data). A data é a da própria
 * linha ou, numa linha sem data, a da última linha datada acima. Solicitação/reserva ("SOLICITO 2 CH",
 * "RESERVA 2 CH") e "CP" sem contexto de transfusão (pode ser comprimido) ficam como dúvida.
 */
export function transfusionsInText(text: string, ref: ISODate): FoundTransfusion[] {
  const out: FoundTransfusion[] = [];
  let cur: ISODate | undefined;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const f = foldSameLength(line.toUpperCase());
    const d = lineDate(f, ref);
    if (d) cur = d;
    for (const t of parseTransfusionText(f)) {
      const post = new RegExp(`\\b(POS|APOS)\\s*-?\\s*${t.units}\\s*(UI?|UNIDADES?|BOLSAS?)?\\s*(DE\\s+)?(CH|CP|PFC|CRIO|CONC|HEMAC|PLAQ|PLASMA)`).test(f);
      let doubt: string | undefined;
      if (PLANNED.test(f)) doubt = 'parece solicitação/reserva, não transfusão feita';
      else if (t.component === 'CP' && !/CONCENTRADO|CPAF|AFERESE/.test(f) && !TX_CONTEXT.test(f)) doubt = '"CP" sem contexto de transfusão (pode ser comprimido)';
      // "PÓS 2 CH" logo depois de "2 CH" (até 2 dias antes): é o controle daquela transfusão, não outra
      const days = (a?: ISODate, b?: ISODate) => (a && b ? (Date.parse(b) - Date.parse(a)) / 86400000 : NaN);
      if (post && out.some((o) => o.component === t.component && o.units === t.units && !o.doubt && days(o.date, cur) >= 0 && days(o.date, cur) <= 2)) continue;
      out.push({ date: cur, component: t.component, units: t.units, beforeLabs: post, doubt, line });
    }
  }
  // mesma linha/data/componente repetida (texto colado duas vezes): uma só
  return out.filter((t, i) => out.findIndex((o) => o.date === t.date && o.component === t.component && o.units === t.units && o.line === t.line) === i);
}

/** Item a conferir na importação. */
export type TxPick = FoundTransfusion & { include: boolean; date: string };

export const txPicks = (found: FoundTransfusion[]): TxPick[] => found.map((t) => ({ ...t, include: !t.doubt && !!t.date, date: t.date ?? '' }));

/**
 * Registra as transfusões marcadas (sem duplicar a mesma data + componente + unidades já salva).
 * Devolve quantas entraram.
 */
export function addPickedTransfusions(adm: { transfusions?: Transfusion[] }, picks: TxPick[], note: string, newId: () => string): number {
  let n = 0;
  for (const t of picks) {
    if (!t.include || !t.date) continue;
    if ((adm.transfusions ?? []).some((y) => y.date === t.date && y.component === t.component && y.units === t.units)) continue;
    (adm.transfusions ??= []).push({ id: newId(), date: t.date, component: t.component, units: t.units, beforeLabs: t.beforeLabs || undefined, notes: note, at: new Date().toISOString() });
    n++;
  }
  return n;
}
