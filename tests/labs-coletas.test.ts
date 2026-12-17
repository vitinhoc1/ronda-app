import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseLabText } from '../src/core/labs/parse';
import { compareWithExisting } from '../src/core/labs/merge';
import { collectionsOn, formatLabLine } from '../src/core/labs/format';
import type { LabResult } from '../src/core/types';

// Duas coletas no mesmo dia (horários diferentes): nunca juntar; manter a ordem enviada.
const txt = `- 15/12: HB 9,5 | HT 28,5 | LEUCO 12.200 | SEG 75,9% | LINF 12,5% | PLAQ 440.000 | CREAT 0,70 | TFG >90 | PCR 21,20 | K 4,9 | NA 140 | URE 27 | AMILASE 150 | TGO 192 | TGP 105
- 15/12: HB 9,8 | HT 29,4 | LEUCO 13.500 | SEG 72,8% | LINF 13,3% | PLAQ 473.000 | BT 16,90 | BD 14,80 | BI 2,10 | PCR 20,80 | LIPASE 1.750`;

const asStored = (rs: ReturnType<typeof parseLabText>['results']) =>
  rs.map((r, i) => ({ ...r, id: `r${i}`, admissionId: 'a', importedAt: '', source: 'texto', collectedDate: r.collectedDate! }) as LabResult);

describe('duas coletas na mesma data', () => {
  const r = parseLabText(txt, { refDate: '2026-12-17' });
  const hb = r.results.filter((x) => x.code === 'HB');

  it('mantém as duas, sem marcar divergência, na ordem enviada', () => {
    expect(hb.map((x) => [x.display, x.collectedDate, x.sample])).toEqual([['9,5', '2026-12-15', undefined], ['9,8', '2026-12-15', '2']]);
    expect(r.results.some((x) => x.conflict)).toBe(false);
    expect(r.results.filter((x) => x.code === 'PCR').map((x) => x.display)).toEqual(['21,20', '20,80']);
  });

  it('cada coleta em sua linha e sua coluna, 1ª antes da 2ª', () => {
    const stored = asStored(r.results);
    const cols = collectionsOn(stored, '2026-12-15');
    expect(cols.map((c) => c.label)).toEqual(['1ª coleta', '2ª coleta']);
    expect(cols[0].results.find((x) => x.code === 'HB')?.display).toBe('9,5');
    expect(cols[1].results.find((x) => x.code === 'HB')?.display).toBe('9,8');
    const line = formatLabLine(stored, '2026-12-15').split('\n');
    expect(line).toHaveLength(2);
    expect(line[0]).toMatch(/^15\/12\/2026 \(1ª coleta\) – HB 9,5 \| HT 28,5/);
    expect(line[1]).toMatch(/^15\/12\/2026 \(2ª coleta\) – HB 9,8 \| HT 29,4/);
  });

  it('reimportar não duplica; a 2ª coleta não é tratada como divergente da 1ª', () => {
    const stored = asStored(r.results);
    expect(compareWithExisting(r.results, stored).every((d) => d.kind === 'duplicado')).toBe(true);
    // só a 1ª coleta salva: a 2ª entra como nova
    const first = stored.filter((x) => !x.sample);
    const second = compareWithExisting(r.results.filter((x) => x.sample === '2'), first);
    expect(second.every((d) => d.kind === 'novo')).toBe(true);
  });

  it('laudo com histórico: amostras diferentes no mesmo dia ficam separadas', () => {
    const t = readFileSync(new URL('./fixtures/labs-laudo-evolutivo-pdf.txt', import.meta.url), 'utf8');
    const p = parseLabText(t);
    const na14 = p.results.filter((x) => x.code === 'NA' && x.collectedDate === '2026-12-14');
    expect(na14.map((x) => [x.display, x.sample])).toEqual([['147', '10000004'], ['142', '10000003']]);
    expect(p.results.some((x) => x.conflict)).toBe(false);
    const stored = asStored(p.results);
    expect(collectionsOn(stored, '2026-12-14').map((c) => c.label)).toEqual(['1ª coleta', '2ª coleta']);
  });
});

describe('coleta já salva no mesmo dia (outro documento)', () => {
  it('grupo com valor diferente vira nova coleta inteira, sem misturar', () => {
    const saved = asStored(parseLabText('- 15/12: HB 14,2 | LEUCO 18.900 | PCR 12,1', { refDate: '2026-12-17' }).results);
    const r = parseLabText(txt, { refDate: '2026-12-17' });
    const d = compareWithExisting(r.results, saved);
    expect(d.every((x) => x.kind === 'novo')).toBe(true);
    const all = [...saved, ...asStored(d.map((x) => x.parsed))];
    const cols = collectionsOn(all, '2026-12-15');
    expect(cols.map((c) => c.results.find((x) => x.code === 'HB')?.display)).toEqual(['14,2', '9,5', '9,8']);
    expect(cols.map((c) => c.label)).toEqual(['1ª coleta', '2ª coleta', '3ª coleta']);
  });
});
