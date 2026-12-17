import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { Icon } from '../components/Icon';
import { LabLine } from '../components/Labs';
import { abnormality, currentLabs } from '../../core/labs/format';
import { bedLabel } from '../../core/beds';
import { fmtBR, fmtDateTime } from '../../core/util';
import { fetchAll } from '../useLabPolling';
import { PatientPicker } from './ImportLabs';
import { Sheet } from '../components/ui';

export function ExamsScreen() {
  const store = useStore();
  const { push, visitDate, env, toast } = useApp();
  const [onlyAbn, setOnlyAbn] = useState(false);
  const [pickImaging, setPickImaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = store.activeAdmissions();
  const s = store.settings;
  const integ = s.labIntegration;
  const rows = list.map((a) => {
    const labs = store.labsOf(a.id);
    const cur = currentLabs(labs, visitDate);
    const abn = cur.results.filter((r) => abnormality(r));
    const crit = cur.results.filter((r) => abnormality(r) === 'critical');
    return { a, labs, cur, abn, crit };
  }).filter((r) => !onlyAbn || r.abn.length);
  const critTotal = rows.reduce((n, r) => n + (r.cur.isToday ? r.crit.length : 0), 0);
  const newToday = rows.filter((r) => r.cur.isToday).length;
  const inboxN = store.inbox.reduce((n, i) => n + i.results.length, 0);
  return (
    <div className="screen">
      <h1 className="large-title">Exames</h1>
      <p className="subtitle">{newToday} paciente(s) com exames em {fmtBR(visitDate)} · {critTotal} valor(es) crítico(s)</p>
      <div className="quick">
        <button onClick={() => push({ r: 'importLabs' })}><Icon name="flask" />Importar exames</button>
        <button onClick={() => setPickImaging(true)}><Icon name="image" />Importar laudo de imagem</button>
        <button disabled={busy} onClick={async () => {
          if (integ.mode === 'off') { push({ r: 'labSettings' }); return; }
          setBusy(true);
          try { const n = await fetchAll(store, env); toast(n ? `${n} novo(s) resultado(s) para revisão` : 'Nenhum resultado novo'); } finally { setBusy(false); }
        }}><Icon name="refresh" />{busy ? 'Atualizando…' : 'Atualizar resultados'}</button>
      </div>
      <div className="card tight small">
        <b>Integração laboratorial:</b> {integ.mode === 'off' ? 'não configurada (importação manual ativa)' : integ.mode === 'demo' ? 'MODO DEMONSTRAÇÃO (dados fictícios)' : `FHIR · ${integ.fhirBaseUrl}`}
        {integ.lastSyncAt && <> · última consulta {fmtDateTime(integ.lastSyncAt)}</>}
        {store.integrationStatus && <div className={store.integrationStatus.ok ? 'muted' : ''} style={{ color: store.integrationStatus.ok ? undefined : 'var(--orange)' }}>{store.integrationStatus.message}</div>}
      </div>
      {inboxN > 0 && (
        <>
          <div className="section-title" style={{ color: 'var(--orange)' }}><Icon name="alert" size={15} /> Aguardando revisão ({inboxN})</div>
          <div className="list">
            {store.inbox.map((ib) => {
              const a = store.admissions.get(ib.admissionId);
              if (!a) return null;
              return (
                <button key={ib.id} className="row" onClick={() => push({ r: 'importLabs', id: a.id, integration: true })}>
                  <div className="grow"><b>{store.patientOf(a).name}</b> <span className="small muted">· {bedLabel(a.bedKey, s.sectors, a.bedRaw)}</span><div className="small muted">{ib.results.length} resultado(s) · {ib.provider}{ib.demo ? ' (fictício)' : ''}</div></div>
                  <Icon name="chevR" size={16} className="chev" />
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="flex between">
        <div className="section-title">Por paciente</div>
        <button className={`chip ${onlyAbn ? 'on' : ''}`} onClick={() => setOnlyAbn(!onlyAbn)}>Só alterados</button>
      </div>
      {rows.map(({ a, labs, cur, crit }) => (
        <button key={a.id} className="card" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => push({ r: 'patient', id: a.id, tab: 'labs' })}>
          <div className="flex between">
            <b>{bedLabel(a.bedKey, s.sectors, a.bedRaw).split(' · ').pop()} · {store.patientOf(a).name}</b>
            {crit.length > 0 && cur.isToday && <span className="tag red">{crit.length} crítico(s)</span>}
          </div>
          {cur.date ? (
            <>
              {!cur.isToday && <div className="tiny" style={{ color: 'var(--orange)' }}>Sem exames novos hoje · últimos {fmtBR(cur.date)}</div>}
              <LabLine results={cur.results} date={cur.date} all={labs} showDate={cur.isToday ? false : true} />
            </>
          ) : <div className="small faint">Sem exames</div>}
        </button>
      ))}
      {pickImaging && (
        <Sheet title="Laudo de imagem" onClose={() => setPickImaging(false)}>
          <PatientPicker label="Para qual paciente?" onPick={(id) => { setPickImaging(false); push({ r: 'importImaging', id }); }} />
        </Sheet>
      )}
    </div>
  );
}
