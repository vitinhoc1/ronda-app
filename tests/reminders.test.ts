import { describe, expect, it } from 'vitest';
import { dueReminders, newTask, timeFromText } from '../src/core/tasks';

describe('horário nas pendências', () => {
  it.each([
    ['TC às 14h, cobrar laudo', '14:00'],
    ['cobrar laudo até 16:30', '16:30'],
    ['USG as 9h', '09:00'],
    ['RX 14h30', '14:30'],
    ['coletar gaso 07:15', '07:15'],
    ['Reavaliar às 18 hs', '18:00'],
  ])('%s → %s', (t, h) => expect(timeFromText(t)).toBe(h));
  it.each(['Dipirona 6/6H', 'Reavaliar em 6h', 'Jejum por 24h', 'Hemograma amanhã', 'D10/10'])('sem horário: %s', (t) => expect(timeFromText(t)).toBeUndefined());
  it('lembra uma vez, quando o horário chega, só pendências abertas', () => {
    const a = { ...newTask('TC às 14h'), dueAt: '2026-12-18T14:00:00' };
    const b = { ...newTask('feito'), dueAt: '2026-12-18T13:00:00', state: 'done' as const };
    const c = { ...a, id: 'c', remindedAt: '2026-12-18T14:00:30' };
    expect(dueReminders([a, b, c], '2026-12-18T13:59:00')).toEqual([]);
    expect(dueReminders([a, b, c], '2026-12-18T14:00:00').map((t) => t.text)).toEqual(['TC às 14h']);
  });
});
