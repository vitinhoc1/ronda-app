import { describe, expect, it } from 'vitest';
import { atbStatus, prescriptionAntibiotics, wrongPrescriptionAntibiotics } from '../src/core/antibiotics';
import type { Admission, PrescriptionItem } from '../src/core/types';

const item = (text: string, extra: Partial<PrescriptionItem> = {}): PrescriptionItem => ({ id: text, text, name: text, kind: 'horario', category: 'medicamento', ...extra });

describe('antibiótico pelo nome, não pelo dia de uso', () => {
  it('dia de uso sozinho não faz antibiótico: fica em dúvida', () => {
    expect(atbStatus(item('[N.P] FUMARATO DE BISOPROLOL 5MG - VO', { atbDay: 'D6/9' }))).toBe('duvida');
    expect(atbStatus(item('[N.P] MIRTAZAPINA 30MG', { atbDay: 'D6/7' }))).toBe('duvida');
    expect(atbStatus(item('NITROFURANTOINA 100MG - VO', { atbDay: 'D3/5' }))).toBe('sim');
    expect(atbStatus(item('CEFALEXINA 500MG VO 6/6H'))).toBe('sim');
    expect(atbStatus(item('ESPIRONOLACTONA 25MG - VO'))).toBe('nao');
    // marcado "(ATB)" pelo MV ou confirmado pelo usuário
    expect(atbStatus(item('DROGA NOVA XYZ 1G EV', { atbDay: 'D2/7', atb: true }))).toBe('sim');
    expect(atbStatus(item('CEFTRIAXONA 1G EV', { atb: false }))).toBe('nao');
  });
  it('só os antibióticos entram na antibioticoterapia', () => {
    const r = prescriptionAntibiotics([
      item('[N.P] FUMARATO DE BISOPROLOL 5MG - VO', { atbDay: 'D6/9' }),
      item('NITROFURANTOINA 100MG - VO', { atbDay: 'D3/5' }),
    ], '2026-12-18');
    expect(r.map((x) => x.key)).toEqual(['NITROF']);
  });
  it('aponta o que entrou por engano', () => {
    const a = { antibiotics: [
      { id: '1', drug: '[N.P] FUMARATO DE BISOPROLOL 5MG 1X AO DIA', active: true, notes: 'Da prescrição de 18/12/2026 (D6/9)' },
      { id: '2', drug: 'NITROFURANTOINA 100MG', active: true, notes: 'Da prescrição de 18/12/2026 (D3/5)' },
      { id: '3', drug: 'Ceftriaxona 2 g/dia', active: true },
      { id: '4', drug: 'MIRTAZAPINA 30MG', active: true, notes: 'Da prescrição de 18/12/2026 (D6/7) · confirmado' },
    ] } as unknown as Admission;
    expect(wrongPrescriptionAntibiotics(a, []).map((x) => x.id)).toEqual(['1']);
  });
});
