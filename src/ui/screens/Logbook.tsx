import { useMemo, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { CopyBtn, NavBar, downloadText } from '../components/ui';
import { Icon } from '../components/Icon';
import { SURG_ROLE_LABEL, logbookCSV, logbookEntries, logbookSummary, logbookText, type SurgRole } from '../../core/logbook';
import { fmtBR, todayISO } from '../../core/util';

/** Logbook cirúrgico do usuário: procedimentos realizados em que marcou a própria função. */
export function LogbookScreen() {
  const store = useStore();
  const { push } = useApp();
  const me = store.me();
  const [from, setFrom] = useState(`${todayISO().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayISO());
  const [role, setRole] = useState<SurgRole | ''>('');
  const [initials, setInitials] = useState(false);
  const all = [...store.admissions.values()];
  const entries = useMemo(() => logbookEntries(all, (a) => store.patientOf(a), me, { from: from || undefined, to: to || undefined, role: role || undefined, archive: store.settings.logArchive }), [all, store, me, from, to, role]);
  const sum = logbookSummary(entries);
  const pending = all.flatMap((a) => a.procedures.filter((p) => p.status === 'realizado' && p.date && !p.log?.some((l) => l.user === me)).map((p) => ({ a, p }))).filter((x) => (!from || x.p.date! >= from) && (!to || x.p.date! <= to));
  const period = `PERÍODO: ${from ? fmtBR(from) : 'início'} A ${to ? fmtBR(to) : 'hoje'}${role ? ` · ${SURG_ROLE_LABEL[role].toUpperCase()}` : ''}`;
  const text = logbookText(entries, me.toUpperCase(), period);
  return (
    <div className="screen with-nav">
      <NavBar title="Logbook cirúrgico" back="Voltar" right={<CopyBtn text={text} label="" />} />
      <p className="small muted" style={{ marginTop: 0 }}>Procedimentos <b>realizados</b> em que você ({me}) marcou a sua função (no procedimento → "Minha participação"). A exportação não leva nome, atendimento nem prontuário.</p>
      <div className="card">
        <div className="grid2">
          <label className="small">De<input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="small">Até<input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="chips" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <button className={`chip ${!role ? 'on' : ''}`} onClick={() => setRole('')}>Todas as funções</button>
          {(Object.keys(SURG_ROLE_LABEL) as SurgRole[]).map((r) => <button key={r} className={`chip ${role === r ? 'on' : ''}`} onClick={() => setRole(r)}>{SURG_ROLE_LABEL[r]}{sum.byRole.get(r) ? ` (${sum.byRole.get(r)})` : ''}</button>)}
        </div>
      </div>
      <div className="card">
        <div className="bold">{entries.length} procedimento(s)</div>
        <div className="small muted">{[...sum.byRole.entries()].map(([r, n]) => `${SURG_ROLE_LABEL[r]}: ${n}`).join(' · ') || 'Nenhum registro no período.'}</div>
        {sum.byProc.length > 0 && <div className="small" style={{ marginTop: 6 }}>{sum.byProc.slice(0, 12).map(([name, v]) => <div key={name}><b>{v.total}×</b> {name}</div>)}</div>}
      </div>
      <div className="flex wrap" style={{ gap: 6, marginBottom: 8 }}>
        <button className="btn primary" disabled={!entries.length} onClick={() => downloadText(`logbook-${from || 'inicio'}-${to || 'hoje'}.csv`, logbookCSV(entries, initials), 'text/csv')}><Icon name="download" size={16} /> Planilha (CSV)</button>
        <button className="btn" disabled={!entries.length} onClick={() => downloadText(`logbook-${from || 'inicio'}-${to || 'hoje'}.txt`, text)}><Icon name="download" size={16} /> Texto</button>
        <CopyBtn text={text} label="Copiar" small={false} />
      </div>
      <label className="row small" style={{ marginBottom: 8 }}><input type="checkbox" checked={initials} onChange={(e) => setInitials(e.target.checked)} style={{ width: 18, height: 18 }} /> <span className="grow">Incluir iniciais do paciente na planilha</span></label>
      <div className="list">
        {[...entries].reverse().map((e, i) => (
          <button key={i} className="row" disabled={!e.admissionId} onClick={() => e.admissionId && push({ r: 'patient', id: e.admissionId, tab: 'cirurgia' })}>
            <div className="grow">
              <div className="small"><b>{fmtBR(e.date)}</b> · {e.procedure}</div>
              <div className="tiny muted">{SURG_ROLE_LABEL[e.role]}{e.preceptor ? ` · preceptor ${e.preceptor}` : ''}{e.age !== undefined ? ` · ${e.age}a` : ''}{e.sex ? ` ${e.sex}` : ''}{!e.admissionId ? ' · internação já excluída' : ''}</div>
            </div>
          </button>
        ))}
      </div>
      {pending.length > 0 && (
        <>
          <div className="section-title">Realizados sem a sua função marcada ({pending.length})</div>
          <div className="list">
            {pending.slice(0, 50).map(({ a, p }) => (
              <button key={p.id} className="row" onClick={() => push({ r: 'patient', id: a.id, tab: 'cirurgia' })}>
                <div className="grow"><div className="small"><b>{fmtBR(p.date)}</b> · {p.name.toUpperCase()}</div><div className="tiny muted">Toque e edite o procedimento para marcar sua participação</div></div>
                <Icon name="chevR" size={14} />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
