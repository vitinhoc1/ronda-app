// Cofre local: IndexedDB com todos os registros cifrados (AES-GCM).
// Ambientes separados: "demo" (dados fictícios) e "prod" (uso real).

import type { Perms } from '../core/perms';
import { normalizeUser, deriveKeyFromPin, importDataKey, keyFromSecret, newDataKey, open, openJSON, PBKDF2_ITERATIONS, randomBytes, b64, unb64, seal, sealJSON, type Sealed } from './crypto';

export type Env = 'demo' | 'prod';
export type Kind = 'patient' | 'admission' | 'lab' | 'imaging' | 'prescription' | 'doc' | 'photo' | 'audit' | 'settings';

interface Row extends Sealed { id: string; kind: Kind }

/** Dados associados (AES-GCM): amarram o conteúdo cifrado ao id e ao tipo do registro. */
export const recordAad = (id: string, kind: Kind) => `ronda-rec|${id}|${kind}`;

export interface VaultMeta {
  version: 1;
  env: Env;
  salt: string;
  iterations: number;
  wrappedByPin: Sealed;
  /** 'senha' = alfanumérica (padrão no ambiente real); ausente = PIN numérico. */
  pinKind?: 'senha';
  passkey?: { credId: string; prfSalt: string; wrapped: Sealed };
  /** (formato antigo, um único usuário) — migrado para `users`. */
  password?: UserCred;
  /** Usuários com senha: a senha nunca é guardada, só a chave do cofre embrulhada por ela. */
  users?: UserCred[];
  /** Sincronização (nuvem cifrada): endereço e conta; tokens e chave ficam em `sealed`, cifrados com a chave do cofre. */
  sync?: SyncMeta;
  /** Computador compartilhado: sem PIN; a chave do cofre só abre com a senha de criptografia da nuvem. */
  shared?: { wrapped: Sealed };
  createdAt: string;
  failedAttempts: number;
  lockedUntil?: number;
  /** Todos os registros já estão cifrados com id e tipo como dados associados: os do formato antigo são recusados. */
  aad?: boolean;
}

export interface SyncMeta { url: string; anon: string; email: string; userId: string; /** Dono dos dados quando o usuário é membro de uma equipe. */ owner?: string; /** Restrições definidas pelo dono (membros da equipe). */ perms?: Perms; space: string; deviceId: string; sealed: Sealed; linkedAt: string }
/** Segredos da sincronização (guardados cifrados): token da sessão e chave de criptografia da nuvem. */
export interface SyncSecret { refreshToken: string; accessToken?: string; expiresAt?: number; key: string }
/** Estado da sincronização (sem dados clínicos: só identificadores aleatórios e números de sequência). */
export interface SyncState {
  lastSeq: number;
  seen: Record<string, number>;
  pending: Record<string, string>;
  /** Registros da nuvem que não abriram (seq; legacy = formato antigo recusado). São tentados de novo a cada ciclo. */
  bad?: Record<string, { seq: number; legacy?: boolean }>;
  /** Diferença entre o relógio do servidor e o deste aparelho (ms), medida ao conectar. */
  skewMs?: number;
  /** Última conferência completa da lista de registros da nuvem. */
  reconciledAt?: string;
  /** Todos os registros deste aparelho já foram reenviados no formato com dados associados. */
  aadPushed?: boolean;
  /** Conferência única da nuvem inteira: registros no formato antigo legíveis são reenviados no novo. */
  aadScan?: boolean;
  /** Reenvio único (migração), separado das alterações locais: id → data original. */
  resend?: Record<string, string>;
}

export interface UserCred { user: string; name?: string; salt: string; iterations: number; wrapped: Sealed; createdAt?: string; /** Restrições (definidas com o PIN). */ perms?: Perms }

/** Lista de usuários (inclui o formato antigo de usuário único). */
export function usersOf(meta: VaultMeta | undefined): UserCred[] {
  if (!meta) return [];
  const list = [...(meta.users ?? [])];
  if (meta.password && !list.some((u) => u.user === meta.password!.user)) list.unshift(meta.password);
  return list;
}

const DB_VERSION = 1;

export function dbName(env: Env) {
  return env === 'demo' ? 'ronda-demo' : 'ronda-prod';
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error('Transação abortada'));
  });
}

export function openDB(env: Env): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(dbName(env), DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('records')) {
        const s = db.createObjectStore('records', { keyPath: 'id' });
        s.createIndex('kind', 'kind');
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function getMeta(db: IDBDatabase): Promise<VaultMeta | undefined> {
  const tx = db.transaction('meta', 'readonly');
  return req(tx.objectStore('meta').get('vault')) as Promise<VaultMeta | undefined>;
}

async function setMeta(db: IDBDatabase, meta: VaultMeta) {
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(meta, 'vault');
  await txDone(tx);
}

function credKey(user: string, password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  return deriveKeyFromPin(`${user}\u0000${password}`, salt, iterations);
}

export class WrongPinError extends Error {
  constructor(public remainingMs = 0) { super('PIN incorreto'); }
}

export class Vault {
  /** Quem desbloqueou (usuário) — undefined quando foi pelo PIN. */
  public currentUser?: string;
  private constructor(public env: Env, private db: IDBDatabase, private key: CryptoKey, public meta: VaultMeta) {}

  static async exists(env: Env): Promise<boolean> {
    const db = await openDB(env);
    try { return !!(await getMeta(db)); } finally { db.close(); }
  }

  static async readMeta(env: Env): Promise<VaultMeta | undefined> {
    const db = await openDB(env);
    try { return await getMeta(db); } finally { db.close(); }
  }

  static async create(env: Env, pin: string, iterations = PBKDF2_ITERATIONS, kind?: 'senha'): Promise<Vault> {
    const db = await openDB(env);
    if (await getMeta(db)) { db.close(); throw new Error('Já existe um cofre neste ambiente.'); }
    const salt = randomBytes(16);
    const kek = await deriveKeyFromPin(pin, salt, iterations);
    const { key, raw } = await newDataKey();
    const meta: VaultMeta = {
      version: 1, env, salt: b64(salt), iterations, wrappedByPin: await seal(kek, raw), pinKind: kind,
      createdAt: new Date().toISOString(), failedAttempts: 0,
    };
    raw.fill(0);
    await setMeta(db, meta);
    return new Vault(env, db, key, meta);
  }

  /** Cofre temporário de computador compartilhado (apagado ao sair). */
  static async createShared(env: Env, syncKeyRaw: Uint8Array): Promise<Vault> {
    const db = await openDB(env);
    if (await getMeta(db)) { db.close(); throw new Error('Já existe um cofre neste ambiente.'); }
    const { key, raw } = await newDataKey();
    const unusable = await importDataKey(randomBytes(32)); // não há PIN neste modo
    const meta: VaultMeta = {
      version: 1, env, salt: b64(randomBytes(16)), iterations: 1, wrappedByPin: await seal(unusable, raw),
      shared: { wrapped: await seal(await keyFromSecret(syncKeyRaw, 'ronda-shared'), raw) },
      createdAt: new Date().toISOString(), failedAttempts: 0,
    };
    raw.fill(0);
    await setMeta(db, meta);
    return new Vault(env, db, key, meta);
  }

  static async unlockShared(env: Env, syncKeyRaw: Uint8Array): Promise<Vault> {
    const db = await openDB(env);
    const meta = await getMeta(db);
    if (!meta?.shared) { db.close(); throw new Error('Cofre de computador compartilhado inexistente.'); }
    let raw: Uint8Array;
    try { raw = await open(await keyFromSecret(syncKeyRaw, 'ronda-shared'), meta.shared.wrapped); } catch { db.close(); throw new WrongPinError(); }
    const key = await importDataKey(raw);
    raw.fill(0);
    return new Vault(env, db, key, meta);
  }

  /** Lê o estado da sincronização sem desbloquear (só ids e números; nada clínico). */
  static async readSyncState(env: Env): Promise<SyncState | undefined> {
    const db = await openDB(env);
    try {
      const tx = db.transaction('meta', 'readonly');
      return (await req(tx.objectStore('meta').get('sync-state'))) as SyncState | undefined;
    } finally { db.close(); }
  }

  static async unlockWithPin(env: Env, pin: string): Promise<Vault> {
    const db = await openDB(env);
    const meta = await getMeta(db);
    if (!meta) { db.close(); throw new Error('Cofre inexistente.'); }
    if (meta.lockedUntil && Date.now() < meta.lockedUntil) {
      db.close();
      throw new WrongPinError(meta.lockedUntil - Date.now());
    }
    const kek = await deriveKeyFromPin(pin, unb64(meta.salt), meta.iterations);
    let raw: Uint8Array;
    try {
      raw = await open(kek, meta.wrappedByPin);
    } catch {
      meta.failedAttempts = (meta.failedAttempts ?? 0) + 1;
      // Atraso progressivo após 5 tentativas
      if (meta.failedAttempts >= 5) meta.lockedUntil = Date.now() + Math.min(30 * 60_000, 30_000 * 2 ** (meta.failedAttempts - 5));
      await setMeta(db, meta);
      db.close();
      throw new WrongPinError(meta.lockedUntil ? meta.lockedUntil - Date.now() : 0);
    }
    meta.failedAttempts = 0;
    meta.lockedUntil = undefined;
    await setMeta(db, meta);
    const key = await importDataKey(raw);
    raw.fill(0);
    return new Vault(env, db, key, meta);
  }

  /** Erros contam na mesma proteção do PIN (atraso progressivo após 5 tentativas). */
  static async unlockWithPassword(env: Env, user: string, password: string): Promise<Vault> {
    const db = await openDB(env);
    const meta = await getMeta(db);
    if (!meta) { db.close(); throw new Error('Cofre inexistente.'); }
    const users = usersOf(meta);
    if (!users.length) { db.close(); throw new Error('Acesso por usuário e senha não configurado.'); }
    if (meta.lockedUntil && Date.now() < meta.lockedUntil) { db.close(); throw new WrongPinError(meta.lockedUntil - Date.now()); }
    const cred = users.find((u) => u.user === normalizeUser(user));
    let raw: Uint8Array | undefined;
    if (cred) raw = await open(await credKey(cred.user, password, unb64(cred.salt), cred.iterations), cred.wrapped).catch(() => undefined);
    if (!raw) {
      meta.failedAttempts = (meta.failedAttempts ?? 0) + 1;
      if (meta.failedAttempts >= 5) meta.lockedUntil = Date.now() + Math.min(30 * 60_000, 30_000 * 2 ** (meta.failedAttempts - 5));
      await setMeta(db, meta);
      db.close();
      throw new WrongPinError(meta.lockedUntil ? meta.lockedUntil - Date.now() : 0);
    }
    meta.failedAttempts = 0;
    meta.lockedUntil = undefined;
    await setMeta(db, meta);
    const key = await importDataKey(raw);
    raw.fill(0);
    const v = new Vault(env, db, key, meta);
    v.currentUser = cred!.user;
    return v;
  }

  get users(): UserCred[] { return usersOf(this.meta); }

  private async rawWithPin(pin: string): Promise<Uint8Array> {
    const kekPin = await deriveKeyFromPin(pin, unb64(this.meta.salt), this.meta.iterations);
    return open(kekPin, this.meta.wrappedByPin).catch(() => { throw new WrongPinError(); });
  }

  private async saveUsers(list: UserCred[]) {
    this.meta = { ...this.meta, password: undefined, users: list };
    await setMeta(this.db, this.meta);
  }

  private static async makeCred(user: string, password: string, raw: Uint8Array, iterations: number, name?: string, createdAt?: string): Promise<UserCred> {
    const salt = randomBytes(16);
    return { user, name: name?.trim() || undefined, salt: b64(salt), iterations, wrapped: await seal(await credKey(user, password, salt, iterations), raw), createdAt: createdAt ?? new Date().toISOString() };
  }

  /** Adiciona um usuário (exige o PIN). */
  async addUser(pin: string, user: string, password: string, name?: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
    const u = normalizeUser(user);
    if (this.users.some((x) => x.user === u)) throw new Error(`O usuário "${u}" já existe.`);
    const raw = await this.rawWithPin(pin);
    const cred = await Vault.makeCred(u, password, raw, iterations, name);
    raw.fill(0);
    await this.saveUsers([...this.users, cred]);
  }

  /** Redefine a senha de um usuário com o PIN (ex.: senha esquecida). */
  async resetUserPassword(pin: string, user: string, password: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
    const old = this.users.find((x) => x.user === normalizeUser(user));
    if (!old) throw new Error('Usuário não encontrado.');
    const raw = await this.rawWithPin(pin);
    const cred = { ...(await Vault.makeCred(old.user, password, raw, iterations, old.name, old.createdAt)), perms: old.perms };
    raw.fill(0);
    await this.saveUsers(this.users.map((x) => (x.user === old.user ? cred : x)));
  }

  /** O próprio usuário troca a senha informando a atual. */
  async changeOwnPassword(user: string, current: string, password: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
    const old = this.users.find((x) => x.user === normalizeUser(user));
    if (!old) throw new Error('Usuário não encontrado.');
    const raw = await open(await credKey(old.user, current, unb64(old.salt), old.iterations), old.wrapped).catch(() => { throw new WrongPinError(); });
    const cred = { ...(await Vault.makeCred(old.user, password, raw, iterations, old.name, old.createdAt)), perms: old.perms };
    raw.fill(0);
    await this.saveUsers(this.users.map((x) => (x.user === old.user ? cred : x)));
  }

  /** Define as restrições de um usuário local (exige o PIN). */
  async setUserPerms(pin: string, user: string, perms: Perms): Promise<void> {
    const raw = await this.rawWithPin(pin);
    raw.fill(0);
    const u = normalizeUser(user);
    if (!this.users.some((x) => x.user === u)) throw new Error('Usuário não encontrado.');
    await this.saveUsers(this.users.map((x) => (x.user === u ? { ...x, perms } : x)));
  }

  /** Restrições do usuário que desbloqueou (undefined: entrou com PIN/biometria). */
  get localPerms(): Perms | undefined {
    return this.currentUser ? this.users.find((x) => x.user === this.currentUser)?.perms : undefined;
  }

  /** Atualiza as restrições de membro da equipe lidas da nuvem. */
  async setSyncPerms(perms: Perms | undefined): Promise<void> {
    if (!this.meta.sync) return;
    if (JSON.stringify(this.meta.sync.perms ?? {}) === JSON.stringify(perms ?? {})) return;
    this.meta = { ...this.meta, sync: { ...this.meta.sync, perms } };
    await setMeta(this.db, this.meta);
  }

  async removeUser(user: string): Promise<void> {
    await this.saveUsers(this.users.filter((x) => x.user !== normalizeUser(user)));
  }

  static async unlockWithSecret(env: Env, secret: Uint8Array): Promise<Vault> {
    const db = await openDB(env);
    const meta = await getMeta(db);
    if (!meta?.passkey) { db.close(); throw new Error('Desbloqueio biométrico não configurado.'); }
    const kek = await keyFromSecret(secret, 'ronda-passkey');
    const raw = await open(kek, meta.passkey.wrapped);
    const key = await importDataKey(raw);
    raw.fill(0);
    return new Vault(env, db, key, meta);
  }

  /** Requer o PIN atual para reembrulhar a chave (não guardamos a chave bruta). */
  async changePin(oldPin: string, newPin: string, kind?: 'senha'): Promise<void> {
    const kekOld = await deriveKeyFromPin(oldPin, unb64(this.meta.salt), this.meta.iterations);
    const raw = await open(kekOld, this.meta.wrappedByPin).catch(() => { throw new WrongPinError(); });
    const salt = randomBytes(16);
    const kek = await deriveKeyFromPin(newPin, salt, PBKDF2_ITERATIONS);
    this.meta = { ...this.meta, salt: b64(salt), iterations: PBKDF2_ITERATIONS, wrappedByPin: await seal(kek, raw), pinKind: kind };
    raw.fill(0);
    await setMeta(this.db, this.meta);
  }

  async enablePasskey(pin: string, credId: string, prfSalt: Uint8Array, secret: Uint8Array): Promise<void> {
    const kekPin = await deriveKeyFromPin(pin, unb64(this.meta.salt), this.meta.iterations);
    const raw = await open(kekPin, this.meta.wrappedByPin).catch(() => { throw new WrongPinError(); });
    const kek = await keyFromSecret(secret, 'ronda-passkey');
    this.meta = { ...this.meta, passkey: { credId, prfSalt: b64(prfSalt), wrapped: await seal(kek, raw) } };
    raw.fill(0);
    await setMeta(this.db, this.meta);
  }

  async disablePasskey(): Promise<void> {
    this.meta = { ...this.meta, passkey: undefined };
    await setMeta(this.db, this.meta);
  }

  // ---------- sincronização ----------
  async setSync(info: Omit<SyncMeta, 'sealed' | 'linkedAt'>, secret: SyncSecret): Promise<void> {
    this.meta = { ...this.meta, sync: { ...info, linkedAt: new Date().toISOString(), sealed: await sealJSON(this.key, secret) } };
    await setMeta(this.db, this.meta);
  }
  async syncSecret(): Promise<SyncSecret | undefined> {
    if (!this.meta.sync) return undefined;
    return openJSON<SyncSecret>(this.key, this.meta.sync.sealed);
  }
  async saveSyncSecret(secret: SyncSecret): Promise<void> {
    if (!this.meta.sync) return;
    this.meta = { ...this.meta, sync: { ...this.meta.sync, sealed: await sealJSON(this.key, secret) } };
    await setMeta(this.db, this.meta);
  }
  async clearSync(): Promise<void> {
    this.meta = { ...this.meta, sync: undefined };
    await setMeta(this.db, this.meta);
    const tx = this.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').delete('sync-state');
    await txDone(tx);
  }
  async syncState(): Promise<SyncState> {
    const tx = this.db.transaction('meta', 'readonly');
    const st = (await req(tx.objectStore('meta').get('sync-state'))) as SyncState | undefined;
    return st ?? { lastSeq: 0, seen: {}, pending: {} };
  }
  async saveSyncState(st: SyncState): Promise<void> {
    const tx = this.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(st, 'sync-state');
    await txDone(tx);
  }

  async putMany(items: { id: string; kind: Kind; value: unknown }[]): Promise<void> {
    if (!items.length) return;
    const rows: Row[] = await Promise.all(items.map(async (it) => ({ id: it.id, kind: it.kind, ...(await sealJSON(this.key, it.value, recordAad(it.id, it.kind))) })));
    const tx = this.db.transaction('records', 'readwrite');
    const s = tx.objectStore('records');
    for (const r of rows) s.put(r);
    await txDone(tx);
  }

  async deleteMany(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const tx = this.db.transaction('records', 'readwrite');
    const s = tx.objectStore('records');
    for (const id of ids) s.delete(id);
    await txDone(tx);
  }

  async loadAll(): Promise<{ id: string; kind: Kind; value: unknown }[]> {
    const tx = this.db.transaction('records', 'readonly');
    const rows = (await req(tx.objectStore('records').getAll())) as Row[];
    const out: { id: string; kind: Kind; value: unknown }[] = [];
    const legacy: { id: string; kind: Kind; value: unknown }[] = [];
    this.rejected = 0;
    // decifra em paralelo (o WebCrypto atende várias de uma vez): bem mais rápido que uma a uma
    const opened = await Promise.all(rows.map(async (r) => {
      if (!r.a && this.meta.aad) return undefined; // formato antigo depois da migração: não confiável
      try { return { r, value: await openJSON(this.key, r, recordAad(r.id, r.kind)) as unknown }; } catch { return undefined; }
    }));
    for (const o of opened) {
      if (!o) { this.rejected++; continue; }
      out.push({ id: o.r.id, kind: o.r.kind, value: o.value });
      if (!o.r.a) legacy.push({ id: o.r.id, kind: o.r.kind, value: o.value });
    }
    // migração: recifra com id e tipo como dados associados e passa a recusar o formato antigo
    if (!this.meta.aad && !this.rejected) {
      await this.putMany(legacy);
      this.meta = { ...this.meta, aad: true };
      await setMeta(this.db, this.meta);
    }
    return out;
  }
  /** Registros que não abriram na última carga (conteúdo trocado ou corrompido). */
  rejected = 0;

  /** Lê registros brutos (cifrados), para conferência de que nada fica em claro. */
  async rawRows(): Promise<Row[]> {
    const tx = this.db.transaction('records', 'readonly');
    return (await req(tx.objectStore('records').getAll())) as Row[];
  }

  /** Backup: arquivo JSON com metadados e registros ainda cifrados. */
  async exportBackup(): Promise<string> {
    const rows = await this.rawRows();
    return JSON.stringify({ app: 'ronda', format: 1, exportedAt: new Date().toISOString(), meta: { ...this.meta, failedAttempts: 0, lockedUntil: undefined, passkey: undefined, sync: undefined }, rows });
  }

  static async importBackup(env: Env, json: string, pin: string): Promise<Vault> {
    const data = JSON.parse(json) as { app: string; format: number; meta: VaultMeta; rows: Row[] };
    if (data.app !== 'ronda' || data.format !== 1) throw new Error('Arquivo de backup inválido.');
    // valida o PIN do backup antes de substituir qualquer coisa
    const kek = await deriveKeyFromPin(pin, unb64(data.meta.salt), data.meta.iterations);
    await open(kek, data.meta.wrappedByPin).catch(() => { throw new WrongPinError(); });
    await Vault.wipe(env);
    const db = await openDB(env);
    await setMeta(db, { ...data.meta, env });
    const tx = db.transaction('records', 'readwrite');
    for (const r of data.rows) tx.objectStore('records').put(r);
    await txDone(tx);
    db.close();
    return Vault.unlockWithPin(env, pin);
  }

  static async wipe(env: Env): Promise<void> {
    await new Promise<void>((res, rej) => {
      const r = indexedDB.deleteDatabase(dbName(env));
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
      r.onblocked = () => res();
    });
  }

  close() {
    this.db.close();
  }
}
