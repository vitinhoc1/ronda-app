import { useState } from 'react';
import { DEFAULT_PROJECT_CODE } from '../CloudLogin';
import { TeamSettings } from './TeamSettings';
import { useApp, useStore } from '../ctx';
import { CopyBtn, Field, NavBar } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmtDateTime } from '../../core/util';
import { SETUP_SQL, SyncError, SyncEngine, linkDevice, normalizeUrl, parseProjectCode, projectCode, relogin, startSync, validateSyncPassphrase } from '../../data/sync';

/** Ajustes → Sincronização: liga o celular e o computador à mesma nuvem cifrada (Supabase). */
export function SyncSettings() {
  const store = useStore();
  const { toast, ask, env, lock } = useApp();
  const vault = store.vault!;
  const m = vault.meta.sync;
  const [, refresh] = useState(0);

  const [code, setCode] = useState(DEFAULT_PROJECT_CODE);
  const [anon, setAnon] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [mode, setMode] = useState<'login' | 'create'>('login');
  const [phrase, setPhrase] = useState('');
  const [phrase2, setPhrase2] = useState('');
  const [busy, setBusy] = useState(false);
  const [relogPw, setRelogPw] = useState('');

  const parsed = parseProjectCode(code);

  const connect = async () => {
    const url = parsed?.url ?? normalizeUrl(code);
    const key = parsed?.anon ?? anon.trim();
    if (!/^https:\/\/[^/]+$/.test(url)) { toast('Informe o código do projeto ou o endereço (Project URL) do Supabase.'); return; }
    if (!key) { toast('Informe a chave pública (anon / publishable).'); return; }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { toast('Informe o e-mail da conta.'); return; }
    if (!pw) { toast('Informe a senha da conta.'); return; }
    const e = validateSyncPassphrase(phrase) ?? (phrase !== phrase2 ? 'As senhas de criptografia não conferem.' : null);
    if (e) { toast(e); return; }
    setBusy(true);
    try {
      await store.flush();
      const r = await linkDevice(vault, store, { url, anon: key, email, password: pw, passphrase: phrase, create: mode === 'create' });
      store.log('Sincronização ligada', email.trim().toLowerCase());
      setPw(''); setPhrase(''); setPhrase2('');
      startSync(vault, store);
      window.scrollTo(0, 0);
      document.querySelectorAll('.screen, .content, main').forEach((el) => { (el as HTMLElement).scrollTop = 0; });
      toast(r.firstDevice ? 'Conectado. Enviando os dados cifrados para a nuvem…' : 'Conectado. Recebendo os dados do outro aparelho…');
      refresh((n) => n + 1);
    } catch (err) {
      toast(err instanceof SyncError ? err.message : `Não foi possível conectar: ${(err as Error)?.message ?? err}`);
    } finally { setBusy(false); }
  };

  const disconnect = async () => {
    const ok = await ask('Desconectar este aparelho?', [{ label: 'Desconectar', value: true, danger: true }], 'Os pacientes continuam neste aparelho e na nuvem; apenas param de sincronizar aqui. Para voltar, conecte de novo com a mesma conta e senha de criptografia.');
    if (!ok) return;
    await store.syncEngine?.stop().catch(() => undefined);
    store.syncEngine = undefined;
    store.sync = undefined;
    await vault.clearSync();
    store.log('Sincronização desligada');
    toast('Sincronização desligada neste aparelho');
    refresh((n) => n + 1);
  };

  const doRelogin = async () => {
    setBusy(true);
    try {
      await relogin(vault, relogPw);
      setRelogPw('');
      await store.syncEngine?.stop().catch(() => undefined);
      startSync(vault, store);
      toast('Conta reconectada');
    } catch (err) { toast(err instanceof SyncError ? err.message : String(err)); } finally { setBusy(false); }
  };

  const sy = store.sync;
  const engine = store.syncEngine as SyncEngine | undefined;

  return (
    <div className="screen">
      <NavBar title="Sincronização" />
      <h1 className="large-title">Sincronização</h1>
      <p className="subtitle">Os mesmos pacientes no celular e no computador. Tudo que você cadastra em um aparece no outro.</p>

      {m ? (
        <>
          {vault.meta.shared && (
            <div className="card small" style={{ borderLeft: '3px solid var(--green)' }}>
              <b>Computador compartilhado.</b> Ao bloquear (ou após a inatividade), tudo é enviado para a nuvem e apagado deste computador. Se faltar internet, as alterações não enviadas ficam guardadas cifradas e são enviadas na próxima entrada.
            </div>
          )}
          <div className="card">
            <div className="flex" style={{ alignItems: 'center' }}>
              <Icon name="cloud" />
              <div className="grow">
                <b>{sy?.status === 'ok' ? 'Sincronizado' : sy?.status === 'offline' ? 'Sem conexão' : sy?.status === 'error' ? 'Erro na sincronização' : 'Sincronizando…'}</b>
                <div className="small muted">{m.email} · ambiente {env === 'demo' ? 'demonstração' : 'produção'}</div>
                {sy?.lastAt && <div className="small muted">Última sincronização: {fmtDateTime(sy.lastAt)}</div>}
                {!!sy?.pending && <div className="small muted">{sy.pending} alteração(ões) aguardando envio</div>}
                {sy?.message && <div className="small" style={{ color: sy.status === 'error' ? 'var(--red)' : undefined }}>{sy.message}</div>}
              </div>
            </div>
            <button className="btn block primary" style={{ marginTop: 12 }} disabled={sy?.status === 'syncing'} onClick={() => { if (engine) void engine.syncNow(); else startSync(vault, store); }}>
              <Icon name="refresh" size={18} /> Sincronizar agora
            </button>
          </div>

          {sy?.status === 'error' && /sessão|expirou|senha/i.test(sy.message ?? '') && (
            <>
              <div className="section-title">Entrar de novo</div>
              <div className="card">
                <Field label={`Senha da conta (${m.email})`}><input className="input" type="password" autoComplete="current-password" value={relogPw} onChange={(e) => setRelogPw(e.target.value)} /></Field>
                <button className="btn block primary" disabled={busy || !relogPw} onClick={() => void doRelogin()}>Entrar de novo</button>
              </div>
            </>
          )}

          <TeamSettings engine={engine} />

          <div className="section-title">Conectar outro aparelho</div>
          <div className="card small">
            <p style={{ marginTop: 0 }}>No outro aparelho, abra o Ronda → <b>Ajustes → Sincronização</b> e informe:</p>
            <ol style={{ paddingLeft: 18 }}>
              <li>o <b>código do projeto</b> abaixo (copie e envie para você mesmo, por exemplo pelo WhatsApp ou e-mail);</li>
              <li>o mesmo <b>e-mail e senha da conta</b> ({m.email});</li>
              <li>a mesma <b>senha de criptografia</b>.</li>
            </ol>
            <div className="mono" style={{ wordBreak: 'break-all', background: 'var(--bg-2)', padding: 10, borderRadius: 10, fontSize: 12 }}>{projectCode(m.url, m.anon)}</div>
            <div className="flex" style={{ marginTop: 8 }}>
              <CopyBtn text={projectCode(m.url, m.anon)} label="Copiar código do projeto" />
              {typeof navigator.share === 'function' && <button className="btn sm" onClick={() => void navigator.share({ text: projectCode(m.url, m.anon) }).catch(() => undefined)}><Icon name="share" size={16} /> Enviar</button>}
            </div>
            <p className="tiny muted">O código contém só o endereço do projeto e a chave pública; não dá acesso aos dados sem a conta e a senha de criptografia.</p>
          </div>

          <Privacy />
          {vault.meta.shared ? (
            <button className="btn block danger" onClick={lock}>Sair e apagar deste computador</button>
          ) : (
            <button className="btn block danger" onClick={() => void disconnect()}>Desconectar este aparelho</button>
          )}
        </>
      ) : (
        <>
          <div className="card small">
            <b>Como funciona</b>
            <ul style={{ paddingLeft: 18, margin: '6px 0 0' }}>
              <li>Os dados saem do aparelho <b>já cifrados</b> com a sua <b>senha de criptografia</b>, que nunca é enviada. O servidor guarda só conteúdo ilegível.</li>
              <li>Funciona offline: as alterações ficam guardadas e são enviadas quando houver internet.</li>
              <li>Se os dois aparelhos alterarem o mesmo paciente, nada se perde: as listas (evoluções, pendências, exames…) são somadas.</li>
            </ul>
          </div>

          <Setup />

          <div className="card small">
            <b>Computador do hospital ou de outras pessoas?</b> Não crie PIN nele. Na tela inicial do Ronda, escolha <b>Computador compartilhado</b> e entre com o código do projeto, a conta e a senha de criptografia: os dados são baixados ao entrar e apagados ao sair.
          </div>

          <div className="section-title">Conectar este aparelho</div>
          <div className="card">
            <Field label="Código do projeto ou endereço (Project URL)" hint={parsed ? 'Código reconhecido ✓' : 'Cole o código copiado do outro aparelho, ou o endereço https://….supabase.co'}>
              <input className="input" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="ronda1:… ou https://xxxx.supabase.co" value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            {!parsed && (
              <Field label="Chave pública (anon / publishable key)">
                <input className="input" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={anon} onChange={(e) => setAnon(e.target.value)} />
              </Field>
            )}
            <div className="chips" style={{ margin: '4px 0 10px' }}>
              <button className={`chip ${mode === 'login' ? 'on' : ''}`} onClick={() => setMode('login')}>Já tenho conta</button>
              <button className={`chip ${mode === 'create' ? 'on' : ''}`} onClick={() => setMode('create')}>Criar conta</button>
            </div>
            <Field label="E-mail da conta"><input className="input" type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Senha da conta"><input className="input" type="password" autoComplete={mode === 'create' ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Senha de criptografia" hint="Mínimo de 10 caracteres. Use a MESMA em todos os aparelhos. Ela não pode ser recuperada: anote em local seguro.">
              <input className="input" type="password" autoComplete="off" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
            </Field>
            <Field label="Repita a senha de criptografia"><input className="input" type="password" autoComplete="off" value={phrase2} onChange={(e) => setPhrase2(e.target.value)} /></Field>
            {env === 'demo' && <p className="small muted">Ambiente de demonstração: os pacientes fictícios de cada aparelho serão somados. Os ambientes demonstração e produção sincronizam separadamente.</p>}
            <button className="btn block primary" disabled={busy} onClick={() => void connect()}>{busy ? 'Conectando…' : 'Conectar este aparelho'}</button>
          </div>
          <Privacy />
        </>
      )}
    </div>
  );
}

function Privacy() {
  return (
    <div className="card small" style={{ borderLeft: '3px solid var(--orange, #f59e0b)' }}>
      <b>Atenção (LGPD):</b> antes de sincronizar pacientes reais, confirme com o hospital que é permitido guardar dados de pacientes, mesmo cifrados, em serviço de nuvem. Ao criar o projeto no Supabase, escolha a região <b>São Paulo (South America)</b>.
    </div>
  );
}

function Setup() {
  return (
    <details className="card small">
      <summary><b>Como preparar a nuvem (uma única vez, de preferência no computador)</b></summary>
      <ol style={{ paddingLeft: 18 }}>
        <li>Acesse <b>supabase.com</b>, crie uma conta gratuita e clique em <b>New project</b> (região <b>South America – São Paulo</b>). A senha do banco pedida ali não é usada pelo Ronda.</li>
        <li>No projeto, abra <b>SQL Editor</b> → <b>New query</b>, cole o texto abaixo e clique em <b>Run</b>.</li>
        <li>Abra <b>Authentication → Users → Add user → Create new user</b>, informe seu e-mail e uma senha e marque <b>Auto Confirm User</b>. (Ou use "Criar conta" aqui e confirme pelo e-mail.)</li>
        <li>Abra <b>Project Settings → API</b> (ou o botão <b>Connect</b>) e copie o <b>Project URL</b> e a chave <b>anon public</b> (ou <b>publishable</b>).</li>
        <li>Preencha os campos abaixo e toque em <b>Conectar este aparelho</b>. Depois, no outro aparelho, use o <b>código do projeto</b> que aparecerá aqui.</li>
      </ol>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11, background: 'var(--bg-2)', padding: 10, borderRadius: 10, maxHeight: 220, overflow: 'auto' }}>{SETUP_SQL}</pre>
      <CopyBtn text={SETUP_SQL} label="Copiar SQL" />
      <p className="tiny muted">O plano gratuito do Supabase pausa projetos sem uso por 7 dias; com uso diário isso não acontece. Se pausar, reative no painel do Supabase.</p>
    </details>
  );
}
