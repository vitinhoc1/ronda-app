import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Vault, WrongPinError } from '../src/data/vault';
import { Store } from '../src/data/store';
import { mergePerms } from '../src/core/perms';

const ITER = 1000;

describe('permissões de usuário local (definidas com o PIN)', () => {
  it('bloqueia só o que foi desligado; PIN pode tudo; trocar senha mantém as permissões', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Perm Local Ficticio', age: 50, sex: 'F' }, { bedKey: 'E1|1310' });
    await s.flush();
    await v.addUser('482913', 'res', 'senha123', undefined, ITER);
    await expect(v.setUserPerms('000000', 'res', { sectors: false })).rejects.toBeInstanceOf(WrongPinError);
    await v.setUserPerms('482913', 'res', { sectors: false, settings: false, deleteRecords: false });
    expect(s.can('sectors')).toBe(true); // entrou com PIN
    v.close();

    const vr = await Vault.unlockWithPassword('demo', 'res', 'senha123');
    const sr = new Store(vr); await sr.load();
    const denied: string[] = []; sr.onDenied = (k) => denied.push(k);
    const before = JSON.stringify(sr.settings.sectors);
    sr.updateSettings((st) => ({ ...st, sectors: st.sectors.slice(1) }));
    expect(JSON.stringify(sr.settings.sectors)).toBe(before);
    sr.updateSettings({ autoLockMin: 180 });
    expect(sr.settings.autoLockMin).not.toBe(180);
    // estado da visita e tema continuam livres
    sr.updateSettings({ showAvailableBeds: !sr.settings.showAvailableBeds, theme: 'dark' });
    expect(sr.settings.theme).toBe('dark');
    expect(denied).toEqual(['sectors', 'settings']);
    // o que não foi bloqueado segue liberado
    sr.moveBed(a.id, 'E1|1311');
    expect(sr.admissions.get(a.id)!.bedKey).toBe('E1|1311');
    await vr.changeOwnPassword('res', 'senha123', 'nova12345', ITER);
    expect(vr.users[0].perms).toEqual({ sectors: false, settings: false, deleteRecords: false });
    await sr.flush(); vr.close();
    await Vault.wipe('demo');
  });

  it('restrições somadas (local + equipe)', () => {
    expect(mergePerms({ sectors: false }, { outcome: false, sectors: true }, undefined)).toEqual({ sectors: false, outcome: false });
  });
});
