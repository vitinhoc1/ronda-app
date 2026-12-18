import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { Icon } from './Icon';
import { CopyBtn } from './ui';
import { changesSince, changesText } from '../../core/changes';
import type { Admission } from '../../core/types';
import { fmtBR } from '../../core/util';

/** Bloco no topo do paciente: tudo o que mudou desde a última visita registrada. */
export function ChangesBlock({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const [open, setOpen] = useState(true);
  const c = changesSince(a, store.labsOf(a.id), store.imagingOf(a.id), store.prescriptionsOf(a.id), visitDate, store.settings.deviceReview);
  if (c.empty) return c.since ? <div className="tiny faint" style={{ margin: '4px 2px 8px' }}><Icon name="check" size={12} /> Nada novo desde a última visita ({fmtBR(c.since)}).</div> : null;
  const row = (label: string, items: string[], cls = '') => items.length > 0 && (
    <div className={`small ${cls}`} style={{ marginTop: 4 }}><b>{label}:</b> {items.join(' · ')}</div>
  );
  return (
    <div className="card tight" style={{ marginBottom: 8, borderLeft: '3px solid var(--accent)' }} aria-label="O que mudou desde a última visita">
      <button className="flex" style={{ width: '100%', justifyContent: 'space-between', background: 'none', border: 0, padding: 0, color: 'inherit' }} onClick={() => setOpen(!open)}>
        <b className="small">O que mudou {c.since ? `desde ${fmtBR(c.since)}` : '(sem visita anterior registrada)'}</b>
        <Icon name={open ? 'chevD' : 'chevR'} size={14} />
      </button>
      {open && (
        <>
          {c.deltas.length > 0 && <div className="small" style={{ marginTop: 4, color: 'var(--red)' }}><b><Icon name="alert" size={13} /> Variação brusca:</b> {c.deltas.map((d) => d.text).join(' · ')}</div>}
          {c.critical.length > 0 && <div className="small" style={{ marginTop: 4, color: 'var(--red)' }}><b>Críticos:</b> {c.critical.join(' · ')}</div>}
          {c.labs.length > 0 && <div className="small" style={{ marginTop: 4 }}><b>Exames novos:</b><div className="pre mono" style={{ fontSize: 12 }}>{c.labs.join('\n')}</div></div>}
          {row(`Prescrição${c.rxDates ? ` (${fmtBR(c.rxDates.cur).slice(0, 5)} × ${c.rxDates.prev ? fmtBR(c.rxDates.prev).slice(0, 5) : 'anterior'})` : ''} – novos`, c.rxNew)}
          {row('Prescrição – alterados', c.rxChanged)}
          {row('Prescrição – suspensos', c.rxSuspended)}
          {c.outputs.length > 0 && <div className="small" style={{ marginTop: 4, color: 'var(--orange, #d97706)' }}><b>Débitos fora do padrão:</b> {c.outputs.join(' · ')}</div>}
          {row('Imagem', c.imaging)}
          {c.devices.length > 0 && <div className="small" style={{ marginTop: 4, color: 'var(--orange, #d97706)' }}><b>Reavaliar retirada:</b> {c.devices.join(' · ')}</div>}
          <div style={{ marginTop: 6 }}><CopyBtn text={changesText(c)} label="Copiar" /></div>
        </>
      )}
    </div>
  );
}
