import { describe, expect, it } from 'vitest';
import { deltaAlerts } from '../src/core/labs/delta';
import { changesSince, outputsOutOfRange } from '../src/core/changes';
import type { Admission, LabResult, Prescription } from '../src/core/types';

let n = 0;
const lab = (code: string, value: number, date: string, extra: Partial<LabResult> = {}): LabResult => ({
  id: `l${n++}`, admissionId: 'a', code, name: code, value, display: String(value).replace('.', ','), collectedDate: date, importedAt: `${date}T08:00:00`, status: 'final', source: 'texto', ...extra,
});

describe('variação brusca entre coletas', () => {
  it('Hb caiu 2 pontos e creatinina subiu 50%', () => {
    const d = deltaAlerts([lab('HB', 10.5, '2026-12-15'), lab('HB', 8.3, '2026-12-16'), lab('CREAT', 1.0, '2026-12-15'), lab('CREAT', 1.6, '2026-12-16')]);
    expect(d.map((x) => x.code)).toEqual(['HB', 'CREAT']);
    expect(d[0].text).toBe('HB 10,5 → 8,3 (−2,2) · 15/12 → 16/12');
    expect(d[1].text).toContain('(+60%)');
  });
  it('não alarma variação pequena, subida de Hb ou creat baixa que mal mudou', () => {
    expect(deltaAlerts([lab('HB', 10, '2026-12-15'), lab('HB', 8.5, '2026-12-16')])).toEqual([]);
    expect(deltaAlerts([lab('HB', 8, '2026-12-15'), lab('HB', 11, '2026-12-16')])).toEqual([]);
    expect(deltaAlerts([lab('CREAT', 0.4, '2026-12-15'), lab('CREAT', 0.6, '2026-12-16')])).toEqual([]);
  });
  it('coletas do mesmo dia comparadas na ordem (1ª → 2ª coleta)', () => {
    const d = deltaAlerts([lab('HB', 9.5, '2026-12-15'), lab('HB', 7.1, '2026-12-15', { sample: '2' })]);
    expect(d).toHaveLength(1);
    expect(d[0].prev.display).toBe('9,5');
  });
  it('K para cima ou para baixo', () => {
    expect(deltaAlerts([lab('K', 4.8, '2026-12-15'), lab('K', 3.5, '2026-12-16')]).map((x) => x.code)).toEqual(['K']);
  });
});

const adm = (over: Partial<Admission> = {}): Admission => ({
  id: 'a', patientId: 'p', status: 'active', clinical: {}, procedures: [], antibiotics: [], devices: [], conducts: [], evolutions: [], physicalExams: [], vitals: [], tasks: [], bedHistory: [], postOp: [], visitedDates: ['2026-12-15'], events: [], createdAt: '', updatedAt: '', ...over,
});

describe('o que mudou desde a última visita', () => {
  it('exames novos, prescrição e débitos fora do padrão', () => {
    const a = adm({
      devices: [{ id: 'd1', kind: 'DRENO', site: 'PELVE', insertedAt: '2026-12-10' } as never],
      outputs: [{ id: 'o1', deviceId: 'd1', date: '2026-12-15', ml: 60, at: '' }, { id: 'o2', deviceId: 'd1', date: '2026-12-16', ml: 250, aspecto: 'Purulento', at: '' }],
    });
    const item = (id: string, name: string) => ({ id, text: name, name, kind: 'horario' as const, category: 'medicamento' as const });
    const rx: Prescription[] = [
      { id: 'r1', admissionId: 'a', date: '2026-12-15', items: [item('1', 'CEFTRIAXONA'), item('2', 'DIPIRONA')], importedAt: '2026-12-15T07:00:00' },
      { id: 'r2', admissionId: 'a', date: '2026-12-16', items: [item('3', 'MEROPENEM'), item('4', 'DIPIRONA')], importedAt: '2026-12-16T07:00:00' },
    ];
    const c = changesSince(a, [lab('HB', 10.5, '2026-12-15'), lab('HB', 8.3, '2026-12-16')], [], rx, '2026-12-16');
    expect(c.since).toBe('2026-12-15');
    expect(c.labs).toEqual(['16/12/2026 – HB 8,3']);
    expect(c.deltas.map((d) => d.code)).toEqual(['HB']);
    expect(c.rxNew).toEqual(['MEROPENEM']);
    expect(c.rxSuspended).toEqual(['CEFTRIAXONA']);
    expect(c.outputs).toEqual(['16/12 DRENO PELVE: 250 mL/24 h (≥ 200), PURULENTO, subiu de 60 para 250 mL']);
    expect(c.empty).toBe(false);
  });
  it('nada novo', () => {
    const c = changesSince(adm(), [lab('HB', 10.5, '2026-12-14')], [], [], '2026-12-16');
    expect(c.empty).toBe(true);
    expect(outputsOutOfRange(adm(), '2026-12-15')).toEqual([]);
  });
});
