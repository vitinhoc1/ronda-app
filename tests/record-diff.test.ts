import { describe, expect, it } from 'vitest';
import { findSameImaging, lineDiff, mergeLines, normLine, sameLabLines, suggestMode, vitalsChanges } from '../src/core/recordDiff';
import { splitImagingList } from '../src/core/imaging';

describe('comparação com a evolução anterior', () => {
  it('normaliza acento, espaços e marcadores', () => {
    expect(normLine('  - Colecistite  aguda ;')).toBe(normLine('COLECISTITE AGUDA'));
  });

  it('linhas novas e que saíram', () => {
    const d = lineDiff('HB 10\nLEUCO 12000', 'HB 10\nLEUCO 12000\nPCR 5');
    expect(d.added).toEqual(['PCR 5']);
    expect(d.removed).toEqual([]);
  });

  it('juntar: linha alterada substitui, nova é acrescentada, nada é apagado', () => {
    const m = mergeLines('COLECISTITE AGUDA LITIASICA\nHAS', 'COLECISTITE AGUDA LITIASICA - PO D1 COLECISTECTOMIA\nHAS\nIRA KDIGO 1');
    expect(m.text).toBe('COLECISTITE AGUDA LITIASICA - PO D1 COLECISTECTOMIA\nHAS\nIRA KDIGO 1');
    expect(m.changed).toHaveLength(1);
    expect(m.added).toEqual(['IRA KDIGO 1']);
    // linha que não veio hoje permanece
    expect(mergeLines('HAS\nDM2', 'HAS').text).toBe('HAS\nDM2');
  });

  it('campo igual não muda; vazio é preenchido', () => {
    expect(suggestMode('HAS\nDM2', 'has\ndm2').mode).toBe('skip');
    expect(suggestMode(undefined, 'HAS').mode).toBe('replace');
    expect(suggestMode('HAS', 'HAS\nDM2').mode).toBe('add');
  });

  it('exames de imagem: TC de tórax de 15/12 repetida não duplica; TC de abdome de 18/12 é nova', () => {
    const ontem = splitImagingList('TC TORAX (15/12): DERRAME PLEURAL BILATERAL PEQUENO, ATELECTASIA LAMINAR EM BASES.', '2026-12-17');
    const existing = ontem.map((e) => ({ kind: e.kind, title: e.label, date: e.date, fullText: e.text }));
    const hoje = splitImagingList('TC TORAX (15/12): DERRAME PLEURAL BILATERAL PEQUENO, ATELECTASIA LAMINAR EM BASES.\nTC ABD (18/12): COLECAO PERI-HEPATICA DE 4 CM.', '2026-12-18');
    expect(hoje).toHaveLength(2);
    expect(findSameImaging(hoje[0], existing)).toBeDefined();
    expect(findSameImaging(hoje[1], existing)).toBeUndefined();
  });

  it('imagem sem data com laudo praticamente igual é a mesma; com outra data é exame novo', () => {
    const existing = [{ kind: 'TC' as const, title: 'TC TORAX', date: '2026-12-15', fullText: 'DERRAME PLEURAL BILATERAL PEQUENO, ATELECTASIA LAMINAR EM BASES.' }];
    expect(findSameImaging({ label: 'TC TORAX', kind: 'TC', text: 'Derrame pleural bilateral pequeno, atelectasia laminar em bases' }, existing)).toBeDefined();
    expect(findSameImaging({ label: 'TC TORAX', kind: 'TC', date: '2026-12-19', text: 'DERRAME PLEURAL BILATERAL PEQUENO, ATELECTASIA LAMINAR EM BASES.' }, existing)).toBeUndefined();
  });

  it('exames laboratoriais iguais aos de ontem; sinais vitais que mudaram', () => {
    expect(sameLabLines('13/12: HB 10\n17/12: HB 9', '13/12: HB 10\n17/12: HB 9')).toBe(true);
    expect(sameLabLines('13/12: HB 10', '13/12: HB 10\n18/12: HB 9')).toBe(false);
    expect(vitalsChanges({ pas: '120', pad: '80', fc: '80' }, { pas: '130', pad: '85', fc: '80', temp: '37,8' })).toEqual(['PA 120x80 → 130x85', 'TAX 37,8']);
  });
});

import { compareWithExisting } from '../src/core/labs/merge';
import type { LabResult } from '../src/core/types';

describe('exames colados de novo no dia seguinte', () => {
  it('2ª coleta do dia já salva não é importada de novo', () => {
    const L = (code: string, display: string, sample?: string) => ({ id: code + display + (sample ?? ''), admissionId: 'a', code, name: code, value: parseFloat(display.replace(',', '.')), display, collectedDate: '2026-12-15', sample, importedAt: '', status: 'final', source: 'texto' } as LabResult);
    // 1ª coleta (outro valor) e a colada ontem, salva como 2ª coleta
    const existing = [L('HB', '12,0'), L('LEUCO', '9000'), L('HB', '10,8', '2'), L('LEUCO', '13200', '2')];
    const parsed = [{ code: 'HB', name: 'HB', value: 10.8, display: '10,8', collectedDate: '2026-12-15', status: 'final' }, { code: 'LEUCO', name: 'LEUCO', value: 13200, display: '13200', collectedDate: '2026-12-15', status: 'final' }];
    const d = compareWithExisting(parsed as never, existing);
    expect(d.map((x) => x.kind)).toEqual(['duplicado', 'duplicado']);
    // valores diferentes: continua sendo nova coleta
    const d2 = compareWithExisting([{ ...parsed[0], value: 9.9, display: '9,9' }] as never, existing);
    expect(d2[0].kind).toBe('novo');
  });
});
