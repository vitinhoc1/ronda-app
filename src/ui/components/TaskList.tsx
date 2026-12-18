import { useLayoutEffect, useRef, useState } from 'react';
import type { Priority, Task } from '../../core/types';
import { STATE_LABEL, localDateTime, visibleTasks } from '../../core/tasks';
import { fmtBR, fmtDateTime, todayISO } from '../../core/util';
import { Icon, TaskCircle } from './Icon';
import { Field, Sheet } from './ui';
import { useApp, useStore } from '../ctx';
import { tap } from '../../services/haptics';

export function TaskList({ admissionId, showDone: showDoneDefault = false, compact = false }: { admissionId: string; showDone?: boolean; compact?: boolean }) {
  const store = useStore();
  const { toast } = useApp();
  const a = store.admissions.get(admissionId);
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(showDoneDefault);
  const [editing, setEditing] = useState<Task | null>(null);
  const [drag, setDrag] = useState<{ id: string; y0: number; dy: number; h: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  if (!a) return null;
  const all = visibleTasks(a.tasks);
  const open = all.filter((t) => t.state !== 'done');
  const done = all.filter((t) => t.state === 'done');
  const shown = showDone ? [...open, ...done] : open;

  const add = () => {
    if (!draft.trim()) return;
    store.addTask(admissionId, draft.trim());
    setDraft('');
    tap();
  };

  const del = (t: Task) => {
    store.deleteTask(admissionId, t.id);
    tap('warning');
    toast('Pendência excluída', () => store.restoreTask(admissionId, t.id));
  };

  const onDragStart = (t: Task, e: React.PointerEvent) => {
    const el = (e.currentTarget as HTMLElement).closest('.task-wrap') as HTMLElement;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: t.id, y0: e.clientY, dy: 0, h: el.offsetHeight });
  };
  const onDragMove = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag({ ...drag, dy: e.clientY - drag.y0 });
  };
  const onDragEnd = () => {
    if (!drag) return;
    const ids = shown.map((t) => t.id);
    const from = ids.indexOf(drag.id);
    const to = Math.max(0, Math.min(ids.length - 1, from + Math.round(drag.dy / drag.h)));
    if (to !== from) {
      ids.splice(from, 1);
      ids.splice(to, 0, drag.id);
      store.reorderTasks(admissionId, ids);
      tap();
    }
    setDrag(null);
  };

  return (
    <div className="list" ref={listRef}>
      {shown.map((t) => (
        <SwipeRow key={t.id} onDelete={() => del(t)} dragging={drag?.id === t.id} dy={drag?.id === t.id ? drag.dy : 0}>
          <div className={`task ${t.state === 'done' ? 'done' : ''} ${drag?.id === t.id ? 'dragging' : ''}`}>
            <button className="state" aria-label={`Situação: ${STATE_LABEL[t.state]}. Tocar para avançar.`} onClick={() => { store.cycleTask(admissionId, t.id); tap(t.state === 'requested' ? 'success' : 'light'); }}>
              <TaskCircle state={t.state} />
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <InlineText value={t.text} done={t.state === 'done'} onCommit={(v) => (v.trim() ? store.updateTask(admissionId, t.id, { text: v.trim() }) : del(t))} />
              {t.dueAt && <DueChip t={t} />}
              {!compact && (t.priority !== 'normal' || t.due || t.note || t.requestedAt || t.doneAt) && (
                <div className="meta">
                  {t.priority === 'alta' && <span className="prio-alta">! Alta · </span>}
                  {t.priority === 'baixa' && <span>Baixa · </span>}
                  {t.due && <span style={{ color: t.state !== 'done' && t.due < todayISO() ? 'var(--red)' : undefined }}>Prazo {fmtBR(t.due)} · </span>}
                  {t.requestedAt && <span>Solic. {fmtDateTime(t.requestedAt).slice(0, 16)} </span>}
                  {t.doneAt && <span>· Concl. {fmtDateTime(t.doneAt).slice(0, 16)}</span>}
                  {t.note && <div>📝 {t.note}</div>}
                </div>
              )}
            </div>
            <button className="navbtn" style={{ minWidth: 30, padding: 4 }} aria-label="Opções da pendência" onClick={() => setEditing(t)}><Icon name="more" size={20} /></button>
            <span className="handle" aria-label="Arrastar para reordenar" onPointerDown={(e) => onDragStart(t, e)} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}>
              <Icon name="grip" size={18} />
            </span>
          </div>
        </SwipeRow>
      ))}
      <div className="add-row">
        <span style={{ width: 28, display: 'inline-flex', justifyContent: 'center', color: 'var(--accent)' }}><Icon name="plus" size={20} /></span>
        <input
          aria-label="Nova pendência"
          placeholder="Nova pendência…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          enterKeyHint="done"
        />
        {draft && <button className="btn sm primary" onClick={add}>Adicionar</button>}
      </div>
      {done.length > 0 && (
        <button className="row tappable small muted" onClick={() => setShowDone(!showDone)} style={{ justifyContent: 'center' }}>
          {showDone ? 'Ocultar concluídas' : `Mostrar concluídas (${done.length})`}
        </button>
      )}
      {editing && <TaskEditor task={editing} onClose={() => setEditing(null)} onSave={(p) => { store.updateTask(admissionId, editing.id, p); setEditing(null); }} onDelete={() => { del(editing); setEditing(null); }} />}
    </div>
  );
}

function InlineText({ value, onCommit, done }: { value: string; onCommit: (v: string) => void; done: boolean }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => setV(value), [value]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [v]);
  return (
    <textarea
      ref={ref}
      className="text"
      rows={1}
      aria-label="Texto da pendência"
      value={v}
      style={{ textDecoration: done ? 'line-through' : undefined, width: '100%' }}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v !== value) onCommit(v); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
    />
  );
}

function SwipeRow({ children, onDelete, dragging, dy }: { children: React.ReactNode; onDelete: () => void; dragging: boolean; dy: number }) {
  const [x, setX] = useState(0);
  const start = useRef<{ x: number; y: number; active: boolean } | null>(null);
  return (
    <div
      className="task-wrap"
      style={{ transform: dragging ? `translateY(${dy}px)` : undefined, zIndex: dragging ? 5 : undefined }}
      onTouchStart={(e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: false }; }}
      onTouchMove={(e) => {
        const s = start.current;
        if (!s) return;
        const dx = e.touches[0].clientX - s.x;
        const dyy = e.touches[0].clientY - s.y;
        if (!s.active && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dyy) * 1.5) s.active = true;
        if (s.active) setX(Math.min(0, dx));
      }}
      onTouchEnd={() => {
        if (x < -110) { setX(-400); setTimeout(() => { onDelete(); setX(0); }, 160); }
        else setX(0);
        start.current = null;
      }}
    >
      {x < 0 && <div className="del-bg"><Icon name="trash" size={18} />&nbsp;Excluir</div>}
      <div style={{ transform: `translateX(${x}px)`, transition: start.current?.active ? 'none' : 'transform 0.18s' }}>{children}</div>
    </div>
  );
}

function TaskEditor({ task, onClose, onSave, onDelete }: { task: Task; onClose: () => void; onSave: (p: Partial<Task>) => void; onDelete: () => void }) {
  const [text, setText] = useState(task.text);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [due, setDue] = useState(task.due ?? '');
  const [note, setNote] = useState(task.note ?? '');
  const [dueAt, setDueAt] = useState(task.dueAt?.slice(0, 16) ?? '');
  const save = () => {
    const d = dueAt ? `${dueAt.slice(0, 16)}:00` : undefined;
    // horário novo/alterado: volta a lembrar (se ainda não passou)
    const reminded = d && d === task.dueAt ? task.remindedAt : d && d <= localDateTime() ? localDateTime() : undefined;
    onSave({ text: text.trim() || task.text, priority, due: due || undefined, note: note.trim() || undefined, dueAt: d, remindedAt: reminded });
  };
  return (
    <Sheet title="Pendência" onClose={onClose} right={<button className="navbtn bold" onClick={save}>Salvar</button>}>
      <Field label="Descrição"><textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Prioridade">
        <div className="flex">
          {(['alta', 'normal', 'baixa'] as Priority[]).map((p) => (
            <button key={p} className={`chip ${priority === p ? 'on' : ''}`} onClick={() => setPriority(p)}>{p[0].toUpperCase() + p.slice(1)}</button>
          ))}
        </div>
      </Field>
      <Field label="Lembrete (data e hora)" hint="O app avisa nesse horário (com o app aberto). Escrever &quot;às 14h&quot; na pendência já preenche.">
        <div className="flex">
          <input type="datetime-local" className="input" value={dueAt} onChange={(e) => setDueAt(e.target.value)} aria-label="Lembrete" />
          {dueAt && <button className="btn sm" onClick={() => setDueAt('')}>Sem lembrete</button>}
        </div>
      </Field>
      <Field label="Prazo em dias (opcional)"><input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <Field label="Observações"><textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="card tight small muted">
        Criada em {fmtDateTime(task.createdAt)}
        {task.requestedAt && <> · Solicitada em {fmtDateTime(task.requestedAt)}</>}
        {task.doneAt && <> · Concluída em {fmtDateTime(task.doneAt)}</>}
      </div>
      <button className="btn danger block" onClick={onDelete}><Icon name="trash" size={18} /> Excluir pendência</button>
    </Sheet>
  );
}

/** "⏰ 14:00" (ou "⏰ 17/12 14:00" em outro dia); vermelho quando passou e não foi concluída. */
function DueChip({ t }: { t: Task }) {
  const now = localDateTime();
  const late = t.state !== 'done' && t.dueAt! <= now;
  const sameDay = t.dueAt!.slice(0, 10) === now.slice(0, 10);
  return <div className="tiny" style={{ color: late ? 'var(--red)' : 'var(--accent)', fontWeight: 600 }}>⏰ {sameDay ? '' : `${fmtBR(t.dueAt!.slice(0, 10)).slice(0, 5)} `}{t.dueAt!.slice(11, 16)}{late ? ' · no horário' : ''}</div>;
}
