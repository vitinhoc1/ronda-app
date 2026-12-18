// Débitos de SNG, SVD, drenos e ostomias: um registro por dispositivo por dia (de 24 h ou de 12 h).
// Só o que for registrado pelo médico; nada é estimado ou repetido de dias anteriores.
import type { Admission, Device, ISODate, OutputRecord } from './types';
import { daysBetween, fmtBR, upper } from './util';

export type OutputCategory = 'sng' | 'svd' | 'dreno' | 'ostomia';

/** Classifica o dispositivo; undefined = não tem débito acompanhado aqui (CVC, PICC, SNE…). */
export function outputCategory(kind: string): OutputCategory | undefined {
  const k = kind.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/\bSNE\b|ENTERAL/.test(k)) return undefined;
  if (/\bSNG\b|\bSOG\b|NASOGASTR|OROGASTR/.test(k)) return 'sng';
  if (/\bSVD\b|\bSVA\b|VESICAL|FOLEY|CISTOSTOMIA/.test(k)) return 'svd';
  if (/DRENO|DRENAGEM|PIGTAIL|BLAKE|PENROSE|PORTOVAC|TORACIC|KEHR|\bJP\b|JACKSON/.test(k)) return 'dreno';
  // colostomia, ileostomia, urostomia… (gastro/jejunostomia de alimentação ficam de fora)
  if (/\b[EO]STOMIA\b|COLOSTOMIA|ILEOSTOMIA|UROSTOMIA|TRANSVERSOSTOMIA|SIGMOIDOSTOMIA|CECOSTOMIA|\bESTOMA\b/.test(k)) return 'ostomia';
  return undefined;
}

export const ASPECTS: Record<OutputCategory, string[]> = {
  sng: ['Claro', 'Bilioso', 'Esverdeado', 'Borra de café', 'Sanguinolento', 'Fecaloide'],
  svd: ['Citrino', 'Concentrada', 'Colúria', 'Hematúria', 'Turva'],
  dreno: ['Seroso', 'Serossanguinolento', 'Hemático', 'Seropurulento', 'Purulento', 'Bilioso', 'Entérico', 'Fecaloide', 'Quiloso'],
  ostomia: ['Fezes formadas', 'Pastoso', 'Semilíquido', 'Líquido', 'Bilioso', 'Com gases', 'Sanguinolento', 'Sem débito'],
};

export const CATEGORY_LABEL: Record<OutputCategory, string> = { sng: 'SNG', svd: 'SVD', dreno: 'Dreno', ostomia: 'Ostomia' };

export function deviceLabel(d: Device): string {
  return [d.kind, d.site].filter(Boolean).join(' ');
}

/** Dispositivos com débito: ativos, e retirados que tenham registros. */
export function outputDevices(a: Admission): { active: Device[]; removed: Device[] } {
  const recs = a.outputs ?? [];
  const list = a.devices.filter((d) => outputCategory(d.kind));
  const order = (d: Device) => ['sng', 'svd', 'dreno', 'ostomia'].indexOf(outputCategory(d.kind)!);
  const sort = (x: Device[]) => x.sort((p, q) => order(p) - order(q) || (p.insertedAt ?? '').localeCompare(q.insertedAt ?? ''));
  return {
    active: sort(list.filter((d) => !d.removedAt)),
    removed: sort(list.filter((d) => d.removedAt && recs.some((r) => r.deviceId === d.id))),
  };
}

export function hasOutputs(a: Admission): boolean {
  const o = outputDevices(a);
  return o.active.length > 0 || o.removed.length > 0;
}

/** Registros do dispositivo, do mais recente para o mais antigo. */
export function outputsOf(a: Admission, deviceId: string): OutputRecord[] {
  return (a.outputs ?? []).filter((r) => r.deviceId === deviceId).sort((x, y) => (x.date < y.date ? 1 : -1));
}

export function outputOn(a: Admission, deviceId: string, date: ISODate): OutputRecord | undefined {
  return (a.outputs ?? []).find((r) => r.deviceId === deviceId && r.date === date);
}

/** Período do registro em horas (12 ou 24). */
export const outputHours = (r: Pick<OutputRecord, 'horas'>): 12 | 24 => (r.horas === 12 ? 12 : 24);

/** Variação em relação ao registro anterior com volume (mL), só entre registros do mesmo período (12 h com 12 h, 24 h com 24 h). */
export function outputDelta(a: Admission, deviceId: string, date: ISODate): number | undefined {
  const cur = outputOn(a, deviceId, date);
  if (cur?.ml === undefined) return undefined;
  const prev = outputsOf(a, deviceId).find((r) => r.date < date && r.ml !== undefined && outputHours(r) === outputHours(cur));
  return prev ? cur.ml - prev.ml! : undefined;
}

export function formatOutput(r: Pick<OutputRecord, 'ml' | 'aspecto' | 'notes' | 'horas'>): string {
  return [r.ml !== undefined ? `${r.ml} ML/${outputHours(r)}H` : '', r.aspecto ? upper(r.aspecto) : '', r.notes ? upper(r.notes) : ''].filter(Boolean).join(' ');
}

/** Linhas para copiar/evolução: só dispositivos com registro na data. */
export function outputLines(a: Admission, date: ISODate): string[] {
  return outputDevices(a).active
    .map((d) => ({ d, r: outputOn(a, d.id, date) }))
    .filter((x) => x.r && formatOutput(x.r))
    .map(({ d, r }) => `- ${upper(deviceLabel(d))}: ${formatOutput(r!)}`);
}

export const DIURESE_OPTS = ['Presente', 'Oligúria', 'Anúria'];

/** Diurese e balanço hídrico do dia (guardados no registro diário do paciente). */
export function fluidOn(a: Admission, date: ISODate): { diurese?: string; diureseMl?: number; diureseHoras: 12 | 24; pesoKg?: number; balancoHidrico?: number } {
  const d = a.postOp.find((x) => x.date === date);
  return { diurese: d?.diurese === 'Ausente' ? 'Anúria' : d?.diurese, diureseMl: d?.diureseMl, diureseHoras: d?.diureseHoras ?? 24, pesoKg: d?.pesoKg, balancoHidrico: d?.balancoHidrico };
}

/** Débito urinário em mL/kg/h (2 casas); só com volume, período e peso informados. */
export function diureseMlKgH(ml: number | undefined, horas: number, pesoKg: number | undefined): number | undefined {
  if (ml === undefined || !pesoKg || pesoKg <= 0 || !horas) return undefined;
  return Math.round((ml / pesoKg / horas) * 100) / 100;
}

export const fmtMlKgH = (v: number) => `${v.toFixed(2).replace('.', ',')} mL/kg/h`;

export function fmtBH(v: number): string {
  return `${v > 0 ? '+' : ''}${v} ML`;
}

export function fluidLines(a: Admission, date: ISODate): string[] {
  const f = fluidOn(a, date);
  const l: string[] = [];
  const rate = diureseMlKgH(f.diureseMl, f.diureseHoras, f.pesoKg);
  if (f.diurese || f.diureseMl !== undefined) l.push(`- DIURESE: ${[f.diurese ? upper(f.diurese) : '', f.diureseMl !== undefined ? `${f.diureseMl} ML/${f.diureseHoras}H` : '', rate !== undefined ? `(${fmtMlKgH(rate).toUpperCase()})` : ''].filter(Boolean).join(' ')}`);
  if (f.balancoHidrico !== undefined) l.push(`- BALANÇO HÍDRICO: ${fmtBH(f.balancoHidrico)}`);
  return l;
}

export function outputsText(a: Admission, date: ISODate): string {
  const l = [...outputLines(a, date), ...fluidLines(a, date)];
  return l.length ? `DÉBITOS (${fmtBR(date)}):\n${l.join('\n')}` : '';
}

/** Dia do dispositivo (instalação = D0). */
export function deviceDay(d: Device, ref: ISODate): number | undefined {
  return d.insertedAt ? daysBetween(d.insertedAt, ref) : undefined;
}
