import { PrescriptionTab } from './Prescription';
import { StatusCard, StatusIcons } from '../components/Status';
import { OutputsHistoryPanel, OutputsTab } from './Outputs';
import { LabCurves } from './Charts';
import { outputsSummary } from '../../core/outputsSummary';
import { formatVitals } from '../../core/prontuario';
import { useState } from 'react';
import type { Admission, AdmissionStatus } from '../../core/types';
import { OUTCOME_LABEL } from '../../core/types';
import { ChangesBlock } from '../components/ChangesBlock';
import { useApp, useStore, type PatientTab } from '../ctx';
import { NavBar, Segmented, Sheet, Empty, Field } from '../components/ui';
import { Icon } from '../components/Icon';
import { TaskList } from '../components/TaskList';
import { LabLine } from '../components/Labs';
import { baseBedKey, bedDisplay, bedHasOwnLetter, bedKeyOf, bedLabel, identifyBed, splitBedKey } from '../../core/beds';
import { LetterChips } from './PatientForm';
import { taskCounts } from '../../core/tasks';
import { abnormality, currentLabs } from '../../core/labs/format';
import { ageFrom, daysBetween, dihDay, fmtBR, fmtDateTime, poDay, poLabel } from '../../core/util';
import { antibioticLines, deviceLines, procedureLines, lastConduct } from '../../core/evolution';
import { RecordTab } from './PatientRecord';
import { EvolutionTab, LabsTab, ImagingTab, SurgeryTab, PatientHistoryTab } from './PatientTabs';
import { PatientSearch } from './PatientSearch';
import { tap } from '../../services/haptics';

export function PatientScreen({ id, initialTab }: { id: string; initialTab?: PatientTab }) {
  const store = useStore();
  const { replace, visitDate, ask, toast, pop, push } = useApp();
  const [tab, setTab] = useState<PatientTab>(initialTab ?? (sessionStorage.getItem('ronda.ptab') as PatientTab) ?? 'geral');
  const [searching, setSearching] = useState(false);
  const [moving, setMoving] = useState(false);
  const a = store.admissions.get(id);
  if (!a) return <div className="screen with-nav"><NavBar title="Paciente" /><Empty>Registro não encontrado.</Empty></div>;
  const p = store.patientOf(a);
  const list = store.activeAdmissions();
  const idx = list.findIndex((x) => x.id === id);
  const prev = idx > 0 ? list[idx - 1] : undefined;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : undefined;
  const changeTab = (t: PatientTab) => { setTab(t); sessionStorage.setItem('ronda.ptab', t); };
  const go = (x?: Admission) => { if (x) { tap(); replace({ r: 'patient', id: x.id, tab }); } };

  const more = async () => {
    const v = await ask('Ações', [
      { label: 'Editar cadastro', value: 'edit' },
      { label: 'Importar prontuário (MeV)', value: 'import' },
      { label: 'Nova evolução', value: 'evo' },
      ...(store.can('bedChange') ? [{ label: 'Mudar de leito / transferir', value: 'move' }] : []),
      { label: a.visitedDates.includes(visitDate) ? 'Desmarcar visitado' : 'Marcar como visitado', value: 'visited' },
      ...(!store.can('outcome') ? [] : a.status === 'active' ? [
        { label: 'Registrar alta', value: 'discharged' },
        { label: 'Transferência externa', value: 'transferred_out' },
        { label: 'Óbito', value: 'death' },
        { label: 'Saída / evasão', value: 'left' },
      ] : [{ label: 'Reabrir internação', value: 'reopen' }]),
    ] as { label: string; value: string; danger?: boolean }[]);
    if (!v) return;
    if (v === 'edit') push({ r: 'patientForm', id });
    else if (v === 'import') push({ r: 'importRecord', id });
    else if (v === 'evo') push({ r: 'evolution', id });
    else if (v === 'move') setMoving(true);
    else if (v === 'visited') store.markVisited(id, visitDate, !a.visitedDates.includes(visitDate));
    else if (v === 'reopen') store.setOutcome(id, 'active');
    else {
      const ok = await ask(`Confirmar ${OUTCOME_LABEL[v as AdmissionStatus].toLowerCase()}?`, [{ label: 'Confirmar', value: true, danger: true }], 'O paciente sai da lista de visita ativa e vai para o Histórico. Os dados são preservados.');
      if (!ok) return;
      store.setOutcome(id, v as AdmissionStatus);
      toast(`${OUTCOME_LABEL[v as AdmissionStatus]} registrada`, () => store.setOutcome(id, 'active'));
      pop();
    }
  };

  return (
    <div className="screen with-nav">
      <NavBar
        back={a.status === 'active' ? 'Visita' : 'Voltar'}
        title={bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}
        right={<>
          <button className="navbtn" style={{ minWidth: 36 }} onClick={() => go(prev)} disabled={!prev} aria-label="Paciente anterior"><Icon name="chevL" /></button>
          <button className="navbtn" style={{ minWidth: 36 }} onClick={() => go(next)} disabled={!next} aria-label="Próximo paciente"><Icon name="chevR" /></button>
          <button className="navbtn" style={{ minWidth: 36 }} onClick={() => setSearching(true)} aria-label="Buscar neste paciente"><Icon name="search" /></button>
          <button className="navbtn" style={{ minWidth: 36 }} onClick={() => void more()} aria-label="Mais ações"><Icon name="more" /></button>
        </>}
      />
      <PatientHeader a={a} />
      {a.status === 'active' && <ChangesBlock a={a} />}
      <Segmented<PatientTab>
        value={tab}
        onChange={changeTab}
        options={[
          { value: 'geral', label: 'Visão geral' },
          { value: 'prontuario', label: 'Prontuário' },
          { value: 'evolucao', label: 'Evolução' },
          { value: 'debitos', label: 'Débitos' },
          { value: 'labs', label: 'Exames', badge: store.inbox.filter((i) => i.admissionId === id).reduce((n, i) => n + i.results.length, 0) },
          { value: 'imagem', label: 'Imagem' },
          { value: 'prescricao', label: 'Prescrição' },
          { value: 'cirurgia', label: 'Cirúrgico' },
          { value: 'historico', label: 'Histórico' },
          { value: 'pendencias', label: 'Pendências', badge: taskCounts(a.tasks).pending + taskCounts(a.tasks).requested },
        ]}
      />
      {tab === 'geral' && <Overview a={a} onTab={changeTab} />}
      {tab === 'prontuario' && <RecordTab a={a} onSearch={() => setSearching(true)} />}
      {tab === 'evolucao' && <EvolutionTab a={a} />}
      {tab === 'debitos' && <OutputsTab a={a} />}
      {tab === 'labs' && <LabsTab a={a} />}
      {tab === 'imagem' && <ImagingTab a={a} />}
      {tab === 'prescricao' && <PrescriptionTab a={a} />}
      {tab === 'cirurgia' && <SurgeryTab a={a} />}
      {tab === 'historico' && <PatientHistoryTab a={a} />}
      {tab === 'pendencias' && <TaskList admissionId={a.id} showDone />}
      {a.status === 'active' && (
        <div className="flex" style={{ justifyContent: 'space-between', marginTop: 14 }}>
          <button className="btn" disabled={!prev} onClick={() => go(prev)}><Icon name="chevL" size={18} /> Anterior</button>
          <button className={`btn ${a.visitedDates.includes(visitDate) ? '' : 'primary'}`} onClick={() => { store.markVisited(id, visitDate, !a.visitedDates.includes(visitDate)); tap('success'); }}>
            <Icon name="check" size={18} /> {a.visitedDates.includes(visitDate) ? 'Visitado' : 'Marcar visitado'}
          </button>
          <button className="btn" disabled={!next} onClick={() => go(next)}>Próximo <Icon name="chevR" size={18} /></button>
        </div>
      )}
      {searching && <PatientSearch a={a} onClose={() => setSearching(false)} onGo={(t) => { changeTab(t); setSearching(false); }} />}
      {moving && <MoveBed a={a} onClose={() => setMoving(false)} />}
      <p className="tiny faint" style={{ textAlign: 'center', marginTop: 12 }}>Paciente: {p.name} · atualizado {fmtDateTime(a.updatedAt)}</p>
    </div>
  );
}

export function PatientHeader({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const p = store.patientOf(a);
  const s = store.settings;
  const age = ageFrom(p.birthDate, visitDate, p.age);
  const dih = dihDay(a.admitDate, visitDate, s.dihCountsAdmissionDayAs);
  const pos = a.procedures.filter((x) => x.status === 'realizado' && x.date).sort((x, y) => (x.date! < y.date! ? 1 : -1));
  const po = pos[0] ? poDay(pos[0].date, visitDate) : undefined;
  const c = taskCounts(a.tasks);
  const labs = store.labsOf(a.id);
  const cur = currentLabs(labs, visitDate);
  const crit = cur.results.filter((r) => abnormality(r) === 'critical');
  const sector = a.bedKey ? s.sectors.find((x) => x.id === splitBedKey(a.bedKey!).sectorId)?.name : undefined;
  return (
    <div className="pt-header">
      <div className="flex between" style={{ alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <div className="name"><StatusIcons a={a} />{p.name}</div>
          <div className="muted small">
            {[age !== undefined ? `${age} anos` : 'Idade não informada', p.sex === 'M' ? 'Masc.' : p.sex === 'F' ? 'Fem.' : '', sector, a.bedKey ? bedDisplay(a.bedKey) : a.bedRaw].filter(Boolean).join(' · ')}
          </div>
        </div>
        {a.status !== 'active' && <span className="tag red">{OUTCOME_LABEL[a.status]}</span>}
      </div>
      <div className="meta">
        {dih !== undefined ? <span className="tag blue">{dih}º DIH</span> : <span className="tag orange">DIH: data não confirmada</span>}
        {po !== undefined && <span className="tag purple">{poLabel(po)}</span>}
        {(c.pending + c.requested) > 0 && <span className="tag orange">{c.pending + c.requested} pendência(s)</span>}
        {crit.length > 0 && <span className="tag red">⚠ {crit.map((r) => `${r.code} ${r.display}`).join(', ')}</span>}
        {a.clinical.allergies && !/^\s*(nega|nkda|sem|não|nao)/i.test(a.clinical.allergies) && <span className="tag red">Alergia: {a.clinical.allergies}</span>}
        {a.expectedDischarge && <span className="tag green">Alta prevista {fmtBR(a.expectedDischarge)}</span>}
      </div>
      {a.clinical.diagnosisMain && <div style={{ marginTop: 6, fontWeight: 600 }}>{a.clinical.diagnosisMain}</div>}
    </div>
  );
}

function Overview({ a, onTab }: { a: Admission; onTab: (t: PatientTab) => void }) {
  const store = useStore();
  const { visitDate, push } = useApp();
  const labs = store.labsOf(a.id);
  const cur = currentLabs(labs, visitDate);
  const procs = procedureLines(a, visitDate, a.procedures.map((p) => p.id));
  const atb = antibioticLines(a, visitDate);
  const dev = deviceLines(a, visitDate);
  const flu = outputsSummary(a, visitDate);
  const cd = lastConduct(a);
  const c = a.clinical;
  const img = store.imagingOf(a.id)[0];
  return (
    <div>
      <StatusCard a={a} />
      <div className="card">
        <h3>Resumo clínico</h3>
        <dl className="kv">
          <dt>HD</dt><dd>{[c.diagnosisMain, c.diagnosesSecondary].filter(Boolean).join('\n') || <Empty>Não informado</Empty>}</dd>
          {c.complications && <><dt>Complicações</dt><dd>{c.complications}</dd></>}
          <dt>AP</dt><dd>{c.comorbidities || <Empty>Não informado</Empty>}</dd>
          <dt>Alergias</dt><dd>{c.allergies || <Empty>Não informado</Empty>}</dd>
          {c.meds && <><dt>MUC</dt><dd>{c.meds}</dd></>}
        </dl>
      </div>
      <div className="card">
        <button className="navbtn" style={{ width: '100%', textAlign: 'left', padding: 0, minHeight: 0, display: 'block', color: 'inherit' }} onClick={() => onTab('labs')}>
          <h3><Icon name="flask" size={15} /> Exames {cur.date ? (cur.isToday ? 'de hoje' : `– sem exames novos hoje; últimos de ${fmtBR(cur.date)}`) : ''}</h3>
          {cur.date ? <LabLine results={cur.results} date={cur.date} all={labs} /> : <Empty>Nenhum exame registrado.</Empty>}
        </button>
        {cur.date && <LabsHistoryPanel a={a} />}
      </div>
      {img && (
        <button className="card" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => onTab('imagem')}>
          <h3><Icon name="image" size={15} /> {img.title} {img.date ? `– ${fmtBR(img.date)}` : ''}</h3>
          <div className="small" style={{ display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{img.summary}</div>
          {img.link && <a className="btn sm primary" style={{ marginTop: 8 }} href={img.link} target="_blank" rel="noopener noreferrer"><Icon name="image" size={15} /> Abrir exame</a>}
        </button>
      )}
      <div className="grid2" style={{ gap: 10 }}>
        <button className="card" style={{ textAlign: 'left', border: 0, margin: 0 }} onClick={() => onTab('cirurgia')}>
          <h3><Icon name="scalpel" size={15} /> Cirurgia</h3>
          <div className="small pre">{procs.length ? procs.join('\n').replace(/^- /gm, '') : <Empty>Nenhum procedimento</Empty>}</div>
        </button>
        <button className="card" style={{ textAlign: 'left', border: 0, margin: 0 }} onClick={() => onTab('prontuario')}>
          <h3><Icon name="pill" size={15} /> ATB</h3>
          <div className="small pre">{atb.length ? atb.join('\n').replace(/^- /gm, '') : <Empty>Sem antibiótico</Empty>}</div>
        </button>
      </div>
      <div className="spacer" />
      {(flu.rows.length > 0 || dev.length > 0) && <OutputsOverview a={a} flu={flu} dev={dev} onTab={onTab} />}
      <LastEvolutionCard a={a} />
      <div className="card">
        <div className="flex between"><h3 style={{ margin: 0 }}>Última conduta</h3><button className="btn sm" onClick={() => onTab('prontuario')}>Nova</button></div>
        {cd ? <><div className="tiny faint" style={{ margin: '4px 0' }}>{fmtDateTime(cd.at)}{cd.date < visitDate ? ' · anterior à visita de hoje: revisar' : ''}</div><div className="pre small">{cd.text}</div></> : <Empty>Nenhuma conduta registrada.</Empty>}
      </div>
      <div className="section-title">Pendências</div>
      <TaskList admissionId={a.id} compact />
      <div className="flex wrap" style={{ marginTop: 6 }}>
        <button className="btn sm" onClick={() => push({ r: 'evolution', id: a.id })}><Icon name="edit" size={16} /> Evolução</button>
        <button className="btn sm" onClick={() => push({ r: 'importLabs', id: a.id })}><Icon name="flask" size={16} /> Importar exames</button>
        <button className="btn sm" onClick={() => push({ r: 'importRecord', id: a.id })}><Icon name="doc" size={16} /> Importar prontuário</button>
        <button className="btn sm" onClick={() => push({ r: 'charts', id: a.id })}><Icon name="chart" size={16} /> Curvas</button>
      </div>
      {a.admitDate && <p className="tiny faint">Internação em {fmtBR(a.admitDate)} ({daysBetween(a.admitDate, visitDate)} dia(s) até {fmtBR(visitDate)}).</p>}
    </div>
  );
}

function MoveBed({ a, onClose }: { a: Admission; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const [raw, setRaw] = useState('');
  const sectors = store.settings.sectors;
  const occupied = new Map(store.activeAdmissions().filter((x) => x.bedKey && x.id !== a.id).map((x) => [x.bedKey!, store.patientOf(x).name]));
  const move = (key: string | undefined, bedRaw?: string) => {
    const from = a.bedKey;
    store.moveBed(a.id, key, bedRaw);
    toast(`Leito alterado${occupied.has(key ?? '') ? ' (atenção: leito ocupado)' : ''}`, () => store.moveBed(a.id, from, a.bedRaw));
    onClose();
  };
  const match = raw ? identifyBed(raw, sectors) : undefined;
  const occBase = new Map([...occupied].map(([k, n]) => [baseBedKey(k), n]));
  const cur = a.bedKey ? splitBedKey(a.bedKey) : undefined;
  return (
    <Sheet title="Mudar de leito" onClose={onClose} full>
      <Field label="Digite o leito" hint={raw ? (match ? `Reconhecido: ${bedLabel(match.key, sectors)}` : 'Não reconhecido – será enviado para classificação manual') : 'Ex.: 514 B, Maca 4, 2323'}>
        <div className="flex">
          <input className="input" value={raw} onChange={(e) => setRaw(e.target.value)} autoFocus />
          <button className="btn primary" disabled={!raw.trim()} onClick={() => move(match?.key, match ? undefined : raw.trim())}>Mover</button>
        </div>
      </Field>
      {cur && !bedHasOwnLetter(cur.bed) && (
        <Field label={`Letra no leito ${cur.bed}`}>
          <LetterChips label={false} value={cur.letter} onChange={(l) => move(bedKeyOf(cur.sectorId, cur.bed, l))} />
        </Field>
      )}
      {sectors.map((s) => (
        <div key={s.id}>
          <div className="section-title">{s.name}</div>
          <div className="flex wrap" style={{ gap: 6 }}>
            {s.beds.map((b) => {
              const key = `${s.id}|${b}`;
              const occ = occBase.get(key);
              return (
                <button key={b} className={`chip ${a.bedKey && baseBedKey(a.bedKey) === key ? 'on' : occ ? 'orange' : ''}`} onClick={() => move(key)} title={occ ? `Ocupado: ${occ}` : 'Livre'}>
                  {b}{occ ? ' •' : ''}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p className="tiny faint">• leito ocupado por outro paciente (gera alerta de conflito).</p>
    </Sheet>
  );
}

function OutputsOverview({ a, flu, dev, onTab }: { a: Admission; flu: ReturnType<typeof outputsSummary>; dev: string[]; onTab: (t: PatientTab) => void }) {
  return (
    <div className="card">
      <div className="flex between" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Débitos, diurese e balanço</h3>
        {flu.missing > 0 && <span className="tag orange">{flu.missing} sem registro hoje</span>}
      </div>
      {flu.rows.length > 0 ? (
        <div className="small" style={{ marginTop: 4 }}>
          {flu.rows.map((r, i) => (
            <div key={i} style={{ padding: '4px 0', borderTop: i ? '0.5px solid var(--sep)' : undefined }}>
              <b>{r.label}:</b>{' '}
              {r.date ? (
                <>
                  <span style={{ color: r.isToday ? undefined : 'var(--text-2)' }}>{r.value}</span>
                  {r.delta !== undefined && r.delta !== 0 && <span className="tiny faint"> ({r.delta > 0 ? '+' : ''}{r.delta} mL)</span>}
                  {!r.isToday && <span className="tiny faint"> · último registro {fmtBR(r.date).slice(0, 5)}, sem registro hoje</span>}
                  {r.flag && <> <span className="tag orange">{r.flag}</span></>}
                </>
              ) : <span className="tiny faint">sem registro</span>}
            </div>
          ))}
        </div>
      ) : <div className="small" style={{ marginTop: 4 }}><Empty>Nenhum débito, diurese ou balanço registrado.</Empty></div>}
      {dev.length > 0 && <div className="tiny faint pre" style={{ marginTop: 6 }}>{dev.join('\n').replace(/^- /gm, '').replace(/ – DÉBITO .*$/gm, '')}</div>}
      <div style={{ marginTop: 8 }}><OutputsHistoryPanel a={a} /></div>
      <button className="btn sm" style={{ marginTop: 6 }} onClick={() => onTab('debitos')}><Icon name="edit" size={15} /> Registrar débitos</button>
    </div>
  );
}

/** Histórico e curva dos exames: abrem ao tocar, na própria visão geral. */
function LabsHistoryPanel({ a }: { a: Admission }) {
  const store = useStore();
  const [open, setOpen] = useState<'hist' | 'curva' | null>(null);
  const [all, setAll] = useState(false);
  const labs = store.labsOf(a.id);
  const dates = [...new Set(labs.map((r) => r.collectedDate))].sort().reverse();
  const list = all ? dates : dates.slice(0, 5);
  return (
    <div style={{ marginTop: 8 }}>
      <div className="flex wrap" style={{ gap: 6 }}>
        <button className={`btn sm ${open === 'hist' ? 'primary' : ''}`} aria-expanded={open === 'hist'} onClick={() => setOpen(open === 'hist' ? null : 'hist')}><Icon name="history" size={15} /> Histórico ({dates.length} coleta{dates.length > 1 ? 's' : ''})</button>
        <button className={`btn sm ${open === 'curva' ? 'primary' : ''}`} aria-expanded={open === 'curva'} onClick={() => setOpen(open === 'curva' ? null : 'curva')}><Icon name="chart" size={15} /> Curva</button>
      </div>
      {open === 'hist' && (
        <div style={{ marginTop: 6 }} aria-label="Histórico de exames">
          {list.map((d) => <div key={d} style={{ padding: '6px 0', borderTop: '0.5px solid var(--sep)' }}><LabLine results={labs} date={d} all={labs} /></div>)}
          {dates.length > 5 && <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setAll(!all)}>{all ? 'Mostrar só as 5 últimas' : `Ver todas (${dates.length})`}</button>}
        </div>
      )}
      {open === 'curva' && <div style={{ marginTop: 6 }}><LabCurves admissionId={a.id} inline /></div>}
    </div>
  );
}

/** Texto da evolução para leitura: a seção EVOLUÇÃO (importada) ou o texto completo. */
const evoBody = (e: Admission['evolutions'][number]) => (e.sections?.evolucao ?? e.text ?? '').trim();
const sameEvo = (x: string, y: string) => x.replace(/\s+/g, ' ').toUpperCase() === y.replace(/\s+/g, ' ').toUpperCase();

/** Sempre a evolução mais recente (mantém a visão geral atualizada) e o histórico de uma por dia. */
function LastEvolutionCard({ a }: { a: Admission }) {
  const { visitDate, push } = useApp();
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [all, setAll] = useState(false);
  // a última de cada dia (várias no mesmo dia: vale a mais recente)
  const byDay = new Map<string, Admission['evolutions'][number]>();
  for (const e of [...a.evolutions].filter((x) => evoBody(x)).sort((x, y) => (x.at < y.at ? -1 : 1))) byDay.set(e.date, e);
  const days = [...byDay.values()].sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : x.at < y.at ? 1 : -1)).filter((e) => e.date <= visitDate);
  const last = days[0];
  if (!last) return null;
  const vit = a.vitals.filter((v) => v.date === last.date).sort((x, y) => (x.at < y.at ? -1 : 1)).pop();
  const body = evoBody(last);
  const long = body.length > 420;
  const list = all ? days : days.slice(0, 7);
  return (
    <div className="card">
      <div className="flex between" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}><Icon name="edit" size={15} /> Última evolução · {fmtBR(last.date)}</h3>
        {last.date < visitDate && <span className="tag orange">sem evolução de {fmtBR(visitDate).slice(0, 5)}</span>}
        {last.status === 'draft' && <span className="tag">rascunho</span>}
      </div>
      {days[1] && sameEvo(body, evoBody(days[1])) && <div className="tiny faint" style={{ marginTop: 2 }}>Mesmo texto da evolução de {fmtBR(days[1].date).slice(0, 5)}.</div>}
      <div className="small pre" style={{ marginTop: 6 }}>{long && !full ? `${body.slice(0, 420)}…` : body}</div>
      {long && <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setFull(!full)}>{full ? 'Mostrar menos' : 'Ver evolução inteira'}</button>}
      {vit && <div className="tiny muted" style={{ marginTop: 4 }}>SSVV de {fmtBR(last.date).slice(0, 5)}: {formatVitals(vit)}</div>}
      <div className="flex wrap" style={{ gap: 6, marginTop: 8 }}>
        {days.length > 1 && <button className={`btn sm ${open ? 'primary' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="history" size={15} /> Histórico ({days.length} dias)</button>}
        <button className="btn sm" onClick={() => push({ r: 'evolution', id: a.id, evoId: last.id })}><Icon name="doc" size={15} /> Abrir</button>
      </div>
      {open && (
        <div style={{ marginTop: 8 }} aria-label="Histórico de evoluções">
          {list.map((e, i) => {
            const prevDay = list[i + 1] ?? days[days.indexOf(e) + 1];
            const same = prevDay && sameEvo(evoBody(e), evoBody(prevDay));
            return (
              <button key={e.id} className="row tappable" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 0', borderTop: '0.5px solid var(--sep)' }} onClick={() => push({ r: 'evolution', id: a.id, evoId: e.id })}>
                <div className="small"><b>{fmtBR(e.date)}</b>{e.date === visitDate ? ' (hoje)' : ''}{same ? <span className="tag" style={{ marginLeft: 6 }}>igual ao dia anterior</span> : null}{e.status === 'draft' ? <span className="tag" style={{ marginLeft: 6 }}>rascunho</span> : null}</div>
                <div className="small muted" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-line' }}>{evoBody(e)}</div>
              </button>
            );
          })}
          {days.length > 7 && <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setAll(!all)}>{all ? 'Mostrar só os 7 últimos dias' : `Ver todos (${days.length} dias)`}</button>}
        </div>
      )}
    </div>
  );
}
