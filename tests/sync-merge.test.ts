import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';
import { SyncEngine, linkDevice, mergeValues } from '../src/data/sync';
import { listIndex, track } from '../src/data/tombs';
// @ts-expect-error módulo JS de teste
import { createMockSupabase } from './mock-supabase.mjs';

const ITER = 1000;
const URL_ = 'https://exemplo.supabase.co';
const ANON = 'anon-key-teste';

/** Cada "aparelho" tem o próprio IndexedDB; os dois ficam abertos ao mesmo tempo. */
async function device(pin = '482913') {
  const idb = new IDBFactory();
  (globalThis as { indexedDB: IDBFactory }).indexedDB = idb;
  const v = await Vault.create('prod', pin, ITER);
  const s = new Store(v);
  await s.load();
  return { v, s, idb };
}

async function pair(mock: ReturnType<typeof createMockSupabase>) {
  const phone = await device();
  const a = phone.s.createPatientAdmission({ name: 'Paciente Merge Ficticio', age: 50, sex: 'F' }, { bedKey: 'E1|1310' });
  for (const t of ['cobrar AP', 'pedir TC', 'ver K', 'retirar SVD']) phone.s.addTask(a.id, t);
  await phone.s.flush();
  await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'medico@exemplo.com', password: 'conta-123', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
  const ePhone = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0);
  await ePhone.start();
  const pc = await device('135792');
  await linkDevice(pc.v, pc.s, { url: URL_, anon: ANON, email: 'medico@exemplo.com', password: 'conta-123', passphrase: 'frase secreta longa', fetchFn: mock.fetchFn });
  const ePc = new SyncEngine(pc.v, pc.s, mock.fetchFn, 0);
  await ePc.start();
  return { phone, pc, ePhone, ePc, a };
}

const tasksOf = (s: Store, id: string) => s.admissions.get(id)!.tasks.map((t) => t.text);

describe('mescla com lápides', () => {
  it('item retirado da lista num aparelho não volta quando o outro mexe no mesmo paciente', async () => {
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    expect(tasksOf(pc.s, a.id)).toHaveLength(4);

    // celular tira "cobrar AP" da lista; computador só muda o leito
    phone.s.updateAdmission(a.id, (x) => { x.tasks = x.tasks.filter((t) => t.text !== 'cobrar AP'); });
    await new Promise((r) => setTimeout(r, 15));
    pc.s.moveBed(a.id, 'E1|1311');
    await ePhone.syncNow(); await ePc.syncNow(); await ePhone.syncNow();
    for (const d of [phone, pc]) {
      expect(tasksOf(d.s, a.id)).not.toContain('cobrar AP');
      expect(d.s.admissions.get(a.id)!.bedKey).toBe('E1|1311');
    }

    // celular esvazia a lista; computador mexe no paciente de novo
    phone.s.updateAdmission(a.id, (x) => { x.tasks = []; });
    await new Promise((r) => setTimeout(r, 15));
    pc.s.moveBed(a.id, 'E1|1312');
    await ePhone.syncNow(); await ePc.syncNow(); await ePhone.syncNow();
    for (const d of [phone, pc]) expect(tasksOf(d.s, a.id)).toHaveLength(0);
  }, 30000);

  it('a ordem por arraste vale mesmo que o outro aparelho tenha alterado depois', async () => {
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    const ids = phone.s.admissions.get(a.id)!.tasks.map((t) => t.id);
    phone.s.reorderTasks(a.id, [...ids].reverse());
    await new Promise((r) => setTimeout(r, 5));
    pc.s.moveBed(a.id, 'E1|1311'); // alteração mais recente, sem mexer na ordem
    await ePhone.syncNow(); await ePc.syncNow(); await ePhone.syncNow();
    for (const d of [phone, pc]) expect(tasksOf(d.s, a.id)).toEqual(['retirar SVD', 'ver K', 'pedir TC', 'cobrar AP']);
  }, 30000);

  it('lápide e ordem: funções puras', () => {
    const v: Record<string, unknown> = { tasks: [{ id: 't1' }, { id: 't2' }, { id: 't3' }] };
    let idx = listIndex(v);
    v.tasks = [{ id: 't3' }, { id: 't1' }];
    idx = track(idx, v, '2026-12-18T10:00:00.000Z');
    expect(v._tomb).toEqual({ t2: '2026-12-18T10:00:00.000Z' });
    expect(v._ord).toEqual({ tasks: '2026-12-18T10:00:00.000Z' });
    const other = { tasks: [{ id: 't1', x: 1 }, { id: 't2' }, { id: 't3' }, { id: 't4' }], bed: 'B' };
    const m = mergeValues(v, other, false) as { tasks: { id: string }[]; bed: string };
    expect(m.tasks.map((t) => t.id)).toEqual(['t3', 't1', 't4']);
    expect(m.bed).toBe('B');
    // recolocar o item tira a lápide
    v.tasks = [{ id: 't3' }, { id: 't1' }, { id: 't2' }];
    track(idx, v, '2026-12-18T11:00:00.000Z');
    expect(v._tomb).toBeUndefined();
  });
});

describe('robustez da sincronização', () => {
  it('registro ilegível não é ignorado em silêncio e volta a ser tentado', async () => {
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    phone.s.addTask(a.id, 'nova pendência');
    await ePhone.syncNow();
    // conteúdo corrompido na nuvem
    const row = mock.rows.find((r: { id: string }) => r.id === a.id);
    const good = row.data;
    row.data = JSON.stringify({ ...JSON.parse(good), ct: JSON.parse(good).ct.slice(0, -8) + 'AAAAAAA=' });
    await ePc.syncNow();
    expect(pc.s.sync?.status).toBe('error');
    expect(pc.s.sync?.message).toMatch(/não abriram com a senha de criptografia/);
    expect(tasksOf(pc.s, a.id)).not.toContain('nova pendência');
    // corrigido na nuvem (ex.: senha certa de novo) → chega na próxima tentativa
    row.data = good;
    await ePc.syncNow();
    expect(pc.s.sync?.status).toBe('ok');
    expect(tasksOf(pc.s, a.id)).toContain('nova pendência');
  }, 30000);

  it('conteúdo de um registro trocado pelo de outro é recusado (dados associados)', async () => {
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    const b = phone.s.createPatientAdmission({ name: 'Outro Paciente Ficticio', age: 70, sex: 'M' }, { bedKey: 'E1|1320' });
    await ePhone.syncNow(); await ePc.syncNow();
    const ra = mock.rows.find((r: { id: string }) => r.id === a.id);
    const rb = mock.rows.find((r: { id: string }) => r.id === b.id);
    const tmp = ra.data; ra.data = rb.data; rb.data = tmp;
    ra.seq += 1000; rb.seq += 1001; mock.bumpSeq(2000);
    await ePc.syncNow();
    expect(pc.s.sync?.status).toBe('error');
    expect(pc.s.admissions.get(a.id)!.bedKey).toBe('E1|1310');
  }, 30000);

  it('mede a diferença de relógio e usa a hora corrigida', async () => {
    const mock = createMockSupabase(ANON);
    mock.setClockOffset(10 * 60_000); // servidor 10 min à frente
    const { pc, ePc } = await pair(mock);
    expect(await ePc.measureClock()).toBeGreaterThan(9 * 60_000);
    expect(Date.parse(ePc.now()) - Date.now()).toBeGreaterThan(9 * 60_000);
    await ePc.syncNow();
    expect(pc.s.sync?.message).toMatch(/relógio deste aparelho está 10 min atrasado/);
  }, 30000);

  it('a conferência completa baixa um registro que ficou atrás da margem do pull', async () => {
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    mock.bumpSeq(500);
    const other = phone.s.createPatientAdmission({ name: 'Paciente Ficticio Dois', age: 30, sex: 'F' }, {});
    await ePhone.syncNow();
    await ePc.syncNow(); // o computador avança bem além do seq antigo
    expect(pc.s.admissions.has(other.id)).toBe(true);
    // gravação que confirmou com seq antigo, atrás da margem do pull
    phone.s.addTask(a.id, 'gravação demorada');
    await ePhone.syncNow();
    mock.rows.find((r: { id: string }) => r.id === a.id).seq = 3;
    await ePc.syncNow();
    expect(tasksOf(pc.s, a.id)).not.toContain('gravação demorada');
    expect(await ePc.reconcile()).toBeGreaterThan(0);
    expect(tasksOf(pc.s, a.id)).toContain('gravação demorada');
  }, 30000);
});

describe('formato antigo preso depois da migração (registros ilegíveis)', () => {
  it('registro e exclusão no formato antigo são lidos, conferidos pelo id e reenviados; troca de id continua recusada', async () => {
    const { sealJSON } = await import('../src/data/crypto');
    const mock = createMockSupabase(ANON);
    const { phone, pc, ePhone, ePc, a } = await pair(mock);
    await ePhone.syncNow(); await ePc.syncNow(); await ePhone.syncNow();
    const meta = mock.rows.find((r: { id: string }) => r.id === '__meta');
    expect(JSON.parse(meta.data).aad).toBe(1); // espaço já no modo estrito

    // aparelho com versão antiga grava sem dados associados (como os 121 registros presos)
    const key = (ePhone as unknown as { key: CryptoKey }).key;
    const old = (_id: string, v: unknown, k = 'patient') => sealJSON(key, { k, v, at: new Date().toISOString(), dev: 'aparelho-antigo' }).then((s) => JSON.stringify(s));
    const p2 = { id: 'p_antigo', name: 'Paciente Formato Antigo Ficticio', createdAt: '2026-12-01T00:00:00.000Z' };
    const put = async (id: string, data: string) => {
      const i = mock.rows.findIndex((r: { id: string }) => r.id === id);
      const owner = mock.rows[0].owner, space = mock.rows[0].space;
      mock.bumpSeq(1);
      const seq = Math.max(...mock.rows.map((r: { seq: number }) => r.seq)) + 1;
      const row = { owner, space, id, seq, data, updated_at: new Date().toISOString() };
      if (i >= 0) mock.rows[i] = row; else mock.rows.push(row);
    };
    await put('p_antigo', await old('p_antigo', p2));
    await put('p_excluido', await old('p_excluido', null));
    await put(a.patientId, await old(a.patientId, null)); // exclusão antiga de quem existe: não apaga
    await put('p_trocado', await old('p_antigo', p2)); // conteúdo de outro id: recusado

    await ePc.syncNow(); await ePc.syncNow();
    expect(pc.s.patients.get('p_antigo')?.name).toBe('Paciente Formato Antigo Ficticio');
    expect(pc.s.patients.has(a.patientId)).toBe(true);
    expect(ePc.badCount()).toBe(1); // só o trocado
    expect(pc.s.sync?.message).toMatch(/1 registro\(s\) no formato antigo/);
    const row = (id: string) => JSON.parse(mock.rows.find((r: { id: string }) => r.id === id).data);
    for (const id of ['p_antigo', 'p_excluido', a.patientId]) expect(row(id).a).toBe(1); // reenviados no formato novo
    expect(row('p_trocado').a).toBeUndefined();
    await ePhone.syncNow();
    expect(phone.s.patients.get('p_antigo')?.name).toBe('Paciente Formato Antigo Ficticio');
    expect(phone.s.patients.has(a.patientId)).toBe(true);
    expect(ePhone.badCount()).toBe(1);
  }, 30000);
});
