// Interpretação da lista de pacientes (OCR de foto/captura do MeV ou texto)
// e conciliação com os pacientes já cadastrados. Nunca exclui ninguém.

import type { Admission, ISODate, Patient, Sector } from './types';
import { identifyBed, type BedMatch } from './beds';
import { nameKey, norm, parseBRDate } from './util';

export interface ListRow {
  raw: string;
  name: string;
  bedRaw?: string;
  bed?: BedMatch;
  age?: number;
  atendimento?: string;
  prontuario?: string;
  admitDate?: ISODate;
  extra?: string;
}

const STOP = /\b(PACIENTE|NOME|LEITO|SETOR|IDADE|ATEND(IMENTO)?|PRONTU[AÁ]RIO|INTERNA[CÇ][AÃ]O|CONV[EÊ]NIO|M[EÉ]DICO|ESPECIALIDADE|DATA|SUS|PARTICULAR|ALTA|LISTA|TOTAL|P[AÁ]GINA|IMPRESS)\b/;

/** Interpreta texto de uma lista (uma linha por paciente, formatos variados). */
export function parsePatientList(text: string, sectors: Sector[]): ListRow[] {
  const rows: ListRow[] = [];
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let pendingBed: { raw: string; m?: BedMatch } | undefined;

  for (const line of lines) {
    const n = norm(line);
    // Linha só com leito (layouts em coluna): guarda para o próximo nome
    const onlyBed = identifyBed(line, sectors);
    const letters = n.replace(/[^A-Z]/g, '');
    if (onlyBed && letters.replace(/MACA|LEITO|LT|SALA|DE|URGENCIA|EMERGENCIA|[A-E]/g, '').length <= 3 && line.length < 24) {
      pendingBed = { raw: line, m: onlyBed };
      continue;
    }

    // Nome: maior sequência de >=2 palavras alfabéticas em maiúsculas (ou capitalizadas)
    const nameMatch = pickName(line);
    if (!nameMatch) continue;
    if (STOP.test(norm(nameMatch))) continue;
    if (!/\d/.test(line) && !pendingBed) continue;

    const rest = line.replace(nameMatch, ' ');
    const rn = norm(rest);
    const row: ListRow = { raw: line, name: titleName(nameMatch) };

    const ageRes = [/\b(\d{1,3})\s*ANOS?\b/i, /IDADE\s*:?\s*(\d{1,3})\b/i, /\b(\d{1,3})\s*(?:A|AA)\b(?!\s*\d)/i];
    let ageStr: string | undefined;
    for (const re of ageRes) {
      const m = rest.match(re);
      if (m && +m[1] <= 120 && !identifyBed(m[0], sectors)) { row.age = +m[1]; ageStr = m[0]; break; }
    }

    const at = rn.match(/(?:ATEND(?:IMENTO)?|ATD|AT|REG(?:ISTRO)?|N[º°O]?\s*ATEND)\.?\s*:?\s*(\d{4,})/);
    if (at) row.atendimento = at[1];
    const pr = rn.match(/(?:PRONT(?:UARIO)?|PRT|PEP|MATR[IÍ]CULA)\.?\s*:?\s*(\d{4,})/);
    if (pr) row.prontuario = pr[1];

    const dm = rest.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})/);
    if (dm) row.admitDate = parseBRDate(dm[1]);

    // Leito: procura no restante da linha (sem números de atendimento/idade/data)
    let bedText = rest
      .replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, ' ')
      .replace(/(ATEND(IMENTO)?|ATD|PRONT(UARIO)?|PRT|REG(ISTRO)?)\.?\s*:?\s*\d{4,}/gi, ' ')
      .replace(/\b\d{5,}\b/g, ' ')
      .replace(ageStr ?? '\u0000', ' ');
    let bed = identifyBed(bedText, sectors);
    if (!bed && pendingBed) { bed = pendingBed.m; bedText = pendingBed.raw; }
    if (!bed) {
      // leito não reconhecido: guarda token provável para classificação manual
      const tok = bedText.match(/\b(MACA\s*\d+|\d{3,4}\s*-?\s*[A-E]?)\b/i);
      row.bedRaw = tok?.[1]?.trim() ?? pendingBed?.raw;
    } else {
      row.bed = bed;
      row.bedRaw = bedText.trim().slice(0, 20);
    }
    if (!row.atendimento) {
      const big = rest.match(/\b(\d{6,})\b/);
      if (big) row.atendimento = big[1];
    }
    pendingBed = undefined;
    rows.push(row);
  }
  return rows;
}

function pickName(line: string): string | undefined {
  const re = /([A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ']+(?:\s+(?:D[AEO]S?|E)\b)?(?:\s+[A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ']+)+)/g;
  let best: string | undefined;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const cand = m[1].replace(/\s+(D[AEO]S?|E)$/i, '').trim();
    const words = cand.split(/\s+/).filter((w) => !/^(D[AEO]S?|E)$/i.test(w));
    if (words.length < 2) continue;
    if (/^(SALA|MACA|LEITO|SETOR)\b/i.test(cand)) continue;
    const cleaned = cand.replace(/^(SALA DE (URG[EÊ]NCIA|EMERG[EÊ]NCIA)|MACA|LEITO)\s+/i, '');
    if (!best || cleaned.length > best.length) best = cleaned;
  }
  return best;
}

export function titleName(s: string): string {
  return s
    .toLocaleLowerCase('pt-BR')
    .split(/\s+/)
    .map((w, i) => (i > 0 && /^(da|de|do|das|dos|e)$/.test(w) ? w : w.charAt(0).toLocaleUpperCase('pt-BR') + w.slice(1)))
    .join(' ');
}

// ---------- Conciliação ----------

export type ReconcileKind = 'new' | 'same' | 'transfer' | 'possible_duplicate' | 'unclassified';

export interface ReconcileItem {
  row: ListRow;
  kind: ReconcileKind;
  admissionId?: string;
  patientId?: string;
  fromBedKey?: string;
  note?: string;
  /** Leito já ocupado por outro paciente ativo. */
  bedConflictWith?: string;
}

export interface ReconcileResult {
  items: ReconcileItem[];
  /** Pacientes ativos que não aparecem na lista (nunca excluídos automaticamente). */
  missing: string[];
}

export function reconcile(rows: ListRow[], active: Admission[], patients: Map<string, Patient>): ReconcileResult {
  const used = new Set<string>();
  const items: ReconcileItem[] = [];

  for (const row of rows) {
    const nk = nameKey(row.name);
    let match: Admission | undefined;
    let how = '';
    if (row.atendimento) {
      match = active.find((a) => a.atendimento && a.atendimento === row.atendimento);
      if (match) how = 'atendimento';
    }
    if (!match && row.prontuario) {
      match = active.find((a) => patients.get(a.patientId)?.prontuario === row.prontuario);
      if (match) how = 'prontuário';
    }
    if (!match) {
      const byName = active.filter((a) => {
        const p = patients.get(a.patientId);
        return p && nameKey(p.name) === nk;
      });
      if (byName.length === 1) {
        const p = patients.get(byName[0].patientId)!;
        const ageOk = row.age === undefined || p.age === undefined || Math.abs(p.age - row.age) <= 1;
        const atOk = !row.atendimento || !byName[0].atendimento;
        if (ageOk && atOk) { match = byName[0]; how = 'nome'; }
        else {
          items.push({ row, kind: 'possible_duplicate', admissionId: byName[0].id, patientId: byName[0].patientId, note: 'Mesmo nome com idade ou atendimento diferente (homônimo?).' });
          continue;
        }
      } else if (byName.length > 1) {
        items.push({ row, kind: 'possible_duplicate', note: 'Mais de um paciente com o mesmo nome.' });
        continue;
      }
    }
    if (!match) {
      // nome muito parecido (OCR): sinaliza possível duplicidade
      const similar = active.find((a) => {
        const p = patients.get(a.patientId);
        return p && similarity(nameKey(p.name), nk) >= 0.85;
      });
      if (similar) {
        items.push({ row, kind: 'possible_duplicate', admissionId: similar.id, patientId: similar.patientId, note: 'Nome semelhante a paciente já cadastrado.' });
        continue;
      }
    }

    if (match) {
      used.add(match.id);
      if (!row.bed) items.push({ row, kind: 'unclassified', admissionId: match.id, patientId: match.patientId, note: `Encontrado por ${how}; leito não reconhecido.` });
      else if (row.bed.key !== match.bedKey) items.push({ row, kind: 'transfer', admissionId: match.id, patientId: match.patientId, fromBedKey: match.bedKey, note: `Encontrado por ${how}.` });
      else items.push({ row, kind: 'same', admissionId: match.id, patientId: match.patientId });
    } else {
      items.push({ row, kind: row.bed ? 'new' : 'unclassified' });
    }
  }

  // Conflitos de ocupação: leito destino ocupado por outro ativo que permanece
  for (const it of items) {
    if (!it.row.bed || (it.kind !== 'new' && it.kind !== 'transfer')) continue;
    const occupant = active.find((a) => a.bedKey === it.row.bed!.key && a.id !== it.admissionId);
    if (occupant) {
      const movingAway = items.some((o) => o.admissionId === occupant.id && o.row.bed && o.row.bed.key !== it.row.bed!.key);
      if (!movingAway) it.bedConflictWith = occupant.id;
    }
  }
  // Mesmo leito duas vezes na própria lista
  const seen = new Map<string, number>();
  items.forEach((it) => { if (it.row.bed) seen.set(it.row.bed.key, (seen.get(it.row.bed.key) ?? 0) + 1); });
  for (const it of items) if (it.row.bed && (seen.get(it.row.bed.key) ?? 0) > 1) it.note = (it.note ? it.note + ' ' : '') + 'Leito repetido na lista.';

  const missing = active.filter((a) => !used.has(a.id) && !items.some((i) => i.admissionId === a.id)).map((a) => a.id);
  return { items, missing };
}

/** Similaridade de Dice por bigramas (0..1). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
    return m;
  };
  const ga = grams(a), gb = grams(b);
  let inter = 0;
  for (const [g, c] of ga) inter += Math.min(c, gb.get(g) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}
