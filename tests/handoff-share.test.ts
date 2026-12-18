import { describe, expect, it } from 'vitest';
import { buildHandoffShare, deidentify, initials } from '../src/core/evolution';
import type { Admission, Patient } from '../src/core/types';

const p: Patient = { id: 'p', name: 'Maria Fictícia de Souza', age: 48, prontuario: '9988776', createdAt: '' } as Patient;
const a = {
  id: 'a', patientId: 'p', atendimento: '1234567', bedRaw: '202 CT', status: 'active', admitDate: '2026-12-10',
  clinical: { diagnosisMain: 'Abdome agudo em Maria Ficticia SOUZA' }, procedures: [], antibiotics: [], devices: [],
  conducts: [{ id: 'c', text: 'Contato com familia de Souza; atend 1234567', at: '2026-12-16T10:00:00', date: '2026-12-16' }],
  evolutions: [], physicalExams: [], vitals: [], tasks: [{ id: 't', text: 'TC às 14h, cobrar laudo', state: 'pending', priority: 'normal', createdAt: '', dueAt: '2026-12-16T14:00:00' }],
  bedHistory: [], postOp: [], visitedDates: [], events: [], createdAt: '', updatedAt: '',
} as unknown as Admission;

describe('passagem de plantão para WhatsApp', () => {
  it('iniciais sem partículas', () => expect(initials('Maria Fictícia de Souza')).toBe('M.F.S.'));
  it('retira nome (com ou sem acento), atendimento e prontuário do texto livre', () => {
    expect(deidentify('MARIA FICTICIA SOUZA, PRONT 9988776, MARIANA', p, a)).toBe('*** *** ***, PRONT ***, MARIANA');
  });
  it('texto final sem identificação', () => {
    const t = buildHandoffShare([{ patient: p, admission: a, labs: [], imaging: [], sectors: [], dihAs: 1, prescriptions: [] }], '2026-12-16');
    expect(t).toContain('– M.F.S., 48 ANOS');
    expect(t).toContain('HD: ABDOME AGUDO EM *** *** ***');
    expect(t).not.toMatch(/MARIA|SOUZA|FICT|1234567|9988776/i);
    expect(t).toContain('PENDÊNCIAS: TC ÀS 14H, COBRAR LAUDO (ATÉ 14:00)');
  });
});
