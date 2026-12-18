import type { Priority, Task, TaskState } from './types';
import { uid } from './util';

/** Ciclo: pendente → solicitado → concluído → pendente. */
export function nextState(s: TaskState): TaskState {
  return s === 'pending' ? 'requested' : s === 'requested' ? 'done' : 'pending';
}

export function cycleTask(t: Task, now: string = new Date().toISOString()): Task {
  const state = nextState(t.state);
  const out: Task = { ...t, state };
  if (state === 'requested') {
    out.requestedAt = now;
    out.doneAt = undefined;
  } else if (state === 'done') {
    out.doneAt = now;
    if (!out.requestedAt) out.requestedAt = now;
  } else {
    // Retorno a pendente (correção de toque acidental): limpa marcas.
    out.requestedAt = undefined;
    out.doneAt = undefined;
  }
  return out;
}

export function newTask(text: string, priority: Priority = 'normal', now = new Date().toISOString()): Task {
  return { id: uid('t_'), text: text.trim(), state: 'pending', priority, createdAt: now };
}

export const STATE_LABEL: Record<TaskState, string> = {
  pending: 'Pendente',
  requested: 'Solicitado',
  done: 'Concluído',
};

export const PRIORITY_RANK: Record<Priority, number> = { alta: 0, normal: 1, baixa: 2 };

export function visibleTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.deletedAt);
}

export function openTasks(tasks: Task[]): Task[] {
  return visibleTasks(tasks).filter((t) => t.state !== 'done');
}

export function taskCounts(tasks: Task[]) {
  const v = visibleTasks(tasks);
  return {
    total: v.length,
    pending: v.filter((t) => t.state === 'pending').length,
    requested: v.filter((t) => t.state === 'requested').length,
    done: v.filter((t) => t.state === 'done').length,
  };
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const [it] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, it);
  return out;
}

/**
 * Sugere pendências a partir de uma conduta (texto livre), por frases.
 * Apenas sugestões: exigem confirmação do médico.
 */
export function suggestTasksFromConduct(text: string): string[] {
  const verbs = /^(SOLICIT|PEDI|COLET|AVALI|CONFERIR|CHECAR|VERIFICAR|PROGRAM|AGEND|RETIRAR|SACAR|TROCAR|INICIAR|SUSPENDER|MANTER|REAVALIAR|ACOMPANHAR|DISCUTIR|CONTATAR|ENCAMINHAR|REALIZAR|PARECER|INTERCONSULTA|ALTA|JEJUM|LIBERAR|PROGREDIR|AGUARDAR|RX|TC|USG|ECO|EDA|CPRE|HEMOGRAMA|LABS?|EXAMES)/i;
  return text
    .split(/\n|;|•|(?:^|\s)-\s|\.\s+(?=[A-ZÀ-Ú])/)
    .map((s) => s.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
    .filter((s) => s.length >= 4 && verbs.test(s))
    .map((s) => s.replace(/\.$/, ''));
}

/**
 * Horário escrito na pendência: "TC às 14h", "até 16:30", "14h30", "as 9h". Hora solta ("TC 14h")
 * só com minutos ou dois-pontos; intervalos de dose ("6/6H"), durações ("em 6h", "por 24h") são ignorados.
 */
export function timeFromText(text: string): string | undefined {
  const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const fmt = (h: number, m: number) => (h <= 23 && m <= 59 ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` : undefined);
  const withWord = t.match(/(?:^|[^A-Z])(?:AS|ATE|A PARTIR DAS|HORARIO|HORA|PARA AS)\s+(\d{1,2})\s*(?:(?:H|:)\s*(\d{2})?\b|HS\b|HRS?\b)/);
  if (withWord) return fmt(+withWord[1], withWord[2] ? +withWord[2] : 0);
  const bare = t.match(/(?:^|[\s,(])(\d{1,2})(?::(\d{2})|H(\d{2}))\b/);
  if (bare) return fmt(+bare[1], +(bare[2] ?? bare[3]));
  return undefined;
}

/** Data-hora local "AAAA-MM-DDTHH:MM:00" (sem fuso), como o relógio do aparelho. */
export function localDateTime(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

/** Pendências abertas cujo horário chegou e ainda não foram lembradas. */
export function dueReminders(tasks: Task[], now: string = localDateTime()): Task[] {
  return openTasks(tasks).filter((t) => t.dueAt && t.dueAt <= now && (!t.remindedAt || t.remindedAt < t.dueAt));
}
