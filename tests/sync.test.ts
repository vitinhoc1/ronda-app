import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';
import { SyncEngine, linkDevice, mergeValues, parseProjectCode, projectCode, normalizeUrl } from '../src/data/sync';
// @ts-expect-error módulo JS de teste
import { createMockSupabase } from './mock-supabase.mjs';

const ITER = 1000;
const URL_ = 'https://exemplo.supabase.co';
const ANON = 'anon-key-teste';

/** Cada "aparelho" tem o próprio IndexedDB. */
async function device(pin = '482913') {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  const v = await Vault.create('prod', pin, ITER);
  const s = new Store(v);
  await s.load();
  return { v, s };
}

describe('sincronização cifrada entre aparelhos', () => {
  it('celular e computador trocam dados; a nuvem só vê conteúdo cifrado', async () => {
    const mock = createMockSupabase(ANON);
    const phone = await device();
    const a = phone.s.createPatientAdmission({ name: 'Paciente Sigiloso Ficticio', age: 60, sex: 'M' }, { bedKey: 'E1|1310' });
    phone.s.addTask(a.id, 'Solicitar tomografia de abdome');
    await phone.s.flush();

    const r1 = await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'Medico@Exemplo.com', password: 'conta-123', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    expect(r1.firstDevice).toBe(true);
    const ePhone = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0);
    await ePhone.start();
    expect(phone.s.sync?.status).toBe('ok');
    expect(ePhone.pendingCount()).toBe(0);
    const cloud = JSON.stringify(mock.rows);
    expect(cloud).not.toContain('Sigiloso');
    expect(cloud).not.toContain('tomografia');
    expect(cloud).not.toContain('frase secreta');

    // computador: senha de criptografia errada é recusada antes de qualquer envio
    const pc = await device('135792');
    await expect(linkDevice(pc.v, pc.s, { url: URL_, anon: ANON, email: 'medico@exemplo.com', password: 'conta-123', passphrase: 'outra frase qualquer', fetchFn: mock.fetchFn })).rejects.toThrow(/Senha de criptografia/);
    await expect(linkDevice(pc.v, pc.s, { url: URL_, anon: ANON, email: 'medico@exemplo.com', password: 'errada', passphrase: 'frase secreta longa', fetchFn: mock.fetchFn })).rejects.toThrow(/E-mail ou senha/);
    const r2 = await linkDevice(pc.v, pc.s, { url: URL_, anon: ANON, email: 'medico@exemplo.com', password: 'conta-123', passphrase: 'frase secreta longa', fetchFn: mock.fetchFn });
    expect(r2.firstDevice).toBe(false);
    const ePc = new SyncEngine(pc.v, pc.s, mock.fetchFn, 0);
    await ePc.start();
    const pa = pc.s.activeAdmissions();
    expect(pa).toHaveLength(1);
    expect(pc.s.patientOf(pa[0]).name).toBe('Paciente Sigiloso Ficticio');
    expect(pa[0].tasks[0].text).toBe('Solicitar tomografia de abdome');

    // alteração no computador chega ao celular
    pc.s.addTask(a.id, 'Pedir parecer da cardiologia');
    pc.s.addLabs(a.id, [{ code: 'HB', display: 'HB', value: 10.2, valueText: '10,2', collectedDate: '2026-12-17' } as never], 'texto');
    await ePc.syncNow();
    await ePhone.syncNow();
    expect(phone.s.admissions.get(a.id)!.tasks.map((t) => t.text)).toContain('Pedir parecer da cardiologia');
    expect(phone.s.labsOf(a.id)).toHaveLength(1);

    // os dados recebidos ficam gravados (cifrados) no aparelho
    await phone.s.flush();
    const reload = new Store(phone.v); await reload.load();
    expect(reload.labsOf(a.id)).toHaveLength(1);

    // exclusão também sincroniza
    const lab = pc.s.labsOf(a.id)[0];
    pc.s.deleteLab(lab.id);
    await ePc.syncNow(); await ePhone.syncNow();
    expect(phone.s.labsOf(a.id)).toHaveLength(0);

    // conflito: os dois alteram a mesma internação antes de sincronizar -> nada se perde
    phone.s.addTask(a.id, 'Tarefa feita no celular');
    pc.s.addTask(a.id, 'Tarefa feita no computador');
    await ePhone.syncNow();
    await ePc.syncNow();
    await ePhone.syncNow();
    for (const d of [phone, pc]) {
      const texts = d.s.admissions.get(a.id)!.tasks.map((t) => t.text);
      expect(texts).toContain('Tarefa feita no celular');
      expect(texts).toContain('Tarefa feita no computador');
    }

    // sessão expirada no servidor: renova sozinho com o refresh token
    mock.expireTokens();
    phone.s.updatePatient(a.patientId, { age: 61 });
    await ePhone.syncNow();
    expect(phone.s.sync?.status).toBe('ok');
    await ePc.syncNow();
    expect(pc.s.patients.get(a.patientId)!.age).toBe(61);

    // a sincronização continua depois de bloquear e desbloquear
    await ePhone.stop();
    expect(phone.v.meta.sync?.email).toBe('medico@exemplo.com');
    expect(JSON.stringify(phone.v.meta)).not.toContain('ref_');
  }, 30000);

  it('mescla sem perder itens e respeita a versão mais recente nos campos simples', () => {
    const local = { id: 'a', bed: 'E1', tasks: [{ id: 't1', text: 'A', state: 'done' }, { id: 't2', text: 'B' }] };
    const remote = { id: 'a', bed: 'E2', note: 'x', tasks: [{ id: 't1', text: 'A', state: 'pending' }, { id: 't3', text: 'C' }] };
    const m = mergeValues(local, remote, true) as typeof local & { note: string };
    expect(m.bed).toBe('E1');
    expect(m.note).toBe('x');
    expect(m.tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(m.tasks[0].state).toBe('done');
    const m2 = mergeValues(local, remote, false) as typeof local;
    expect(m2.bed).toBe('E2');
    expect(m2.tasks[0].state).toBe('pending');
  });

  it('código do projeto e endereço', () => {
    const c = projectCode('https://abc.supabase.co', 'eyJchave');
    expect(parseProjectCode(c)).toEqual({ url: 'https://abc.supabase.co', anon: 'eyJchave' });
    expect(parseProjectCode('lixo')).toBeUndefined();
    expect(normalizeUrl('abc.supabase.co/rest/v1/')).toBe('https://abc.supabase.co');
  });
});
