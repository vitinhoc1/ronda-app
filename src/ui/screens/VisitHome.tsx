import { deltaAlerts } from '../../core/labs/delta';
import { devicesToReview } from '../../core/devices';
import { useMemo, useState } from 'react';
import { StatusIcons } from '../components/Status';
import { useApp, useStore } from '../ctx';
import { Icon, Logo } from '../components/Icon';
import { baseBedKey, bedConflicts, bedDisplay, bedKeyOf, splitBedKey } from '../../core/beds';
import { taskCounts } from '../../core/tasks';
import { abnormality } from '../../core/labs/format';
import { addDays, ageFrom, dihDay, fmtBR, norm, poDay, poLabel, todayISO, toISODate } from '../../core/util';
import type { Admission } from '../../core/types';
import { tap } from '../../services/haptics';
import { fetchAll } from '../useLabPolling';

type Filter = 'todos' | 'pend' | 'crit' | 'alta' | 'cir' | 'naovis';

export function VisitHome() {
  const store = useStore();
  const { push, visitDate, setVisitDate, env, lock, toast, ask } = useApp();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  const s = store.settings;
  const active = store.activeAdmissions();
  const conflicts = bedConflicts(active);

  const info = useMemo(() => {
    const m = new Map<string, { crit: number; newLabs: number; abn: number; delta: string[] }>();
    for (const a of active) {
      const labs = store.labsOf(a.id);
      // novos = colhidos na data da visita, ou recebidos hoje com coleta do dia anterior (não conta histórico antigo importado)
      const yesterday = addDays(visitDate, -1);
      const today = labs.filter((l) => l.collectedDate === visitDate || (l.importedAt.slice(0, 10) === visitDate && l.collectedDate >= yesterday));
      m.set(a.id, {
        crit: today.filter((l) => abnormality(l) === 'critical').length,
        newLabs: today.length,
        abn: today.filter((l) => abnormality(l)).length,
        // variação brusca na coleta mais recente (de ontem para cá)
        delta: deltaAlerts(labs).filter((d) => d.cur.collectedDate >= yesterday).map((d) => d.text),
      });
    }
    return m;
  }, [active, store, visitDate]);

  const stats = useMemo(() => {
    let pend = 0, req = 0, done = 0, newLabs = 0, crit = 0, alta = 0, cir = 0, vis = 0;
    for (const a of active) {
      const c = taskCounts(a.tasks);
      pend += c.pending; req += c.requested;
      done += a.tasks.filter((t) => !t.deletedAt && t.state === 'done' && t.doneAt?.slice(0, 10) === visitDate).length;
      const i = info.get(a.id)!;
      newLabs += i.newLabs; crit += i.crit;
      if (a.expectedDischarge && a.expectedDischarge <= visitDate) alta++;
      if (a.awaitingSurgery || a.procedures.some((p) => p.status === 'programado')) cir++;
      if (a.visitedDates.includes(visitDate)) vis++;
    }
    return { pend, req, done, newLabs, crit, alta, cir, vis };
  }, [active, info, visitDate]);

  const matches = (a: Admission) => {
    const p = store.patientOf(a);
    if (q.trim()) {
      const n = norm(q);
      const hay = norm([p.name, a.bedKey ?? a.bedRaw ?? '', s.sectors.find((x) => x.id === a.bedKey?.split('|')[0])?.name ?? '', a.clinical.diagnosisMain ?? '', a.clinical.diagnosesSecondary ?? '', a.atendimento ?? '', p.prontuario ?? ''].join(' '));
      if (!hay.includes(n) && !hay.replace(/\s/g, '').includes(n.replace(/\s/g, ''))) return false;
    }
    const c = taskCounts(a.tasks);
    switch (filter) {
      case 'pend': return c.pending + c.requested > 0;
      case 'crit': return (info.get(a.id)?.crit ?? 0) > 0 || (info.get(a.id)?.delta.length ?? 0) > 0;
      case 'alta': return !!a.expectedDischarge && a.expectedDischarge <= visitDate;
      case 'cir': return !!a.awaitingSurgery || a.procedures.some((p) => p.status === 'programado');
      case 'naovis': return !a.visitedDates.includes(visitDate);
      default: return true;
    }
  };

  const shown = active.filter(matches);
  const bySector = new Map<string, Admission[]>();
  for (const a of shown) {
    const sid = a.bedKey ? splitBedKey(a.bedKey).sectorId : '__manual__';
    bySector.set(sid, [...(bySector.get(sid) ?? []), a]);
  }
  const toggleSector = (id: string) => {
    tap();
    store.updateSettings((st) => ({ ...st, collapsedSectors: st.collapsedSectors.includes(id) ? st.collapsedSectors.filter((x) => x !== id) : [...st.collapsedSectors, id] }));
  };

  const refresh = async () => {
    if (s.labIntegration.mode === 'off') {
      const ok = await ask('Integração não configurada', [{ label: 'Importar exames manualmente', value: true }], 'Nenhuma integração laboratorial autorizada está configurada. Use texto, PDF ou foto, ou configure em Ajustes.');
      if (ok) push({ r: 'importLabs' });
      return;
    }
    toast('Consultando laboratório…');
    const n = await fetchAll(store, env);
    toast(n ? `${n} novo(s) resultado(s) aguardando revisão` : 'Nenhum resultado novo');
  };

  const isToday = visitDate === todayISO();

  return (
    <div className="screen">
      <div className="flex between" style={{ marginTop: 4 }}>
        <div className="flex" style={{ gap: 8 }}>
          <Logo size={30} />
          <h1 className="large-title" style={{ margin: 0 }}>Ronda</h1>
          {env === 'demo' && <span className="env-pill">DEMO</span>}
        </div>
        <div className="flex" style={{ gap: 6 }}>
          <button className="iconbtn" aria-label="Busca e filtros" onClick={() => document.getElementById('home-search')?.focus()}><Icon name="search" size={18} /></button>
          <button className="iconbtn" aria-label="Bloquear" onClick={lock}><Icon name="lock" size={18} /></button>
        </div>
      </div>

      <div className="hero-card" style={{ marginTop: 10 }}>
        <svg className="pulse" width="220" height="90" viewBox="0 0 24 10"><path d="M0 5h5l1.5-3 2 7 2-6 1.2 2H24" fill="none" stroke="#fff" strokeWidth="0.8" /></svg>
        <div className="flex between">
          <div>
            <div className="lbl">VISITA {isToday ? 'DE HOJE' : ''}</div>
            <label className="flex" style={{ gap: 6, marginTop: 2 }}>
              <b style={{ fontSize: 17 }}>{new Date(visitDate + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</b>
              <input type="date" value={visitDate} onChange={(e) => e.target.value && setVisitDate(e.target.value)} aria-label="Data da visita" style={{ width: 24, opacity: 0.01, position: 'absolute' }} />
              <Icon name="chevD" size={16} />
            </label>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="big">{active.length}</div>
            <div className="lbl">internados</div>
          </div>
        </div>
        <div className="tiny" style={{ opacity: 0.85, marginTop: 6 }}>
          {s.sectors.map((sec) => ({ sec, n: active.filter((a) => a.bedKey?.startsWith(sec.id + '|')).length })).filter((x) => x.n).map((x) => `${x.sec.name} ${x.n}`).join(' · ')}
          {active.some((a) => !a.bedKey) && ` · Sem leito ${active.filter((a) => !a.bedKey).length}`}
        </div>
        <div className="stats">
          <button className="stat" onClick={() => setFilter('pend')}><b>{stats.pend + stats.req}</b><span>Pendências</span></button>
          <button className="stat" onClick={() => setFilter('pend')}><b style={{ color: '#ffc061' }}>{stats.req}</b><span>Solicitadas</span></button>
          <button className="stat" onClick={() => push({ r: 'tasksAll' })}><b style={{ color: '#7be39a' }}>{stats.done}</b><span>Feitas hoje</span></button>
          <button className="stat" onClick={() => setFilter('naovis')}><b>{stats.vis}/{active.length}</b><span>Visitados</span></button>
          <button className="stat" onClick={() => push({ r: 'exams' })}><b>{stats.newLabs}</b><span>Novos result.</span></button>
          <button className="stat" onClick={() => setFilter('crit')}><b style={{ color: stats.crit ? '#ff8a8a' : undefined }}>{stats.crit}</b><span>Críticos</span></button>
          <button className="stat" onClick={() => setFilter('alta')}><b>{stats.alta}</b><span>Previsão de alta</span></button>
          <button className="stat" onClick={() => setFilter('cir')}><b>{stats.cir}</b><span>Aguard. cirurgia</span></button>
        </div>
      </div>

      <div className="quick">
        <button className="hero" onClick={() => push({ r: 'visit' })}><Icon name="play" />{store.settings.visitSession?.date === visitDate ? 'Retomar visita' : 'Iniciar visita'}</button>
        <button onClick={() => push({ r: 'patientForm' })}><Icon name="plus" />Novo paciente</button>
        <button onClick={() => push({ r: 'importList' })}><Icon name="camera" />Importar lista por foto</button>
        <button onClick={() => push({ r: 'importLabs' })}><Icon name="flask" />Importar exames</button>
        <button onClick={() => void refresh()}><Icon name="refresh" />Atualizar resultados{store.inbox.length > 0 && <span className="badge">{store.inbox.length}</span>}</button>
        <button onClick={() => push({ r: 'handoff' })}><Icon name="handoff" />Passagem de plantão</button>
      </div>

      <div className="search">
        <Icon name="search" size={18} />
        <input id="home-search" type="search" placeholder="Paciente, leito, setor ou diagnóstico" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Pesquisar pacientes" />
        {q && <button className="navbtn" style={{ minWidth: 0, padding: 2 }} onClick={() => setQ('')} aria-label="Limpar"><Icon name="close" size={16} /></button>}
      </div>
      <div className="chips" style={{ marginBottom: 4 }}>
        {([['todos', 'Todos'], ['pend', 'Com pendências'], ['naovis', 'Não visitados'], ['crit', 'Críticos / variação'], ['alta', 'Alta prevista'], ['cir', 'Aguardando cirurgia']] as [Filter, string][]).map(([v, l]) => (
          <button key={v} className={`chip ${filter === v ? 'on' : ''}`} onClick={() => { tap(); setFilter(v); }}>{l}</button>
        ))}
        <button className={`chip ${s.showAvailableBeds ? 'on' : ''}`} onClick={() => store.updateSettings({ showAvailableBeds: !s.showAvailableBeds })}>
          <Icon name="bed" size={14} /> Leitos livres
        </button>
      </div>

      {conflicts.size > 0 && (
        <div className="warn-note" style={{ marginTop: 10 }}>
          <Icon name="alert" size={16} />
          <span>Possível conflito de ocupação: {[...conflicts.keys()].map((k) => k.replaceAll('|', ' ')).join(', ')}. Verifique os leitos.</span>
        </div>
      )}

      {s.sectors.map((sec) => {
        const list = bySector.get(sec.id) ?? [];
        const collapsed = s.collapsedSectors.includes(sec.id);
        const occupied = new Set(active.filter((a) => a.bedKey?.startsWith(sec.id + '|'))
          .map((a) => baseBedKey(a.bedKey!)));
        const free = sec.beds.filter((b) => !occupied.has(bedKeyOf(sec.id, b)));
        if (!list.length && !(s.showAvailableBeds && filter === 'todos' && !q)) return null;
        // intercala leitos livres na sequência física quando solicitado
        const rows: ({ a: Admission } | { free: string })[] = s.showAvailableBeds && filter === 'todos' && !q
          ? sec.beds.flatMap((b): ({ a: Admission } | { free: string })[] => {
            const here = list.filter((a) => a.bedKey && baseBedKey(a.bedKey) === bedKeyOf(sec.id, b));
            return here.length ? here.map((a) => ({ a })) : [{ free: b }];
          })
          : list.map((a) => ({ a }));
        return (
          <section key={sec.id}>
            <button className="sector-head" onClick={() => toggleSector(sec.id)} aria-expanded={!collapsed}>
              <Icon name={collapsed ? 'chevR' : 'chevD'} size={16} />
              {sec.name}
              <span className="count faint">{occupied.size}/{sec.beds.length} ocupados{free.length && s.showAvailableBeds ? ` · ${free.length} livres` : ''}</span>
            </button>
            {!collapsed && (
              <div className="list">
                {rows.map((row) => ('a' in row ? <PatientRow key={row.a.id} a={row.a} conflict={!!row.a.bedKey && conflicts.has(row.a.bedKey)} crit={info.get(row.a.id)?.crit ?? 0} abn={info.get(row.a.id)?.abn ?? 0} delta={info.get(row.a.id)?.delta ?? []} /> : (
                  <button key={row.free} className="row" onClick={() => push({ r: 'patientForm' })} aria-label={`Leito ${row.free} livre`}>
                    <div className="bedpill free">{bedShort(row.free)}</div>
                    <div className="grow faint small">Livre</div>
                    <Icon name="plus" size={16} className="faint" />
                  </button>
                )))}
              </div>
            )}
          </section>
        );
      })}

      {(bySector.get('__manual__')?.length ?? 0) > 0 && (
        <section>
          <div className="sector-head" style={{ color: 'var(--orange)' }}><Icon name="alert" size={16} /> Classificação manual de leito</div>
          <div className="list">
            {bySector.get('__manual__')!.map((a) => <PatientRow key={a.id} a={a} conflict={false} crit={info.get(a.id)?.crit ?? 0} abn={info.get(a.id)?.abn ?? 0} delta={info.get(a.id)?.delta ?? []} />)}
          </div>
        </section>
      )}

      {!active.length && (
        <div className="card" style={{ textAlign: 'center', padding: 24 }}>
          <Icon name="bed" size={36} className="faint" />
          <p className="muted">Nenhum paciente internado. Cadastre manualmente ou importe a lista do MeV por foto.</p>
          <div className="flex" style={{ justifyContent: 'center' }}>
            <button className="btn primary" onClick={() => push({ r: 'importList' })}><Icon name="camera" size={18} /> Importar lista</button>
            <button className="btn" onClick={() => push({ r: 'patientForm' })}><Icon name="plus" size={18} /> Novo</button>
          </div>
        </div>
      )}
      {active.length > 0 && !shown.length && <p className="muted" style={{ textAlign: 'center' }}>Nenhum paciente corresponde à busca/filtro.</p>}
      <p className="tiny faint" style={{ textAlign: 'center', marginTop: 16 }}>Ferramenta auxiliar à visita. Não substitui o prontuário institucional.</p>
    </div>
  );
}

export function bedShort(bed: string): string {
  return bed.replace(/^Maca\s*/i, 'M');
}

function PatientRow({ a, conflict, crit, abn, delta }: { a: Admission; conflict: boolean; crit: number; abn: number; delta: string[] }) {
  const store = useStore();
  const { push, visitDate } = useApp();
  const p = store.patientOf(a);
  const c = taskCounts(a.tasks);
  const age = ageFrom(p.birthDate, visitDate, p.age);
  const dih = dihDay(a.admitDate, visitDate, store.settings.dihCountsAdmissionDayAs);
  const lastSurg = a.procedures.filter((x) => x.status === 'realizado' && x.date).sort((x, y) => (x.date! < y.date! ? 1 : -1))[0];
  const po = lastSurg ? poDay(lastSurg.date, visitDate) : undefined;
  const visited = a.visitedDates.includes(visitDate);
  // mudança de leito no dia da visita (data local, não UTC), até marcar visitado
  const lastMove = a.bedHistory.length > 1 ? a.bedHistory[a.bedHistory.length - 1] : undefined;
  const recentMove = lastMove && lastMove.from && toISODate(new Date(lastMove.at)) >= visitDate && !visited ? lastMove : undefined;
  const bedName = (k?: string) => (k ? bedShort(k.includes('|') ? bedDisplay(k) : k) : '?');
  const bed = a.bedKey ? bedDisplay(a.bedKey) : a.bedRaw ?? '?';
  return (
    <button className="row" onClick={() => push({ r: 'patient', id: a.id })}>
      <div className={`bedpill ${visited ? 'visited' : ''}`}>{bedShort(bed)}</div>
      <div className="grow">
        <div className="pt-name ellipsis"><StatusIcons a={a} />{p.name}</div>
        <div className="pt-sub ellipsis">
          {[age !== undefined ? `${age}a` : '', dih !== undefined ? `${dih}º DIH` : '', po !== undefined ? poLabel(po) : '', a.clinical.diagnosisMain].filter(Boolean).join(' · ') || 'Sem diagnóstico registrado'}
        </div>
        <div className="flex wrap" style={{ gap: 4, marginTop: 3 }}>
          {conflict && <span className="tag red">Conflito de leito</span>}
          {recentMove && <span className="tag purple" title={`Mudou de leito às ${new Date(recentMove.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}>Transferido de {bedName(recentMove.from)}</span>}
          {devicesToReview(a, visitDate, store.settings.deviceReview).map((x) => <span key={x.d.id} className="tag orange" title="Reavaliar retirada">{(x.info.type === 'outro' ? x.d.kind : x.d.kind.split(/\s+/)[0]).toUpperCase()} {x.info.label}</span>)}
          {delta.length > 0 && <span className="tag red" title={delta.join('\n')}>Δ {delta.map((d) => d.split(' ')[0]).join(', ')}</span>}
          {crit > 0 && <span className="tag red">{crit} crítico{crit > 1 ? 's' : ''}</span>}
          {!crit && abn > 0 && <span className="tag orange">{abn} alterado{abn > 1 ? 's' : ''}</span>}
          {a.expectedDischarge && a.expectedDischarge <= visitDate && <span className="tag green">Alta prevista</span>}
          {(a.awaitingSurgery || a.procedures.some((x) => x.status === 'programado')) && <span className="tag blue">Aguarda cirurgia</span>}
          {!a.admitDate && <span className="tag">Sem data de internação</span>}
          {visited && <span className="tag green">✓ Visitado</span>}
          {a.admitDate && a.admitDate > visitDate && <span className="tag">Internação em {fmtBR(a.admitDate)}</span>}
        </div>
      </div>
      <div className="dots">
        {c.pending > 0 && <span className="badge gray">{c.pending}</span>}
        {c.requested > 0 && <span className="badge orange">{c.requested}</span>}
      </div>
      <Icon name="chevR" size={18} className="chev" />
    </button>
  );
}
