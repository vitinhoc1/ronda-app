import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseRecord } from '../src/core/prontuario';
import { parseLabText } from '../src/core/labs/parse';
import { splitImagingList } from '../src/core/imaging';

const txt = readFileSync(new URL('./fixtures/evolucao-clinica-coletas.txt', import.meta.url), 'utf8');

describe('evolução colada: exames laboratoriais separados por data', () => {
  const r = parseRecord(txt);
  const b = r.blocks[0];
  const p = parseLabText(b.sections.labs!, { refDate: '2026-12-18' });
  const on = (d: string) => Object.fromEntries(p.results.filter((x) => x.collectedDate === d).map((x) => [x.code, x.display]));

  it('"15/12 (EXTERNO):" é a data da coleta (não vai para o dia da evolução)', () => {
    expect(p.results.every((x) => x.collectedDate)).toBe(true);
    expect(on('2026-12-15')).toMatchObject({ HB: '14,8', CREAT: '3,75', TGO: '4650', TGP: '4975', PLAQ: '189000' });
  });

  it('linha que começa com Urina 1: a urina fica fora e o sangue da mesma linha entra', () => {
    expect(on('2026-12-16')).toMatchObject({ HB: '14,5', HT: '42,3', LEUCO: '6800', PLAQ: '258000', BT: '7,3', CREAT: '3,00', TGO: '2540' });
    expect(p.results.filter((x) => x.collectedDate === '2026-12-16' && x.code === 'LEUCO')).toHaveLength(1);
    expect(p.results.some((x) => x.conflict)).toBe(false);
  });

  it('linhas de CURVAS ("TGO: 4650 > 2540 > 1886") não viram resultado', () => {
    expect(on('2026-12-17')).toMatchObject({ HB: '13,0', TGO: '1886', TGP: '2250', BT: '9,50', CREAT: '1,70' });
    expect(p.results.filter((x) => x.code === 'TGO').map((x) => x.collectedDate)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
  });

  it('exames de imagem com "(EXTERNO)" e data', () => {
    const img = splitImagingList(b.sections.complementares!, '2026-12-18');
    expect(img.map((e) => [e.kind, e.date])).toEqual([['USG', '2026-12-15'], ['TC', '2026-12-15']]);
  });
});
