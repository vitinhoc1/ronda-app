import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseRecord } from '../src/core/prontuario';
import { parseLabText } from '../src/core/labs/parse';

// Evolução de enfermaria "# ENFERMARIA -- CIRURGIA GERAL #" (médicos fictícios).
const text = readFileSync(new URL('./fixtures/evolucao-enfermaria.txt', import.meta.url), 'utf8');

describe('evolução de enfermaria colada', () => {
  const r = parseRecord(text);
  const m = r.merged;
  it('separa as seções sem misturar AP/AC do exame com antecedentes', () => {
    expect(r.admitDate).toBe('2026-12-11');
    expect(m.ap).toBe('ARRITMIA (SIC), DM NÃO INSULINO DEPENDENTE, LABIRINTITE');
    expect(m.exameFisico).toMatch(/\bAP:/);
    expect(m.exameFisico).toMatch(/\bAC:/);
    expect(m.hpma).toMatch(/^PACIENTE VEM ENCAMINHADO VIA CROSS/);
    expect(m.condutas).toMatch(/^\(ORIENTADA PELO DR FICTICIO C\)\nAGUARDO REALIZAÇÃO RESSONANCIA/);
    expect(r.warnings).toEqual([]);
  });
  it('interconsultas ficam numa seção própria', () => {
    expect(m.interconsultas).toMatch(/^IC CARDIOLOGIA PELO DR FICTICIO A/);
    expect(m.interconsultas).toMatch(/IC ANESTESIOLOGIA PELO DR FICTICIO B/);
    expect(m.condutas).not.toMatch(/IC CARDIOLOGIA/);
  });
  it('CONTROLES são os sinais vitais do dia, com as faixas como escritas (nunca um valor só)', () => {
    expect(m.sinaisVitais).toBeTruthy();
    expect(r.vitals).toEqual({ temp: '34,5–36,7', fc: '52–61', fr: '20', pas: '110–136', pad: '68–99', sat: '92–97', glic: '164' });
  });
  it('labs com datas curtas (dd/mm) separados por dia, sem conflitos', () => {
    const l = parseLabText(m.labs!, { defaultDate: '2026-12-17' });
    const by: Record<string, Record<string, number>> = {};
    for (const x of l.results) (by[x.collectedDate!] ??= {})[x.code] = x.value!;
    expect(Object.keys(by).sort()).toEqual(['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-15']);
    expect(by['2026-12-11']).toMatchObject({ AMIL: 106, HB: 13.2, PLAQ: 170000, TGO: 114, RNI: 1 });
    expect(by['2026-12-13']).toMatchObject({ LEUCO: 14100, FA: 207, GGT: 197, URE: 36 });
    expect(by['2026-12-15']).toMatchObject({ HB: 13.4, PLAQ: 208000, CREAT: 0.6 });
    expect(l.conflicts).toEqual([]);
  });
});
