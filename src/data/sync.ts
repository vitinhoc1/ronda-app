// Sincronização entre aparelhos (celular e computador) por uma nuvem Supabase.
//
// Criptografia de ponta a ponta: cada registro sai do aparelho já cifrado (AES-GCM) com uma chave
// derivada da "senha de criptografia da sincronização", que nunca é enviada. O servidor guarda apenas
// identificadores aleatórios, números de sequência e conteúdo ilegível. A senha da conta Supabase
// serve só para entrar na conta (o servidor a conhece) e por isso NÃO é usada para cifrar.

import { cleanPerms, type Perms } from '../core/perms';
import { b64, importDataKey, openJSON, randomBytes, sealJSON, unb64, type Sealed } from './crypto';
import { Vault, WrongPinError, type Env, type Kind, type SyncSecret, type SyncState } from './vault';
import type { Store } from './store';
import { uid } from '../core/util';
import { mergeRecord } from './tombs';

export const SYNC_ITERATIONS = 600_000;
const META_ID = '__meta';
/** Chave de criptografia cifrada pela senha da conta (permite entrar só com e-mail e senha). */
const ACCT_KEY_ID = '__acctkey';
/** Chave de cada usuário da equipe (cifrada pela senha dele). */
const acctKeyId = (userId: string) => `__acctkey:${userId}`;
/** Linhas de controle (não são registros do app). */
const isSystemRow = (id: string) => id.startsWith('__');

/** Comandos SQL para preparar o projeto Supabase (colados uma vez no "SQL Editor"). */
export const SETUP_SQL = `-- Ronda: tabela de sincronização (conteúdo sempre cifrado no aparelho)
create sequence if not exists public.ronda_seq;
create table if not exists public.ronda_records (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  space text not null,
  id text not null,
  seq bigint not null default nextval('public.ronda_seq'),
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (owner, space, id)
);
create index if not exists ronda_records_seq on public.ronda_records (owner, space, seq);
create or replace function public.ronda_bump() returns trigger language plpgsql as $$
begin new.seq := nextval('public.ronda_seq'); new.updated_at := now(); return new; end $$;
drop trigger if exists ronda_bump on public.ronda_records;
create trigger ronda_bump before insert or update on public.ronda_records for each row execute function public.ronda_bump();
alter table public.ronda_records enable row level security;
drop policy if exists ronda_dono on public.ronda_records;
create policy ronda_dono on public.ronda_records for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update, delete on public.ronda_records to authenticated;
grant usage on sequence public.ronda_seq to authenticated;
revoke all on public.ronda_records from anon;`;

/** Equipe: outros usuários (contas do Supabase) acessam os dados do dono. Pode ser rodado depois, à parte. */
export const TEAM_SQL = `-- Ronda: equipe (usuários criados no app acessam os mesmos pacientes)
create table if not exists public.ronda_members (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  member uuid not null references auth.users(id) on delete cascade,
  email text not null,
  name text,
  created_at timestamptz not null default now(),
  primary key (owner, member)
);
alter table public.ronda_members enable row level security;
drop policy if exists ronda_membros_dono on public.ronda_members;
create policy ronda_membros_dono on public.ronda_members for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists ronda_membros_eu on public.ronda_members;
create policy ronda_membros_eu on public.ronda_members for select to authenticated using (member = auth.uid());
grant select, insert, update, delete on public.ronda_members to authenticated;
revoke all on public.ronda_members from anon;
create or replace function public.ronda_is_member(o uuid) returns boolean
  language sql security definer stable set search_path = public
  as $$ select exists (select 1 from public.ronda_members where owner = o and member = auth.uid()) $$;
revoke all on function public.ronda_is_member(uuid) from public, anon;
grant execute on function public.ronda_is_member(uuid) to authenticated;
drop policy if exists ronda_dono on public.ronda_records;
create policy ronda_dono on public.ronda_records for all to authenticated
  using (owner = auth.uid() or public.ronda_is_member(owner))
  with check (owner = auth.uid() or public.ronda_is_member(owner));
-- administração pelo app (só o dono, só para contas da própria equipe)
-- permissões de cada membro: só o dono altera; o membro lê as próprias
alter table public.ronda_members add column if not exists perms jsonb not null default '{}'::jsonb;
create or replace function public.ronda_team_version() returns int language sql immutable as $$ select 3 $$;
grant execute on function public.ronda_team_version() to authenticated;
create or replace function public.ronda_team_confirm() returns int
  language plpgsql security definer set search_path = ''
  as $$ declare n int; begin
    update auth.users set email_confirmed_at = now()
      where email_confirmed_at is null
        and id in (select member from public.ronda_members where owner = auth.uid());
    get diagnostics n = row_count; return n;
  end $$;
create or replace function public.ronda_team_set_password(p_member uuid, p_password text) returns void
  language plpgsql security definer set search_path = ''
  as $$ begin
    if length(coalesce(p_password, '')) < 8 then raise exception 'A senha precisa ter ao menos 8 caracteres.'; end if;
    if not exists (select 1 from public.ronda_members where owner = auth.uid() and member = p_member) then
      raise exception 'Esta conta não é da sua equipe.'; end if;
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
      where id = p_member;
  end $$;
create or replace function public.ronda_team_delete(p_member uuid) returns void
  language plpgsql security definer set search_path = ''
  as $$ begin
    if p_member = auth.uid() or not exists (select 1 from public.ronda_members where owner = auth.uid() and member = p_member) then
      raise exception 'Esta conta não é da sua equipe.'; end if;
    delete from auth.users where id = p_member;
  end $$;
revoke all on function public.ronda_team_confirm() from public, anon;
revoke all on function public.ronda_team_set_password(uuid, text) from public, anon;
revoke all on function public.ronda_team_delete(uuid) from public, anon;
grant execute on function public.ronda_team_confirm() to authenticated;
grant execute on function public.ronda_team_set_password(uuid, text) to authenticated;
grant execute on function public.ronda_team_delete(uuid) to authenticated;
notify pgrst, 'reload schema';`;
/** Tudo de uma vez (preparação + equipe); pode ser rodado de novo sem apagar nada. */
export const ALL_SQL = () => SETUP_SQL + '\n\n' + TEAM_SQL;
/** Versão do SQL de equipe que este app espera (ronda_team_version). */
export const TEAM_SQL_VERSION = 3;

export class SyncError extends Error {
  constructor(message: string, public kind: 'auth' | 'network' | 'setup' | 'key' | 'saved' | 'server' = 'server') { super(message); }
}

// ---------- código do projeto (endereço + chave pública), para levar de um aparelho ao outro ----------
export function projectCode(url: string, anon: string): string {
  return 'ronda1:' + b64(new TextEncoder().encode(JSON.stringify({ u: url, k: anon })));
}
export function parseProjectCode(code: string): { url: string; anon: string } | undefined {
  const m = code.trim().match(/^ronda1:([A-Za-z0-9+/=]+)$/);
  if (!m) return undefined;
  try {
    const o = JSON.parse(new TextDecoder().decode(unb64(m[1]))) as { u: string; k: string };
    return o.u && o.k ? { url: o.u, anon: o.k } : undefined;
  } catch { return undefined; }
}
export function normalizeUrl(u: string): string {
  let s = u.trim().replace(/\/+$/, '');
  s = s.replace(/\/(rest|auth)\/v1.*$/, '');
  if (s && !/^https?:\/\//.test(s)) s = 'https://' + s;
  return s;
}

// ---------- cliente mínimo do Supabase (Auth + PostgREST) ----------
interface Session { accessToken: string; refreshToken: string; expiresAt: number; userId: string }
export interface RemoteRow { id: string; seq: number; data: string }
export interface TeamMember { member: string; email: string; name?: string; created_at?: string; perms?: Perms }

export class SupabaseClient {
  constructor(public url: string, public anon: string, private fetchFn: typeof fetch = (...a) => fetch(...a)) {}

  private async call(path: string, init: RequestInit & { token?: string } = {}): Promise<Response> {
    const headers: Record<string, string> = { apikey: this.anon, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) };
    headers.Authorization = `Bearer ${init.token ?? this.anon}`;
    try {
      return await this.fetchFn(this.url + path, { ...init, headers });
    } catch {
      throw new SyncError('Sem conexão com o servidor de sincronização.', 'network');
    }
  }

  private async session(r: Response): Promise<Session> {
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id: string }; error_description?: string; msg?: string; message?: string; error_code?: string };
    if (!r.ok || !j.access_token || !j.refresh_token || !j.user) {
      const msg = j.error_description || j.msg || j.message || `erro ${r.status}`;
      if (/invalid login|invalid_grant|credentials/i.test(msg)) throw new SyncError('E-mail ou senha da conta incorretos.', 'auth');
      if (/not confirmed/i.test(msg)) throw new SyncError('Confirme o e-mail da conta (link enviado pelo Supabase) e tente de novo.', 'auth');
      if (r.status === 401 || r.status === 403) throw new SyncError(r.status === 401 && /api key/i.test(msg) ? 'Chave pública (anon) inválida.' : msg, 'auth');
      throw new SyncError(msg, r.status >= 500 ? 'server' : 'auth');
    }
    return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000, userId: j.user.id };
  }

  async signIn(email: string, password: string): Promise<Session> {
    return this.session(await this.call('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }));
  }
  /** Cria a conta. Se o projeto exigir confirmação por e-mail, devolve undefined. */
  async signUp(email: string, password: string): Promise<Session | undefined> {
    const r = await this.call('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ email, password }) });
    const j = (await r.clone().json().catch(() => ({}))) as { access_token?: string; msg?: string; message?: string; error_description?: string };
    if (r.ok && !j.access_token) return undefined;
    if (!r.ok) {
      const msg = j.msg || j.message || j.error_description || `erro ${r.status}`;
      if (/already|registered|exists/i.test(msg)) throw new SyncError('Já existe uma conta com este e-mail. Use "Já tenho conta".', 'auth');
      throw new SyncError(msg, 'auth');
    }
    return this.session(r);
  }
  async refresh(refreshToken: string): Promise<Session> {
    return this.session(await this.call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }) }));
  }

  private async check(r: Response): Promise<Response> {
    if (r.ok) return r;
    const t = await r.text().catch(() => '');
    if (r.status === 401 || /JWT expired/i.test(t)) throw new SyncError('Sessão expirada', 'auth');
    if (r.status === 404 || /relation .* does not exist|ronda_records/i.test(t)) throw new SyncError('A tabela do Ronda não existe no projeto. Rode o SQL de preparação (Ajustes → Sincronização → Como preparar).', 'setup');
    throw new SyncError(`Erro do servidor (${r.status}) ${t.slice(0, 160)}`, r.status >= 500 ? 'server' : 'setup');
  }

  /** Lista leve (sem conteúdo) do que mudou depois de `afterSeq`. */
  async listSince(token: string, space: string, afterSeq: number, limit = 1000, owner?: string): Promise<{ id: string; seq: number }[]> {
    const q = `/rest/v1/ronda_records?select=id,seq&space=eq.${encodeURIComponent(space)}${owner ? `&owner=eq.${owner}` : ''}&seq=gt.${afterSeq}&order=seq.asc&limit=${limit}`;
    return (await this.check(await this.call(q, { token }))).json();
  }
  async fetchRows(token: string, space: string, ids: string[], owner?: string): Promise<RemoteRow[]> {
    const list = ids.map((i) => `"${i.replace(/"/g, '')}"`).join(',');
    const q = `/rest/v1/ronda_records?select=id,seq,data&space=eq.${encodeURIComponent(space)}${owner ? `&owner=eq.${owner}` : ''}&id=in.(${encodeURIComponent(list)})`;
    return (await this.check(await this.call(q, { token }))).json();
  }
  // ---------- equipe ----------
  private async team(r: Response): Promise<Response> {
    if (r.ok) return r;
    const t = await r.text().catch(() => '');
    if (r.status === 404 || /ronda_members|does not exist|schema cache/i.test(t)) throw new SyncError('A equipe ainda não foi ativada no Supabase: rode o SQL de equipe (Ajustes → Sincronização → Usuários).', 'setup');
    if (r.status === 401 || /JWT expired/i.test(t)) throw new SyncError('Sessão expirada', 'auth');
    throw new SyncError(`Erro do servidor (${r.status}) ${t.slice(0, 160)}`, r.status >= 500 ? 'server' : 'setup');
  }
  /** Dono dos dados para quem é membro de uma equipe (undefined: usa os próprios dados). */
  async membershipOwner(token: string, me: string): Promise<string | undefined> {
    return (await this.membership(token, me))?.owner;
  }
  /** Equipe de que sou membro e as restrições que o dono definiu para mim. */
  async membership(token: string, me: string): Promise<{ owner: string; perms?: Perms } | undefined> {
    let r = await this.call(`/rest/v1/ronda_members?select=owner,perms&member=eq.${me}&limit=1`, { token });
    if (!r.ok && r.status === 400) r = await this.call(`/rest/v1/ronda_members?select=owner&member=eq.${me}&limit=1`, { token }); // SQL sem a coluna
    if (!r.ok) return undefined; // equipe não ativada: segue com os próprios dados
    const j = (await r.json().catch(() => [])) as { owner: string; perms?: Perms }[];
    return j[0]?.owner && j[0].owner !== me ? { owner: j[0].owner, perms: cleanPerms(j[0].perms ?? {}) } : undefined;
  }
  async setMemberPerms(token: string, owner: string, member: string, perms: Perms): Promise<void> {
    await this.team(await this.call(`/rest/v1/ronda_members?owner=eq.${owner}&member=eq.${member}`, { method: 'PATCH', token, body: JSON.stringify({ perms: cleanPerms(perms) }) }));
  }
  async listMembers(token: string, owner: string): Promise<TeamMember[]> {
    const q = (cols: string) => this.call(`/rest/v1/ronda_members?select=${cols}&owner=eq.${owner}&order=created_at.asc`, { token });
    let r = await q('member,email,name,created_at,perms');
    if (!r.ok && r.status === 400) r = await q('member,email,name,created_at'); // SQL sem a coluna de permissões
    return (await this.team(r)).json();
  }
  async addMember(token: string, owner: string, m: { member: string; email: string; name?: string }): Promise<void> {
    await this.team(await this.call('/rest/v1/ronda_members?on_conflict=owner,member', { method: 'POST', token, body: JSON.stringify({ owner, ...m }), headers: { Prefer: 'resolution=merge-duplicates' } }));
  }
  async removeMember(token: string, owner: string, member: string): Promise<void> {
    await this.team(await this.call(`/rest/v1/ronda_members?owner=eq.${owner}&member=eq.${member}`, { method: 'DELETE', token }));
  }
  /** Chama uma função do banco (rpc). Função ausente → SyncError 'setup'. */
  async rpc<T = unknown>(token: string, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const r = await this.call(`/rest/v1/rpc/${fn}`, { method: 'POST', token, body: JSON.stringify(args) });
    const t = await r.text().catch(() => '');
    if (r.ok) { try { return (t ? JSON.parse(t) : undefined) as T; } catch { return undefined as T; } }
    let msg = t;
    try { const j = JSON.parse(t) as { message?: string; code?: string }; msg = j.message ?? t; if (j.code === 'PGRST202' || r.status === 404) throw new SyncError('Função do Ronda ausente no banco: atualize o SQL (Ajustes → Sincronização → Usuários).', 'setup'); } catch (e) { if (e instanceof SyncError) throw e; }
    if (r.status === 401 || /JWT expired/i.test(t)) throw new SyncError('Sessão expirada', 'auth');
    throw new SyncError(msg.slice(0, 200) || `Erro do servidor (${r.status})`, r.status >= 500 ? 'server' : 'auth');
  }
  /** 0: equipe não ativada; 1: SQL antigo (sem administração pelo app); 2+: atual. */
  async teamVersion(token: string, owner: string): Promise<number> {
    try { await this.listMembers(token, owner); } catch (e) { if (e instanceof SyncError && e.kind === 'setup') return 0; throw e; }
    try { return Number(await this.rpc<number>(token, 'ronda_team_version')) || 1; } catch (e) { if (e instanceof SyncError && e.kind === 'setup') return 1; throw e; }
  }
  async deleteRows(token: string, owner: string, space: string, ids: string[]): Promise<void> {
    const list = ids.map((i) => `"${i.replace(/"/g, '')}"`).join(',');
    await this.check(await this.call(`/rest/v1/ronda_records?owner=eq.${owner}&space=eq.${encodeURIComponent(space)}&id=in.(${encodeURIComponent(list)})`, { method: 'DELETE', token }));
  }
  /** Cria a conta de outra pessoa sem trocar a sessão atual. */
  async createAccount(email: string, password: string): Promise<{ userId: string; confirmed: boolean }> {
    const r = await this.call('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ email, password }) });
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; user?: { id: string; identities?: unknown[] }; id?: string; identities?: unknown[]; msg?: string; message?: string; error_description?: string };
    if (!r.ok) {
      const msg = j.msg || j.message || j.error_description || `erro ${r.status}`;
      if (/already|registered|exists/i.test(msg)) throw new SyncError('Já existe uma conta com este e-mail.', 'auth');
      if (/password/i.test(msg)) throw new SyncError(`Senha recusada pelo Supabase: ${msg}`, 'auth');
      if (/signups? not allowed|disabled/i.test(msg)) throw new SyncError('O cadastro de contas está desativado no Supabase (Authentication → Sign In / Providers → Allow new users to sign up).', 'setup');
      throw new SyncError(msg, 'auth');
    }
    const u = j.user ?? (j.id ? { id: j.id, identities: j.identities } : undefined);
    if (!u) throw new SyncError('O Supabase não devolveu a conta criada.', 'server');
    if (Array.isArray(u.identities) && u.identities.length === 0) throw new SyncError('Já existe uma conta com este e-mail.', 'auth');
    return { userId: u.id, confirmed: !!j.access_token };
  }
  async updatePassword(token: string, password: string): Promise<void> {
    const r = await this.call('/auth/v1/user', { method: 'PUT', token, body: JSON.stringify({ password }) });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { msg?: string; message?: string };
      throw new SyncError(`Não foi possível trocar a senha: ${j.msg || j.message || r.status}`, 'auth');
    }
  }

  async upsert(token: string, owner: string, space: string, rows: { id: string; data: string }[]): Promise<{ id: string; seq: number; updated_at?: string }[]> {
    const body = JSON.stringify(rows.map((r) => ({ owner, space, id: r.id, data: r.data })));
    const r = await this.call('/rest/v1/ronda_records?on_conflict=owner,space,id&select=id,seq,updated_at', {
      method: 'POST', token, body, headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    });
    return (await this.check(r)).json();
  }
}

// ---------- chave da nuvem ----------
interface SpaceMeta { v: 1; salt: string; iterations: number; check: Sealed; /** Registros cifrados com o id como dados associados; o formato antigo passa a ser recusado. */ aad?: 1 }
/** Dados associados de um registro na nuvem: amarram o conteúdo ao ambiente e ao id. */
const cloudAad = (space: string, id: string) => `ronda-cloud|${space}|${id}`;
/** Registro no formato antigo pertence ao id da linha? (o próprio registro traz o id; configurações; exclusão) */
export function legacyBelongs(id: string, env: { k: string; v: unknown }): boolean {
  if (env.v === null) return true;
  if (id === 'settings') return env.k === 'settings';
  return typeof env.v === 'object' && (env.v as { id?: unknown }).id === id;
}
/** Diferença de relógio a partir da qual o app avisa. */
const SKEW_WARN_MS = 2 * 60_000;
/** Conferência completa da lista de registros da nuvem (pega gravações que terminaram fora de ordem). */
const RECONCILE_MS = 6 * 3_600_000;

export async function deriveSyncKeyRaw(passphrase: string, salt: Uint8Array, iterations = SYNC_ITERATIONS): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, 256);
  return new Uint8Array(bits);
}

export function validateSyncPassphrase(p: string): string | null {
  if (p.length < 10) return 'A senha de criptografia precisa ter ao menos 10 caracteres.';
  if (/^(.)\1+$/.test(p)) return 'Evite caracteres repetidos.';
  return null;
}

/** Conteúdo cifrado de cada registro na nuvem. */
interface Envelope { k: Kind; v: unknown | null; at: string; dev: string }

// ---------- mescla em caso de conflito (os dois aparelhos alteraram o mesmo registro) ----------

/**
 * Junta duas versões do mesmo registro sem perder informação: listas com itens identificados
 * (evoluções, pendências, procedimentos…) são unidas, exceto os itens excluídos (lápides);
 * a ordem vem de quem reordenou por último; nos demais campos vale a versão mais recente.
 */
export function mergeValues(a: unknown, b: unknown, aNewer: boolean): unknown {
  return mergeRecord(a, b, aNewer);
}

// ---------- motor ----------
export interface LinkOptions { url: string; anon: string; email: string; password: string; passphrase: string; create?: boolean; fetchFn?: typeof fetch; iterations?: number }

/**
 * Liga este aparelho à nuvem. Na primeira vez (nuvem vazia) cria a chave; nos demais aparelhos
 * confere a senha de criptografia antes de qualquer envio.
 */
export async function linkDevice(vault: Vault, store: Store, o: LinkOptions): Promise<{ firstDevice: boolean }> {
  const url = normalizeUrl(o.url);
  const client = new SupabaseClient(url, o.anon.trim(), o.fetchFn);
  const email = o.email.trim().toLowerCase();
  let session: Session | undefined;
  if (o.create) {
    session = await client.signUp(email, o.password);
    if (!session) throw new SyncError('Conta criada. Abra o e-mail de confirmação enviado pelo Supabase e depois toque em "Já tenho conta".', 'auth');
  } else session = await client.signIn(email, o.password);
  const space = vault.env;
  const existing = await client.fetchRows(session.accessToken, space, [META_ID]);
  let keyRaw: Uint8Array;
  let firstDevice = false;
  if (existing.length) {
    const meta = JSON.parse(existing[0].data) as SpaceMeta;
    keyRaw = await deriveSyncKeyRaw(o.passphrase, unb64(meta.salt), meta.iterations);
    const ok = await openJSON<string>(await importDataKey(keyRaw), meta.check).then((t) => t === 'ronda').catch(() => false);
    if (!ok) throw new SyncError('Senha de criptografia diferente da usada no outro aparelho.', 'key');
  } else {
    const err = validateSyncPassphrase(o.passphrase);
    if (err) throw new SyncError(err, 'key');
    const salt = randomBytes(16);
    const iterations = o.iterations ?? SYNC_ITERATIONS;
    keyRaw = await deriveSyncKeyRaw(o.passphrase, salt, iterations);
    const meta: SpaceMeta = { v: 1, salt: b64(salt), iterations, check: await sealJSON(await importDataKey(keyRaw), 'ronda') };
    await client.upsert(session.accessToken, session.userId, space, [{ id: META_ID, data: JSON.stringify(meta) }]);
    firstDevice = true;
  }
  await client.upsert(session.accessToken, session.userId, space, [{ id: acctKeyId(session.userId), data: JSON.stringify(await wrapKeyWithPassword(keyRaw, o.password, url, email, space as Env, o.iterations)) }]).catch(() => undefined);
  await vault.setSync(
    { url, anon: o.anon.trim(), email, userId: session.userId, space, deviceId: uid('dev_') },
    { refreshToken: session.refreshToken, accessToken: session.accessToken, expiresAt: session.expiresAt, key: b64(keyRaw) },
  );
  keyRaw.fill(0);
  // Tudo o que já existe neste aparelho entra na fila de envio (e é mesclado com o que estiver na nuvem).
  const pending: Record<string, string> = {};
  for (const r of store.allRecordIds()) pending[r.id] = r.at;
  await vault.saveSyncState({ lastSeq: 0, seen: {}, pending });
  return { firstDevice };
}

export class SyncEngine {
  private client: SupabaseClient;
  private key?: CryptoKey;
  private secret?: SyncSecret;
  private state?: SyncState;
  private running?: Promise<void>;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private cleanup: (() => void)[] = [];

  constructor(private vault: Vault, private store: Store, fetchFn?: typeof fetch, private pollMs = 20_000) {
    const m = vault.meta.sync!;
    this.client = new SupabaseClient(m.url, m.anon, fetchFn);
  }

  get meta() { return this.vault.meta.sync!; }
  /** Dono dos dados (o próprio usuário, ou o dono da equipe). */
  get owner() { return this.meta.owner ?? this.meta.userId; }

  async start(): Promise<void> {
    this.secret = await this.vault.syncSecret();
    if (!this.secret) return;
    this.key = await importDataKey(unb64(this.secret.key));
    this.state = await this.vault.syncState();
    await this.loadSpaceMeta();
    await this.measureClock();
    if (!this.state.aadPushed) {
      // uma vez: reenvia tudo cifrado com o id como dado associado (as datas originais são mantidas)
      // (fila à parte: não conta como alteração local na hora de mesclar com a versão de outro aparelho)
      const resend: Record<string, string> = {};
      for (const r of this.store.allRecordIds()) resend[r.id] = r.at;
      this.state.resend = resend;
      await this.persist();
    }
    this.store.onLocalChange = (id) => {
      if (!this.state) return;
      this.state.pending[id] = this.now();
      this.persistSoon();
      this.schedule(1500);
    };
    this.setStatus('syncing');
    if (typeof window !== 'undefined') {
      const vis = () => { if (document.visibilityState === 'visible') this.schedule(0); };
      const online = () => this.schedule(0);
      document.addEventListener('visibilitychange', vis);
      window.addEventListener('online', online);
      this.cleanup.push(() => document.removeEventListener('visibilitychange', vis), () => window.removeEventListener('online', online));
    }
    if (this.pollMs > 0) this.poll = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') this.schedule(0); }, this.pollMs);
    await this.syncNow();
    await this.refreshPerms();
  }

  private permsAt = 0;
  /** Membro da equipe: relê as restrições definidas pelo dono (no início e a cada 2 min de sincronização). */
  async refreshPerms(force = false): Promise<void> {
    const m = this.meta;
    if (!m.owner || m.owner === m.userId) return;
    if (!force && Date.now() - this.permsAt < 120_000) return;
    this.permsAt = Date.now();
    const ms = await this.withToken((t) => this.client.membership(t, m.userId)).catch(() => undefined);
    if (!ms) return;
    await this.vault.setSyncPerms(Object.keys(ms.perms ?? {}).length ? ms.perms : undefined);
    this.store.notify();
  }

  /** Para a sincronização (ao bloquear o app). Tenta enviar o que faltar antes. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    await this.syncNow().catch(() => undefined);
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.poll) clearInterval(this.poll);
    for (const c of this.cleanup) c();
    this.store.onLocalChange = undefined;
    await this.persist();
  }

  pendingCount() { return this.state ? Object.keys(this.state.pending).length : 0; }
  /** Registros da nuvem que não puderam ser lidos. */
  badCount() { return this.state ? Object.keys(this.state.bad ?? {}).length : 0; }

  /** Hora corrigida pela diferença em relação ao servidor (decide qual versão é a mais recente). */
  now(): string { return new Date(Date.now() + (this.state?.skewMs ?? 0)).toISOString(); }

  private strict = false;
  private clockNote?: string;
  private async loadSpaceMeta() {
    const rows = await this.withToken((t) => this.client.fetchRows(t, this.meta.space, [META_ID], this.owner)).catch(() => []);
    if (rows[0]) this.strict = (JSON.parse(rows[0].data) as SpaceMeta).aad === 1;
  }
  /** Mede a diferença entre o relógio deste aparelho e o do servidor (linha de controle própria). */
  async measureClock(): Promise<number | undefined> {
    const st = this.state!;
    try {
      const t0 = Date.now();
      const res = await this.withToken((t) => this.client.upsert(t, this.owner, this.meta.space, [{ id: `__clock:${this.meta.deviceId}`, data: '{}' }]));
      const t1 = Date.now();
      const server = Date.parse(res[0]?.updated_at ?? '');
      if (!Number.isFinite(server)) return undefined;
      const skew = Math.round(server - (t0 + t1) / 2);
      // abaixo de 1 s é ruído da latência da rede: não compensa
      st.skewMs = Math.abs(skew) < 1000 ? 0 : skew;
      const min = Math.round(Math.abs(st.skewMs) / 60_000);
      this.clockNote = Math.abs(st.skewMs) >= SKEW_WARN_MS ? `O relógio deste aparelho está ${min} min ${st.skewMs > 0 ? 'atrasado' : 'adiantado'} em relação ao servidor; o app compensa, mas vale acertar a hora.` : undefined;
      return st.skewMs;
    } catch { return undefined; }
  }

  /** Chamada autenticada (equipe, troca de senha), com renovação da sessão. */
  async authed<T>(fn: (c: SupabaseClient, token: string, keyRaw: Uint8Array) => Promise<T>): Promise<T> {
    if (!this.secret) this.secret = await this.vault.syncSecret();
    if (!this.secret) throw new SyncError('Este aparelho não está conectado.', 'setup');
    const raw = unb64(this.secret.key);
    try { return await this.withToken((t) => fn(this.client, t, raw)); } finally { raw.fill(0); }
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), ms);
  }
  private persistSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = undefined; void this.persist(); }, 30);
  }
  private async persist() {
    if (this.state) await this.vault.saveSyncState(this.state).catch(() => undefined);
  }
  private setStatus(status: NonNullable<Store['sync']>['status'], message?: string) {
    const prev = this.store.sync;
    this.store.sync = { status, message, lastAt: status === 'ok' ? new Date().toISOString() : prev?.lastAt, pending: this.pendingCount(), email: this.meta.email };
    this.store.notify();
  }

  /** Executa um ciclo completo (receber e enviar). Chamadas simultâneas são agrupadas. */
  syncNow(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.setStatus('offline', 'Sem internet: as alterações ficam guardadas e serão enviadas depois.'); break; }
          this.setStatus('syncing');
          await this.cycle();
          const bad = this.badCount();
          if (bad) {
            const legacy = Object.values(this.state?.bad ?? {}).filter((b) => b.legacy).length;
            const msg = [
              bad - legacy ? `${bad - legacy} registro(s) da nuvem não abriram com a senha de criptografia deste aparelho: confira se ela foi trocada em outro aparelho (Ajustes → Sincronização → Entrar de novo).` : '',
              legacy ? `${legacy} registro(s) no formato antigo não conferem com o próprio identificador e foram recusados por segurança; atualize o app em todos os aparelhos.` : '',
            ].filter(Boolean).join(' ');
            this.setStatus('error', msg);
          } else this.setStatus('ok', this.clockNote);
          void this.refreshPerms();
        } catch (e) {
          const err = e instanceof SyncError ? e : new SyncError(String((e as Error)?.message ?? e));
          this.setStatus(err.kind === 'network' ? 'offline' : 'error', err.kind === 'network' ? 'Sem conexão: as alterações ficam guardadas e serão enviadas depois.' : err.message);
          break;
        }
      } while (this.again && !this.stopped);
    })().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async token(force = false): Promise<string> {
    const s = this.secret!;
    if (!force && s.accessToken && s.expiresAt && s.expiresAt - Date.now() > 60_000) return s.accessToken;
    let ses: Session;
    try { ses = await this.client.refresh(s.refreshToken); } catch (e) {
      if (e instanceof SyncError && e.kind === 'auth') throw new SyncError('A sessão da conta de sincronização expirou. Em Ajustes → Sincronização, toque em "Entrar de novo".', 'auth');
      throw e;
    }
    this.secret = { ...s, refreshToken: ses.refreshToken, accessToken: ses.accessToken, expiresAt: ses.expiresAt };
    await this.vault.saveSyncSecret(this.secret);
    return ses.accessToken;
  }

  /** Repete uma vez com token novo se a sessão tiver expirado no servidor. */
  private async withToken<T>(fn: (t: string) => Promise<T>): Promise<T> {
    try { return await fn(await this.token()); } catch (e) {
      if (e instanceof SyncError && e.kind === 'auth' && /expirada/.test(e.message)) return fn(await this.token(true));
      throw e;
    }
  }

  private async seal(id: string, env: Envelope): Promise<string> { return JSON.stringify(await sealJSON(this.key!, env, cloudAad(this.meta.space, id))); }
  /**
   * Abre um registro da nuvem. Formato antigo (sem dados associados): só é aceito se o conteúdo
   * pertence ao próprio id (registro com o mesmo id, ou exclusão) e é reenviado no formato novo.
   * 'legacy' = formato antigo que não passou nessa conferência (recusado depois da migração).
   */
  private async unseal(id: string, data: string): Promise<{ env: Envelope; old: boolean } | 'legacy'> {
    const s = JSON.parse(data) as Sealed;
    const env = await openJSON<Envelope>(this.key!, s, cloudAad(this.meta.space, id));
    if (s.a) return { env, old: false };
    if (this.strict && !legacyBelongs(id, env)) return 'legacy';
    return { env, old: true };
  }

  /** Registro no formato antigo: reenviado (cifrado com o id) com a data original. */
  private upgrade(id: string, env: Envelope) {
    const st = this.state!;
    if (st.pending[id]) return; // já será enviado no formato novo
    this.legacyEnv.set(id, env);
    (st.resend ??= {})[id] = env.at;
  }
  /** Conteúdo original dos registros antigos a reenviar (reenviado igual, só que cifrado com o id). */
  private legacyEnv = new Map<string, Envelope>();

  /**
   * Uma vez por aparelho: percorre a nuvem inteira e reenvia no formato novo os registros antigos
   * que este aparelho consegue ler, inclusive exclusões e registros que não estão neste aparelho
   * (a migração só reenviava o que estava no aparelho naquele momento).
   */
  private async aadScan() {
    const st = this.state!;
    const space = this.meta.space;
    let after = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const list = await this.withToken((t) => this.client.listSince(t, space, after, 1000, this.owner));
      const ids = list.filter((r) => !isSystemRow(r.id)).map((r) => r.id);
      for (let i = 0; i < ids.length; i += 40) {
        const rows = await this.withToken((t) => this.client.fetchRows(t, space, ids.slice(i, i + 40), this.owner));
        const fresh: RemoteRow[] = [];
        for (const row of rows) {
          if (isSystemRow(row.id)) continue;
          if ((JSON.parse(row.data) as Sealed).a) continue;
          if (st.seen[row.id] !== row.seq) { fresh.push(row); continue; } // ainda não aplicado: segue o caminho normal
          const r = await this.unseal(row.id, row.data).catch(() => undefined);
          if (r && r !== 'legacy') this.upgrade(row.id, r.env);
        }
        await this.applyRows(fresh);
      }
      if (list.length < 1000) break;
      after = list[list.length - 1].seq;
    }
    st.aadScan = true;
    await this.persist();
  }

  private async cycle() {
    await this.retryBad();
    await this.pull();
    if (!this.state!.aadScan) await this.aadScan();
    if (!this.state!.reconciledAt || Date.now() - Date.parse(this.state!.reconciledAt) > RECONCILE_MS) await this.reconcile();
    await this.push();
    await this.finishAadMigration();
    await this.persist();
  }

  /** Tenta de novo os registros que não abriram (ex.: a senha de criptografia foi corrigida). */
  private async retryBad() {
    const ids = Object.keys(this.state!.bad ?? {});
    for (let i = 0; i < ids.length; i += 40) {
      const chunk = ids.slice(i, i + 40);
      const rows = await this.withToken((t) => this.client.fetchRows(t, this.meta.space, chunk, this.owner));
      const found = new Set(rows.map((r) => r.id));
      for (const id of chunk) if (!found.has(id)) delete this.state!.bad![id]; // apagado na nuvem
      await this.applyRows(rows);
    }
  }

  /**
   * Conferência completa: compara a lista inteira (id e seq) com o que este aparelho já viu e baixa
   * o que faltar. Cobre gravações demoradas que terminaram atrás da margem do pull.
   */
  async reconcile(): Promise<number> {
    const st = this.state!;
    const space = this.meta.space;
    let after = 0;
    let fetched = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const list = await this.withToken((t) => this.client.listSince(t, space, after, 1000, this.owner));
      const todo = list.filter((r) => !isSystemRow(r.id) && st.seen[r.id] !== r.seq && st.bad?.[r.id]?.seq !== r.seq);
      for (let i = 0; i < todo.length; i += 40) {
        const chunk = todo.slice(i, i + 40);
        const rows = await this.withToken((t) => this.client.fetchRows(t, space, chunk.map((r) => r.id), this.owner));
        await this.applyRows(rows);
        fetched += rows.length;
      }
      if (list.length < 1000) break;
      after = list[list.length - 1].seq;
    }
    st.reconciledAt = new Date().toISOString();
    return fetched;
  }

  /** Depois de reenviar tudo no formato novo, marca o espaço para recusar o formato antigo. */
  private async finishAadMigration() {
    const st = this.state!;
    if (st.aadPushed || !st.aadScan || Object.keys(st.pending).length || Object.keys(st.resend ?? {}).length) return;
    st.aadPushed = true;
    if (this.strict) return;
    const rows = await this.withToken((t) => this.client.fetchRows(t, this.meta.space, [META_ID], this.owner)).catch(() => []);
    if (!rows[0]) return;
    const meta = JSON.parse(rows[0].data) as SpaceMeta;
    if (meta.aad === 1) { this.strict = true; return; }
    await this.withToken((t) => this.client.upsert(t, this.owner, this.meta.space, [{ id: META_ID, data: JSON.stringify({ ...meta, aad: 1 }) }])).then(() => { this.strict = true; }, () => { st.aadPushed = false; });
  }

  private async pull() {
    const st = this.state!;
    const space = this.meta.space;
    for (let guard = 0; guard < 100; guard++) {
      // pequena sobreposição: protege contra gravações simultâneas que terminam fora de ordem
      const from = Math.max(0, st.lastSeq - 50);
      const list = await this.withToken((t) => this.client.listSince(t, space, from, 1000, this.owner));
      const todo = list.filter((r) => !isSystemRow(r.id) && st.seen[r.id] !== r.seq && st.bad?.[r.id]?.seq !== r.seq);
      for (let i = 0; i < todo.length; i += 40) {
        const chunk = todo.slice(i, i + 40);
        const rows = await this.withToken((t) => this.client.fetchRows(t, space, chunk.map((r) => r.id), this.owner));
        await this.applyRows(rows);
      }
      const max = list.reduce((m, r) => Math.max(m, r.seq), st.lastSeq);
      const advanced = max > st.lastSeq;
      st.lastSeq = max;
      if (list.length < 1000 || !advanced) break;
    }
  }

  private async applyRows(rows: RemoteRow[]) {
    const st = this.state!;
    const changes: { id: string; kind: Kind; value: unknown | null }[] = [];
    for (const row of rows) {
      if (isSystemRow(row.id)) continue;
      let r: { env: Envelope; old: boolean } | 'legacy';
      // ilegível (senha de criptografia trocada, conteúdo alterado): NÃO marca como visto; fica para nova tentativa e a tela avisa
      try { r = await this.unseal(row.id, row.data); } catch { (st.bad ??= {})[row.id] = { seq: row.seq }; continue; }
      if (r === 'legacy') { (st.bad ??= {})[row.id] = { seq: row.seq, legacy: true }; continue; }
      const env = r.env;
      if (st.bad) delete st.bad[row.id];
      if (r.old) {
        // exclusão antiga de um registro que existe aqui: não apaga (não dá para confirmar a origem); reenvia o daqui
        if (env.v === null && this.strict && this.store.recordOf(row.id)) { st.seen[row.id] = row.seq; (st.resend ??= {})[row.id] = this.now(); continue; }
        this.upgrade(row.id, env);
      }
      st.seen[row.id] = row.seq;
      if (env.dev === this.meta.deviceId && !st.pending[row.id]) continue; // é o nosso próprio envio
      const localAt = st.pending[row.id];
      if (!localAt) { changes.push({ id: row.id, kind: env.k, value: env.v }); continue; }
      // conflito: este aparelho também alterou o registro e ainda não enviou
      const local = this.store.recordOf(row.id);
      if (env.v === null) continue; // excluído no outro aparelho, alterado aqui: mantém a versão daqui
      if (!local) { delete st.pending[row.id]; changes.push({ id: row.id, kind: env.k, value: env.v }); continue; } // excluído aqui, alterado lá: mantém a de lá
      const merged = mergeValues(local.value, env.v, localAt >= env.at);
      changes.push({ id: row.id, kind: env.k, value: merged }); // continua pendente: a versão mesclada será enviada
    }
    await this.store.applyRemote(changes);
  }

  private async push() {
    const st = this.state!;
    const ids = [...new Set([...Object.keys(st.pending), ...Object.keys(st.resend ?? {})])];
    if (!ids.length) return;
    const dev = this.meta.deviceId;
    let batch: { id: string; data: string; at: string }[] = [];
    let size = 0;
    const flush = async () => {
      if (!batch.length) return;
      const sent = batch;
      batch = []; size = 0;
      const res = await this.withToken((t) => this.client.upsert(t, this.owner, this.meta.space, sent.map(({ id, data }) => ({ id, data }))));
      for (const r of res) st.seen[r.id] = r.seq;
      for (const s of sent) {
        if (st.pending[s.id] === s.at) delete st.pending[s.id];
        if (st.resend) delete st.resend[s.id];
        this.legacyEnv.delete(s.id);
      }
      await this.persist();
    };
    for (const id of ids) {
      const at = st.pending[id] ?? st.resend?.[id] ?? this.now();
      const rec = this.store.recordOf(id);
      const orig = !st.pending[id] ? this.legacyEnv.get(id) : undefined;
      if (!rec && !st.pending[id] && !orig) { if (st.resend) delete st.resend[id]; continue; } // reenvio sem conteúdo: nunca vira exclusão
      const env: Envelope = orig && (orig.v === null || !rec) ? orig : rec ? { k: rec.kind, v: rec.value, at, dev } : { k: 'patient', v: null, at, dev };
      const data = await this.seal(id, env);
      batch.push({ id, data, at });
      size += data.length;
      if (batch.length >= 50 || size > 1_500_000) await flush();
    }
    await flush();
  }
}

/** Liga a sincronização após o desbloqueio, se este aparelho estiver conectado. */
export function startSync(vault: Vault, store: Store): SyncEngine | undefined {
  if (!vault.meta.sync) return undefined;
  const e = new SyncEngine(vault, store);
  store.syncEngine = e;
  void e.start().catch((err) => { store.sync = { status: 'error', message: String((err as Error)?.message ?? err), pending: 0, email: vault.meta.sync?.email ?? '' }; store.notify(); });
  return e;
}

/** Entra de novo na conta (ex.: sessão expirada ou senha da conta trocada); a chave de criptografia é mantida. */
export async function relogin(vault: Vault, password: string, fetchFn?: typeof fetch): Promise<void> {
  const m = vault.meta.sync;
  const secret = await vault.syncSecret();
  if (!m || !secret) throw new SyncError('Este aparelho não está conectado.', 'setup');
  const ses = await new SupabaseClient(m.url, m.anon, fetchFn).signIn(m.email, password);
  if (ses.userId !== m.userId) throw new SyncError('Esta conta é diferente da conectada neste aparelho.', 'auth');
  await vault.saveSyncSecret({ ...secret, refreshToken: ses.refreshToken, accessToken: ses.accessToken, expiresAt: ses.expiresAt });
}

export interface CloudLoginOptions {
  url: string; anon: string; email: string; password: string; env: Env; fetchFn?: typeof fetch;
  /** Senha de criptografia digitada (ou, no lugar dela, a chave salva neste computador). */
  passphrase?: string;
  savedKey?: SavedKey;
  /** Recebe a chave cifrada pela senha da conta, para guardar neste computador. */
  onSavedKey?: (k: SavedKey) => void;
  iterations?: number;
}

/**
 * Chave de criptografia guardada no computador, cifrada (AES-GCM) com uma chave derivada da SENHA DA CONTA
 * (PBKDF2). Nada em texto simples: sem a senha da conta ela não abre. Atrelada a projeto, e-mail e ambiente.
 */
export interface SavedKey { v: 1; url: string; email: string; env: Env; salt: string; iv: string; ct: string; it: number }

const SAVED_KEY_ITERATIONS = 600_000;
const savedAad = (url: string, email: string, env: Env) => new TextEncoder().encode(`ronda-saved|${url}|${email}|${env}`);

async function passwordKek(password: string, salt: Uint8Array, it: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: it }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function wrapKeyWithPassword(keyRaw: Uint8Array, password: string, url: string, email: string, env: Env, it = SAVED_KEY_ITERATIONS): Promise<SavedKey> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const kek = await passwordKek(password, salt, it);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: savedAad(url, email, env) as BufferSource }, kek, keyRaw as BufferSource));
  return { v: 1, url, email, env, salt: b64(salt), iv: b64(iv), ct: b64(ct), it };
}

export async function unwrapKeyWithPassword(k: SavedKey, password: string): Promise<Uint8Array> {
  const kek = await passwordKek(password, unb64(k.salt), k.it);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(k.iv) as BufferSource, additionalData: savedAad(k.url, k.email, k.env) as BufferSource }, kek, unb64(k.ct) as BufferSource));
}

/**
 * Computador compartilhado: entra pela nuvem, sem PIN. Cria um cofre temporário (ou reabre o que ficou
 * com alterações não enviadas) protegido pela senha de criptografia; os dados vêm da nuvem.
 */
export async function cloudLogin(o: CloudLoginOptions): Promise<Vault> {
  const url = normalizeUrl(o.url);
  const anon = o.anon.trim();
  const client = new SupabaseClient(url, anon, o.fetchFn);
  const email = o.email.trim().toLowerCase();
  const session = await client.signIn(email, o.password);
  // membro de equipe: usa os dados do dono
  const ms = await client.membership(session.accessToken, session.userId).catch(() => undefined);
  const owner = ms?.owner ?? session.userId;
  const member = owner !== session.userId;
  const rows = await client.fetchRows(session.accessToken, o.env, [META_ID, ACCT_KEY_ID, acctKeyId(session.userId)], owner);
  const metaRow = rows.find((r) => r.id === META_ID);
  const acctRow = rows.find((r) => r.id === acctKeyId(session.userId)) ?? (member ? undefined : rows.find((r) => r.id === ACCT_KEY_ID));
  if (!metaRow) throw new SyncError(`Não há dados deste ambiente (${o.env === 'demo' ? 'demonstração' : 'produção'}) na nuvem. Conecte primeiro o celular em Ajustes → Sincronização.`, 'setup');
  const meta = JSON.parse(metaRow.data) as SpaceMeta;
  const fits = (k?: SavedKey) => (k && k.url === url && k.email === email && k.env === o.env ? k : undefined);
  const cloudKey = fits(acctRow ? (JSON.parse(acctRow.data) as SavedKey) : undefined);
  const checkKey = async (k: Uint8Array) => openJSON<string>(await importDataKey(k), meta.check).then((t) => t === 'ronda').catch(() => false);
  // 1) senha de criptografia digitada; 2) chave salva neste computador; 3) chave guardada na nuvem — as duas últimas abrem só com a senha da conta
  let keyRaw: Uint8Array | undefined;
  let fromSaved = false;
  if (o.passphrase) {
    keyRaw = await deriveSyncKeyRaw(o.passphrase, unb64(meta.salt), meta.iterations);
    if (!(await checkKey(keyRaw))) throw new SyncError('Senha de criptografia incorreta.', 'key');
  } else {
    for (const k of [fits(o.savedKey), cloudKey]) {
      if (!k) continue;
      const raw = await unwrapKeyWithPassword(k, o.password).catch(() => undefined);
      if (raw && (await checkKey(raw))) { keyRaw = raw; fromSaved = k === o.savedKey; break; }
    }
    if (!keyRaw) {
      throw new SyncError(o.savedKey || cloudKey
        ? 'A senha de criptografia guardada não abriu (a senha da conta ou a de criptografia mudou?). Digite a senha de criptografia uma vez.'
        : member ? 'Seu acesso à equipe ainda não tem a chave de criptografia. Peça a quem criou seu usuário para removê-lo e criá-lo de novo, ou digite a senha de criptografia.'
          : 'Digite a senha de criptografia (só desta vez: depois ela fica guardada, cifrada pela senha da conta).', o.savedKey || cloudKey ? 'saved' : 'key');
    }
  }
  const wrapped = fromSaved ? o.savedKey! : await wrapKeyWithPassword(keyRaw, o.password, url, email, o.env, o.iterations);
  if (o.onSavedKey && !fromSaved) o.onSavedKey(wrapped);
  // guarda (ou atualiza) na nuvem a chave cifrada pela senha da conta, para entrar em qualquer computador só com e-mail e senha
  const cloudOk = cloudKey && (await unwrapKeyWithPassword(cloudKey, o.password).then(() => true).catch(() => false));
  if (!cloudOk) await client.upsert(session.accessToken, owner, o.env, [{ id: acctKeyId(session.userId), data: JSON.stringify(fromSaved ? await wrapKeyWithPassword(keyRaw, o.password, url, email, o.env, o.iterations) : wrapped) }]).catch(() => undefined);
  const existing = await Vault.readMeta(o.env);
  let v: Vault;
  try {
    if (existing && !existing.shared) throw new SyncError('Este computador já tem um cofre normal do Ronda neste ambiente. Entre com o PIN.', 'setup');
    if (existing) {
      v = await Vault.unlockShared(o.env, keyRaw).catch((e) => {
        if (e instanceof WrongPinError) throw new SyncError('Ficaram neste computador alterações de outra conta ou senha de criptografia. Entre com a conta e a senha usadas antes para enviá-las.', 'key');
        throw e;
      });
      if (v.meta.sync && v.meta.sync.userId !== session.userId) { v.close(); throw new SyncError('Ficaram neste computador alterações de outra conta. Entre com a conta usada antes para enviá-las.', 'auth'); }
    } else {
      v = await Vault.createShared(o.env, keyRaw);
    }
    const deviceId = v.meta.sync?.deviceId ?? uid('dev_');
    await v.setSync({ url, anon, email, userId: session.userId, owner: member ? owner : undefined, perms: member ? ms?.perms : undefined, space: o.env, deviceId },
      { refreshToken: session.refreshToken, accessToken: session.accessToken, expiresAt: session.expiresAt, key: b64(keyRaw) });
    if (!existing) await v.saveSyncState({ lastSeq: 0, seen: {}, pending: {} });
    return v;
  } finally { keyRaw.fill(0); }
}

/**
 * Ao sair do computador compartilhado: envia o que faltar e só apaga se a nuvem confirmou tudo.
 * Devolve o número de alterações que ficaram guardadas (cifradas) por falta de envio.
 */
export async function endSharedSession(vault: Vault, store: Store): Promise<number> {
  await store.flush();
  const e = store.syncEngine as SyncEngine | undefined;
  if (e) await Promise.race([e.stop(), new Promise((r) => setTimeout(r, 8000))]);
  const left = e ? e.pendingCount() : Object.keys((await vault.syncState()).pending).length;
  const env = vault.env;
  vault.close();
  if (left === 0 && !store.saveError) { await Vault.wipe(env); return 0; }
  return left;
}

/** Na abertura: cofre compartilhado sem pendências é apagado (tudo já está na nuvem). */
export async function cleanupShared(env: Env): Promise<{ shared: boolean; pending: number }> {
  const meta = await Vault.readMeta(env);
  if (!meta?.shared) return { shared: false, pending: 0 };
  const st = await Vault.readSyncState(env);
  const pending = st ? Object.keys(st.pending).length : 0;
  if (!pending) { await Vault.wipe(env); return { shared: true, pending: 0 }; }
  return { shared: true, pending };
}

// ---------- equipe: usuários criados dentro do app ----------
/** Usuários (contas) com acesso aos mesmos pacientes. Só o dono dos dados administra. */
export async function listTeam(engine: SyncEngine): Promise<TeamMember[]> {
  return engine.authed((c, t) => c.listMembers(t, engine.owner));
}

/**
 * Cria a conta da pessoa no Supabase, dá acesso aos dados e guarda para ela a chave de criptografia
 * cifrada pela senha dela — assim ela entra em qualquer computador só com e-mail e senha.
 */
export async function addTeamMember(engine: SyncEngine, o: { email: string; password: string; name?: string; iterations?: number }): Promise<{ confirmed: boolean }> {
  const m = engine.meta;
  if (m.owner && m.owner !== m.userId) throw new SyncError('Só quem criou a equipe pode adicionar usuários.', 'auth');
  const email = o.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new SyncError('E-mail inválido.', 'auth');
  if (o.password.length < 8) throw new SyncError('A senha precisa ter ao menos 8 caracteres.', 'auth');
  if (email === m.email.toLowerCase()) throw new SyncError('Este é o seu próprio e-mail.', 'auth');
  return engine.authed(async (c, t, keyRaw) => {
    await c.listMembers(t, engine.owner); // confere se a equipe foi ativada antes de criar a conta
    const acc = await c.createAccount(email, o.password);
    await c.addMember(t, engine.owner, { member: acc.userId, email, name: o.name?.trim() || undefined });
    const wrapped = await wrapKeyWithPassword(keyRaw, o.password, m.url, email, m.space as Env, o.iterations);
    await c.upsert(t, engine.owner, m.space, [{ id: acctKeyId(acc.userId), data: JSON.stringify(wrapped) }]);
    // confirma o e-mail pelo próprio app (SQL de equipe atual); com SQL antigo, segue dependendo do link
    const confirmed = acc.confirmed || (await c.rpc(t, 'ronda_team_confirm').then(() => true, () => false));
    return { confirmed };
  });
}

/** Libera para entrar já (sem esperar o link de confirmação) as contas da equipe criadas antes. */
export async function confirmTeam(engine: SyncEngine): Promise<number> {
  return engine.authed(async (c, t) => Number(await c.rpc<number>(t, 'ronda_team_confirm')) || 0);
}

export async function teamVersion(engine: SyncEngine): Promise<number> {
  return engine.authed((c, t) => c.teamVersion(t, engine.owner));
}

/** O dono define o que cada membro pode fazer no app. */
export async function setTeamMemberPerms(engine: SyncEngine, member: string, perms: Perms): Promise<void> {
  const m = engine.meta;
  if (m.owner && m.owner !== m.userId) throw new SyncError('Só quem criou a equipe pode alterar permissões.', 'auth');
  await engine.authed(async (c, t) => {
    if ((await c.teamVersion(t, engine.owner)) < 3) throw new SyncError('Atualize a equipe (botão "Copiar e abrir o Supabase") para guardar permissões.', 'setup');
    await c.setMemberPerms(t, engine.owner, member, perms);
  });
}

/** O dono define uma nova senha para alguém da equipe (esqueceu a senha) e regrava a chave dela. */
export async function resetMemberPassword(engine: SyncEngine, x: TeamMember, password: string, iterations?: number): Promise<void> {
  const m = engine.meta;
  if (m.owner && m.owner !== m.userId) throw new SyncError('Só quem criou a equipe pode redefinir senhas.', 'auth');
  if (password.length < 8) throw new SyncError('A senha precisa ter ao menos 8 caracteres.', 'auth');
  await engine.authed(async (c, t, keyRaw) => {
    await c.rpc(t, 'ronda_team_set_password', { p_member: x.member, p_password: password });
    const wrapped = await wrapKeyWithPassword(keyRaw, password, m.url, x.email.toLowerCase(), m.space as Env, iterations);
    await c.upsert(t, engine.owner, m.space, [{ id: acctKeyId(x.member), data: JSON.stringify(wrapped) }]);
  });
}

/**
 * Tira o acesso e apaga a conta (SQL atual: o e-mail fica livre para ser criado de novo).
 * Com o SQL antigo só tira o acesso; devolve se a conta foi apagada.
 */
export async function removeTeamMember(engine: SyncEngine, member: string): Promise<{ deleted: boolean }> {
  return engine.authed(async (c, t) => {
    await c.deleteRows(t, engine.owner, engine.meta.space, [acctKeyId(member)]);
    const deleted = await c.rpc(t, 'ronda_team_delete', { p_member: member }).then(() => true, (e) => { if (e instanceof SyncError && e.kind === 'setup') return false; throw e; });
    if (!deleted) await c.removeMember(t, engine.owner, member);
    return { deleted };
  });
}

/** Troca a senha da própria conta e regrava a chave guardada na nuvem com a senha nova. */
export async function changeAccountPassword(engine: SyncEngine, current: string, next: string, iterations?: number): Promise<void> {
  const m = engine.meta;
  if (next.length < 8) throw new SyncError('A nova senha precisa ter ao menos 8 caracteres.', 'auth');
  await engine.authed(async (c, t, keyRaw) => {
    await c.signIn(m.email, current).catch(() => { throw new SyncError('Senha atual incorreta.', 'auth'); });
    await c.updatePassword(t, next);
    const wrapped = await wrapKeyWithPassword(keyRaw, next, m.url, m.email.toLowerCase(), m.space as Env, iterations);
    await c.upsert(t, engine.owner, m.space, [{ id: acctKeyId(m.userId), data: JSON.stringify(wrapped) }]);
  });
}
