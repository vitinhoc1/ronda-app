import type { ISODate, LabResult } from '../types';
import { fmtBR } from '../util';
import { HIDDEN_FROM_LINE, LAB_BY_CODE, LAB_DEFS, STANDARD_ORDER } from './catalog';

type LabLike = Pick<LabResult, 'code' | 'display' | 'value' | 'refLow' | 'refHigh' | 'flag' | 'critical' | 'collectedDate' | 'collectedTime' | 'unit'> & { sample?: string } & { importedAt?: string; status?: LabResult['status']; corrected?: boolean };

export type Abnormality = 'high' | 'low' | 'critical' | 'flag' | null;

export function abnormality(r: LabLike, critical?: Record<string, { low?: number; high?: number }>): Abnormality {
  const baseCode = r.code.replace(/_ABS$/, '');
  const def = LAB_BY_CODE.get(baseCode);
  const crit = critical?.[baseCode] ?? def?.critical;
  if (r.critical || r.flag === 'HH' || r.flag === 'LL') return 'critical';
  if (r.value !== null && crit && !r.code.endsWith('_ABS')) {
    if (crit.low !== undefined && r.value < crit.low) return 'critical';
    if (crit.high !== undefined && r.value > crit.high) return 'critical';
  }
  if (r.flag === 'H') return 'high';
  if (r.flag === 'L') return 'low';
  const low = r.refLow ?? (r.code.endsWith('_ABS') ? undefined : def?.ref?.[0]);
  const high = r.refHigh ?? (r.code.endsWith('_ABS') ? undefined : def?.ref?.[1]);
  if (r.value !== null) {
    if (high !== undefined && r.value > high) return 'high';
    if (low !== undefined && r.value < low) return 'low';
  }
  if (r.flag === 'A') return 'flag';
  return null;
}

/** Escolhe um resultado por código numa data: prioriza corrigido/definitivo/mais recente. */
export function pickPerCode<T extends LabLike>(results: T[]): Map<string, T> {
  const m = new Map<string, T>();
  const score = (r: T) => (r.corrected ? 4 : 0) + (r.status === 'final' || !r.status ? 2 : 0);
  for (const r of results) {
    const cur = m.get(r.code);
    if (!cur) { m.set(r.code, r); continue; }
    const a = score(r), b = score(cur);
    if (a > b) m.set(r.code, r);
    else if (a === b) {
      const ka = `${r.collectedTime ?? ''}${r.importedAt ?? ''}`;
      const kb = `${cur.collectedTime ?? ''}${cur.importedAt ?? ''}`;
      if (ka > kb) m.set(r.code, r);
    }
  }
  return m;
}

/** Rótulos curtos de exibição quando diferem do código. */
export const DISPLAY_LABEL: Record<string, string> = { TP_ATIV: 'AP', HBA1C: 'HBA1C', SATO2: 'SATO2' };
const PCT_SUFFIX = new Set(['TP_ATIV', 'HBA1C']);

const EXTRA_ORDER = ['NEUT', 'GI', 'MIELO', 'METAMIELO', ...LAB_DEFS.map((d) => d.code)];

/** Itens da linha resumida, na ordem padronizada e sem presumir valores. */
export function lineItems<T extends LabLike>(results: T[]): { label: string; text: string; r: T }[] {
  const per = pickPerCode(results);
  const items: { label: string; text: string; r: T }[] = [];
  const used = new Set<string>();
  const show = (code: string, label = DISPLAY_LABEL[code] ?? code) => {
    let r = per.get(code);
    let isAbs = false;
    if (!r && LAB_BY_CODE.get(code)?.percent) { r = per.get(code + '_ABS'); isAbs = !!r; }
    if (!r) return;
    used.add(code); used.add(code + '_ABS');
    const pct = (!isAbs && LAB_BY_CODE.get(code)?.percent && r.unit === '%') || PCT_SUFFIX.has(code);
    items.push({ label, text: `${label} ${r.display}${pct ? '%' : ''}`, r });
  };
  for (const c of STANDARD_ORDER) show(c);
  // NEUT só quando o laboratório não discriminou segmentados
  if (!used.has('SEG') && !used.has('BAST')) show('NEUT');
  used.add('NEUT'); used.add('NEUT_ABS');
  for (const c of EXTRA_ORDER) if (!used.has(c) && !HIDDEN_FROM_LINE.has(c)) show(c);
  for (const [code] of per) {
    const base = code.replace(/_ABS$/, '');
    if (!used.has(code) && !used.has(base) && !HIDDEN_FROM_LINE.has(base)) show(base);
  }
  return items;
}

/** Identifica a coleta dentro do dia: horário e/ou amostra. */
export const collectionKey = (r: { collectedTime?: string; sample?: string }) => `${r.collectedTime ?? ''}|${r.sample ?? ''}`;

export interface Collection<T> { key: string; time?: string; sample?: string; label: string; results: T[] }

/**
 * Coletas de uma data, em ordem (horário; depois número da amostra; sem identificação por último
 * quando há amostras numeradas, pois é o resultado atual do laudo). Coletas nunca são juntadas.
 */
export function collectionsOn<T extends LabLike>(results: T[], date: ISODate): Collection<T>[] {
  const m = new Map<string, T[]>();
  for (const r of results) if (r.collectedDate === date) m.set(collectionKey(r), [...(m.get(collectionKey(r)) ?? []), r]);
  const list = [...m.entries()].map(([key, rs]) => ({ key, time: rs[0].collectedTime, sample: rs[0].sample, results: rs }));
  const rank = (c: { time?: string; sample?: string }) => {
    if (c.time) return `0${c.time}`;
    if (c.sample && /^\d+$/.test(c.sample)) return `1${c.sample.padStart(12, '0')}`;
    if (c.sample) return `1${c.sample}`;
    // sem horário/amostra: primeira coleta quando as outras são ordinais ("2", "3"); senão, a atual (última)
    return list.some((x) => x.sample && x.sample.length > 3) ? '2' : '0';
  };
  list.sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
  return list.map((c, i) => ({ ...c, label: list.length < 2 ? '' : c.time ? c.time : `${i + 1}ª coleta` }));
}

/** "DD/MM/AAAA – HB 10,6 | HT 32,6 | ..." (apenas resultados da mesma data; uma linha por coleta). */
export function formatLabLine<T extends LabLike>(results: T[], date?: ISODate): string {
  const d = date ?? results[0]?.collectedDate;
  if (d) {
    const cols = collectionsOn(results, d);
    if (cols.length > 1) {
      return cols
        .map((c) => { const items = lineItems(c.results); return items.length ? `${fmtBR(d)} ${c.time ?? `(${c.label})`} – ${items.map((i) => i.text).join(' | ')}` : ''; })
        .filter(Boolean)
        .join('\n');
    }
  }
  const sameDate = date ? results.filter((r) => r.collectedDate === date) : results;
  const items = lineItems(sameDate);
  if (!items.length) return '';
  return `${d ? fmtBR(d) : 'DATA NÃO CONFIRMADA'} – ${items.map((i) => i.text).join(' | ')}`;
}

export function groupByDate<T extends LabLike>(results: T[]): Map<ISODate, T[]> {
  const m = new Map<ISODate, T[]>();
  for (const r of results) {
    const l = m.get(r.collectedDate) ?? [];
    l.push(r);
    m.set(r.collectedDate, l);
  }
  return new Map([...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)));
}

/**
 * Exames "atuais" para a evolução: os da data da visita; se não houver,
 * informa ausência e oferece os últimos com a data original.
 */
export function currentLabs<T extends LabLike>(results: T[], visitDate: ISODate): { date?: ISODate; isToday: boolean; results: T[] } {
  const today = results.filter((r) => r.collectedDate === visitDate);
  if (today.length) return { date: visitDate, isToday: true, results: today };
  const past = results.filter((r) => r.collectedDate < visitDate).map((r) => r.collectedDate).sort();
  const last = past[past.length - 1];
  if (!last) return { isToday: false, results: [] };
  return { date: last, isToday: false, results: results.filter((r) => r.collectedDate === last) };
}

/** Variação em relação ao resultado anterior do mesmo exame. */
export function trendOf(all: LabLike[], r: LabLike): { prev?: LabLike; delta?: number; dir: 'up' | 'down' | 'same' | 'none' } {
  if (r.value === null) return { dir: 'none' };
  const key = `${r.collectedDate}${r.collectedTime ?? ''}`;
  const prev = all
    .filter((x) => x.code === r.code && x.value !== null && `${x.collectedDate}${x.collectedTime ?? ''}` < key)
    .sort((a, b) => (`${a.collectedDate}${a.collectedTime ?? ''}` < `${b.collectedDate}${b.collectedTime ?? ''}` ? 1 : -1))[0];
  if (!prev || prev.value === null) return { dir: 'none' };
  const delta = r.value - prev.value;
  return { prev, delta, dir: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same' };
}

/** Linhas de cada data selecionada, da mais antiga para a mais recente. */
export function formatSelectedDates<T extends LabLike>(results: T[], dates: ISODate[]): string {
  return [...dates].sort().map((d) => formatLabLine(results, d)).filter(Boolean).join('\n');
}
