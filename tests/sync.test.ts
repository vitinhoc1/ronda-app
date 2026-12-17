import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';
import { SyncEngine, cleanupShared, cloudLogin, endSharedSession, linkDevice, mergeValues, parseProjectCode, projectCode, normalizeUrl, unwrapKeyWithPassword, listTeam, addTeamMember, removeTeamMember, resetMemberPassword, confirmTeam, teamVersion, setTeamMemberPerms, changeAccountPassword, type SavedKey } from '../src/data/sync';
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

  it('computador compartilhado: entra pela nuvem, envia e só apaga quando tudo foi confirmado', async () => {
    const mock = createMockSupabase(ANON);
    const phone = await device();
    const a = phone.s.createPatientAdmission({ name: 'Paciente Compartilhado Ficticio', age: 50, sex: 'F' }, { bedKey: 'E1|1310' });
    await phone.s.flush();
    await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'm@e.com', password: 'conta-123', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    const ePhone = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0);
    await ePhone.start();

    // computador do hospital (IndexedDB próprio, sem cofre)
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const opts = { url: URL_, anon: ANON, email: 'm@e.com', password: 'conta-123', passphrase: 'frase secreta longa', env: 'prod' as const, fetchFn: mock.fetchFn };
    await expect(cloudLogin({ ...opts, passphrase: 'errada errada' })).rejects.toThrow(/criptografia incorreta/);
    await expect(cloudLogin({ ...opts, env: 'demo' })).rejects.toThrow(/Não há dados/);
    expect(await Vault.readMeta('prod')).toBeUndefined(); // nada criado após falhas
    const v = await cloudLogin(opts);
    expect(v.meta.shared).toBeTruthy();
    let s = new Store(v); await s.load();
    let e = new SyncEngine(v, s, mock.fetchFn, 0); s.syncEngine = e; await e.start();
    expect(s.patientOf(s.activeAdmissions()[0]).name).toBe('Paciente Compartilhado Ficticio');
    s.addTask(a.id, 'Feito no computador do hospital');
    expect(await endSharedSession(v, s)).toBe(0);
    expect(await Vault.readMeta('prod')).toBeUndefined(); // apagado do computador
    await ePhone.syncNow();
    expect(phone.s.admissions.get(a.id)!.tasks.map((t) => t.text)).toContain('Feito no computador do hospital');

    // sem internet ao sair: NÃO apaga; na próxima entrada envia e continua
    const v2 = await cloudLogin(opts);
    s = new Store(v2); await s.load();
    let online = true;
    const flaky: typeof fetch = (i, init) => (online ? mock.fetchFn(i, init) : Promise.reject(new TypeError('offline')));
    e = new SyncEngine(v2, s, flaky, 0); s.syncEngine = e; await e.start();
    online = false;
    s.addTask(a.id, 'Feito sem internet');
    expect(await endSharedSession(v2, s)).toBeGreaterThan(0);
    expect((await cleanupShared('prod')).pending).toBeGreaterThan(0); // continua guardado
    await expect(cloudLogin({ ...opts, passphrase: 'outra frase longa' })).rejects.toThrow(/criptografia incorreta/);
    online = true;
    const v3 = await cloudLogin(opts);
    s = new Store(v3); await s.load();
    expect(s.admissions.get(a.id)!.tasks.map((t) => t.text)).toContain('Feito sem internet');
    e = new SyncEngine(v3, s, mock.fetchFn, 0); s.syncEngine = e; await e.start();
    expect(await endSharedSession(v3, s)).toBe(0);
    expect((await cleanupShared('prod')).shared).toBe(false);
    await ePhone.syncNow();
    expect(phone.s.admissions.get(a.id)!.tasks.map((t) => t.text)).toContain('Feito sem internet');
  }, 30000);
});

describe('computador compartilhado: senha de criptografia salva, cifrada pela senha da conta', () => {
  it('na segunda entrada pede só e-mail e senha da conta; senha errada ou trocada não abre', async () => {
    const mock = createMockSupabase(ANON);
    const phone = await device();
    await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'm@e.com', password: 'conta-123', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    let saved: SavedKey | undefined;
    const base = { url: URL_, anon: ANON, email: 'm@e.com', password: 'conta-123', env: 'prod' as const, fetchFn: mock.fetchFn, iterations: ITER };
    const v = await cloudLogin({ ...base, passphrase: 'frase secreta longa', onSavedKey: (k) => { saved = k; } });
    expect(saved).toBeDefined();
    expect(JSON.stringify(saved)).not.toContain('frase secreta longa');
    v.close(); await Vault.wipe('prod');
    const v2 = await cloudLogin({ ...base, savedKey: saved });
    expect(v2.meta.shared).toBeTruthy();
    v2.close(); await Vault.wipe('prod');
    // a chave salva não abre com outra senha (o login falha antes, e mesmo com outra conta válida não serviria)
    await expect(unwrapKeyWithPassword(saved!, 'outra-senha')).rejects.toBeTruthy();
    await expect(cloudLogin({ ...base, email: 'outro@e.com', savedKey: saved })).rejects.toThrow();
    // computador novo, sem nada salvo: entra só com e-mail e senha da conta (chave guardada na nuvem, cifrada)
    const cloud = mock.rows.find((r: { id: string }) => r.id.startsWith('__acctkey'));
    expect(cloud).toBeDefined();
    expect(JSON.stringify(cloud)).not.toContain('frase secreta longa');
    const v3 = await cloudLogin(base);
    expect(v3.meta.shared).toBeTruthy();
    v3.close(); await Vault.wipe('prod');
    await expect(cloudLogin({ ...base, password: 'senha-errada' })).rejects.toThrow();
  });
});

describe('equipe: usuários criados no app', () => {
  it('membro entra só com e-mail e senha, vê e altera os mesmos pacientes; ao ser removido perde o acesso', async () => {
    const mock = createMockSupabase(ANON);
    const phone = await device();
    const a = phone.s.createPatientAdmission({ name: 'Paciente Equipe Ficticio', age: 60, sex: 'M' }, { bedKey: 'E1|1312' });
    await phone.s.flush();
    await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'dono@e.com', password: 'conta-dono', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    const eP = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0); phone.s.syncEngine = eP;
    await eP.start();
    expect(await listTeam(eP)).toEqual([]);
    await expect(addTeamMember(eP, { email: 'x', password: 'senha-123' })).rejects.toThrow(/E-mail inválido/);
    await addTeamMember(eP, { email: 'Residente@E.com', password: 'senha-resid', name: 'Residente Ficticio', iterations: ITER });
    expect((await listTeam(eP)).map((m) => m.email)).toEqual(['residente@e.com']);
    await expect(addTeamMember(eP, { email: 'residente@e.com', password: 'outra-senha', iterations: ITER })).rejects.toThrow(/Já existe/);
    expect(JSON.stringify(mock.rows)).not.toContain('senha-resid');

    // residente no computador: só e-mail e senha
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const v = await cloudLogin({ url: URL_, anon: ANON, email: 'residente@e.com', password: 'senha-resid', env: 'prod', fetchFn: mock.fetchFn });
    expect(v.meta.sync!.owner).toBe(eP.meta.userId);
    const s = new Store(v); await s.load();
    const e = new SyncEngine(v, s, mock.fetchFn, 0); s.syncEngine = e; await e.start();
    expect(s.patientOf(s.activeAdmissions()[0]).name).toBe('Paciente Equipe Ficticio');
    s.addTask(a.id, 'Feito pelo residente');
    await expect(addTeamMember(e, { email: 'outro@e.com', password: 'senha-outro' })).rejects.toThrow(/Só quem criou/);
    expect(await endSharedSession(v, s)).toBe(0);
    await eP.syncNow();
    expect(phone.s.admissions.get(a.id)!.tasks.map((t) => t.text)).toContain('Feito pelo residente');

    // troca de senha do residente: continua entrando só com a nova
    const v2 = await cloudLogin({ url: URL_, anon: ANON, email: 'residente@e.com', password: 'senha-resid', env: 'prod', fetchFn: mock.fetchFn });
    const s2 = new Store(v2); await s2.load();
    const e2 = new SyncEngine(v2, s2, mock.fetchFn, 0); s2.syncEngine = e2; await e2.start();
    await changeAccountPassword(e2, 'senha-resid', 'nova-senha-resid', ITER);
    await endSharedSession(v2, s2);
    const v3 = await cloudLogin({ url: URL_, anon: ANON, email: 'residente@e.com', password: 'nova-senha-resid', env: 'prod', fetchFn: mock.fetchFn });
    const s3 = new Store(v3); await s3.load();
    await endSharedSession(v3, s3);

    // removido: perde o acesso
    const id = (await listTeam(eP))[0].member;
    await removeTeamMember(eP, id);
    expect(await listTeam(eP)).toEqual([]);
    await expect(cloudLogin({ url: URL_, anon: ANON, email: 'residente@e.com', password: 'nova-senha-resid', env: 'prod', fetchFn: mock.fetchFn })).rejects.toThrow();
  });

  it('administração pelo app: confirma e-mail, redefine senha esquecida e apaga a conta sem abrir o Supabase', async () => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const mock = createMockSupabase(ANON);
    const phone = await device();
    phone.s.createPatientAdmission({ name: 'Paciente Admin Ficticio', age: 50, sex: 'F' }, { bedKey: 'E1|1313' });
    await phone.s.flush();
    await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'dono2@e.com', password: 'conta-dono', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    const eP = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0); phone.s.syncEngine = eP;
    await eP.start();
    expect(await teamVersion(eP)).toBe(3);

    // projeto exige confirmação de e-mail: o app confirma sozinho
    mock.setRequireConfirm(true);
    const r = await addTeamMember(eP, { email: 'r2@e.com', password: 'senha-r2-ok', iterations: ITER });
    expect(r.confirmed).toBe(true);
    const login = (pw: string) => cloudLogin({ url: URL_, anon: ANON, email: 'r2@e.com', password: pw, env: 'prod', fetchFn: mock.fetchFn });
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); // computador compartilhado
    const close = async (v: Vault) => { const s = new Store(v); await s.load(); await endSharedSession(v, s); };
    await close(await login('senha-r2-ok'));

    // esqueceu a senha: o dono define outra; a antiga deixa de valer
    const x = (await listTeam(eP))[0];
    await expect(resetMemberPassword(eP, x, 'curta')).rejects.toThrow(/8 caracteres/);
    await resetMemberPassword(eP, x, 'senha-nova-r2', ITER);
    await expect(login('senha-r2-ok')).rejects.toThrow();
    const v = await login('senha-nova-r2');
    expect(v.meta.sync!.owner).toBe(eP.meta.userId);
    await close(v);

    // remover apaga a conta: o mesmo e-mail pode ser criado de novo
    expect((await removeTeamMember(eP, x.member)).deleted).toBe(true);
    expect(mock.users.has('r2@e.com')).toBe(false);
    await addTeamMember(eP, { email: 'r2@e.com', password: 'senha-r2-de-novo', iterations: ITER });
    expect((await listTeam(eP)).map((m) => m.email)).toEqual(['r2@e.com']);

    // SQL antigo: o app avisa que precisa atualizar e só tira o acesso
    mock.setTeamVersion(1);
    expect(await teamVersion(eP)).toBe(1);
    await expect(confirmTeam(eP)).rejects.toThrow(/atualize o SQL/);
    expect((await removeTeamMember(eP, (await listTeam(eP))[0].member)).deleted).toBe(false);
    mock.disableTeam();
    expect(await teamVersion(eP)).toBe(0);
  });

  it('permissões: o dono restringe um membro; o membro lê, mas não consegue mudar as próprias', async () => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const mock = createMockSupabase(ANON);
    const phone = await device();
    phone.s.createPatientAdmission({ name: 'Paciente Perm Ficticio', age: 40, sex: 'M' }, { bedKey: 'E1|1314' });
    await phone.s.flush();
    await linkDevice(phone.v, phone.s, { url: URL_, anon: ANON, email: 'dono3@e.com', password: 'conta-dono', passphrase: 'frase secreta longa', create: true, fetchFn: mock.fetchFn, iterations: ITER });
    const eP = new SyncEngine(phone.v, phone.s, mock.fetchFn, 0); phone.s.syncEngine = eP;
    await eP.start();
    await addTeamMember(eP, { email: 'r3@e.com', password: 'senha-r3-ok', iterations: ITER });
    const x = (await listTeam(eP))[0];
    await setTeamMemberPerms(eP, x.member, { bedChange: false, outcome: false, settings: true });
    expect((await listTeam(eP))[0].perms).toEqual({ bedChange: false, outcome: false });
    expect(phone.s.can('bedChange')).toBe(true); // o dono pode tudo

    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const v = await cloudLogin({ url: URL_, anon: ANON, email: 'r3@e.com', password: 'senha-r3-ok', env: 'prod', fetchFn: mock.fetchFn });
    expect(v.meta.sync!.perms).toEqual({ bedChange: false, outcome: false });
    const s = new Store(v); await s.load();
    const e = new SyncEngine(v, s, mock.fetchFn, 0); s.syncEngine = e; await e.start();
    const denied: string[] = []; s.onDenied = (k) => denied.push(k);
    const adm = s.activeAdmissions()[0];
    s.moveBed(adm.id, 'E1|1315');
    s.setOutcome(adm.id, 'discharged');
    expect(s.admissions.get(adm.id)!.bedKey).toBe('E1|1314');
    expect(s.admissions.get(adm.id)!.status).toBe('active');
    expect(denied).toEqual(['bedChange', 'outcome']);
    expect(s.can('deleteRecords')).toBe(true); // o resto continua liberado
    // membro não altera as próprias permissões (só o dono)
    await expect(setTeamMemberPerms(e, v.meta.sync!.userId, {})).rejects.toThrow(/Só quem criou/);
    await e.authed((c, t) => c.setMemberPerms(t, eP.meta.userId, v.meta.sync!.userId, {}));
    expect((await listTeam(eP))[0].perms).toEqual({ bedChange: false, outcome: false });

    // o dono libera: o membro recebe na próxima leitura
    await setTeamMemberPerms(eP, x.member, {});
    await e.refreshPerms(true);
    expect(s.can('bedChange')).toBe(true);
    s.moveBed(adm.id, 'E1|1315');
    expect(s.admissions.get(adm.id)!.bedKey).toBe('E1|1315');
    await endSharedSession(v, s);

    // SQL antigo (sem a coluna): avisa para atualizar e a lista continua funcionando
    mock.setTeamVersion(2);
    await expect(setTeamMemberPerms(eP, x.member, { outcome: false })).rejects.toThrow(/Atualize a equipe/);
    expect((await listTeam(eP)).map((m) => m.email)).toEqual(['r3@e.com']);
  });
});
