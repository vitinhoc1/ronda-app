import { SURG_ROLE_LABEL, myLog, setMyRole, type SurgRole } from '../../core/logbook';
// Folhas de edição de itens clínicos (procedimentos, ATB, dispositivos,
// sinais vitais/exame físico, condutas e seções do prontuário).
import { useState } from 'react';
import type { Admission, Antibiotic, ClinicalInfo, Device, PhysicalExam, Procedure, ProcedureStatus, VitalSigns } from '../../core/types';
import { AutoText, CopyBtn, Field, Sheet, Toggle } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import type { Origin } from '../../services/extract';
import { useApp, useStore } from '../ctx';
import { fmtBR, fmtDateTime, poDay, poLabel, uid, upper } from '../../core/util';
import { suggestTasksFromConduct } from '../../core/tasks';
import { parseVitals } from '../../core/prontuario';
import { VITAL_LABEL, VITAL_ORDER, alertsText, mergeVitalSeries, parseVitalsCells, parseVitalsTable, vitalAlerts, vitalsPeriod, vitalsSummary, type VitalPoint } from '../../core/vitals';
import { Icon } from '../components/Icon';

export function ProcedureEditor({ a, proc, onClose, initialTab = 'dados' }: { a: Admission; proc?: Procedure; onClose: () => void; initialTab?: 'dados' | 'descricao' }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const [importing, setImporting] = useState(false);
  const [pendingDoc, setPendingDoc] = useState<{ text: string; origin: Origin; fileName?: string } | null>(null);
  const [p, setP] = useState<Procedure>(proc ?? { id: uid('pr_'), name: '', status: 'realizado', showInEvolution: true, history: [], date: visitDate });
  const set = (k: keyof Procedure, v: unknown) => setP({ ...p, [k]: v });
  const me = store.me();
  const save = () => {
    if (!p.name.trim()) { toast('Informe o nome do procedimento'); return; }
    if (p.status === 'realizado' && !p.date) { toast('Informe a data da cirurgia para calcular o pós-operatório'); return; }
    store.updateAdmission(a.id, (adm) => {
      const now = new Date().toISOString();
      const summary = proc ? diffSummary(proc, p) : 'Cadastrado';
      let cur = p;
      if ((proc?.surgicalDescription ?? '') !== (p.surgicalDescription ?? '')) cur = { ...cur, surgicalDescriptionAt: now };
      if (pendingDoc && cur.surgicalDescription?.trim()) {
        const doc = store.addDoc({ admissionId: a.id, kind: 'descricao_cirurgica', origin: pendingDoc.origin, text: pendingDoc.text, fileName: pendingDoc.fileName });
        cur = { ...cur, surgicalDescriptionDocId: doc.id };
      }
      const next = { ...cur, history: [...cur.history, { at: now, summary }] };
      const i = adm.procedures.findIndex((x) => x.id === p.id);
      if (i >= 0) adm.procedures[i] = next; else adm.procedures.push(next);
      if (p.status === 'realizado' && p.date && !adm.events.some((e) => e.label.startsWith(p.name.slice(0, 10)) && e.date === p.date)) {
        adm.events.push({ id: uid('ev_'), date: p.date, label: p.name });
      }
      if (p.status === 'realizado') adm.awaitingSurgery = adm.procedures.some((x) => x.status === 'programado' && x.id !== p.id);
    }, proc ? 'Procedimento editado' : 'Procedimento cadastrado');
    onClose();
  };
  const po = p.status === 'realizado' ? poDay(p.date, visitDate) : undefined;
  const legacy = ([['description', 'Descrição resumida'], ['findings', 'Achados intraoperatórios'], ['complications', 'Intercorrências'], ['devices', 'Dispositivos e drenos'], ['notes', 'Observações']] as const).filter(([k]) => (proc?.[k] ?? '').trim());
  return (
    <Sheet title={proc ? 'Editar procedimento' : 'Novo procedimento'} onClose={onClose} full right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Procedimento"><input className="input upper" value={p.name} onChange={(e) => set('name', e.target.value)} placeholder="Ex.: Colecistectomia videolaparoscópica" autoFocus={!proc} /></Field>
      <Field label="Situação">
        <div className="flex wrap">
          {(['programado', 'realizado', 'adiado', 'cancelado'] as ProcedureStatus[]).map((s) => (
            <button key={s} className={`chip ${p.status === s ? 'on' : ''}`} onClick={() => set('status', s)}>{s[0].toUpperCase() + s.slice(1)}</button>
          ))}
        </div>
      </Field>
      <div className="grid2">
        <Field label="Data" hint={po !== undefined ? `${poLabel(po)} em ${fmtBR(visitDate)}` : undefined}><input type="date" className="input" value={p.date ?? ''} onChange={(e) => set('date', e.target.value || undefined)} /></Field>
        <Field label="Horário"><input type="time" className="input" value={p.time ?? ''} onChange={(e) => set('time', e.target.value || undefined)} /></Field>
      </div>
      <Field label="Equipe (opcional)"><input className="input" value={p.team ?? ''} onChange={(e) => set('team', e.target.value)} /></Field>
      <Field label="Minha participação (logbook)" hint={p.status === 'realizado' ? 'Cada usuário marca a própria função; entra no Logbook cirúrgico (Ajustes ou Histórico).' : 'Entra no logbook quando o procedimento estiver como realizado.'}>
        <div className="flex wrap">
          <button className={`chip ${!myLog(p, me) ? 'on' : ''}`} onClick={() => setP(setMyRole(p, me, undefined))}>Não participei</button>
          {(Object.keys(SURG_ROLE_LABEL) as SurgRole[]).map((r) => (
            <button key={r} className={`chip ${myLog(p, me)?.role === r ? 'on' : ''}`} onClick={() => setP(setMyRole(p, me, r, myLog(p, me)?.preceptor))}>{SURG_ROLE_LABEL[r]}</button>
          ))}
        </div>
        {myLog(p, me) && <input className="input" style={{ marginTop: 6 }} placeholder="Preceptor (opcional)" aria-label="Preceptor" value={myLog(p, me)?.preceptor ?? ''} onChange={(e) => setP(setMyRole(p, me, myLog(p, me)!.role, e.target.value))} />}
      </Field>

      <div className="section-title" id="desc-cir"><Icon name="doc" size={15} /> Descrição cirúrgica</div>
      {importing ? (
        <div>
          <SourcePicker ocr="texto" hint="Foto, PDF ou texto da descrição cirúrgica. Leitura local, no próprio aparelho." onText={(text, origin, fileName) => {
            const clean = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
            const prev = p.surgicalDescription?.trim();
            set('surgicalDescription', prev ? `${prev}\n\n${clean}` : clean);
            setPendingDoc({ text, origin, fileName });
            setImporting(false);
            toast(prev ? 'Texto importado adicionado ao final – revise' : 'Texto importado – revise antes de salvar');
          }} />
          <button className="btn block" style={{ marginTop: 8 }} onClick={() => setImporting(false)}>Cancelar importação</button>
        </div>
      ) : (
        <>
          <div className="flex wrap" style={{ gap: 6, marginBottom: 8 }}>
            <button className="btn sm" onClick={() => setImporting(true)}><Icon name="doc" size={14} /> Importar PDF / foto / texto</button>
            {p.surgicalDescription?.trim() && <CopyBtn text={() => `DESCRIÇÃO CIRÚRGICA – ${upper(p.name)}${p.date ? ` (${fmtBR(p.date)})` : ''}\n${p.surgicalDescription ?? ''}`} />}
          </div>
          <AutoText label="Descrição cirúrgica" value={p.surgicalDescription ?? ''} onChange={(v) => set('surgicalDescription', v)} minRows={12} autoFocus={initialTab === 'descricao'} placeholder={'Cole, dite ou importe a descrição cirúrgica.'} />
          <div className="tiny faint" style={{ marginTop: 6 }}>
            {p.surgicalDescriptionAt ? `Última alteração: ${fmtDateTime(p.surgicalDescriptionAt)}. ` : ''}
            Registre apenas o que consta na descrição oficial. O texto não é resumido nem entra automaticamente na evolução.
          </div>
          {pendingDoc && <div className="tiny faint">Documento de origem ({pendingDoc.fileName ?? pendingDoc.origin}) será guardado ao salvar.</div>}
        </>
      )}

      {legacy.length > 0 && (
        <details className="card small" style={{ marginTop: 10 }}>
          <summary className="bold">Informações registradas anteriormente ({legacy.length})</summary>
          {legacy.map(([k, label]) => (
            <Field key={k} label={label}><AutoText value={p[k] ?? ''} onChange={(v) => set(k, v)} minRows={1} /></Field>
          ))}
          <button className="btn sm" onClick={() => {
            const txt = legacy.map(([k, label]) => `${label.toUpperCase()}: ${p[k] ?? ''}`).join('\n');
            setP({ ...p, surgicalDescription: [p.surgicalDescription?.trim(), txt].filter(Boolean).join('\n\n'), description: undefined, findings: undefined, complications: undefined, devices: undefined, notes: undefined });
          }}>Mover para a descrição cirúrgica</button>
        </details>
      )}

      <div className="card switch-row" style={{ marginTop: 10 }}><span>Exibir na evolução atual</span><Toggle label="Exibir na evolução" checked={p.showInEvolution} onChange={(v) => set('showInEvolution', v)} /></div>
      {proc && p.history.length > 0 && (
        <div className="card small">
          <h3>Histórico de alterações</h3>
          {p.history.map((h, i) => <div key={i} className="muted">{fmtDateTime(h.at)} – {h.summary}</div>)}
        </div>
      )}
      {proc && store.can('deleteRecords') && (
        <button className="btn danger block" onClick={() => { store.updateAdmission(a.id, (adm) => { adm.procedures = adm.procedures.filter((x) => x.id !== p.id); }, 'Procedimento excluído'); onClose(); }}>
          <Icon name="trash" size={18} /> Excluir procedimento
        </button>
      )}
    </Sheet>
  );
}

const LABELS: Record<string, string> = { team: 'equipe', time: 'horário', description: 'descrição resumida', surgicalDescription: 'descrição cirúrgica', findings: 'achados', complications: 'intercorrências', notes: 'observações', devices: 'dispositivos' };

function diffSummary(a: Procedure, b: Procedure): string {
  const ch: string[] = [];
  (['name', 'date', 'time', 'status', 'team', 'description', 'surgicalDescription', 'findings', 'complications', 'notes', 'devices'] as const).forEach((k) => {
    if ((a[k] ?? '') !== (b[k] ?? '')) ch.push(k === 'name' ? 'nome' : k === 'date' ? `data ${fmtBR(a.date)}→${fmtBR(b.date)}` : k === 'status' ? `situação ${a.status}→${b.status}` : LABELS[k] ?? k);
  });
  return ch.length ? `Alterado: ${ch.join(', ')}` : 'Sem alterações';
}

export function AntibioticEditor({ a, atb, onClose }: { a: Admission; atb?: Antibiotic; onClose: () => void }) {
  const store = useStore();
  const { visitDate } = useApp();
  const [x, setX] = useState<Antibiotic>(atb ?? { id: uid('ab_'), drug: '', start: visitDate, active: true });
  const save = () => {
    if (!x.drug.trim()) return;
    store.updateAdmission(a.id, (adm) => {
      const i = adm.antibiotics.findIndex((y) => y.id === x.id);
      if (i >= 0) adm.antibiotics[i] = x; else adm.antibiotics.push(x);
      if (!atb && x.start) adm.events.push({ id: uid('ev_'), date: x.start, label: `ATB ${x.drug}` });
    }, atb ? 'ATB editado' : 'ATB iniciado');
    onClose();
  };
  return (
    <Sheet title="Antibioticoterapia" onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Antibiótico e dose"><input className="input upper" value={x.drug} onChange={(e) => setX({ ...x, drug: e.target.value })} autoFocus /></Field>
      <div className="grid2">
        <Field label="Início (D1)"><input type="date" className="input" value={x.start ?? ''} onChange={(e) => setX({ ...x, start: e.target.value || undefined })} /></Field>
        <Field label="Duração prevista (dias)"><input type="number" inputMode="numeric" className="input" value={x.plannedDays ?? ''} onChange={(e) => setX({ ...x, plannedDays: e.target.value ? +e.target.value : undefined })} /></Field>
      </div>
      <Field label="Observações"><input className="input" value={x.notes ?? ''} onChange={(e) => setX({ ...x, notes: e.target.value })} /></Field>
      <div className="card switch-row"><span>Em uso</span><Toggle label="Em uso" checked={x.active} onChange={(v) => setX({ ...x, active: v, end: v ? undefined : visitDate })} /></div>
      {atb && store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.updateAdmission(a.id, (adm) => { adm.antibiotics = adm.antibiotics.filter((y) => y.id !== x.id); }, 'ATB removido'); onClose(); }}>Excluir registro</button>}
    </Sheet>
  );
}

export function DeviceEditor({ a, dev, onClose, kinds = ['Dreno', 'SNG', 'SNE', 'SVD', 'CVC', 'PICC', 'Cateter', 'Gastrostomia', 'Colostomia', 'Ileostomia', 'Estomia'] }: { a: Admission; dev?: Device; onClose: () => void; kinds?: string[] }) {
  const store = useStore();
  const { visitDate } = useApp();
  const [x, setX] = useState<Device>(dev ?? { id: uid('dv_'), kind: '', insertedAt: visitDate });
  const save = () => {
    if (!x.kind.trim()) return;
    store.updateAdmission(a.id, (adm) => {
      const i = adm.devices.findIndex((y) => y.id === x.id);
      if (i >= 0) adm.devices[i] = x; else adm.devices.push(x);
    }, dev ? 'Dispositivo editado' : 'Dispositivo registrado');
    onClose();
  };
  return (
    <Sheet title="Dispositivo" onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Tipo">
        <div className="chips" style={{ marginBottom: 6 }}>
          {kinds.map((k) => <button key={k} className={`chip ${x.kind === k ? 'on' : ''}`} onClick={() => setX({ ...x, kind: k })}>{k}</button>)}
        </div>
        <input className="input" value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value })} placeholder="Ex.: Dreno tubular" />
      </Field>
      <Field label="Local / descrição"><input className="input" value={x.site ?? ''} onChange={(e) => setX({ ...x, site: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Instalação"><input type="date" className="input" value={x.insertedAt ?? ''} onChange={(e) => setX({ ...x, insertedAt: e.target.value || undefined })} /></Field>
        <Field label="Retirada"><input type="date" className="input" value={x.removedAt ?? ''} onChange={(e) => setX({ ...x, removedAt: e.target.value || undefined })} /></Field>
      </div>
      <Field label="Observações"><AutoText value={x.notes ?? ''} onChange={(v) => setX({ ...x, notes: v })} minRows={1} /></Field>
      {dev && store.can('deleteRecords') && <button className="btn danger block" onClick={() => { store.updateAdmission(a.id, (adm) => { adm.devices = adm.devices.filter((y) => y.id !== x.id); }, 'Dispositivo excluído'); onClose(); }}>Excluir registro</button>}
    </Sheet>
  );
}

export function VitalsExamEditor({ a, onClose }: { a: Admission; onClose: () => void }) {
  const store = useStore();
  const { visitDate } = useApp();
  const existingV = a.vitals.find((v) => v.date === visitDate);
  const existingE = a.physicalExams.find((e) => e.date === visitDate);
  const [v, setV] = useState<VitalSigns>(existingV ?? {});
  const [e, setE] = useState<Partial<PhysicalExam>>(existingE ?? {});
  const [quick, setQuick] = useState('');
  const [table, setTable] = useState<VitalPoint[] | null>(null);
  const [fromImage, setFromImage] = useState(false);
  const [pick, setPick] = useState(false);
  const [imgErr, setImgErr] = useState('');
  const [droppedVals, setDroppedVals] = useState<string[]>([]);
  const { toast } = useApp();
  /** Print/foto da tabela de sinais vitais: cada valor fica na coluna da sua data/hora. */
  const fromPicture = (text: string, _o: Origin, _n?: string, extra?: { tables?: string[][][] }) => {
    const dropped: string[] = [];
    const pts = (extra?.tables ?? []).flatMap((t) => parseVitalsCells(t, dropped));
    setDroppedVals(dropped);
    const all = pts.length ? pts : parseVitalsTable(text);
    if (!all.length) { setImgErr('Não encontrei a tabela de sinais vitais (cabeçalho com data/hora e uma linha por sinal). Tente um print só da tabela.'); return; }
    const byAt = new Map<string, VitalPoint>();
    for (const p of all) byAt.set(p.at, { at: p.at, v: { ...byAt.get(p.at)?.v, ...p.v } });
    setTable([...byAt.values()].sort((x, y) => (x.at < y.at ? -1 : 1)));
    setFromImage(true); setPick(false); setImgErr('');
    toast(`${byAt.size} aferição(ões) lidas — confira com o print`);
  };
  const editCell = (i: number, k: keyof VitalSigns, val: string) => {
    if (!table) return;
    const next = table.map((p, j) => (j === i ? { ...p, v: { ...p.v, [k]: val.trim() || undefined } } : p));
    setTable(next);
  };
  const fill = () => {
    const t = parseVitalsTable(quick);
    if (t.length) { setTable(t); return; } // tabela do sistema (várias aferições)
    setTable(null);
    const p = parseVitals(quick);
    if (p) setV({ ...v, ...Object.fromEntries(Object.entries(p).filter(([, x]) => x)) });
  };
  const addTable = () => {
    if (!table) return;
    const clean = table.map((p) => ({ at: p.at, v: Object.fromEntries(Object.entries(p.v).filter(([, x]) => x && Number((x as string).replace(',', '.')) > 0)) as VitalSigns })).filter((p) => Object.keys(p.v).length);
    if (!clean.length) return;
    store.updateAdmission(a.id, (adm) => { adm.vitalSeries = mergeVitalSeries(adm.vitalSeries, clean, uid('vs_')); }, `Sinais vitais importados (${table.length} aferições)`);
    onClose();
  };
  const last = [...a.physicalExams].filter((x) => x.date < visitDate).sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  const save = () => {
    const now = new Date().toISOString();
    store.updateAdmission(a.id, (adm) => {
      if (Object.values(v).some(Boolean)) {
        adm.vitals = adm.vitals.filter((x) => x.date !== visitDate);
        adm.vitals.push({ ...v, date: visitDate, at: now });
      }
      const exam = { ...e, date: visitDate, at: now } as PhysicalExam;
      if (['geral', 'neuro', 'cardio', 'resp', 'abdome', 'ferida', 'extremidades', 'outros'].some((k) => (exam as unknown as Record<string, string>)[k]?.trim())) {
        adm.physicalExams = adm.physicalExams.filter((x) => x.date !== visitDate);
        adm.physicalExams.push(exam);
      }
    }, 'Sinais vitais / exame físico registrados');
    onClose();
  };
  const num = (k: keyof VitalSigns, label: string) => (
    <Field label={label}><input className="input" inputMode="decimal" value={v[k] ?? ''} onChange={(ev) => setV({ ...v, [k]: ev.target.value })} /></Field>
  );
  return (
    <Sheet title={`SSVV e exame físico · ${fmtBR(visitDate)}`} onClose={onClose} full right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Colar/ditar sinais vitais" hint="Ex.: PA 120x80 FC 88 FR 16 TAX 36,4 SAT 97% HGT 132 — ou cole a tabela de sinais vitais do sistema (várias datas/horas)">
        <textarea className="textarea small" style={{ minHeight: 60 }} value={quick} onChange={(ev) => { setQuick(ev.target.value); setTable(null); }} aria-label="Colar sinais vitais" />
        <div className="flex" style={{ marginTop: 6 }}>
          <button className="btn sm" disabled={!quick.trim()} onClick={() => { setFromImage(false); fill(); }}>Ler</button>
          <button className="btn sm" onClick={() => { setPick(!pick); setImgErr(''); }}><Icon name="image" size={16} /> Print / foto da tabela</button>
        </div>
      </Field>
      {pick && (
        <div className="card tight">
          <SourcePicker allowText={false} tables looseTables ocr="tabela" tableFilter={(t) => parseVitalsCells(t).length > 0} onText={fromPicture} hint="Print (captura de tela) ou foto da tabela de sinais vitais do sistema, com o cabeçalho das datas/horas. Cole com Ctrl+V / Cmd+V ou use Colar print." />
          {imgErr && <div className="err-note">{imgErr}</div>}
        </div>
      )}
      {table && (
        <div className="card tight" style={{ borderLeft: '3px solid var(--accent)' }}>
          <div className="small bold">Tabela: {table.length} aferições · {vitalsPeriod(table)}</div>
          <div className="small mono" style={{ marginTop: 4 }}>{vitalsSummary(table)}</div>
          {vitalAlerts(table).length > 0 && <div className="small" style={{ marginTop: 4, color: 'var(--red)', fontWeight: 600 }}>ALTERAÇÕES: {alertsText(vitalAlerts(table))}</div>}
          <div className="tiny faint" style={{ marginTop: 4 }}>"0,0" = não aferido (fica fora do resumo e dos alertas).</div>
          {fromImage && (() => {
            const keys = VITAL_ORDER.filter((k) => table.some((p) => p.v[k]) || ['temp', 'fc', 'fr', 'pas', 'pad', 'sat', 'glic'].includes(k));
            return (
              <div style={{ overflowX: 'auto', marginTop: 8 }}>
                <div className="tiny" style={{ color: 'var(--orange)', fontWeight: 600, marginBottom: 4 }}>Lido do print pelo OCR: confira cada valor com a imagem e corrija se preciso. Em branco = não aferido.</div>
                {droppedVals.length > 0 && <div className="tiny" style={{ color: 'var(--red)', fontWeight: 600, marginBottom: 4 }}>Fora da faixa possível, deixado em branco (provável erro de leitura — confira no print): {droppedVals.join('; ')}</div>}
                <table className="small" style={{ borderCollapse: 'collapse', width: '100%' }} aria-label="Conferir sinais vitais lidos">
                  <thead><tr><th style={{ textAlign: 'left' }}>Sinal</th>{table.map((p) => <th key={p.at} className="mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtDateTime(p.at).replace(/\/\d{4}/, '')}</th>)}</tr></thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k}>
                        <td className="bold">{VITAL_LABEL[k]}</td>
                        {table.map((p, i) => <td key={p.at} style={{ padding: 2 }}><input className="input" style={{ minWidth: 56, padding: '4px 6px', textAlign: 'center' }} inputMode="decimal" value={p.v[k] ?? ''} onChange={(ev) => editCell(i, k, ev.target.value)} aria-label={`${VITAL_LABEL[k]} ${fmtDateTime(p.at)}`} /></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
          <button className="btn primary block" style={{ marginTop: 8 }} onClick={addTable}><Icon name="plus" size={16} /> Adicionar ao prontuário</button>
        </div>
      )}
      <div className="grid3">
        {num('temp', 'Temp')}{num('fc', 'FC')}{num('fr', 'FR')}
        {num('pas', 'PAS')}{num('pad', 'PAD')}{num('pam', 'PAM')}
        {num('sat', 'SAT %')}{num('glic', 'GLIC')}
      </div>
      <div className="section-title">Exame físico de hoje</div>
      {last && (
        <div className="card tight small muted">
          Último exame registrado em {fmtBR(last.date)} (não copiado automaticamente).{' '}
          <button className="btn sm" onClick={() => setE({ geral: last.geral, neuro: last.neuro, cardio: last.cardio, resp: last.resp, abdome: last.abdome, ferida: last.ferida, extremidades: last.extremidades, outros: last.outros })}>Usar como base e revisar</button>
        </div>
      )}
      {([['geral', 'Estado geral'], ['neuro', 'Neurológico'], ['cardio', 'Cardiovascular'], ['resp', 'Respiratório'], ['abdome', 'Abdome'], ['ferida', 'Ferida operatória'], ['extremidades', 'Extremidades'], ['outros', 'Outros achados']] as [keyof PhysicalExam, string][]).map(([k, l]) => (
        <Field key={k} label={l}><AutoText value={(e[k] as string) ?? ''} onChange={(val) => setE({ ...e, [k]: val })} minRows={1} upper={store.settings.uppercaseEvolution} /></Field>
      ))}
    </Sheet>
  );
}

export function ConductEditor({ a, onClose }: { a: Admission; onClose: () => void }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const [text, setText] = useState('');
  const [sugg, setSugg] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const save = () => {
    if (!text.trim()) return;
    store.updateAdmission(a.id, (adm) => { adm.conducts.push({ id: uid('c_'), text: text.trim(), at: new Date().toISOString(), date: visitDate }); }, 'Conduta registrada');
    const s = suggestTasksFromConduct(text);
    if (s.length) { setSugg(s); setPicked(new Set(s.map((_, i) => i))); }
    else onClose();
  };
  if (sugg) {
    return (
      <Sheet title="Gerar pendências?" onClose={onClose} right={<button className="navbtn bold" onClick={() => { sugg.forEach((t, i) => picked.has(i) && store.addTask(a.id, t)); toast(`${picked.size} pendência(s) criada(s)`); onClose(); }}>Criar</button>}>
        <p className="small muted">Ronda AI identificou itens da conduta que podem virar pendências. Confirme os que deseja criar.</p>
        <div className="list">
          {sugg.map((t, i) => (
            <label key={i} className="row">
              <input type="checkbox" checked={picked.has(i)} onChange={() => { const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setPicked(n); }} />
              <span className="grow">{t}</span>
            </label>
          ))}
        </div>
      </Sheet>
    );
  }
  const last = [...a.conducts].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  return (
    <Sheet title="Nova conduta" onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      {last && <div className="card tight small muted">Última conduta ({fmtDateTime(last.at)}): {last.text}</div>}
      <AutoText value={text} onChange={setText} minRows={5} upper={store.settings.uppercaseEvolution} autoFocus placeholder="Uma conduta por linha" />
    </Sheet>
  );
}

const SECTION_FIELDS: Record<string, { key: keyof ClinicalInfo; label: string }[]> = {
  hd: [{ key: 'diagnosisMain', label: 'Diagnóstico principal' }, { key: 'diagnosesSecondary', label: 'Diagnósticos secundários (um por linha)' }, { key: 'complications', label: 'Complicações na internação' }, { key: 'investigating', label: 'Hipóteses em investigação' }],
  hpma: [{ key: 'admissionReason', label: 'Motivo da internação' }, { key: 'hpma', label: 'História da moléstia atual' }],
  ap: [{ key: 'comorbidities', label: 'Comorbidades' }, { key: 'surgicalHistory', label: 'Antecedentes cirúrgicos' }, { key: 'previousAdmissions', label: 'Internações anteriores' }, { key: 'meds', label: 'Medicações de uso contínuo' }, { key: 'allergies', label: 'Alergias' }, { key: 'habits', label: 'Tabagismo, etilismo e hábitos' }, { key: 'familyHistory', label: 'Antecedentes familiares' }],
};

export function ClinicalEditor({ a, section, onClose }: { a: Admission; section: 'hd' | 'hpma' | 'ap'; onClose: () => void }) {
  const store = useStore();
  const [c, setC] = useState<ClinicalInfo>({ ...a.clinical });
  const save = () => { store.updateAdmission(a.id, (adm) => { adm.clinical = c; }, `Prontuário editado (${section.toUpperCase()})`); onClose(); };
  return (
    <Sheet title={section === 'hd' ? 'Hipóteses diagnósticas' : section === 'hpma' ? 'HPMA' : 'Antecedentes pessoais'} onClose={onClose} full right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      {SECTION_FIELDS[section].map((f) => (
        <Field key={f.key} label={f.label}><AutoText value={c[f.key] ?? ''} onChange={(v) => setC({ ...c, [f.key]: v })} minRows={f.key === 'hpma' ? 5 : 1} /></Field>
      ))}
    </Sheet>
  );
}
