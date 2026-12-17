import { useEffect, useState } from 'react';
import type { Env, Vault } from '../data/vault';
import { SyncError, cloudLogin, normalizeUrl, parseProjectCode, projectCode, type SavedKey } from '../data/sync';
import { Logo, Icon } from './components/Icon';

/**
 * Projeto padrão (endereço + chave pública "publishable" do Supabase). A chave pública é feita para ficar no
 * app: sem conta e senha ela não lê nada (as regras de acesso do banco exigem login) e os dados são cifrados.
 */
export const DEFAULT_PROJECT_CODE = 'ronda1:eyJ1IjoiaHR0cHM6Ly9yb3V4enlya2thaWp3a2p0Y3RhYS5zdXBhYmFzZS5jbyIsImsiOiJzYl9wdWJsaXNoYWJsZV9HMEF5aFdtSGQtUG9kRVluOTV2dGZBX2V2cGExUkRpIn0=';

/** Separador usado pela versão anterior (senhas juntas no gerenciador do navegador): ainda é separado se vier. */
const SEP = '\u241E';
const CODE = 'ronda.cloudCode';
const keyItem = (env: Env) => `ronda.cloudKey.${env}`;

function readSavedKey(env: Env): SavedKey | undefined {
  try { return JSON.parse(localStorage.getItem(keyItem(env)) ?? 'null') ?? undefined; } catch { return undefined; }
}

/**
 * Computador compartilhado: entra pela nuvem cifrada, sem PIN. Os dados são baixados ao entrar e
 * apagados deste computador ao sair (somente depois que a nuvem confirmar o recebimento de tudo).
 * O código do projeto e a senha de criptografia ficam salvos neste computador — a senha de criptografia
 * cifrada pela senha da conta — e cada entrada pede só e-mail e senha da conta.
 */
export function CloudLogin({ env, setEnv, onUnlocked, onBack, note, pending }: {
  env: Env; setEnv: (e: Env) => void; onUnlocked: (v: Vault) => void; onBack?: () => void; note?: string; pending: number;
}) {
  const savedCode = localStorage.getItem(CODE) || DEFAULT_PROJECT_CODE;
  const [code, setCode] = useState(savedCode);
  const [editCode, setEditCode] = useState(!parseProjectCode(savedCode));
  const [anon, setAnon] = useState('');
  const [email, setEmail] = useState(() => localStorage.getItem('ronda.cloudEmail') ?? '');
  const [remember, setRemember] = useState(() => !!localStorage.getItem('ronda.cloudEmail'));
  const [pw, setPw] = useState('');
  const [phrase, setPhrase] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [privateTab, setPrivateTab] = useState(false);
  const [savedKey, setSavedKey] = useState<SavedKey | undefined>(() => readSavedKey(env));
  const parsed = parseProjectCode(code);
  const url = parsed?.url ?? normalizeUrl(code);
  // a chave salva vale para o mesmo projeto, e-mail e ambiente
  const keyFits = !!savedKey && savedKey.url === url && savedKey.env === env && (!email.trim() || savedKey.email === email.trim().toLowerCase());
  // a senha de criptografia só é pedida se a guardada (aqui ou na nuvem) não abrir
  const [askPhrase, setAskPhrase] = useState(false);
  const needPhrase = askPhrase;

  useEffect(() => { setSavedKey(readSavedKey(env)); }, [env]);
  useEffect(() => {
    localStorage.removeItem('ronda.cloudSaved'); // opção antiga (senhas no gerenciador do navegador)
    // Abas anônimas costumam ter pouco espaço de armazenamento: avisa (o que não foi enviado se perderia ao fechar).
    navigator.storage?.estimate?.().then((e) => { if (e.quota && e.quota < 300 * 1024 * 1024) setPrivateTab(true); }).catch(() => undefined);
  }, []);

  const setAccountPw = (v: string) => {
    const i = v.indexOf(SEP);
    if (i >= 0) { setPw(v.slice(0, i)); setPhrase(v.slice(i + 1)); } else setPw(v);
    setErr('');
  };

  const forget = () => {
    setAskPhrase(false);
    localStorage.removeItem(keyItem('prod')); localStorage.removeItem(keyItem('demo'));
    localStorage.removeItem(CODE); localStorage.removeItem('ronda.cloudEmail');
    setSavedKey(undefined); setCode(DEFAULT_PROJECT_CODE); setEditCode(false); setEmail(''); setRemember(false);
    setErr('Senha de criptografia e e-mail apagados deste computador.');
  };

  const submit = async () => {
    if (busy) return;
    const key = parsed?.anon ?? anon.trim();
    if (!/^https:\/\/[^/]+$/.test(url) || !key) { setEditCode(true); setErr('Cole o código do projeto (Ajustes → Sincronização, no celular).'); return; }
    if (!email.trim() || !pw || (needPhrase && !phrase)) { setErr(needPhrase ? 'Preencha e-mail, senha da conta e senha de criptografia.' : 'Preencha e-mail e senha da conta.'); return; }
    setBusy(true); setErr('');
    try {
      let fresh: SavedKey | undefined;
      const v = await cloudLogin({
        url, anon: key, email, password: pw, env,
        passphrase: needPhrase ? phrase : undefined,
        savedKey: keyFits ? savedKey : undefined,
        onSavedKey: (k) => { fresh = k; },
      });
      localStorage.setItem(CODE, projectCode(url, key));
      if (fresh) { localStorage.setItem(keyItem(env), JSON.stringify(fresh)); setSavedKey(fresh); }
      if (remember) localStorage.setItem('ronda.cloudEmail', email.trim()); else localStorage.removeItem('ronda.cloudEmail');
      localStorage.setItem('ronda.device', 'shared');
      localStorage.setItem('ronda.env', env);
      setPw(''); setPhrase('');
      onUnlocked(v);
    } catch (e) {
      if (e instanceof SyncError && e.kind === 'saved') { localStorage.removeItem(keyItem(env)); setSavedKey(undefined); }
      if (e instanceof SyncError && (e.kind === 'saved' || (e.kind === 'key' && !needPhrase))) setAskPhrase(true);
      setErr(e instanceof SyncError ? e.message : `Não foi possível entrar: ${(e as Error)?.message ?? e}`);
    } finally { setBusy(false); }
  };

  return (
    <div className="lock">
      <Logo size={56} />
      <div className="flex" style={{ justifyContent: 'center' }}>
        <h1 style={{ fontSize: 24 }}>Computador compartilhado</h1>
      </div>
      <div className="lock-seg" role="tablist" aria-label="Ambiente">
        <button role="tab" aria-selected={env === 'prod'} className={env === 'prod' ? 'on' : ''} onClick={() => setEnv('prod')}>Produção</button>
        <button role="tab" aria-selected={env === 'demo'} className={env === 'demo' ? 'on' : ''} onClick={() => setEnv('demo')}>Demonstração</button>
      </div>
      {note && <p className="small" style={{ maxWidth: 360, opacity: 0.95 }}>{note}</p>}
      {!!pending && <p className="small" style={{ maxWidth: 360, color: '#ffd59a', opacity: 1 }}>Há {pending} alteração(ões) feitas neste computador que ainda não foram enviadas. Entre com a mesma conta para enviá-las.</p>}
      <p style={{ maxWidth: 360 }}>Os pacientes vêm da nuvem cifrada. Ao bloquear ou sair, tudo é enviado e apagado deste computador.</p>
      <form className="lock-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {editCode && (
          <>
            <input className="input" aria-label="Código do projeto" placeholder="Código do projeto (ronda1:…)" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => { setCode(e.target.value); setErr(''); }} />
            {!parsed && code.trim() && <input className="input" aria-label="Chave pública" placeholder="Chave pública (anon)" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={anon} onChange={(e) => setAnon(e.target.value)} />}
          </>
        )}
        <input className="input" aria-label="E-mail da conta" placeholder="E-mail da conta" type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => { setEmail(e.target.value); setErr(''); }} />
        <input className="input" aria-label="Senha da conta" placeholder="Senha da conta" type="password" autoComplete="current-password" value={pw} onChange={(e) => setAccountPw(e.target.value)} />
        {needPhrase ? (
          <>
            <input className="input" aria-label="Senha de criptografia" placeholder="Senha de criptografia" type="password" autoComplete="off" value={phrase} onChange={(e) => { setPhrase(e.target.value); setErr(''); }} />
            <p className="tiny" style={{ margin: 0, opacity: 0.8, textAlign: 'left' }}>Só desta vez: depois ela fica guardada (neste computador e na nuvem), cifrada pela senha da conta.</p>
          </>
        ) : null}
        <label className="tiny" style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: 0.85 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Lembrar o e-mail neste computador
        </label>
        <div style={{ minHeight: 20, color: '#ffb3b3', fontSize: 13, fontWeight: 600 }}>{busy ? 'Entrando e baixando os dados…' : err}</div>
        <button type="submit" className="btn primary block" disabled={busy}><Icon name="cloud" size={18} /> Entrar pela nuvem</button>
      </form>
      {privateTab && <p className="tiny" style={{ maxWidth: 340, color: '#ffd59a', opacity: 1 }}>Esta parece ser uma aba anônima/privada. Funciona, mas se a internet cair, o que não foi enviado se perde ao fechar a aba.</p>}
      {savedKey && <button className="navbtn" style={{ color: '#9cc4ff', fontSize: 13 }} onClick={forget}>Esquecer a chave salva neste computador</button>}
      {!editCode && <button className="navbtn" style={{ color: '#9cc4ff', fontSize: 12, opacity: 0.8 }} onClick={() => setEditCode(true)}>Outro projeto</button>}
      {onBack && <button className="navbtn" style={{ color: '#9cc4ff' }} onClick={onBack}>Usar PIN neste aparelho</button>}
    </div>
  );
}
