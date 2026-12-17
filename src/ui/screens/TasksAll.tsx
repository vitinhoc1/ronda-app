import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { Icon, TaskCircle } from '../components/Icon';
import { bedLabel } from '../../core/beds';
import { PRIORITY_RANK, STATE_LABEL, visibleTasks } from '../../core/tasks';
import type { TaskState } from '../../core/types';
import { fmtBR, fmtDateTime, todayISO } from '../../core/util';
import { tap } from '../../services/haptics';

type Group = 'leito' | 'prioridade' | 'situacao';

export function TasksAll() {
  const store = useStore();
  const { push, toast } = useApp();
  const [group, setGroup] = useState<Group>('leito');
  const [states, setStates] = useState<Set<TaskState>>(new Set(['pending', 'requested']));
  const list = store.activeAdmissions();
  const s = store.settings;
  const rows = list.flatMap((a) => visibleTasks(a.tasks).filter((t) => states.has(t.state)).map((t) => ({ a, t })));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = group === 'leito' ? bedLabel(r.a.bedKey, s.sectors, r.a.bedRaw).split(' · ')[0] : group === 'prioridade' ? `Prioridade ${r.t.priority}` : STATE_LABEL[r.t.state];
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const sortedGroups = [...groups.entries()];
  if (group === 'prioridade') sortedGroups.sort((x, y) => PRIORITY_RANK[x[1][0].t.priority] - PRIORITY_RANK[y[1][0].t.priority]);
  const total = list.reduce((n, a) => n + visibleTasks(a.tasks).filter((t) => t.state !== 'done').length, 0);
  const done = list.reduce((n, a) => n + visibleTasks(a.tasks).filter((t) => t.state === 'done').length, 0);
  return (
    <div className="screen">
      <h1 className="large-title">Pendências</h1>
      <p className="subtitle">{total} abertas · {done} concluídas · {list.length} pacientes</p>
      <div className="chips" style={{ marginBottom: 6 }}>
        {(['leito', 'prioridade', 'situacao'] as Group[]).map((g) => <button key={g} className={`chip ${group === g ? 'on' : ''}`} onClick={() => setGroup(g)}>Por {g === 'leito' ? 'setor e leito' : g === 'situacao' ? 'situação' : g}</button>)}
      </div>
      <div className="chips" style={{ marginBottom: 6 }}>
        {(['pending', 'requested', 'done'] as TaskState[]).map((st) => (
          <button key={st} className={`chip ${states.has(st) ? 'on' : ''}`} onClick={() => setStates((x) => { const n = new Set(x); if (n.has(st)) n.delete(st); else n.add(st); return n; })}>
            <TaskCircle state={st} size={16} /> {STATE_LABEL[st]}
          </button>
        ))}
      </div>
      {sortedGroups.map(([k, rs]) => (
        <section key={k}>
          <div className="section-title">{k} <span className="faint">({rs.length})</span></div>
          <div className="list">
            {rs.map(({ a, t }) => (
              <div key={t.id} className="row" style={{ alignItems: 'flex-start' }}>
                <button className="state" aria-label={`Avançar situação de ${t.text}`} onClick={() => { store.cycleTask(a.id, t.id); tap(); if (t.state === 'requested') toast('Concluída', () => store.updateTask(a.id, t.id, { state: 'requested', doneAt: undefined })); }}>
                  <TaskCircle state={t.state} />
                </button>
                <button className="grow" style={{ border: 0, background: 'none', textAlign: 'left', padding: 0 }} onClick={() => push({ r: 'patient', id: a.id, tab: 'pendencias' })}>
                  <div style={{ textDecoration: t.state === 'done' ? 'line-through' : undefined, color: t.state === 'done' ? 'var(--text-3)' : undefined }}>{t.priority === 'alta' && <span className="prio-alta">! </span>}{t.text}</div>
                  <div className="small muted">
                    {group !== 'leito' && <>{bedLabel(a.bedKey, s.sectors, a.bedRaw)} · </>}{store.patientOf(a).name}
                    {t.due && <span style={{ color: t.due < todayISO() && t.state !== 'done' ? 'var(--red)' : undefined }}> · prazo {fmtBR(t.due)}</span>}
                    {t.doneAt && <> · concluída {fmtDateTime(t.doneAt).slice(0, 16)}</>}
                  </div>
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
      {!rows.length && <div className="card" style={{ textAlign: 'center' }}><Icon name="check" size={30} className="faint" /><p className="muted">Nenhuma pendência com os filtros atuais.</p></div>}
    </div>
  );
}
