import { describe, expect, it } from 'vitest';
import { DEFAULT_SECTORS, bedConflicts, bedLabel, identifyBed, sortAdmissions } from '../src/core/beds';
import type { Admission } from '../src/core/types';

describe('letra opcional A–E dentro do leito', () => {
  const S = DEFAULT_SECTORS;
  it('reconhece "1310 - A" como leito 1310, letra A; sem letra continua igual', () => {
    expect(identifyBed('1310 - A', S)?.key).toBe('E1|1310|A');
    expect(identifyBed('LEITO 1310 B', S)?.key).toBe('E1|1310|B');
    expect(identifyBed('1310', S)?.key).toBe('E1|1310');
    expect(identifyBed('514 B', S)?.key).toBe('SE|514 B'); // leito que já tem letra própria
    expect(bedLabel('E1|1310|A', S)).toBe('E1 · 1310 A');
  });
  it('ordena pela letra dentro do leito e só acusa conflito na mesma letra', () => {
    const ad = (id: string, bedKey: string) => ({ id, patientId: id, bedKey }) as Admission;
    const list = [ad('c', 'E1|1312'), ad('b', 'E1|1310|B'), ad('a', 'E1|1310|A'), ad('z', 'E1|1310')];
    expect(sortAdmissions(list, S).map((x) => x.id)).toEqual(['z', 'a', 'b', 'c']);
    expect(bedConflicts(list).size).toBe(0);
    expect(bedConflicts([...list, ad('d', 'E1|1310|A')]).has('E1|1310|A')).toBe(true);
  });
});
