import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { alertsText, parseVitalsTable, vitalAlerts, vitalsBlock, vitalsSummary } from '../src/core/vitals';

const text = readFileSync(new URL('./fixtures/ssvv-tabela.txt', import.meta.url), 'utf8');

describe('tabela de sinais vitais do sistema', () => {
  const p = parseVitalsTable(text);
  it('uma aferição por data/hora, com os valores de cada sinal', () => {
    expect(p).toHaveLength(8);
    expect(p[0]).toEqual({ at: '2026-12-17T14:30:00', v: { temp: '36,1', fc: '59', pas: '120', pad: '80', sat: '94', fr: '16' } });
    expect(p[1].v.glic).toBe('81');
    expect(p[7]).toMatchObject({ at: '2026-12-16T01:00:00', v: { temp: '36,7', fc: '56' } });
    expect(p[7].v.fr).toBeUndefined(); // 0,0 = não aferido
  });
  it('resumo mínimo–máximo (0,0 fora: não aferido)', () => {
    expect(vitalsSummary(p)).toBe('TEMP 34,5–36,7 | FC 52–61 | FR 16–20 | PAS 110–136 | PAD 68–99 | SAT 92–97 | GLIC 81–164');
  });
  it('alertas de alteração com valor e horário', () => {
    expect(vitalAlerts(p).map((a) => a.label)).toEqual(['HIPOTERMIA', 'BRADICARDIA', 'HIPERTENSÃO', 'SAT BAIXA']);
    expect(alertsText(vitalAlerts(p))).toBe('HIPOTERMIA (TEMP 34,5 em 16/12 19:30) · BRADICARDIA (FC 52 em 16/12 06:00) · HIPERTENSÃO (PAD 99 em 16/12 07:30) · SAT BAIXA (SAT 92% em 17/12 02:30)');
    expect(vitalsBlock(p).split('\n')[0]).toBe('SSVV (16/12 01:00 a 17/12 14:30, 8 aferições): TEMP 34,5–36,7 | FC 52–61 | FR 16–20 | PAS 110–136 | PAD 68–99 | SAT 92–97 | GLIC 81–164');
  });
  it('hipoglicemia e bradipneia quando realmente aferidas', () => {
    const q = parseVitalsTable('SINAL\t17/12/2026 ÀS 08:00\t17/12/2026 ÀS 02:00\nFREQUENCIA RESPIRATORIA\t10,0 (IRPM)\t18,0 (IRPM)\nGLICEMIA\t62,0 (MG/DL)\t90,0 (MG/DL)');
    expect(vitalAlerts(q).map((a) => a.label)).toEqual(['BRADIPNEIA', 'HIPOGLICEMIA']);
  });
  it('texto que não é tabela não gera nada', () => {
    expect(parseVitalsTable('PA 120x80 FC 88')).toEqual([]);
  });
});
