import { describe, expect, it } from 'vitest';
import { mvFrequency } from '../src/core/prescriptionMV';
import { classifyItem, continuousFrequency, parsePrescription } from '../src/core/prescription';

describe('frequência contínua na prescrição', () => {
  it('coluna Frequência do MV: CONTÍNUO/CONTÍNUA em qualquer grafia, sem horários', () => {
    expect(mvFrequency('Contínuo')).toEqual({ frequency: 'CONTÍNUO' });
    expect(mvFrequency('CONTINUO - CONTINUO')).toEqual({ frequency: 'CONTÍNUO' });
    expect(mvFrequency('CONTINUA')).toEqual({ frequency: 'CONTÍNUA' });
    expect(mvFrequency('Contínua')).toEqual({ frequency: 'CONTÍNUA' });
    // a vazão não vira horário "10h"
    expect(mvFrequency('CONTINUO 10 ML/H')).toEqual({ frequency: 'CONTÍNUO 10 ML/H' });
    expect(mvFrequency('8/8H - 8/8H AS 6/14/22')).toEqual({ frequency: '8/8H', times: ['06h', '14h', '22h'] });
  });
  it('texto colado: item contínuo com a frequência preenchida', () => {
    const r = parsePrescription('1. NORADRENALINA 4MG + SG5% 234ML EV CONTINUO 10 ML/H\n2. SF 0,9% 1000ML EV CONTÍNUO\n3. DIPIRONA 1G EV 6/6H');
    expect(r.items.map((i) => [i.kind, i.frequency, i.times])).toEqual([
      ['continuo', 'CONTÍNUO 10 ML/H', undefined],
      ['continuo', 'CONTÍNUO', undefined],
      ['horario', '6/6H', undefined],
    ]);
  });
  it('dieta "contínua" não vira medicação contínua', () => {
    expect(classifyItem('DIETA ENTERAL CONTÍNUA 50 ML/H').kind).toBe('cuidado');
    expect(continuousFrequency('DIPIRONA 1G 6/6H')).toBeUndefined();
  });
});
