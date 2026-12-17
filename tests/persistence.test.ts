import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Vault, WrongPinError } from '../src/data/vault';
import { Store } from '../src/data/store';
import { seedDemo } from '../src/data/demo';

const ITER = 1000; // iterações reduzidas apenas nos testes

describe('cofre cifrado e persistência', () => {
  it('grava cifrado, recarrega após desbloqueio e rejeita PIN errado', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Sigiloso Ficticio', age: 50, sex: 'F' }, { bedKey: 'E1|1310' });
    s.addTask(a.id, 'Solicitar hemograma e PCR');
    await s.flush();
    const raw = JSON.stringify(await v.rawRows());
    expect(raw).not.toContain('Sigiloso');
    expect(raw).not.toContain('hemograma');
    v.close();

    await expect(Vault.unlockWithPin('demo', '000000')).rejects.toBeInstanceOf(WrongPinError);
    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    const act = s2.activeAdmissions();
    expect(act).toHaveLength(1);
    expect(s2.patientOf(act[0]).name).toBe('Paciente Sigiloso Ficticio');
    expect(act[0].tasks[0].text).toBe('Solicitar hemograma e PCR');
    expect(s2.audit.some((e) => e.action === 'Paciente cadastrado')).toBe(true);
    v2.close();
    await Vault.wipe('demo');
  });

  it('mudança de leito preserva histórico e não duplica paciente', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Transferido Teste', sex: 'M' }, { bedKey: 'SU|Maca 2' });
    s.addTask(a.id, 'Avaliar dieta');
    s.moveBed(a.id, 'E2|2323');
    await s.flush();
    expect(s.patients.size).toBe(1);
    expect(s.admissions.size).toBe(1);
    const moved = s.admissions.get(a.id)!;
    expect(moved.bedKey).toBe('E2|2323');
    expect(moved.bedHistory.map((b) => b.to)).toEqual(['SU|Maca 2', 'E2|2323']);
    expect(moved.tasks).toHaveLength(1);
    v.close();
    await Vault.wipe('demo');
  });

  it('desfecho remove da visita ativa e mantém no histórico', async () => {
    const s = new Store(null);
    const a = s.createPatientAdmission({ name: 'Alta Teste', sex: 'M' }, { bedKey: 'E1|1310' });
    s.setOutcome(a.id, 'discharged');
    expect(s.activeAdmissions()).toHaveLength(0);
    expect(s.admissions.get(a.id)?.status).toBe('discharged');
    const re = s.readmit(a.patientId, { atendimento: '222', bedKey: 'E1|1312' });
    expect(s.admissionsOfPatient(a.patientId)).toHaveLength(2);
    expect(re.id).not.toBe(a.id);
  });

  it('retenção exclui internações encerradas antigas', () => {
    const s = new Store(null);
    const a = s.createPatientAdmission({ name: 'Antigo', sex: 'M' });
    s.setOutcome(a.id, 'discharged');
    s.updateAdmission(a.id, (x) => { x.outcomeAt = '2020-01-01T00:00:00.000Z'; });
    s.updateSettings({ retentionDays: 30 });
    expect(s.applyRetention()).toBe(1);
    expect(s.admissions.size).toBe(0);
  });

  it('backup exportado restaura com o PIN', async () => {
    const v = await Vault.create('prod', '739184', ITER);
    const s = new Store(v);
    seedDemo(s, '2026-12-17');
    await s.flush();
    const backup = await v.exportBackup();
    v.close();
    await Vault.wipe('prod');
    await expect(Vault.importBackup('prod', backup, '111111')).rejects.toBeInstanceOf(WrongPinError);
    const v2 = await Vault.importBackup('prod', backup, '739184');
    const s2 = new Store(v2);
    await s2.load();
    expect(s2.activeAdmissions().length).toBe(7);
    expect(s2.labs.size).toBeGreaterThan(20);
    v2.close();
    await Vault.wipe('prod');
  });

  it('modo offline: operações funcionam sem rede (somente IndexedDB local)', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Offline', sex: 'F' });
    const t = s.addTask(a.id, 'Teste')!;
    s.cycleTask(a.id, t.id);
    await s.flush();
    expect(s.saveError).toBeUndefined();
    expect(s.admissions.get(a.id)!.tasks[0].state).toBe('requested');
    v.close();
    await Vault.wipe('demo');
  });
});
