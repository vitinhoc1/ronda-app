// Variação brusca entre coletas consecutivas do mesmo exame (além dos críticos absolutos).
// Compara a coleta mais recente com a anterior, na ordem real (data, horário, nº da coleta).
import type { ISODate, LabResult } from '../types';
import { brNumber, fmtBR } from '../util';
import { LAB_BY_CODE } from './catalog';
import { collectionsOn } from './format';

type LabLike = Pick<LabResult, 'code' | 'value' | 'display' | 'collectedDate' | 'collectedTime' | 'refLow' | 'refHigh' | 'flag' | 'critical' | 'unit'> & { sample?: string; importedAt?: string; status?: LabResult['status']; corrected?: boolean };

export interface DeltaRule {
  code: string;
  dir: 'up' | 'down' | 'both';
  /** Diferença absoluta mínima (na unidade do exame). */
  abs?: number;
  /** Variação relativa mínima (0,5 = 50%). */
  rel?: number;
  /** Com regra relativa: diferença absoluta mínima para não alarmar valores baixos (creat 0,4 → 0,6). */
  minAbs?: number;
}

export const DELTA_RULES: DeltaRule[] = [
  { code: 'HB', dir: 'down', abs: 2 },
  { code: 'HT', dir: 'down', abs: 6 },
  { code: 'PLAQ', dir: 'down', rel: 0.5, minAbs: 30000 },
  { code: 'CREAT', dir: 'up', rel: 0.5, minAbs: 0.3 },
  { code: 'URE', dir: 'up', rel: 1, minAbs: 30 },
  { code: 'K', dir: 'both', abs: 1 },
  { code: 'NA', dir: 'both', abs: 8 },
  { code: 'LEUCO', dir: 'up', rel: 0.5, minAbs: 4000 },
  { code: 'PCR', dir: 'up', rel: 1, minAbs: 5 },
  { code: 'LACT', dir: 'up', rel: 0.5 },
  { code: 'BT', dir: 'up', rel: 1, minAbs: 1 },
  { code: 'RNI', dir: 'up', abs: 0.5 },
];

export interface DeltaAlert {
  code: string;
  label: string;
  prev: LabLike;
  cur: LabLike;
  delta: number;
  /** "HB 10,5 → 8,3 (−2,2) · 15/12 → 16/12" */
  text: string;
}

/** Pontos de um exame em ordem cronológica, uma por coleta (coletas do mesmo dia nunca juntadas). */
function series(all: LabLike[], code: string): LabLike[] {
  const rs = all.filter((r) => r.code === code && r.value !== null && r.status !== 'preliminar');
  const dates = [...new Set(rs.map((r) => r.collectedDate))].sort();
  const out: LabLike[] = [];
  for (const d of dates) for (const c of collectionsOn(rs, d)) out.push(c.results[c.results.length - 1]);
  return out;
}

const when = (r: LabLike, withTime: boolean) => `${fmtBR(r.collectedDate).slice(0, 5)}${withTime && r.collectedTime ? ` ${r.collectedTime}` : ''}`;

/** Alertas de variação brusca da coleta mais recente em relação à anterior. `since`: só se a mais recente for desta data em diante. */
export function deltaAlerts(all: LabLike[], since?: ISODate, rules: DeltaRule[] = DELTA_RULES): DeltaAlert[] {
  const out: DeltaAlert[] = [];
  for (const rule of rules) {
    const s = series(all, rule.code);
    if (s.length < 2) continue;
    const cur = s[s.length - 1];
    const prev = s[s.length - 2];
    if (since && cur.collectedDate < since) continue;
    const a = prev.value!;
    const b = cur.value!;
    const d = b - a;
    if (rule.dir === 'up' && d <= 0) continue;
    if (rule.dir === 'down' && d >= 0) continue;
    const absHit = rule.abs !== undefined && Math.abs(d) >= rule.abs - 1e-9;
    const relHit = rule.rel !== undefined && a !== 0 && Math.abs(d) / Math.abs(a) >= rule.rel - 1e-9 && (rule.minAbs === undefined || Math.abs(d) >= rule.minAbs);
    if (!absHit && !relHit) continue;
    const def = LAB_BY_CODE.get(rule.code);
    const dec = def?.decimals ?? (Number.isInteger(a) && Number.isInteger(b) ? 0 : 1);
    const pct = a !== 0 ? Math.round((d / Math.abs(a)) * 100) : undefined;
    const sameDay = cur.collectedDate === prev.collectedDate;
    const change = rule.rel !== undefined && pct !== undefined ? `${pct > 0 ? '+' : ''}${pct}%` : `${d > 0 ? '+' : '−'}${brNumber(Math.abs(d), dec)}`;
    out.push({
      code: rule.code,
      label: def?.label ?? rule.code,
      prev,
      cur,
      delta: d,
      text: `${rule.code} ${prev.display} → ${cur.display} (${change}) · ${sameDay ? `${when(cur, false)}, ${prev.collectedTime ?? 'coleta anterior'} → ${cur.collectedTime ?? 'nova coleta'}` : `${when(prev, false)} → ${when(cur, false)}`}`,
    });
  }
  return out;
}
