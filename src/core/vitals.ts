// Tabela de sinais vitais copiada do sistema (colunas = aferições por data/hora; linhas = sinais).
// Gera a série de aferições, o resumo mínimo–máximo de cada sinal e os alertas de alteração.
// "0,0" no sistema = não aferido: não entra no resumo nem nos alertas (não se inventa valor).

import type { ISODateTime, VitalSigns } from './types';
import { foldSameLength } from './labs/parse';

export type VitalKey = 'temp' | 'fc' | 'fr' | 'pas' | 'pad' | 'pam' | 'sat' | 'glic';
export interface VitalPoint { at: ISODateTime; v: VitalSigns }

const SIGNS: [RegExp, VitalKey][] = [
  [/^(TEMPERATURA|TEMP\b|TAX\b|T\.?AX\b)/, 'temp'],
  [/^(FREQUENCIA CARD|FC\b)/, 'fc'],
  [/^(FREQUENCIA RESP|FR\b)/, 'fr'],
  [/^(PRESSAO ART(ERIAL)? SIST|PAS\b)/, 'pas'],
  [/^(PRESSAO ART(ERIAL)? DIAST|PAD\b)/, 'pad'],
  [/^(PRESSAO ART(ERIAL)? MEDIA|PAM\b)/, 'pam'],
  [/^(SATURACAO|SAT\b|SPO2|SATO2)/, 'sat'],
  [/^(GLICEMIA|GLIC\b|HGT\b|DXT\b|GLICOSE CAPILAR)/, 'glic'],
];
export const VITAL_ORDER: VitalKey[] = ['temp', 'fc', 'fr', 'pas', 'pad', 'pam', 'sat', 'glic'];
export const VITAL_LABEL: Record<VitalKey, string> = { temp: 'TEMP', fc: 'FC', fr: 'FR', pas: 'PAS', pad: 'PAD', pam: 'PAM', sat: 'SAT', glic: 'GLIC' };

const DT = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(?:[ÀA]S|-|,)?\s*(\d{1,2}):(\d{2})/gi;

const fold = (s: string) => foldSameLength(s.toUpperCase());
const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10).replace('.', ','));
const toNum = (s?: string) => (s ? Number(s.replace(',', '.')) : NaN);

/** Lê a tabela. Devolve as aferições (uma por coluna/data-hora) ou nada se não for uma tabela de sinais vitais. */
export function parseVitalsTable(text: string): VitalPoint[] {
  const lines = text.replace(/\r/g, '').split('\n');
  // cabeçalho: a primeira linha com 2+ datas/horas
  let cols: string[] = [];
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const ds = [...lines[i].matchAll(DT)];
    if (ds.length >= 1 && (ds.length >= 2 || /SINAL/i.test(lines[i]))) {
      cols = ds.map((m) => `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}:00`);
      start = i + 1;
      break;
    }
  }
  if (!cols.length) return [];
  const values = new Map<VitalKey, (number | undefined)[]>();
  let cur: VitalKey | undefined;
  for (const raw of lines.slice(start)) {
    let line = raw.trim();
    if (!line) continue;
    const f = fold(line);
    const sign = SIGNS.find(([re]) => re.test(f))?.[1];
    if (sign) {
      cur = sign;
      if (!values.has(cur)) values.set(cur, []);
      // o que vem depois do nome do sinal (na mesma linha, separado por tabulação)
      const tab = line.indexOf('\t');
      line = tab >= 0 ? line.slice(tab + 1) : '';
    }
    if (!cur) continue;
    const rest = line.replace(/\([^)]*\)/g, ' ').replace(/\b(status|sinal_menos|sinal_mais|sinal_igual)\b/gi, ' ');
    for (const m of rest.matchAll(/(?:^|[\s\t|;])(\d{1,3}(?:[.,]\d+)?)(?=$|[\s\t|;%])/g)) {
      const n = Number(m[1].replace(',', '.'));
      values.get(cur)!.push(n > 0 ? n : undefined); // 0,0 = não aferido
    }
  }
  return cols.map((at, i) => {
    const v: VitalSigns = {};
    for (const [k, list] of values) { const n = list[i]; if (n !== undefined) v[k] = fmtNum(n); }
    return { at, v };
  }).filter((p) => Object.keys(p.v).length > 0);
}

/**
 * Mesma tabela lida do print (OCR célula a célula): linha do cabeçalho com as datas/horas, uma linha
 * por sinal. O valor de cada célula fica preso à coluna da sua data/hora. "0,0" ou célula vazia = não aferido.
 */
/** Faixa possível de cada sinal: fora dela é erro de leitura (fica em branco para conferir). */
const PLAUSIBLE: Record<VitalKey, [number, number]> = { temp: [30, 45], fc: [20, 250], fr: [4, 80], pas: [40, 300], pad: [15, 200], pam: [20, 250], sat: [40, 100], glic: [10, 1000] };

export function parseVitalsCells(rows: string[][], dropped?: string[]): VitalPoint[] {
  const DTi = new RegExp(DT.source, 'i');
  const dates = (r: string[]) => r.filter((c) => DTi.test(c.replace(/\s+/g, ' '))).length;
  const hi = rows.findIndex((r) => dates(r) >= 2 || (dates(r) >= 1 && /SINAL/i.test(r.join(' '))));
  if (hi < 0) return [];
  const cols = new Map<number, ISODateTime>();
  rows[hi].forEach((c, i) => {
    const m = DTi.exec(c.replace(/\s+/g, ' '));
    if (m) cols.set(i, `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}:00`);
  });
  // coluna do nome do sinal com data ou com valor = colunas misturadas na leitura: não usa a tabela
  if (cols.has(0)) return [];
  const pts = new Map<number, VitalSigns>([...cols.keys()].map((i) => [i, {}]));
  let signs = 0;
  for (const r of rows.slice(hi + 1)) {
    const label = fold((r[0] ?? '').replace(/\s+/g, ' ').trim());
    const sign = SIGNS.find(([re]) => re.test(label))?.[1];
    if (!sign) continue;
    if (/\d{2,3}[.,]\d/.test(label.replace(/\([^)]*\)?/g, ' '))) return [];
    signs++;
    for (const [i, v] of pts) {
      const cell = (r[i] ?? '').replace(/\([^)]*\)?/g, ' ');
      const m = cell.match(/(?:^|[^\d])(\d{1,3}[.,]\d)(?!\d)/) ?? cell.match(/(?:^|[^\d])(\d{1,3})(?![\d.,])/);
      const n = toNum(m?.[1]);
      if (!(n > 0)) continue; // 0,0 ou vazio = não aferido
      const [lo, hi2] = PLAUSIBLE[sign];
      if (n < lo || n > hi2) { dropped?.push(`${VITAL_LABEL[sign]} ${fmtNum(n)} (${cols.get(i)!.slice(8, 10)}/${cols.get(i)!.slice(5, 7)} ${cols.get(i)!.slice(11, 16)})`); continue; }
      v[sign] = fmtNum(n);
    }
  }
  if (!signs) return [];
  return [...cols].map(([i, at]) => ({ at, v: pts.get(i)! })).filter((p) => Object.keys(p.v).length > 0).sort((a, b) => (a.at < b.at ? -1 : 1));
}

export interface VitalRange { key: VitalKey; min: number; max: number; minAt: ISODateTime; maxAt: ISODateTime; n: number }

export function vitalRanges(points: VitalPoint[]): VitalRange[] {
  const out: VitalRange[] = [];
  for (const key of VITAL_ORDER) {
    let r: VitalRange | undefined;
    for (const p of points) {
      const n = toNum(p.v[key]);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (!r) { r = { key, min: n, max: n, minAt: p.at, maxAt: p.at, n: 1 }; continue; }
      r.n++;
      if (n < r.min) { r.min = n; r.minAt = p.at; }
      if (n > r.max) { r.max = n; r.maxAt = p.at; }
    }
    if (r) out.push(r);
  }
  return out;
}

/** "TEMP 34,5–36,7 | FC 52–61 | …" */
export function vitalsSummary(points: VitalPoint[]): string {
  return vitalRanges(points).map((r) => `${VITAL_LABEL[r.key]} ${r.min === r.max ? fmtNum(r.min) : `${fmtNum(r.min)}–${fmtNum(r.max)}`}`).join(' | ');
}

export interface VitalAlert { label: string; key: VitalKey; value: number; at: ISODateTime }

/** Limites usados nos alertas (adulto). */
export const VITAL_LIMITS = {
  tempLow: 35, tempHigh: 37.8, fcLow: 60, fcHigh: 100, frLow: 12, frHigh: 20,
  pasHigh: 140, padHigh: 90, pasLow: 90, pamLow: 65, satLow: 94, glicLow: 70, glicHigh: 180,
};

export function vitalAlerts(points: VitalPoint[]): VitalAlert[] {
  const L = VITAL_LIMITS;
  const r = new Map(vitalRanges(points).map((x) => [x.key, x]));
  const out: VitalAlert[] = [];
  const low = (key: VitalKey, lim: number, label: string) => { const x = r.get(key); if (x && x.min < lim) out.push({ label, key, value: x.min, at: x.minAt }); };
  const high = (key: VitalKey, lim: number, label: string, gte = false) => { const x = r.get(key); if (x && (gte ? x.max >= lim : x.max > lim)) out.push({ label, key, value: x.max, at: x.maxAt }); };
  high('temp', L.tempHigh, 'FEBRE', true); low('temp', L.tempLow, 'HIPOTERMIA');
  low('fc', L.fcLow, 'BRADICARDIA'); high('fc', L.fcHigh, 'TAQUICARDIA');
  low('fr', L.frLow, 'BRADIPNEIA'); high('fr', L.frHigh, 'TAQUIPNEIA');
  const pas = r.get('pas'), pad = r.get('pad');
  if ((pas && pas.max >= L.pasHigh) || (pad && pad.max >= L.padHigh)) {
    const usePas = pas && pas.max >= L.pasHigh;
    out.push({ label: 'HIPERTENSÃO', key: usePas ? 'pas' : 'pad', value: usePas ? pas!.max : pad!.max, at: usePas ? pas!.maxAt : pad!.maxAt });
  }
  low('pas', L.pasLow, 'HIPOTENSÃO');
  if (!out.some((a) => a.label === 'HIPOTENSÃO')) low('pam', L.pamLow, 'HIPOTENSÃO');
  low('sat', L.satLow, 'SAT BAIXA');
  low('glic', L.glicLow, 'HIPOGLICEMIA'); high('glic', L.glicHigh, 'HIPERGLICEMIA');
  return out;
}

const atBR = (at: string) => `${at.slice(8, 10)}/${at.slice(5, 7)} ${at.slice(11, 16)}`;

/** "BRADICARDIA (FC 52 em 16/12 06:00) · …" */
export function alertsText(alerts: VitalAlert[]): string {
  return alerts.map((a) => `${a.label} (${VITAL_LABEL[a.key]} ${fmtNum(a.value)}${a.key === 'sat' ? '%' : ''} em ${atBR(a.at)})`).join(' · ');
}

/** Período coberto: "16/12 01:00 a 17/12 14:30". */
export function vitalsPeriod(points: VitalPoint[]): string {
  if (!points.length) return '';
  const s = [...points].sort((a, b) => (a.at < b.at ? -1 : 1));
  return s.length === 1 ? atBR(s[0].at) : `${atBR(s[0].at)} a ${atBR(s[s.length - 1].at)}`;
}

/** Bloco para o prontuário/evolução. */
export function vitalsBlock(points: VitalPoint[]): string {
  if (!points.length) return '';
  const al = vitalAlerts(points);
  return [`SSVV (${vitalsPeriod(points)}, ${points.length} aferições): ${vitalsSummary(points)}`, al.length ? `ALTERAÇÕES: ${alertsText(al)}` : 'SEM ALTERAÇÕES NOS LIMITES USADOS'].join('\n');
}

/** Aferições da última tabela colada (o período que o médico trouxe do sistema). */
export function latestVitalBatch(series: { at: ISODateTime; v: VitalSigns; batch?: string }[] | undefined): VitalPoint[] {
  if (!series?.length) return [];
  const last = [...series].sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  return series.filter((p) => p.batch === last.batch).sort((a, b) => (a.at < b.at ? -1 : 1));
}

/** Junta as aferições novas à série (mesma data/hora: fica a nova). */
export function mergeVitalSeries(series: { at: ISODateTime; v: VitalSigns; batch?: string }[] | undefined, points: VitalPoint[], batch: string) {
  const ats = new Set(points.map((p) => p.at));
  return [...(series ?? []).filter((p) => !ats.has(p.at)), ...points.map((p) => ({ ...p, batch }))].sort((a, b) => (a.at < b.at ? -1 : 1)).slice(-400);
}
