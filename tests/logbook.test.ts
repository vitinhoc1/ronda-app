import { describe, expect, it } from 'vitest';
import { logbookCSV, logbookEntries, logbookSummary, setMyRole } from '../src/core/logbook';
import type { Admission, Patient, Procedure } from '../src/core/types';

const proc = (id: string, name: string, date: string | undefined, status: Procedure['status'] = 'realizado'): Procedure => ({ id, name, date, status, showInEvolution: true, history: [] });
const pt = { id: 'p', name: 'Maria Fictícia de Souza', age: 48, sex: 'F', createdAt: '' } as Patient;

describe('logbook cirúrgico', () => {
  let p1 = setMyRole(proc('1', 'Colecistectomia VLP', '2026-12-10'), 'eu@x', 'cirurgiao', 'Dr. Preceptor');
  p1 = setMyRole(p1, 'outro@x', 'auxiliar1');
  const p2 = setMyRole(proc('2', 'colecistectomia vlp', '2026-12-12'), 'eu@x', 'auxiliar1');
  const p3 = setMyRole(proc('3', 'Hernioplastia', '2026-12-14', 'programado'), 'eu@x', 'cirurgiao');
  const p4 = proc('4', 'Apendicectomia', '2026-12-15');
  const a = { id: 'a', patientId: 'p', procedures: [p1, p2, p3, p4] } as unknown as Admission;

  it('só realizados com a minha função; cada usuário vê a sua', () => {
    const e = logbookEntries([a], () => pt, 'eu@x');
    expect(e.map((x) => [x.date, x.role])).toEqual([['2026-12-10', 'cirurgiao'], ['2026-12-12', 'auxiliar1']]);
    expect(logbookEntries([a], () => pt, 'outro@x').map((x) => x.role)).toEqual(['auxiliar1']);
    expect(logbookEntries([a], () => pt, 'eu@x', { from: '2026-12-11' })).toHaveLength(1);
  });
  it('desmarcar remove só a minha função', () => {
    expect(setMyRole(p1, 'eu@x', undefined).log?.map((l) => l.user)).toEqual(['outro@x']);
  });
  it('totais por procedimento e CSV sem identificação', () => {
    const e = logbookEntries([a], () => pt, 'eu@x');
    const s = logbookSummary(e);
    expect(s.byProc).toEqual([['COLECISTECTOMIA VLP', { total: 2, roles: { cirurgiao: 1, auxiliar1: 1 } }]]);
    const csv = logbookCSV(e);
    expect(csv).toContain('10/12/2026;COLECISTECTOMIA VLP;Cirurgião;Dr. Preceptor;48;F');
    expect(csv).not.toMatch(/Maria|Souza|M\.F\.S\./);
    expect(logbookCSV(e, true)).toContain(';M.F.S.');
  });
  it('internação excluída pela retenção continua no logbook (arquivo sem identificação)', () => {
    const e = logbookEntries([], () => pt, 'eu@x', { archive: [{ user: 'eu@x', date: '2026-11-01', procedure: 'LAPAROTOMIA', role: 'cirurgiao', age: 60, sex: 'M' }, { user: 'outro@x', date: '2026-11-01', procedure: 'X', role: 'cirurgiao' }] });
    expect(e.map((x) => x.procedure)).toEqual(['LAPAROTOMIA']);
  });
});
