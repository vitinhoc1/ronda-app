import type { ISODate } from './types';

export function uid(prefix = ''): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Remove acentos, normaliza espaços e converte para maiúsculas. */
export function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameKey(name: string): string {
  return norm(name).replace(/[^A-Z ]/g, '').replace(/\b(DE|DA|DO|DAS|DOS|E)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------- Datas (sempre locais, sem fuso) ----------

export function todayISO(now: Date = new Date()): ISODate {
  return toISODate(now);
}

export function toISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Converte 'DD/MM/AAAA', 'DD/MM/AA', 'DD-MM-AAAA' ou 'AAAA-MM-DD' em ISO. */
export function parseBRDate(s: string | undefined | null): ISODate | undefined {
  if (!s) return undefined;
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = t.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return valid(y, +m[2], +m[1]);
  }
  return undefined;
}

function valid(y: number, mo: number, d: number): ISODate | undefined {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return undefined;
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1) return undefined;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function fmtBR(iso: ISODate | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function fmtBRShort(iso: ISODate | undefined): string {
  if (!iso) return '';
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

export function fmtDateTime(isoDT: string | undefined): string {
  if (!isoDT) return '';
  const d = new Date(isoDT);
  if (isNaN(d.getTime())) return isoDT;
  return `${fmtBR(toISODate(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Diferença em dias de calendário (b - a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  const ua = Date.UTC(ya, ma - 1, da);
  const ub = Date.UTC(yb, mb - 1, db);
  return Math.round((ub - ua) / 86400000);
}

export function addDays(a: ISODate, n: number): ISODate {
  const [y, m, d] = a.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/**
 * Ano de uma data curta ("17/12", sem ano) lida em relação a uma data de referência.
 * Fica no ano da referência, a menos que caia muito no futuro (> 60 dias): aí é do ano anterior
 * ("28/12" numa evolução de janeiro). Antes, qualquer data um dia depois da referência voltava
 * um ano — exames de 17/12 importados com a visita em 11/12 viravam 2025.
 */
export const SHORT_DATE_FUTURE_DAYS = 60;
export function shortDateYear(day: number, month: number, ref: ISODate): number {
  const y = +ref.slice(0, 4);
  const iso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return daysBetween(ref, iso) > SHORT_DATE_FUTURE_DAYS ? y - 1 : y;
}

/** Dia de internação hospitalar. */
export function dihDay(admit: ISODate | undefined, ref: ISODate, admissionDayAs: 0 | 1 = 1): number | undefined {
  if (!admit) return undefined;
  const n = daysBetween(admit, ref);
  if (n < 0) return undefined;
  return n + admissionDayAs;
}

/** Dia de pós-operatório: dia da cirurgia = D0. */
export function poDay(surgery: ISODate | undefined, ref: ISODate): number | undefined {
  if (!surgery) return undefined;
  const n = daysBetween(surgery, ref);
  return n < 0 ? undefined : n;
}

export function poLabel(n: number | undefined): string {
  if (n === undefined) return '';
  return n === 0 ? 'D0 PO' : `${n}º PO`;
}

export function ageFrom(birth: ISODate | undefined, ref: ISODate, fallback?: number): number | undefined {
  if (!birth) return fallback;
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ry, rm, rd] = ref.split('-').map(Number);
  let a = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) a--;
  return a;
}

/**
 * Idade pela data de nascimento digitada (para preencher o campo Idade). undefined se a data
 * estiver incompleta, no futuro ou antes de 1900 (data digitada errada).
 */
export function ageFromBirth(birth: string | undefined, ref: ISODate): number | undefined {
  if (!birth || !/^\d{4}-\d{2}-\d{2}$/.test(birth) || +birth.slice(0, 4) < 1900 || birth > ref) return undefined;
  const a = ageFrom(birth, ref);
  return a !== undefined && a <= 130 ? a : undefined;
}

/** Converte número em texto com vírgula decimal preservando casas. */
export function brNumber(n: number, decimals?: number): string {
  const s = decimals === undefined ? String(n) : n.toFixed(decimals);
  return s.replace('.', ',');
}

export function upper(s: string): string {
  return s.toLocaleUpperCase('pt-BR');
}

export function clean(s: string | undefined): string {
  return (s ?? '').trim();
}

/**
 * Normaliza um link digitado/colado: aceita apenas http(s) (bloqueia javascript:, data: etc.).
 * Sem esquema, assume https. Retorna undefined se inválido.
 */
export function safeLink(raw: string | undefined): string | undefined {
  const t = (raw ?? '').trim();
  if (!t) return undefined;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}
