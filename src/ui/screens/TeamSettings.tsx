import { useEffect, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { CopyBtn, Field, Sheet } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmtDateTime } from '../../core/util';
import { SyncError, TEAM_SQL, addTeamMember, changeAccountPassword, listTeam, removeTeamMember, type SyncEngine, type TeamMember } from '../../data/sync';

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
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [form, setForm] = useState<null | 'add' | 'pw'>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!engine || !isOwner) return;
    try { setList(await listTeam(engine)); setSetupNeeded(false); setLoadErr(''); } catch (e) {
      if (e instanceof SyncError && e.kind === 'setup') setSetupNeeded(true);
      else setLoadErr(e instanceof SyncError ? e.message : String(e));
    }
  };
  useEffect(() => { void load(); }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setName(''); setEmail(''); setPw(''); setPw2(''); setCur(''); };

  const submit = async () => {
    if (!engine) return;
    if (pw !== pw2) { toast('As senhas não conferem.'); return; }
    setBusy(true);
    try {
      if (form === 'add') {
        const r = await addTeamMember(engine, { email, password: pw, name });
        store.log('Usuário da equipe criado', email.trim().toLowerCase());
        toast(r.confirmed ? 'Usuário criado: já pode entrar com e-mail e senha.' : 'Usuário criado. O Supabase enviou um e-mail de confirmação: a pessoa precisa clicar no link antes de entrar.');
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
    const ok = await ask(`Remover ${x.name || x.email}?`, [{ label: 'Remover acesso', value: true, danger: true }], 'A pessoa deixa de ver os pacientes. A conta dela continua existindo no Supabase (pode ser apagada lá em Authentication → Users).');
    if (!ok) return;
    try { await removeTeamMember(engine, x.member); store.log('Usuário da equipe removido', x.email); toast('Acesso removido'); await load(); } catch (e) {
      toast(e instanceof SyncError ? e.message : String(e));
    }
  };

  return (
    <>
      <div className="section-title">Usuários (e-mail e senha)</div>
      {!engine ? (
        <div className="card small muted">Aguardando a conexão com a nuvem…</div>
      ) : !isOwner ? (
        <div className="card small">Você entra como membro da equipe ({m.email}). Só quem criou a equipe adiciona ou remove usuários.</div>
      ) : setupNeeded ? (
        <div className="card small">
          <p style={{ marginTop: 0 }}><b>Ativar usuários (uma vez só):</b> no Supabase, abra <b>SQL Editor → New query</b>, cole o SQL abaixo e clique em <b>Run</b>. Depois volte aqui.</p>
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 180, overflow: 'auto', background: 'var(--bg-2)', padding: 10, borderRadius: 10 }}>{TEAM_SQL}</pre>
          <div className="flex"><CopyBtn text={TEAM_SQL} label="Copiar SQL" /><button className="btn sm" onClick={() => void load()}><Icon name="refresh" size={16} /> Já rodei</button></div>
        </div>
      ) : (
        <div className="list">
          {list === null && !loadErr && <div className="row small muted">Carregando…</div>}
          {loadErr && <div className="row small" style={{ color: 'var(--red)' }}>{loadErr}</div>}
          <div className="row"><Icon name="user" /><div className="grow"><b>{m.email}</b><div className="small muted">Você (dono dos dados)</div></div></div>
          {list?.map((x) => (
            <div key={x.member} className="row">
              <Icon name="user" />
              <div className="grow"><b>{x.name || x.email}</b><div className="small muted">{x.name ? `${x.email} · ` : ''}{x.created_at ? `desde ${fmtDateTime(x.created_at)}` : ''}</div></div>
              <button className="btn sm danger" onClick={() => void remove(x)}>Remover</button>
            </div>
          ))}
          <button className="row" onClick={() => { reset(); setForm('add'); }}><Icon name="plus" /><div className="grow" style={{ color: 'var(--accent)', fontWeight: 600 }}>Criar usuário</div></button>
        </div>
      )}
      {engine && (
        <div className="list" style={{ marginTop: 8 }}>
          <button className="row" onClick={() => { reset(); setForm('pw'); }}><Icon name="lock" /><div className="grow">Trocar minha senha da conta</div><Icon name="chevR" size={16} className="chev" /></button>
        </div>
      )}
      <p className="tiny faint" style={{ margin: '4px 4px 0' }}>Cada usuário entra no computador compartilhado (ou no celular, pela opção "Computador compartilhado") só com o próprio e-mail e senha e vê os mesmos pacientes. A senha não é guardada pelo Ronda: ela só protege a chave de criptografia da pessoa.</p>

      {form && (
        <Sheet title={form === 'add' ? 'Novo usuário' : 'Trocar minha senha'} onClose={() => setForm(null)} right={<button className="navbtn bold" disabled={busy} onClick={() => void submit()}>Salvar</button>}>
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            {form === 'add' ? (
              <>
                <Field label="Nome (opcional)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></Field>
                <Field label="E-mail"><input className="input" type="email" autoCapitalize="none" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              </>
            ) : (
              <Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            )}
            <Field label={form === 'add' ? 'Senha (mín. 8 caracteres)' : 'Nova senha (mín. 8 caracteres)'}><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Repita a senha"><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
            {form === 'add' && <p className="tiny muted">Passe a senha à pessoa pessoalmente. Ela pode trocá-la depois em Ajustes → Sincronização → Trocar minha senha.</p>}
            <button type="submit" className="btn primary block" disabled={busy || !pw || !pw2 || (form === 'add' ? !email.trim() : !cur)}>{busy ? 'Salvando…' : form === 'add' ? 'Criar usuário' : 'Trocar senha'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
