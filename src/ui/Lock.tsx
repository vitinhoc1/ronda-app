import { useEffect, useState } from 'react';
import { Vault, WrongPinError, usersOf, type Env } from '../data/vault';
import { validatePin, validateVaultSecret } from '../data/crypto';
import { Logo, Icon } from './components/Icon';
import { platformAuthAvailable, unlockSecret } from '../services/passkey';
import { tap } from '../services/haptics';
import { cleanupShared } from '../data/sync';
import { CloudLogin } from './CloudLogin';

type Mode = 'loading' | 'choose' | 'setup' | 'confirm' | 'unlock' | 'cloud';

export function LockScreen({ onUnlocked, note }: { onUnlocked: (v: Vault, isNew: boolean) => void; note?: string }) {
  const [env, setEnv] = useState<Env>(() => (localStorage.getItem('ronda.env') as Env) || 'demo');
  const [mode, setMode] = useState<Mode>('loading');
  const [pin, setPin] = useState('');
  const [first, setFirst] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [hasPasskey, setHasPasskey] = useState(false);
  const [bioAvail, setBioAvail] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [usePw, setUsePw] = useState(() => localStorage.getItem('ronda.login') === 'senha');
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  /** Tipo do segredo do cofre existente ('senha' alfanumérica ou PIN numérico). */
  const [kind, setKind] = useState<'pin' | 'senha'>('pin');
  const [sec, setSec] = useState('');
  const [sec2, setSec2] = useState('');

  const [sharedPending, setSharedPending] = useState(0);

  useEffect(() => {
    (async () => {
      // computador compartilhado: se tudo já foi enviado, apaga o que restou; senão pede para entrar pela nuvem
      const sh = await cleanupShared(env);
      setSharedPending(sh.pending);
      if (sh.pending) { setMode('cloud'); return; }
      if (localStorage.getItem('ronda.device') === 'shared' && !(await Vault.readMeta(env))) { setMode('cloud'); return; }
      const meta = await Vault.readMeta(env);
      setHasPasskey(!!meta?.passkey);
      setKind(meta?.pinKind === 'senha' ? 'senha' : 'pin');
      setHasPassword(usersOf(meta).length > 0);
      setBioAvail(await platformAuthAvailable());
      const known = localStorage.getItem('ronda.env');
      setMode((m) => (m === 'cloud' ? m : meta ? 'unlock' : known ? 'setup' : 'choose'));
    })().catch((e) => { setErr(String(e)); setMode('choose'); });
  }, [env]);

  const fail = (m: string) => { setErr(m); setShake(true); tap('warning'); setTimeout(() => setShake(false), 450); setPin(''); };

  const submit = async (value: string) => {
    if (busy) return;
    if (mode === 'setup') {
      const v = validatePin(value);
      if (v) return fail(v);
      setFirst(value); setPin(''); setErr(''); setMode('confirm');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'confirm') {
        if (value !== first) { setMode('setup'); setFirst(''); fail('Os PINs não conferem. Recomece.'); return; }
        const v = await Vault.create(env, value);
        localStorage.setItem('ronda.env', env);
        onUnlocked(v, true);
      } else {
        const v = await Vault.unlockWithPin(env, value);
        onUnlocked(v, false);
      }
    } catch (e) {
      if (e instanceof WrongPinError) fail(e.remainingMs > 0 ? `PIN incorreto. Aguarde ${Math.ceil(e.remainingMs / 1000)} s.` : 'PIN incorreto.');
      else fail(String(e));
    } finally {
      setBusy(false);
    }
  };

  const press = (d: string) => {
    tap();
    setErr('');
    const next = (pin + d).slice(0, 12);
    setPin(next);
  };

  const bio = async () => {
    try {
      const meta = await Vault.readMeta(env);
      if (!meta?.passkey) return;
      const secret = await unlockSecret(meta.passkey.credId, meta.passkey.prfSalt);
      const v = await Vault.unlockWithSecret(env, secret);
      onUnlocked(v, false);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Falha no desbloqueio biométrico.');
    }
  };

  // No computador: digitar o PIN pelo teclado (números, Backspace, Enter)
  useEffect(() => {
    if ((mode !== 'setup' && mode !== 'confirm' && mode !== 'unlock') || pwMode || secretMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); setPin((p) => p.slice(0, -1)); }
      else if (e.key === 'Enter' && pin.length >= 6) { e.preventDefault(); void submit(pin); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (mode === 'unlock' && hasPasskey && bioAvail && sessionStorage.getItem('ronda.autobio') !== '0') {
      sessionStorage.setItem('ronda.autobio', '0');
      void bio();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, hasPasskey, bioAvail]);

  const loginPw = async () => {
    if (busy || !user.trim() || !pw) return;
    setBusy(true);
    try {
      const v = await Vault.unlockWithPassword(env, user, pw);
      localStorage.setItem('ronda.login', 'senha');
      setPw('');
      onUnlocked(v, false);
    } catch (e) {
      setPw('');
      if (e instanceof WrongPinError) fail(e.remainingMs > 0 ? `Usuário ou senha incorretos. Aguarde ${Math.ceil(e.remainingMs / 1000)} s.` : 'Usuário ou senha incorretos.');
      else fail(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const switchMode = (senha: boolean) => { setUsePw(senha); setErr(''); setPin(''); setPw(''); localStorage.setItem('ronda.login', senha ? 'senha' : 'pin'); };
  const pwMode = mode === 'unlock' && hasPassword && usePw;
  // ambiente real: o cofre novo usa senha com letras e números (PIN de 6 dígitos cai em minutos se o banco for copiado)
  const secretMode = !pwMode && ((mode === 'unlock' && kind === 'senha') || ((mode === 'setup' || mode === 'confirm') && env === 'prod'));
  const submitSecret = async () => {
    if (busy) return;
    if (mode !== 'unlock') {
      const v = validateVaultSecret(sec);
      if (v) return fail(v);
      if (sec !== sec2) return fail('As senhas não conferem.');
    }
    setBusy(true);
    try {
      if (mode === 'unlock') onUnlocked(await Vault.unlockWithPin(env, sec), false);
      else {
        const v = await Vault.create(env, sec, undefined, 'senha');
        localStorage.setItem('ronda.env', env);
        onUnlocked(v, true);
      }
    } catch (e) {
      if (e instanceof WrongPinError) fail(e.remainingMs > 0 ? `Senha incorreta. Aguarde ${Math.ceil(e.remainingMs / 1000)} s.` : 'Senha incorreta.');
      else fail(String(e));
    } finally { setSec(''); setSec2(''); setBusy(false); }
  };

  if (mode === 'loading') return <div className="lock"><Logo size={84} /></div>;

  if (mode === 'cloud') {
    return (
      <CloudLogin env={env} setEnv={(e) => { setEnv(e); setErr(''); }} note={note} pending={sharedPending}
        onUnlocked={(v) => onUnlocked(v, false)}
        onBack={sharedPending ? undefined : () => { localStorage.removeItem('ronda.device'); setMode(localStorage.getItem('ronda.env') ? 'setup' : 'choose'); void Vault.readMeta(env).then((m) => { if (m) setMode('unlock'); }); }} />
    );
  }

  if (mode === 'choose') {
    return (
      <div className="lock">
        <Logo size={84} />
        <h1>Ronda</h1>
        <p>Assistente de visita hospitalar · Cirurgia Geral</p>
        <div className="col" style={{ width: '100%', maxWidth: 340, marginTop: 14 }}>
          <button className="btn primary block" onClick={() => { setEnv('demo'); localStorage.setItem('ronda.env', 'demo'); setMode('setup'); }}>
            Ambiente de demonstração
          </button>
          <p className="tiny">Pacientes e exames fictícios para conhecer e testar o app.</p>
          <button className="btn block" onClick={() => { setEnv('prod'); localStorage.setItem('ronda.env', 'prod'); setMode('setup'); }}>
            Ambiente de uso real
          </button>
          <p className="tiny">Começa vazio. Dados cifrados e mantidos apenas neste aparelho. Use conforme a LGPD e as políticas da sua instituição; o Ronda não substitui o prontuário oficial.</p>
          <button className="btn block" onClick={() => { setEnv('prod'); setMode('cloud'); }}><Icon name="cloud" size={18} /> Computador compartilhado</button>
          <p className="tiny">Entra pela nuvem (sincronização), sem PIN. Nada fica neste computador ao sair.</p>
        </div>
      </div>
    );
  }

  const title = mode === 'setup' ? 'Crie um PIN (6+ dígitos)' : mode === 'confirm' ? 'Confirme o PIN' : 'Digite seu PIN';
  return (
    <div className="lock">
      <Logo size={64} />
      <div className="flex" style={{ justifyContent: 'center' }}>
        <h1 style={{ fontSize: 26 }}>Ronda</h1>
        <span className="env-pill" style={{ background: env === 'demo' ? 'var(--orange)' : 'var(--green)' }}>{env === 'demo' ? 'DEMONSTRAÇÃO' : 'PRODUÇÃO'}</span>
      </div>
      {mode === 'unlock' && hasPassword && (
        <div className="lock-seg" role="tablist">
          <button role="tab" aria-selected={!usePw} className={!usePw ? 'on' : ''} onClick={() => switchMode(false)}>PIN</button>
          <button role="tab" aria-selected={usePw} className={usePw ? 'on' : ''} onClick={() => switchMode(true)}>Usuário e senha</button>
        </div>
      )}
      {secretMode ? (
        <form className="lock-form" onSubmit={(e) => { e.preventDefault(); void submitSecret(); }}>
          <p style={{ margin: 0 }}>{mode === 'unlock' ? 'Digite a senha do cofre' : 'Crie a senha do cofre'}</p>
          <input className={`input ${shake ? 'shake' : ''}`} aria-label="Senha do cofre" placeholder="Senha (letras e números, 8+)" type="password" autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'} value={sec} onChange={(e) => { setSec(e.target.value); setErr(''); }} autoFocus />
          {mode !== 'unlock' && <input className="input" aria-label="Confirmar senha do cofre" placeholder="Confirme a senha" type="password" autoComplete="new-password" value={sec2} onChange={(e) => { setSec2(e.target.value); setErr(''); }} />}
          <div style={{ minHeight: 20, color: '#ffb3b3', fontSize: 13, fontWeight: 600 }}>{busy ? 'Verificando…' : err}</div>
          <button type="submit" className="btn primary block" disabled={!sec || busy}>{mode === 'unlock' ? 'Entrar' : 'Criar cofre'}</button>
          {mode === 'unlock' && hasPasskey && bioAvail && <button type="button" className="btn block" onClick={() => void bio()}><Icon name="face" size={20} /> Face ID</button>}
          {mode !== 'unlock' && <p className="tiny" style={{ margin: 0 }}>No uso real o cofre pede senha com letras e números: um PIN de 6 dígitos pode ser descoberto em minutos se alguém copiar os dados do aparelho. Para o dia a dia, ative o Face ID em Ajustes → Segurança.</p>}
        </form>
      ) : pwMode ? (
        <form className="lock-form" onSubmit={(e) => { e.preventDefault(); void loginPw(); }}>
          <input className={`input ${shake ? 'shake' : ''}`} aria-label="Usuário" placeholder="Usuário" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={user} onChange={(e) => { setUser(e.target.value); setErr(''); }} autoFocus />
          <input className="input" aria-label="Senha" placeholder="Senha" type="password" autoComplete="current-password" value={pw} onChange={(e) => { setPw(e.target.value); setErr(''); }} />
          <div style={{ minHeight: 20, color: '#ffb3b3', fontSize: 13, fontWeight: 600 }}>{busy ? 'Verificando…' : err}</div>
          <button type="submit" className="btn primary block" disabled={!user.trim() || !pw || busy}>Entrar</button>
          {hasPasskey && bioAvail && <button type="button" className="btn block" onClick={() => void bio()}><Icon name="face" size={20} /> Face ID</button>}
        </form>
      ) : (<>
      <p>{title}</p>
      <div className={`pin-dots ${shake ? 'shake' : ''}`} aria-live="polite" aria-label={`${pin.length} dígitos`}>
        {Array.from({ length: Math.max(6, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}
      </div>
      <div style={{ minHeight: 20, color: '#ffb3b3', fontSize: 13, fontWeight: 600 }}>{busy ? 'Verificando…' : err}</div>
      <input
        aria-label="PIN"
        inputMode="numeric"
        autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
        type="password"
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
        onKeyDown={(e) => { if (e.key === 'Enter') void submit(pin); }}
        style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
        id="pin-input"
      />
      <div className="keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
        {mode === 'unlock' && hasPasskey && bioAvail ? (
          <button className="txt" onClick={() => void bio()} aria-label="Face ID"><Icon name="face" size={30} /></button>
        ) : <button className="txt" onClick={() => setPin('')}>Limpar</button>}
        <button onClick={() => press('0')}>0</button>
        <button className="txt" onClick={() => setPin(pin.slice(0, -1))} aria-label="Apagar"><Icon name="chevL" size={28} /></button>
      </div>
      <button className="btn primary" style={{ minWidth: 220, marginTop: 6 }} disabled={pin.length < 6 || busy} onClick={() => void submit(pin)}>
        {mode === 'unlock' ? 'Entrar' : 'Continuar'}
      </button>
      {mode === 'unlock' && env === 'prod' && <p className="tiny" style={{ maxWidth: 320 }}>PIN numérico é fraco se alguém copiar os dados do aparelho. Troque por uma senha com letras e números em Ajustes → Segurança.</p>}
      </>)}
      <div className="flex" style={{ marginTop: 8, gap: 16 }}>
        <button className="navbtn" style={{ color: '#9cc4ff' }} onClick={() => { setPin(''); setErr(''); setEnv(env === 'demo' ? 'prod' : 'demo'); }}>
          Trocar para {env === 'demo' ? 'produção' : 'demonstração'}
        </button>
      </div>
      {note && <p className="small" style={{ maxWidth: 340 }}>{note}</p>}
      {mode === 'setup' && <button className="navbtn" style={{ color: '#9cc4ff' }} onClick={() => setMode('cloud')}>Computador compartilhado: entrar pela nuvem</button>}
      {mode === 'unlock' && <ForgotPin hasPassword={hasPassword} env={env} onDone={() => { setMode('setup'); setPin(''); }} />}
    </div>
  );
}

function ForgotPin({ env, onDone, hasPassword }: { env: Env; onDone: () => void; hasPassword: boolean }) {
  const [step, setStep] = useState(0);
  if (step === 0) return <button className="navbtn tiny" style={{ color: 'rgba(255,255,255,0.55)' }} onClick={() => setStep(1)}>{hasPassword ? 'Esqueci o PIN e a senha' : 'Esqueci o PIN'}</button>;
  return (
    <div className="col" style={{ maxWidth: 320 }}>
      <p className="tiny">{hasPassword ? 'Se lembrar de um dos dois (PIN ou usuário e senha), use-o para entrar e troque o outro em Ajustes → Segurança. ' : ''}Sem o PIN não é possível decifrar os dados. A única opção é apagar todos os dados deste ambiente ({env === 'demo' ? 'demonstração' : 'produção'}) e começar de novo (ou restaurar um backup).</p>
      <div className="flex" style={{ justifyContent: 'center' }}>
        <button className="btn sm" onClick={() => setStep(0)}>Cancelar</button>
        <button className="btn sm danger primary" onClick={async () => { await Vault.wipe(env); onDone(); }}>Apagar dados</button>
      </div>
    </div>
  );
}
