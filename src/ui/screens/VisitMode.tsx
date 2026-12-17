import { bedDisplay } from '../../core/beds';
import { useEffect, useState } from 'react';
import { StatusCard } from '../components/Status';
import { useApp, useStore } from '../ctx';
import { AutoText, NavBar, Empty } from '../components/ui';
import { Icon } from '../components/Icon';
import { TaskList } from '../components/TaskList';
import { LabLine } from '../components/Labs';
import { PatientHeader } from './Patient';
import { abnormality, currentLabs, lineItems } from '../../core/labs/format';
import { antibioticLines, procedureLines, lastConduct } from '../../core/evolution';
import type { EvolutionDraftInput } from '../../core/evolution';
import { fmtBR, fmtDateTime, uid } from '../../core/util';
import { tap } from '../../services/haptics';
import type { Evolution } from '../../core/types';

export function VisitMode() {
  const store = useStore();
  const { visitDate, push, pop, toast } = useApp();
  const list = store.activeAdmissions();
  const session = store.settings.visitSession?.date === visitDate ? store.settings.visitSession : undefined;
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!session) {
      const first = list.find((a) => !a.visitedDates.includes(visitDate)) ?? list[0];
      store.updateSettings({ visitSession: { date: visitDate, startedAt: new Date().toISOString(), currentAdmissionId: first?.id } });
      store.log('Visita iniciada', fmtBR(visitDate));
    } else if (session.paused) {
      store.updateSettings({ visitSession: { ...session, paused: false } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const curId = session?.currentAdmissionId && list.some((a) => a.id === session.currentAdmissionId) ? session.currentAdmissionId : list[0]?.id;
  const idx = list.findIndex((a) => a.id === curId);
  const a = idx >= 0 ? list[idx] : undefined;
  const visited = list.filter((x) => x.visitedDates.includes(visitDate)).length;

  const goTo = (id?: string) => {
    if (!id) return;
    tap();
    setNote('');
    store.updateSettings((st) => ({ ...st, visitSession: { ...(st.visitSession ?? { date: visitDate, startedAt: new Date().toISOString() }), currentAdmissionId: id } }));
  };
  const nextUnvisited = (from: number) => {
    for (let i = from + 1; i < list.length; i++) if (!list[i].visitedDates.includes(visitDate)) return list[i].id;
    for (let i = 0; i <= from; i++) if (!list[i].visitedDates.includes(visitDate) && i !== from) return list[i].id;
    return undefined;
  };
  const saveNote = () => {
    if (!a || !note.trim()) return;
    store.updateAdmission(a.id, (adm) => {
      let d = adm.evolutions.find((e) => e.status === 'draft' && e.date === visitDate && e.source === 'ronda') as (Evolution & { input?: EvolutionDraftInput }) | undefined;
      if (!d) {
        d = { id: uid('e_'), date: visitDate, at: new Date().toISOString(), title: 'CIRURGIA GERAL – EVOLUÇÃO DIURNA', text: '', status: 'draft', source: 'ronda', sections: {} };
        adm.evolutions.push(d);
      }
      const prev = d.input?.evolucao ?? d.sections?.evolucao ?? '';
      const merged = prev ? `${prev}\n${note.trim()}` : note.trim();
      d.sections = { ...d.sections, evolucao: merged };
      if (d.input) d.input = { ...d.input, evolucao: merged };
    }, 'Anotação da visita');
    setNote('');
    toast('Anotação adicionada ao rascunho da evolução');
  };
  const markAndNext = () => {
    if (!a) return;
    if (note.trim()) saveNote();
    store.markVisited(a.id, visitDate, true);
    tap('success');
    const n = nextUnvisited(idx);
    if (n) goTo(n);
    else { toast('Visita concluída: todos os pacientes visitados'); store.log('Visita concluída', fmtBR(visitDate)); }
  };
  const pause = () => {
    if (session) store.updateSettings({ visitSession: { ...session, paused: true } });
    store.log('Visita pausada', fmtBR(visitDate));
    pop();
  };

  if (!a) {
    return (
      <div className="screen with-nav">
        <NavBar title="Modo visita" />
        <Empty>Nenhum paciente internado para visitar.</Empty>
      </div>
    );
  }
  const labs = store.labsOf(a.id);
  const cur = currentLabs(labs, visitDate);
  const altered = lineItems(cur.results).filter((i) => abnormality(i.r));
  const procs = procedureLines(a, visitDate, a.procedures.map((p) => p.id));
  const atb = antibioticLines(a, visitDate);
  const cd = lastConduct(a);
  const isVisited = a.visitedDates.includes(visitDate);

  return (
    <div className="screen with-nav" style={{ paddingBottom: 'calc(var(--tabbar-h) + var(--safe-bottom) + 90px)' }}>
      <NavBar title="Modo visita" back="Pausar" onBack={pause} right={<button className="navbtn" onClick={() => push({ r: 'patient', id: a.id })}>Prontuário</button>} />
      <div className="visit-bar">
        <div className="flex between small"><b>{visited} de {list.length} pacientes visitados</b><span className="faint">{idx + 1}/{list.length}</span></div>
        <div className="progress" style={{ marginTop: 6 }}><div style={{ width: `${(visited / Math.max(1, list.length)) * 100}%` }} /></div>
        <div className="chips" style={{ marginTop: 8 }}>
          {list.map((x, i) => (
            <button key={x.id} className={`chip ${x.id === a.id ? 'on' : x.visitedDates.includes(visitDate) ? 'green' : ''}`} onClick={() => goTo(x.id)} aria-label={`Paciente ${i + 1}`}>
              {(x.bedKey ? bedDisplay(x.bedKey) : x.bedRaw ?? '?').replace(/^Maca\s*/i, 'M')}
            </button>
          ))}
        </div>
      </div>
      <PatientHeader a={a} />
      <StatusCard a={a} />
      {isVisited && <div className="card tight small" style={{ color: 'var(--green)' }}>✓ Visitado nesta data</div>}
      <div className="card">
        <h3><Icon name="sparkles" size={14} /> Resumo</h3>
        {procs.length > 0 && <div className="small"><b>Cirurgia:</b> {procs.map((p) => p.replace(/^- /, '')).join('; ')}</div>}
        {atb.length > 0 && <div className="small"><b>ATB:</b> {atb.map((p) => p.replace(/^- /, '')).join('; ')}</div>}
        {cd && <div className="small"><b>Última conduta ({fmtDateTime(cd.at).slice(0, 10)}):</b> {cd.text}</div>}
        {!procs.length && !atb.length && !cd && <Empty>Sem cirurgia, ATB ou conduta registrados.</Empty>}
      </div>
      <div className="card">
        <h3><Icon name="flask" size={14} /> {cur.isToday ? 'Exames de hoje' : cur.date ? `Últimos exames (${fmtBR(cur.date)})` : 'Exames'}</h3>
        {cur.date ? <LabLine results={cur.results} date={cur.date} all={labs} /> : <Empty>Nenhum exame.</Empty>}
        {altered.length > 0 && <div className="small" style={{ marginTop: 6, color: 'var(--red)' }}>Alterados: {altered.map((x) => x.text).join(' · ')}</div>}
      </div>
      <div className="section-title">Pendências abertas</div>
      <TaskList admissionId={a.id} compact />
      <div className="section-title">Anotação rápida (texto ou voz)</div>
      <AutoText value={note} onChange={setNote} upper={store.settings.uppercaseEvolution} placeholder="Vai para o rascunho da evolução de hoje" minRows={2} />
      <div className="flex wrap" style={{ gap: 6, marginTop: 8 }}>
        <button className="btn sm" disabled={!note.trim()} onClick={saveNote}><Icon name="plus" size={15} /> Salvar anotação</button>
        <button className="btn sm" onClick={() => push({ r: 'evolution', id: a.id })}><Icon name="edit" size={15} /> Evolução completa</button>
        <button className="btn sm" onClick={() => push({ r: 'importLabs', id: a.id })}><Icon name="flask" size={15} /> Exames</button>
      </div>
      <div className="fab-row">
        <button className="btn" style={{ background: 'var(--card)' }} disabled={idx <= 0} onClick={() => goTo(list[idx - 1]?.id)} aria-label="Anterior"><Icon name="chevL" size={20} /></button>
        <button className="btn primary" style={{ minWidth: 200 }} onClick={markAndNext}><Icon name="check" size={20} /> {isVisited ? 'Próximo não visitado' : 'Visitado · próximo'}</button>
        <button className="btn" style={{ background: 'var(--card)' }} disabled={idx >= list.length - 1} onClick={() => goTo(list[idx + 1]?.id)} aria-label="Próximo"><Icon name="chevR" size={20} /></button>
      </div>
    </div>
  );
}
