import { describe, it, expect } from 'vitest';
import { ageFromBirth } from '../src/core/util';
import { parseRecord } from '../src/core/prontuario';

describe('idade pela data de nascimento', () => {
  it('calcula pelo aniversário (antes/no dia/depois)', () => {
    expect(ageFromBirth('1980-12-19', '2026-12-18')).toBe(45);
    expect(ageFromBirth('1980-12-18', '2026-12-18')).toBe(46);
    expect(ageFromBirth('1980-01-02', '2026-12-18')).toBe(46);
    expect(ageFromBirth('2026-06-01', '2026-12-18')).toBe(0);
  });
  it('data inválida não gera idade', () => {
    expect(ageFromBirth('2027-01-01', '2026-12-18')).toBeUndefined();
    expect(ageFromBirth('0198-05-04', '2026-12-18')).toBeUndefined();
    expect(ageFromBirth('', '2026-12-18')).toBeUndefined();
    expect(ageFromBirth(undefined, '2026-12-18')).toBeUndefined();
  });
  it('DN do texto importado é lida', () => {
    expect(parseRecord('PACIENTE FICTICIO TESTE, DN: 05/03/1961, SEXO: M\nHD: HERNIA INGUINAL').identification.birthDate).toBe('1961-03-05');
  });
});
