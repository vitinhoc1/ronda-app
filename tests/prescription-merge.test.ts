import { describe, expect, it } from 'vitest';
import { mergePrescriptionItems, parsePrescription } from '../src/core/prescription';

describe('juntar prescrição complementar', () => {
  it('acrescenta só os itens novos', () => {
    const a = parsePrescription('1. DIPIRONA 1G EV 6/6H\n2. SF 0,9% 1000ML EV 8/8H').items;
    const b = parsePrescription('1. DIPIRONA 1G EV 6/6H\n2. ONDANSETRONA 4MG EV 8/8H SE NAUSEAS').items;
    const r = mergePrescriptionItems(a, b);
    expect(r.added).toBe(1);
    expect(r.repeated).toBe(1);
    expect(r.items.map((i) => i.text)).toEqual(['DIPIRONA 1G EV 6/6H', 'SF 0,9% 1000ML EV 8/8H', 'ONDANSETRONA 4MG EV 8/8H SE NAUSEAS']);
  });
  it('item manual com campos separados = mesmo item escrito por extenso', () => {
    const manual = [{ id: 'm', text: 'CEFTRIAXONA 1G EV', name: 'CEFTRIAXONA', kind: 'horario' as const, category: 'medicamento' as const, route: 'EV', frequency: '12/12H', manual: true }];
    const r = mergePrescriptionItems(manual, parsePrescription('1. CEFTRIAXONA 1G EV 12/12H\n2. DIPIRONA 1G EV 6/6H').items.slice(0, 1));
    expect([r.added, r.repeated]).toEqual([0, 1]);
  });
});
