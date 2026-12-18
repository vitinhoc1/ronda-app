import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeRules, addPairs, fixNumber, fixOcrText, fixWord, hasLowConf, implausible } from '../src/core/ocrFix';

describe('correção depois do OCR', () => {
  it('corrige palavras do catálogo e de medicamentos', () => {
    expect(fixWord('CREATlNlNA')).toBe('CREATININA');
    expect(fixWord('HEMOGLOB1NA')).toBe('HEMOGLOBINA');
    expect(fixWord('Leuc0citos')).toBe('Leucocitos');
    expect(fixWord('CEFTRIAX0NA')).toBe('CEFTRIAXONA');
    expect(fixWord('METRONIDAZQL')).toBe('METRONIDAZOL');
    expect(fixWord('PLAQUETA5')).toBe('PLAQUETAS');
  });
  it('não mexe em palavras comuns nem nas já corretas', () => {
    expect(fixWord('CLARO')).toBeUndefined();
    expect(fixWord('Creatinina')).toBeUndefined();
    expect(fixWord('Potássio')).toBeUndefined();
    expect(fixWord('PACIENTE')).toBeUndefined();
    expect(fixWord('ESTÁVEL')).toBeUndefined();
  });
  it('troca letras por dígitos em números', () => {
    expect(fixNumber('1O,5')).toBe('10,5');
    expect(fixNumber('l2,3')).toBe('12,3');
    expect(fixNumber('4,S')).toBe('4,5');
    expect(fixNumber('1B0.000')).toBe('180.000');
    expect(fixNumber('B12')).toBeUndefined();
    expect(fixNumber('12')).toBeUndefined();
    expect(fixNumber('SOB')).toBeUndefined();
  });
  it('valores implausíveis ficam duvidosos, com sugestão', () => {
    expect(implausible('HB', 95)?.msg).toMatch(/seria 9,5/);
    expect(implausible('K', 42)?.suggest).toBe(4.2);
    expect(implausible('HB', 9.5)).toBeUndefined();
    expect(implausible('PLAQ', 250000)).toBeUndefined();
  });
  it('destaca linhas com palavra de baixa confiança', () => {
    expect(hasLowConf('HEMOGLOBINA 9,5 g/dL', [{ text: '9,5' }])).toBe(true);
    expect(hasLowConf('HEMOGLOBINA 9,5 g/dL', [{ text: 'UREIA' }])).toBe(false);
  });
  it('trocas que se repetem viram regra', () => {
    let l = addPairs([], [{ from: 'URElA', to: 'UREIA' }]);
    expect(activeRules(l)).toHaveLength(0);
    l = addPairs(l, [{ from: 'URElA', to: 'UREIA' }]);
    expect(activeRules(l)).toEqual([{ from: 'URElA', to: 'UREIA' }]);
  });
});

// Cada erro de leitura encontrado vira um caso aqui: texto anonimizado (fictício) + resultado esperado.
describe('casos reais anonimizados (tests/fixtures/ocr)', () => {
  const dir = join(__dirname, 'fixtures', 'ocr');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.in.txt'))) {
    it(f, () => {
      const input = readFileSync(join(dir, f), 'utf8');
      const expected = readFileSync(join(dir, f.replace('.in.txt', '.out.txt')), 'utf8');
      expect(fixOcrText(input).text).toBe(expected);
    });
  }
});
