import { useMemo, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, NavBar, Empty } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { parseLabText, type ParsedLab } from '../../core/labs/parse';
import { addPickedTransfusions, transfusionsInText, txPicks, type TxPick } from '../../core/transfusion';
import { FoundTxReview } from './Transfusions';
import { flagImplausible, hasLowConf } from '../../core/ocrFix';
import { OcrReview } from '../components/OcrReview';
import type { OcrExtra } from '../components/SourcePicker';
import { compareWithExisting, type MergeKind } from '../../core/labs/merge';
import { collectionKey, collectionsOn, formatLabLine } from '../../core/labs/format';
import { LAB_BY_CODE } from '../../core/labs/catalog';
import { bedLabel } from '../../core/beds';
import { fmtBR, nameKey, norm, todayISO, uid } from '../../core/util';
import { similarity } from '../../core/patientList';
import type { LabResult } from '../../core/types';
import { Icon } from '../components/Icon';
import { censusToRecord, type CensusRow } from '../../core/census';
import { CensusRowPicker, censusRowFor, censusRowsOf, isCensusTable } from '../components/CensusPick';
import { tap } from '../../services/haptics';

interface Row { p: ParsedLab; include: boolean; kind: MergeKind; existingId?: string; date: string; display: string }

const KIND: Record<MergeKind, [string, string]> = {
  novo: ['Novo', 'green'], duplicado: ['Já cadastrado', ''], atualiza: ['Atualiza parcial/corrigido', 'blue'], diverge: ['Diverge do cadastrado', 'red'],
};

export function ImportLabs({ admissionId, integration }: { admissionId?: string; integration?: boolean }) {
  const store = useStore();
  const { pop, toast, visitDate } = useApp();
  const [admId, setAdmId] = useState<string | undefined>(admissionId);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [src, setSrc] = useState<{ text: string; origin: LabResult['source']; fileName?: string; inboxId?: string } | null>(null);
  const [defaultDate, setDefaultDate] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [suggest, setSuggest] = useState<string | undefined>();
  const [showRaw, setShowRaw] = useState(false);
  const [ocr, setOcr] = useState<OcrExtra>({});
  /** Foto do censo: só a coluna EXAMES é lida (as outras colunas não se misturam aos resultados). */
  const [censusSel, setCensusSel] = useState<{ rows: CensusRow[]; origin: 'texto' | 'pdf' | 'imagem'; fileName?: string; x?: OcrExtra } | null>(null);
  const [censusNote, setCensusNote] = useState('');
  const [censusName, setCensusName] = useState('');
  /** Hemotransfusão escrita junto dos exames ("15/12: 2CH | HB 8,0"). */
  const [txp, setTxp] = useState<TxPick[]>([]);

  const build = (results: ParsedLab[], id: string) => {
    const decisions = compareWithExisting(results, store.labsOf(id));
    setRows(decisions.map((d) => ({
      p: d.parsed,
      include: d.kind === 'novo' || d.kind === 'atualiza' ? !d.parsed.conflict && !(d.parsed as { doubt?: string }).doubt : false,
      kind: d.kind,
      existingId: d.kind === 'atualiza' ? d.existing?.id : undefined,
      date: d.parsed.collectedDate ?? '',
      display: d.parsed.display,
    })));
  };

  const fromText = (text: string, origin: 'texto' | 'pdf' | 'imagem', fileName?: string, x?: OcrExtra & { tables?: string[][][] }) => {
    setCensusNote('');
    setCensusName('');
    const crows = censusRowsOf(text, origin, x?.tables);
    if (crows.length) {
      const cur = admId ? store.admissions.get(admId) : undefined;
      const i = censusRowFor(crows, cur ? store.patientOf(cur).name : undefined);
      if (i < 0) { setOcr(x ?? {}); setCensusSel({ rows: crows, origin, fileName, x }); return; }
      fromCensus(crows, i, origin, fileName, x);
      return;
    }
    parseText(text, origin, fileName, x);
  };

  /** Linha do censo → exames laboratoriais da coluna EXAMES, cada um com a data escrita ("08/12: HB 7,0 | …"). */
  const fromCensus = (crows: CensusRow[], i: number, origin: 'texto' | 'pdf' | 'imagem', fileName?: string, x?: OcrExtra) => {
    setCensusSel(null);
    const row = crows[i];
    const rec = censusToRecord(row, visitDate, { abbrev: store.settings.medAbbrev });
    const labs = rec.merged.labs ?? '';
    setCensusName(row.name ?? '');
    setCensusNote(`Censo reconhecido${row.name ? ` (${row.name}${row.bed ? ` · leito ${row.bed}` : ''})` : ''}: lida só a coluna EXAMES.${labs ? '' : ' Nenhum exame laboratorial com data foi encontrado nela.'}`);
    // paciente sugerido pelo nome da linha (nunca escolhido sozinho se já houver um selecionado)
    const byName = row.name ? store.activeAdmissions().find((ad) => similarity(nameKey(store.patientOf(ad).name), nameKey(row.name!)) >= 0.6) : undefined;
    parseText(labs, origin, fileName, x, byName?.id);
  };

  const parseText = (text: string, origin: 'texto' | 'pdf' | 'imagem', fileName?: string, x?: OcrExtra, byName?: string) => {
    setOcr(x ?? {});
    const r0 = parseLabText(text, { aliases: store.settings.labAliases, refDate: visitDate });
    setTxp(txPicks(transfusionsInText(text, visitDate)));
    // valor fora do possível ("HB 95") fica duvidoso: desmarcado e destacado, nunca aceito sozinho
    const r = { ...r0, results: flagImplausible(r0.results) };
    setWarnings(r.warnings);
    setSrc({ text: r.cleanText, origin, fileName });
    // Sugestão de paciente pelo texto (nome/atendimento), nunca automática
    const t = norm(text);
    const cand = (byName ? store.admissions.get(byName) : undefined) ?? store.activeAdmissions().find((a) => (a.atendimento && t.includes(a.atendimento)) || (store.patientOf(a).prontuario && t.includes(store.patientOf(a).prontuario!)))
      ?? store.activeAdmissions().find((a) => { const nk = nameKey(store.patientOf(a).name); return nk.length > 8 && t.includes(nk); });
    setSuggest(cand?.id);
    if (!admId && cand) setAdmId(cand.id);
    if (admId || cand) build(r.results, (admId ?? cand?.id)!);
    else setRows(r.results.map((p) => ({ p, include: !p.conflict && !p.doubt, kind: 'novo', date: p.collectedDate ?? '', display: p.display })));
  };

  // Itens vindos da integração (caixa de entrada)
  const inboxItem = integration && admId ? store.inbox.find((i) => i.admissionId === admId) : undefined;
  if (inboxItem && !rows) {
    setSrc({ text: inboxItem.sourceText, origin: inboxItem.demo ? 'demo' : 'integracao', inboxId: inboxItem.id });
    build(inboxItem.results, admId!);
  }

  const a = admId ? store.admissions.get(admId) : undefined;
  const textMismatch = useMemo(() => {
    if (!a || !src) return false;
    const p = store.patientOf(a);
    if (censusName) return similarity(nameKey(censusName), nameKey(p.name)) < 0.6;
    const t = norm(src.text);
    const nameIn = t.match(/(?:PACIENTE|NOME)\s*:?\s*([A-Z ]{6,60})/) ?? t.match(/\bRA:?\s*\d+\s*-\s*([A-Z ]{6,60}?)\s*-/);
    return !!nameIn && similarity(nameKey(nameIn[1].trim()), nameKey(p.name)) < 0.6;
  }, [a, src, store, censusName]);

  const update = (i: number, patch: Partial<Row>) => setRows((l) => l!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const finalRows = (rows ?? []).map((r) => ({ ...r, date: r.date || defaultDate }));
  const included = finalRows.filter((r) => r.include);
  const missingDate = included.filter((r) => !r.date).length;
  const byDate = new Map<string, Row[]>();
  for (const r of finalRows) byDate.set(r.date || '?', [...(byDate.get(r.date || '?') ?? []), r]);

  const confirm = () => {
    if (!a || !src || !rows) return;
    if (missingDate) { toast('Informe a data da coleta dos resultados sem data'); return; }
    if (txp.some((t) => t.include && !t.date)) { toast('Informe a data da transfusão marcada'); return; }
    const doc = store.addDoc({ admissionId: a.id, kind: 'lab', origin: src.origin === 'demo' || src.origin === 'integracao' ? 'integracao' : (src.origin as 'texto' | 'pdf' | 'imagem'), text: src.text, fileName: src.fileName });
    const list = included.map((r) => {
      const n = parseFloat(r.display.replace(/[<>≤≥=\s]/g, '').replace(/\./g, '').replace(',', '.'));
      return { ...r.p, collectedDate: r.date, display: r.display, value: r.display === r.p.display ? r.p.value : Number.isFinite(n) ? n : r.p.value };
    });
    const replace = new Map<number, string>();
    included.forEach((r, i) => { if (r.existingId) replace.set(i, r.existingId); });
    const n = store.addLabs(a.id, list as never, src.origin === 'demo' ? 'demo' : src.origin === 'integracao' ? 'integracao' : (src.origin as LabResult['source']), doc.id, replace);
    if (src.inboxId) store.removeFromInbox(src.inboxId);
    let nTx = 0;
    if (txp.some((t) => t.include)) store.updateAdmission(a.id, (adm) => { nTx = addPickedTransfusions(adm, txp, 'Do texto dos exames', () => uid('tx_')); }, 'Transfusão registrada pelo texto dos exames');
    tap('success');
    toast(`${n} resultado(s) incorporado(s)${nTx ? ` · ${nTx} transfusão(ões) registrada(s)` : ''}`);
    pop();
  };

  if (admId === undefined && rows === null) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar exames" />
        <PatientPicker onPick={setAdmId} label="Para qual paciente?" allowLater onLater={() => setAdmId('')} />
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar exames" />
        {a && <div className="card tight"><b>{store.patientOf(a).name}</b> <span className="muted small">· {bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}</span></div>}
        {censusSel ? <CensusRowPicker rows={censusSel.rows} what="os exames laboratoriais" onPick={(i) => fromCensus(censusSel.rows, i, censusSel.origin, censusSel.fileName, censusSel.x)} /> : (
        <SourcePicker ocr="tabela" tables tableFilter={isCensusTable} onText={(t, o, n, x) => fromText(t, o, n, x)} hint="Cole o texto do sistema do laboratório (HTML aceito), importe o PDF (inclusive com resultados anteriores) ou fotografe a tela. Os resultados serão separados por data e conferidos antes de entrar no prontuário. Foto do censo: só a coluna EXAMES é lida." />
        )}
      </div>
    );
  }

  return (
    <div className="screen with-nav">
      <NavBar title="Conferir exames" back="Voltar" onBack={() => { setRows(null); setSrc(null); setCensusNote(''); }} right={<button className="navbtn bold" disabled={!a || !included.length} onClick={confirm}>Incorporar</button>} />
      {src?.origin === 'demo' && <div className="warn-note">MODO DEMONSTRAÇÃO: resultados fictícios gerados pelo provedor de teste.</div>}
      <AiNote>Ronda AI identificou {rows.length} resultado(s) em {[...byDate.keys()].filter((d) => d !== '?').length} data(s). Revise antes de incorporar.</AiNote>
      {!a ? (
        <div className="card">
          <h3>Paciente</h3>
          <PatientPicker onPick={(id) => { setAdmId(id); build(rows.map((r) => r.p), id); }} label="Selecione o paciente" suggest={suggest} />
        </div>
      ) : (
        <div className="card tight flex between">
          <div><b>{store.patientOf(a).name}</b><div className="small muted">{bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}{a.atendimento ? ` · atend. ${a.atendimento}` : ''}</div></div>
          {!admissionId && <button className="btn sm" onClick={() => setAdmId(undefined)}>Trocar</button>}
        </div>
      )}
      {censusNote && <div className="warn-note"><Icon name="scan" size={16} />{censusNote}</div>}
      {textMismatch && <div className="err-note">Atenção: o nome encontrado no documento parece diferente do paciente selecionado. Confirme para evitar troca de pacientes.</div>}
      {warnings.map((w, i) => <div key={i} className="warn-note"><Icon name="alert" size={16} />{w}</div>)}
      <FoundTxReview picks={txp} onChange={setTxp} existing={a?.transfusions} />
      {rows.some((r) => !r.p.collectedDate) && (
        <div className="card">
          <label className="field" style={{ margin: 0 }}>
            <span>Data da coleta para resultados sem data</span>
            <div className="flex">
              <input type="date" className="input" value={defaultDate} onChange={(e) => setDefaultDate(e.target.value)} />
              <button className="btn sm" onClick={() => setDefaultDate(visitDate)}>Data da visita</button>
              <button className="btn sm" onClick={() => setDefaultDate(todayISO())}>Hoje</button>
            </div>
          </label>
        </div>
      )}
      {[...byDate.entries()].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([date, list]) => (
        <div key={date}>
          <div className="section-title">
            {date === '?' ? 'Sem data' : fmtBR(date)}
            {date !== '?' && date < visitDate && <span className="tag">→ histórico</span>}
            {date === visitDate && <span className="tag blue">atuais</span>}
          </div>
          <div className="list">
            {(() => {
              // coletas diferentes no mesmo dia: identificadas na ordem enviada, nunca juntadas
              const lbl = new Map(date === '?' ? [] : collectionsOn(list.map((r) => ({ ...r.p, collectedDate: date })) as never, date).map((c: { key: string; label: string }) => [c.key, c.label]));
              return list.map((r) => {
              const coleta = lbl.get(collectionKey(r.p));
              const i = rows.indexOf(rows.find((x) => x.p === r.p)!);
              const def = LAB_BY_CODE.get(r.p.code.replace('_ABS', ''));
              return (
                <div key={i} className={`row ${hasLowConf(r.p.line, ocr.lowConf ?? []) || (r.p as { doubt?: string }).doubt ? 'ocr-low' : ''}`} style={{ alignItems: 'flex-start', opacity: r.include ? 1 : 0.55 }}>
                  <input type="checkbox" checked={rows[i].include} onChange={(e) => update(i, { include: e.target.checked })} aria-label={`Incluir ${r.p.code}`} style={{ marginTop: 10, width: 20, height: 20 }} />
                  <div className="grow">
                    <div className="flex wrap" style={{ gap: 6 }}>
                      <b>{r.p.code.replace('_ABS', ' (abs)')}</b>
                      <input className="input" style={{ width: 110, padding: '4px 8px' }} value={rows[i].display} onChange={(e) => update(i, { display: e.target.value })} aria-label={`Valor ${r.p.code}`} />
                      <span className="small muted">{r.p.unit ?? def?.unit ?? ''}</span>
                      <span className={`tag ${KIND[r.kind][1]}`}>{KIND[r.kind][0]}</span>
                      {r.p.status !== 'final' && <span className="tag orange">{r.p.status}</span>}
                      {r.p.corrected && <span className="tag blue">corrigido</span>}
                      {coleta && <span className="tag blue">{coleta}</span>}
                      {r.p.conflict && <span className="tag red">divergente no laudo</span>}
                      {r.p.flag && <span className="tag">flag {r.p.flag}</span>}
                    </div>
                    {(r.p as { doubt?: string }).doubt && <div className="small" style={{ color: 'var(--orange)', fontWeight: 600, marginTop: 3 }}>Duvidoso: {(r.p as { doubt?: string }).doubt}</div>}
                    {hasLowConf(r.p.line, ocr.lowConf ?? []) && <div className="tiny" style={{ marginTop: 2 }}>Leitura com pouca confiança nesta linha — confira o valor.</div>}
                    <div className="tiny faint mono ellipsis" style={{ marginTop: 3 }}>{r.p.line}</div>
                    {!r.p.collectedDate && <input type="date" className="input" style={{ marginTop: 4, padding: '4px 8px' }} value={rows[i].date} onChange={(e) => update(i, { date: e.target.value })} aria-label="Data da coleta" />}
                  </div>
                </div>
              );
            });
            })()}
          </div>
          {date !== '?' && (
            <div className="card tight small"><span className="faint">Linha: </span>{formatLabLine(list.filter((r) => r.include).map((r) => ({ ...r.p, display: r.display, collectedDate: date })) as never, date) || <Empty>nada selecionado</Empty>}</div>
          )}
        </div>
      ))}
      <button className="btn block" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'Ocultar' : 'Ver'} documento original</button>
      {!!ocr.ocrFixes?.length && !showRaw && <div className="tiny faint" style={{ marginTop: 6 }}>{ocr.ocrFixes.length} correção(ões) automática(s) de leitura — veja no documento original.</div>}
      {showRaw && <OcrReview text={src?.text ?? ''} lowConf={ocr.lowConf} fixes={ocr.ocrFixes} />}
      <div className="spacer" />
      <button className="btn primary block" disabled={!a || !included.length} onClick={confirm}><Icon name="check" size={18} /> Incorporar {included.length} resultado(s){missingDate ? ` (faltam ${missingDate} data(s))` : ''}</button>
    </div>
  );
}

export function PatientPicker({ onPick, label, suggest, allowLater, onLater }: { onPick: (id: string) => void; label: string; suggest?: string; allowLater?: boolean; onLater?: () => void }) {
  const store = useStore();
  const [q, setQ] = useState('');
  const list = store.activeAdmissions().filter((a) => !q || norm(store.patientOf(a).name + ' ' + (a.bedKey ?? a.bedRaw ?? '')).includes(norm(q)));
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 6 }}>{label}</div>
      <div className="search"><Icon name="search" size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou leito" aria-label="Buscar paciente" /></div>
      <div className="list">
        {list.map((a) => (
          <button key={a.id} className="row" onClick={() => onPick(a.id)} style={{ background: a.id === suggest ? 'rgba(10,100,255,0.08)' : undefined }}>
            <div className="grow"><b>{store.patientOf(a).name}</b>{a.id === suggest && <span className="tag blue" style={{ marginLeft: 6 }}>sugerido pelo documento</span>}<div className="small muted">{bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}{a.atendimento ? ` · atend. ${a.atendimento}` : ''}</div></div>
            <Icon name="chevR" size={16} className="chev" />
          </button>
        ))}
        {!list.length && <div className="row"><Empty>Nenhum paciente ativo.</Empty></div>}
      </div>
      {allowLater && <button className="btn block" onClick={onLater}>Escolher depois de ler o documento</button>}
    </div>
  );
}
