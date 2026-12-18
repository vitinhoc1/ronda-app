import { useMemo, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, CopyBtn, NavBar, downloadText, printText } from '../components/ui';
import { Icon } from '../components/Icon';
import { buildHandoff, buildHandoffShare } from '../../core/evolution';
import { bedLabel } from '../../core/beds';

/** Compartilhar pelo menu do sistema (escolhe-se o WhatsApp); sem ele, abre o WhatsApp com o texto. */
async function shareText(text: string) {
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

export function Handoff() {
  const store = useStore();
  const { visitDate, env } = useApp();
  const list = store.activeAdmissions();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const s = store.settings;
  const [mode, setMode] = useState<'completa' | 'whats'>('completa');
  const text = useMemo(() => (mode === 'whats' ? buildHandoffShare : buildHandoff)(list.filter((a) => !excluded.has(a.id)).map((a) => ({ patient: store.patientOf(a), admission: a, labs: store.labsOf(a.id), imaging: store.imagingOf(a.id), sectors: s.sectors, dihAs: s.dihCountsAdmissionDayAs, prescriptions: store.prescriptionsOf(a.id), deviceReview: s.deviceReview })), visitDate), [list, excluded, store, s, visitDate, mode]);
  const exportAllowed = env === 'demo' || localStorage.getItem('ronda.exportAllowed') === '1';
  return (
    <div className="screen with-nav">
      <NavBar title="Passagem de plantão" right={<CopyBtn text={text} label="" />} />
      <AiNote>Resumo gerado a partir dos registros, na sequência física dos leitos. Revise antes de compartilhar.</AiNote>
      <div className="chips" style={{ marginBottom: 8 }}>
        <button className={`chip ${mode === 'completa' ? 'on' : ''}`} onClick={() => setMode('completa')}>Completa</button>
        <button className={`chip ${mode === 'whats' ? 'on' : ''}`} onClick={() => setMode('whats')}>WhatsApp (sem identificação)</button>
      </div>
      {mode === 'whats' && <p className="tiny muted" style={{ marginTop: 0 }}>Só leito, iniciais e idade. Nome, atendimento, prontuário e números longos são retirados também dos textos livres — confira antes de enviar: o grupo é um serviço externo.</p>}
      <div className="chips" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
        {list.map((a) => (
          <button key={a.id} className={`chip ${excluded.has(a.id) ? '' : 'on'}`} onClick={() => setExcluded((x) => { const n = new Set(x); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })}>
            {bedLabel(a.bedKey, s.sectors, a.bedRaw).split(' · ').pop()}
          </button>
        ))}
      </div>
      <div className="card pre small mono" style={{ fontSize: 13 }}>{text}</div>
      <div className="flex wrap" style={{ gap: 6 }}>
        <CopyBtn text={text} label="Copiar" small={false} />
        {mode === 'whats' && <button className="btn primary" onClick={() => void shareText(text)}><Icon name="share" size={16} /> Enviar no WhatsApp</button>}
        <button className="btn" onClick={() => downloadText(`passagem-${visitDate}.txt`, text)}><Icon name="download" size={16} /> Texto</button>
        <button className="btn" disabled={!exportAllowed} onClick={() => printText('Passagem de plantão', text)}><Icon name="share" size={16} /> PDF</button>
      </div>
      {!exportAllowed && <p className="tiny faint">Exportação em PDF no ambiente real depende de autorização institucional (Ajustes → Segurança).</p>}
    </div>
  );
}
