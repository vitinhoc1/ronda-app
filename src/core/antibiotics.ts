// Antibióticos da prescrição → antibioticoterapia da internação (aba Prontuário → ANTIBIOTICOTERAPIA).
//
// Só entra o que a prescrição mostra: o nome como está escrito, o dia ("D3/5" → início 2 dias antes da
// data da prescrição, 5 dias previstos). Sem "Dx" o início fica em branco (não é inventado). Nada é
// encerrado sozinho: suspender continua sendo decisão do usuário.

import type { Admission, Antibiotic, ISODate, PrescriptionItem } from './types';
import { ATB_NAMES } from './census';
import { foldSameLength } from './labs/parse';
import { addDays, fmtBR, upper } from './util';

const SALT = /^(CLORIDRATO|FUMARATO|SULFATO|CITRATO|SODIC[OA]|POTASSIC[OA]|DISSODIC[OA]|MONOIDRATAD[OA]|DE|DO|DA|\+)$/;
/** Uso local (pomada, colírio, gel…): não é antibioticoterapia sistêmica. */
const LOCAL = /\b(TOPIC\w*|POMADA|CREME|COLIRIO|GEL|VAGINAL|OTOLOG\w*|OFTALM\w*|NEBULIZ\w*|INALAT\w*)\b/;

/** Chave do fármaco: o nome do antibiótico conhecido ou a primeira palavra que não é sal ("CLORIDRATO DE VANCOMICINA" → "VANCOMICINA"). */
export function drugKey(text: string): string {
  const f = foldSameLength(upper(text)).replace(/[^A-Z0-9 +]/g, ' ');
  const known = f.match(ATB_NAMES)?.[1];
  if (known) return known.slice(0, 6);
  const w = f.split(/\s+/).filter((x) => x && !SALT.test(x))[0] ?? '';
  return w.slice(0, 6);
}

export type AtbStatus = 'sim' | 'nao' | 'duvida';

/**
 * É antibiótico? Pelo NOME (lista de antimicrobianos) ou pela marca "(ATB)" do MV / confirmação do usuário.
 * O dia de uso ("D6/9") sozinho não basta: o MV marca dias em qualquer medicamento (bisoprolol, mirtazapina…).
 * Com dia de uso e nome desconhecido: 'duvida' (o app pergunta).
 */
export function atbStatus(i: PrescriptionItem): AtbStatus {
  if (i.atb === true) return 'sim';
  if (i.atb === false) return 'nao';
  if (i.category !== 'medicamento' && i.category !== 'hidratacao') return 'nao';
  const f = foldSameLength(upper(`${i.text} ${i.route ?? ''}`));
  if (LOCAL.test(f)) return 'nao';
  if (ATB_NAMES.test(foldSameLength(upper(i.text)))) return 'sim';
  return i.atbDay ? 'duvida' : 'nao';
}

export function isAntibioticItem(i: PrescriptionItem): boolean {
  return atbStatus(i) === 'sim';
}

/**
 * Antibioticoterapia que veio da prescrição por engano (versões anteriores contavam qualquer item com dia de uso):
 * nota "Da prescrição de…", nome que não é antimicrobiano e nenhum item da prescrição confirmado como antibiótico.
 */
export function wrongPrescriptionAntibiotics(adm: Admission, items: PrescriptionItem[]): Antibiotic[] {
  return adm.antibiotics.filter((x) => {
    if (!x.notes?.startsWith('Da prescrição de') || x.notes.includes('confirmado')) return false;
    if (ATB_NAMES.test(foldSameLength(upper(x.drug)))) return false;
    const k = drugKey(x.drug);
    return !items.some((i) => i.atb === true && drugKey(i.text) === k);
  });
}

/** Nome para a antibioticoterapia: o texto do item sem a via solta no fim ("NITROFURANTOINA 100MG - VO" → "NITROFURANTOINA 100MG"), com a frequência. */
function drugLabel(i: PrescriptionItem): string {
  const base = upper(i.text).replace(/\s*[-–]\s*(VO|EV|IV|IM|SC|SNE|SNG)\s*$/, '').trim();
  return [base, i.frequency && !base.includes(upper(i.frequency)) ? upper(i.frequency) : ''].filter(Boolean).join(' ');
}

export interface AtbFromRx { drug: string; key: string; start?: ISODate; plannedDays?: number; day?: number }

/** Antibióticos de uma prescrição, com início calculado pelo dia escrito ("D3/5" em 18/12 → início 16/12). */
export function prescriptionAntibiotics(items: PrescriptionItem[], date: ISODate): AtbFromRx[] {
  const out: AtbFromRx[] = [];
  for (const i of items) {
    if (!isAntibioticItem(i)) continue;
    const key = drugKey(i.text);
    if (!key || out.some((x) => x.key === key)) continue;
    const m = i.atbDay?.match(/D\s*(\d{1,3})(?:\s*\/\s*(\d{1,3}))?/i);
    const day = m ? +m[1] : undefined;
    out.push({ drug: drugLabel(i), key, day, start: day && day >= 1 ? addDays(date, -(day - 1)) : undefined, plannedDays: m?.[2] ? +m[2] : undefined });
  }
  return out;
}

export interface AtbSync { added: Antibiotic[]; updated: { drug: string; what: string }[] }

/**
 * Leva os antibióticos da prescrição para a antibioticoterapia (muda `adm`).
 * Já cadastrado (mesmo fármaco, em uso): só completa início/dias previstos que estiverem em branco.
 * Encerrado: entra de novo só se o início calculado for depois do fim (novo curso).
 */
export function syncAntibiotics(adm: Admission, items: PrescriptionItem[], date: ISODate, newId: () => string): AtbSync {
  const res: AtbSync = { added: [], updated: [] };
  for (const x of prescriptionAntibiotics(items, date)) {
    const same = adm.antibiotics.filter((y) => drugKey(y.drug) === x.key);
    const active = same.find((y) => y.active);
    if (active) {
      const what: string[] = [];
      if (!active.start && x.start) { active.start = x.start; what.push(`início ${fmtBR(x.start)}`); }
      if (!active.plannedDays && x.plannedDays) { active.plannedDays = x.plannedDays; what.push(`${x.plannedDays} dias`); }
      if (what.length) res.updated.push({ drug: active.drug, what: what.join(', ') });
      continue;
    }
    if (same.some((y) => !y.end || !x.start || y.start === x.start || x.start <= y.end)) continue;
    const ab: Antibiotic = { id: newId(), drug: x.drug, start: x.start, plannedDays: x.plannedDays, active: true, notes: `Da prescrição de ${fmtBR(date)}${x.day ? ` (D${x.day}${x.plannedDays ? `/${x.plannedDays}` : ''})` : ' · início não informado'}` };
    adm.antibiotics.push(ab);
    res.added.push(ab);
  }
  return res;
}
