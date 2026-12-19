// Aba Débitos: SNG, SVD, drenos e ostomias em uso, com registro diário (de 24 h ou de 12 h) e histórico.
import { useState } from 'react';
import type { Admission, Device, ISODate, OutputRecord } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { CopyBtn, Empty, Field } from '../components/ui';
import { Icon } from '../components/Icon';
import { LabChart } from '../components/Labs';
import { DeviceEditor } from './editors';
import { DIURESE_OPTS, diureseMlKgH, outputHours, fmtMlKgH, fluidOn, fmtBH, ASPECTS, CATEGORY_LABEL, deviceDay, deviceLabel, formatOutput, outputCategory, outputDelta, outputDevices, outputOn, outputsOf, outputsText } from '../../core/outputs';
import { addDays, fmtBR, uid, upper } from '../../core/util';
import { outputSeries, outputsHistory } from '../../core/outputsSummary';

type Draft = { ml: string; horas: 12 | 24; aspecto?: string; notes: string };
/** Diurese do dia: volume, período (12 ou 24 h), peso (kg) e balanço. */
type Fluid = { diurese?: string; ml: string; horas: 12 | 24; peso: string; bh: string };

export function OutputsTab({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const [date, setDate] = useState<ISODate>(visitDate);
  const { active, removed } = outputDevices(a);
  const initial = (): Record<string, Draft> => Object.fromEntries(active.map((d) => {
    const r = outputOn(a, d.id, date);
    return [d.id, { ml: r?.ml !== undefined ? String(r.ml) : '', horas: r ? outputHours(r) : 24, aspecto: r?.aspecto, notes: r?.notes ?? '' }];
  }));
  const [draft, setDraft] = useState<Record<string, Draft>>(initial);
  const fluidInit = (): Fluid => { const f = fluidOn(a, date); return { diurese: f.diurese, ml: f.diureseMl !== undefined ? String(f.diureseMl) : '', horas: f.diureseHoras, peso: String(f.pesoKg ?? a.pesoKg ?? '').replace('.', ','), bh: f.balancoHidrico !== undefined ? String(f.balancoHidrico) : '' }; };
  const [fluid, setFluid] = useState<Fluid>(fluidInit);
  const [draftDate, setDraftDate] = useState(date);
  const [dev, setDev] = useState<string | null | undefined>(undefined);
  const [showRemoved, setShowRemoved] = useState(false);
  if (draftDate !== date) { setDraftDate(date); setDraft(initial()); setFluid(fluidInit()); }

  const f0 = fluidInit();
  const fluidDirty = f0.diurese !== fluid.diurese || f0.ml !== fluid.ml.trim() || f0.horas !== fluid.horas || f0.peso !== fluid.peso.trim() || f0.bh !== fluid.bh.trim().replace(/^\+/, '');
  const dirty = fluidDirty || active.some((d) => {
    const r = outputOn(a, d.id, date);
    const x = draft[d.id];
    return x && ((x.ml || '') !== (r?.ml !== undefined ? String(r.ml) : '') || x.horas !== (r ? outputHours(r) : 24) || (x.aspecto ?? '') !== (r?.aspecto ?? '') || x.notes !== (r?.notes ?? ''));
  });

  const save = () => {
    for (const d of active) {
      const v = draft[d.id]?.ml.trim();
      if (v && !/^\d+([.,]\d+)?$/.test(v)) { toast(`Débito inválido em ${deviceLabel(d)}: use só números (mL)`); return; }
    }
    if (fluid.ml.trim() && !/^\d+$/.test(fluid.ml.trim())) { toast('Diurese inválida: use só números (mL)'); return; }
    const pesoRaw = fluid.peso.trim().replace(',', '.');
    if (pesoRaw && (!/^\d+(\.\d+)?$/.test(pesoRaw) || +pesoRaw < 0.5 || +pesoRaw > 400)) { toast('Peso inválido: informe em kg (ex.: 70 ou 72,5)'); return; }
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
        list.push({ id: old?.id ?? uid('out_'), deviceId: d.id, date, ml, ...(x.horas === 12 ? { horas: 12 as const } : {}), aspecto: x.aspecto, notes: x.notes.trim() || undefined, at: now });
      }
      adm.outputs = list;
      if (fluidDirty) {
        const diureseMl = fluid.ml.trim() ? Number(fluid.ml.trim()) : undefined;
        const balancoHidrico = bhRaw ? Number(bhRaw) : undefined;
        const pesoKg = pesoRaw ? Number(pesoRaw) : undefined;
        // peso informado vale para a internação (próximos dias) e fica guardado no dia, para o histórico
        if (pesoKg !== undefined) adm.pesoKg = pesoKg;
        const diureseHoras = fluid.horas === 12 ? 12 as const : undefined;
        const day = adm.postOp.find((x) => x.date === date);
        if (day) Object.assign(day, { diurese: fluid.diurese, diureseMl, diureseHoras, pesoKg: diureseMl !== undefined ? pesoKg : undefined, balancoHidrico });
        else if (fluid.diurese || diureseMl !== undefined || balancoHidrico !== undefined) adm.postOp.push({ id: uid('po_'), date, drenos: [], diurese: fluid.diurese, diureseMl, diureseHoras, pesoKg: diureseMl !== undefined ? pesoKg : undefined, balancoHidrico });
      }
    }, `Débitos de ${fmtBR(date)} registrados`);
    toast('Débitos salvos');
  };

  const remove = (d: Device) => {
    if (!window.confirm(`Registrar ${outputCategory(d.kind) === 'ostomia' ? 'fechamento' : 'retirada'} de ${deviceLabel(d)} em ${fmtBR(visitDate)}?`)) return;
    store.updateAdmission(a.id, (adm) => { adm.devices = adm.devices.map((x) => (x.id === d.id ? { ...x, removedAt: visitDate } : x)); }, 'Dispositivo retirado');
  };

  const copy = outputsText(a, date);

  return (
    <div>
      <div className="card">
        <div className="flex wrap" style={{ alignItems: 'center', gap: 8 }}>
          <label className="small muted" htmlFor="out-date">Débitos de</label>
          <input id="out-date" type="date" className="input" style={{ maxWidth: 170 }} value={date} max={visitDate} onChange={(e) => e.target.value && setDate(e.target.value)} />
          {copy && <span style={{ marginLeft: 'auto' }}><CopyBtn text={copy} label="Copiar débitos" /></span>}
        </div>
        <div className="tiny faint" style={{ marginTop: 6 }}>Registre apenas o que foi medido. Dias sem registro ficam em branco (não repete o valor anterior).</div>
      </div>

      <div className="card"><div className="bold" style={{ marginBottom: 6 }}><Icon name="history" size={15} /> Histórico de débitos, diurese e balanço</div><OutputsHistoryPanel a={a} /></div>

      {active.length === 0 && <div className="card"><Empty>Nenhuma SNG, SVD, dreno ou ostomia em uso.</Empty></div>}

      {active.map((d) => {
        const cat = outputCategory(d.kind)!;
        const x: Draft = draft[d.id] ?? { ml: '', horas: 24, notes: '' };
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
              <button className="btn sm" onClick={() => remove(d)}>{cat === 'ostomia' ? 'Fechada' : 'Retirado'}</button>
            </div>
            <div className="grid2" style={{ marginTop: 8 }}>
              <Field label={`Débito (mL/${x.horas} h)`} hint={prev ? `Anterior (${fmtBR(prev.date)}): ${formatOutput(prev) || '—'}` : undefined}>
                <input className="input" inputMode="decimal" aria-label={`Débito ${deviceLabel(d)}`} value={x.ml} onChange={(e) => set({ ml: e.target.value })} placeholder="mL" />
              </Field>
              <Field label="Observação"><input className="input" value={x.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={cat === 'sng' ? 'Ex.: em sifonagem' : cat === 'svd' ? 'Ex.: grumos' : cat === 'ostomia' ? 'Ex.: estoma corado' : 'Ex.: em aspiração'} /></Field>
            </div>
            <div className="chips" role="group" aria-label={`Período do débito de ${deviceLabel(d)}`} style={{ marginBottom: 6 }}>
              {([24, 12] as const).map((h) => <button key={h} className={`chip ${x.horas === h ? 'on' : ''}`} onClick={() => set({ horas: h })}>{h} h</button>)}
            </div>
            <AspectPicker options={ASPECTS[cat]} value={x.aspecto} onChange={(v) => set({ aspecto: v })} label={`Aspecto ${cat === 'ostomia' ? 'da ostomia' : cat === 'dreno' ? 'do dreno' : `da ${CATEGORY_LABEL[cat]}`}`} />
            {delta !== undefined && <div className="tiny" style={{ marginTop: 6, color: delta > 0 ? 'var(--orange)' : 'var(--green)' }}>{delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {delta > 0 ? '+' : ''}{delta} mL em relação ao registro anterior de {x.horas} h</div>}
            <History recs={recs} />
          </div>
        );
      })}

      <FluidCard a={a} date={date} fluid={fluid} setFluid={setFluid} />

      {<button className="btn primary block" disabled={!dirty} onClick={save}><Icon name="check" size={18} /> Salvar débitos de {fmtBR(date)}</button>}

      <button className="btn block" style={{ marginTop: 10 }} onClick={() => setDev(null)}><Icon name="plus" size={16} /> Adicionar SNG, SVD, dreno ou ostomia</button>

      {removed.length > 0 && (
        <>
          <button className="navbtn small" style={{ marginTop: 12 }} onClick={() => setShowRemoved(!showRemoved)}>{showRemoved ? 'Ocultar' : 'Ver'} dispositivos retirados ({removed.length})</button>
          {showRemoved && removed.map((d) => (
            <div key={d.id} className="card">
              <div className="bold">{upper(deviceLabel(d))} <span className="tag">retirado {fmtBR(d.removedAt)}</span></div>
              <History recs={outputsOf(a, d.id)} open />
            </div>
          ))}
        </>
      )}
      {dev !== undefined && <DeviceEditor a={a} dev={dev ? a.devices.find((x) => x.id === dev) : undefined} kinds={['SNG', 'SVD', 'Dreno tubular', 'Dreno de Blake', 'Dreno pigtail', 'Penrose', 'Dreno torácico', 'Colostomia', 'Ileostomia']} onClose={() => setDev(undefined)} />}
    </div>
  );
}

/** Aspecto: opções em várias linhas (todas visíveis) e "Outro" para digitar. */
function AspectPicker({ options, value, onChange, label }: { options: string[]; value?: string; onChange: (v: string | undefined) => void; label: string }) {
  const custom = !!value && !options.includes(value);
  const [other, setOther] = useState(custom);
  return (
    <Field label={label}>
      <div className="chips" role="group" aria-label={label} style={{ flexWrap: 'wrap' }}>
        {options.map((o) => <button key={o} type="button" className={`chip ${value === o ? 'on' : ''}`} onClick={() => { setOther(false); onChange(value === o ? undefined : o); }}>{o}</button>)}
        <button type="button" className={`chip ${other || custom ? 'on' : ''}`} onClick={() => { const v = !(other || custom); setOther(v); if (!v || !custom) onChange(undefined); }}>Outro…</button>
      </div>
      {(other || custom) && <input className="input" style={{ marginTop: 6 }} aria-label={`${label}: outro`} placeholder="Ex.: seropurulento com grumos" value={custom ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} autoFocus={!custom} />}
    </Field>
  );
}

function History({ recs, open = false }: { recs: OutputRecord[]; open?: boolean }) {
  const [show, setShow] = useState(open);
  if (!recs.length) return null;
  return (
    <div style={{ marginTop: 8 }}>
      <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setShow(!show)}>{show ? 'Ocultar histórico' : `Histórico (${recs.length} dia${recs.length > 1 ? 's' : ''})`}</button>
      {show && (
        <>
          <div className="small" style={{ marginTop: 4 }}>
            {recs.map((r) => <div key={r.id} style={{ padding: '3px 0', borderTop: '0.5px solid var(--sep)' }}><b>{fmtBR(r.date)}</b> – {formatOutput(r) || '—'}</div>)}
          </div>
        </>
      )}
    </div>
  );
}

function FluidCard({ a, date, fluid, setFluid }: { a: Admission; date: ISODate; fluid: Fluid; setFluid: (f: Fluid) => void }) {
  const prev = [...a.postOp].filter((x) => x.date < date && (x.diureseMl !== undefined || x.balancoHidrico !== undefined || x.diurese)).sort((x, y) => (x.date < y.date ? 1 : -1))[0];
  const svd = outputDevices(a).active.find((d) => outputCategory(d.kind) === 'svd');
  const svdToday = svd ? outputOn(a, svd.id, date) : undefined;
  const hasHist = a.postOp.some((d) => d.diurese || d.diureseMl !== undefined || d.balancoHidrico !== undefined);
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
      <Field label="Período da diurese">
        <div className="chips">
          {([24, 12] as const).map((h) => <button key={h} className={`chip ${fluid.horas === h ? 'on' : ''}`} onClick={() => setFluid({ ...fluid, horas: h })}>{h} h</button>)}
        </div>
      </Field>
      <div className="grid2">
        <Field label={`Diurese (mL/${fluid.horas} h)`} hint={svdToday?.ml !== undefined ? `SVD hoje: ${svdToday.ml} mL` : prev?.diureseMl !== undefined ? `Anterior (${fmtBR(prev.date)}): ${prev.diureseMl} mL` : undefined}>
          <input className="input" inputMode="numeric" aria-label="Diurese em mL" value={fluid.ml} onChange={(e) => setFluid({ ...fluid, ml: e.target.value })} placeholder="mL" />
        </Field>
        <Field label="Peso (kg)" hint={a.pesoKg ? `Peso da internação: ${String(a.pesoKg).replace('.', ',')} kg` : 'Para calcular mL/kg/h'}>
          <input className="input" inputMode="decimal" aria-label="Peso em kg" value={fluid.peso} onChange={(e) => setFluid({ ...fluid, peso: e.target.value })} placeholder="kg" />
        </Field>
      </div>
      {(() => {
        const ml = /^\d+$/.test(fluid.ml.trim()) ? Number(fluid.ml.trim()) : undefined;
        const peso = Number(fluid.peso.trim().replace(',', '.'));
        const rate = diureseMlKgH(ml, fluid.horas, Number.isFinite(peso) ? peso : undefined);
        if (ml === undefined) return null;
        if (rate === undefined) return <div className="small muted" style={{ marginBottom: 8 }}>Informe o peso para calcular a diurese em mL/kg/h.</div>;
        return (
          <div className="card tight" style={{ marginBottom: 8, background: 'var(--fill)' }} aria-label="Diurese em mL/kg/h">
            <b style={{ fontSize: 17 }}>{fmtMlKgH(rate)}</b>{rate < 0.5 && <span className="tag red" style={{ marginLeft: 6 }}>abaixo de 0,5 mL/kg/h</span>}
            <div className="tiny faint">{ml} mL ÷ {String(peso).replace('.', ',')} kg ÷ {fluid.horas} h</div>
          </div>
        );
      })()}
      <div className="grid2">
        <Field label="Balanço hídrico (mL)" hint={prev?.balancoHidrico !== undefined ? `Anterior (${fmtBR(prev.date)}): ${fmtBH(prev.balancoHidrico).replace(" ML", " mL")}` : 'Use – para negativo'}>
          <div className="flex" style={{ gap: 4 }}>
            <button type="button" className="btn sm" aria-label="Inverter sinal" onClick={() => { const v = fluid.bh.trim(); setFluid({ ...fluid, bh: v.startsWith('-') ? v.slice(1) : v ? '-' + v.replace(/^\+/, '') : '-' }); }}>±</button>
            <input className="input" inputMode="numeric" aria-label="Balanço hídrico em mL" value={fluid.bh} onChange={(e) => setFluid({ ...fluid, bh: e.target.value })} placeholder="mL" style={{ color: fluid.bh && !Number.isNaN(bhNum) ? (bhNum > 0 ? 'var(--orange)' : bhNum < 0 ? 'var(--accent)' : undefined) : undefined }} />
          </div>
        </Field>
      </div>
      {hasHist && (
        <div style={{ marginTop: 4 }}>
          <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setShow(!show)}>{show ? 'Ocultar histórico' : 'Histórico de diurese e balanço'}</button>
          {show && (
            <>
              <div className="small" style={{ marginTop: 4 }}>
                {[...a.postOp].filter((d) => d.diurese || d.diureseMl !== undefined || d.balancoHidrico !== undefined).sort((x, y) => (x.date < y.date ? 1 : -1)).map((d) => (
                  <div key={d.id} style={{ padding: '3px 0', borderTop: '0.5px solid var(--sep)' }}><b>{fmtBR(d.date)}</b> – {[d.diurese && `diurese ${(d.diurese === 'Ausente' ? 'Anúria' : d.diurese).toLowerCase()}`, d.diureseMl !== undefined && `${d.diureseMl} mL/${d.diureseHoras ?? 24} h${(() => { const r = diureseMlKgH(d.diureseMl, d.diureseHoras ?? 24, d.pesoKg); return r !== undefined ? ` (${fmtMlKgH(r)})` : ''; })()}`, d.balancoHidrico !== undefined && `BH ${fmtBH(d.balancoHidrico).replace(" ML", " mL")}`].filter(Boolean).join(' · ')}</div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Histórico e curva de débitos, diurese e BH: cada um abre ao tocar (nada aparece direto). */
export function OutputsHistoryPanel({ a, initial = null }: { a: Admission; initial?: 'hist' | 'curva' | null }) {
  const { visitDate } = useApp();
  const [open, setOpen] = useState<'hist' | 'curva' | null>(initial);
  const [all, setAll] = useState(false);
  const days = outputsHistory(a, visitDate);
  if (!days.length) return <div className="tiny faint">Sem registros ainda.</div>;
  const list = all ? days : days.slice(0, 5);
  return (
    <div>
      <div className="flex wrap" style={{ gap: 6 }}>
        <button className={`btn sm ${open === 'hist' ? 'primary' : ''}`} aria-expanded={open === 'hist'} onClick={() => setOpen(open === 'hist' ? null : 'hist')}><Icon name="history" size={15} /> Histórico ({days.length} dia{days.length > 1 ? 's' : ''})</button>
        <button className={`btn sm ${open === 'curva' ? 'primary' : ''}`} aria-expanded={open === 'curva'} onClick={() => setOpen(open === 'curva' ? null : 'curva')}><Icon name="chart" size={15} /> Curva</button>
      </div>
      {open === 'hist' && (
        <div className="small" style={{ marginTop: 8 }} aria-label="Histórico de débitos">
          {list.map((d) => (
            <div key={d.date} style={{ padding: '4px 0', borderTop: '0.5px solid var(--sep)' }}>
              <b>{fmtBR(d.date).slice(0, 5)}</b>{d.date === visitDate ? ' (hoje)' : ''} – {d.items.map((x) => `${x.label} ${x.value}`).join(' · ')}
            </div>
          ))}
          {days.length > 5 && <button className="navbtn tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setAll(!all)}>{all ? 'Mostrar só os 5 últimos dias' : `Ver todos (${days.length} dias)`}</button>}
        </div>
      )}
      {open === 'curva' && <OutputCurves a={a} />}
    </div>
  );
}

const PERIODS = [{ d: 7, l: '7 dias' }, { d: 14, l: '14 dias' }, { d: 0, l: 'Tudo' }];

/** Curvas de evolução: débito de cada dispositivo, diurese e balanço hídrico (só valores registrados). */
function OutputCurves({ a }: { a: Admission }) {
  const { visitDate } = useApp();
  const all = outputSeries(a);
  const [period, setPeriod] = useState(7);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [overlay, setOverlay] = useState(false);
  if (!all.length) return null;
  const from = period ? addDays(visitDate, -(period - 1)) : undefined;
  const inRange = all.filter((s) => s.results.some((r) => !from || r.collectedDate >= from));
  const shown = inRange.filter((s) => !hidden.has(s.code));
  const results = shown.flatMap((s) => s.results);
  const deb = shown.filter((s) => s.group === 'debito');
  const toggle = (c: string) => { const n = new Set(hidden); if (n.has(c)) n.delete(c); else n.add(c); setHidden(n); };
  return (
    <div aria-label="Curvas dos débitos">
      <div className="chips" role="group" aria-label="Período das curvas" style={{ marginTop: 6 }}>
        {PERIODS.map((p) => <button key={p.d} className={`chip ${period === p.d ? 'on' : ''}`} onClick={() => setPeriod(p.d)}>{p.l}</button>)}
      </div>
      {inRange.length === 0 ? <Empty>Nenhum registro no período.</Empty> : (
        <>
          <div className="chips" role="group" aria-label="Curvas exibidas" style={{ flexWrap: 'wrap', marginTop: 4 }}>
            {inRange.map((s) => <button key={s.code} className={`chip ${hidden.has(s.code) ? '' : 'on'}`} onClick={() => toggle(s.code)}>{s.code}</button>)}
          </div>
          {deb.length > 1 && (
            <label className="small flex" style={{ gap: 6, alignItems: 'center', margin: '4px 0' }}>
              <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Sobrepor os débitos no mesmo gráfico
            </label>
          )}
          {shown.length === 0 ? <Empty>Selecione uma curva.</Empty> : (
            <div style={{ margin: '6px -6px 0' }}>
              {overlay && deb.length > 1 && <LabChart results={results} codes={deb.map((s) => s.code)} overlay from={from} />}
              {(overlay && deb.length > 1 ? shown.filter((s) => s.group !== 'debito') : shown).map((s) => <LabChart key={s.code} results={s.results} codes={[s.code]} from={from} />)}
            </div>
          )}
          <div className="tiny faint">Só os dias com registro entram na curva; dias sem medida não são preenchidos.</div>
        </>
      )}
    </div>
  );
}
