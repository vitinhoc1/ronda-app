import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, AutoText, Field, NavBar } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { censusToRecord, type CensusRow } from '../../core/census';
import { CensusRowPicker, censusRowFor, censusRowsOf, isCensusTable } from '../components/CensusPick';
import { imagingEntryReport, splitImagingList, cleanImagingReport, composeImagingSummary, reportPatientName, splitImagingReports, summarizeImaging, type ImagingSentence, type ImagingSummary } from '../../core/imaging';
import { similarity } from '../../core/patientList';
import { nameKey } from '../../core/util';
import type { ImagingKind } from '../../core/types';
import { Icon } from '../components/Icon';
import { safeLink } from '../../core/util';
import type { AttachedFile } from '../../core/types';
import { PdfFileError, pdfSizeText, readPdfFile } from '../../services/pdfFile';

export function ImportImaging({ admissionId }: { admissionId: string }) {
  const store = useStore();
  const { pop, toast, visitDate } = useApp();
  type Draft = ImagingSummary & { text: string; origin: 'texto' | 'pdf' | 'imagem'; fileName?: string };
  // Um PDF pode ter mais de um exame (ex.: RM de abdome + colangiorressonância): conferidos um a um
  const [queue, setQueue] = useState<{ drafts: Draft[]; i: number; original: string; docId?: string; otherName?: string; pdf?: AttachedFile; pdfNote?: string } | null>(null);
  const s = queue ? queue.drafts[queue.i] : null;
  const setS = (d: Draft | null) => {
    if (!d) { setQueue(null); return; }
    setQueue((q) => (q ? { ...q, drafts: q.drafts.map((x, j) => (j === q.i ? d : x)) } : q));
  };
  /** Foto do censo: exames da coluna EXAMES e os feitos junto a procedimentos (EDA intraop), um a um. */
  const [censusSel, setCensusSel] = useState<{ rows: CensusRow[]; origin: Draft['origin']; fileName?: string } | null>(null);
  const [censusNote, setCensusNote] = useState('');
  const fromCensus = (rows: CensusRow[], i: number, origin: Draft['origin'], fileName?: string) => {
    setCensusSel(null);
    const row = rows[i];
    const rec = censusToRecord(row, visitDate, { abbrev: store.settings.medAbbrev });
    const entries = splitImagingList(rec.merged.complementares ?? '');
    const who = row.name ? ` (${row.name}${row.bed ? ` · leito ${row.bed}` : ''})` : '';
    if (!entries.length) { setCensusNote(`Censo reconhecido${who}: nenhum exame de imagem ou endoscopia escrito para este paciente.`); return; }
    setCensusNote(`Censo reconhecido${who}: ${entries.length} exame(s) de imagem/endoscopia.`);
    const drafts = entries.map((e) => {
      const text = imagingEntryReport(e);
      return { ...summarizeImaging(text), kind: e.kind, title: e.label, date: e.date, text, origin, fileName };
    });
    const p = store.admissions.get(admissionId);
    const otherName = row.name && p && similarity(nameKey(row.name), nameKey(store.patientOf(p).name)) < 0.6 ? row.name : undefined;
    setQueue({ drafts, i: 0, original: rec.merged.complementares ?? '', otherName });
  };
  const load = async (text: string, origin: Draft['origin'], fileName?: string, tables?: string[][][], files?: File[]) => {
    // PDF do laudo: o arquivo original fica guardado junto do exame (abrir depois em "PDF")
    let pdf: AttachedFile | undefined;
    let pdfNote: string | undefined;
    const pdfs = (files ?? []).filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdfs.length === 1) {
      try { pdf = await readPdfFile(pdfs[0]); } catch (e) { pdfNote = `${e instanceof PdfFileError ? e.message : 'Não foi possível guardar o PDF.'} O texto do laudo foi importado; o arquivo não será guardado.`; }
    } else if (pdfs.length > 1) pdfNote = 'Vários PDFs: o texto foi importado; para guardar o arquivo, anexe o PDF em cada laudo (Editar → Anexar PDF).';
    setCensusNote('');
    const crows = censusRowsOf(text, origin, tables);
    if (crows.length) {
      const cur = store.admissions.get(admissionId);
      const i = censusRowFor(crows, cur ? store.patientOf(cur).name : undefined);
      if (i < 0) { setCensusSel({ rows: crows, origin, fileName }); return; }
      fromCensus(crows, i, origin, fileName);
      return;
    }
    const p = store.admissions.get(admissionId);
    const found = reportPatientName(text);
    const otherName = found && p && similarity(nameKey(found), nameKey(store.patientOf(p).name)) < 0.6 ? found : undefined;
    const drafts = splitImagingReports(text).map((part) => ({ ...summarizeImaging(part), text: cleanImagingReport(part), origin, fileName }));
    setQueue({ drafts, i: 0, original: text, otherName, pdf, pdfNote });
  };
  const [showFull, setShowFull] = useState(false);
  const [link, setLink] = useState('');
  const a = store.admissions.get(admissionId);
  if (!a) return null;

  const save = () => {
    if (!s) return;
    if (!s.date) { toast('Informe a data do exame'); return; }
    const l = safeLink(link);
    if (link.trim() && !l) { toast('Link inválido: use um endereço http(s)'); return; }
    if (!queue) return;
    const docId = queue.docId ?? store.addDoc({ admissionId, kind: 'imagem', origin: s.origin, text: queue.original, fileName: s.fileName, file: queue.pdf }).id;
    store.addImaging({ admissionId, kind: s.kind, title: s.title.toUpperCase(), date: s.date, summary: s.summary.toUpperCase(), conclusion: s.conclusion, fullText: s.text, link: l, sourceDocId: docId, pdfDocId: queue.pdf ? docId : undefined, reviewed: true });
    if (queue.i + 1 < queue.drafts.length) {
      toast(`Laudo incorporado · confira o próximo (${queue.i + 2} de ${queue.drafts.length})`);
      setQueue({ ...queue, i: queue.i + 1, docId });
      setLink('');
      setShowFull(false);
      return;
    }
    toast(queue.drafts.length > 1 ? `${queue.drafts.length} laudos incorporados` : 'Laudo incorporado');
    pop();
  };

  if (!s) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar laudo" />
        <div className="card tight"><b>{store.patientOf(a).name}</b></div>
        {censusNote && <div className="warn-note"><Icon name="scan" size={16} />{censusNote}</div>}
        {censusSel ? <CensusRowPicker rows={censusSel.rows} what="os exames de imagem" onPick={(i) => fromCensus(censusSel.rows, i, censusSel.origin, censusSel.fileName)} /> : (
        <SourcePicker ocr="texto" tables tableFilter={isCensusTable} onText={(text, origin, fileName, x) => void load(text, origin, fileName, x?.tables, x?.files)} hint="PDF do laudo, foto ou texto: tomografia, ultrassonografia, radiografia, ressonância, colangiorressonância, endoscopia ou anatomopatológico. Cabeçalho e rodapé de cada página são ignorados; um PDF com mais de um exame vira um laudo para cada. O resumo usa apenas frases do próprio laudo. Foto do censo: são lidos os exames de imagem e endoscopia escritos nele." />
        )}
      </div>
    );
  }
  return (
    <div className="screen with-nav">
      <NavBar title="Conferir laudo" back="Voltar" onBack={() => setS(null)} right={<button className="navbtn bold" onClick={save}>Salvar</button>} />
      {censusNote && <div className="warn-note"><Icon name="scan" size={16} />{censusNote}</div>}
      <AiNote>Resumo extrativo gerado pelo Ronda AI: não acrescenta diagnósticos. Revise e edite antes de salvar.</AiNote>
      {queue?.pdf && <div className="card tight small"><Icon name="doc" size={15} /> PDF original será guardado junto do exame: <b>{queue.pdf.name}</b> ({pdfSizeText(queue.pdf.size)}){queue.drafts.length > 1 ? ` · vale para os ${queue.drafts.length} laudos deste arquivo` : ''}</div>}
      {queue?.pdfNote && <div className="warn-note">{queue.pdfNote}</div>}
      {queue?.otherName && <div className="err-note">Atenção: o laudo parece ser de outro paciente ({queue.otherName}). Confira antes de salvar em {store.patientOf(a).name}.</div>}
      {queue && queue.drafts.length > 1 && <div className="warn-note">Este documento tem {queue.drafts.length} exames: conferindo o {queue.i + 1}º ({queue.drafts.map((d) => d.title).join(' · ')}).</div>}
      <div className="grid2">
        <Field label="Tipo">
          <select className="select" value={s.kind} onChange={(e) => setS({ ...s, kind: e.target.value as ImagingKind })}>
            {['TC', 'USG', 'RX', 'RM', 'ENDOSCOPIA', 'COLANGIO', 'ANATOMOPATOLOGICO', 'OUTRO'].map((k) => <option key={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="Data do exame"><input type="date" className="input" value={s.date ?? ''} onChange={(e) => setS({ ...s, date: e.target.value || undefined })} /></Field>
      </div>
      <Field label="Exame"><input className="input upper" value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></Field>
      <LinkField value={link} onChange={setLink} />
      {s.certainty && <div className="small muted" style={{ marginBottom: 8 }}>Grau de certeza do laudo: <b>{s.certainty}</b></div>}
      <Field label="Resumo (achados alterados + conclusão)" hint="Gerado só com frases do laudo. Pode editar à mão; marcar/desmarcar achados abaixo refaz o resumo.">
        <AutoText value={s.summary} onChange={(v) => setS({ ...s, summary: v })} upper minRows={5} />
      </Field>
      {!s.sentences.some((x) => x.included) && !s.conclusion && <div className="warn-note">Nenhum achado alterado identificado e sem conclusão. Confira o laudo completo.</div>}
      <SentencePicker sentences={s.sentences} onChange={(sentences) => setS({ ...s, sentences, summary: composeImagingSummary(sentences, s.conclusion) })} />
      <button className="btn block" onClick={() => setShowFull(!showFull)}><Icon name="doc" size={16} /> {showFull ? 'Ocultar' : 'Ver / editar'} laudo completo</button>
      {showFull && (
        <>
          <Field label="Laudo completo"><AutoText value={s.text} onChange={(v) => setS({ ...s, text: v })} minRows={10} dictation={false} /></Field>
          <button className="btn sm" onClick={() => { const r = summarizeImaging(s.text); setS({ ...s, ...r, date: s.date ?? r.date, text: s.text }); toast('Resumo refeito a partir do laudo'); }}><Icon name="sparkles" size={15} /> Refazer resumo</button>
        </>
      )}
      <div className="spacer" />
      <button className="btn primary block" onClick={save}><Icon name="check" size={18} /> {queue && queue.i + 1 < queue.drafts.length ? `Salvar e conferir o próximo (${queue.i + 2} de ${queue.drafts.length})` : 'Salvar no prontuário'}</button>
    </div>
  );
}

/** Campo de link para o exame (PACS / visualizador). */
export function LinkField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ok = safeLink(value);
  return (
    <Field label="Link para visualizar o exame (opcional)" hint={value.trim() && !ok ? 'Endereço inválido: use um link http(s).' : 'Cole o link do PACS ou do visualizador de imagens. Pode exigir login ou rede do hospital.'}>
      <div className="flex" style={{ gap: 6 }}>
        <input className="input" type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://…" value={value} onChange={(e) => onChange(e.target.value)} />
        {ok && <a className="btn sm" href={ok} target="_blank" rel="noopener noreferrer">Testar</a>}
      </div>
    </Field>
  );
}

const CLS_LABEL: Record<ImagingSentence['cls'], string> = { alterado: 'Alterado', normal: 'Normal', negativo: 'Negativo', indefinido: 'Não classificado' };
const CLS_TAG: Record<ImagingSentence['cls'], string> = { alterado: 'red', normal: 'green', negativo: 'green', indefinido: 'orange' };

/** Frases do relatório: alteradas já marcadas; normais/negativas ficam de fora, mas podem ser incluídas. */
function SentencePicker({ sentences, onChange }: { sentences: ImagingSentence[]; onChange: (s: ImagingSentence[]) => void }) {
  const [showAll, setShowAll] = useState(false);
  if (!sentences.length) return null;
  const alt = sentences.filter((x) => x.cls === 'alterado').length;
  const shown = showAll ? sentences : sentences.filter((x) => x.included || x.cls === 'alterado' || x.cls === 'indefinido');
  return (
    <div className="card">
      <div className="flex between">
        <h3 style={{ margin: 0 }}>Frases do relatório</h3>
        <button className="navbtn tiny" onClick={() => setShowAll(!showAll)}>{showAll ? 'Só alteradas' : `Ver todas (${sentences.length})`}</button>
      </div>
      <div className="tiny muted" style={{ margin: '4px 0 6px' }}>{alt} alterada(s) no resumo · {sentences.length - alt} normal(is)/negativa(s) fora do resumo</div>
      {shown.map((x) => {
        const i = sentences.indexOf(x);
        return (
          <label key={i} className="flex" style={{ alignItems: 'flex-start', gap: 8, padding: '6px 0', borderTop: '0.5px solid var(--sep)' }}>
            <input type="checkbox" checked={x.included} onChange={(e) => onChange(sentences.map((y, j) => (j === i ? { ...y, included: e.target.checked } : y)))} style={{ marginTop: 3 }} />
            <span className="small grow">{x.text}</span>
            <span className={`tag ${CLS_TAG[x.cls]}`}>{CLS_LABEL[x.cls]}</span>
          </label>
        );
      })}
    </div>
  );
}
