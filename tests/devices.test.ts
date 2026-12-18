import { describe, expect, it } from 'vitest';
import { deviceDayInfo, devicesToReview, deviceType } from '../src/core/devices';
import type { Admission } from '../src/core/types';

describe('dias dos dispositivos', () => {
  it('tipos', () => {
    expect(['SVD', 'CVC JUGULAR D', 'Dreno tubular', 'SNG', 'PICC', 'SNE', 'Sonda de Foley'].map(deviceType)).toEqual(['svd', 'cvc', 'dreno', 'sng', 'picc', 'sne', 'svd']);
  });
  it('D0 na instalação, aviso ao atingir o dia configurado', () => {
    const d = { id: '1', kind: 'SVD', insertedAt: '2026-12-13' };
    expect(deviceDayInfo(d, '2026-12-13')).toMatchObject({ label: 'D0', review: false });
    expect(deviceDayInfo(d, '2026-12-15')).toMatchObject({ label: 'D2', review: false });
    expect(deviceDayInfo(d, '2026-12-16')).toMatchObject({ label: 'D3', review: true, limit: 3 });
    expect(deviceDayInfo(d, '2026-12-18', { svd: 0 }).review).toBe(false);
    expect(deviceDayInfo({ ...d, removedAt: '2026-12-15' }, '2026-12-18')).toMatchObject({ label: 'D2', review: false });
    expect(deviceDayInfo({ id: '2', kind: 'SVD' }, '2026-12-18')).toMatchObject({ label: '', review: false });
  });
  it('lista para reavaliar', () => {
    const a = { devices: [{ id: '1', kind: 'CVC', site: 'JUGULAR D', insertedAt: '2026-12-10' }, { id: '2', kind: 'SNG', insertedAt: '2026-12-16' }] } as unknown as Admission;
    expect(devicesToReview(a, '2026-12-18').map((x) => x.text)).toEqual(['CVC JUGULAR D D8 (reavaliar a partir de D7)']);
  });
});
