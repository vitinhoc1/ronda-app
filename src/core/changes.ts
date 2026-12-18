// "O que mudou desde a última visita": exames novos, variações bruscas, prescrição (novos,
// alterados, suspensos), débitos fora do padrão e imagens novas — num bloco só.
// Apenas reúne o que já está registrado; não interpreta nem sugere conduta.
import type { Admission, ImagingReport, ISODate, LabResult, Prescription } from './types';
import { abnormality, formatLabLine, lineItems } from './labs/format';
import { deltaAlerts, type DeltaAlert } from './labs/delta';
import { comparePrescriptions } from './prescription';
import { CATEGORY_LABEL, deviceLabel, fluidOn, outputCategory, outputHours } from './outputs';
import { fmtBR, upper } from './util';
import { devicesToReview, type DeviceType } from './devices';

export interface ChangesSince {
  /** Data da última visita antes da atual (undefined = nenhuma registrada). */
  since?: ISODate;
  labs: string[];
  critical: string[];
  deltas: DeltaAlert[];
  rxNew: string[];
  rxChanged: string[];
  rxSuspended: string[];
  rxDates?: { prev?: ISODate; cur: ISODate };
  outputs: string[];
  imaging: string[];
  /** Dispositivos em uso que passaram do tempo para reavaliar a retirada. */
  devices: string[];
  empty: boolean;
}

/** Débito "fora do padrão" (destaque para conferir; não é diagnóstico). */
export const OUTPUT_LIMITS = {
  dreno: { maxMl: 200, aspects: ['HEMATICO', 'PURULENTO', 'BILIOSO', 'ENTERICO', 'FECALOIDE', 'QUILOSO'] },
  sng: { maxMl: 500, aspects: ['BORRA DE CAFE', 'SANGUINOLENTO', 'FECALOIDE'] },
  svd: { minMl: 500, aspects: ['COLURIA', 'HEMATURIA', 'TURVA'] },
  // ostomia de alto débito: ≥ 1500 mL/24 h
  ostomia: { maxMl: 1500, aspects: ['SANGUINOLENTO'] },
};

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

export function outputsOutOfRange(a: Admission, since?: ISODate): string[] {
  const out: string[] = [];
  const recs = (a.outputs ?? []).filter((r) => !since || r.date > since).sort((x, y) => (x.date < y.date ? -1 : 1));
  for (const r of recs) {
    const d = a.devices.find((x) => x.id === r.deviceId);
    const cat = d && outputCategory(d.kind);
    if (!d || !cat) continue;
    const why: string[] = [];
    const lim = OUTPUT_LIMITS[cat];
    // limites são de 24 h: registro de 12 h usa metade
    const h = outputHours(r);
    const per = (v: number) => (h === 12 ? v / 2 : v);
    if (r.ml !== undefined && 'maxMl' in lim && r.ml >= per(lim.maxMl)) why.push(`${r.ml} mL/${h} h (≥ ${per(lim.maxMl)})`);
    if (r.ml !== undefined && 'minMl' in lim && r.ml < per(lim.minMl)) why.push(`${r.ml} mL/${h} h (< ${per(lim.minMl)})`);
    if (r.aspecto && lim.aspects.some((x) => fold(r.aspecto!).includes(x))) why.push(upper(r.aspecto));
    // aumento de mais que o dobro em relação ao registro anterior do mesmo dispositivo
    const prev = (a.outputs ?? []).filter((x) => x.deviceId === r.deviceId && x.date < r.date && x.ml !== undefined && outputHours(x) === h).sort((x, y) => (x.date < y.date ? 1 : -1))[0];
    if (cat !== 'svd' && r.ml !== undefined && prev?.ml !== undefined && prev.ml > 0 && r.ml >= prev.ml * 2 && r.ml - prev.ml >= 100) why.push(`subiu de ${prev.ml} para ${r.ml} mL`);
    if (why.length) out.push(`${fmtBR(r.date).slice(0, 5)} ${upper(deviceLabel(d)) || CATEGORY_LABEL[cat]}: ${[...new Set(why)].join(', ')}`);
  }
  for (const p of a.postOp.filter((x) => !since || x.date > since)) {
    const f = fluidOn(a, p.date);
    if (f.diurese === 'Oligúria' || f.diurese === 'Anúria') out.push(`${fmtBR(p.date).slice(0, 5)} DIURESE: ${upper(f.diurese)}${f.diureseMl !== undefined ? ` ${f.diureseMl} mL` : ''}`);
  }
  return out;
}

export function changesSince(a: Admission, labs: LabResult[], imaging: ImagingReport[], prescriptions: Prescription[], visitDate: ISODate, deviceReview?: Partial<Record<DeviceType, number>>): ChangesSince {
  const since = [...a.visitedDates].filter((d) => d < visitDate).sort().pop();
  const isNew = (r: LabResult) => !since || r.collectedDate > since || r.importedAt.slice(0, 10) > since;
  const fresh = since ? labs.filter(isNew) : [];
  const dates = [...new Set(fresh.map((r) => r.collectedDate))].sort();
  const labLines = dates.map((d) => formatLabLine(fresh, d)).filter(Boolean);
  // críticos entre os resultados novos (ou, sem visita anterior, os da coleta mais recente)
  const lastDate = [...new Set(labs.map((r) => r.collectedDate))].sort().pop();
  const critPool = since ? fresh : labs.filter((r) => r.collectedDate === lastDate);
  const critical = lineItems(critPool.filter((r) => abnormality(r) === 'critical')).map((i) => `${i.text} (${fmtBR(i.r.collectedDate).slice(0, 5)})`);
  const deltas = deltaAlerts(labs).filter((d) => !since || isNew(d.cur as LabResult));

  // Prescrição: a mais recente depois da visita comparada com a vigente na visita anterior
  const rx = [...prescriptions].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.importedAt < y.importedAt ? -1 : 1));
  const cur = rx[rx.length - 1];
  let rxNew: string[] = [], rxChanged: string[] = [], rxSuspended: string[] = [];
  let rxDates: ChangesSince['rxDates'];
  if (cur && since && cur.date > since) {
    const prev = [...rx].reverse().find((p) => p.date <= since) ?? rx[rx.length - 2];
    if (prev && prev !== cur) {
      const c = comparePrescriptions(cur.items, prev);
      rxNew = cur.items.filter((i) => c.changes.get(i.id) === 'novo').map((i) => i.name);
      rxChanged = cur.items.filter((i) => c.changes.get(i.id) === 'alterado').map((i) => i.name);
      rxSuspended = c.suspended.map((i) => i.name);
      rxDates = { prev: prev.date, cur: cur.date };
    }
  }
  const outputs = since ? outputsOutOfRange(a, since) : [];
  const imgs = since ? imaging.filter((i) => (i.date && i.date > since)).map((i) => `${i.date ? `${fmtBR(i.date).slice(0, 5)} ` : ''}${i.title}${i.conclusion ? `: ${i.conclusion}` : ''}`) : [];
  const uniq = (l: string[]) => [...new Set(l)];
  const res: ChangesSince = { since, labs: labLines, critical, deltas, rxNew: uniq(rxNew), rxChanged: uniq(rxChanged), rxSuspended: uniq(rxSuspended), rxDates, outputs, imaging: imgs, devices: devicesToReview(a, visitDate, deviceReview).map((x) => x.text), empty: false };
  res.empty = !labLines.length && !critical.length && !deltas.length && !rxNew.length && !rxChanged.length && !rxSuspended.length && !outputs.length && !imgs.length && !res.devices.length;
  return res;
}

/** Texto do bloco (para copiar). */
export function changesText(c: ChangesSince): string {
  const l: string[] = [`O QUE MUDOU ${c.since ? `DESDE ${fmtBR(c.since)}` : '(SEM VISITA ANTERIOR)'}`];
  if (c.deltas.length) l.push(`VARIAÇÃO BRUSCA: ${c.deltas.map((d) => d.text).join('; ')}`);
  if (c.critical.length) l.push(`CRÍTICOS: ${c.critical.join('; ')}`);
  if (c.labs.length) l.push(`EXAMES NOVOS:\n${c.labs.join('\n')}`);
  if (c.rxNew.length) l.push(`PRESCRIÇÃO – NOVOS: ${c.rxNew.join(', ')}`);
  if (c.rxChanged.length) l.push(`PRESCRIÇÃO – ALTERADOS: ${c.rxChanged.join(', ')}`);
  if (c.rxSuspended.length) l.push(`PRESCRIÇÃO – SUSPENSOS: ${c.rxSuspended.join(', ')}`);
  if (c.outputs.length) l.push(`DÉBITOS FORA DO PADRÃO: ${c.outputs.join('; ')}`);
  if (c.imaging.length) l.push(`IMAGEM: ${c.imaging.join('; ')}`);
  if (c.devices.length) l.push(`DISPOSITIVOS – REAVALIAR RETIRADA: ${c.devices.join('; ')}`);
  return l.join('\n');
}
