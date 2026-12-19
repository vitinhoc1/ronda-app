import { PERM_LABEL } from '../core/perms';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LockScreen } from './Lock';
import { Store } from '../data/store';
import { seedDemo } from '../data/demo';
import type { Vault } from '../data/vault';
import { endSharedSession, startSync } from '../data/sync';
import { Ctx, type ActionItem, type AppCtx, type Route, type TabId, type ToastMsg } from './ctx';
import { Icon } from './components/Icon';
import { todayISO } from '../core/util';
import { setHaptics, tap } from '../services/haptics';
import { taskCounts } from '../core/tasks';
import { VisitHome } from './screens/VisitHome';
import { lazy, Suspense, type ComponentType } from 'react';
// Telas carregadas sob demanda: o pacote inicial fica menor e a lista da visita abre mais rápido.
function lz<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(() => load().then(m => ({ default: m[name] as unknown as ComponentType<any> })));
}
const loadPatient = () => import('./screens/Patient');
const loadPatientForm = () => import('./screens/PatientForm');
const loadEvolution = () => import('./screens/Evolution');
const loadImportList = () => import('./screens/ImportList');
const loadPrescription = () => import('./screens/Prescription');
const loadImportLabs = () => import('./screens/ImportLabs');
const loadVisit = () => import('./screens/VisitMode');
const PatientScreen = lz(loadPatient, 'PatientScreen');
const PatientForm = lz(loadPatientForm, 'PatientForm');
const ImportList = lz(loadImportList, 'ImportList');
const ImportLabs = lz(loadImportLabs, 'ImportLabs');
const ImportImaging = lz(() => import('./screens/ImportImaging'), 'ImportImaging');
const ImportPrescription = lz(loadPrescription, 'ImportPrescription');
const ImportRecord = lz(() => import('./screens/ImportRecord'), 'ImportRecord');
const EvolutionEditor = lz(loadEvolution, 'EvolutionEditor');
const VisitMode = lz(loadVisit, 'VisitMode');
const Handoff = lz(() => import('./screens/Handoff'), 'Handoff');
const ChartsScreen = lz(() => import('./screens/Charts'), 'ChartsScreen');
const TasksAll = lz(() => import('./screens/TasksAll'), 'TasksAll');
const ExamsScreen = lz(() => import('./screens/Exams'), 'ExamsScreen');
const loadHistory = () => import('./screens/History');
const HistoryScreen = lz(loadHistory, 'HistoryScreen');
const ArchivedAdmission = lz(loadHistory, 'ArchivedAdmission');
const AuditScreen = lz(loadHistory, 'AuditScreen');
const loadSettings = () => import('./screens/Settings');
const SettingsScreen = lz(loadSettings, 'SettingsScreen');
const SectorsSettings = lz(loadSettings, 'SectorsSettings');
const LabSettings = lz(loadSettings, 'LabSettings');
const SecuritySettings = lz(loadSettings, 'SecuritySettings');
const TextSettings = lz(loadSettings, 'TextSettings');
const SyncSettings = lz(() => import('./screens/SyncSettings'), 'SyncSettings');
const LogbookScreen = lz(() => import('./screens/Logbook'), 'LogbookScreen');
/** Enquanto a tela de PIN está aberta, baixa em segundo plano as telas mais usadas (abrem sem espera e funcionam offline). */
function prefetchCommon() {
  const run = () => { for (const f of [loadPatient, loadEvolution, loadPrescription, loadImportList, loadImportLabs, loadPatientForm, loadVisit]) void f().catch(() => undefined); };
  setTimeout(run, 150); // logo após a primeira pintura: a pessoa ainda vai digitar o PIN
}
import { Sheet } from './components/ui';
import { ReminderBanner, useReminders } from './components/Reminders';
import { useLabPolling } from './useLabPolling';

const ROOT: Record<TabId, Route> = {
  visita: { r: 'home' },
  pendencias: { r: 'tasksAll' },
  exames: { r: 'exams' },
  historico: { r: 'history' },
  ajustes: { r: 'settings' },
};

export function App() {
  useEffect(() => { prefetchCommon(); }, []);
  const [vault, setVault] = useState<Vault | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [lockNote, setLockNote] = useState<string | undefined>();

  const onUnlocked = useCallback(async (v: Vault, isNew: boolean) => {
    const s = new Store(v);
    await s.load();
    if (isNew && v.env === 'demo') { seedDemo(s); await s.flush(); }
    const purged = s.applyRetention();
    if (purged) s.log('Retenção aplicada', `${purged} internação(ões) excluída(s)`);
    s.log('Sessão iniciada');
    setHaptics(s.settings.haptics);
    setVault(v);
    setStore(s);
    startSync(v, s);
  }, []);

  const lock = useCallback(async () => {
    if (store && vault?.meta.shared) {
      // Computador compartilhado: envia tudo e apaga os dados deste computador
      store.log('Sessão encerrada (computador compartilhado)');
      const left = await endSharedSession(vault, store);
      // senhas salvas no navegador: ao sair, o próximo acesso exige escolher a conta (sem entrar sozinho)
      void navigator.credentials?.preventSilentAccess?.().catch(() => undefined);
      sessionStorage.removeItem('ronda.stacks');
      sessionStorage.removeItem('ronda.tab');
      setLockNote(left
        ? `Atenção: ${left} alteração(ões) ainda não foram enviadas (sem internet?). Elas ficaram guardadas, cifradas, neste computador. Entre pela nuvem de novo com internet para enviá-las; depois disso tudo é apagado.`
        : 'Sessão encerrada. Tudo foi enviado para a nuvem e os dados foram apagados deste computador.');
      setStore(null);
      setVault(null);
      return;
    }
    if (store) {
      store.log('Sessão bloqueada');
      await store.flush();
      // envia o que faltar (no máximo 5 s) antes de fechar
      if (store.syncEngine) await Promise.race([store.syncEngine.stop(), new Promise((r) => setTimeout(r, 5000))]);
    }
    vault?.close();
    setStore(null);
    setVault(null);
  }, [store, vault]);

  if (!store || !vault) return <LockScreen note={lockNote} onUnlocked={(v, n) => { setLockNote(undefined); void onUnlocked(v, n); }} />;
  return <Shell store={store} env={vault.env} onLock={() => void lock()} />;
}

function Shell({ store, env, onLock }: { store: Store; env: 'demo' | 'prod'; onLock: () => void }) {
  const [tab, setTabState] = useState<TabId>(() => (sessionStorage.getItem('ronda.tab') as TabId) || 'visita');
  const [stacks, setStacks] = useState<Record<TabId, Route[]>>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('ronda.stacks') ?? 'null');
      if (saved) return saved;
    } catch { /* ignora */ }
    return { visita: [ROOT.visita], pendencias: [ROOT.pendencias], exames: [ROOT.exames], historico: [ROOT.historico], ajustes: [ROOT.ajustes] };
  });
  const [visitDate, setVisitDate] = useState(todayISO());
  const [toastMsg, setToast] = useState<ToastMsg | null>(null);
  const [asking, setAsking] = useState<{ title: string; message?: string; actions: ActionItem<unknown>[]; resolve: (v: unknown) => void } | null>(null);
  const [, force] = useState(0);

  useEffect(() => store.subscribe(() => force((n) => n + 1)), [store]);
  useEffect(() => { sessionStorage.setItem('ronda.stacks', JSON.stringify(stacks)); sessionStorage.setItem('ronda.tab', tab); }, [stacks, tab]);

  // Tema
  useEffect(() => {
    const apply = () => {
      const t = store.settings.theme;
      const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [store, store.settings.theme]);

  // Bloqueio automático por inatividade e ao sair do app
  useEffect(() => {
    let last = Date.now();
    let hiddenAt = 0;
    const bump = () => { last = Date.now(); };
    const limit = () => store.settings.autoLockMin * 60_000;
    const iv = setInterval(() => { if (Date.now() - last > limit()) onLock(); }, 15_000);
    const vis = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); void store.flush(); }
      // computador compartilhado: trocar de aba (ex.: sistema do hospital) não encerra antes do tempo de inatividade
      else if (hiddenAt && Date.now() - hiddenAt > (store.vault?.meta.shared ? limit() : Math.min(limit(), 60_000))) onLock();
    };
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('pagehide', () => void store.flush());
    // Avisa antes de fechar a aba se houver alteração ainda não enviada à nuvem
    const beforeUnload = (e: BeforeUnloadEvent) => {
      void store.flush();
      if ((store.syncEngine?.pendingCount() ?? 0) > 0) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      clearInterval(iv);
      evs.forEach((e) => window.removeEventListener(e, bump, { capture: true }));
      document.removeEventListener('visibilitychange', vis);
    };
  }, [store, onLock]);

  // Na virada do dia, acompanha "hoje" (se o usuário estava no dia atual)
  const lastToday = useRef(todayISO());
  useEffect(() => {
    // depois das 23:59 a visita passa para o novo dia: os símbolos diários (✅ 💊 🧪…) ficam só no dia em que foram marcados
    const roll = () => {
      const t = todayISO();
      if (t !== lastToday.current) { const prev = lastToday.current; setVisitDate((d) => (d === prev ? t : d)); lastToday.current = t; }
    };
    const iv = setInterval(roll, 30_000);
    // celular: o app parado em segundo plano não conta o tempo; confere ao voltar para a tela
    const vis = () => { if (document.visibilityState === 'visible') roll(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('focus', roll);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); window.removeEventListener('focus', roll); };
  }, []);

  const route = stacks[tab][stacks[tab].length - 1];
  const toast = useCallback((text: string, undo?: () => void) => setToast({ id: Date.now(), text, undo }), []);
  useEffect(() => { store.onDenied = (k) => toast(`Sem permissão: ${PERM_LABEL[k].toLowerCase()}. Peça a quem administra os usuários.`); return () => { store.onDenied = undefined; }; }, [store, toast]);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToast(null), toastMsg.undo ? 5000 : 2200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const ctx: AppCtx = useMemo(() => ({
    store, env, visitDate, setVisitDate, route, tab,
    setTab: (t) => {
      tap();
      if (t === tab) setStacks((s) => ({ ...s, [t]: [ROOT[t]] }));
      setTabState(t);
    },
    push: (r) => setStacks((s) => ({ ...s, [tab]: [...s[tab], r] })),
    pop: () => setStacks((s) => ({ ...s, [tab]: s[tab].length > 1 ? s[tab].slice(0, -1) : s[tab] })),
    replace: (r) => setStacks((s) => ({ ...s, [tab]: [...s[tab].slice(0, -1), r] })),
    toast,
    ask: <T,>(title: string, actions: ActionItem<T>[], message?: string) => new Promise<T | undefined>((resolve) => setAsking({ title, message, actions: actions as ActionItem<unknown>[], resolve: resolve as (v: unknown) => void })),
    lock: onLock,
  }), [store, env, visitDate, route, tab, toast, onLock]);

  useLabPolling(store, env, toast);
  const [reminders, setReminders] = useReminders(store);

  const active = store.activeAdmissions();
  const openTaskCount = active.reduce((n, a) => { const c = taskCounts(a.tasks); return n + c.pending + c.requested; }, 0);

  return (
    <Ctx.Provider value={ctx}>
      {env === 'demo' && <div className="demo-banner" title="Ambiente de demonstração" />}
      <div className="app">
        <div className="screen-host" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }} key={`${tab}-${stacks[tab].length}-${route.r}`}>
          <Suspense fallback={<div className="screen-loading" role="status">Carregando…</div>}>
            {renderRoute(route)}
          </Suspense>
        </div>
        <nav className="tabbar" aria-label="Navegação principal">
          {([
            ['visita', 'Visita', 'pulse', 0],
            ['pendencias', 'Pendências', 'tasks', openTaskCount],
            ['exames', 'Exames', 'flask', 0],
            ['historico', 'Histórico', 'history', 0],
            ['ajustes', 'Ajustes', 'gear', 0],
          ] as [TabId, string, string, number][]).map(([id, label, icon, badge]) => (
            <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => ctx.setTab(id)} aria-current={tab === id ? 'page' : undefined}>
              <Icon name={icon} size={23} />
              {label}
              {badge > 0 && <span className="badge orange">{badge > 99 ? '99+' : badge}</span>}
            </button>
          ))}
        </nav>
      </div>
      <ReminderBanner items={reminders} onClose={setReminders} onOpen={(it) => { setTabState('visita'); setStacks((st) => ({ ...st, visita: [ROOT.visita, { r: 'patient', id: it.admId, tab: 'pendencias' }] })); }} />
      {toastMsg && (
        <div className="toast" role="status" key={toastMsg.id}>
          <span>{toastMsg.text}</span>
          {toastMsg.undo && <button onClick={() => { toastMsg.undo!(); setToast(null); }}>Desfazer</button>}
        </div>
      )}
      {asking && (
        <Sheet title={asking.title} onClose={() => { asking.resolve(undefined); setAsking(null); }}>
          {asking.message && <p className="muted small" style={{ marginTop: 0 }}>{asking.message}</p>}
          <div className="list actionsheet">
            {asking.actions.map((a, i) => (
              <button key={i} className="row" style={{ color: a.danger ? 'var(--red)' : undefined }} onClick={() => { asking.resolve(a.value); setAsking(null); }}>{a.label}</button>
            ))}
          </div>
        </Sheet>
      )}
    </Ctx.Provider>
  );
}

function renderRoute(r: Route) {
  switch (r.r) {
    case 'home': return <VisitHome />;
    case 'patient': return <PatientScreen id={r.id} initialTab={r.tab} />;
    case 'patientForm': return <PatientForm id={r.id} />;
    case 'importList': return <ImportList />;
    case 'importLabs': return <ImportLabs admissionId={r.id} integration={r.integration} />;
    case 'importImaging': return <ImportImaging admissionId={r.id} />;
    case 'importPrescription': return <ImportPrescription admissionId={r.id} mergeInto={r.mergeInto} />;
    case 'importRecord': return <ImportRecord admissionId={r.id} />;
    case 'evolution': return <EvolutionEditor admissionId={r.id} evoId={r.evoId} />;
    case 'visit': return <VisitMode />;
    case 'handoff': return <Handoff />;
    case 'charts': return <ChartsScreen admissionId={r.id} codes={r.codes} />;
    case 'tasksAll': return <TasksAll />;
    case 'exams': return <ExamsScreen />;
    case 'history': return <HistoryScreen />;
    case 'archived': return <ArchivedAdmission id={r.id} />;
    case 'audit': return <AuditScreen />;
    case 'logbook': return <LogbookScreen />;
    case 'settings': return <SettingsScreen />;
    case 'sectors': return <SectorsSettings />;
    case 'labSettings': return <LabSettings />;
    case 'security': return <SecuritySettings />;
    case 'sync': return <SyncSettings />;
    case 'textSettings': return <TextSettings />;
  }
}
