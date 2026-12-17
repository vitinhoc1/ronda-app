import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, AutoText, Field, NavBar } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { composeImagingSummary, summarizeImaging, type ImagingSentence, type ImagingSummary } from '../../core/imaging';
import type { ImagingKind } from '../../core/types';
import { Icon } from '../components/Icon';
import { safeLink } from '../../core/util';

export function ImportImaging({ admissionId }: { admissionId: string }) {
  const store = useStore();
  const { pop, toast } = useApp();
  const [s, setS] = useState<(ImagingSummary & { text: string; origin: 'texto' | 'pdf' | 'imagem'; fileName?: string }) | null>(null);
  const [showFull, setShowFull] = useState(false);
  const [link, setLink] = useState('');
  const a = store.admissions.get(admissionId);
  if (!a) return null;

  const save = () => {
    if (!s) return;
    if (!s.date) { toast('Informe a data do exame'); return; }
    const l = safeLink(link);
    if (link.trim() && !l) { toast('Link inválido: use um endereço http(s)'); return; }
    const doc = store.addDoc({ admissionId, kind: 'imagem', origin: s.origin, text: s.text, fileName: s.fileName });
    store.addImaging({ admissionId, kind: s.kind, title: s.title.toUpperCase(), date: s.date, summary: s.summary.toUpperCase(), conclusion: s.conclusion, fullText: s.text, link: l, sourceDocId: doc.id, reviewed: true });
    toast('Laudo incorporado');
    pop();
  };

  if (!s) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar laudo" />
        <div className="card tight"><b>{store.patientOf(a).name}</b></div>
        <SourcePicker onText={(text, origin, fileName) => setS({ ...summarizeImaging(text), text, origin, fileName })} hint="Tomografia, ultrassonografia, radiografia, ressonância, endoscopia, colangiografia ou anatomopatológico. O resumo usa apenas frases do próprio laudo, priorizando achados de interesse cirúrgico." />
      </div>
    );
  }
  return (
    <div className="screen with-nav">
      <NavBar title="Conferir laudo" back="Voltar" onBack={() => setS(null)} right={<button className="navbtn bold" onClick={save}>Salvar</button>} />
      <AiNote>Resumo extrativo gerado pelo Ronda AI: não acrescenta diagnósticos. Revise e edite antes de salvar.</AiNote>
      <div className="grid2">
        <Field label="Tipo">
          <select className="select" value={s.kind} onChange={(e) => setS({ ...s, kind: e.target.value as ImagingKind })}>
            {['TC', 'USG', 'RX', 'RM', 'ENDOSCOPIA', 'COLANGIO', 'ANATOMOPATOLOGICO', 'OUTRO'].map((k) => <option key={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="Data do exame"><input type="date" className="input" value={s.date ?? ''} onChange={(e) => setS({ ...s, date: e.target.value || undefined })} /></Field>
      </div>
      <Field label="Exame"><input className="input upper" value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></Field>
      {s.certainty && <div className="small muted" style={{ marginBottom: 8 }}>Grau de certeza do laudo: <b>{s.certainty}</b></div>}
      <Field label="Resumo (achados alterados + conclusão)" hint="Gerado só com frases do laudo. Pode editar à mão; marcar/desmarcar achados abaixo refaz o resumo.">
        <AutoText value={s.summary} onChange={(v) => setS({ ...s, summary: v })} upper minRows={5} />
      </Field>
      {!s.sentences.some((x) => x.included) && !s.conclusion && <div className="warn-note">Nenhum achado alterado identificado e sem conclusão. Confira o laudo completo.</div>}
      <SentencePicker sentences={s.sentences} onChange={(sentences) => setS({ ...s, sentences, summary: composeImagingSummary(sentences, s.conclusion) })} />
      <LinkField value={link} onChange={setLink} />
      <button className="btn block" onClick={() => setShowFull(!showFull)}><Icon name="doc" size={16} /> {showFull ? 'Ocultar' : 'Ver / editar'} laudo completo</button>
      {showFull && (
        <>
          <Field label="Laudo completo"><AutoText value={s.text} onChange={(v) => setS({ ...s, text: v })} minRows={10} dictation={false} /></Field>
          <button className="btn sm" onClick={() => { const r = summarizeImaging(s.text); setS({ ...s, ...r, date: s.date ?? r.date, text: s.text }); toast('Resumo refeito a partir do laudo'); }}><Icon name="sparkles" size={15} /> Refazer resumo</button>
        </>
      )}
      <div className="spacer" />
      <button className="btn primary block" onClick={save}><Icon name="check" size={18} /> Salvar no prontuário</button>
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
