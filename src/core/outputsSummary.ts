// Resumo de débitos, diurese e balanço hídrico para a Visão geral.
// Mostra só o que foi registrado; um registro antigo aparece com a data dele, nunca como se fosse de hoje.
import type { Admission, ISODate, LabResult } from './types';
import { CATEGORY_LABEL, deviceLabel, diureseMlKgH, fluidOn, fmtBH, fmtMlKgH, formatOutput, outputCategory, outputDelta, outputDevices, outputHours, outputOn, outputsOf } from './outputs';
import { OUTPUT_LIMITS } from './changes';
import { upper } from './util';

export interface SummaryRow {
  label: string;
  /** Texto do valor; vazio quando nunca houve registro. */
  value: string;
  /** Data do registro mostrado (undefined = sem registro). */
  date?: ISODate;
  isToday: boolean;
  /** Variação em relação ao registro anterior do mesmo período (mL). */
  delta?: number;
  /** Fora do padrão (destaque para conferir; não é diagnóstico). */
  flag?: string;
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

export function outputsSummary(a: Admission, date: ISODate): { rows: SummaryRow[]; missing: number } {
  const rows: SummaryRow[] = [];
  let missing = 0;
  for (const d of outputDevices(a).active) {
    const cat = outputCategory(d.kind);
    if (!cat) continue;
    const label = upper(deviceLabel(d)) || CATEGORY_LABEL[cat];
    const today = outputOn(a, d.id, date);
    if (!today) missing++;
    const r = today ?? outputsOf(a, d.id).find((x) => x.date < date);
    if (!r) { rows.push({ label, value: '', isToday: false }); continue; }
    const lim = OUTPUT_LIMITS[cat];
    const h = outputHours(r);
    const per = (v: number) => (h === 12 ? v / 2 : v);
    let flag: string | undefined;
    if (r.ml !== undefined && 'maxMl' in lim && r.ml >= per(lim.maxMl)) flag = `≥ ${per(lim.maxMl)} mL/${h} h`;
    else if (r.ml !== undefined && 'minMl' in lim && r.ml < per(lim.minMl)) flag = `< ${per(lim.minMl)} mL/${h} h`;
    else if (r.aspecto && lim.aspects.some((x) => fold(r.aspecto!).includes(x))) flag = upper(r.aspecto);
    rows.push({ label, value: formatOutput(r) || '—', date: r.date, isToday: r.date === date, delta: outputDelta(a, d.id, r.date), flag });
  }
  // Diurese e balanço: do dia; se não houver, o último registro com a data dele
  const days = [...a.postOp].sort((x, y) => (x.date < y.date ? 1 : -1)).filter((x) => x.date <= date);
  const diuDay = days.find((x) => x.diurese || x.diureseMl !== undefined);
  if (diuDay) {
    const f = fluidOn(a, diuDay.date);
    const rate = diureseMlKgH(f.diureseMl, f.diureseHoras, f.pesoKg);
    const value = [f.diurese ? upper(f.diurese) : '', f.diureseMl !== undefined ? `${f.diureseMl} ML/${f.diureseHoras}H` : '', rate !== undefined ? `(${fmtMlKgH(rate)})` : ''].filter(Boolean).join(' ');
    const flag = f.diurese === 'Oligúria' || f.diurese === 'Anúria' ? upper(f.diurese) : rate !== undefined && rate < 0.5 ? '< 0,5 mL/kg/h' : undefined;
    rows.push({ label: 'DIURESE', value, date: diuDay.date, isToday: diuDay.date === date, flag });
  }
  const bhDay = days.find((x) => x.balancoHidrico !== undefined);
  if (bhDay) rows.push({ label: 'BALANÇO HÍDRICO', value: fmtBH(bhDay.balancoHidrico!), date: bhDay.date, isToday: bhDay.date === date });
  return { rows, missing };
}

// ---------- Curvas e histórico ----------

export interface OutputSeries {
  /** Código único da série (usado no gráfico). */
  code: string;
  group: 'debito' | 'diurese' | 'bh';
  /** Pontos como resultados (reaproveita o gráfico de exames). Só valores registrados. */
  results: LabResult[];
}

const point = (a: Admission, code: string, i: number, value: number, date: ISODate): LabResult =>
  ({ id: `${code}#${i}`, admissionId: a.id, code, name: code, value, display: String(value), unit: 'mL', collectedDate: date, importedAt: '', status: 'final', source: 'manual' });

/** Séries de débito por dispositivo (24 h e 12 h separados), diurese e balanço hídrico. */
export function outputSeries(a: Admission): OutputSeries[] {
  const out: OutputSeries[] = [];
  const { active, removed } = outputDevices(a);
  const used = new Map<string, number>();
  for (const d of [...active, ...removed]) {
    const cat = outputCategory(d.kind);
    if (!cat) continue;
    let base = upper(deviceLabel(d)) || CATEGORY_LABEL[cat];
    const n = (used.get(base) ?? 0) + 1; used.set(base, n);
    if (n > 1) base = `${base} (${n})`;
    if (d.removedAt) base = `${base} – RETIRADO`;
    const recs = outputsOf(a, d.id).filter((r) => r.ml !== undefined).reverse();
    for (const h of [24, 12] as const) {
      const pts = recs.filter((r) => outputHours(r) === h);
      if (!pts.length) continue;
      const code = `${base} ${h} H`;
      out.push({ code, group: 'debito', results: pts.map((r, i) => point(a, code, i, r.ml!, r.date)) });
    }
  }
  const days = [...a.postOp].sort((x, y) => (x.date < y.date ? -1 : 1));
  for (const h of [24, 12] as const) {
    const pts = days.filter((d) => d.diureseMl !== undefined && (d.diureseHoras ?? 24) === h);
    const code = `DIURESE ${h} H`;
    if (pts.length) out.push({ code, group: 'diurese', results: pts.map((d, i) => point(a, code, i, d.diureseMl!, d.date)) });
  }
  const bh = days.filter((d) => d.balancoHidrico !== undefined);
  if (bh.length) out.push({ code: 'BALANÇO HÍDRICO', group: 'bh', results: bh.map((d, i) => point(a, 'BALANÇO HÍDRICO', i, d.balancoHidrico!, d.date)) });
  return out;
}

/** Histórico dia a dia (mais recente primeiro), só com o que foi registrado em cada dia. */
export function outputsHistory(a: Admission, upto: ISODate): { date: ISODate; items: { label: string; value: string }[] }[] {
  const byDate = new Map<ISODate, { label: string; value: string }[]>();
  const add = (date: ISODate, label: string, value: string) => {
    if (date > upto || !value) return;
    (byDate.get(date) ?? byDate.set(date, []).get(date)!).push({ label, value });
  };
  const { active, removed } = outputDevices(a);
  for (const d of [...active, ...removed]) {
    const cat = outputCategory(d.kind);
    if (!cat) continue;
    const label = upper(deviceLabel(d)) || CATEGORY_LABEL[cat];
    for (const r of outputsOf(a, d.id)) add(r.date, label, formatOutput(r));
  }
  for (const p of a.postOp) {
    const f = fluidOn(a, p.date);
    const rate = diureseMlKgH(f.diureseMl, f.diureseHoras, f.pesoKg);
    add(p.date, 'DIURESE', [f.diurese ? upper(f.diurese) : '', f.diureseMl !== undefined ? `${f.diureseMl} ML/${f.diureseHoras}H` : '', rate !== undefined ? `(${fmtMlKgH(rate)})` : ''].filter(Boolean).join(' '));
    if (f.balancoHidrico !== undefined) add(p.date, 'BH', fmtBH(f.balancoHidrico));
  }
  return [...byDate].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([date, items]) => ({ date, items }));
}
