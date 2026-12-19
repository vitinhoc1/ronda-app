import type { Admission } from '../../core/types';
import { STATUS_DEFS, statusOf, toggleMark } from '../../core/status';
import { useApp, useStore } from '../ctx';
import { tap } from '../../services/haptics';
import { Emoji } from './Emoji';

/** Símbolos na frente do nome do paciente. */
export function StatusIcons({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const st = statusOf(a, visitDate, store.prescriptionsOf(a.id));
  if (!st.length) return null;
  return (
    <span className="st-icons" role="img" aria-label={st.map((s) => s.label).join(', ')}>
      {st.map((s) => <span key={s.flag} title={s.label}><Emoji ch={s.icon} /></span>)}
    </span>
  );
}

/** Marcar/desmarcar os símbolos do dia. */
export function StatusCard({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate, toast } = useApp();
  const st = new Map(statusOf(a, visitDate, store.prescriptionsOf(a.id)).map((s) => [s.flag, s]));
  return (
    <div className="card">
      <div className="flex between"><h3 style={{ margin: 0 }}>Status do dia</h3><span className="tiny faint">toque para marcar</span></div>
      <div className="st-grid">
        {STATUS_DEFS.map((d) => {
          const s = st.get(d.flag);
          const autoOnly = s && !s.manual;
          return (
            <button key={d.flag} className={`st-chip ${s ? 'on' : ''} ${autoOnly ? 'auto' : ''}`} aria-pressed={!!s}
              onClick={() => {
                if (autoOnly) { toast(`Marcado automaticamente: ${s!.auto}`); return; }
                tap();
                store.updateAdmission(a.id, (adm) => toggleMark(adm, d.flag, visitDate), `${s ? 'Desmarcado' : 'Marcado'}: ${d.label}`);
              }}>
              <Emoji className="st-ico" ch={d.icon} />
              <span className="st-lbl">{d.label}{autoOnly && <span className="st-auto">automático</span>}{d.flag === 'cross' && s && <span className="st-auto">até desmarcar</span>}</span>
            </button>
          );
        })}
      </div>
      <div className="tiny faint" style={{ marginTop: 6 }}>✅ marque ao fazer a evolução do dia. Os símbolos do dia apagam sozinhos à meia-noite (ficam registrados só no dia marcado). 💊 acende com a prescrição do dia importada; 🩸 também se ela tiver hemocomponente. Pendências também acendem o símbolo sozinhas: 🧪 <Emoji ch="🩻" /> 🔦 <Emoji ch="🧑‍🧒" /> ©️ ao ficarem “solicitadas” ou serem concluídas no dia; 💊 ❌ ao concluir “prescrição” ou “alta”. ©️ fica até ser desmarcado.</div>
    </div>
  );
}
