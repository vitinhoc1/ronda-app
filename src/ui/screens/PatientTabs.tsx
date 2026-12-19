import { LabCurves } from './Charts';
import { OutputsHistoryPanel } from './Outputs';
import { useRef, useState } from 'react';
import { PdfFileError, openPdf, pdfSizeText, readPdfFile } from '../../services/pdfFile';
import type { Admission, ImagingReport, LabResult, PostOpDay } from '../../core/types';
import { OUTCOME_LABEL } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { AutoText, CopyBtn, Empty, Field, Sheet, Toggle } from '../components/ui';
import { Icon } from '../components/Icon';
import { LabChart, LabLine, LabTable } from '../components/Labs';
import { bedLabel } from '../../core/beds';
import { currentLabs, formatLabLine } from '../../core/labs/format';
import { formatImagingHeader } from '../../core/imaging';
import { fmtBR, fmtDateTime, poDay, poLabel, safeLink, uid, upper } from '../../core/util';
import { ProcedureEditor, VitalsExamEditor } from './editors';
import { TransfusionCard, YearFixCard } from './Transfusions';
import { LinkField } from './ImportImaging';
import { rangeFor } from '../../services/labIntegration';
import { fetchForAdmission } from '../useLabPolling';
import { WoundPhotos } from '../components/WoundPhotos';
import { LAB_BY_CODE } from '../../core/labs/catalog';

// ---------------- Evolução ----------------
export function EvolutionTab({ a }: { a: Admission }) {
  const { push } = useApp();
  const [vitals, setVitals] = useState(false);
  const evos = [...a.evolutions].sort((x, y) => (x.at < y.at ? 1 : -1));
  return (
    <div>
      <div className="flex wrap" style={{ gap: 6, marginBottom: 10 }}>
        <button className="btn primary" onClick={() => push({ r: 'evolution', id: a.id })}><Icon name="edit" size={18} /> Nova evolução</button>
        <button className="btn" onClick={() => setVitals(true)}><Icon name="pulse" size={18} /> SSVV / exame físico</button>
      </div>
      <div className="tiny faint" style={{ marginBottom: 6 }}><Icon name="scalpel" size={12} /> Procedimentos cirúrgicos (cadastro, descrição cirúrgica, PO na evolução): aba <b>Cirúrgico</b>.</div>

      <div className="section-title">Evoluções</div>
      <div className="list">
        {evos.length ? evos.map((e) => (
          <button key={e.id} className="row" onClick={() => push({ r: 'evolution', id: a.id, evoId: e.id })}>
            <div className="grow">
              <div className="bold">{fmtBR(e.date)} <span className={`tag ${e.status === 'draft' ? 'orange' : 'green'}`}>{e.status === 'draft' ? 'Rascunho' : 'Confirmada'}</span> {e.source === 'importado' && <span className="tag">Importada</span>}</div>
              <div className="small muted ellipsis">{(e.sections?.evolucao ?? e.text).slice(0, 140)}</div>
            </div>
            <Icon name="chevR" size={16} className="chev" />
          </button>
        )) : <div className="row"><Empty>Nenhuma evolução registrada.</Empty></div>}
      </div>
      {vitals && <VitalsExamEditor a={a} onClose={() => setVitals(false)} />}
    </div>
  );
}

// ---------------- Exames laboratoriais ----------------
export function LabsTab({ a }: { a: Admission }) {
  const store = useStore();
  const { push, visitDate, env, toast } = useApp();
  const [range, setRange] = useState<'hoje' | '24h' | '48h' | '7d' | 'tudo' | 'data'>('48h');
  const [date, setDate] = useState(visitDate);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'linha' | 'tabela' | 'curva'>('linha');
  const [sel, setSel] = useState<LabResult | null>(null);
  const labs = store.labsOf(a.id);
  const cur = currentLabs(labs, visitDate);
  const dates = [...new Set(labs.map((l) => l.collectedDate))].sort(); // da menor data para a maior
  const hist = dates.filter((d) => d !== cur.date);
  const inbox = store.inbox.filter((i) => i.admissionId === a.id);
  const integ = store.settings.labIntegration;

  const search = async () => {
    setBusy(true);
    try {
      const r = await fetchForAdmission(store, env, a.id, rangeFor(range, date));
      toast(r.fresh ? `${r.fresh} resultado(s) novo(s) para revisão` : 'Nenhum resultado novo');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="card">
        <h3><Icon name="search" size={15} /> Buscar exames do paciente</h3>
        {integ.mode === 'off' ? (
          <>
            <div className="small muted" style={{ marginBottom: 8 }}>Integração laboratorial não configurada (exige autorização institucional). Importe manualmente:</div>
          </>
        ) : (
          <>
            {integ.mode === 'demo' && <div className="warn-note">MODO DEMONSTRAÇÃO: resultados fictícios.</div>}
            <div className="chips" style={{ marginBottom: 8 }}>
              {([['hoje', 'Hoje'], ['24h', '24 h'], ['48h', '48 h'], ['7d', '7 dias'], ['tudo', 'Todo histórico'], ['data', 'Data']] as const).map(([v, l]) => <button key={v} className={`chip ${range === v ? 'on' : ''}`} onClick={() => setRange(v)}>{l}</button>)}
            </div>
            {range === 'data' && <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} style={{ marginBottom: 8 }} />}
            <button className="btn primary block" disabled={busy} onClick={() => void search()}><Icon name="refresh" size={18} /> {busy ? 'Consultando…' : 'Buscar exames do paciente'}</button>
            <div className="tiny faint" style={{ marginTop: 4 }}>Usa nome + {a.atendimento ? `atendimento ${a.atendimento}` : store.patientOf(a).prontuario ? `prontuário ${store.patientOf(a).prontuario}` : 'identificador (cadastre atendimento ou prontuário)'}.</div>
          </>
        )}
        <div className="flex wrap" style={{ gap: 6, marginTop: 8 }}>
          <button className="btn sm" onClick={() => push({ r: 'importLabs', id: a.id })}><Icon name="doc" size={15} /> Texto / PDF / foto</button>
          <button className="btn sm" onClick={() => push({ r: 'charts', id: a.id })}><Icon name="chart" size={15} /> Curvas</button>
        </div>
      </div>

      {inbox.map((ib) => (
        <div key={ib.id} className="card" style={{ border: '1.5px solid var(--orange)' }}>
          <h3 style={{ color: 'var(--orange)' }}><Icon name="alert" size={15} /> {ib.results.length} resultado(s) aguardando revisão {ib.demo && '· DEMONSTRAÇÃO'}</h3>
          <div className="small mono pre" style={{ maxHeight: 120, overflow: 'auto' }}>{ib.results.map((r) => `${fmtBR(r.collectedDate)} ${r.code} ${r.display}`).join('\n')}</div>
          <div className="flex" style={{ marginTop: 8 }}>
            <button className="btn sm primary" onClick={() => push({ r: 'importLabs', id: a.id, integration: true })}>Revisar e incorporar</button>
            <button className="btn sm danger" onClick={() => store.removeFromInbox(ib.id)}>Descartar</button>
          </div>
        </div>
      ))}

      <YearFixCard a={a} labs={labs} />

      <div className="card">
        <div className="flex between">
          <h3 style={{ margin: 0 }}>Exames atuais</h3>
          {cur.date && <CopyBtn text={() => formatLabLine(labs, cur.date!)} label="Copiar linha" />}
        </div>
        {cur.date ? (
          <>
            {!cur.isToday && <div className="small" style={{ color: 'var(--orange)', margin: '4px 0' }}>Sem exames novos em {fmtBR(visitDate)}. Últimos resultados de {fmtBR(cur.date)}.</div>}
            <div style={{ marginTop: 6 }}><LabLine results={cur.results} date={cur.date} all={labs} /></div>
          </>
        ) : <Empty>Nenhum exame registrado.</Empty>}
      </div>

      <TransfusionCard a={a} />

      {dates.length > 0 && (
        <>
          <div className="section-title">Histórico de exames</div>
          <div>
            <div className="chips" role="group" aria-label="Ver histórico de exames como" style={{ marginBottom: 8 }}>
              <button className={`chip ${view === 'linha' ? 'on' : ''}`} onClick={() => setView('linha')}>Linhas</button>
              <button className={`chip ${view === 'tabela' ? 'on' : ''}`} onClick={() => setView('tabela')}>Tabela</button>
              <button className={`chip ${view === 'curva' ? 'on' : ''}`} onClick={() => setView('curva')}><Icon name="chart" size={13} /> Curva</button>
            </div>
          </div>
          {view === 'curva' ? (
            <div className="card"><LabCurves admissionId={a.id} inline /></div>
          ) : view === 'linha' && hist.length > 0 ? (
            <div className="card">
              {hist.map((d) => (
                <div key={d} className="flex" style={{ alignItems: 'flex-start', padding: '6px 0', borderTop: '0.5px solid var(--sep)' }}>
                  <div className="grow"><LabLine results={labs} date={d} all={labs} /></div>
                  <CopyBtn text={() => formatLabLine(labs, d)} label="" />
                </div>
              ))}
            </div>
          ) : (
            <div className="card"><LabTable results={labs} dates={dates} onSelect={setSel} /></div>
          )}
        </>
      )}
      <p className="tiny faint">Cores: <span style={{ color: 'var(--red)' }}>acima</span> · <span style={{ color: 'var(--accent)' }}>abaixo</span> da referência · <span style={{ background: 'var(--red)', color: '#fff', padding: '0 3px', borderRadius: 3 }}>crítico</span> · P = parcial. Toque em um valor na tabela para ver detalhes.</p>
      {sel && <LabDetail r={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function LabDetail({ r, onClose }: { r: LabResult; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const doc = r.sourceDocId ? store.docs.get(r.sourceDocId) : undefined;
  const [val, setVal] = useState(r.display);
  const [date, setDate] = useState(r.collectedDate);
  const [showDoc, setShowDoc] = useState(false);
  return (
    <Sheet title={`${LAB_BY_CODE.get(r.code.replace('_ABS', ''))?.label ?? r.code}`} onClose={onClose} right={<button className="navbtn bold" onClick={() => { const n = parseFloat(val.replace(/[<>]/g, '').replace(',', '.')); store.updateLab(r.id, { display: val, value: Number.isFinite(n) ? n : r.value, collectedDate: date }); toast('Exame atualizado'); onClose(); }}>Salvar</button>}>
      <dl className="kv">
        <dt>Nome no laudo</dt><dd>{r.name}</dd>
        <dt>Unidade</dt><dd>{r.unit ?? '–'}</dd>
        <dt>Referência</dt><dd>{r.refText ?? (r.refLow !== undefined || r.refHigh !== undefined ? `${r.refLow ?? ''} – ${r.refHigh ?? ''}` : '–')}</dd>
        <dt>Situação</dt><dd>{r.status}{r.corrected ? ' · corrigido' : ''}{r.flag ? ` · flag ${r.flag}` : ''}</dd>
        <dt>Coleta</dt><dd>{fmtBR(r.collectedDate)} {r.collectedTime ?? ''}</dd>
        <dt>Liberação</dt><dd>{r.releasedAt ? fmtDateTime(r.releasedAt.length > 10 ? r.releasedAt.replace(' ', 'T') : r.releasedAt) || r.releasedAt : '–'}</dd>
        <dt>Importação</dt><dd>{fmtDateTime(r.importedAt)} · {r.source}</dd>
      </dl>
      <div className="spacer" />
      <div className="grid2">
        <Field label="Valor"><input className="input" value={val} onChange={(e) => setVal(e.target.value)} /></Field>
        <Field label="Data da coleta"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {doc && <button className="btn block" onClick={() => setShowDoc(!showDoc)}><Icon name="doc" size={16} /> {showDoc ? 'Ocultar' : 'Ver'} documento original</button>}
      {showDoc && doc && <div className="card mono pre small" style={{ marginTop: 8, maxHeight: 300, overflow: 'auto' }}>{doc.text}</div>}
      <div className="spacer" />
      {store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.deleteLab(r.id); toast('Exame excluído'); onClose(); }}><Icon name="trash" size={16} /> Excluir resultado</button>}
    </Sheet>
  );
}

// ---------------- Imagem ----------------
export function ImagingTab({ a }: { a: Admission }) {
  const store = useStore();
  const { push } = useApp();
  const [open, setOpen] = useState<ImagingReport | null>(null);
  const [full, setFull] = useState<Set<string>>(new Set());
  const list = store.imagingOf(a.id);
  return (
    <div>
      <button className="btn primary block" onClick={() => push({ r: 'importImaging', id: a.id })} style={{ marginBottom: 10 }}><Icon name="plus" size={18} /> Importar laudo (texto, PDF ou foto)</button>
      {list.length ? list.map((r) => (
        <div key={r.id} className="card">
          <div className="flex between" style={{ alignItems: 'flex-start' }}>
            <b>{formatImagingHeader(r.title, r.date)}</b>
            {!r.reviewed && <span className="tag orange">Não revisado</span>}
          </div>
          {r.summary ? <div className="small pre" style={{ marginTop: 6 }}>{r.summary}</div> : <div className="small muted" style={{ marginTop: 6 }}>Sem achados alterados identificados. Veja o laudo completo.</div>}
          {full.has(r.id) && <div className="card tight pre small" style={{ marginTop: 8, background: 'var(--fill)', boxShadow: 'none' }}>{r.fullText}</div>}
          <div className="flex wrap" style={{ gap: 6, marginTop: 8 }}>
            {r.link && <a className="btn sm primary" href={r.link} target="_blank" rel="noopener noreferrer"><Icon name="image" size={15} /> Abrir exame</a>}
            {(() => { const f = r.pdfDocId ? store.docs.get(r.pdfDocId)?.file : undefined; return f && <button className="btn sm primary" onClick={() => openPdf(f)} aria-label={`Abrir PDF do laudo ${r.title}`}><Icon name="doc" size={15} /> PDF do laudo</button>; })()}
            <button className="btn sm" onClick={() => setFull((f) => { const n = new Set(f); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}><Icon name="doc" size={15} /> {full.has(r.id) ? 'Ocultar laudo completo' : 'Ver laudo completo'}</button>
            <button className="btn sm" onClick={() => setOpen(r)}><Icon name="edit" size={15} /> Editar</button>
            <CopyBtn text={`${formatImagingHeader(r.title, r.date)}\n${r.summary}`} />
          </div>
        </div>
      )) : <div className="card"><Empty>Nenhum exame de imagem ou complementar.</Empty></div>}
      {open && <ImagingDetail r={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ImagingDetail({ r, onClose }: { r: ImagingReport; onClose: () => void }) {
  const store = useStore();
  const [title, setTitle] = useState(r.title);
  const [date, setDate] = useState(r.date ?? '');
  const [summary, setSummary] = useState(r.summary);
  const [fullText, setFullText] = useState(r.fullText);
  const [link, setLink] = useState(r.link ?? '');
  const { toast } = useApp();
  const save = () => {
    const l = safeLink(link);
    if (link.trim() && !l) { toast('Link inválido: use um endereço http(s)'); return; }
    store.updateImaging(r.id, { title: title.toUpperCase(), date: date || undefined, summary: summary.toUpperCase(), fullText, link: l, reviewed: true });
    onClose();
  };
  return (
    <Sheet title="Laudo" onClose={onClose} full right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Exame"><input className="input upper" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Data"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Resumo (revisado pelo médico)"><AutoText value={summary} onChange={setSummary} upper minRows={5} /></Field>
      <LinkField value={link} onChange={setLink} />
      <PdfAttach r={r} />
      <Field label="Laudo completo"><AutoText value={fullText} onChange={setFullText} minRows={8} dictation={false} /></Field>
      {store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.deleteImaging(r.id); onClose(); }}><Icon name="trash" size={16} /> Excluir</button>}
    </Sheet>
  );
}

/** PDF do laudo: anexar, abrir, trocar ou retirar (o arquivo fica cifrado no cofre). */
function PdfAttach({ r }: { r: ImagingReport }) {
  const store = useStore();
  const { toast } = useApp();
  const input = useRef<HTMLInputElement>(null);
  // estado local: a ficha de edição não é redesenhada a cada mudança do armazenamento
  const [docId, setDocId] = useState(r.pdfDocId);
  const doc = docId ? store.docs.get(docId) : undefined;
  const file = doc?.file;
  /** Documento só do anexo (sem texto) e sem outro laudo usando: pode ser apagado. */
  const dropOld = () => {
    if (!doc || doc.text.trim() || [...store.imaging.values()].some((x) => x.id !== r.id && (x.pdfDocId === doc.id || x.sourceDocId === doc.id))) return;
    store.removeDoc(doc.id);
  };
  const attach = async (f?: File) => {
    if (!f) return;
    try {
      const pdf = await readPdfFile(f);
      const d = store.addDoc({ admissionId: r.admissionId, kind: 'imagem', origin: 'pdf', text: '', fileName: pdf.name, file: pdf });
      dropOld();
      store.updateImaging(r.id, { pdfDocId: d.id });
      setDocId(d.id);
      toast('PDF anexado ao laudo');
    } catch (e) { toast(e instanceof PdfFileError ? e.message : 'Não foi possível ler o PDF'); }
  };
  return (
    <Field label="PDF do laudo" hint="Guardado cifrado no aparelho e na sincronização da equipe (até 3 MB).">
      {file ? (
        <div className="flex wrap" style={{ gap: 6, alignItems: 'center' }}>
          <button className="btn sm primary" onClick={() => openPdf(file)}><Icon name="doc" size={15} /> Abrir {file.name}</button>
          <span className="tiny faint">{pdfSizeText(file.size)}</span>
          <button className="btn sm" onClick={() => input.current?.click()}>Trocar</button>
          <button className="btn sm danger" onClick={() => { dropOld(); store.updateImaging(r.id, { pdfDocId: undefined }); setDocId(undefined); toast('PDF retirado do laudo'); }}>Retirar</button>
        </div>
      ) : <button className="btn sm" onClick={() => input.current?.click()}><Icon name="plus" size={15} /> Anexar PDF</button>}
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ''; }} aria-label="Escolher PDF do laudo" />
    </Field>
  );
}

// ---------------- Acompanhamento cirúrgico ----------------
/** Procedimentos cirúrgicos (lista, cadastro, descrição cirúrgica e "Exibir na evolução"): aba Cirúrgico. */
function ProceduresSection({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const [proc, setProc] = useState<string | null | undefined>(undefined);
  const [procTab, setProcTab] = useState<'dados' | 'descricao'>('dados');
  const procs = [...a.procedures].sort((x, y) => ((x.date ?? '') < (y.date ?? '') ? -1 : 1));
  return (
    <>
      <div className="section-title"><Icon name="scalpel" size={15} /> Procedimentos cirúrgicos <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => { setProcTab('dados'); setProc(null); }}><Icon name="plus" size={14} /> Adicionar</button></div>
      <div className="list">
        {procs.length ? procs.map((p) => {
          const po = p.status === 'realizado' ? poDay(p.date, visitDate) : undefined;
          return (
            <div key={p.id} className="row">
              <Toggle label="Exibir na evolução" checked={p.showInEvolution} onChange={(v) => store.updateAdmission(a.id, (adm) => { adm.procedures = adm.procedures.map((x) => (x.id === p.id ? { ...x, showInEvolution: v } : x)); })} />
              <div className="grow" style={{ minWidth: 0 }}>
                <button style={{ border: 0, background: 'none', textAlign: 'left', padding: 0, width: '100%', color: 'inherit' }} onClick={() => { setProcTab('dados'); setProc(p.id); }}>
                  <div className="bold">{upper(p.name)}</div>
                  <div className="small muted">{p.date ? fmtBR(p.date) : 'Sem data'}{p.time ? ` ${p.time}` : ''} · {p.status === 'realizado' ? poLabel(po) || 'data futura' : p.status}{p.team ? ` · ${p.team}` : ''}</div>
                </button>
                <button className="btn sm" style={{ marginTop: 6 }} onClick={() => { setProcTab('descricao'); setProc(p.id); }} aria-label={`Descrição cirúrgica de ${p.name}`}>
                  <Icon name="doc" size={14} /> {p.surgicalDescription?.trim() ? 'Ver descrição cirúrgica' : 'Adicionar descrição cirúrgica'}
                </button>
              </div>
              <Icon name="chevR" size={16} className="chev" />
            </div>
          );
        }) : <div className="row"><Empty>Nenhum procedimento. Toque em Adicionar ou importe do prontuário.</Empty></div>}
      </div>
      <p className="tiny faint">Os marcados aparecem na evolução com o PO calculado (dia da cirurgia = D0 PO).</p>

      {proc !== undefined && <ProcedureEditor a={a} proc={proc ? a.procedures.find((x) => x.id === proc) : undefined} initialTab={proc ? procTab : 'dados'} onClose={() => setProc(undefined)} />}
    </>
  );
}

export function SurgeryTab({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const [editing, setEditing] = useState<PostOpDay | null>(null);
  const days = [...a.postOp].sort((x, y) => (x.date < y.date ? 1 : -1));
  const today = a.postOp.find((d) => d.date === visitDate);
  const last = a.procedures.filter((p) => p.status === 'realizado').sort((x, y) => ((x.date ?? '') < (y.date ?? '') ? 1 : -1))[0];
  const drainNames = [...new Set(a.postOp.flatMap((d) => d.drenos.map((x) => x.name)))];
  const series = (name: string) => a.postOp.filter((d) => d.drenos.some((x) => x.name === name && x.ml !== undefined)).map((d) => ({ date: d.date, v: d.drenos.find((x) => x.name === name)!.ml! }));
  const asLabs = (code: string, pts: { date: string; v: number }[]): LabResult[] => pts.map((p, i) => ({ id: `${code}${i}`, admissionId: a.id, code, name: code, value: p.v, display: String(p.v), unit: 'mL', collectedDate: p.date, importedAt: '', status: 'final', source: 'manual' }));
  return (
    <div>
      <div className="card">
        <h3><Icon name="scalpel" size={15} /> Cirurgia</h3>
        {last ? <div><b>{upper(last.name)}</b> · {fmtBR(last.date)} {last.time ?? ''} · <span className="tag purple">{poLabel(poDay(last.date, visitDate))}</span>{last.team && <div className="small muted">Equipe: {last.team}</div>}{last.complications && <div className="small muted">Intercorrências: {last.complications}</div>}</div> : <Empty>Nenhuma cirurgia realizada registrada (cadastre em Procedimentos cirúrgicos, abaixo).</Empty>}
        {a.expectedDischarge && <div className="small" style={{ marginTop: 6 }}>Previsão de alta: <b>{fmtBR(a.expectedDischarge)}</b></div>}
        <div className="flex" style={{ marginTop: 8 }}>
          <label className="small muted">Previsão de alta</label>
          <input type="date" className="input" style={{ maxWidth: 180 }} value={a.expectedDischarge ?? ''} onChange={(e) => store.updateAdmission(a.id, (adm) => { adm.expectedDischarge = e.target.value || undefined; })} />
        </div>
      </div>
      <ProceduresSection a={a} />

      <button className="btn primary block" onClick={() => setEditing(today ?? { id: uid('po_'), date: visitDate, drenos: [] })} style={{ marginBottom: 10 }}>
        <Icon name="edit" size={18} /> {today ? 'Editar registro de hoje' : 'Registrar dia de hoje'}
      </button>
      {drainNames.map((n) => (
        <div key={n}><div className="section-title">Débito – {n}</div><LabChart results={asLabs(n, series(n))} codes={[n]} /></div>
      ))}
      <div className="section-title">Registros diários</div>
      {days.length ? days.map((d) => (
        <button key={d.id} className="card" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => setEditing(d)}>
          <b>{fmtBR(d.date)}</b>{last?.date && <span className="tag purple" style={{ marginLeft: 6 }}>{poLabel(poDay(last.date, d.date))}</span>}
          <div className="small muted">
            {[d.dieta && `Dieta ${d.dieta}`, d.aceitacao && `aceitação ${d.aceitacao}`, d.flatos && `flatos ${d.flatos}`, d.evacuacao && `evacuação ${d.evacuacao}`, d.diurese && `diurese ${d.diurese}${d.diureseMl ? ` (${d.diureseMl} mL)` : ''}`, d.dor && `dor ${d.dor}`, d.nauseasVomitos && `N/V ${d.nauseasVomitos}`, d.ferida && `FO ${d.ferida}`, d.deambulacao && `deambulação ${d.deambulacao}`, d.profilaxiaTEV && `TEV ${d.profilaxiaTEV}`, ...d.drenos.filter((x) => x.ml !== undefined || x.aspecto).map((x) => `${x.name} ${x.ml ?? ''} mL ${x.aspecto ?? ''}`.trim())].filter(Boolean).join(' · ') || 'Sem dados'}
          </div>
        </button>
      )) : <div className="card"><Empty>Nenhum registro diário.</Empty></div>}
      <WoundPhotos a={a} />
      {editing && <PostOpEditor a={a} day={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PostOpEditor({ a, day, onClose }: { a: Admission; day: PostOpDay; onClose: () => void }) {
  const store = useStore();
  const [d, setD] = useState<PostOpDay>(structuredClone(day));
  const save = () => {
    store.updateAdmission(a.id, (adm) => {
      adm.postOp = adm.postOp.filter((x) => x.id !== d.id && x.date !== d.date);
      adm.postOp.push(d);
    }, 'Registro pós-operatório salvo');
    onClose();
  };
  const opt = (k: keyof PostOpDay, label: string, choices: string[]) => (
    <Field label={label}>
      <div className="chips">
        {choices.map((c) => <button key={c} className={`chip ${d[k] === c ? 'on' : ''}`} onClick={() => setD({ ...d, [k]: d[k] === c ? undefined : c })}>{c}</button>)}
      </div>
    </Field>
  );
  return (
    <Sheet title={`Pós-operatório · ${fmtBR(d.date)}`} onClose={onClose} full right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Data"><input type="date" className="input" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} /></Field>
      {opt('dieta', 'Dieta', ['Zero', 'Líquida', 'Pastosa', 'Branda', 'Livre', 'Enteral', 'NPT'])}
      {opt('aceitacao', 'Aceitação', ['Boa', 'Parcial', 'Ruim'])}
      {opt('flatos', 'Flatos', ['Sim', 'Não'])}
      {opt('evacuacao', 'Evacuação', ['Sim', 'Não'])}
      {opt('nauseasVomitos', 'Náuseas / vômitos', ['Não', 'Náuseas', 'Vômitos'])}
      {opt('dor', 'Dor', ['Controlada', 'Leve', 'Moderada', 'Intensa'])}
      {opt('deambulacao', 'Mobilização / deambulação', ['Sim', 'Com auxílio', 'Restrito ao leito'])}
      {opt('profilaxiaTEV', 'Profilaxia TEV', ['Química', 'Mecânica', 'Ambas', 'Contraindicada'])}
      <div className="tiny faint" style={{ margin: '4px 0 10px' }}>Diurese e balanço hídrico: registre na aba <b>Débitos</b>.</div>
      <Field label="Ferida operatória"><input className="input" value={d.ferida ?? ''} onChange={(e) => setD({ ...d, ferida: e.target.value })} /></Field>
      <div className="tiny faint" style={{ margin: '4px 0 10px' }}>Débitos de SNG, SVD e drenos: registre na aba <b>Débitos</b> do paciente.</div>
      {(day.sng || day.sne || day.svd || day.drenos.length > 0) && (
        <details className="card small">
          <summary className="bold">Registros anteriores de sondas e drenos</summary>
      <div className="grid3">
        <Field label="SNG"><input className="input" value={d.sng ?? ''} onChange={(e) => setD({ ...d, sng: e.target.value })} placeholder="débito/aspecto" /></Field>
        <Field label="SNE"><input className="input" value={d.sne ?? ''} onChange={(e) => setD({ ...d, sne: e.target.value })} /></Field>
        <Field label="SVD"><input className="input" value={d.svd ?? ''} onChange={(e) => setD({ ...d, svd: e.target.value })} /></Field>
      </div>
      <div className="section-title">Drenos</div>
      {d.drenos.map((x, i) => (
        <div key={i} className="grid3" style={{ alignItems: 'end' }}>
          <Field label="Dreno"><input className="input" value={x.name} onChange={(e) => { const dr = [...d.drenos]; dr[i] = { ...x, name: e.target.value }; setD({ ...d, drenos: dr }); }} /></Field>
          <Field label="Débito (mL)"><input className="input" inputMode="numeric" value={x.ml ?? ''} onChange={(e) => { const dr = [...d.drenos]; dr[i] = { ...x, ml: e.target.value ? +e.target.value : undefined }; setD({ ...d, drenos: dr }); }} /></Field>
          <Field label="Aspecto"><input className="input" value={x.aspecto ?? ''} onChange={(e) => { const dr = [...d.drenos]; dr[i] = { ...x, aspecto: e.target.value }; setD({ ...d, drenos: dr }); }} /></Field>
        </div>
      ))}
        </details>
      )}
      <Field label="Observações"><AutoText value={d.notes ?? ''} onChange={(v) => setD({ ...d, notes: v })} minRows={2} /></Field>
    </Sheet>
  );
}

// ---------------- Histórico do paciente ----------------
export function PatientHistoryTab({ a }: { a: Admission }) {
  const store = useStore();
  const { push } = useApp();
  const labs = store.labsOf(a.id);
  const others = store.admissionsOfPatient(a.patientId).filter((x) => x.id !== a.id);
  const done = a.tasks.filter((t) => t.state === 'done' && !t.deletedAt).sort((x, y) => ((x.doneAt ?? '') < (y.doneAt ?? '') ? 1 : -1));
  const deleted = a.tasks.filter((t) => t.deletedAt);
  const events = store.audit.filter((e) => e.admissionId === a.id).slice(-60).reverse();
  const [labView, setLabView] = useState<'linha' | 'curva'>('linha');
  return (
    <div>
      <div className="section-title">Evoluções anteriores</div>
      <div className="list">
        {a.evolutions.length ? [...a.evolutions].sort((x, y) => (x.at < y.at ? 1 : -1)).map((e) => (
          <button key={e.id} className="row" onClick={() => push({ r: 'evolution', id: a.id, evoId: e.id })}>
            <div className="grow"><b>{fmtBR(e.date)}</b> <span className="small muted">{e.title}</span></div>
            <Icon name="chevR" size={16} className="chev" />
          </button>
        )) : <div className="row"><Empty>Nenhuma</Empty></div>}
      </div>
      <div className="section-title">Condutas anteriores</div>
      <div className="card">
        {a.conducts.length ? [...a.conducts].sort((x, y) => (x.at < y.at ? 1 : -1)).map((c) => <div key={c.id} style={{ padding: '6px 0', borderTop: '0.5px solid var(--sep)' }}><div className="tiny faint">{fmtDateTime(c.at)}</div><div className="pre small">{c.text}</div></div>) : <Empty>Nenhuma</Empty>}
      </div>
      <div className="section-title">Exames laboratoriais por data</div>
      {labs.length > 0 && (
        <div className="chips" role="group" aria-label="Ver exames como" style={{ marginBottom: 8 }}>
          <button className={`chip ${labView === 'linha' ? 'on' : ''}`} onClick={() => setLabView('linha')}>Linhas</button>
          <button className={`chip ${labView === 'curva' ? 'on' : ''}`} onClick={() => setLabView('curva')}><Icon name="chart" size={13} /> Curva</button>
        </div>
      )}
      <div className="card">
        {labView === 'curva' && labs.length ? <LabCurves admissionId={a.id} inline /> : [...new Set(labs.map((l) => l.collectedDate))].sort().reverse().map((d) => <div key={d} style={{ padding: '4px 0' }}><LabLine results={labs} date={d} /></div>)}
        {!labs.length && <Empty>Nenhum</Empty>}
      </div>
      <div className="section-title">Débitos, diurese e balanço</div>
      <div className="card"><OutputsHistoryPanel a={a} initial="hist" /></div>
      <div className="section-title">Procedimentos</div>
      <div className="card">
        {a.procedures.length ? a.procedures.map((p) => <div key={p.id} className="small" style={{ padding: '4px 0' }}><b>{upper(p.name)}</b> {fmtBR(p.date)} · {p.status}{p.history.length ? <div className="tiny faint">{p.history.map((h) => `${fmtDateTime(h.at)}: ${h.summary}`).join(' · ')}</div> : null}</div>) : <Empty>Nenhum</Empty>}
      </div>
      <div className="section-title">Mudanças de leito</div>
      <div className="card small">
        {a.bedHistory.length ? a.bedHistory.map((b, i) => <div key={i}>{fmtDateTime(b.at)} – {b.from ? `${bedLabel(b.from.includes('|') ? b.from : undefined, store.settings.sectors, b.from.includes('|') ? undefined : b.from)} → ` : ''}{bedLabel(b.to.includes('|') ? b.to : undefined, store.settings.sectors, b.to.includes('|') ? undefined : b.to)}</div>) : <Empty>Nenhuma</Empty>}
      </div>
      <div className="section-title">Pendências concluídas</div>
      <div className="card small">
        {done.length ? done.map((t) => <div key={t.id}>✓ {t.text} <span className="faint">· {fmtDateTime(t.doneAt)}</span></div>) : <Empty>Nenhuma</Empty>}
        {deleted.length > 0 && <div className="tiny faint" style={{ marginTop: 6 }}>Excluídas: {deleted.map((t) => t.text).join('; ')}</div>}
      </div>
      {others.length > 0 && (
        <>
          <div className="section-title">Outras internações deste paciente</div>
          <div className="list">
            {others.map((o) => (
              <button key={o.id} className="row" onClick={() => push({ r: 'archived', id: o.id })}>
                <div className="grow"><b>{o.admitDate ? fmtBR(o.admitDate) : 'Data não informada'}</b> · {OUTCOME_LABEL[o.status]}<div className="small muted">Atend. {o.atendimento ?? '–'} · {o.clinical.diagnosisMain ?? ''}</div></div>
                <Icon name="chevR" size={16} className="chev" />
              </button>
            ))}
          </div>
        </>
      )}
      <div className="section-title">Registro de auditoria</div>
      <div className="card tiny">
        {events.map((e) => <div key={e.id} className="muted">{fmtDateTime(e.at)}{e.user ? ` · ${e.user}` : ''} – {e.action}{e.detail ? `: ${e.detail}` : ''}</div>)}
      </div>
    </div>
  );
}
