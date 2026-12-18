import { useEffect, useState } from 'react';
import type { Store } from '../../data/store';
import { dueReminders, localDateTime } from '../../core/tasks';
import { bedLabel } from '../../core/beds';
import { Icon } from './Icon';
import { tap } from '../../services/haptics';

export interface ReminderItem { admId: string; taskId: string; bed: string; name: string; text: string; dueAt: string }

/** Notificação do sistema sem dados do paciente (só a contagem). */
async function systemNotify(n: number) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const body = `${n} pendência${n > 1 ? 's' : ''} no horário. Abra o Ronda para ver.`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification('Ronda – lembrete', { body, tag: 'ronda-lembrete' }); return; }
    new Notification('Ronda – lembrete', { body, tag: 'ronda-lembrete' });
  } catch { /* sem suporte */ }
}

/** Verifica a cada 30 s as pendências com horário vencido; avisa uma vez cada. */
export function useReminders(store: Store): [ReminderItem[], (keep?: ReminderItem[]) => void] {
  const [items, setItems] = useState<ReminderItem[]>([]);
  useEffect(() => {
    const check = () => {
      const now = localDateTime();
      const found: ReminderItem[] = [];
      for (const a of store.activeAdmissions()) {
        for (const t of dueReminders(a.tasks, now)) {
          found.push({ admId: a.id, taskId: t.id, bed: bedLabel(a.bedKey, store.settings.sectors, a.bedRaw), name: store.patientOf(a).name, text: t.text, dueAt: t.dueAt! });
          store.updateTask(a.id, t.id, { remindedAt: now });
        }
      }
      if (!found.length) return;
      tap('warning');
      setItems((cur) => [...cur, ...found.filter((f) => !cur.some((c) => c.taskId === f.taskId))]);
      if (document.visibilityState === 'hidden') void systemNotify(found.length);
    };
    check();
    const iv = setInterval(check, 30_000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); };
  }, [store]);
  return [items, (keep) => setItems(keep ?? [])];
}

export function ReminderBanner({ items, onOpen, onClose }: { items: ReminderItem[]; onOpen: (it: ReminderItem) => void; onClose: (keep?: ReminderItem[]) => void }) {
  if (!items.length) return null;
  return (
    <div className="card" role="alert" style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top) + 8px)', left: 8, right: 8, zIndex: 60, boxShadow: '0 8px 24px rgba(0,0,0,.25)', borderLeft: '4px solid var(--orange, #f59e0b)', maxHeight: '45vh', overflow: 'auto' }}>
      <div className="flex" style={{ justifyContent: 'space-between' }}>
        <b><Icon name="tasks" size={16} /> Lembrete{items.length > 1 ? `s (${items.length})` : ''}</b>
        <button className="btn sm" onClick={() => onClose()}>OK</button>
      </div>
      {items.map((it) => (
        <button key={it.taskId} className="row" style={{ width: '100%', padding: '6px 0' }} onClick={() => { onOpen(it); onClose(items.filter((x) => x.taskId !== it.taskId)); }}>
          <div className="grow" style={{ textAlign: 'left' }}>
            <div className="small"><b>{it.dueAt.slice(11, 16)}</b> · {it.text}</div>
            <div className="tiny muted">{it.bed} · {it.name}</div>
          </div>
          <Icon name="chevR" size={14} />
        </button>
      ))}
    </div>
  );
}
