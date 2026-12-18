import { describe, expect, it } from 'vitest';
import { drugKey, prescriptionAntibiotics, syncAntibiotics } from '../src/core/antibiotics';
import type { Admission, PrescriptionItem } from '../src/core/types';

const it_ = (text: string, extra: Partial<PrescriptionItem> = {}): PrescriptionItem => ({ id: text, text, name: text, kind: 'horario', category: 'medicamento', ...extra });
const items = [
  it_('NITROFURANTOINA 100MG - VO', { atbDay: 'D3/5', route: 'VO', frequency: '1X AO DIA', times: ['20:00'] }),
  it_('DAPAGLIFLOZINA 10 MG VO', { route: 'VO', frequency: '1X AO DIA' }),
  it_('CLORIDRATO DE VANCOMICINA 1G EV', { route: 'EV', frequency: '12/12H' }),
  it_('METRONIDAZOL GEL VAGINAL', { route: 'VAGINAL' }),
  it_('CLORIDRATO DE METFORMINA 500MG - VO', { route: 'VO' }),
  it_('DIETA LAXATIVA', { category: 'dieta', kind: 'cuidado' }),
];
const adm = (antibiotics: Admission['antibiotics'] = []) => ({ antibiotics } as unknown as Admission);

describe('antibióticos da prescrição → antibioticoterapia', () => {
  it('reconhece os antibióticos, calcula o início pelo dia e não inventa início', () => {
    const r = prescriptionAntibiotics(items, '2026-12-18');
    expect(r).toEqual([
      { drug: 'NITROFURANTOINA 100MG 1X AO DIA', key: 'NITROF', day: 3, start: '2026-12-16', plannedDays: 5 },
      { drug: 'CLORIDRATO DE VANCOMICINA 1G EV 12/12H', key: 'VANCOM', day: undefined, start: undefined, plannedDays: undefined },
    ]);
    expect(drugKey('Vancomicina 1 g 12/12h')).toBe('VANCOM');
  });
  it('acrescenta uma vez; já cadastrado só completa o que está em branco', () => {
    const a = adm([{ id: 'x', drug: 'Vancomicina', active: true }]);
    let n = 0;
    const r1 = syncAntibiotics(a, items, '2026-12-18', () => `ab${++n}`);
    expect(r1.added.map((x) => [x.drug, x.start, x.plannedDays, x.notes])).toEqual([['NITROFURANTOINA 100MG 1X AO DIA', '2026-12-16', 5, 'Da prescrição de 18/12/2026 (D3/5)']]);
    expect(r1.updated).toEqual([]);
    expect(a.antibiotics.find((x) => x.id === 'x')!.start).toBeUndefined();
    // prescrição do dia seguinte: nada duplica
    const r2 = syncAntibiotics(a, [it_('NITROFURANTOINA 100MG - VO', { atbDay: 'D4/5' })], '2026-12-19', () => 'z');
    expect(r2.added).toEqual([]);
    expect(a.antibiotics).toHaveLength(2);
    // em uso sem início: completa
    const b = adm([{ id: 'y', drug: 'NITROFURANTOÍNA', active: true }]);
    const r3 = syncAntibiotics(b, items.slice(0, 1), '2026-12-18', () => 'w');
    expect(r3.updated).toEqual([{ drug: 'NITROFURANTOÍNA', what: 'início 16/12/2026, 5 dias' }]);
  });
  it('encerrado: só volta se for novo curso depois do fim', () => {
    const a = adm([{ id: 'e', drug: 'NITROFURANTOINA', start: '2026-12-01', end: '2026-12-05', active: false }]);
    expect(syncAntibiotics(a, items.slice(0, 1), '2026-12-18', () => 'n').added).toHaveLength(1);
    const b = adm([{ id: 'e', drug: 'NITROFURANTOINA', start: '2026-12-16', end: '2026-12-17', active: false }]);
    expect(syncAntibiotics(b, items.slice(0, 1), '2026-12-18', () => 'n').added).toHaveLength(0);
  });
});
