import 'fake-indexeddb/auto';
import { parsePrescription } from '../src/core/prescription';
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

  it('prescrições: gravadas cifradas, histórico por dia e exclusão junto com a internação', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Rx Ficticio', age: 40, sex: 'M' }, { bedKey: 'E1|1310' });
    const r1 = parsePrescription('Data: 16/12/2026\n1 - CEFTRIAXONA 1 G EV DE 12/12 H\n2 - DIPIRONA 1 G EV SE DOR');
    const r2 = parsePrescription('Data: 17/12/2026\n1 - CEFTRIAXONA 1 G EV DE 12/12 H\n2 - METRONIDAZOL 500 MG EV DE 8/8 H');
    s.addPrescription({ admissionId: a.id, date: r1.date!, items: r1.items });
    s.addPrescription({ admissionId: a.id, date: r2.date!, items: r2.items });
    await s.flush();
    expect(JSON.stringify(await v.rawRows())).not.toContain('CEFTRIAXONA');
    v.close();
    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    const list = s2.prescriptionsOf(a.id);
    expect(list.map((p) => p.date)).toEqual(['2026-12-17', '2026-12-16']);
    expect(list[1].items.find((i) => i.name === 'DIPIRONA')?.kind).toBe('sn');
    s2.purgeAdmission(a.id);
    expect(s2.prescriptionsOf(a.id)).toHaveLength(0);
    v2.close();
    await Vault.wipe('demo');
  });

  it('vários usuários: cada um entra com a própria senha, PIN continua valendo, auditoria registra quem fez', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    s.createPatientAdmission({ name: 'Paciente Senha Ficticio', age: 30, sex: 'F' }, { bedKey: 'E1|1310' });
    await s.flush();
    await expect(v.addUser('000000', 'ana', 'senha123', undefined, ITER)).rejects.toBeInstanceOf(WrongPinError);
    await v.addUser('482913', '  Ana ', 'senha123', 'Dra. Ana', ITER);
    await v.addUser('482913', 'bruno', 'outra456', undefined, ITER);
    await expect(v.addUser('482913', 'ANA', 'xyz12345', undefined, ITER)).rejects.toThrow(/já existe/);
    expect(v.users.map((u) => u.user)).toEqual(['ana', 'bruno']);
    expect(JSON.stringify(v.meta)).not.toContain('senha123');
    v.close();
    await expect(Vault.unlockWithPassword('demo', 'ana', 'outra456')).rejects.toBeInstanceOf(WrongPinError); // senha de outro usuário
    await expect(Vault.unlockWithPassword('demo', 'carla', 'senha123')).rejects.toBeInstanceOf(WrongPinError);
    expect((await Vault.readMeta('demo'))?.failedAttempts).toBe(2);
    const vb = await Vault.unlockWithPassword('demo', 'Bruno', 'outra456');
    expect(vb.currentUser).toBe('bruno');
    const sb = new Store(vb); await sb.load();
    expect(sb.patientOf(sb.activeAdmissions()[0]).name).toBe('Paciente Senha Ficticio');
    sb.log('Teste de auditoria');
    await sb.flush();
    expect(sb.audit.at(-1)?.user).toBe('bruno');
    await expect(vb.changeOwnPassword('bruno', 'errada00', 'nova7890', ITER)).rejects.toBeInstanceOf(WrongPinError);
    await vb.changeOwnPassword('bruno', 'outra456', 'nova7890', ITER);
    await vb.resetUserPassword('482913', 'ana', 'reset999', ITER);
    await vb.changePin('482913', '725814');
    vb.close();
    await expect(Vault.unlockWithPassword('demo', 'ana', 'senha123')).rejects.toBeInstanceOf(WrongPinError);
    (await Vault.unlockWithPassword('demo', 'ana', 'reset999')).close();
    const vb2 = await Vault.unlockWithPassword('demo', 'bruno', 'nova7890'); // segue válida após trocar o PIN
    await vb2.removeUser('ana');
    vb2.close();
    await expect(Vault.unlockWithPassword('demo', 'ana', 'reset999')).rejects.toBeInstanceOf(WrongPinError);
    const vp = await Vault.unlockWithPin('demo', '725814');
    expect(vp.currentUser).toBeUndefined();
    vp.close();
    await Vault.wipe('demo');
  });

  it('usuário único do formato anterior continua entrando e vira lista', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    await v.addUser('482913', 'antigo', 'senha123', undefined, ITER);
    // simula o formato antigo (campo password)
    const legacy = { ...v.meta, password: v.meta.users![0], users: undefined };
    v.meta = legacy;
    expect(v.users.map((u) => u.user)).toEqual(['antigo']);
    await v.addUser('482913', 'novo', 'senha456', undefined, ITER);
    expect(v.meta.password).toBeUndefined();
    v.close();
    (await Vault.unlockWithPassword('demo', 'antigo', 'senha123')).close();
    (await Vault.unlockWithPassword('demo', 'novo', 'senha456')).close();
    await Vault.wipe('demo');
  });

  it('descrição cirúrgica do procedimento é gravada cifrada e recarregada', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Cx Ficticio', age: 60, sex: 'F' }, { bedKey: 'E1|1310' });
    s.updateAdmission(a.id, (adm) => {
      adm.procedures.push({ id: 'pr_1', name: 'LAPAROTOMIA EXPLORADORA', date: '2026-12-15', status: 'realizado', showInEvolution: true, history: [],
        surgicalDescription: 'INCISAO MEDIANA SUPRAUMBILICAL. ENTEROTOMIA FICTICIA.', surgicalDescriptionAt: '2026-12-15T14:00:00.000Z' });
    }, 'Procedimento cadastrado');
    await s.flush();
    expect(JSON.stringify(await v.rawRows())).not.toContain('ENTEROTOMIA');
    v.close();
    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    expect(s2.activeAdmissions()[0].procedures[0].surgicalDescription).toContain('ENTEROTOMIA FICTICIA');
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
