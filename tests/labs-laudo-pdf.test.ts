import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseLabText } from '../src/core/labs/parse';
import { itemsToLines } from '../src/services/pdfLines';

// Texto como o leitor de PDF do app o reconstrói (tabulações entre colunas), anonimizado.
const txt = readFileSync(new URL('./fixtures/labs-laudo-evolutivo-pdf.txt', import.meta.url), 'utf8');

describe('laudo evolutivo em PDF', () => {
  const r = parseLabText(txt);
  const at = (d: string) => Object.fromEntries(r.results.filter((x) => x.collectedDate === d && !x.conflict).map((x) => [x.code, x.display]));

  it('separa por data: atual (Recebido) e anteriores', () => {
    const dates = [...new Set(r.results.map((x) => x.collectedDate))].sort();
    expect(dates).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
    expect(r.results.length).toBe(130); // inclui CO2 total
  });

  it('hemograma (linha de pedidos e de datas separadas por "Adulto - Masculino")', () => {
    expect(at('2026-12-16')).toMatchObject({ HEM: '2,82', HB: '7,8', HT: '25,6', VCM: '90,8', RDW: '16,9', LEUCO: '9000', NEUT: '82,0', NEUT_ABS: '7380', LINF_ABS: '1224', PLAQ: '202000' });
    expect(at('2026-12-15')).toMatchObject({ HEM: '3,03', HB: '8,3', HT: '27,6', LEUCO: '11300', NEUT_ABS: '9673', PLAQ: '248000' });
    expect(at('2026-12-13')).toMatchObject({ HB: '7,5', LEUCO: '15100', MONO_ABS: '951', PLAQ: '298000' });
  });

  it('gasometria com subscritos (pO 2, HCO 3) e BE negativo', () => {
    expect(at('2026-12-16')).toMatchObject({ PH: '7,41', PO2: '100,0', PCO2: '39,0', HCO3: '24,7', SATO2: '98,0', BE: '0,1' });
    expect(at('2026-12-15')).toMatchObject({ PH: '7,37', PO2: '80,0', BE: '-2,0' });
    expect(r.results.find((x) => x.code === 'BE' && x.collectedDate === '2026-12-14')?.value).toBe(-1.3);
  });

  it('exames isolados com histórico', () => {
    expect(at('2026-12-16')).toMatchObject({ CAI: '1,04', LACT: '1,1', PCR: '19,70', NA: '142', K: '3,6', URE: '84', CREAT: '0,90', TFG: '87,42', MG: '1,9' });
    expect(at('2026-12-12')).toMatchObject({ LACT: '2,6', PCR: '36,00', K: '4,1', URE: '106', CREAT: '1,20' });
    expect(at('2026-12-10')).toMatchObject({ MG: '2,2' });
    // duas amostras no mesmo dia: marcadas para conferência, não descartadas
    expect(r.results.filter((x) => x.code === 'NA' && x.collectedDate === '2026-12-14').map((x) => x.display).sort()).toEqual(['142', '147']);
  });

  it('BE positivo não vira negativo por causa de separador', () => {
    const t = parseLabText('BE - 2,0 mmol/L', { defaultDate: '2026-12-01' });
    expect(t.results.find((x) => x.code === 'BE')?.display).toBe('2,0');
  });
});

describe('linhas do PDF', () => {
  it('agrupa itens ~1 pt desalinhados na mesma linha', () => {
    const lines = itemsToLines([
      { x: 34, y: 601.4, s: 'Hemácias' }, { x: 171, y: 601.4, s: '2,82' }, { x: 284, y: 602.2, s: '3,03' },
      { x: 34, y: 588.8, s: 'Hemoglobina' }, { x: 177, y: 588.8, s: '7,8' }, { x: 286, y: 589.5, s: '8,3' },
    ]);
    expect(lines).toEqual(['Hemácias\t2,82\t3,03', 'Hemoglobina\t7,8\t8,3']);
  });
});
