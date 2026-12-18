import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseRecord } from '../src/core/prontuario';
import { splitImagingList } from '../src/core/imaging';

const txt = readFileSync('tests/fixtures/evolucao-smu-oncologica.txt', 'utf8');

describe('evolução SMU oncológica (fictícia)', () => {
  const r = parseRecord(txt);
  const s = r.blocks[0].sections;

  it('história sem título após o HD vira HPMA', () => {
    expect(s.hd).toBe('CA');
    expect(s.hpma).toMatch(/^PACIENTE ONCOLÓGICA ENCAMINHADA/);
    expect(s.hd).not.toMatch(/PACIENTE/);
  });

  it('"EM 22/09/2026" no meio do texto não vira a data da evolução', () => {
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0].date).toBeUndefined();
  });

  it('antecedentes: DPE e MEU', () => {
    expect(s.ap).toBe('HAS, DM, ANEMIA CRONICA');
    expect(s.meds).toBe('GLIFAGE, LOSARTANA');
    expect(s.cirurgicos).toMatch(/HEMICOLECTOMIA/);
  });

  it('AP (anatomopatológico) vai para exames complementares, não para o exame físico', () => {
    expect(s.exameFisico).toMatch(/^BEG/);
    expect(s.exameFisico).not.toMatch(/Adenocarcinoma/i);
    expect(s.complementares).toMatch(/^ANATOMOPATOLÓGICO:/);
  });

  it('conduta "POR PRECEPTOR"', () => {
    expect(s.condutas).toMatch(/^\(POR PRECEPTOR\)/);
    expect(s.condutas).toMatch(/Solicito CEA/);
  });

  it('exames de imagem com data, inclusive título sem dois-pontos', () => {
    const imgs = splitImagingList(s.complementares ?? '', '2026-12-18').map((e) => `${e.kind} ${e.date ?? '-'}`);
    expect(imgs).toEqual([
      'ANATOMOPATOLOGICO -',
      'TC 2024-11-26',
      'RM 2024-11-30',
      'TC 2026-11-13',
      'ENDOSCOPIA 2025-08-01',
      'ANATOMOPATOLOGICO 2025-08-22',
      'ENDOSCOPIA 2026-02-20',
      'ANATOMOPATOLOGICO 2026-02-25',
    ]);
  });
});
