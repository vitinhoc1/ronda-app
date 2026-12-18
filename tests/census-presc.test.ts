import { describe, expect, it } from 'vitest';
import { parseCensusPrescription, parseCensusVitals } from '../src/core/census';

// Coluna DIETA | ANALGESIA | ATB | CONTROLES | DÉBITO do censo (conteúdo fictício)
const COL = `GERAL
JEJUM AS 08H
WHEY 30G 1X/D
SIMFORT 1X/D
OMEPRAZOL PLENO
XAROPE K 10ML 6/6H
PARACETAMOL
BROMO
DIP
HCTZ 1X/D
ANLODIPINO 2X/D
ENALAPRIL 10 2X/D
VANCO D10/10
MERO D10/10
FISIO R+M
SSVV:
FC ATE 105`;

describe('censo: prescrição resumida e SSVV', () => {
  const r = parseCensusPrescription(COL);
  it('a coluna vira prescrição, sem o bloco SSVV', () => {
    expect(r.items.map((i) => i.text)).toEqual(['GERAL', 'JEJUM AS 08H', 'WHEY 30G 1X/D', 'SIMFORT 1X/D', 'OMEPRAZOL PLENO', 'XAROPE K 10ML 6/6H', 'PARACETAMOL', 'BROMO', 'DIP', 'HCTZ 1X/D', 'ANLODIPINO 2X/D', 'ENALAPRIL 10 2X/D', 'VANCO D10/10', 'MERO D10/10', 'FISIO R+M']);
    const by = (t: string) => r.items.find((i) => i.text === t)!;
    expect(by('GERAL').category).toBe('dieta');
    expect(by('JEJUM AS 08H').category).toBe('dieta');
    expect(by('FISIO R+M').category).toBe('cuidado');
    expect(by('DIP').name).toBe('DIPIRONA');
    expect(by('BROMO').name).toBe('BROMOPRIDA');
    expect(by('HCTZ 1X/D').name).toBe('HIDROCLOROTIAZIDA');
    expect(by('HCTZ 1X/D').frequency).toBe('1X/D');
    expect(by('XAROPE K 10ML 6/6H').frequency).toBe('6/6H');
    expect(by('XAROPE K 10ML 6/6H').dose).toBe('10ML');
    expect(by('VANCO D10/10').name).toBe('VANCOMICINA');
    expect(by('VANCO D10/10').atbDay).toBe('D10/10');
    // sem horário escrito, nada é inventado
    expect(by('PARACETAMOL').frequency).toBeUndefined();
    expect(by('PARACETAMOL').dose).toBeUndefined();
  });
  it('antibióticos continuam indo para a antibioticoterapia', () => {
    expect(r.atb.map((a) => [a.drug, a.day, a.planned])).toEqual([['VANCO', 10, 10], ['MERO', 10, 10]]);
  });
  it('SSVV: sinal vital alterado', () => {
    expect(r.vitals).toEqual({ fc: 'até 105' });
    expect(r.vitalsText).toBe('FC ATE 105');
    expect(parseCensusVitals(['PA ATÉ 170X100', 'TAX 38.2', 'SAT 90%'])).toEqual({ pas: 'até 170', pad: 'até 100', temp: '38,2', sat: '90' });
    expect(parseCensusPrescription('DIETA GERAL\nSSVV: FC ATE 120 | TAX 38,5').vitals).toEqual({ fc: 'até 120', temp: '38,5' });
  });
});
