import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, AutoText, Field, NavBar } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { summarizeImaging, type ImagingSummary } from '../../core/imaging';
import type { ImagingKind } from '../../core/types';
import { Icon } from '../components/Icon';

export function ImportImaging({ admissionId }: { admissionId: string }) {
  const store = useStore();
  const { pop, toast } = useApp();
  const [s, setS] = useState<(ImagingSummary & { text: string; origin: 'texto' | 'pdf' | 'imagem'; fileName?: string }) | null>(null);
  const [showFull, setShowFull] = useState(false);
  const a = store.admissions.get(admissionId);
  if (!a) return null;

  const save = () => {
    if (!s) return;
    if (!s.date) { toast('Informe a data do exame'); return; }
    const doc = store.addDoc({ admissionId, kind: 'imagem', origin: s.origin, text: s.text, fileName: s.fileName });
    store.addImaging({ admissionId, kind: s.kind, title: s.title.toUpperCase(), date: s.date, summary: s.summary.toUpperCase(), conclusion: s.conclusion, fullText: s.text, sourceDocId: doc.id, reviewed: true });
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
      <Field label="Resumo"><AutoText value={s.summary} onChange={(v) => setS({ ...s, summary: v })} upper minRows={6} /></Field>
      {s.negatives.length > 0 && <div className="card tight small"><b>Achados negativos relevantes:</b> {s.negatives.join(' · ')}</div>}
      <button className="btn block" onClick={() => setShowFull(!showFull)}><Icon name="doc" size={16} /> {showFull ? 'Ocultar' : 'Ver'} laudo completo</button>
      {showFull && <div className="card pre small" style={{ marginTop: 8 }}>{s.text}</div>}
      <div className="spacer" />
      <button className="btn primary block" onClick={save}><Icon name="check" size={18} /> Salvar no prontuário</button>
    </div>
  );
}
