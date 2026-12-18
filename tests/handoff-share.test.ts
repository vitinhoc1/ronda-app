import { describe, expect, it } from 'vitest';
import { buildHandoff, buildHandoffShare, deidentify, initials } from '../src/core/evolution';
import type { LabResult } from '../src/core/types';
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

  it('transfusões dos últimos 3 dias, somadas por dia, com o exame de controle antes → depois', () => {
    const lab = (code: string, date: string, value: number, time?: string) => ({ id: code + date, admissionId: 'a', code, name: code, value, display: String(value).replace('.', ','), collectedDate: date, collectedTime: time }) as LabResult;
    const labs = [lab('HB', '2026-12-15', 6.8, '06:00'), lab('HB', '2026-12-16', 8.9, '06:00'), lab('PLAQ', '2026-12-15', 18000, '06:00')];
    const tx = [
      { id: '1', date: '2026-12-15', time: '09:00', component: 'CH', units: 1, at: '' },
      { id: '2', date: '2026-12-15', time: '15:00', component: 'CH', units: 1, at: '' },
      { id: '3', date: '2026-12-15', component: 'CP', units: 1, at: '' },
      { id: '4', date: '2026-12-10', component: 'CH', units: 3, at: '' }, // fora da janela
    ];
    const ctx = { patient: p, admission: { ...a, transfusions: tx } as Admission, labs, imaging: [], sectors: [], dihAs: 1 as const, prescriptions: [] };
    const line = '🩸 TRANSFUSÃO: 15/12 2 CH (HB 6,8 → 8,9); 15/12 1 CP (PLAQ 18000 → aguarda coleta)';
    expect(buildHandoffShare([ctx], '2026-12-16')).toContain(line);
    expect(buildHandoff([ctx], '2026-12-16')).toContain(line);
    expect(buildHandoff([ctx], '2026-12-19')).not.toContain('TRANSFUSÃO');
  });
});
