import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { imagingEntryReport, splitImagingList, summarizeImaging } from '../src/core/imaging';
import { parseRecord } from '../src/core/prontuario';

// Seção "# EXAMES COMPLEMENTARES" colada duas vezes (com o cabeçalho no fim de uma linha).
const txt = readFileSync(new URL('./fixtures/evolucao-imagens.txt', import.meta.url), 'utf8');

describe('exames complementares da evolução, um a um', () => {
  const r = parseRecord(txt);
  const list = splitImagingList(r.merged.complementares!, '2026-12-17');

  it('separa cada exame e une as repetições', () => {
    expect(list.map((e) => [e.label, e.kind])).toEqual([['RX TORAX', 'RX'], ['RX BACIA', 'RX'], ['TC ABD C/C', 'TC'], ['TC TORAX', 'TC']]);
    expect(list[0].text).toMatch(/^PRESENÇA DE MINIMO DESVIO DE TRAQUEIA A DIREITA/);
    expect(list[3].text).toMatch(/DERRAME PLEURAL BILATERAL\.$/);
    expect(list.some((e) => /EXAMES COMPLEMENTARES|#/.test(e.text))).toBe(false);
    expect(r.merged.condutas).toBe('REAVALIAÇÃO SERIADA');
  });

  it('sem data escrita: fica para a data da evolução (nada inventado)', () => {
    expect(list.every((e) => e.date === undefined)).toBe(true);
  });

  it('resumo de cada laudo só com frases do próprio texto', () => {
    const tc = summarizeImaging(imagingEntryReport(list[3]));
    expect(tc.summary).toBe('PNEUMOTÓRAX DE PEQUENO VOLUME À ESQUERDA.');
    const abd = summarizeImaging(imagingEntryReport(list[2]));
    expect(abd.conclusion).toBe('1- EXAME DENTRO DOS LIMITES DA NORMALIDADE.');
  });

  it('data escrita junto ao nome do exame', () => {
    const l = splitImagingList('- RX TORAX (16/12): SEM ALTERAÇÕES\n- 15/12/2026 - USG ABDOME: COLELITIASE\n- TC CRANIO EM 28/12: NORMAL\n- EDA - GASTRITE ENANTEMATOSA\nCONCLUSÃO: LEVE', '2027-01-03');
    expect(l).toEqual([
      { label: 'RX TORAX', kind: 'RX', date: '2026-12-16', text: 'SEM ALTERAÇÕES' },
      { label: 'USG ABDOME', kind: 'USG', date: '2026-12-15', text: 'COLELITIASE' },
      { label: 'TC CRANIO', kind: 'TC', date: '2026-12-28', text: 'NORMAL' },
      { label: 'EDA', kind: 'ENDOSCOPIA', date: undefined, text: 'GASTRITE ENANTEMATOSA\nCONCLUSÃO: LEVE' },
    ]);
  });
});
