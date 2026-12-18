import { useMemo, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, AutoText, CopyBtn, Empty, Field, NavBar, Sheet } from '../components/ui';
import { Icon } from '../components/Icon';
import { SourcePicker } from '../components/SourcePicker';
import { comparePrescriptions, formatPrescription, itemName, mergePrescriptionItems, KIND_LABEL, KIND_ORDER, parsePrescription, type ItemChange, classifyItem } from '../../core/prescription';
import { isMVPrescription, isMVPrescriptionText, parseMVPrescription, parseMVPrescriptionText } from '../../core/prescriptionMV';
import { foldSameLength } from '../../core/labs/parse';
import { atbStatus, prescriptionAntibiotics, syncAntibiotics, wrongPrescriptionAntibiotics, type AtbSync } from '../../core/antibiotics';
import type { Admission, ISODate, Prescription, PrescriptionItem, PrescriptionKind } from '../../core/types';
import { fmtBR, uid, upper } from '../../core/util';

const KIND_ICON: Record<PrescriptionKind, string> = { horario: 'clock', sn: 'alert', acm: 'user', continuo: 'drop', cuidado: 'list' };
const CHANGE_TAG: Record<ItemChange, { cls: string; label: string } | undefined> = {
  novo: { cls: 'blue', label: 'Novo' },
  alterado: { cls: 'orange', label: 'Alterado' },
  mantido: undefined,
};

function previousOf(list: Prescription[], date: ISODate, excludeId?: string): Prescription | undefined {
  return list.filter((p) => p.date < date && p.id !== excludeId).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
}

function KindChips({ value, onChange }: { value: PrescriptionKind; onChange: (k: PrescriptionKind) => void }) {
  return (
    <div className="chips" style={{ flexWrap: 'wrap' }}>
      {KIND_ORDER.map((k) => (
        <button key={k} type="button" className={`chip ${value === k ? 'on' : ''}`} onClick={() => onChange(k)}>{KIND_LABEL[k]}</button>
      ))}
    </div>
  );
}

function ItemRow({ it, change, onClick }: { it: PrescriptionItem; change?: ItemChange; onClick?: () => void }) {
  const tag = change ? CHANGE_TAG[change] : undefined;
  return (
    <button className="row" style={{ alignItems: 'flex-start', textAlign: 'left' }} onClick={onClick}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="small" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{it.text}{it.manual && <span className="tag" style={{ marginLeft: 6 }} title="Digitado à mão no Ronda">manual</span>}</div>
        <ItemDetails it={it} tag={tag} />
      </div>
    </button>
  );
}

/** Quantidade, via, frequência, horários, dia de ATB, diluente, condição e aprazamento. */
function ItemDetails({ it, tag }: { it: PrescriptionItem; tag?: { cls: string; label: string } }) {
  const main = [it.dose, it.route, it.frequency].filter(Boolean).join(' · ');
  return (
    <>
      {(main || it.atbDay || tag || atbStatus(it) === 'sim') && (
        <div className="flex wrap" style={{ gap: 4, marginTop: 4 }}>
          {tag && <span className={`tag ${tag.cls}`}>{tag.label}</span>}
          {atbStatus(it) === 'sim' ? <span className="tag green">ATB{it.atbDay ? ` ${it.atbDay}` : ''}</span> : it.atbDay ? <span className="tag" title="Dia de uso marcado na prescrição">{it.atbDay}</span> : null}
          {main && <span className="tag blue" style={{ fontWeight: 700 }}>{main}</span>}
          {it.times?.map((t) => <span key={t} className="tag">{t}</span>)}
        </div>
      )}
      {!main && !it.atbDay && !tag && !!it.times?.length && <div className="flex wrap" style={{ gap: 4, marginTop: 4 }}>{it.times.map((t) => <span key={t} className="tag">{t}</span>)}</div>}
      {it.kind === 'sn' && it.condition && <div className="tiny" style={{ marginTop: 4, color: 'var(--orange)', fontWeight: 600 }}>{it.condition}</div>}
      {it.diluent && <div className="tiny muted" style={{ marginTop: 3 }}>+ {it.diluent}</div>}
      {it.obs && <div className="tiny muted" style={{ marginTop: 3 }}>Obs.: {it.obs}</div>}
      {it.schedule && <div className="tiny faint" style={{ marginTop: 3 }}>Aprazamento: {it.schedule.join(' · ')}</div>}
    </>
  );
}

// ---------------- Aba Prescrição ----------------
export function PrescriptionTab({ a }: { a: Admission }) {
  const store = useStore();
  const { push, visitDate, ask, toast } = useApp();
  const list = store.prescriptionsOf(a.id);
  const defaultSel = (list.find((p) => p.date <= visitDate) ?? list[0])?.id;
  const [selId, setSelId] = useState<string | undefined>(defaultSel);
  const [editing, setEditing] = useState<PrescriptionItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [showDoc, setShowDoc] = useState(false);
  const sel = list.find((p) => p.id === selId) ?? list.find((p) => p.id === defaultSel);
  const prev = sel ? previousOf(list, sel.date, sel.id) : undefined;
  const cmp = useMemo(() => (sel ? comparePrescriptions(sel.items, prev) : undefined), [sel, prev]);
  const doc = sel?.sourceDocId ? store.docs.get(sel.sourceDocId) : undefined;

  const countChanges = (p: Prescription) => {
    const pv = previousOf(list, p.date, p.id);
    if (!pv) return undefined;
    const c = comparePrescriptions(p.items, pv);
    const n = [...c.changes.values()];
    return { novo: n.filter((x) => x === 'novo').length, alterado: n.filter((x) => x === 'alterado').length, suspenso: c.suspended.length };
  };

  return (
    <div>
      <button className="btn primary block" onClick={() => push({ r: 'importPrescription', id: a.id })} style={{ marginBottom: 10 }}>
        <Icon name="upload" size={18} /> Enviar prescrição (PDF, foto ou texto)
      </button>
      {(() => {
        const wrong = wrongPrescriptionAntibiotics(a, list.flatMap((p) => p.items));
        return wrong.length > 0 && (
          <div className="card" style={{ border: '1.5px solid var(--orange)' }} aria-label="Antibioticoterapia por engano">
            <h3 style={{ color: 'var(--orange)' }}><Icon name="alert" size={15} /> Entraram na antibioticoterapia por engano?</h3>
            <div className="small">Versões anteriores contavam como antibiótico qualquer item com dia de uso (D6/9). Estes não têm nome de antibiótico:</div>
            <ul className="small" style={{ margin: '6px 0', paddingLeft: 18 }}>{wrong.map((x) => <li key={x.id}>{x.drug}</li>)}</ul>
            <div className="flex" style={{ gap: 6 }}>
              <button className="btn sm primary" onClick={() => { const ids = new Set(wrong.map((x) => x.id)); store.updateAdmission(a.id, (adm) => { adm.antibiotics = adm.antibiotics.filter((x) => !ids.has(x.id)); }, `Removidos da antibioticoterapia: ${wrong.map((x) => x.drug).join(', ')}`); toast(`${wrong.length} removido(s) da antibioticoterapia`); }}>Remover da antibioticoterapia</button>
              <button className="btn sm" onClick={() => { const ids = new Set(wrong.map((x) => x.id)); store.updateAdmission(a.id, (adm) => { adm.antibiotics = adm.antibiotics.map((x) => (ids.has(x.id) ? { ...x, notes: `${x.notes} · confirmado` } : x)); }); }}>São antibióticos, manter</button>
            </div>
          </div>
        );
      })()}
      <div className="flex wrap" style={{ gap: 6, marginBottom: 10 }}>
        {sel && <button className="btn sm" onClick={() => push({ r: 'importPrescription', id: a.id, mergeInto: sel.id })}><Icon name="plus" size={15} /> Juntar outra prescrição à de {fmtBR(sel.date).slice(0, 5)}</button>}
        <button className="btn sm" onClick={() => setAdding(true)}><Icon name="edit" size={15} /> Adicionar item manual{sel ? '' : ` (${fmtBR(visitDate).slice(0, 5)})`}</button>
      </div>
      {!sel ? (
        <div className="card"><Empty>Nenhuma prescrição enviada. Envie o PDF da prescrição do dia: cada item é organizado em horário ou se necessário, e o histórico é montado dia a dia.</Empty></div>
      ) : (
        <>
          <div className="card">
            <div className="flex between">
              <h3 style={{ margin: 0 }}><Icon name="pill" size={15} /> Prescrição de {fmtBR(sel.date)}{sel.provisional && <span className="tag orange" style={{ marginLeft: 6 }}>provisória (censo)</span>}</h3>
              <CopyBtn text={() => formatPrescription(sel)} />
            </div>
            {sel.provisional && <div className="small" style={{ color: 'var(--orange)', marginTop: 4 }}>Resumo da coluna de prescrição do censo. Envie a prescrição do MV desta data para substituí-la.</div>}
            <div className="tiny muted" style={{ marginTop: 4 }}>
              {sel.items.length} itens
              {prev && cmp && <> · comparada com {fmtBR(prev.date)}: {[...cmp.changes.values()].filter((x) => x === 'novo').length} novo(s), {[...cmp.changes.values()].filter((x) => x === 'alterado').length} alterado(s), {cmp.suspended.length} suspenso(s)</>}
              {sel.date < visitDate && <span style={{ color: 'var(--orange)' }}> · não é a prescrição de hoje</span>}
            </div>
            {sel.items.filter((i) => i.category === 'dieta').map((i) => (
              <div key={i.id} style={{ marginTop: 8, padding: '8px 10px', borderRadius: 10, background: 'var(--fill)', fontWeight: 700 }}>🍽️ {i.text}{i.frequency ? ` · ${i.frequency}` : ''}</div>
            ))}
          </div>
          {KIND_ORDER.map((k) => {
            const its = sel.items.filter((i) => i.kind === k);
            if (!its.length) return null;
            return (
              <div key={k}>
                <div className="section-title"><Icon name={KIND_ICON[k]} size={13} /> {KIND_LABEL[k]} ({its.length})</div>
                <div className="list">
                  {its.map((it) => <ItemRow key={it.id} it={it} change={cmp?.changes.get(it.id)} onClick={() => setEditing(it)} />)}
                </div>
              </div>
            );
          })}
          {cmp && cmp.suspended.length > 0 && (
            <>
              <div className="section-title" style={{ color: 'var(--red)' }}>Suspensos em relação a {fmtBR(prev!.date)} ({cmp.suspended.length})</div>
              <div className="list">
                {cmp.suspended.map((it) => <div key={it.id} className="row small" style={{ textDecoration: 'line-through', color: 'var(--text-2)', overflowWrap: 'anywhere' }}>{it.text}</div>)}
              </div>
            </>
          )}
          <AiNote>Itens organizados pelo Ronda AI a partir do documento enviado. Confira com a prescrição original; toque em um item para corrigir. O Ronda não prescreve nem altera prescrições.</AiNote>
          <div className="flex wrap" style={{ gap: 6 }}>
            {doc && <button className="btn sm" onClick={() => setShowDoc(!showDoc)}><Icon name="doc" size={15} /> {showDoc ? 'Ocultar' : 'Ver'} documento original</button>}
            {store.can('deleteRecords') && <button className="btn sm danger" onClick={async () => {
              const ok = await ask(`Excluir prescrição de ${fmtBR(sel.date)}?`, [{ label: 'Excluir', value: true, danger: true }]);
              if (ok) { store.deletePrescription(sel.id); setSelId(undefined); toast('Prescrição excluída'); }
            }}><Icon name="trash" size={15} /> Excluir</button>}
          </div>
          {showDoc && doc && <div className="card pre small" style={{ marginTop: 8 }}>{doc.text}</div>}
        </>
      )}

      {list.length > 0 && (
        <>
          <div className="section-title">Histórico de prescrições ({list.length})</div>
          <div className="list">
            {list.map((p) => {
              const c = countChanges(p);
              return (
                <button key={p.id} className="row" onClick={() => { setSelId(p.id); setShowDoc(false); }}>
                  <div className="grow">
                    <b>{fmtBR(p.date)}</b>{p.provisional && <span className="tag orange" style={{ marginLeft: 6 }}>provisória</span>}{p.id === sel?.id && <span className="tag blue" style={{ marginLeft: 6 }}>Aberta</span>}
                    <div className="tiny muted">
                      {p.items.filter((i) => i.kind === 'horario').length} horário · {p.items.filter((i) => i.kind === 'sn').length} se necessário{p.items.some((i) => i.kind === 'acm') ? ` · ${p.items.filter((i) => i.kind === 'acm').length} ACM` : ''} · {p.items.length} itens
                      {c && ` · +${c.novo} novo(s), ${c.alterado} alterado(s), −${c.suspenso} suspenso(s)`}
                    </div>
                  </div>
                  <Icon name="chevR" size={16} className="chev" />
                </button>
              );
            })}
          </div>
        </>
      )}
      {adding && (
        <ItemEditor
          isNew
          item={{ id: uid('rx_'), text: '', name: '', kind: 'horario', category: 'medicamento' }}
          onClose={() => setAdding(false)}
          onSave={(it) => {
            if (sel) store.updatePrescription(sel.id, { items: [...sel.items, it] });
            else { const p = store.addPrescription({ admissionId: a.id, date: visitDate, items: [it] }); setSelId(p.id); }
            store.log('Item manual na prescrição', `${sel?.date ?? visitDate} · ${it.text}`, a.id);
            let added = 0;
            store.updateAdmission(a.id, (adm) => { added = syncAntibiotics(adm, [it], sel?.date ?? visitDate, () => uid('ab_')).added.length; });
            toast(`Item adicionado à prescrição de ${fmtBR(sel?.date ?? visitDate)}${added ? ' · antibiótico na antibioticoterapia' : ''}`);
            setAdding(false);
          }}
          onDelete={() => setAdding(false)}
        />
      )}
      {editing && sel && (
        <ItemEditor
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(it) => {
            store.updatePrescription(sel.id, { items: sel.items.map((x) => (x.id === it.id ? it : x)) });
            if (it.atb === true && editing.atb !== true) {
              let added = 0;
              store.updateAdmission(a.id, (adm) => { added = syncAntibiotics(adm, [it], sel.date, () => uid('ab_')).added.length; });
              if (added) toast('Antibiótico na antibioticoterapia');
            }
            setEditing(null);
          }}
          onDelete={() => { store.updatePrescription(sel.id, { items: sel.items.filter((x) => x.id !== editing.id) }); setEditing(null); }}
        />
      )}
    </div>
  );
}

/** Frequências comuns para tocar (o campo continua livre). */
const FREQ_CHIPS = ['CONTÍNUO', '4/4H', '6/6H', '8/8H', '12/12H', '1X/DIA', 'S/N'];

/** Uma vez ao dia: "1X/DIA", "1X AO DIA", "24/24H", "DIARIO". */
const ONCE = /^(1\s*X\s*(\/|AO|POR)?\s*DIA|24\s*\/\s*24\s*H|1\s*VEZ AO DIA|DIARI[OA])/;
const ONCE_HOURS = ['06', '08', '09', '10', '12', '14', '16', '18', '20', '22', '00'];
/** "6 14, 22h" → ["06h","14h","22h"]; "08:30" fica "08:30". */
function parseTimes(s: string): string[] {
  return s.trim().split(/[\s,;]+/).filter(Boolean).map((h) => (/^\d{1,2}h?$/i.test(h) ? h.replace(/h$/i, '').padStart(2, '0') + 'h' : h.toLowerCase()));
}

function ItemEditor({ item, isNew, onClose, onSave, onDelete }: { item: PrescriptionItem; /** Item manual novo: classificado pelo texto, campos opcionais. */ isNew?: boolean; onClose: () => void; onSave: (it: PrescriptionItem) => void; onDelete: () => void }) {
  const [text, setText] = useState(item.text);
  const [kind, setKind] = useState(item.kind);
  const [kindTouched, setKindTouched] = useState(false);
  const structured = isNew || !!(item.dose || item.route || item.frequency || item.atbDay);
  const [dose, setDose] = useState(item.dose ?? '');
  const [route, setRoute] = useState(item.route ?? '');
  const [freq, setFreq] = useState(item.frequency ?? '');
  const [times, setTimes] = useState((item.times ?? []).join(' '));
  const [cond, setCond] = useState(item.condition ?? '');
  const [atb, setAtb] = useState<boolean | undefined>(item.atb);
  const once = kind !== 'continuo' && kind !== 'sn' && ONCE.test(foldSameLength(upper(freq.trim())));
  const save = () => {
    const t = upper(text.trim());
    if (isNew) {
      if (!t) return onClose();
      // classificado pelo texto; o que foi preenchido nos campos vale mais
      const base = classifyItem(t);
      const tms = kind !== 'continuo' && kind !== 'sn' && times.trim() ? parseTimes(times) : undefined;
      const k = kindTouched ? kind : upper(freq.trim()) === 'CONTÍNUO' ? 'continuo' : base.kind;
      return onSave({
        ...item, ...base, text: t, name: base.category === 'dieta' ? 'DIETA' : itemName(t), kind: k, manual: true, ...(atb !== undefined ? { atb } : {}),
        dose: upper(dose.trim()) || undefined, route: upper(route.trim()) || base.route, frequency: upper(freq.trim()) || base.frequency,
        times: k === 'continuo' || k === 'sn' ? undefined : tms ?? base.times, condition: upper(cond.trim()) || base.condition,
      });
    }
    if (!t) return onDelete();
    const freqEdited = upper(freq.trim()) !== (item.frequency ?? '');
    const timesEdited = times.trim() !== (item.times ?? []).join(' ');
    const parsedTimes = kind !== 'continuo' && kind !== 'sn' && times.trim() ? parseTimes(times) : undefined;
    const c = t === item.text || structured ? {} : classifyItem(t);
    const extra = structured ? {
      dose: upper(dose.trim()) || undefined, route: upper(route.trim()) || undefined, frequency: upper(freq.trim()) || undefined,
      times: parsedTimes,
      condition: upper(cond.trim()) || undefined,
    } : {
      ...(freqEdited ? { frequency: upper(freq.trim()) || undefined } : {}),
      ...(timesEdited || kind === 'continuo' ? { times: parsedTimes } : {}),
    };
    onSave({ ...item, ...c, ...extra, text: t, name: item.category === 'dieta' ? 'DIETA' : itemName(t), kind, atb });
  };
  return (
    <Sheet title={isNew ? 'Novo item (manual)' : 'Item da prescrição'} onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      {isNew && <div className="tiny faint" style={{ marginBottom: 8 }}>Transcreva o item como está na prescrição do sistema. O Ronda só organiza: não prescreve.</div>}
      <Field label="Tipo"><KindChips value={kind} onChange={(k) => { setKind(k); setKindTouched(true); if (k === 'continuo' && !freq.trim()) setFreq('CONTÍNUO'); }} /></Field>
      <Field label="Texto do item"><AutoText value={text} onChange={setText} upper minRows={isNew ? 2 : 3} dictation={false} placeholder={isNew ? 'EX.: CEFTRIAXONA 1G EV 12/12H' : undefined} /></Field>
      {structured && (
        <>
          <div className="flex" style={{ gap: 8 }}>
            <Field label="Quantidade"><input className="input" value={dose} onChange={(e) => setDose(e.target.value)} /></Field>
            <Field label="Via"><input className="input" value={route} onChange={(e) => setRoute(e.target.value)} /></Field>
          </div>
          {kind === 'sn' && <Field label="Condição (se necessário)"><input className="input" value={cond} onChange={(e) => setCond(e.target.value)} /></Field>}
        </>
      )}
      <Field label="Frequência">
        <input className="input" value={freq} onChange={(e) => setFreq(e.target.value)} placeholder="8/8H, CONTÍNUO 10 ML/H…" />
        <div className="chips" style={{ flexWrap: 'wrap', marginTop: 6 }}>
          {FREQ_CHIPS.map((f) => (
            <button key={f} type="button" className={`chip ${upper(freq.trim()).startsWith(f) ? 'on' : ''}`} onClick={() => {
              setFreq(f);
              if (f === 'CONTÍNUO') { setKind('continuo'); setTimes(''); setKindTouched(true); } else if (f === 'S/N') { setKind('sn'); setKindTouched(true); } else if (kind === 'continuo' || kind === 'sn') setKind('horario');
              if (f === '1X/DIA' && times.trim().split(/[\s,;]+/).length > 1) setTimes(''); // escolher um horário abaixo
            }}>{f === 'CONTÍNUO' ? 'Contínuo' : f}</button>
          ))}
        </div>
      </Field>
      {once && (
        <Field label="Horário (1x ao dia)">
          <div className="chips" style={{ flexWrap: 'wrap' }} aria-label="Horário da dose diária">
            {ONCE_HOURS.map((h) => <button key={h} type="button" className={`chip ${times.trim() === `${h}h` || times.trim() === h ? 'on' : ''}`} onClick={() => setTimes(`${h}h`)}>{h}h</button>)}
          </div>
        </Field>
      )}
      {kind !== 'continuo' && kind !== 'sn' && <Field label={once ? 'Outro horário' : 'Horários'}><input className="input" placeholder={once ? '09' : '06 14 22'} value={times} onChange={(e) => setTimes(e.target.value)} /></Field>}
      <Field label="Antibiótico?" hint={atb === undefined ? (atbStatus({ ...item, text: upper(text), atb: undefined }) === 'sim' ? 'Reconhecido pelo nome como antibiótico.' : 'Pelo nome não é antibiótico.') : undefined}>
        <div className="chips">
          <button type="button" className={`chip ${atb === true ? 'on' : ''}`} onClick={() => setAtb(atb === true ? undefined : true)}>Sim</button>
          <button type="button" className={`chip ${atb === false ? 'on' : ''}`} onClick={() => setAtb(atb === false ? undefined : false)}>Não</button>
        </div>
      </Field>
      {!isNew && <button className="btn danger block" onClick={onDelete}><Icon name="trash" size={16} /> Remover item</button>}
    </Sheet>
  );
}

// ---------------- Importação ----------------
interface Draft { date: string; items: (PrescriptionItem & { include: boolean })[]; skipped: string[]; text: string; origin: 'texto' | 'pdf' | 'imagem'; fileName?: string; mv?: boolean; patientName?: string; bed?: string }

export function ImportPrescription({ admissionId, mergeInto }: { admissionId: string; /** Juntar os itens a esta prescrição (complementar), sem criar outra. */ mergeInto?: string }) {
  const store = useStore();
  const { pop, toast, ask } = useApp();
  const [d, setD] = useState<Draft | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const a = store.admissions.get(admissionId);
  if (!a) return null;
  const list = store.prescriptionsOf(admissionId);
  const target = mergeInto ? list.find((p) => p.id === mergeInto) : undefined;
  const mergeNote = target && <div className="card tight small" style={{ border: '1.5px solid var(--blue)' }}><Icon name="plus" size={14} /> Os itens serão <b>juntados à prescrição de {fmtBR(target.date)}</b> ({target.items.length} itens); os que já estão lá não se repetem.</div>;

  if (!d) {
    return (
      <div className="screen with-nav">
        <NavBar title={target ? 'Juntar prescrição' : 'Enviar prescrição'} />
        <div className="card tight"><b>{store.patientOf(a).name}</b></div>
        {mergeNote}
        <SourcePicker
          ocr="tabela"
          onText={(text, origin, fileName, extra) => {
            // PDF do sistema MV: leitura pelas colunas (quantidade, via, frequência, horários, aprazamento)
            if (extra?.pdfPages && isMVPrescription(extra.pdfPages)) {
              const r = parseMVPrescription(extra.pdfPages, text);
              if (r.items.length) {
                setD({ date: r.date ?? '', items: r.items.map((i) => ({ ...i, include: true })), skipped: r.skipped, text, origin, fileName, mv: true, patientName: r.patientName, bed: r.bed });
                return;
              }
            }
            // texto copiado do MV (colunas misturadas nas linhas)
            if (isMVPrescriptionText(text)) {
              const r = parseMVPrescriptionText(text);
              if (r.items.length) {
                setD({ date: r.date ?? '', items: r.items.map((i) => ({ ...i, include: true })), skipped: r.skipped, text, origin, fileName, mv: true, patientName: r.patientName, bed: r.bed });
                return;
              }
            }
            const r = parsePrescription(text);
            setD({ date: r.date ?? '', items: r.items.map((i) => ({ ...i, include: true })), skipped: r.skipped, text, origin, fileName });
          }}
          hint="PDF da prescrição exportada do sistema, foto/print ou texto copiado. A leitura é feita no aparelho. Cada item é classificado como horário, se necessário, contínuo ou dieta/cuidados."
        />
      </div>
    );
  }

  const prev = d.date ? previousOf(list, d.date) : list[0];
  const cmp = comparePrescriptions(d.items.filter((i) => i.include), prev);
  const setItem = (id: string, patch: Partial<PrescriptionItem & { include: boolean }>) => setD({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });

  /** Junta os itens a uma prescrição já salva (mesmo dia: complementar, corrigida…). */
  const mergeTo = (t: Prescription, items: PrescriptionItem[]) => {
    const doc = store.addDoc({ admissionId, kind: 'prescricao', origin: d.origin, text: d.text, fileName: d.fileName });
    const r = mergePrescriptionItems(t.items, items);
    store.updatePrescription(t.id, { items: r.items, extraDocIds: [...(t.extraDocIds ?? []), doc.id] });
    store.log('Prescrição juntada', `${t.date} · +${r.added} item(ns)${r.repeated ? `, ${r.repeated} já existiam` : ''}`, admissionId);
    return r;
  };
  const syncAtb = (items: PrescriptionItem[], date: ISODate) => {
    // antibióticos da prescrição → ANTIBIOTICOTERAPIA (só acrescenta/completa; nunca encerra)
    let atb: AtbSync = { added: [], updated: [] };
    store.updateAdmission(admissionId, (adm) => { atb = syncAntibiotics(adm, items, date, () => uid('ab_')); });
    if (atb.added.length || atb.updated.length) store.log('Antibióticos da prescrição', [...atb.added.map((x) => `+ ${x.drug}`), ...atb.updated.map((x) => `${x.drug}: ${x.what}`)].join(' · '), admissionId);
    return atb.added.length ? ` · ${atb.added.length} antibiótico(s) na antibioticoterapia` : atb.updated.length ? ' · antibioticoterapia completada' : '';
  };

  const save = async () => {
    const items = d.items.filter((i) => i.include && i.text.trim()).map(({ include: _include, ...rest }) => ({ ...rest, text: upper(rest.text.trim()) }));
    if (!items.length) { toast('Nenhum item selecionado'); return; }
    if (target) {
      const r = mergeTo(target, items);
      const atbMsg = syncAtb(items, target.date);
      toast(`Juntado à prescrição de ${fmtBR(target.date)}: ${r.added} item(ns) novo(s)${r.repeated ? `, ${r.repeated} já existia(m)` : ''}${atbMsg}`);
      pop();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) { toast('Informe a data da prescrição'); return; }
    // prescrição provisória do censo: a prescrição completa (MV) a substitui
    let replaced = 0;
    for (const p of list.filter((x) => x.provisional && x.date === d.date)) { store.deletePrescription(p.id); replaced++; }
    const olderProv = list.filter((x) => x.provisional && x.date < d.date && !list.some((y) => !y.provisional && y.date >= x.date && y.date <= d.date));
    if (olderProv.length) {
      const choice = await ask(`Há prescrição provisória do censo de ${olderProv.map((x) => fmtBR(x.date)).join(', ')}`, [{ label: 'Substituir pela que estou enviando', value: 'replace' as const, danger: true }, { label: 'Manter as duas', value: 'keep' as const }], `A prescrição enviada é de ${fmtBR(d.date)}. Substituir apaga a resumida do censo; manter deixa a provisória no histórico.`);
      if (!choice) return;
      if (choice === 'replace') for (const p of olderProv) { store.deletePrescription(p.id); replaced++; }
    }
    const same = list.find((p) => p.date === d.date && !p.provisional);
    if (same) {
      const choice = await ask(`Já existe prescrição de ${fmtBR(d.date)}`, [{ label: 'Juntar com a existente', value: 'merge' as const }, { label: 'Substituir a anterior', value: 'replace' as const, danger: true }, { label: 'Manter as duas separadas', value: 'both' as const }], 'Juntar: os itens novos entram na prescrição já salva (complementar do mesmo dia); os repetidos não duplicam.');
      if (!choice) return;
      if (choice === 'merge') {
        const r = mergeTo(same, items);
        const atbMsg = syncAtb(items, d.date);
        toast(`Juntado à prescrição de ${fmtBR(d.date)}: ${r.added} item(ns) novo(s)${r.repeated ? `, ${r.repeated} já existia(m)` : ''}${atbMsg}`);
        pop();
        return;
      }
      if (choice === 'replace') store.deletePrescription(same.id);
    }
    const doc = store.addDoc({ admissionId, kind: 'prescricao', origin: d.origin, text: d.text, fileName: d.fileName });
    store.addPrescription({ admissionId, date: d.date, items, sourceDocId: doc.id });
    const atbMsg = syncAtb(items, d.date);
    toast(`Prescrição de ${fmtBR(d.date)} salva (${items.length} itens)${replaced ? ' · substituiu a provisória do censo' : ''}${atbMsg}`);
    pop();
  };

  return (
    <div className="screen with-nav">
      <NavBar title="Conferir prescrição" back="Voltar" onBack={() => setD(null)} right={<button className="navbtn bold" onClick={() => void save()}>Salvar</button>} />
      {mergeNote}
      <AiNote>Ronda AI separou {d.items.length} item(ns){d.mv ? ' lendo as colunas da prescrição do sistema MV (quantidade, via, frequência, horários e aprazamento)' : ''}. Confira com a prescrição original antes de salvar.</AiNote>
      {(() => {
        // dia de uso marcado e nome que não é de antibiótico: perguntar (continua na lista depois de respondido)
        const doubt = d.items.filter((i) => i.include && atbStatus({ ...i, atb: undefined }) === 'duvida');
        return doubt.length > 0 && (
          <div className="card tight small" style={{ border: '1.5px solid var(--orange)' }} aria-label="É antibiótico?">
            <b>Medicamentos com dia de uso marcado: algum é antibiótico?</b>
            <div className="tiny faint" style={{ marginBottom: 6 }}>O dia de uso (D6/9) aparece em qualquer medicamento. Só os marcados "Sim" entram na antibioticoterapia.</div>
            {doubt.map((i) => (
              <div key={i.id} className="flex" style={{ gap: 6, alignItems: 'center', padding: '4px 0', borderTop: '0.5px solid var(--sep)' }}>
                <div className="grow" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{i.text} <span className="tag">{i.atbDay}</span></div>
                <div className="chips" style={{ flexShrink: 0, overflow: 'visible' }}>
                  <button className={`chip ${i.atb === true ? 'on' : ''}`} onClick={() => setItem(i.id, { atb: true })}>Sim</button>
                  <button className={`chip ${i.atb === false ? 'on' : ''}`} onClick={() => setItem(i.id, { atb: false })}>Não</button>
                </div>
              </div>
            ))}
          </div>
        );
      })()}
      {(() => {
        const ab = d.date ? prescriptionAntibiotics(d.items.filter((i) => i.include), d.date) : [];
        return ab.length > 0 && (
          <div className="card tight small" aria-label="Antibióticos da prescrição">
            <b>💊 Antibióticos → Antibioticoterapia:</b> {ab.map((x) => `${x.drug}${x.start ? ` (início ${fmtBR(x.start)}${x.day ? `, D${x.day}${x.plannedDays ? `/${x.plannedDays}` : ''}` : ''})` : ' (início não informado)'}`).join('; ')}.
            <div className="tiny faint">Entram ao salvar; os já cadastrados só têm início/dias completados se estiverem em branco. Nenhum é encerrado sozinho.</div>
          </div>
        );
      })()}
      {d.patientName && !samePerson(d.patientName, store.patientOf(a).name) && (
        <div className="err-note" style={{ marginBottom: 8 }}><b>Atenção:</b> esta prescrição parece ser de outro paciente ({d.patientName}{d.bed ? ` · leito ${d.bed}` : ''}). Confira antes de salvar em {store.patientOf(a).name}.</div>
      )}
      {!target && <Field label="Data da prescrição" hint={d.date ? undefined : 'Data não encontrada no documento: informe.'}>
        <input type="date" className="input" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />
      </Field>}
      {prev && !target && <div className="tiny muted" style={{ marginBottom: 6 }}>Comparando com a prescrição de {fmtBR(prev.date)}: {[...cmp.changes.values()].filter((x) => x === 'novo').length} novo(s), {[...cmp.changes.values()].filter((x) => x === 'alterado').length} alterado(s), {cmp.suspended.length} suspenso(s).</div>}
      {d.items.map((it) => {
        const ch = cmp.changes.get(it.id);
        const tag = ch ? CHANGE_TAG[ch] : undefined;
        return (
          <div key={it.id} className="card" style={{ opacity: it.include ? 1 : 0.5 }}>
            <div className="flex" style={{ alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={it.include} onChange={(e) => setItem(it.id, { include: e.target.checked })} style={{ marginTop: 10 }} aria-label="Incluir item" />
              <div className="grow" style={{ minWidth: 0 }}>
                <AutoText value={it.text} onChange={(v) => setItem(it.id, { text: v })} upper minRows={1} dictation={false} />
                <div style={{ marginTop: 6 }}><KindChips value={it.kind} onChange={(k) => setItem(it.id, { kind: k })} /></div>
                <ItemDetails it={it} tag={tag} />
              </div>
            </div>
          </div>
        );
      })}
      <button className="btn block" onClick={() => setD({ ...d, items: [...d.items, { id: uid('rx_'), text: '', name: '', kind: 'horario', category: 'medicamento', include: true }] })}><Icon name="plus" size={16} /> Adicionar item</button>
      {cmp.suspended.length > 0 && (
        <div className="card small" style={{ marginTop: 10 }}>
          <b style={{ color: 'var(--red)' }}>Suspensos em relação a {fmtBR(prev!.date)}:</b>
          {cmp.suspended.map((s) => <div key={s.id} style={{ textDecoration: 'line-through', color: 'var(--text-2)' }}>{s.text}</div>)}
        </div>
      )}
      {d.skipped.length > 0 && (
        <>
          <button className="btn sm" style={{ marginTop: 10 }} onClick={() => setShowSkipped(!showSkipped)}>{showSkipped ? 'Ocultar' : 'Ver'} linhas ignoradas ({d.skipped.length})</button>
          {showSkipped && (
            <div className="list" style={{ marginTop: 6 }}>
              {d.skipped.map((l, i) => (
                <div key={i} className="row small">
                  <span className="grow" style={{ overflowWrap: 'anywhere' }}>{l}</span>
                  <button className="btn sm" onClick={() => { const t = upper(l); setD({ ...d, skipped: d.skipped.filter((_, j) => j !== i), items: [...d.items, { id: uid('rx_'), text: t, name: itemName(t), ...classifyItem(t), include: true }] }); }}>Incluir</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <div className="spacer" />
      <button className="btn primary block" onClick={() => void save()}><Icon name="check" size={18} /> Salvar prescrição de {d.date ? fmtBR(d.date) : '—'}</button>
    </div>
  );
}

/** Mesmo paciente? Compara primeiro e último nome (sem acentos). */
function samePerson(a: string, b: string): boolean {
  const t = (x: string) => foldSameLength(x.toUpperCase()).replace(/[^A-Z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  const A = t(a), B = t(b);
  if (!A.length || !B.length) return true;
  return A[0] === B[0] && (A[A.length - 1] === B[B.length - 1] || A.includes(B[B.length - 1]) || B.includes(A[A.length - 1]));
}
