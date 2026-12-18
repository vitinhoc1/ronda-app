// Dias de cada dispositivo (instalação = D0) e aviso para reavaliar a retirada.
// O aviso é só um lembrete de reavaliação: o app não indica retirar.
import type { Admission, Device, ISODate } from './types';
import { daysBetween } from './util';

export type DeviceType = 'svd' | 'cvc' | 'picc' | 'dreno' | 'sng' | 'sne' | 'avp' | 'tot' | 'outro';

export const DEVICE_TYPE_LABEL: Record<DeviceType, string> = {
  svd: 'SVD', cvc: 'CVC', picc: 'PICC', dreno: 'Dreno', sng: 'SNG/SOG', sne: 'SNE', avp: 'AVP', tot: 'TOT', outro: 'Outro',
};

/** Reavaliar retirada a partir do dia (0 = sem aviso). Editável em Ajustes → Texto e exames. */
export const DEFAULT_DEVICE_REVIEW: Record<DeviceType, number> = { svd: 3, cvc: 7, picc: 30, dreno: 7, sng: 5, sne: 0, avp: 4, tot: 0, outro: 0 };

export function deviceType(kind: string): DeviceType {
  const k = kind.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/\bPICC\b/.test(k)) return 'picc';
  if (/\bSNE\b|ENTERAL/.test(k)) return 'sne';
  if (/\bSNG\b|\bSOG\b|NASOGASTR|OROGASTR/.test(k)) return 'sng';
  if (/\bSVD\b|VESICAL DE DEMORA|FOLEY|CISTOSTOMIA/.test(k)) return 'svd';
  if (/\bCVC\b|VENOSO CENTRAL|CATETER CENTRAL|INTRACATH|SHILEY|DUPLO.?LUMEN|MAHURKAR|PERMCATH/.test(k)) return 'cvc';
  if (/DRENO|DRENAGEM|PIGTAIL|BLAKE|PENROSE|PORTOVAC|TORACIC|KEHR|\bJP\b|JACKSON/.test(k)) return 'dreno';
  if (/\bAVP\b|ACESSO VENOSO PERIF|JELCO|ABOCATH/.test(k)) return 'avp';
  if (/\bTOT\b|OROTRAQUEAL|\bIOT\b/.test(k)) return 'tot';
  return 'outro';
}

export interface DeviceDayInfo { day?: number; label: string; review: boolean; limit: number; type: DeviceType }

export function deviceDayInfo(d: Device, ref: ISODate, limits: Partial<Record<DeviceType, number>> = {}): DeviceDayInfo {
  const type = deviceType(d.kind);
  const limit = limits[type] ?? DEFAULT_DEVICE_REVIEW[type];
  const end = d.removedAt && d.removedAt < ref ? d.removedAt : ref;
  const day = d.insertedAt && d.insertedAt <= end ? daysBetween(d.insertedAt, end) : undefined;
  return { type, limit, day, label: day !== undefined ? `D${day}` : '', review: !d.removedAt && day !== undefined && limit > 0 && day >= limit };
}

/** Dispositivos em uso que passaram do tempo para reavaliar: "SVD D5 (≥ D3)". */
export function devicesToReview(a: Admission, ref: ISODate, limits: Partial<Record<DeviceType, number>> = {}): { d: Device; info: DeviceDayInfo; text: string }[] {
  return a.devices
    .filter((d) => !d.removedAt)
    .map((d) => ({ d, info: deviceDayInfo(d, ref, limits) }))
    .filter((x) => x.info.review)
    .map((x) => ({ ...x, text: `${[x.d.kind, x.d.site].filter(Boolean).join(' ').toUpperCase()} ${x.info.label} (reavaliar a partir de D${x.info.limit})` }));
}
