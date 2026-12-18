import { useMemo, useState } from 'react';
import type { Admission } from '../../core/types';
import { searchPatient, type SearchHit } from '../../core/search';
import { useApp, useStore, type PatientTab } from '../ctx';
import { Sheet } from '../components/ui';
import { Icon } from '../components/Icon';

const AREA_TAB: Record<SearchHit['area'], PatientTab> = {
  Exames: 'labs', Imagem: 'imagem', Evolução: 'evolucao', Procedimento: 'cirurgia', Diagnóstico: 'prontuario', Antecedentes: 'prontuario',
  Conduta: 'prontuario', ATB: 'prontuario', Pendência: 'pendencias', Documento: 'historico', Dispositivo: 'prontuario',
};

/** Busca contextual: restrita ao paciente e à internação selecionados. */
export function PatientSearch({ a, onClose, onGo }: { a: Admission; onClose: () => void; onGo: (t: PatientTab) => void }) {
  const store = useStore();
  const { push } = useApp();
  const [q, setQ] = useState('');
  const p = store.patientOf(a);
  const hits = useMemo(() => searchPatient(q, a, store.labsOf(a.id), store.imagingOf(a.id), store.docsOf(a.id)), [q, a, store]);
  const groups = new Map<string, SearchHit[]>();
  hits.forEach((h) => groups.set(h.area, [...(groups.get(h.area) ?? []), h]));
  return (
    <Sheet title={`Buscar em ${p.name.split(' ')[0]}`} onClose={onClose} full>
      <div className="search">
        <Icon name="search" size={18} />
        <input autoFocus type="search" placeholder="Exame, diagnóstico, conduta, ATB…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar no prontuário do paciente" />
      </div>
      <div className="tiny faint" style={{ marginBottom: 8 }}>Pesquisa apenas nos registros desta internação de {p.name}.</div>
      <button className="btn block" onClick={() => { onClose(); onGo('labs'); }} style={{ marginBottom: 10 }}><Icon name="flask" size={18} /> Buscar exames do paciente (laboratório)</button>
      {[...groups.entries()].map(([area, list]) => (
        <div key={area}>
          <div className="section-title">{area} <span className="faint">({list.length})</span></div>
          <div className="list">
            {list.slice(0, 30).map((h, i) => (
              <button key={i} className="row" onClick={() => (h.area === 'Evolução' && h.ref ? (onClose(), push({ r: 'evolution', id: a.id, evoId: h.ref })) : onGo(AREA_TAB[h.area]))}>
                <div className="grow">
                  <div className="bold small">{h.title} {h.date && <span className="faint">· {h.date}</span>}</div>
                  <div className="small muted">{h.snippet}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
      {q.length >= 2 && !hits.length && <p className="muted">Nada encontrado para “{q}”.</p>}
    </Sheet>
  );
}
