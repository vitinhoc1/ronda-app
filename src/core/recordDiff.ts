// Comparação da evolução colada hoje com a anterior (mesmo paciente): o que é novo, o que mudou
// e o que só se repete. Nada é inventado nem apagado: as linhas novas são acrescentadas ao que já existe.
import type { ImagingReport, ISODate, VitalSigns } from './types';
import type { ImagingEntry } from './imaging';

/** Linha normalizada para comparar (sem acento, maiúsculas, espaços e pontuação das pontas). */
export function normLine(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/^[\s\-•*#>·.;,:]+|[\s.;,#]+$/g, '')
    .replace(/\s*([:;,/()+=])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const lines = (t?: string) => (t ?? '').split('\n').map((l) => l.trim()).filter((l) => normLine(l));

/** Diferença por linhas: as novas (na ordem de hoje) e as que saíram (estavam antes e não estão mais). */
export function lineDiff(prev: string | undefined, cur: string | undefined): { added: string[]; removed: string[]; same: number } {
  const p = lines(prev), c = lines(cur);
  const pset = new Set(p.map(normLine)), cset = new Set(c.map(normLine));
  const added = c.filter((l, i) => !pset.has(normLine(l)) && c.findIndex((x) => normLine(x) === normLine(l)) === i);
  const removed = p.filter((l, i) => !cset.has(normLine(l)) && p.findIndex((x) => normLine(x) === normLine(l)) === i);
  return { added, removed, same: c.filter((l) => pset.has(normLine(l))).length };
}

/**
 * Junta o texto de hoje ao que já existe, sem apagar nada:
 *  - linha igual: fica como está;
 *  - linha alterada (parecida com uma existente): a versão de hoje entra no lugar dela;
 *  - linha nova: acrescentada no fim.
 * Linhas que existiam e não vieram hoje permanecem.
 */
export function mergeLines(existing: string | undefined, cur: string): { text: string; added: string[]; changed: { from: string; to: string }[] } {
  if (!existing?.trim()) return { text: cur.trim(), added: lines(cur), changed: [] };
  const out = lines(existing);
  const have = () => new Set(out.map(normLine));
  const added: string[] = [];
  const changed: { from: string; to: string }[] = [];
  const used = new Set<number>();
  for (const l of lines(cur)) {
    if (have().has(normLine(l))) { used.add(out.findIndex((x) => normLine(x) === normLine(l))); continue; }
    // mesma linha com mudança (ex.: diagnóstico acrescido, dia de PO): substitui a anterior
    let best = -1, bestSim = 0;
    out.forEach((x, i) => { if (used.has(i)) return; const sim = textSimilarity(x, l); if (sim > bestSim) { bestSim = sim; best = i; } });
    if (best >= 0 && bestSim >= 0.6) { changed.push({ from: out[best], to: l }); out[best] = l; used.add(best); continue; }
    out.push(l); used.add(out.length - 1); added.push(l);
  }
  return { text: out.join('\n'), added, changed };
}

/** Acrescenta ao texto atual o que mudou hoje (versão em texto de mergeLines). */
export function mergeAdded(existing: string | undefined, cur: string): string {
  return mergeLines(existing, cur).text;
}

/** Palavras do texto (para semelhança entre laudos que mudaram pouco: OCR, quebras de linha). */
function words(s: string): Set<string> {
  return new Set(normLine(s.replace(/\n/g, ' ')).split(/[^A-Z0-9,]+/).filter((w) => w.length > 1));
}

/** Semelhança de 0 a 1 entre dois textos (palavras em comum / palavras do menor). */
export function textSimilarity(a: string, b: string): number {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}

const kindOf = (label: string) => normLine(label).replace(/[^A-Z ]/g, ' ').split(' ').filter(Boolean).slice(0, 2).join(' ');

/**
 * Exame de imagem já cadastrado? Mesmo tipo e:
 *  - mesma data, ou
 *  - sem data no texto de hoje e laudo praticamente igual (é o mesmo exame repetido na evolução).
 * Com data escrita e diferente, é outro exame (ex.: TC de controle), mesmo com laudo parecido.
 */
export function findSameImaging(e: Pick<ImagingEntry, 'label' | 'kind' | 'date' | 'text'>, existing: Pick<ImagingReport, 'kind' | 'title' | 'date' | 'fullText'>[]): Pick<ImagingReport, 'kind' | 'title' | 'date' | 'fullText'> | undefined {
  const sameType = (x: Pick<ImagingReport, 'kind' | 'title'>) => (e.kind !== 'OUTRO' && x.kind === e.kind) || kindOf(x.title) === kindOf(e.label);
  for (const x of existing) {
    if (!sameType(x)) continue;
    const sim = textSimilarity(e.text, x.fullText);
    if (normLine(x.fullText) === normLine(e.text) && (!e.date || !x.date || x.date === e.date)) return x;
    if (e.date && x.date === e.date && sim >= 0.6) return x;
    if (!e.date && sim >= 0.85) return x;
  }
  return undefined;
}

/** Sinais vitais que mudaram em relação à anterior ("PA 120x80 → 130x85"). */
export function vitalsChanges(prev: VitalSigns | undefined, cur: VitalSigns | undefined): string[] {
  if (!cur) return [];
  const f: [string, (v: VitalSigns) => string | undefined][] = [
    ['PA', (v) => (v.pas || v.pad ? `${v.pas ?? '?'}x${v.pad ?? '?'}` : undefined)],
    ['FC', (v) => v.fc], ['FR', (v) => v.fr], ['SAT', (v) => v.sat], ['TAX', (v) => v.temp], ['GLIC', (v) => v.glic], ['PAM', (v) => v.pam],
  ];
  const out: string[] = [];
  for (const [k, g] of f) {
    const a = prev ? g(prev) : undefined, b = g(cur);
    if (b && a !== b) out.push(a ? `${k} ${a} → ${b}` : `${k} ${b}`);
  }
  return out;
}

/** Linhas de exames iguais às da evolução anterior (já importadas): não precisam de data de novo. */
export function sameLabLines(prev: string | undefined, cur: string | undefined): boolean {
  const d = lineDiff(prev, cur);
  return !!cur?.trim() && d.added.length === 0;
}

export type FieldMode = 'add' | 'replace' | 'skip';

/** Modo sugerido para um campo do prontuário: igual → nada; com mudanças → juntar; vazio → preencher. */
export function suggestMode(existing: string | undefined, cur: string): { mode: FieldMode; added: string[]; changed: { from: string; to: string }[] } {
  if (!existing?.trim()) return { mode: 'replace', added: lines(cur), changed: [] };
  const m = mergeLines(existing, cur);
  return { mode: m.added.length || m.changed.length ? 'add' : 'skip', added: m.added, changed: m.changed };
}

export const isoMax = (xs: (ISODate | undefined)[]) => xs.filter(Boolean).sort().pop();
