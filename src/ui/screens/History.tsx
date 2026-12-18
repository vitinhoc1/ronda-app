import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { Icon } from '../components/Icon';
import { NavBar } from '../components/ui';
import { PatientScreen } from './Patient';
import { OUTCOME_LABEL } from '../../core/types';
import { bedLabel } from '../../core/beds';
import { fmtBR, fmtDateTime, norm } from '../../core/util';

export function HistoryScreen() {
  const store = useStore();
  const { push } = useApp();
  const [q, setQ] = useState('');
  const archived = [...store.admissions.values()]
    .filter((a) => a.status !== 'active')
    .filter((a) => !q || norm(`${store.patientOf(a).name} ${a.atendimento ?? ''} ${a.clinical.diagnosisMain ?? ''}`).includes(norm(q)))
    .sort((a, b) => ((a.outcomeAt ?? '') < (b.outcomeAt ?? '') ? 1 : -1));
  const recent = store.audit.slice(-8).reverse();
  return (
    <div className="screen">
      <h1 className="large-title">Histórico</h1>
      <p className="subtitle">Internações encerradas (alta, transferência, óbito, saída) e registros anteriores.</p>
      <button className="row card tight" style={{ width: '100%', marginBottom: 8 }} onClick={() => push({ r: 'logbook' })}><Icon name="scalpel" /><div className="grow" style={{ textAlign: 'left' }}><b>Logbook cirúrgico</b><div className="small muted">Seus procedimentos por função, exportável</div></div><Icon name="chevR" size={16} /></button>
      <div className="search"><Icon name="search" size={18} /><input type="search" placeholder="Nome, atendimento ou diagnóstico" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar no histórico" /></div>
      <div className="list">
        {archived.map((a) => (
          <button key={a.id} className="row" onClick={() => push({ r: 'archived', id: a.id })}>
            <div className="grow">
              <div className="bold">{store.patientOf(a).name}</div>
              <div className="small muted">{OUTCOME_LABEL[a.status]} em {fmtBR(a.outcomeAt?.slice(0, 10))} · internação {a.admitDate ? fmtBR(a.admitDate) : '–'} · atend. {a.atendimento ?? '–'}</div>
              {a.clinical.diagnosisMain && <div className="small">{a.clinical.diagnosisMain}</div>}
              <div className="tiny faint">Último leito: {bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}</div>
            </div>
            <Icon name="chevR" size={16} className="chev" />
          </button>
        ))}
        {!archived.length && <div className="row muted small">Nenhuma internação encerrada.</div>}
      </div>
      <div className="flex between">
        <div className="section-title">Atividade recente</div>
        <button className="btn sm" onClick={() => push({ r: 'audit' })}>Auditoria completa</button>
      </div>
      <div className="card tiny">
        {recent.map((e) => <div key={e.id} className="muted">{fmtDateTime(e.at)}{e.user ? ` · ${e.user}` : ''} – {e.action}{e.detail ? `: ${e.detail}` : ''}</div>)}
      </div>
    </div>
  );
}

export function ArchivedAdmission({ id }: { id: string }) {
  return <PatientScreen id={id} initialTab="prontuario" />;
}

export function AuditScreen() {
  const store = useStore();
  const [q, setQ] = useState('');
  const list = store.audit.filter((e) => !q || norm(`${e.action} ${e.detail ?? ''} ${e.user ?? ''}`).includes(norm(q))).slice().reverse();
  return (
    <div className="screen with-nav">
      <NavBar title="Registro de auditoria" />
      <div className="search"><Icon name="search" size={18} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar" aria-label="Filtrar auditoria" /></div>
      <div className="list">
        {list.slice(0, 500).map((e) => (
          <div key={e.id} className="row small" style={{ alignItems: 'flex-start' }}>
            <span className="faint mono" style={{ minWidth: 118 }}>{fmtDateTime(e.at)}</span>
            <div className="grow"><b>{e.action}</b>{e.user && <span className="tag" style={{ marginLeft: 6 }}>{e.user}</span>}{e.detail && <div className="muted">{e.detail}</div>}{e.admissionId && store.admissions.get(e.admissionId) && <div className="faint">{store.patientOf(store.admissions.get(e.admissionId)!).name}</div>}</div>
          </div>
        ))}
      </div>
      <p className="tiny faint">{store.audit.length} evento(s) registrados neste aparelho.</p>
    </div>
  );
}
