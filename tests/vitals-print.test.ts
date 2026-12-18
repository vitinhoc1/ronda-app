import { describe, it, expect } from 'vitest';
import { parseVitalsCells } from '../src/core/vitals';
import { detectLooseGrid } from '../src/services/tableOcr';

// Células como o OCR devolve do print da tabela de sinais vitais (dados fictícios)
const cells = [
  ['SINAL', '16/12/2026 ÀS 08:00', '16/12/2026 ÀS 14:00', '17/12/2026 ÀS\n02:00'],
  ['TEMPERATURA (M2BR)', 'e 37,8 (GRAUS\nCELSIUS)', '0,0', '36,5 (GRAUS\nCELSIUS)'],
  ['FREQUENCIA CARDIACA', '— 102,0 (BPM)', '— 110,0 (BPM)', ''],
  ['FREQUÊNCIA\nRESPIRATÓRIA (M2BR)', '22,0 (IRPM)', '0,0', '0,0'],
  ['PRESSÃO ART SISTÓLICA\n(M2BR)', '90,0 (MMHG)', '85,0 (MMHG)', '110,0 (MMHG)'],
  ['PRESSÃO ART\nDIASTÓLICA (M2BR)', '50,0 (MMHG)', '45,0 (MMHG)', '70,0 (MMHG)'],
  ['SATURAÇÃO DE O2\n(M2BR)', '91,0 (%)', '89,0 (%)', '96,0 (%)'],
  ['GLICEMIA (M2BR)', '250,0 (MG/DL)', '0,0', '180,0 (MG/DL)'],
];

describe('sinais vitais lidos do print (célula a célula)', () => {
  it('cada valor fica na data/hora da sua coluna; 0,0 e vazio = não aferido', () => {
    expect(parseVitalsCells(cells)).toEqual([
      { at: '2026-12-16T08:00:00', v: { temp: '37,8', fc: '102', fr: '22', pas: '90', pad: '50', sat: '91', glic: '250' } },
      { at: '2026-12-16T14:00:00', v: { fc: '110', pas: '85', pad: '45', sat: '89' } },
      { at: '2026-12-17T02:00:00', v: { temp: '36,5', pas: '110', pad: '70', sat: '96', glic: '180' } },
    ]);
  });

  it('colunas misturadas na leitura (nome do sinal junto com valores): recusa a tabela', () => {
    const merged = cells.map((r) => [`${r[0]} ${r[1]}`, ...r.slice(2)]);
    expect(parseVitalsCells(merged)).toEqual([]);
  });

  it('valor impossível para o sinal fica em branco e é avisado', () => {
    const bad = cells.map((r) => [...r]);
    bad[2][1] = '16,0 (BPM)'; // FC 16: provável FR lida no lugar errado
    bad[6][2] = '189,0 (%)';
    const dropped: string[] = [];
    const pts = parseVitalsCells(bad, dropped);
    expect(pts[0].v.fc).toBeUndefined();
    expect(pts[1].v.sat).toBeUndefined();
    expect(dropped).toEqual(['FC 16 (16/12 08:00)', 'SAT 189 (16/12 14:00)']);
  });

  it('sem cabeçalho de data/hora ou sem linhas de sinais: nada', () => {
    expect(parseVitalsCells(cells.slice(1))).toEqual([]);
    expect(parseVitalsCells([cells[0], ['HB', '12', '11', '10']])).toEqual([]);
  });
});

describe('grade de tela sem divisórias verticais', () => {
  // Imagem sintética: traços horizontais cinza-claro, "letras" pretas (blocos 3×12 px com vão de 3 px
  // entre letras e 8 px entre palavras) e 60 px entre colunas
  function draw(cols: number[][]) {
    const w = 600;
    const h = 5 * 40;
    const g = new Uint8Array(w * h).fill(255);
    for (let k = 1; k < 5; k++) for (let x = 0; x < w; x++) g[(k * 40) * w + x] = 230;
    for (let row = 0; row < 5; row++) {
      for (const [x0, words] of cols.map((c) => [c[0], c[1]])) {
        let x = x0;
        for (let wd = 0; wd < words; wd++) {
          for (let l = 0; l < 4; l++) { for (let dx = 0; dx < 3; dx++) for (let y = row * 40 + 14; y < row * 40 + 26; y++) g[y * w + x + dx] = 20; x += 6; }
          x += 8;
        }
      }
    }
    return { g, w, h };
  }
  it('acha linhas pelos traços claros e colunas pelos vãos maiores que o espaço entre palavras', () => {
    const { g, w, h } = draw([[10, 3], [200, 2], [330, 2], [460, 2]]);
    const grid = detectLooseGrid(g, w, h)!;
    expect(grid).toHaveLength(5);
    expect(grid.every((r) => r.length === 4)).toBe(true);
    // palavras da mesma coluna não viram colunas novas; os cortes ficam nos vãos
    // coluna 1: texto de 10 a ~100 px; as outras começam em 200, 330 e 460
    const cuts = grid[0].slice(1).map((c) => c.x0);
    expect(cuts[0]).toBeGreaterThan(100); expect(cuts[0]).toBeLessThan(200);
    expect(cuts[1]).toBeGreaterThan(250); expect(cuts[1]).toBeLessThan(330);
    expect(cuts[2]).toBeGreaterThan(380); expect(cuts[2]).toBeLessThan(460);
  });
  it('sem traços horizontais não é tabela', () => {
    const { w, h } = draw([[10, 3]]);
    expect(detectLooseGrid(new Uint8Array(w * h).fill(255), w, h)).toBeUndefined();
  });
});
