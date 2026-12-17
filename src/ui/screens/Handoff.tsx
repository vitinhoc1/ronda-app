import { useMemo, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, CopyBtn, NavBar, downloadText, printText } from '../components/ui';
import { Icon } from '../components/Icon';
import { buildHandoff } from '../../core/evolution';
import { bedLabel } from '../../core/beds';

export function Handoff() {
  const store = useStore();
  const { visitDate, env } = useApp();
  const list = store.activeAdmissions();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const s = store.settings;
  const text = useMemo(() => buildHandoff(list.filter((a) => !excluded.has(a.id)).map((a) => ({ patient: store.patientOf(a), admission: a, labs: store.labsOf(a.id), imaging: store.imagingOf(a.id), sectors: s.sectors, dihAs: s.dihCountsAdmissionDayAs, prescriptions: store.prescriptionsOf(a.id) })), visitDate), [list, excluded, store, s, visitDate]);
  const exportAllowed = env === 'demo' || localStorage.getItem('ronda.exportAllowed') === '1';
  return (
    <div className="screen with-nav">
      <NavBar title="Passagem de plantão" right={<CopyBtn text={text} label="" />} />
      <AiNote>Resumo gerado a partir dos registros, na sequência física dos leitos. Revise antes de compartilhar.</AiNote>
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
        <button className="btn" onClick={() => downloadText(`passagem-${visitDate}.txt`, text)}><Icon name="download" size={16} /> Texto</button>
        <button className="btn" disabled={!exportAllowed} onClick={() => printText('Passagem de plantão', text)}><Icon name="share" size={16} /> PDF</button>
      </div>
      {!exportAllowed && <p className="tiny faint">Exportação em PDF no ambiente real depende de autorização institucional (Ajustes → Segurança).</p>}
    </div>
  );
}
