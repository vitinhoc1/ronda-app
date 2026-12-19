import { describe, expect, it } from 'vitest';
import { outputsSummary } from '../src/core/outputsSummary';
import type { Admission } from '../src/core/types';

const adm = (over: Partial<Admission>): Admission => ({
  id: 'a1', patientId: 'p1', status: 'internado', devices: [], postOp: [], outputs: [], procedures: [], tasks: [], antibiotics: [], visitedDates: [],
  clinical: {}, ...over,
} as unknown as Admission);

describe('resumo de débitos na visão geral', () => {
  it('mostra o registro de hoje, a variação e o destaque', () => {
    const a = adm({
      devices: [{ id: 'd1', kind: 'Dreno', site: 'abdominal', insertedAt: '2026-12-10' }] as never,
      outputs: [{ id: 'o1', deviceId: 'd1', date: '2026-12-18', ml: 100 }, { id: 'o2', deviceId: 'd1', date: '2026-12-19', ml: 250, aspecto: 'Seroso' }] as never,
      postOp: [{ id: 'p1', date: '2026-12-19', drenos: [], diurese: 'Presente', diureseMl: 1200, pesoKg: 70, balancoHidrico: -300 }] as never,
    });
    const { rows, missing } = outputsSummary(a, '2026-12-19');
    expect(missing).toBe(0);
    const dr = rows[0];
    expect(dr.isToday).toBe(true);
    expect(dr.value).toContain('250 ML/24H');
    expect(dr.delta).toBe(150);
    expect(dr.flag).toBeDefined();
    const diu = rows.find((r) => r.label === 'DIURESE')!;
    expect(diu.value).toContain('1200 ML/24H');
    expect(diu.value).toContain('0,71 mL/kg/h');
    expect(diu.flag).toBeUndefined();
    expect(rows.find((r) => r.label === 'BALANÇO HÍDRICO')!.value).toBe('-300 ML');
  });

  it('registro antigo aparece com a data dele, não como de hoje', () => {
    const a = adm({
      devices: [{ id: 'd1', kind: 'SVD', insertedAt: '2026-12-10' }] as never,
      outputs: [{ id: 'o1', deviceId: 'd1', date: '2026-12-17', ml: 300 }] as never,
      postOp: [{ id: 'p1', date: '2026-12-17', drenos: [], balancoHidrico: 500 }] as never,
    });
    const { rows, missing } = outputsSummary(a, '2026-12-19');
    expect(missing).toBe(1);
    expect(rows[0]).toMatchObject({ isToday: false, date: '2026-12-17' });
    expect(rows[0].flag).toBeDefined(); // SVD < 500 mL/24 h
    expect(rows.find((r) => r.label === 'BALANÇO HÍDRICO')).toMatchObject({ isToday: false, date: '2026-12-17', value: '+500 ML' });
    expect(rows.some((r) => r.label === 'DIURESE')).toBe(false);
  });

  it('dispositivo sem nenhum registro e nada inventado', () => {
    const a = adm({ devices: [{ id: 'd1', kind: 'SNG', insertedAt: '2026-12-18' }] as never });
    const { rows } = outputsSummary(a, '2026-12-19');
    expect(rows).toEqual([{ label: expect.any(String), value: '', isToday: false }]);
  });
});
