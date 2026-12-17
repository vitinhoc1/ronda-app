// Aba Débitos: SNG, SVD e drenos em uso, com registro diário (24 h) e histórico.
import { useState } from 'react';
import type { Admission, Device, ISODate, LabResult, OutputRecord } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { CopyBtn, Empty, Field } from '../components/ui';
import { Icon } from '../components/Icon';
import { LabChart } from '../components/Labs';
import { DeviceEditor } from './editors';
import { DIURESE_OPTS, fluidOn, fmtBH, ASPECTS, CATEGORY_LABEL, deviceDay, deviceLabel, formatOutput, outputCategory, outputDelta, outputDevices, outputOn, outputsOf, outputsText } from '../../core/outputs';
import { fmtBR, uid, upper } from '../../core/util';

type Draft = { ml: string; aspecto?: string; notes: string };

export function OutputsTab({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const [date, setDate] = useState<ISODate>(visitDate);
  const { active, removed } = outputDevices(a);
  const initial = (): Record<string, Draft> => Object.fromEntries(active.map((d) => {
    const r = outputOn(a, d.id, date);
    return [d.id, { ml: r?.ml !== undefined ? String(r.ml) : '', aspecto: r?.aspecto, notes: r?.notes ?? '' }];
  }));
  const [draft, setDraft] = useState<Record<string, Draft>>(initial);
  const fluidInit = () => { const f = fluidOn(a, date); return { diurese: f.diurese, ml: f.diureseMl !== undefined ? String(f.diureseMl) : '', bh: f.balancoHidrico !== undefined ? String(f.balancoHidrico) : '' }; };
  const [fluid, setFluid] = useState<{ diurese?: string; ml: string; bh: string }>(fluidInit);
  const [draftDate, setDraftDate] = useState(date);
  const [dev, setDev] = useState<string | null | undefined>(undefined);
  const [showRemoved, setShowRemoved] = useState(false);
  if (draftDate !== date) { setDraftDate(date); setDraft(initial()); setFluid(fluidInit()); }

  const f0 = fluidInit();
  const fluidDirty = f0.diurese !== fluid.diurese || f0.ml !== fluid.ml.trim() || f0.bh !== fluid.bh.trim().replace(/^\+/, '');
  const dirty = fluidDirty || active.some((d) => {
    const r = outputOn(a, d.id, date);
    const x = draft[d.id];
    return x && ((x.ml || '') !== (r?.ml !== undefined ? String(r.ml) : '') || (x.aspecto ?? '') !== (r?.aspecto ?? '') || x.notes !== (r?.notes ?? ''));
  });

  const save = () => {
    for (const d of active) {
      const v = draft[d.id]?.ml.trim();
      if (v && !/^\d+([.,]\d+)?$/.test(v)) { toast(`Débito inválido em ${deviceLabel(d)}: use só números (mL)`); return; }
    }
    if (fluid.ml.trim() && !/^\d+$/.test(fluid.ml.trim())) { toast('Diurese inválida: use só números (mL)'); return; }
    const bhRaw = fluid.bh.trim().replace(/\s/g, '').replace(/^\+/, '').replace(/^[−–]/, '-');
    if (bhRaw && !/^-?\d+$/.test(bhRaw)) { toast('Balanço hídrico inválido: use números, com sinal de menos se negativo'); return; }
    store.updateAdmission(a.id, (adm) => {
      const list = (adm.outputs ?? []).filter((r) => !(r.date === date && active.some((d) => d.id === r.deviceId)));
      const now = new Date().toISOString();
      for (const d of active) {
        const x = draft[d.id];
        if (!x) continue;
        const ml = x.ml.trim() ? Number(x.ml.trim().replace(',', '.')) : undefined;
        if (ml === undefined && !x.aspecto && !x.notes.trim()) continue; // nada registrado: não cria registro
        const old = outputOn(a, d.id, date);
        list.push({ id: old?.id ?? uid('out_'), deviceId: d.id, date, ml, aspecto: x.aspecto, notes: x.notes.trim() || undefined, at: now });
      }
      adm.outputs = list;
      if (fluidDirty) {
        const diureseMl = fluid.ml.trim() ? Number(fluid.ml.trim()) : undefined;
        const balancoHidrico = bhRaw ? Number(bhRaw) : undefined;
        const day = adm.postOp.find((x) => x.date === date);
        if (day) Object.assign(day, { diurese: fluid.diurese, diureseMl, balancoHidrico });
        else if (fluid.diurese || diureseMl !== undefined || balancoHidrico !== undefined) adm.postOp.push({ id: uid('po_'), date, drenos: [], diurese: fluid.diurese, diureseMl, balancoHidrico });
      }
    }, `Débitos de ${fmtBR(date)} registrados`);
    toast('Débitos salvos');
  };

  const remove = (d: Device) => {
    if (!window.confirm(`Registrar retirada de ${deviceLabel(d)} em ${fmtBR(visitDate)}?`)) return;
    store.updateAdmission(a.id, (adm) => { adm.devices = adm.devices.map((x) => (x.id === d.id ? { ...x, removedAt: visitDate } : x)); }, 'Dispositivo retirado');
  };

  const copy = outputsText(a, date);

  return (
    <div>
      <div className="card">
        <div className="flex wrap" style={{ alignItems: 'center', gap: 8 }}>
          <label className="small muted" htmlFor="out-date">Débitos de 24 h em</label>
          <input id="out-date" type="date" className="input" style={{ maxWidth: 170 }} value={date} max={visitDate} onChange={(e) => e.target.value && setDate(e.target.value)} />
          {copy && <span style={{ marginLeft: 'auto' }}><CopyBtn text={copy} label="Copiar débitos" /></span>}
        </div>
        <div className="tiny faint" style={{ marginTop: 6 }}>Registre apenas o que foi medido. Dias sem registro ficam em branco (não repete o valor anterior).</div>
      </div>

      {active.length === 0 && <div className="card"><Empty>Nenhuma SNG, SVD ou dreno em uso.</Empty></div>}

      {active.map((d) => {
        const cat = outputCategory(d.kind)!;
        const x = draft[d.id] ?? { ml: '', notes: '' };
        const set = (p: Partial<Draft>) => setDraft({ ...draft, [d.id]: { ...x, ...p } });
        const recs = outputsOf(a, d.id);
        const prev = recs.find((r) => r.date < date);
        const delta = outputDelta(a, d.id, date);
        const day = deviceDay(d, date);
        return (
          <div key={d.id} className="card">
            <div className="flex" style={{ alignItems: 'flex-start', gap: 8 }}>
              <div className="grow">
                <div className="bold">{!upper(deviceLabel(d)).startsWith(upper(CATEGORY_LABEL[cat])) && <span className="tag">{CATEGORY_LABEL[cat]}</span>} {upper(deviceLabel(d))}</div>
                <div className="tiny muted">{d.insertedAt ? `Desde ${fmtBR(d.insertedAt)}${day !== undefined && day >= 0 ? ` · D${day}` : ''}` : 'Data de instalação não informada'}</div>
              </div>
              <button className="btn sm" onClick={() => setDev(d.id)} aria-label={`Editar ${deviceLabel(d)}`}><Icon name="edit" size={14} /></button>
              <button className="btn sm" onClick={() => remove(d)}>Retirado</button>
            </div>
            <div className="grid2" style={{ marginTop: 8 }}>
              <Field label="Débito (mL/24 h)" hint={prev ? `Anterior (${fmtBR(prev.date)}): ${formatOutput(prev) || '—'}` : undefined}>
                <input className="input" inputMode="decimal" aria-label={`Débito ${deviceLabel(d)}`} value={x.ml} onChange={(e) => set({ ml: e.target.value })} placeholder="mL" />
              </Field>
              <Field label="Observação"><input className="input" value={x.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={cat === 'sng' ? 'Ex.: em sifonagem' : cat === 'svd' ? 'Ex.: grumos' : 'Ex.: em aspiração'} /></Field>
            </div>
            <div className="chips" role="group" aria-label="Aspecto">
              {ASPECTS[cat].map((s) => <button key={s} className={`chip ${x.aspecto === s ? 'on' : ''}`} onClick={() => set({ aspecto: x.aspecto === s ? undefined : s })}>{s}</button>)}
            </div>
            {delta !== undefined && <div className="tiny" style={{ marginTop: 6, color: delta > 0 ? 'var(--orange)' : 'var(--green)' }}>{delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {delta > 0 ? '+' : ''}{delta} mL em relação ao registro anterior</div>}
            <History a={a} d={d} recs={recs} />
          </div>
        );
      })}

      <FluidCard a={a} date={date} fluid={fluid} setFluid={setFluid} />

      {<button className="btn primary block" disabled={!dirty} onClick={save}><Icon name="check" size={18} /> Salvar débitos de {fmtBR(date)}</button>}

      <button className="btn block" style={{ marginTop: 10 }} onClick={() => setDev(null)}><Icon name="plus" size={16} /> Adicionar SNG, SVD ou dreno</button>

      {removed.length > 0 && (
        <>
          <button className="navbtn small" style={{ marginTop: 12 }} onClick={() => setShowRemoved(!showRemoved)}>{showRemoved ? 'Ocultar' : 'Ver'} dispositivos retirados ({removed.length})</button>
          {showRemoved && removed.map((d) => (
            <div key={d.id} className="card">
              <div className="bold">{upper(deviceLabel(d))} <span className="tag">retirado {fmtBR(d.removedAt)}</span></div>
              <History a={a} d={d} recs={outputsOf(a, d.id)} open />
            </div>
          ))}
        </>
      )}
      {dev !== undefined && <DeviceEditor a={a} dev={dev ? a.devices.find((x) => x.id === dev) : undefined} kinds={['SNG', 'SVD', 'Dreno tubular', 'Dreno de Blake', 'Dreno pigtail', 'Penrose', 'Dreno torácico']} onClose={() => setDev(undefined)} />}
    </div>
  );
}

function History({ a, d, recs, open = false }: { a: Admission; d: Device; recs: OutputRecord[]; open?: boolean }) {
  const [show, setShow] = useState(open);
  if (!recs.length) return null;
  const pts = recs.filter((r) => r.ml !== undefined).slice().reverse();
  const code = upper(deviceLabel(d));
  const results: LabResult[] = pts.map((r, i) => ({ id: `${d.id}${i}`, admissionId: a.id, code, name: code, value: r.ml!, display: String(r.ml), unit: 'mL', collectedDate: r.date, importedAt: '', status: 'final', source: 'manual' }));
  return (
    <div style={{ marginTop: 8 }}>
      <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setShow(!show)}>{show ? 'Ocultar histórico' : `Histórico (${recs.length} dia${recs.length > 1 ? 's' : ''})`}</button>
      {show && (
        <>
          {pts.length >= 2 && <LabChart results={results} codes={[code]} />}
          <div className="small" style={{ marginTop: 4 }}>
            {recs.map((r) => <div key={r.id} style={{ padding: '3px 0', borderTop: '0.5px solid var(--sep)' }}><b>{fmtBR(r.date)}</b> – {formatOutput(r) || '—'}</div>)}
          </div>
        </>
      )}
    </div>
  );
}

function FluidCard({ a, date, fluid, setFluid }: { a: Admission; date: ISODate; fluid: { diurese?: string; ml: string; bh: string }; setFluid: (f: { diurese?: string; ml: string; bh: string }) => void }) {
  const prev = [...a.postOp].filter((x) => x.date < date && (x.diureseMl !== undefined || x.balancoHidrico !== undefined || x.diurese)).sort((x, y) => (x.date < y.date ? 1 : -1))[0];
  const svd = outputDevices(a).active.find((d) => outputCategory(d.kind) === 'svd');
  const svdToday = svd ? outputOn(a, svd.id, date) : undefined;
  const series = (pick: (d: Admission['postOp'][number]) => number | undefined, code: string): LabResult[] =>
    a.postOp.filter((d) => pick(d) !== undefined).sort((x, y) => (x.date < y.date ? -1 : 1))
      .map((d, i) => ({ id: `${code}${i}`, admissionId: a.id, code, name: code, value: pick(d)!, display: String(pick(d)), unit: 'mL', collectedDate: d.date, importedAt: '', status: 'final', source: 'manual' }));
  const diu = series((d) => d.diureseMl, 'DIURESE');
  const bh = series((d) => d.balancoHidrico, 'BALANÇO HÍDRICO');
  const [show, setShow] = useState(false);
  const bhNum = Number(fluid.bh.replace(/^\+/, '').replace(/^[−–]/, '-'));
  return (
    <div className="card">
      <div className="bold"><Icon name="drop" size={15} /> Diurese e balanço hídrico</div>
      <Field label="Diurese">
        <div className="chips">
          {DIURESE_OPTS.map((o) => <button key={o} className={`chip ${fluid.diurese === o ? 'on' : ''}`} onClick={() => setFluid({ ...fluid, diurese: fluid.diurese === o ? undefined : o })}>{o}</button>)}
        </div>
      </Field>
      <div className="grid2">
        <Field label="Diurese (mL/24 h)" hint={svdToday?.ml !== undefined ? `SVD hoje: ${svdToday.ml} mL` : prev?.diureseMl !== undefined ? `Anterior (${fmtBR(prev.date)}): ${prev.diureseMl} mL` : undefined}>
          <input className="input" inputMode="numeric" aria-label="Diurese em mL" value={fluid.ml} onChange={(e) => setFluid({ ...fluid, ml: e.target.value })} placeholder="mL" />
        </Field>
        <Field label="Balanço hídrico (mL)" hint={prev?.balancoHidrico !== undefined ? `Anterior (${fmtBR(prev.date)}): ${fmtBH(prev.balancoHidrico).replace(" ML", " mL")}` : 'Use – para negativo'}>
          <div className="flex" style={{ gap: 4 }}>
            <button type="button" className="btn sm" aria-label="Inverter sinal" onClick={() => { const v = fluid.bh.trim(); setFluid({ ...fluid, bh: v.startsWith('-') ? v.slice(1) : v ? '-' + v.replace(/^\+/, '') : '-' }); }}>±</button>
            <input className="input" inputMode="numeric" aria-label="Balanço hídrico em mL" value={fluid.bh} onChange={(e) => setFluid({ ...fluid, bh: e.target.value })} placeholder="mL" style={{ color: fluid.bh && !Number.isNaN(bhNum) ? (bhNum > 0 ? 'var(--orange)' : bhNum < 0 ? 'var(--accent)' : undefined) : undefined }} />
          </div>
        </Field>
      </div>
      {(diu.length > 0 || bh.length > 0) && (
        <div style={{ marginTop: 4 }}>
          <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setShow(!show)}>{show ? 'Ocultar histórico' : 'Histórico de diurese e balanço'}</button>
          {show && (
            <>
              {diu.length >= 2 && <LabChart results={diu} codes={['DIURESE']} />}
              {bh.length >= 2 && <LabChart results={bh} codes={['BALANÇO HÍDRICO']} />}
              <div className="small" style={{ marginTop: 4 }}>
                {[...a.postOp].filter((d) => d.diurese || d.diureseMl !== undefined || d.balancoHidrico !== undefined).sort((x, y) => (x.date < y.date ? 1 : -1)).map((d) => (
                  <div key={d.id} style={{ padding: '3px 0', borderTop: '0.5px solid var(--sep)' }}><b>{fmtBR(d.date)}</b> – {[d.diurese && `diurese ${(d.diurese === 'Ausente' ? 'Anúria' : d.diurese).toLowerCase()}`, d.diureseMl !== undefined && `${d.diureseMl} mL`, d.balancoHidrico !== undefined && `BH ${fmtBH(d.balancoHidrico).replace(" ML", " mL")}`].filter(Boolean).join(' · ')}</div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
