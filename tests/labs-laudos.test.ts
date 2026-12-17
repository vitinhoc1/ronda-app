import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseLabText } from '../src/core/labs/parse';

const read = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const byDate = (text: string, defaultDate?: string) => {
  const l = parseLabText(text, { defaultDate });
  const out: Record<string, Record<string, string>> = {};
  for (const r of l.results) (out[r.collectedDate ?? '?'] ??= {})[r.code] = r.display;
  return { l, out };
};

describe('tabela de resultados do MV ("CÓD - NOME … ASSINADO" + linhas recuadas)', () => {
  const t = read('labs-mv-tabela.txt');
  for (const [k, x] of [['com tabs', t], ['tabs viraram espaço', t.replace(/[ \t]*\t[ \t]*/g, ' ')]] as const) {
    it(`lê todos os exames sem confundir setor, % e absoluto (${k})`, () => {
      const { l, out } = byDate(x, '2026-12-17');
      expect(l.conflicts).toEqual([]);
      expect(l.warnings).toEqual([]);
      expect(Object.keys(out)).toEqual(['2026-12-17']);
      expect(out['2026-12-17']).toEqual({
        ALB: '1,8', CAI: '1,01', CREAT: '0,30', TFG: '>90', P: '3,1', PH: '7,47', PCO2: '44,0', PO2: '62,0', HCO3: '32,0', BE: '7,5', SATO2: '93,0',
        GLIC: '149', HEM: '3,29', HB: '8,7', HT: '28,4', VCM: '86,3', HCM: '26,4', CHCM: '30,6', RDW: '15,2', LEUCO: '9000',
        NEUT: '85,2', NEUT_ABS: '7668', EOS: '0,1', EOS_ABS: '9', BASO: '0,0', LINF: '11,4', LINF_ABS: '1026', MONO: '3,3', MONO_ABS: '297', GI: '1,4',
        PLAQ: '410000', LACT: '1,4', MG: '1,7', PCR: '22,20', K: '3,4', PTN: '5,70', GLOB: '3,90', NA: '131', URE: '22',
      });
    });
  }
});

describe('laudo com resultados anteriores (laudo evolutivo, dados fictícios)', () => {
  const { l, out } = byDate(read('labs-laudo-evolutivo.txt'), '2026-12-17');
  it('atual na data do "Recebido:" e anteriores nas próprias datas, sem conflitos', () => {
    expect(l.conflicts).toEqual([]);
    expect(Object.keys(out).sort()).toEqual(['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  });
  it('tabela do hemograma: cada coluna na sua data (inclusive % como unidade)', () => {
    expect(out['2026-12-16']).toMatchObject({ HB: '8,7', HT: '28,4', RDW: '15,2', LEUCO: '9000', NEUT: '85,2', NEUT_ABS: '7668', PLAQ: '410000' });
    expect(out['2026-12-15']).toMatchObject({ HB: '9,5', HT: '30,0', RDW: '15,8', LEUCO: '11600', NEUT_ABS: '8886', PLAQ: '364000' });
    expect(out['2026-12-14']).toMatchObject({ HB: '10,9', HT: '34,4', BASO_ABS: '15', PLAQ: '315000' });
    expect(out['2026-12-13']).toMatchObject({ HB: '10,4', HT: '32,9', LEUCO: '15600', PLAQ: '309000' });
    expect(out['2026-12-15'].BASO_ABS).toBeUndefined(); // "---"
  });
  it('gasometria e exames isolados com histórico', () => {
    expect(out['2026-12-16']).toMatchObject({ PH: '7,47', SATO2: '93,0', BE: '7,5', CAI: '1,01', LACT: '1,4', PCR: '22,20', GLIC: '149', NA: '131', K: '3,4', URE: '22', CREAT: '0,30', TFG: '>90', MG: '1,7', P: '3,1', ALB: '1,8', PTN: '5,70', GLOB: '3,90' });
    expect(out['2026-12-13']).toMatchObject({ PH: '7,53', SATO2: '94,0', BE: '11,4' });
    expect(out['2026-12-12']).toEqual({ CAI: '1,07', LACT: '1,3', PCR: '7,10', GLIC: '156', NA: '137', K: '3,2', URE: '38', CREAT: '0,40', MG: '1,9', P: '3,2' });
    expect(out['2026-12-15']).toMatchObject({ ALB: '1,9', PTN: '6,00', GLOB: '4,10' });
  });
  it('referências, notas e cabeçalhos não viram resultado', () => {
    const all = l.results.map((r) => r.display);
    expect(all).not.toContain('0,46'); // razão albumina/globulina
    expect(l.results.filter((r) => r.code === 'TFG')).toHaveLength(1);
    expect(l.results.filter((r) => r.code === 'CREAT').map((r) => r.display).sort()).toEqual(['0,30', '0,30', '0,40', '0,40', '0,40']);
  });
});
