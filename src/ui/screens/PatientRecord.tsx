import { deviceDayInfo } from '../../core/devices';
// Aba Prontuário: estrutura completa, cronológica, com edição por seção.
import { useState } from 'react';
import type { Admission, Device } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { Collapsible, CopyBtn, Empty, printText } from '../components/ui';
import { Icon } from '../components/Icon';
import { TaskList } from '../components/TaskList';
import { LabLine } from '../components/Labs';
import { bedLabel } from '../../core/beds';
import { antibioticLines, buildRecordText, deviceLines, identificationLine, imagingText, lastConduct, physicalExamText, dihLine } from '../../core/evolution';
import { currentLabs, formatLabLine } from '../../core/labs/format';
import { formatVitals } from '../../core/prontuario';
import { alertsText, latestVitalBatch, vitalAlerts, vitalsPeriod, vitalsSummary } from '../../core/vitals';
import { fmtBR, fmtDateTime, poDay, poLabel, upper } from '../../core/util';
import { AntibioticEditor, ClinicalEditor, ConductEditor, DeviceEditor, ProcedureEditor, VitalsExamEditor } from './editors';

type Editor = null | { k: 'hd' | 'hpma' | 'ap' } | { k: 'proc'; id?: string } | { k: 'atb'; id?: string } | { k: 'dev'; id?: string } | { k: 'vitals' } | { k: 'conduct' };

export function RecordTab({ a, onSearch }: { a: Admission; onSearch: () => void }) {
  const store = useStore();
  const { visitDate, push, env } = useApp();
  const [ed, setEd] = useState<Editor>(null);
  const [labDate, setLabDate] = useState<string | undefined>();
  const p = store.patientOf(a);
  const s = store.settings;
  const labs = store.labsOf(a.id);
  const imaging = store.imagingOf(a.id);
  const ctx = { patient: p, admission: a, labs, imaging, sectors: s.sectors, dihAs: s.dihCountsAdmissionDayAs };
  const cur = labDate ? { date: labDate, isToday: labDate === visitDate, results: labs.filter((l) => l.collectedDate === labDate) } : currentLabs(labs, visitDate);
  const labDates = [...new Set(labs.map((l) => l.collectedDate))].sort().reverse();
  const c = a.clinical;
  const lastEvo = [...a.evolutions].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const lastExam = [...a.physicalExams].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const lastVitals = [...a.vitals].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const series = latestVitalBatch(a.vitalSeries);
  const cd = lastConduct(a);
  const edit = (e: Editor) => (ev?: React.MouseEvent) => { ev?.preventDefault(); setEd(e); };
  const EditBtn = ({ e, label = 'Editar' }: { e: Editor; label?: string }) => <button className="btn sm" onClick={edit(e)} aria-label={label}><Icon name={label === 'Editar' ? 'edit' : 'plus'} size={14} />{label !== 'Editar' && label}</button>;

  return (
    <div>
      <div className="flex wrap" style={{ gap: 6, marginBottom: 10 }}>
        <button className="btn sm primary" onClick={() => push({ r: 'importRecord', id: a.id })}><Icon name="upload" size={16} /> Importar prontuário</button>
        <button className="btn sm" onClick={onSearch}><Icon name="search" size={16} /> Buscar</button>
        <CopyBtn text={() => buildRecordText(ctx, visitDate, cur.date)} label="Copiar tudo" />
        <CopyBtn text={() => (cur.date ? formatLabLine(labs, cur.date) : '')} label="Copiar exames" />
        <CopyBtn text={() => upper(cd?.text ?? '')} label="Copiar conduta" />
        <button className="btn sm" onClick={() => push({ r: 'evolution', id: a.id })}><Icon name="edit" size={16} /> Nova evolução</button>
        <button className="btn sm" onClick={() => printText(`Prontuário – ${p.name}`, buildRecordText(ctx, visitDate, cur.date))} disabled={env === 'prod' && !confirmExportAllowed()}><Icon name="share" size={16} /> PDF</button>
      </div>
      <div className="card">
        <Collapsible id="r-id" title="IDENTIFICAÇÃO" right={<button className="btn sm" onClick={(e) => { e.preventDefault(); push({ r: 'patientForm', id: a.id }); }}><Icon name="edit" size={14} /></button>}>
          {identificationLine(ctx, visitDate)}
          <div className="tiny faint">{bedLabel(a.bedKey, s.sectors, a.bedRaw)}</div>
        </Collapsible>
        <Collapsible id="r-dih" title="DIH – DIA DE INTERNAÇÃO HOSPITALAR">
          {a.admitDate ? dihLine(ctx, visitDate) : <Empty>Data de internação não confirmada. Edite o cadastro para calcular.</Empty>}
        </Collapsible>
        <Collapsible id="r-hd" title="HD – HIPÓTESES DIAGNÓSTICAS" right={<EditBtn e={{ k: 'hd' }} />}>
          {c.diagnosisMain || c.diagnosesSecondary || c.complications || c.investigating ? (
            <>
              {c.diagnosisMain && <div><b>Principal:</b> {c.diagnosisMain}</div>}
              {c.diagnosesSecondary && <div><b>Secundários:</b> {c.diagnosesSecondary}</div>}
              {c.complications && <div><b>Complicações:</b> {c.complications}</div>}
              {c.investigating && <div><b>Em investigação:</b> {c.investigating}</div>}
            </>
          ) : <Empty>Não informado</Empty>}
        </Collapsible>
        <Collapsible id="r-hpma" title="HPMA – HISTÓRIA DA MOLÉSTIA ATUAL" defaultOpen={false} right={<EditBtn e={{ k: 'hpma' }} />}>
          {c.admissionReason && <div><b>Motivo:</b> {c.admissionReason}</div>}
          {c.hpma || <Empty>Não informado</Empty>}
        </Collapsible>
        <Collapsible id="r-ap" title="AP – ANTECEDENTES PESSOAIS" defaultOpen={false} right={<EditBtn e={{ k: 'ap' }} />}>
          {[['Comorbidades', c.comorbidities], ['Antecedentes cirúrgicos', c.surgicalHistory], ['Internações anteriores', c.previousAdmissions], ['MUC', c.meds], ['Alergias', c.allergies], ['Hábitos', c.habits], ['AF', c.familyHistory]].some(([, v]) => v)
            ? [['Comorbidades', c.comorbidities], ['Antecedentes cirúrgicos', c.surgicalHistory], ['Internações anteriores', c.previousAdmissions], ['MUC', c.meds], ['Alergias', c.allergies], ['Hábitos', c.habits], ['AF', c.familyHistory]].filter(([, v]) => v).map(([k, v]) => <div key={k}><b>{k}:</b> {v}</div>)
            : <Empty>Não informado</Empty>}
        </Collapsible>
        <Collapsible id="r-proc" title="PROCEDIMENTOS CIRÚRGICOS" right={<EditBtn e={{ k: 'proc' }} label="Novo" />}>
          {a.procedures.length ? [...a.procedures].sort((x, y) => ((x.date ?? '') < (y.date ?? '') ? -1 : 1)).map((pr) => (
            <button key={pr.id} className="row tappable" style={{ padding: '6px 0' }} onClick={() => setEd({ k: 'proc', id: pr.id })}>
              <div className="grow">
                <b>{upper(pr.name)}</b> {pr.date && `(${fmtBR(pr.date)})`} {pr.status === 'realizado' ? <span className="tag purple">{poLabel(poDay(pr.date, visitDate))}</span> : <span className="tag">{pr.status}</span>}
                {pr.findings && <div className="small muted">Achados: {pr.findings}</div>}
                {pr.complications && <div className="small muted">Intercorrências: {pr.complications}</div>}
                {pr.surgicalDescription?.trim() && <div className="small" style={{ color: 'var(--accent)' }}>Descrição cirúrgica registrada{pr.surgicalDescriptionAt ? ` (${fmtDateTime(pr.surgicalDescriptionAt)})` : ''}</div>}
              </div>
              <Icon name="chevR" size={16} className="chev" />
            </button>
          )) : <Empty>Nenhum procedimento</Empty>}
        </Collapsible>
        <Collapsible id="r-atb" title="ANTIBIOTICOTERAPIA" right={<EditBtn e={{ k: 'atb' }} label="Novo" />}>
          {a.antibiotics.length ? a.antibiotics.map((x) => (
            <button key={x.id} className="row tappable" style={{ padding: '6px 0' }} onClick={() => setEd({ k: 'atb', id: x.id })}>
              <div className="grow">{antibioticLines({ ...a, antibiotics: [{ ...x, active: true }] }, visitDate)[0]?.replace(/^- /, '')}{!x.active && <span className="tag"> encerrado{x.end ? ` ${fmtBR(x.end)}` : ''}</span>}{x.plannedDays && x.start ? <div className="tiny faint">Previsão de término: {fmtBR(addDaysSafe(x.start, x.plannedDays - 1))}</div> : null}</div>
            </button>
          )) : <Empty>Sem antibioticoterapia</Empty>}
        </Collapsible>
        <Collapsible id="r-dev" title="DISPOSITIVOS" right={<EditBtn e={{ k: 'dev' }} label="Novo" />}>
          {a.devices.length ? a.devices.map((d) => (
            <button key={d.id} className="row tappable" style={{ padding: '6px 0' }} onClick={() => setEd({ k: 'dev', id: d.id })}>
              <div className="grow">{deviceLines({ ...a, devices: [{ ...d, removedAt: undefined }] })[0]?.replace(/^- /, '')}{d.removedAt && <span className="tag"> retirado {fmtBR(d.removedAt)}</span>}<DeviceDayTags d={d} /></div>
            </button>
          )) : <Empty>Nenhum dispositivo</Empty>}
        </Collapsible>
        <Collapsible id="r-ssvv" title="SINAIS VITAIS" right={<EditBtn e={{ k: 'vitals' }} label="Registrar" />}>
          {series.length > 0 && (
            <div style={{ marginBottom: lastVitals ? 8 : 0 }}>
              <div className="mono small">{vitalsSummary(series)}</div>
              {vitalAlerts(series).length > 0 && <div className="small" style={{ color: 'var(--red)', fontWeight: 600, marginTop: 2 }}>ALTERAÇÕES: {alertsText(vitalAlerts(series))}</div>}
              <div className="tiny faint">{vitalsPeriod(series)} · {series.length} aferições (tabela do sistema)</div>
            </div>
          )}
          {lastVitals ? <>{formatVitals(lastVitals)}<div className="tiny faint">{fmtBR(lastVitals.date)}{lastVitals.date < visitDate ? ' · não são de hoje' : ''}</div></> : !series.length && <Empty>Não registrados</Empty>}
        </Collapsible>
        <Collapsible id="r-ef" title="EXAME FÍSICO" right={<EditBtn e={{ k: 'vitals' }} label="Registrar" />}>
          {lastExam ? <>{physicalExamText(lastExam)}<div className="tiny faint">{fmtDateTime(lastExam.at)}{lastExam.date < visitDate ? ' · exame anterior: reavaliar hoje' : ''}</div></> : <Empty>Não registrado</Empty>}
        </Collapsible>
        <Collapsible id="r-evo" title="EVOLUÇÃO" right={<button className="btn sm" onClick={(e) => { e.preventDefault(); push({ r: 'evolution', id: a.id }); }}><Icon name="plus" size={14} />Nova</button>}>
          {lastEvo ? <><div className="tiny faint">{fmtDateTime(lastEvo.at)} · {lastEvo.status === 'draft' ? 'rascunho' : 'confirmada'}</div>{lastEvo.sections?.evolucao || lastEvo.text.slice(0, 600)}</> : <Empty>Ainda não registrada.</Empty>}
        </Collapsible>
        <Collapsible id="r-lab" title="EXAMES LABORATORIAIS" right={<button className="btn sm" onClick={(e) => { e.preventDefault(); push({ r: 'charts', id: a.id }); }}><Icon name="chart" size={14} /></button>}>
          {labDates.length > 0 && (
            <div className="chips" style={{ margin: '2px 0 6px' }}>
              {labDates.slice(0, 12).map((d) => <button key={d} className={`chip ${cur.date === d ? 'on' : ''}`} onClick={(e) => { e.preventDefault(); setLabDate(d); }}>{fmtBR(d).slice(0, 5)}</button>)}
            </div>
          )}
          {cur.date ? (
            <>
              {!cur.isToday && !labDate && <div className="tiny" style={{ color: 'var(--orange)' }}>Sem exames novos na data da visita. Exibindo os últimos ({fmtBR(cur.date)}).</div>}
              <LabLine results={cur.results} date={cur.date} all={labs} />
            </>
          ) : <Empty>Nenhum exame</Empty>}
        </Collapsible>
        <Collapsible id="r-img" title="EXAMES COMPLEMENTARES" defaultOpen={false} right={<button className="btn sm" onClick={(e) => { e.preventDefault(); push({ r: 'importImaging', id: a.id }); }}><Icon name="plus" size={14} /></button>}>
          {imaging.length ? imagingText(imaging) : <Empty>Nenhum exame complementar</Empty>}
          {imaging.some((r) => r.link) && (
            <div className="flex wrap" style={{ gap: 6, marginTop: 8, whiteSpace: 'normal' }}>
              {imaging.filter((r) => r.link).map((r) => <a key={r.id} className="btn sm" href={r.link} target="_blank" rel="noopener noreferrer"><Icon name="image" size={14} /> Abrir {r.title}{r.date ? ` (${fmtBR(r.date)})` : ''}</a>)}
            </div>
          )}
        </Collapsible>
        <Collapsible id="r-cd" title="ÚLTIMA CONDUTA MÉDICA" right={<EditBtn e={{ k: 'conduct' }} label="Nova" />}>
          {cd ? <><div className="tiny faint">{fmtDateTime(cd.at)}{cd.date < visitDate ? ' · conduta anterior: revisar se ainda vigente' : ''}</div>{cd.text}</> : <Empty>Nenhuma conduta registrada.</Empty>}
        </Collapsible>
        <Collapsible id="r-pend" title="PENDÊNCIAS">
          <div style={{ margin: '0 -14px' }}><TaskList admissionId={a.id} compact /></div>
        </Collapsible>
      </div>
      <p className="tiny faint" style={{ textAlign: 'center' }}>Última atualização: {fmtDateTime(a.updatedAt)}</p>
      {ed?.k === 'hd' || ed?.k === 'hpma' || ed?.k === 'ap' ? <ClinicalEditor a={a} section={ed.k} onClose={() => setEd(null)} /> : null}
      {ed?.k === 'proc' && <ProcedureEditor a={a} proc={a.procedures.find((x) => x.id === ed.id)} onClose={() => setEd(null)} />}
      {ed?.k === 'atb' && <AntibioticEditor a={a} atb={a.antibiotics.find((x) => x.id === ed.id)} onClose={() => setEd(null)} />}
      {ed?.k === 'dev' && <DeviceEditor a={a} dev={a.devices.find((x) => x.id === ed.id)} onClose={() => setEd(null)} />}
      {ed?.k === 'vitals' && <VitalsExamEditor a={a} onClose={() => setEd(null)} />}
      {ed?.k === 'conduct' && <ConductEditor a={a} onClose={() => setEd(null)} />}
    </div>
  );
}

function addDaysSafe(d: string, n: number) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
}

/** No ambiente real, exportação depende de autorização institucional registrada em Ajustes. */
function confirmExportAllowed(): boolean {
  return localStorage.getItem('ronda.exportAllowed') === '1';
}

/** "D5" e, passado o tempo configurado, "reavaliar retirada". */
function DeviceDayTags({ d }: { d: Device }) {
  const store = useStore();
  const { visitDate } = useApp();
  const i = deviceDayInfo(d, visitDate, store.settings.deviceReview);
  if (!i.label) return null;
  return <> <span className="tag blue">{i.label}</span>{i.review && <span className="tag orange" title={`Aviso a partir de D${i.limit} (Ajustes → Texto e exames)`}>reavaliar retirada</span>}</>;
}
