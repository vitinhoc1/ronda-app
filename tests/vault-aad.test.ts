import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Vault, dbName } from '../src/data/vault';
import { Store } from '../src/data/store';
import { sealJSON } from '../src/data/crypto';

const ITER = 1000;

function idb<T>(fn: (s: IDBObjectStore) => IDBRequest<T> | void, mode: IDBTransactionMode = 'readonly'): Promise<T | undefined> {
  return new Promise((res, rej) => {
    const o = indexedDB.open(dbName('demo'));
    o.onsuccess = () => {
      const db = o.result;
      const tx = db.transaction('records', mode);
      const r = fn(tx.objectStore('records'));
      tx.oncomplete = () => { db.close(); res(r ? r.result : undefined); };
      tx.onerror = () => rej(tx.error);
    };
    o.onerror = () => rej(o.error);
  });
}

describe('cofre: conteúdo amarrado ao registro', () => {
  it('trocar o conteúdo cifrado de dois pacientes é detectado', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Um Ficticio', age: 40, sex: 'F' }, { bedKey: 'E1|1310' });
    const b = s.createPatientAdmission({ name: 'Paciente Dois Ficticio', age: 70, sex: 'M' }, { bedKey: 'E1|1311' });
    await s.flush();
    v.close();
    const ra = (await idb((st) => st.get(a.patientId))) as Record<string, unknown>;
    const rb = (await idb((st) => st.get(b.patientId))) as Record<string, unknown>;
    await idb((st) => { st.put({ ...ra, iv: rb.iv, ct: rb.ct }); st.put({ ...rb, iv: ra.iv, ct: ra.ct }); }, 'readwrite');
    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    expect(s2.patients.has(a.patientId)).toBe(false);
    expect(s2.patients.has(b.patientId)).toBe(false);
    expect(s2.loadIssue).toMatch(/2 registro/);
    v2.close();
    await Vault.wipe('demo');
  });

  it('cofre antigo (sem dados associados) abre e é migrado; depois o formato antigo é recusado', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const key = (v as unknown as { key: CryptoKey }).key;
    const legacy = await sealJSON(key, { id: 'p_old', name: 'Paciente Antigo Ficticio', createdAt: '2026-01-01' });
    v.close();
    await idb((st) => { st.put({ id: 'p_old', kind: 'patient', ...legacy }); }, 'readwrite');
    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    expect(s2.patients.get('p_old')?.name).toBe('Paciente Antigo Ficticio');
    expect(v2.meta.aad).toBe(true);
    const row = (await idb((st) => st.get('p_old'))) as { a?: number };
    expect(row.a).toBe(1);
    // um registro no formato antigo gravado depois da migração não é aceito
    await idb((st) => { st.put({ id: 'p_old', kind: 'patient', ...legacy }); }, 'readwrite');
    const s3 = new Store(v2);
    await s3.load();
    expect(s3.patients.has('p_old')).toBe(false);
    v2.close();
    await Vault.wipe('demo');
  });

  it('troca o PIN numérico por senha alfanumérica', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    await v.changePin('482913', 'cofre2026forte', 'senha');
    expect(v.meta.pinKind).toBe('senha');
    v.close();
    await expect(Vault.unlockWithPin('demo', '482913')).rejects.toThrow();
    const v2 = await Vault.unlockWithPin('demo', 'cofre2026forte');
    expect(v2.meta.pinKind).toBe('senha');
    v2.close();
    await Vault.wipe('demo');
  });
});
