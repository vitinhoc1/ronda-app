// Datas salvas com o ano errado (um ano antes).
//
// Datas curtas ("17/12", sem ano) eram lidas com o ano da data de referência e, se ficassem depois
// dela, voltavam um ano. Exames de 17/12 importados com a visita marcada em 11/12 viravam 17/12 do ano
// anterior: na curva iam para a esquerda, o valor de 11/12 parecia o mais recente e a transfusão
// aparecia no lugar errado. Aqui só se DETECTA o padrão; a correção é feita pelo usuário, com botão.

import type { Admission, ISODate, LabResult } from './types';
import { addDays, daysBetween, fmtBR } from './util';

export interface YearShiftDate {
  /** Data salva (ano provavelmente errado). */
  from: ISODate;
  /** A mesma data um ano depois. */
  to: ISODate;
  labIds: string[];
  txIds: string[];
}

export function plusOneYear(d: ISODate): ISODate {
  const y = +d.slice(0, 4) + 1;
  const md = d.slice(5);
  // 29/02 → 28/02 no ano seguinte (não bissexto)
  if (md === '02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) return `${y}-02-28`;
  return `${y}-${md}`;
}

const NEAR = 60;

/**
 * Datas de exames/transfusões desta internação que parecem estar com o ano anterior.
 * Com data de internação: antes da internação (mais de 30 dias) e, um ano depois, dentro dela.
 * Sem data de internação: um ano depois cai junto de outras coletas da mesma internação.
 * Nunca sugere uma data que ficaria no futuro.
 */
export function suspectYearShifts(a: Pick<Admission, 'admitDate' | 'transfusions'>, labs: LabResult[], today: ISODate): YearShiftDate[] {
  const txs = a.transfusions ?? [];
  const all = new Map<ISODate, { labIds: string[]; txIds: string[] }>();
  const slot = (d: ISODate) => { let s = all.get(d); if (!s) { s = { labIds: [], txIds: [] }; all.set(d, s); } return s; };
  for (const l of labs) slot(l.collectedDate).labIds.push(l.id);
  for (const t of txs) slot(t.date).txIds.push(t.id);
  const dates = [...all.keys()];
  const near = (d: ISODate, except: (x: ISODate) => boolean) => dates.filter((x) => !except(x) && Math.abs(daysBetween(d, x)) <= NEAR).length;

  const out: YearShiftDate[] = [];
  for (const d of dates.sort()) {
    const to = plusOneYear(d);
    if (to > addDays(today, 1)) continue;
    let suspect: boolean;
    if (a.admitDate) {
      suspect = daysBetween(d, a.admitDate) > 30 && daysBetween(to, a.admitDate) <= 30;
    } else {
      // uma internação não dura um ano: se há coletas perto de "d + 1 ano", "d" é o ano errado
      suspect = near(to, (x) => x === d) > 0;
    }
    if (suspect) out.push({ from: d, to, ...all.get(d)! });
  }
  return out;
}

export function yearShiftSummary(s: YearShiftDate[]): string {
  return s.map((x) => `${fmtBR(x.from)} → ${fmtBR(x.to)}`).join(', ');
}
