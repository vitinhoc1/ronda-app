import { useEffect, useState } from 'react';
import type { Env, Vault } from '../data/vault';
import { SyncError, cloudLogin, normalizeUrl, parseProjectCode } from '../data/sync';
import { Logo, Icon } from './components/Icon';

/** Separador das duas senhas guardadas juntas no gerenciador de senhas do navegador. */
const SEP = '\u241E';
type PwCred = Credential & { password?: string };
type PwCredCtor = new (d: { id: string; password: string; name?: string }) => Credential;
/** Chrome/Edge: o gerenciador de senhas do navegador guarda (cifrado pelo sistema) as duas senhas. */
export const canSavePasswords = (): boolean => typeof window !== 'undefined' && 'PasswordCredential' in window && !!navigator.credentials;
const SAVED = 'ronda.cloudSaved';

/**
 * Computador compartilhado: entra pela nuvem cifrada, sem PIN. Os dados são baixados ao entrar e
 * apagados deste computador ao sair (somente depois que a nuvem confirmar o recebimento de tudo).
 */
export function CloudLogin({ env, setEnv, onUnlocked, onBack, note, pending }: {
  env: Env; setEnv: (e: Env) => void; onUnlocked: (v: Vault) => void; onBack?: () => void; note?: string; pending: number;
}) {
  const [code, setCode] = useState(() => localStorage.getItem('ronda.cloudCode') ?? '');
  const [anon, setAnon] = useState('');
  const [email, setEmail] = useState(() => localStorage.getItem('ronda.cloudEmail') ?? '');
  const [remember, setRemember] = useState(() => !!localStorage.getItem('ronda.cloudEmail'));
  const [pw, setPw] = useState('');
  const [phrase, setPhrase] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [privateTab, setPrivateTab] = useState(false);
  const [savePw, setSavePw] = useState(() => localStorage.getItem(SAVED) === '1');
  const [autoGo, setAutoGo] = useState(false);
  const parsed = parseProjectCode(code);
  /** Senha vinda do gerenciador do navegador traz as duas, juntas: separa. */
  const setAccountPw = (v: string) => {
    const i = v.indexOf(SEP);
    if (i >= 0) { setPw(v.slice(0, i)); setPhrase(v.slice(i + 1)); } else setPw(v);
    setErr('');
  };

  useEffect(() => {
    // Senhas salvas neste navegador: o próprio navegador pede para escolher a conta (nada fica guardado pelo Ronda).
    if (!canSavePasswords() || localStorage.getItem(SAVED) !== '1') return;
    let alive = true;
    (navigator.credentials.get({ password: true, mediation: 'optional' } as CredentialRequestOptions) as Promise<PwCred | null>)
      .then((c) => {
        if (!alive || !c?.password) return;
        setEmail(c.id); setAccountPw(c.password);
        if (c.password.includes(SEP)) setAutoGo(true); // só a senha da conta salva: falta digitar a de criptografia
      })
      .catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Abas anônimas costumam ter pouco espaço de armazenamento: avisa (o que não foi enviado se perderia ao fechar).
    navigator.storage?.estimate?.().then((e) => { if (e.quota && e.quota < 300 * 1024 * 1024) setPrivateTab(true); }).catch(() => undefined);
  }, []);

  const submit = async () => {
    if (busy) return;
    const url = parsed?.url ?? normalizeUrl(code);
    const key = parsed?.anon ?? anon.trim();
    if (!/^https:\/\/[^/]+$/.test(url) || !key) { setErr('Cole o código do projeto (Ajustes → Sincronização, no celular).'); return; }
    if (!email.trim() || !pw || !phrase) { setErr('Preencha e-mail, senha da conta e senha de criptografia.'); return; }
    setBusy(true); setErr('');
    try {
      const v = await cloudLogin({ url, anon: key, email, password: pw, passphrase: phrase, env });
      localStorage.setItem('ronda.cloudCode', parsed ? code.trim() : code.trim());
      if (remember) localStorage.setItem('ronda.cloudEmail', email.trim()); else localStorage.removeItem('ronda.cloudEmail');
      localStorage.setItem('ronda.device', 'shared');
      localStorage.setItem('ronda.env', env);
      if (savePw && canSavePasswords()) {
        localStorage.setItem(SAVED, '1');
        const Ctor = (window as unknown as { PasswordCredential: PwCredCtor }).PasswordCredential;
        await navigator.credentials.store(new Ctor({ id: email.trim(), password: pw + SEP + phrase, name: 'Ronda (conta + criptografia)' })).catch(() => undefined);
      } else localStorage.removeItem(SAVED);
      setPw(''); setPhrase('');
      onUnlocked(v);
    } catch (e) {
      setErr(e instanceof SyncError ? e.message : `Não foi possível entrar: ${(e as Error)?.message ?? e}`);
    } finally { setBusy(false); }
  };

  useEffect(() => { if (autoGo && pw && phrase && email) { setAutoGo(false); void submit(); } });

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
        <input className="input" aria-label="Código do projeto" placeholder="Código do projeto (ronda1:…)" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => { setCode(e.target.value); setErr(''); }} />
        {!parsed && code.trim() && <input className="input" aria-label="Chave pública" placeholder="Chave pública (anon)" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={anon} onChange={(e) => setAnon(e.target.value)} />}
        <input className="input" aria-label="E-mail da conta" placeholder="E-mail da conta" type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => { setEmail(e.target.value); setErr(''); }} />
        <input className="input" aria-label="Senha da conta" placeholder="Senha da conta" type="password" autoComplete="current-password" value={pw} onChange={(e) => setAccountPw(e.target.value)} />
        <input className="input" aria-label="Senha de criptografia" placeholder="Senha de criptografia" type="password" autoComplete="off" value={phrase} onChange={(e) => { setPhrase(e.target.value); setErr(''); }} />
        <label className="tiny" style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: 0.85 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Lembrar o e-mail neste computador
        </label>
        {canSavePasswords() ? (
          <>
            <label className="tiny" style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: 0.85 }}>
              <input type="checkbox" checked={savePw} onChange={(e) => { setSavePw(e.target.checked); if (!e.target.checked) localStorage.removeItem(SAVED); }} /> Salvar as senhas no navegador deste computador
            </label>
            {savePw && <p className="tiny" style={{ margin: 0, color: '#ffd59a', opacity: 1, textAlign: 'left' }}>Só use se este usuário do computador for só seu: quem abrir este navegador poderá entrar com suas senhas e ver os pacientes. As senhas ficam no gerenciador de senhas do navegador (para apagar: Configurações → Senhas → Ronda).</p>}
          </>
        ) : null}
        <div style={{ minHeight: 20, color: '#ffb3b3', fontSize: 13, fontWeight: 600 }}>{busy ? 'Entrando e baixando os dados…' : err}</div>
        <button type="submit" className="btn primary block" disabled={busy}><Icon name="cloud" size={18} /> Entrar pela nuvem</button>
      </form>
      {privateTab && <p className="tiny" style={{ maxWidth: 340, color: '#ffd59a', opacity: 1 }}>Esta parece ser uma aba anônima/privada. Funciona, mas se a internet cair, o que não foi enviado se perde ao fechar a aba.</p>}
      {onBack && <button className="navbtn" style={{ color: '#9cc4ff' }} onClick={onBack}>Usar PIN neste aparelho</button>}
    </div>
  );
}
