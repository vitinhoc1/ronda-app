// Logbook cirúrgico: procedimentos realizados em que o usuário marcou a própria função.
// Exportação sem identificação do paciente (idade e sexo apenas; iniciais opcionais).
import type { Admission, ISODate, Patient, Procedure, Settings } from './types';
import { ageFrom, fmtBR, upper } from './util';

export type SurgRole = 'cirurgiao' | 'auxiliar1' | 'auxiliar2' | 'instrumentador' | 'observador';

export const SURG_ROLE_LABEL: Record<SurgRole, string> = {
  cirurgiao: 'Cirurgião',
  auxiliar1: '1º auxiliar',
  auxiliar2: '2º auxiliar',
  instrumentador: 'Instrumentador',
  observador: 'Observador',
};

export interface LogEntry {
  date: ISODate;
  time?: string;
  procedure: string;
  role: SurgRole;
  preceptor?: string;
  age?: number;
  sex?: string;
  initials: string;
  admissionId: string;
  procedureId: string;
}

export function myLog(p: Procedure, me: string) {
  return p.log?.find((x) => x.user === me);
}

/** Marca (ou desmarca, com role undefined) a função do usuário no procedimento. */
export function setMyRole(p: Procedure, me: string, role: SurgRole | undefined, preceptor?: string, now = new Date().toISOString()): Procedure {
  const others = (p.log ?? []).filter((x) => x.user !== me);
  return { ...p, log: role ? [...others, { user: me, role, preceptor: preceptor?.trim() || undefined, at: now }] : others };
}

const initialsOf = (name: string) => name.trim().split(/\s+/).filter((w) => !/^(D[AEO]S?|E)$/i.test(w)).map((w) => `${w[0].toUpperCase()}.`).join('');

export function logbookEntries(admissions: Admission[], patientOf: (a: Admission) => Patient, me: string, opts: { from?: ISODate; to?: ISODate; role?: SurgRole; archive?: Settings['logArchive'] } = {}): LogEntry[] {
  const out: LogEntry[] = [];
  for (const x of opts.archive ?? []) {
    if (x.user !== me || (opts.from && x.date < opts.from) || (opts.to && x.date > opts.to) || (opts.role && x.role !== opts.role)) continue;
    out.push({ date: x.date, time: x.time, procedure: x.procedure, role: x.role, preceptor: x.preceptor, age: x.age, sex: x.sex, initials: '', admissionId: '', procedureId: '' });
  }
  for (const a of admissions) {
    const pt = patientOf(a);
    for (const p of a.procedures) {
      const mine = myLog(p, me);
      if (!mine || p.status !== 'realizado' || !p.date) continue;
      if (opts.from && p.date < opts.from) continue;
      if (opts.to && p.date > opts.to) continue;
      if (opts.role && mine.role !== opts.role) continue;
      out.push({ date: p.date, time: p.time, procedure: upper(p.name), role: mine.role, preceptor: mine.preceptor, age: ageFrom(pt.birthDate, p.date, pt.age), sex: pt.sex || undefined, initials: initialsOf(pt.name), admissionId: a.id, procedureId: p.id });
    }
  }
  return out.sort((x, y) => (x.date === y.date ? (x.time ?? '').localeCompare(y.time ?? '') : x.date < y.date ? -1 : 1));
}

/** Totais por função e por procedimento (mesmo nome). */
export function logbookSummary(entries: LogEntry[]) {
  const byRole = new Map<SurgRole, number>();
  const byProc = new Map<string, { total: number; roles: Partial<Record<SurgRole, number>> }>();
  for (const e of entries) {
    byRole.set(e.role, (byRole.get(e.role) ?? 0) + 1);
    const k = e.procedure.replace(/\s+/g, ' ').trim();
    const cur = byProc.get(k) ?? { total: 0, roles: {} };
    cur.total++;
    cur.roles[e.role] = (cur.roles[e.role] ?? 0) + 1;
    byProc.set(k, cur);
  }
  return { byRole, byProc: [...byProc.entries()].sort((a, b) => b[1].total - a[1].total) };
}

const csvCell = (v: string | number | undefined) => {
  const s = v === undefined ? '' : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV (separador ";", abre no Excel em português). Sem nome, atendimento ou prontuário. */
export function logbookCSV(entries: LogEntry[], withInitials = false): string {
  const head = ['Data', 'Procedimento', 'Função', 'Preceptor', 'Idade', 'Sexo', ...(withInitials ? ['Iniciais'] : [])];
  const rows = entries.map((e) => [fmtBR(e.date), e.procedure, SURG_ROLE_LABEL[e.role], e.preceptor, e.age, e.sex, ...(withInitials ? [e.initials] : [])].map(csvCell).join(';'));
  return '\uFEFF' + [head.join(';'), ...rows].join('\r\n');
}

/** Texto para copiar/imprimir. */
export function logbookText(entries: LogEntry[], who: string, period: string): string {
  const s = logbookSummary(entries);
  const lines = [
    `LOGBOOK CIRÚRGICO – ${who}`,
    period,
    `TOTAL: ${entries.length} · ${[...s.byRole.entries()].map(([r, n]) => `${SURG_ROLE_LABEL[r]}: ${n}`).join(' · ')}`,
    '',
    ...entries.map((e) => `${fmtBR(e.date)} – ${e.procedure} – ${SURG_ROLE_LABEL[e.role].toUpperCase()}${e.preceptor ? ` – PRECEPTOR: ${upper(e.preceptor)}` : ''}${e.age !== undefined ? ` – ${e.age}A` : ''}${e.sex ? ` ${e.sex}` : ''}`),
    '',
    'POR PROCEDIMENTO:',
    ...s.byProc.map(([name, v]) => `${name}: ${v.total} (${Object.entries(v.roles).map(([r, n]) => `${SURG_ROLE_LABEL[r as SurgRole]} ${n}`).join(', ')})`),
  ];
  return lines.join('\n');
}
