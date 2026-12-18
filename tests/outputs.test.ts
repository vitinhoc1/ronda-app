import { describe, expect, it } from 'vitest';
import type { Admission } from '../src/core/types';
import { deviceLines } from '../src/core/evolution';
import { diureseMlKgH, fmtMlKgH, fluidLines, hasOutputs, outputCategory, outputDelta, outputDevices, outputLines, outputsText } from '../src/core/outputs';

const base = (): Admission => ({
  id: 'a1', patientId: 'p1', status: 'active', admitDate: '2026-12-14', clinical: {}, procedures: [], antibiotics: [], conducts: [],
  evolutions: [], physicalExams: [], vitals: [], tasks: [], bedHistory: [], postOp: [], visitedDates: [], events: [],
  devices: [
    { id: 'd1', kind: 'Dreno tubular', site: 'FID', insertedAt: '2026-12-15' },
    { id: 'd2', kind: 'SNG', insertedAt: '2026-12-14' },
    { id: 'd3', kind: 'CVC', site: 'VJID' },
    { id: 'd4', kind: 'SVD', insertedAt: '2026-12-14', removedAt: '2026-12-16' },
    { id: 'd5', kind: 'SNE' },
  ],
  outputs: [
    { id: 'o1', deviceId: 'd1', date: '2026-12-16', ml: 110, aspecto: 'Serossanguinolento', at: '' },
    { id: 'o2', deviceId: 'd1', date: '2026-12-17', ml: 60, aspecto: 'Seroso', at: '' },
    { id: 'o3', deviceId: 'd2', date: '2026-12-16', ml: 300, aspecto: 'Bilioso', at: '' },
  ],
} as unknown as Admission);

describe('débitos (SNG, SVD, drenos)', () => {
  it('classifica dispositivos', () => {
    expect(outputCategory('SNG')).toBe('sng');
    expect(outputCategory('Sonda nasogástrica')).toBe('sng');
    expect(outputCategory('SVD')).toBe('svd');
    expect(outputCategory('Sonda vesical de demora')).toBe('svd');
    expect(outputCategory('Dreno pigtail')).toBe('dreno');
    expect(outputCategory('Penrose')).toBe('dreno');
    expect(outputCategory('SNE')).toBeUndefined();
    expect(outputCategory('CVC')).toBeUndefined();
  });
  it('lista ativos (SNG antes do dreno) e retirados só com registros', () => {
    const a = base();
    const o = outputDevices(a);
    expect(o.active.map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(o.removed).toEqual([]);
    expect(hasOutputs(a)).toBe(true);
    expect(hasOutputs({ ...a, devices: [{ id: 'x', kind: 'CVC' }] } as Admission)).toBe(false);
  });
  it('não repete débito de dia anterior como atual', () => {
    const a = base();
    expect(outputLines(a, '2026-12-17')).toEqual(['- DRENO TUBULAR FID: 60 ML/24H SEROSO']);
    expect(outputsText(a, '2026-12-17')).toBe('DÉBITOS (17/12/2026):\n- DRENO TUBULAR FID: 60 ML/24H SEROSO');
    expect(outputDelta(a, 'd1', '2026-12-17')).toBe(-50);
    expect(outputDelta(a, 'd2', '2026-12-17')).toBeUndefined();
    const dl = deviceLines(a, '2026-12-17');
    expect(dl.find((l) => l.includes('SNG'))).not.toContain('DÉBITO');
    expect(dl.find((l) => l.includes('DRENO'))).toContain('DÉBITO 17/12/2026: 60 ML/24H SEROSO');
  });
  it('internações antigas sem campo outputs continuam funcionando', () => {
    const a = { ...base(), outputs: undefined } as Admission;
    expect(outputLines(a, '2026-12-17')).toEqual([]);
    expect(deviceLines(a, '2026-12-17')).toHaveLength(4);
  });
  it('diurese e balanço hídrico do dia entram na cópia dos débitos', () => {
    const a = base();
    a.postOp = [{ id: 'p1', date: '2026-12-17', drenos: [], diurese: 'Presente', diureseMl: 1400, balancoHidrico: -350 }, { id: 'p0', date: '2026-12-16', drenos: [], diurese: 'Ausente', balancoHidrico: 500 }];
    expect(fluidLines(a, '2026-12-17')).toEqual(['- DIURESE: PRESENTE 1400 ML/24H', '- BALANÇO HÍDRICO: -350 ML']);
    expect(fluidLines(a, '2026-12-16')).toEqual(['- DIURESE: ANÚRIA', '- BALANÇO HÍDRICO: +500 ML']);
    expect(fluidLines(a, '2026-12-15')).toEqual([]);
    expect(outputsText(a, '2026-12-17')).toContain('- BALANÇO HÍDRICO: -350 ML');
  });
  it('diurese de 12 ou 24 h em mL/kg/h, só com o peso informado', () => {
    expect(diureseMlKgH(1200, 24, 70)).toBe(0.71);
    expect(diureseMlKgH(400, 12, 80)).toBe(0.42);
    expect(diureseMlKgH(1200, 24, undefined)).toBeUndefined(); // sem peso: não calcula
    expect(diureseMlKgH(undefined, 24, 70)).toBeUndefined();
    expect(fmtMlKgH(0.71)).toBe('0,71 mL/kg/h');
    const a = base();
    a.postOp = [
      { id: 'p1', date: '2026-12-17', drenos: [], diurese: 'Presente', diureseMl: 400, diureseHoras: 12, pesoKg: 80 },
      { id: 'p0', date: '2026-12-16', drenos: [], diureseMl: 1500 },
    ];
    expect(fluidLines(a, '2026-12-17')).toEqual(['- DIURESE: PRESENTE 400 ML/12H (0,42 ML/KG/H)']);
    expect(fluidLines(a, '2026-12-16')).toEqual(['- DIURESE: 1500 ML/24H']); // dia sem peso: sem cálculo
  });
});

describe('ostomia e débito de 12 h', () => {
  it('ostomia tem débito; 12 h aparece no texto e só se compara com 12 h', async () => {
    const { outputCategory, formatOutput, outputDelta } = await import('../src/core/outputs');
    const { outputsOutOfRange } = await import('../src/core/changes');
    expect(outputCategory('Ileostomia')).toBe('ostomia');
    expect(outputCategory('Estomia')).toBe('ostomia');
    expect(outputCategory('COLOSTOMIA EM FIE')).toBe('ostomia');
    expect(outputCategory('Gastrostomia')).toBeUndefined();
    expect(outputCategory('Cistostomia')).toBe('svd');
    expect(formatOutput({ ml: 400, horas: 12, aspecto: 'Líquido' })).toBe('400 ML/12H LÍQUIDO');
    const a = {
      devices: [{ id: 'o', kind: 'Ileostomia', insertedAt: '2026-12-10' }],
      outputs: [
        { id: '1', deviceId: 'o', date: '2026-12-15', ml: 1200, at: '' },
        { id: '2', deviceId: 'o', date: '2026-12-16', ml: 300, horas: 12 as const, at: '' },
        { id: '3', deviceId: 'o', date: '2026-12-17', ml: 800, horas: 12 as const, at: '' },
      ],
      postOp: [],
    } as never;
    expect(outputDelta(a, 'o', '2026-12-17')).toBe(500); // 800 vs 300 (12 h), não vs 1200 (24 h)
    expect(outputDelta(a, 'o', '2026-12-16')).toBeUndefined();
    // alto débito: 800 mL em 12 h ≥ 750 (metade de 1500/24 h)
    expect(outputsOutOfRange(a)).toEqual(['17/12 ILEOSTOMIA: 800 mL/12 h (≥ 750), subiu de 300 para 800 mL']);
  });
});
