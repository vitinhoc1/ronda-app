// Hemotransfusões na aba Exames: registro (componente + nº de unidades), lista com o controle
// hematimétrico (valor antes → depois, medidos) e atalho para as curvas com os marcadores.
import { useState } from 'react';
import type { Admission, HemoComponent, LabResult, Transfusion } from '../../core/types';
import { HEMO, HEMO_ORDER, txLabel, txResponse, type TxResponse } from '../../core/transfusion';
import { DISPLAY_LABEL } from '../../core/labs/format';
import { AutoText, Field, Sheet } from '../components/ui';
import { Icon } from '../components/Icon';
import { useApp, useStore } from '../ctx';
import { fmtBR, uid } from '../../core/util';

const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const num = (v: number) => String(v).replace('.', ',');

function respText(r: TxResponse): string {
  const lab = DISPLAY_LABEL[r.code] ?? r.code;
  const b = r.before ? `${r.before.display} (${short(r.before.collectedDate)})` : 'sem coleta antes';
  const a = r.after ? `${r.after.display} (${short(r.after.collectedDate)})` : 'sem coleta depois';
  const d = r.delta !== undefined ? ` · ${r.delta > 0 ? '+' : ''}${num(r.delta)}` : '';
  return `${lab}: ${b} → ${a}${d}`;
}

const sorted = (xs: Transfusion[] | undefined) => [...(xs ?? [])].sort((x, y) => (`${x.date}${x.time ?? ''}` < `${y.date}${y.time ?? ''}` ? 1 : -1));

/** Lista com o controle hematimétrico (usada na aba Exames e nas Curvas). */
export function TxControl({ a, labs, from, onEdit, bare }: { a: Admission; labs: LabResult[]; from?: string; onEdit?: (t: Transfusion) => void; /** Dentro de outro cartão: sem moldura nem título. */ bare?: boolean }) {
  const xs = sorted(a.transfusions).filter((t) => !from || t.date >= from);
  if (!xs.length) return null;
  return (
    <div className={bare ? '' : 'card tight'} aria-label="Controle hematimétrico">
      {!bare && <div className="bold small" style={{ color: 'var(--red)' }}>🩸 Hemotransfusões · controle hematimétrico</div>}
      <div className="list" style={{ marginTop: 4 }}>
        {xs.map((t) => {
          const rs = txResponse(t, labs, a.transfusions);
          const body = (
            <div className="grow">
              <div><b>{txLabel(t)}</b> <span className="small muted">{HEMO[t.component].name.toLowerCase()} · {fmtBR(t.date)}{t.time ? ` ${t.time}` : ''}</span></div>
              {rs.length ? rs.map((r) => <div key={r.code} className="small mono">{respText(r)}</div>) : <div className="tiny faint">Sem {HEMO[t.component].codes.map((c) => DISPLAY_LABEL[c] ?? c).join('/')} registrado para comparar.</div>}
              {t.notes && <div className="tiny muted">{t.notes}</div>}
            </div>
          );
          return onEdit
            ? <button key={t.id} className="row tappable" style={{ padding: '6px 0', textAlign: 'left' }} onClick={() => onEdit(t)}>{body}<Icon name="chevR" size={14} className="chev" /></button>
            : <div key={t.id} className="row" style={{ padding: '6px 0' }}>{body}</div>;
        })}
      </div>
      <div className="tiny faint" style={{ marginTop: 4 }}>Valores medidos: última coleta antes e primeira depois da transfusão (até a próxima do mesmo componente). Sem interpretação automática.</div>
    </div>
  );
}

/** Cartão da aba Exames. */
export function TransfusionCard({ a }: { a: Admission }) {
  const store = useStore();
  const { push } = useApp();
  const [ed, setEd] = useState<Transfusion | null | undefined>(undefined);
  const labs = store.labsOf(a.id);
  return (
    <>
      <div className="card">
        <div className="flex between">
          <h3 style={{ margin: 0 }}>🩸 Hemotransfusão · controle hematimétrico</h3>
          <button className="btn sm primary" onClick={() => setEd(null)} style={{ flexShrink: 0 }}><Icon name="plus" size={14} /> Transfusão</button>
        </div>
        {a.transfusions?.length ? (
          <>
            <div style={{ marginTop: 6 }}><TxControl a={a} labs={labs} onEdit={(t) => setEd(t)} bare /></div>
            <button className="btn sm" onClick={() => push({ r: 'charts', id: a.id, codes: [...new Set((a.transfusions ?? []).flatMap((t) => HEMO[t.component].codes))] })}><Icon name="chart" size={15} /> Curvas com as transfusões</button>
          </>
        ) : <div className="small muted" style={{ marginTop: 6 }}>Nenhuma registrada. Registre CH, CP, PFC ou CRIO com o nº de unidades: aparecem marcados nas curvas de HB/HT, plaquetas e coagulação.</div>}
      </div>
      {ed !== undefined && <TransfusionEditor a={a} tx={ed ?? undefined} onClose={() => setEd(undefined)} />}
    </>
  );
}

export function TransfusionEditor({ a, tx, onClose }: { a: Admission; tx?: Transfusion; onClose: () => void }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const [x, setX] = useState<Transfusion>(tx ?? { id: uid('tx_'), date: visitDate, component: 'CH', units: 1, at: '' });
  const [unitsText, setUnitsText] = useState(String(x.units));
  const save = () => {
    const units = Number(unitsText.replace(',', '.'));
    if (!Number.isInteger(units) || units < 1 || units > 20) { toast('Informe o número de unidades (1 a 20)'); return; }
    if (!x.date) { toast('Informe a data da transfusão'); return; }
    const t: Transfusion = { ...x, units, time: x.time || undefined, notes: x.notes?.trim() || undefined, at: new Date().toISOString() };
    store.updateAdmission(a.id, (adm) => { adm.transfusions = [...(adm.transfusions ?? []).filter((y) => y.id !== t.id), t]; }, `Transfusão registrada (${txLabel(t)} em ${fmtBR(t.date)})`);
    onClose();
  };
  return (
    <Sheet title={tx ? 'Transfusão' : 'Registrar transfusão'} onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Hemocomponente">
        <div className="chips" style={{ flexWrap: 'wrap' }}>
          {HEMO_ORDER.map((c: HemoComponent) => <button key={c} className={`chip ${x.component === c ? 'on' : ''}`} onClick={() => setX({ ...x, component: c })} title={HEMO[c].name}>{HEMO[c].label} · {HEMO[c].name.toLowerCase()}</button>)}
        </div>
      </Field>
      <Field label="Unidades (bolsas)">
        <div className="flex" style={{ gap: 6, alignItems: 'center' }}>
          {[1, 2, 3, 4].map((n) => <button key={n} className={`chip ${unitsText === String(n) ? 'on' : ''}`} onClick={() => setUnitsText(String(n))}>{n} {HEMO[x.component].label}</button>)}
          <input className="input" style={{ width: 70 }} inputMode="numeric" value={unitsText} onChange={(e) => setUnitsText(e.target.value.replace(/\D/g, ''))} aria-label="Número de unidades" />
        </div>
      </Field>
      <div className="grid2">
        <Field label="Data"><input type="date" className="input" value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field>
        <Field label="Hora (opcional)" hint="Separa coletas do mesmo dia antes/depois"><input type="time" className="input" value={x.time ?? ''} onChange={(e) => setX({ ...x, time: e.target.value || undefined })} /></Field>
      </div>
      <Field label="Observações"><AutoText value={x.notes ?? ''} onChange={(v) => setX({ ...x, notes: v })} minRows={1} placeholder="Ex.: indicação, intercorrência" /></Field>
      {tx && store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.updateAdmission(a.id, (adm) => { adm.transfusions = (adm.transfusions ?? []).filter((y) => y.id !== tx.id); }, 'Transfusão excluída'); onClose(); }}>Excluir registro</button>}
    </Sheet>
  );
}
