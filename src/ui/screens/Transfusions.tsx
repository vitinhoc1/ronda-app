// Hemotransfusões na aba Exames: registro (componente + nº de unidades), lista com o controle
// hematimétrico (valor antes → depois, medidos) e atalho para as curvas com os marcadores.
import { useState } from 'react';
import type { Admission, HemoComponent, LabResult, Transfusion } from '../../core/types';
import { HEMO, HEMO_ORDER, txGaps, txLabel, txResponse, type TxPick, type TxResponse } from '../../core/transfusion';
import { DISPLAY_LABEL } from '../../core/labs/format';
import { AutoText, Field, Sheet } from '../components/ui';
import { Icon } from '../components/Icon';
import { useApp, useStore } from '../ctx';
import { fmtBR, todayISO, uid } from '../../core/util';
import { suspectYearShifts } from '../../core/yearFix';

/**
 * Datas salvas com o ano anterior (versões antigas liam "17/12" como do ano passado quando a data da
 * visita era anterior). Mostra o que parece errado e só corrige com o toque do usuário.
 */
export function YearFixCard({ a, labs }: { a: Admission; labs: LabResult[] }) {
  const store = useStore();
  const { toast } = useApp();
  const [hide, setHide] = useState(false);
  const xs = suspectYearShifts(a, labs, todayISO());
  if (hide || !xs.length) return null;
  const nl = xs.reduce((n, x) => n + x.labIds.length, 0);
  const nt = xs.reduce((n, x) => n + x.txIds.length, 0);
  const fix = () => {
    const r = store.fixYears(a.id, xs);
    toast(`Ano corrigido: ${r.labs} exame(s)${r.tx ? `, ${r.tx} transfusão(ões)` : ''}${r.dup ? ` · ${r.dup} repetido(s) removido(s)` : ''}`);
  };
  return (
    <div className="card" style={{ border: '1.5px solid var(--orange)' }} aria-label="Ano das datas">
      <h3 style={{ color: 'var(--orange)' }}><Icon name="alert" size={15} /> Datas com o ano provavelmente errado</h3>
      <div className="small">
        {nl ? `${nl} exame(s)` : ''}{nl && nt ? ' e ' : ''}{nt ? `${nt} transfusão(ões)` : ''} com data um ano antes {a.admitDate ? `da internação (${fmtBR(a.admitDate)})` : 'das outras coletas'}. Na curva aparecem fora de ordem.
      </div>
      <ul className="small" style={{ margin: '6px 0', paddingLeft: 18 }}>
        {xs.map((x) => <li key={x.from}><b>{fmtBR(x.from)}</b> → <b>{fmtBR(x.to)}</b> ({[x.labIds.length && `${x.labIds.length} exame(s)`, x.txIds.length && `${x.txIds.length} transfusão(ões)`].filter(Boolean).join(', ')})</li>)}
      </ul>
      <div className="flex" style={{ gap: 6 }}>
        <button className="btn sm primary" onClick={fix}>Corrigir para {xs[0].to.slice(0, 4)}</button>
        <button className="btn sm" onClick={() => setHide(true)}>Manter como está</button>
      </div>
      <div className="tiny faint" style={{ marginTop: 4 }}>Confira com o laudo. Só a data muda; valores não são alterados.</div>
    </div>
  );
}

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
      {!x.time && (
        <Field label="Exames do mesmo dia (sem hora)">
          <div className="chips">
            <button className={`chip ${!x.beforeLabs ? 'on' : ''}`} onClick={() => setX({ ...x, beforeLabs: undefined })}>Colhidos antes da transfusão</button>
            <button className={`chip ${x.beforeLabs ? 'on' : ''}`} onClick={() => setX({ ...x, beforeLabs: true })}>Colhidos depois (controle)</button>
          </div>
        </Field>
      )}
      <GapPicker a={a} x={x} onChange={(gapAfter) => setX({ ...x, gapAfter })} />
      <Field label="Observações"><AutoText value={x.notes ?? ''} onChange={(v) => setX({ ...x, notes: v })} minRows={1} placeholder="Ex.: indicação, intercorrência" /></Field>
      {tx && store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.updateAdmission(a.id, (adm) => { adm.transfusions = (adm.transfusions ?? []).filter((y) => y.id !== tx.id); }, 'Transfusão excluída'); onClose(); }}>Excluir registro</button>}
    </Sheet>
  );
}

/** Transfusões encontradas no texto importado: conferir data e marcar antes de registrar. */
export function FoundTxReview({ picks, onChange, existing }: { picks: TxPick[]; onChange: (p: TxPick[]) => void; existing?: Transfusion[] }) {
  if (!picks.length) return null;
  const set = (i: number, patch: Partial<TxPick>) => onChange(picks.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="card" style={{ borderLeft: '3px solid var(--red)' }} aria-label="Hemotransfusão encontrada no texto">
      <h3 style={{ margin: 0 }}>🩸 Hemotransfusão no texto</h3>
      <div className="small muted" style={{ margin: '4px 0 6px' }}>Marque as que foram feitas: entram na parte de transfusão (aba Exames) e nas curvas, com a data da linha.</div>
      <div className="list">
        {picks.map((p, i) => {
          const dup = !!p.date && (existing ?? []).some((y) => y.date === p.date && y.component === p.component && y.units === p.units);
          return (
            <div key={i} className="row" style={{ alignItems: 'flex-start', padding: '6px 0' }}>
              <input type="checkbox" checked={p.include && !dup} disabled={dup} onChange={(e) => set(i, { include: e.target.checked })} aria-label={`Registrar ${txLabel(p)}`} style={{ marginTop: 6 }} />
              <div className="grow">
                <div className="flex wrap" style={{ gap: 6, alignItems: 'center' }}>
                  <b>{txLabel(p)}</b>
                  <input type="date" className="input" style={{ width: 'auto', padding: '4px 8px' }} value={p.date} onChange={(e) => set(i, { date: e.target.value, include: !!e.target.value && p.include })} aria-label={`Data de ${txLabel(p)}`} />
                  <button className={`chip ${p.beforeLabs ? 'on' : ''}`} onClick={() => set(i, { beforeLabs: !p.beforeLabs })} title="Define se os exames do mesmo dia contam como antes ou depois da transfusão">{p.beforeLabs ? 'exames do dia: pós-transfusão' : 'exames do dia: pré-transfusão'}</button>
                  {dup && <span className="tag">já registrada</span>}
                </div>
                {!p.date && <div className="tiny" style={{ color: 'var(--red)' }}>Sem data no texto: informe a data.</div>}
                {p.doubt && <div className="tiny" style={{ color: 'var(--orange)', fontWeight: 600 }}>Desmarcada: {p.doubt}.</div>}
                <div className="tiny faint mono">{p.line.slice(0, 140)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Escolha do espaço da curva: entre quais coletas (do exame principal) a transfusão foi feita. */
function GapPicker({ a, x, onChange }: { a: Admission; x: Transfusion; onChange: (gapAfter: string | undefined) => void }) {
  const store = useStore();
  const labs = store.labsOf(a.id);
  const gaps = txGaps(x, labs);
  const code = HEMO[x.component].codes.find((c) => labs.some((l) => l.code === c && l.value !== null));
  const name = code ? DISPLAY_LABEL[code] ?? code : HEMO[x.component].codes.map((c) => DISPLAY_LABEL[c] ?? c).join('/');
  const when = (r: LabResult) => `${fmtBR(r.collectedDate).slice(0, 5)}${r.collectedTime ? ` ${r.collectedTime}` : ''}`;
  // escolha guardada que não aparece mais na lista (data mudou): continua visível para poder desfazer
  const stale = x.gapAfter && !gaps.some((g) => g.after === x.gapAfter);
  return (
    <Field label={`Posição na curva de ${name}`} hint={gaps.length ? 'Entre quais valores a transfusão aparece. Também define o valor de antes e de depois no controle.' : `Sem coletas de ${name} perto de ${fmtBR(x.date)} para escolher.`}>
      <div className="col" style={{ gap: 6 }} role="group" aria-label="Posição na curva">
        <button type="button" className={`chip ${!x.gapAfter ? 'on' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onChange(undefined)}>Automática (pela data{x.time ? ' e hora' : ''})</button>
        {gaps.map((g) => (
          <button key={g.after} type="button" className={`chip ${x.gapAfter === g.after ? 'on' : ''}`} style={{ justifyContent: 'flex-start', height: 'auto', minHeight: 34, whiteSpace: 'normal', textAlign: 'left' }} onClick={() => onChange(g.after)}>
            Entre {when(g.before)} ({name} {g.before.display}) e {when(g.next)} ({name} {g.next.display})
          </button>
        ))}
        {stale && <button type="button" className="chip on" style={{ justifyContent: 'flex-start' }} onClick={() => onChange(undefined)}>Depois da coleta de {fmtBR(x.gapAfter!.slice(0, 10))} {x.gapAfter!.slice(11)} · tocar para voltar ao automático</button>}
      </div>
    </Field>
  );
}
