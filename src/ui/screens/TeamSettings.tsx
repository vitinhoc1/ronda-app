import { useEffect, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { CopyBtn, Field, Sheet, copyText } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmtDateTime } from '../../core/util';
import { SyncError, TEAM_SQL, TEAM_SQL_VERSION, addTeamMember, changeAccountPassword, confirmTeam, listTeam, removeTeamMember, resetMemberPassword, setTeamMemberPerms, teamVersion, type SyncEngine, type TeamMember } from '../../data/sync';
import { PermsEditor, permsSummary } from '../components/PermsEditor';
import { PERM_LIST, can, type Perms } from '../../core/perms';

/** Endereço do SQL Editor do projeto (só para projetos *.supabase.co). */
function sqlEditorUrl(url: string): string {
  const ref = url.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/i)?.[1];
  return ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard/projects';
}

/**
 * Usuários da equipe (contas na nuvem): cada pessoa entra em qualquer computador com o próprio e-mail e
 * senha e vê os mesmos pacientes. Só o dono dos dados (quem conectou o celular) cria e remove usuários.
 */
export function TeamSettings({ engine }: { engine?: SyncEngine }) {
  const store = useStore();
  const { toast, ask } = useApp();
  const m = store.vault!.meta.sync!;
  const isOwner = !m.owner || m.owner === m.userId;
  const [list, setList] = useState<TeamMember[] | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [needUpdate, setNeedUpdate] = useState<string | null>(null);
  const [target, setTarget] = useState<TeamMember | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [form, setForm] = useState<null | 'add' | 'pw' | 'reset'>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const [permOf, setPermOf] = useState<TeamMember | null>(null);
  const [permDraft, setPermDraft] = useState<Perms>({});

  const load = async () => {
    if (!engine || !isOwner) return;
    try {
      const v = await teamVersion(engine);
      setVersion(v); setLoadErr('');
      if (v >= TEAM_SQL_VERSION) setNeedUpdate(null);
      if (v === 0) return;
      if (v >= 2) await confirmTeam(engine).catch(() => 0); // libera quem ainda esperava o link do e-mail
      setList(await listTeam(engine));
    } catch (e) {
      setLoadErr(e instanceof SyncError ? e.message : String(e));
    }
  };
  useEffect(() => { void load(); }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setName(''); setEmail(''); setPw(''); setPw2(''); setCur(''); };

  const submit = async () => {
    if (!engine) return;
    if (pw !== pw2) { toast('As senhas não conferem.'); return; }
    setBusy(true);
    try {
      if (form === 'reset' && target) {
        await resetMemberPassword(engine, target, pw);
        store.log('Senha de usuário da equipe redefinida', target.email);
        toast(`Nova senha definida para ${target.name || target.email}. Passe a senha pessoalmente.`);
      } else if (form === 'add') {
        const r = await addTeamMember(engine, { email, password: pw, name });
        store.log('Usuário da equipe criado', email.trim().toLowerCase());
        toast(r.confirmed ? 'Usuário criado: já pode entrar com e-mail e senha.' : 'Usuário criado, mas o Supabase pede confirmação por e-mail. Atualize a equipe (botão acima) para o app confirmar sozinho.');
        await load();
      } else {
        await changeAccountPassword(engine, cur, pw);
        store.log('Senha da conta trocada');
        toast('Senha trocada. Use a nova senha para entrar.');
      }
      setForm(null); reset();
    } catch (e) {
      toast(e instanceof SyncError ? e.message : String((e as Error)?.message ?? e));
    } finally { setBusy(false); }
  };

  const remove = async (x: TeamMember) => {
    if (!engine) return;
    const full = (version ?? 0) >= 2;
    const ok = await ask(`Remover ${x.name || x.email}?`, [{ label: full ? 'Remover usuário' : 'Remover acesso', value: true, danger: true }], full ? 'A pessoa deixa de ver os pacientes e a conta dela é apagada (o e-mail pode ser cadastrado de novo depois).' : 'A pessoa deixa de ver os pacientes. A conta continua existindo até você atualizar a equipe.');
    if (!ok) return;
    try { const r = await removeTeamMember(engine, x.member); store.log('Usuário da equipe removido', x.email); toast(r.deleted ? 'Usuário removido' : 'Acesso removido'); await load(); } catch (e) {
      toast(e instanceof SyncError ? e.message : String(e));
    }
  };

  const savePerms = async () => {
    if (!engine || !permOf) return;
    setBusy(true);
    try {
      await setTeamMemberPerms(engine, permOf.member, permDraft);
      store.log('Permissões alteradas', `${permOf.email}: ${permsSummary(permDraft)}`);
      toast(`Permissões de ${permOf.name || permOf.email} salvas (${permsSummary(permDraft).toLowerCase()}).`);
      setPermOf(null); await load();
    } catch (e) { toast(e instanceof SyncError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const openSql = async () => {
    const ok = await copyText(TEAM_SQL);
    toast(ok ? 'SQL copiado: cole no editor que abriu e toque em Run.' : 'Copie o SQL abaixo e cole no editor.');
    window.open(sqlEditorUrl(m.url), '_blank', 'noopener');
  };
  const sqlCard = (update: boolean) => (
    <div className="card small" style={{ marginBottom: 8 }}>
      <p style={{ marginTop: 0 }}>
        {update ? <><b>Atualizar a equipe (uma vez só)</b> para fazer tudo pelo app: liberar o acesso sem o link do e-mail, redefinir senha esquecida, apagar contas e definir permissões de cada usuário (ex.: bloquear o acesso às configurações).</>
          : <><b>Ativar usuários (uma vez só).</b> Depois disso, criar, remover, confirmar e trocar senhas é tudo pelo app.</>}
      </p>
      <p>O Ronda usa só a chave pública do projeto e, por segurança, não pode mudar a estrutura do banco sozinho: esse passo precisa da sua conta de administrador do Supabase.</p>
      <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
        <li>Toque em <b>Copiar e abrir o Supabase</b> (entre com a conta do Supabase se pedir).</li>
        <li>No editor que abrir, cole (Ctrl+V / colar) e toque em <b>Run</b>.</li>
        <li>Volte aqui e toque em <b>Já rodei</b>.</li>
      </ol>
      <div className="flex" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button className="btn sm primary" onClick={() => void openSql()}><Icon name="copy" size={16} /> Copiar e abrir o Supabase</button>
        <button className="btn sm" onClick={() => void load()}><Icon name="refresh" size={16} /> Já rodei</button>
      </div>
      <details style={{ marginTop: 6 }}><summary className="tiny muted">Ver o SQL</summary>
        <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 180, overflow: 'auto', background: 'var(--bg-2)', padding: 10, borderRadius: 10 }}>{TEAM_SQL}</pre>
        <CopyBtn text={TEAM_SQL} label="Copiar SQL" />
      </details>
    </div>
  );

  return (
    <>
      <div className="section-title">Usuários (e-mail e senha)</div>
      {!engine ? (
        <div className="card small muted">Aguardando a conexão com a nuvem…</div>
      ) : !isOwner ? (
        <div className="card small">
          Você entra como membro da equipe ({m.email}). Só quem criou a equipe adiciona ou remove usuários e define permissões.
          {PERM_LIST.some((p) => !can(m.perms, p.key)) && (
            <div style={{ marginTop: 6 }}><b>Bloqueado para você:</b> {PERM_LIST.filter((p) => !can(m.perms, p.key)).map((p) => p.label.toLowerCase()).join('; ')}.</div>
          )}
        </div>
      ) : version === 0 ? (
        sqlCard(false)
      ) : (
        <>
        {version !== null && version < TEAM_SQL_VERSION && sqlCard(true)}
        <div className="list">
          {list === null && !loadErr && <div className="row small muted">Carregando…</div>}
          {loadErr && <div className="row small" style={{ color: 'var(--red)' }}>{loadErr}</div>}
          <div className="row"><Icon name="user" /><div className="grow"><b>{m.email}</b><div className="small muted">Você (dono dos dados)</div></div></div>
          {list?.map((x) => (
            <div key={x.member} className="row">
              <Icon name="user" />
              <div className="grow"><b>{x.name || x.email}</b><div className="small muted">{x.name ? `${x.email} · ` : ''}{x.created_at ? `desde ${fmtDateTime(x.created_at)}` : ''}{(version ?? 0) >= 3 ? ` · ${permsSummary(x.perms)}` : ''}</div></div>
              <button className="btn sm" onClick={() => { if ((version ?? 0) >= 3) { setPermDraft(x.perms ?? {}); setPermOf(x); } else setNeedUpdate(x.name || x.email); }}>Permissões</button>
              {(version ?? 0) >= 2 && <button className="btn sm" onClick={() => { reset(); setTarget(x); setForm('reset'); }}>Nova senha</button>}
              <button className="btn sm danger" onClick={() => void remove(x)}>Remover</button>
            </div>
          ))}
          <button className="row" onClick={() => { reset(); setForm('add'); }}><Icon name="plus" /><div className="grow" style={{ color: 'var(--accent)', fontWeight: 600 }}>Criar usuário</div></button>
        </div>
        </>
      )}
      {engine && (
        <div className="list" style={{ marginTop: 8 }}>
          <button className="row" onClick={() => { reset(); setForm('pw'); }}><Icon name="lock" /><div className="grow">Trocar minha senha da conta</div><Icon name="chevR" size={16} className="chev" /></button>
        </div>
      )}
      <p className="tiny faint" style={{ margin: '4px 4px 0' }}>Cada usuário entra no computador compartilhado (ou no celular, pela opção "Computador compartilhado") só com o próprio e-mail e senha e vê os mesmos pacientes. A senha não é guardada pelo Ronda: ela só protege a chave de criptografia da pessoa.</p>

      {needUpdate && (
        <Sheet title={`Permissões: ${needUpdate}`} onClose={() => setNeedUpdate(null)}>
          <p className="small" style={{ marginTop: 0 }}>Aqui você vai poder limitar o que esta pessoa faz no app, por exemplo <b>bloquear o acesso às configurações</b>, editar setores e leitos, dar alta ou excluir registros.</p>
          <p className="small muted">Antes, a equipe precisa da atualização abaixo (uma vez só). Depois de rodar, toque em <b>Já rodei</b> e abra Permissões de novo.</p>
          {sqlCard(true)}
        </Sheet>
      )}
      {permOf && (
        <Sheet title={`Permissões: ${permOf.name || permOf.email}`} onClose={() => setPermOf(null)} right={<button className="navbtn bold" disabled={busy} onClick={() => void savePerms()}>Salvar</button>}>
          <p className="small muted" style={{ marginTop: 0 }}>Desligue o que esta pessoa <b>não</b> pode fazer no app. Ver pacientes, evoluir, importar exames/prescrições e cadastrar pendências continuam liberados. Criar e remover usuários é sempre só do dono.</p>
          <PermsEditor value={permDraft} onChange={setPermDraft} />
          <p className="tiny faint">A lista de permissões fica protegida na nuvem (só você altera). Os bloqueios valem no aplicativo da pessoa a partir da próxima sincronização.</p>
          <button className="btn primary block" disabled={busy} onClick={() => void savePerms()}>{busy ? 'Salvando…' : 'Salvar permissões'}</button>
        </Sheet>
      )}
      {form && (
        <Sheet title={form === 'add' ? 'Novo usuário' : form === 'reset' ? `Nova senha: ${target?.name || target?.email}` : 'Trocar minha senha'} onClose={() => setForm(null)} right={<button className="navbtn bold" disabled={busy} onClick={() => void submit()}>Salvar</button>}>
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            {form === 'add' ? (
              <>
                <Field label="Nome (opcional)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></Field>
                <Field label="E-mail"><input className="input" type="email" autoCapitalize="none" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              </>
            ) : form === 'reset' ? (
              <p className="small muted">Use quando a pessoa esqueceu a senha. A senha antiga deixa de valer; ela continua vendo os mesmos pacientes.</p>
            ) : (
              <Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            )}
            <Field label={form !== 'pw' ? 'Senha (mín. 8 caracteres)' : 'Nova senha (mín. 8 caracteres)'}><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Repita a senha"><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
            {form !== 'pw' && <p className="tiny muted">Passe a senha à pessoa pessoalmente. Ela pode trocá-la depois em Ajustes → Sincronização → Trocar minha senha.</p>}
            <button type="submit" className="btn primary block" disabled={busy || !pw || !pw2 || (form === 'add' ? !email.trim() : form === 'pw' ? !cur : false)}>{busy ? 'Salvando…' : form === 'add' ? 'Criar usuário' : form === 'reset' ? 'Definir nova senha' : 'Trocar senha'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
