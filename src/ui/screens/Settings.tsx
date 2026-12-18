import { DEFAULT_DEVICE_REVIEW, DEVICE_TYPE_LABEL, type DeviceType } from '../../core/devices';
import { ABBREV_CAT_LABEL, BUILTIN_ABBREV, glossary, type AbbrevCat } from '../../core/abbrev';
import { PermsEditor, permsSummary } from '../components/PermsEditor';
import { cleanPerms, type Perms } from '../../core/perms';
import { useEffect, useRef, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { Field, NavBar, Sheet, Toggle, downloadText } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { Vault, WrongPinError } from '../../data/vault';
import { validatePassword, validatePin, validateUser, validateVaultSecret } from '../../data/crypto';
import { platformAuthAvailable, registerPasskey } from '../../services/passkey';
import { setHaptics } from '../../services/haptics';
import { fmtBR, fmtDateTime, uid } from '../../core/util';
import type { Sector, Settings } from '../../core/types';
import { DEFAULT_SECTORS } from '../../core/beds';
import { LAB_DEFS } from '../../core/labs/catalog';

function Row({ icon, label, detail, onClick }: { icon: string; label: string; detail?: string; onClick: () => void }) {
  return (
    <button className="row" onClick={onClick}>
      <span className="iconbtn" style={{ width: 30, height: 30, borderRadius: 8 }}><Icon name={icon} size={17} /></span>
      <div className="grow">{label}{detail && <div className="small muted">{detail}</div>}</div>
      <Icon name="chevR" size={16} className="chev" />
    </button>
  );
}

function syncDetail(sy: ReturnType<typeof useStore>['sync'], linked: boolean): string {
  if (!linked) return 'Desligada · use os mesmos pacientes no celular e no computador';
  if (!sy || sy.status === 'syncing') return 'Sincronizando…';
  if (sy.status === 'ok') return `Sincronizado${sy.lastAt ? ' às ' + fmtDateTime(sy.lastAt).slice(11) : ''} · ${sy.email}`;
  if (sy.status === 'offline') return `Sem conexão · ${sy.pending} alteração(ões) aguardando envio`;
  return 'Erro: ' + (sy.message ?? '');
}

export function SettingsScreen() {
  const store = useStore();
  const { push, env, lock, toast } = useApp();
  const s = store.settings;
  const set = (p: Partial<Settings>) => store.updateSettings(p);
  const lockedCfg = !store.can('settings');
  /** Abre a tela só com permissão (avisa quando bloqueado). */
  const open = (k: 'settings' | 'sectors', r: Parameters<typeof push>[0]) => { if (store.can(k)) push(r); else store.onDenied?.(k); };
  return (
    <div className="screen">
      <h1 className="large-title">Ajustes</h1>
      {(lockedCfg || !store.can('sectors')) && <div className="card small" style={{ marginBottom: 8 }}><Icon name="lock" size={16} /> Algumas configurações estão bloqueadas para o seu usuário.</div>}
      <p className="subtitle">Ambiente: <b>{env === 'demo' ? 'Demonstração (dados fictícios)' : 'Produção'}</b>{store.lastSavedAt && ` · salvo ${fmtDateTime(store.lastSavedAt).slice(11)}`}{store.saveError && <span style={{ color: 'var(--red)' }}> · erro ao salvar</span>}</p>
      {store.loadIssue && <div className="err-note">{store.loadIssue}</div>}
      <div className="list">
        <Row icon="bed" label="Setores e leitos" detail={`${s.sectors.length} setores · sequência da visita${store.can('sectors') ? '' : ' · bloqueado'}`} onClick={() => open('sectors', { r: 'sectors' })} />
        <Row icon="flask" label="Integração laboratorial" detail={s.labIntegration.mode === 'off' ? 'Desativada' : s.labIntegration.mode === 'demo' ? 'Demonstração' : 'FHIR'} onClick={() => open('settings', { r: 'labSettings' })} />
        <Row icon="cloud" label="Sincronização (celular e computador)" detail={syncDetail(store.sync, !!store.vault?.meta.sync)} onClick={() => push({ r: 'sync' })} />
        <Row icon="user" label="Usuários e senhas (equipe)" detail={store.vault?.meta.sync ? 'Criar usuários que entram com e-mail e senha' : 'Ligue a sincronização primeiro'} onClick={() => push({ r: 'sync' })} />
        <Row icon="lock" label="Segurança e privacidade" detail={`Bloqueio em ${s.autoLockMin} min · backup · retenção`} onClick={() => open('settings', { r: 'security' })} />
        <Row icon="edit" label="Texto, abreviações e exames" detail="Abreviações, siglas, exames, dias dos dispositivos" onClick={() => open('settings', { r: 'textSettings' })} />
        <Row icon="history" label="Registro de auditoria" onClick={() => push({ r: 'audit' })} />
      </div>
      <div className="section-title">Preferências</div>
      <div className="list">
        <div className="row"><div className="grow">Tema</div>
          <div className="chips">{(['auto', 'light', 'dark'] as const).map((t) => <button key={t} className={`chip ${s.theme === t ? 'on' : ''}`} onClick={() => set({ theme: t })}>{t === 'auto' ? 'Automático' : t === 'light' ? 'Claro' : 'Escuro'}</button>)}</div>
        </div>
        <div className="row"><div className="grow">Feedback tátil</div><Toggle label="Feedback tátil" checked={s.haptics} onChange={(v) => { set({ haptics: v }); setHaptics(v); }} /></div>
        <div className="row"><div className="grow">Contagem de DIH<div className="small muted">Dia da internação conta como</div></div>
          <div className="chips"><button className={`chip ${s.dihCountsAdmissionDayAs === 1 ? 'on' : ''}`} onClick={() => set({ dihCountsAdmissionDayAs: 1 })}>1º DIH</button><button className={`chip ${s.dihCountsAdmissionDayAs === 0 ? 'on' : ''}`} onClick={() => set({ dihCountsAdmissionDayAs: 0 })}>D0</button></div>
        </div>
        <div className="row"><div className="grow">Mostrar leitos disponíveis na lista</div><Toggle label="Leitos disponíveis" checked={s.showAvailableBeds} onChange={(v) => set({ showAvailableBeds: v })} /></div>
      </div>
      <div className="section-title">Instalar</div>
      <div className="card small"><b>iPhone:</b> no Safari, toque em <b>Compartilhar</b> → <b>Adicionar à Tela de Início</b>.<br /><b>Computador:</b> abra <b>vitinhoc1.github.io/ronda-app</b> no Chrome ou Edge e clique no ícone de instalar na barra de endereço (ou use direto no navegador).<br />Para ver os mesmos pacientes nos dois, ligue a <b>Sincronização</b> acima.</div>
      <div className="section-title">Sobre</div>
      <div className="card small">
        <div className="flex"><Logo size={36} /><div><b>Ronda</b> · assistente de visita hospitalar<div className="muted tiny">Versão {__APP_VERSION__}</div><button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => { const w = window as unknown as { __rondaSafeUpdate?: (f: (s: string) => void) => void; __rondaHardReset?: () => void }; if (w.__rondaSafeUpdate) w.__rondaSafeUpdate((st) => toast(st)); else w.__rondaHardReset?.(); }}>Forçar atualização do app</button></div></div>
        <p>Ferramenta auxiliar à visita hospitalar. <b>Não substitui o prontuário institucional.</b> Conteúdos gerados pelo Ronda AI (extração, resumos e sugestões) são sujeitos à revisão médica; o app não prescreve, não solicita exames em sistemas externos e não toma decisões clínicas.</p>
        <p>O Ronda AI funciona localmente (OCR e interpretação no aparelho). Nenhum dado identificável é enviado a serviços externos de IA.</p>
      </div>
      <button className="btn block" onClick={lock}><Icon name="lock" size={18} /> Bloquear agora</button>
    </div>
  );
}

export function SectorsSettings() {
  const store = useStore();
  const { toast, ask } = useApp();
  const sectors = store.settings.sectors;
  const [editing, setEditing] = useState<string | null>(null);
  const save = (next: Sector[]) => store.updateSettings({ sectors: next });
  const move = (i: number, d: number) => { const n = [...sectors]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); save(n); };
  const active = store.activeAdmissions();
  return (
    <div className="screen with-nav">
      <NavBar title="Setores e leitos" right={<button className="navbtn" onClick={() => { const id = `S${uid().slice(0, 4).toUpperCase()}`; save([...sectors, { id, name: 'Novo setor', beds: [] }]); setEditing(id); }}><Icon name="plus" /></button>} />
      <p className="small muted" style={{ marginTop: 0 }}>A ordem dos setores e dos leitos define a sequência física da visita (não alfabética).</p>
      {sectors.map((sec, i) => (
        <div key={sec.id} className="card">
          <div className="flex between">
            <b>{sec.name}</b>
            <div className="flex" style={{ gap: 4 }}>
              <button className="iconbtn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir"><Icon name="chevL" size={16} style={{ transform: 'rotate(90deg)' }} /></button>
              <button className="iconbtn" disabled={i === sectors.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><Icon name="chevR" size={16} style={{ transform: 'rotate(90deg)' }} /></button>
              <button className="iconbtn" onClick={() => setEditing(editing === sec.id ? null : sec.id)} aria-label="Editar"><Icon name="edit" size={16} /></button>
            </div>
          </div>
          {editing === sec.id ? (
            <SectorEditor sector={sec} onSave={(ns) => { save(sectors.map((x) => (x.id === sec.id ? ns : x))); const n = store.reclassifyBeds(); setEditing(null); toast(n ? `${n} paciente(s) reclassificado(s)` : 'Salvo'); }}
              onDelete={async () => {
                if (active.some((a) => a.bedKey?.startsWith(sec.id + '|'))) { toast('Há pacientes neste setor. Transfira-os antes.'); return; }
                const ok = await ask(`Excluir ${sec.name}?`, [{ label: 'Excluir setor', value: true, danger: true }]);
                if (ok) save(sectors.filter((x) => x.id !== sec.id));
              }} />
          ) : (
            <div className="small muted" style={{ marginTop: 4 }}>{sec.beds.join(' → ') || 'Sem leitos'}</div>
          )}
        </div>
      ))}
      <button className="btn block" onClick={async () => { const ok = await ask('Restaurar setores padrão?', [{ label: 'Restaurar', value: true, danger: true }], 'Volta à sequência original (SE, SU, E1, E2, B2, CT).'); if (ok) { save(DEFAULT_SECTORS); store.reclassifyBeds(); } }}>Restaurar padrão</button>
    </div>
  );
}

function SectorEditor({ sector, onSave, onDelete }: { sector: Sector; onSave: (s: Sector) => void; onDelete: () => void }) {
  const [name, setName] = useState(sector.name);
  const [id, setId] = useState(sector.id);
  const [beds, setBeds] = useState(sector.beds.join('\n'));
  return (
    <div style={{ marginTop: 8 }}>
      <div className="grid2">
        <Field label="Nome"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Sigla"><input className="input" value={id} onChange={(e) => setId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} disabled={sector.beds.length > 0 && sector.id !== id && false} /></Field>
      </div>
      <Field label="Leitos na ordem da visita (um por linha ou separados por →)">
        <textarea className="textarea mono" rows={8} value={beds} onChange={(e) => setBeds(e.target.value)} />
      </Field>
      <div className="flex">
        <button className="btn danger" onClick={onDelete}><Icon name="trash" size={16} /></button>
        <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={() => onSave({ id: id || sector.id, name: name.trim() || sector.name, beds: beds.split(/\n|→|->|,/).map((b) => b.trim()).filter(Boolean) })}>Salvar</button>
      </div>
    </div>
  );
}

export function LabSettings() {
  const store = useStore();
  const { env, toast } = useApp();
  const cfg = store.settings.labIntegration;
  const [c, setC] = useState(cfg);
  const save = () => { store.updateSettings({ labIntegration: { ...c, intervalMin: Math.max(5, c.intervalMin || 15) } }); store.log('Integração laboratorial configurada', c.mode); toast('Salvo'); };
  return (
    <div className="screen with-nav">
      <NavBar title="Integração laboratorial" right={<button className="navbtn bold" onClick={save}>Salvar</button>} />
      <div className="card small">
        Use somente integrações <b>oficiais e autorizadas</b> pelo hospital e pelo laboratório (API, HL7/FHIR). O Ronda não acessa portais com login de usuário, não contorna CAPTCHA nem restrições de acesso. O <b>CientificaLab</b> só pode ser conectado se o laboratório disponibilizar um endpoint FHIR/API autorizado; até lá, use a importação por texto, PDF ou foto.
      </div>
      <Field label="Modo">
        <div className="chips">
          <button className={`chip ${c.mode === 'off' ? 'on' : ''}`} onClick={() => setC({ ...c, mode: 'off' })}>Desativada</button>
          <button className={`chip ${c.mode === 'demo' ? 'on' : ''}`} disabled={env !== 'demo'} onClick={() => setC({ ...c, mode: 'demo' })}>Demonstração</button>
          <button className={`chip ${c.mode === 'fhir' ? 'on' : ''}`} onClick={() => setC({ ...c, mode: 'fhir' })}>FHIR R4</button>
        </div>
      </Field>
      {c.mode === 'demo' && <div className="warn-note">Gera resultados FICTÍCIOS, sempre identificados como demonstração. Disponível apenas no ambiente de demonstração.</div>}
      {c.mode === 'fhir' && (
        <>
          <Field label="URL base FHIR (HTTPS)"><input className="input" value={c.fhirBaseUrl ?? ''} onChange={(e) => setC({ ...c, fhirBaseUrl: e.target.value.trim() })} placeholder="https://fhir.instituicao.br/r4" inputMode="url" /></Field>
          <Field label="Sistema do identificador (opcional)" hint="Ex.: urn:oid:… do número de atendimento"><input className="input" value={c.identifierSystem ?? ''} onChange={(e) => setC({ ...c, identifierSystem: e.target.value.trim() })} /></Field>
          <Field label="Token de acesso institucional" hint="Guardado cifrado no cofre do aparelho; nunca em texto simples."><input className="input" type="password" autoComplete="off" value={c.fhirToken ?? ''} onChange={(e) => setC({ ...c, fhirToken: e.target.value })} /></Field>
        </>
      )}
      {c.mode !== 'off' && (
        <Field label="Atualização automática (minutos)" hint="Enquanto o app estiver aberto e desbloqueado. O iOS não garante execução em segundo plano: para atualização contínua é necessário um servidor institucional.">
          <input className="input" inputMode="numeric" value={c.intervalMin} onChange={(e) => setC({ ...c, intervalMin: +e.target.value.replace(/\D/g, '') || 15 })} />
        </Field>
      )}
      <div className="card small muted">A busca combina nome com atendimento/prontuário e bloqueia a importação se o nome retornado não conferir (proteção contra homônimos). Todo resultado entra numa fila de revisão antes de ir ao prontuário.</div>
      {'Notification' in window && Notification.permission !== 'granted' && (
        <button className="btn block" onClick={() => void Notification.requestPermission()}>Permitir notificações (sem dados do paciente)</button>
      )}
    </div>
  );
}

export function SecuritySettings() {
  const store = useStore();
  const { env, toast, ask, lock } = useApp();
  const s = store.settings;
  const [oldPin, setOld] = useState('');
  const [newPin, setNew] = useState('');
  const [bio, setBio] = useState(false);
  const [hasPk, setHasPk] = useState(!!store.vault?.meta.passkey);
  const [pinForBio, setPinForBio] = useState('');
  const [backupPin, setBackupPin] = useState('');
  const [exportAllowed, setExportAllowed] = useState(localStorage.getItem('ronda.exportAllowed') === '1');
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void platformAuthAvailable().then(setBio); }, []);

  const isSenha = store.vault?.meta.pinKind === 'senha';
  // no ambiente real o novo segredo é sempre senha alfanumérica; na demonstração, PIN numérico ou senha
  const newIsSenha = env === 'prod' || /\D/.test(newPin);
  const changePin = async () => {
    const v = newIsSenha ? validateVaultSecret(newPin) : validatePin(newPin);
    if (v) { toast(v); return; }
    try { await store.vault!.changePin(oldPin, newPin, newIsSenha ? 'senha' : undefined); store.log(newIsSenha ? 'Senha do cofre alterada' : 'PIN alterado'); toast(newIsSenha ? 'Senha do cofre alterada' : 'PIN alterado'); setOld(''); setNew(''); }
    catch (e) { toast(e instanceof WrongPinError ? (isSenha ? 'Senha atual incorreta' : 'PIN atual incorreto') : String(e)); }
  };
  const enableBio = async () => {
    try {
      const r = await registerPasskey(`Ronda (${env === 'demo' ? 'demo' : 'produção'})`);
      await store.vault!.enablePasskey(pinForBio, r.credId, r.prfSalt, r.secret);
      setHasPk(true); setPinForBio('');
      store.log('Desbloqueio biométrico ativado');
      toast('Face ID / Touch ID ativado');
    } catch (e) { toast(e instanceof WrongPinError ? 'PIN incorreto' : e instanceof Error ? e.message : String(e)); }
  };
  const exportBackup = async () => {
    await store.flush();
    const json = await store.vault!.exportBackup();
    downloadText(`ronda-backup-${env}-${new Date().toISOString().slice(0, 10)}.ronda.json`, json, 'application/json');
    store.log('Backup exportado');
    toast('Backup cifrado exportado (exige o PIN para restaurar)');
  };
  const importBackup = async (f: File | undefined) => {
    if (!f) return;
    const pin = backupPin;
    if (fileRef.current) fileRef.current.value = '';
    const ok = await ask('Restaurar backup?', [{ label: 'Substituir dados atuais', value: true, danger: true }], 'Todos os dados deste ambiente serão substituídos pelo backup.');
    if (!ok) return;
    try {
      const text = await f.text();
      store.vault!.close();
      await Vault.importBackup(env, text, pin);
      toast('Backup restaurado. Desbloqueie com o PIN do backup.');
      lock();
    } catch (e) { toast(e instanceof WrongPinError ? 'PIN do backup incorreto' : String(e)); }
  };
  const wipe = async () => {
    const ok = await ask('Apagar todos os dados?', [{ label: `Apagar dados (${env === 'demo' ? 'demonstração' : 'produção'})`, value: true, danger: true }], 'Exclusão definitiva neste aparelho. Não pode ser desfeita.');
    if (!ok) return;
    store.vault!.close();
    await Vault.wipe(env);
    sessionStorage.clear();
    location.reload();
  };

  return (
    <div className="screen with-nav">
      <NavBar title="Segurança e privacidade" />
      <div className="card small">
        <b>Proteções ativas:</b> dados cifrados com AES-256-GCM no aparelho; chave protegida pela senha (ou PIN) do cofre e, se ativados, por usuário e senha e por Face ID (PBKDF2, 600 mil iterações nas chaves novas); conteúdo cifrado amarrado ao id de cada registro; bloqueio automático; registro de auditoria; OCR e IA locais; notificações sem dados do paciente; ambientes de demonstração e produção separados.
      </div>
      {store.vault?.meta.shared && <div className="card small" style={{ borderLeft: '3px solid var(--green)' }}><b>Computador compartilhado:</b> este acesso não usa PIN, usuários ou Face ID (essas opções valem no seu celular). Ao bloquear, os dados são enviados e apagados deste computador.</div>}
      <div className="section-title">Bloqueio</div>
      <div className="list">
        <div className="row"><div className="grow">Bloquear após inatividade</div>
          <select className="select" style={{ width: 120 }} value={s.autoLockMin} onChange={(e) => store.updateSettings({ autoLockMin: +e.target.value })}>
            {[...new Set([1, 2, 5, 10, 15, 30, 60, 90, 180, s.autoLockMin])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} min{m >= 60 ? ` (${m % 60 ? (m / 60).toLocaleString('pt-BR') : m / 60} h)` : ''}</option>)}
          </select>
        </div>
        <div className="row"><div className="grow">Face ID / Touch ID<div className="small muted">{hasPk ? 'Ativado' : bio ? 'Disponível (passkey com PRF)' : 'Indisponível neste navegador'}</div></div>
          {hasPk && <button className="btn sm danger" onClick={async () => { await store.vault!.disablePasskey(); setHasPk(false); toast('Desativado'); }}>Desativar</button>}
        </div>
        {!hasPk && bio && (
          <div className="row"><input className="input" type="password" inputMode={isSenha ? undefined : 'numeric'} placeholder={isSenha ? 'Senha do cofre' : 'PIN atual'} value={pinForBio} onChange={(e) => setPinForBio(e.target.value)} /><button className="btn sm primary" disabled={pinForBio.length < 6} onClick={() => void enableBio()}>Ativar</button></div>
        )}
      </div>
      <UsersSettings />
      {!store.vault?.meta.shared && (<>
      <div className="section-title">{isSenha ? 'Alterar senha do cofre' : env === 'prod' ? 'Trocar PIN por senha' : 'Alterar PIN'}</div>
      <div className="card">
        {!isSenha && env === 'prod' && <div className="err-note">PIN numérico é fraco fora do app: se alguém copiar os dados do aparelho (backup, computador compartilhado), um PIN de 6 dígitos é descoberto em minutos. Troque por uma senha com letras e números; para o dia a dia, use o Face ID.</div>}
        <div className="grid2">
          <input className="input" type="password" inputMode={isSenha ? undefined : 'numeric'} placeholder={isSenha ? 'Senha atual' : 'PIN atual'} value={oldPin} onChange={(e) => setOld(e.target.value)} aria-label={isSenha ? 'Senha atual' : 'PIN atual'} />
          <input className="input" type="password" placeholder={env === 'prod' ? 'Nova senha (letras e números)' : 'Novo PIN ou senha'} value={newPin} onChange={(e) => setNew(e.target.value)} aria-label="Novo segredo" />
        </div>
        <button className="btn block" style={{ marginTop: 8 }} disabled={!oldPin || !newPin} onClick={() => void changePin()}>{newIsSenha ? 'Salvar senha' : 'Alterar PIN'}</button>
      </div>
      </>)}
      <div className="section-title">Exportação</div>
      <div className="list">
        <div className="row"><div className="grow">Permitir exportar PDF no ambiente real<div className="small muted">Ative somente se autorizado pela instituição.</div></div>
          <Toggle label="Permitir exportação" checked={exportAllowed} onChange={(v) => { setExportAllowed(v); localStorage.setItem('ronda.exportAllowed', v ? '1' : '0'); store.log('Permissão de exportação', v ? 'ativada' : 'desativada'); }} />
        </div>
      </div>
      <div className="section-title">Backup seguro</div>
      <div className="list">
        <button className="row" onClick={() => void exportBackup()}><Icon name="download" /><div className="grow">Exportar backup cifrado<div className="small muted">Arquivo protegido pelo PIN; guarde em local seguro.</div></div></button>
        <div className="row"><Icon name="upload" /><input className="input" type="password" placeholder="PIN ou senha do backup" aria-label="PIN do backup" value={backupPin} onChange={(e) => setBackupPin(e.target.value)} /><button className="btn sm" disabled={backupPin.length < 6} onClick={() => fileRef.current?.click()}>Restaurar…</button></div>
      </div>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void importBackup(e.target.files?.[0])} />
      <div className="section-title">Retenção de dados</div>
      <div className="card">
        <Field label="Excluir internações encerradas após" hint="Aplica-se automaticamente a cada desbloqueio. 0 = manter.">
          <select className="select" value={s.retentionDays} onChange={(e) => store.updateSettings({ retentionDays: +e.target.value })}>
            {[0, 7, 15, 30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d ? `${d} dias` : 'Não excluir automaticamente'}</option>)}
          </select>
        </Field>
        <button className="btn block" onClick={() => { const n = store.applyRetention(); toast(`${n} internação(ões) excluída(s)`); }}>Aplicar agora</button>
      </div>
      <div className="section-title">Zona de risco</div>
      <button className="btn danger block" onClick={() => void wipe()}><Icon name="trash" size={18} /> Apagar todos os dados deste ambiente</button>
      <p className="tiny faint">LGPD: use apenas dados necessários à assistência, conforme as políticas da instituição. O Ronda é auxiliar e não substitui o prontuário oficial.</p>
    </div>
  );
}

export function TextSettings() {
  const store = useStore();
  const s = store.settings;
  const [abbr, setAbbr] = useState(s.abbreviations.map((a) => `${a.from} = ${a.to}`).join('\n'));
  const [aliases, setAliases] = useState(s.labAliases.map((a) => `${a.pattern} = ${a.code}`).join('\n'));
  const [med, setMed] = useState((s.medAbbrev ?? []).map((a) => `${a.abbr} = ${a.meaning} [${a.cat}]`).join('\n'));
  const [fixes, setFixes] = useState((s.ocrFixes ?? []).map((f) => `${f.from} = ${f.to}`).join('\n'));
  const [q, setQ] = useState('');
  const { toast } = useApp();
  const parseMed = (t: string) => t.split('\n').map((l) => l.match(/^\s*([^=]+?)\s*=\s*(.+?)\s*(?:\[(\w+)\])?\s*$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ abbr: m[1].toUpperCase(), meaning: m[2], cat: ((m[3] && m[3] in ABBREV_CAT_LABEL) ? m[3] : 'geral') as AbbrevCat }));
  const found = q.trim() ? [...glossary(parseMed(med)).values()].filter((a) => `${a.abbr} ${a.meaning}`.toUpperCase().includes(q.trim().toUpperCase())).slice(0, 30) : [];
  const parse = (t: string) => t.split('\n').map((l) => l.split('=')).filter((p) => p.length === 2 && p[0].trim() && p[1].trim()).map(([a, b]) => [a.trim(), b.trim()] as const);
  return (
    <div className="screen with-nav">
      <NavBar title="Texto e exames" right={<button className="navbtn bold" onClick={() => { store.updateSettings({ abbreviations: parse(abbr).map(([from, to]) => ({ from, to })), labAliases: parse(aliases).map(([pattern, code]) => ({ pattern, code: code.toUpperCase() })), medAbbrev: parseMed(med), ocrFixes: parse(fixes).map(([from, to]) => ({ from, to })) }); toast('Salvo'); }}>Salvar</button>} />
      <div className="list">
        <div className="row"><div className="grow">Evolução em letras maiúsculas</div><Toggle label="Maiúsculas" checked={s.uppercaseEvolution} onChange={(v) => store.updateSettings({ uppercaseEvolution: v })} /></div>
      </div>
      <Field label="Abreviações médicas (texto = abreviação)" hint="Aplicadas ao tocar em “Corrigir e abreviar” na evolução.">
        <textarea className="textarea mono" rows={8} value={abbr} onChange={(e) => setAbbr(e.target.value)} />
      </Field>
      <Field label="Apelidos de exames (nome no laudo = código)" hint={`Ex.: “HEMOGLOBINA (HB) = HB”, “PROCALCITONINA = PCT”. Códigos conhecidos: ${LAB_DEFS.slice(0, 40).map((d) => d.code).join(', ')}…`}>
        <textarea className="textarea mono" rows={6} value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </Field>
      <div className="section-title">Dispositivos: reavaliar retirada a partir do dia</div>
      <p className="tiny muted" style={{ margin: '0 4px 6px' }}>Instalação = D0. Passado o dia, o dispositivo ganha a etiqueta "reavaliar retirada" (prontuário, lista da visita, "o que mudou" e passagem de plantão). É só um lembrete; 0 desliga.</p>
      <div className="list">
        {(Object.keys(DEFAULT_DEVICE_REVIEW) as DeviceType[]).filter((t) => t !== 'outro').map((t) => (
          <div key={t} className="row">
            <div className="grow">{DEVICE_TYPE_LABEL[t]}</div>
            <input className="input" type="number" min={0} max={365} inputMode="numeric" style={{ width: 80 }} aria-label={`Dias ${DEVICE_TYPE_LABEL[t]}`} value={s.deviceReview?.[t] ?? DEFAULT_DEVICE_REVIEW[t]} onChange={(e) => store.updateSettings({ deviceReview: { ...s.deviceReview, [t]: Math.max(0, Math.min(365, +e.target.value || 0)) } })} />
          </div>
        ))}
      </div>
      <div className="section-title">Glossário de siglas (leitura das importações)</div>
      <p className="tiny muted" style={{ margin: '0 4px 6px' }}>{BUILTIN_ABBREV.length} siglas de cirurgia geral já embutidas. As ensinadas pela equipe (na conferência das importações ou aqui) somam-se a elas; tipo <b>atb</b> e <b>imagem</b> passam a ser reconhecidos como antibiótico e exame de imagem.</p>
      <Field label="Consultar"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ex.: SVD, ENOXA, CPRE" /></Field>
      {found.length > 0 && <div className="card small">{found.map((a) => <div key={a.abbr}><b>{a.abbr}</b> – {a.meaning} <span className="muted">· {ABBREV_CAT_LABEL[a.cat]}{a.custom ? ' · equipe' : ''}</span></div>)}</div>}
      <Field label="Siglas da equipe (SIGLA = significado [tipo])" hint={`Tipos: ${Object.keys(ABBREV_CAT_LABEL).join(', ')}. Ex.: “HCTZ = hidroclorotiazida [med]”.`}>
        <textarea className="textarea mono" rows={6} value={med} onChange={(e) => setMed(e.target.value)} />
      </Field>
      <Field label="Correções de leitura aprendidas (lido = correto)" hint="O Ronda aprende quando você corrige uma palavra lida da foto na conferência e aplica nas próximas fotos. Apague a linha para esquecer.">
        <textarea className="textarea mono" rows={5} value={fixes} onChange={(e) => setFixes(e.target.value)} />
      </Field>
    </div>
  );
}

/** Vários usuários com senha própria, acessando os mesmos dados deste aparelho. */
function UsersSettings() {
  const store = useStore();
  const { toast, ask } = useApp();
  const vault = store.vault!;
  const [, refresh] = useState(0);
  const users = vault.users;
  const me = vault.currentUser;
  const [form, setForm] = useState<null | { mode: 'add' } | { mode: 'reset'; user: string } | { mode: 'own' }>(null);
  const [name, setName] = useState('');
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [conf, setConf] = useState('');
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const open = (f: typeof form) => { setForm(f); setName(''); setUser(''); setPw(''); setConf(''); setCur(''); };
  const [permOf, setPermOf] = useState<string | null>(null);
  const [permDraft, setPermDraft] = useState<Perms>({});
  const [permPin, setPermPin] = useState('');
  const savePerms = async () => {
    if (!permOf) return;
    setBusy(true);
    try {
      await vault.setUserPerms(permPin, permOf, cleanPerms(permDraft));
      store.log('Permissões alteradas', `${permOf}: ${permsSummary(permDraft)}`);
      toast(`Permissões de ${permOf} salvas`); setPermOf(null); setPermPin(''); refresh((n) => n + 1);
    } catch (err) { toast(err instanceof WrongPinError ? 'PIN incorreto' : err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!form) return;
    const e = (form.mode === 'add' ? validateUser(user) : null) ?? validatePassword(pw) ?? (pw !== conf ? 'As senhas não conferem.' : null);
    if (e) { toast(e); return; }
    setBusy(true);
    try {
      if (form.mode === 'add') {
        await vault.addUser(cur, user, pw, name);
        store.log('Usuário adicionado', user.trim().toLowerCase());
        toast(`Usuário ${user.trim().toLowerCase()} adicionado`);
      } else if (form.mode === 'reset') {
        await vault.resetUserPassword(cur, form.user, pw);
        store.log('Senha redefinida', form.user);
        toast(`Senha de ${form.user} redefinida`);
      } else {
        await vault.changeOwnPassword(me!, cur, pw);
        store.log('Senha alterada');
        toast('Sua senha foi alterada');
      }
      open(null); refresh((n) => n + 1);
    } catch (err) {
      toast(err instanceof WrongPinError ? (form.mode === 'own' ? 'Senha atual incorreta' : 'PIN incorreto') : err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  };

  const remove = async (u: string) => {
    const ok = await ask(`Remover o usuário ${u}?`, [{ label: 'Remover usuário', value: true, danger: true }], 'Os dados continuam no aparelho; apenas este acesso deixa de funcionar.');
    if (!ok) return;
    await vault.removeUser(u);
    store.log('Usuário removido', u);
    if (!vault.users.length) localStorage.setItem('ronda.login', 'pin');
    toast('Usuário removido'); refresh((n) => n + 1);
  };

  return (
    <>
      <div className="section-title">Usuários ({users.length})</div>
      <div className="list">
        {users.map((u) => (
          <div key={u.user} className="row">
            <Icon name="user" />
            <div className="grow">
              <b>{u.name || u.user}</b>{u.user === me && <span className="tag green" style={{ marginLeft: 6 }}>você</span>}
              <div className="small muted">{u.name ? `${u.user} · ` : ''}{u.createdAt ? `desde ${fmtBR(u.createdAt.slice(0, 10))}` : ''} · {permsSummary(u.perms)}</div>
            </div>
            {u.user === me
              ? <button className="btn sm" onClick={() => open({ mode: 'own' })}>Trocar senha</button>
              : <button className="btn sm" onClick={() => open({ mode: 'reset', user: u.user })}>Redefinir</button>}
            {u.user !== me && <button className="btn sm" onClick={() => { setPermDraft(u.perms ?? {}); setPermPin(''); setPermOf(u.user); }}>Permissões</button>}
            <button className="btn sm danger" aria-label={`Remover ${u.user}`} onClick={() => void remove(u.user)}><Icon name="trash" size={15} /></button>
          </div>
        ))}
        {!users.length && <div className="row"><div className="small muted">Nenhum usuário. O PIN numérico continua funcionando como hoje; adicione usuários para que cada pessoa entre com o próprio usuário e senha.</div></div>}
        <button className="row" onClick={() => open({ mode: 'add' })}><Icon name="plus" /><div className="grow" style={{ color: 'var(--accent)', fontWeight: 600 }}>Adicionar usuário</div></button>
      </div>
      <p className="tiny faint" style={{ margin: '4px 4px 0' }}>Todos os usuários acessam os mesmos pacientes deste aparelho e ambiente. O registro de auditoria mostra quem fez cada alteração. Senhas não são guardadas: cada uma apenas protege uma cópia da chave do cofre.</p>
      {permOf && (
        <Sheet title={`Permissões · ${permOf}`} onClose={() => setPermOf(null)} right={<button className="navbtn bold" disabled={busy || !permPin} onClick={() => void savePerms()}>Salvar</button>}>
          <p className="small muted" style={{ marginTop: 0 }}>Desligue o que este usuário <b>não</b> pode fazer neste aparelho. Quem entra com o PIN pode tudo.</p>
          <PermsEditor value={permDraft} onChange={setPermDraft} />
          <Field label="PIN ou senha do cofre (para autorizar)"><input className="input" type="password" aria-label="PIN para autorizar permissões" autoComplete="off" value={permPin} onChange={(e) => setPermPin(e.target.value)} /></Field>
          <button className="btn primary block" disabled={busy || !permPin} onClick={() => void savePerms()}>{busy ? 'Salvando…' : 'Salvar permissões'}</button>
        </Sheet>
      )}
      {form && (
        <Sheet title={form.mode === 'add' ? 'Novo usuário' : form.mode === 'reset' ? `Redefinir senha · ${form.user}` : 'Trocar minha senha'} onClose={() => open(null)} right={<button className="navbtn bold" disabled={busy} onClick={() => void submit()}>Salvar</button>}>
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="col" style={{ gap: 8 }}>
            {form.mode === 'add' && (
              <>
                <Field label="Nome (opcional)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Dra. Ana – R2" /></Field>
                <Field label="Usuário"><input className="input" aria-label="Novo usuário" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} /></Field>
              </>
            )}
            <div className="grid2">
              <Field label={form.mode === 'add' ? 'Senha' : 'Nova senha'}><input className="input" type="password" aria-label="Nova senha" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
              <Field label="Confirmar senha"><input className="input" type="password" aria-label="Confirmar senha" autoComplete="new-password" value={conf} onChange={(e) => setConf(e.target.value)} /></Field>
            </div>
            <Field label={form.mode === 'own' ? 'Senha atual' : 'PIN ou senha do cofre (para autorizar)'}>
              <input className="input" type="password" aria-label={form.mode === 'own' ? 'Senha atual' : 'PIN para autorizar'} autoComplete={form.mode === 'own' ? 'current-password' : 'off'} value={cur} onChange={(e) => setCur(e.target.value)} />
            </Field>
            <div className="tiny faint">Senha com no mínimo 8 caracteres, letras e números.</div>
            <button type="submit" className="btn primary block" disabled={busy || !pw || !conf || !cur || (form.mode === 'add' && !user.trim())}>{busy ? 'Salvando…' : form.mode === 'add' ? 'Adicionar usuário' : 'Salvar senha'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
