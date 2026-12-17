import type { Admission, Sector } from './types';
import { norm } from './util';

/** Sequência física padrão da visita (não alfabética). */
export const DEFAULT_SECTORS: Sector[] = [
  { id: 'SE', name: 'Sala de Emergência', beds: ['514 A', '514 B', '514 C', '514 D', '514 E'] },
  {
    id: 'SU',
    name: 'Sala de Urgência',
    beds: Array.from({ length: 18 }, (_, i) => `Maca ${i + 1}`),
  },
  { id: 'E1', name: 'E1', beds: ['1310', '1312', '1314', '1323', '1322', '1325', '1320', '1327'] },
  { id: 'E2', name: 'E2', beds: ['2323', '2322', '2320', '2321', '2319', '2310', '2312', '2314'] },
  {
    id: 'B2',
    name: 'B2',
    beds: ['2028', '2029', '2026', '2025', '2024', '2022', '2020', '2010', '2012', '2014', '2016', '2018'],
  },
  {
    id: 'CT',
    name: 'CT',
    beds: ['117', '116', '114', '110', '100', '102', '104', '106', '108', '200', '202', '204', '206', '208'],
  },
];

export const UNCLASSIFIED = '__manual__';

/** Chave comparável de um leito: sem espaços/pontuação, números sem zeros à esquerda. */
export function bedToken(s: string): string {
  return norm(s)
    .replace(/\b(LEITO|LT|LEI|QUARTO|QTO|BOX|BOXE|N[º°O]?)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]/g, '')
    .replace(/\d+/g, (d) => String(parseInt(d, 10)));
}

/** Letras opcionais de subdivisão de um leito (ex.: 1310 A, 1310 B). */
export const BED_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

/** Chave "setor|leito" ou "setor|leito|letra" (letra opcional A–E dentro do leito). */
export function bedKeyOf(sectorId: string, bed: string, letter?: string): string {
  return letter ? `${sectorId}|${bed}|${letter}` : `${sectorId}|${bed}`;
}

export function splitBedKey(key: string): { sectorId: string; bed: string; letter?: string } {
  const [sectorId, bed, letter] = key.split('|');
  return { sectorId, bed: bed ?? '', letter: letter || undefined };
}

/** Chave do leito sem a letra. */
export function baseBedKey(key: string): string {
  const { sectorId, bed } = splitBedKey(key);
  return bedKeyOf(sectorId, bed);
}

/** Leito como exibido: "1310 A" (ou só "1310"). */
export function bedDisplay(key: string): string {
  const { bed, letter } = splitBedKey(key);
  return letter ? `${bed} ${letter}` : bed;
}

/** O leito cadastrado já traz letra própria (ex.: "514 A")? Então não se subdivide. */
export function bedHasOwnLetter(bed: string): boolean {
  return /\s*[-/]?\s*[A-Z]$/i.test(bed) && /\d/.test(bed);
}

export interface BedMatch {
  sectorId: string;
  bed: string;
  key: string;
}

/**
 * Identifica setor e leito a partir de um texto livre ("Maca 03", "514-A",
 * "LEITO 1310", "SU M3", "E2 - 2323"). Retorna undefined se não reconhecido
 * ou ambíguo (vai para classificação manual).
 */
export function identifyBed(raw: string | undefined, sectors: Sector[]): BedMatch | undefined {
  if (!raw) return undefined;
  const n = norm(raw);
  if (!n) return undefined;

  // Índice token -> matches
  const index = new Map<string, BedMatch[]>();
  for (const s of sectors) {
    for (const b of s.beds) {
      const t = bedToken(b);
      const list = index.get(t) ?? [];
      list.push({ sectorId: s.id, bed: b, key: bedKeyOf(s.id, b) });
      index.set(t, list);
    }
  }
  const pick = (token: string, sectorHint?: string): BedMatch | undefined => {
    const list = index.get(token);
    if (!list || list.length === 0) return undefined;
    if (list.length === 1) return list[0];
    if (sectorHint) return list.find((m) => m.sectorId === sectorHint);
    return undefined; // ambíguo
  };

  // Dica de setor presente no texto
  let hint: string | undefined;
  for (const s of sectors) {
    const sn = norm(s.name);
    const re = new RegExp(`(^|[^A-Z0-9])(${escapeRe(norm(s.id))}|${escapeRe(sn)})([^A-Z0-9]|$)`);
    if (re.test(n)) { hint = s.id; break; }
  }
  if (!hint && /\bSALA\s+DE\s+URG|\bURG(ENCIA)?\b|\bS\.?U\.?\b/.test(n)) hint = sectors.find((s) => s.id === 'SU')?.id;
  if (!hint && /\bSALA\s+DE\s+EMERG|\bEMERG(ENCIA)?\b|\bS\.?E\.?\b/.test(n)) hint = sectors.find((s) => s.id === 'SE')?.id;

  // 1) texto inteiro
  const whole = pick(bedToken(raw), hint);
  if (whole) return whole;

  // 1b) remove o nome/sigla do setor indicado e tenta o restante
  if (hint) {
    const s = sectors.find((x) => x.id === hint)!;
    const stripped = n.replace(new RegExp(`(^|[^A-Z0-9])(${escapeRe(norm(s.id))}|${escapeRe(norm(s.name))})(?=[^A-Z0-9]|$)`), ' ');
    const m = pick(bedToken(stripped), hint);
    if (m && m.sectorId === hint) return m;
  }

  // 2) macas: "MACA 3", "M3", "M 03"
  const maca = n.match(/\b(?:MACA|MC|M)\s*0*(\d{1,2})\b/);
  if (maca) {
    const m = pick(`MACA${parseInt(maca[1], 10)}`, hint);
    if (m) return m;
  }

  // 3) número com letra opcional: "514-A", "514 A", "2323"
  const re = /\b(\d{2,4})\s*[-/]?\s*([A-Z])?\b/g;
  let mm: RegExpExecArray | null;
  const found: BedMatch[] = [];
  while ((mm = re.exec(n))) {
    const num = String(parseInt(mm[1], 10));
    const withLetter = mm[2] ? pick(num + mm[2], hint) : undefined;
    let m = withLetter ?? pick(num, hint);
    // "1310 - A": leito 1310 cadastrado sem letra → subdivisão A–E
    if (m && !withLetter && mm[2] && (BED_LETTERS as readonly string[]).includes(mm[2]) && !bedHasOwnLetter(m.bed)) m = { ...m, key: bedKeyOf(m.sectorId, m.bed, mm[2]) };
    if (m) found.push(m);
  }
  const uniq = Array.from(new Map(found.map((f) => [f.key, f])).values());
  if (uniq.length === 1) return uniq[0];
  return undefined;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Posição de ordenação (setor, leito) conforme a sequência personalizada. */
export function bedRank(bedKey: string | undefined, sectors: Sector[]): [number, number] {
  if (!bedKey) return [sectors.length + 1, 0];
  const { sectorId, bed, letter } = splitBedKey(bedKey);
  const si = sectors.findIndex((s) => s.id === sectorId);
  if (si < 0) return [sectors.length + 1, 0];
  const bi = sectors[si].beds.indexOf(bed);
  const li = letter ? BED_LETTERS.indexOf(letter as never) + 1 : 0;
  return [si, (bi < 0 ? sectors[si].beds.length + 1 : bi) * 10 + li];
}

export function compareByVisitOrder<T extends { bedKey?: string; name?: string }>(sectors: Sector[]) {
  return (a: T, b: T) => {
    const ra = bedRank(a.bedKey, sectors);
    const rb = bedRank(b.bedKey, sectors);
    return ra[0] - rb[0] || ra[1] - rb[1] || (a.name ?? '').localeCompare(b.name ?? '');
  };
}

export function sortAdmissions(list: Admission[], sectors: Sector[], names?: Map<string, string>): Admission[] {
  return [...list].sort((a, b) => {
    const ra = bedRank(a.bedKey, sectors);
    const rb = bedRank(b.bedKey, sectors);
    return ra[0] - rb[0] || ra[1] - rb[1] || (names?.get(a.patientId) ?? '').localeCompare(names?.get(b.patientId) ?? '');
  });
}

export function sectorOf(bedKey: string | undefined): string {
  return bedKey ? splitBedKey(bedKey).sectorId : UNCLASSIFIED;
}

export function bedLabel(bedKey: string | undefined, sectors: Sector[], raw?: string): string {
  if (!bedKey) return raw ? `${raw} (?)` : 'Sem leito';
  const { sectorId } = splitBedKey(bedKey);
  const s = sectors.find((x) => x.id === sectorId);
  return `${s?.name ?? sectorId} · ${bedDisplay(bedKey)}`;
}

/** Leitos ocupados por mais de um paciente ativo. */
export function bedConflicts(active: Admission[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const a of active) {
    if (!a.bedKey) continue;
    const l = m.get(a.bedKey) ?? [];
    l.push(a.id);
    m.set(a.bedKey, l);
  }
  for (const [k, v] of m) if (v.length < 2) m.delete(k);
  return m;
}
