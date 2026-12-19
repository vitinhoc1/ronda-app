// Comparação de resultados extraídos com os já cadastrados (evita duplicidade,
// atualiza parciais finalizados e aponta divergências para revisão).
import type { LabResult } from '../types';
import type { ParsedLab } from './parse';

export type MergeKind = 'novo' | 'duplicado' | 'atualiza' | 'diverge';

export interface MergeDecision {
  parsed: ParsedLab;
  kind: MergeKind;
  existing?: LabResult;
}

const key = (r: { code: string; collectedDate?: string; collectedTime?: string; sample?: string }) => `${r.code}|${r.collectedDate ?? ''}|${r.collectedTime ?? ''}|${r.sample ?? ''}`;
/** Mesma coleta possível: horário e amostra iguais ou não informados em um dos dois. */
const compatible = (a?: string, b?: string) => !a || !b || a === b;

/**
 * Coletas nunca se misturam: se um grupo enviado (mesma data e coleta) traz valor diferente
 * do de uma coleta já salva com a mesma identificação, ele é outra coleta do dia e recebe o
 * próximo número ("3" = 3ª coleta); assim nenhum valor dele se junta à coleta já salva.
 */
export function compareWithExisting(parsed: ParsedLab[], existing: LabResult[]): MergeDecision[] {
  const first = decide(parsed, existing);
  const ck = (r: { collectedDate?: string; collectedTime?: string; sample?: string }) => `${r.collectedDate ?? ''}|${r.collectedTime ?? ''}|${r.sample ?? ''}`;
  // datas em que alguma coleta enviada (sem horário) diverge de uma coleta já salva
  const days = new Set(first.filter((d) => d.kind === 'diverge' && d.parsed.collectedDate && !d.parsed.collectedTime).map((d) => d.parsed.collectedDate!));
  if (!days.size) return first;
  const ordinal = (x?: string) => (x && /^\d{1,3}$/.test(x) ? +x : 0);
  const moved = new Map<string, string>();
  const dupOf = new Map<MergeDecision, LabResult>();
  for (const day of days) {
    // coletas enviadas nesse dia, na ordem enviada; as que só repetem o já salvo ficam como estão
    const groups = [...new Set(first.filter((d) => d.parsed.collectedDate === day && !d.parsed.collectedTime).map((d) => ck(d.parsed)))]
      .filter((g) => first.some((d) => ck(d.parsed) === g && d.kind !== 'duplicado'));
    const saved = existing.filter((r) => r.collectedDate === day);
    let n = Math.max(new Set(saved.map(ck)).size, ...saved.map((r) => ordinal(r.sample)));
    for (const g of groups) {
      // a mesma coleta já salva como 2ª, 3ª… do dia (colada de novo em outra evolução): todos os valores iguais
      const rows = first.filter((d) => ck(d.parsed) === g);
      const twin = [...new Set(saved.map(ck))].map((sk) => saved.filter((r) => ck(r) === sk))
        .find((col) => rows.every((d) => col.some((r) => r.code === d.parsed.code && r.display === d.parsed.display)));
      if (twin) { for (const d of rows) dupOf.set(d, twin.find((r) => r.code === d.parsed.code && r.display === d.parsed.display)!); continue; }
      moved.set(g, String(Math.max(2, ++n)));
    }
  }
  return first.map((d) => {
    const twin = dupOf.get(d);
    if (twin) return { parsed: d.parsed, kind: 'duplicado' as const, existing: twin };
    const s = moved.get(ck(d.parsed));
    return s ? { parsed: { ...d.parsed, sample: s }, kind: 'novo' as const } : d;
  });
}

function decide(parsed: ParsedLab[], existing: LabResult[]): MergeDecision[] {
  const byKey = new Map<string, LabResult[]>();
  for (const e of existing) {
    const k = key(e);
    byKey.set(k, [...(byKey.get(k) ?? []), e]);
    // Também indexa sem horário (laudos que omitem a hora)
  }
  const sameDay = (p: ParsedLab) => existing.filter((e) => e.code === p.code && (e.collectedDate ?? '') === (p.collectedDate ?? ''));
  return parsed.map((p) => {
    // Mesmo horário de coleta; se um dos dois não tem horário, compara pelo dia.
    // Horários diferentes no mesmo dia = coletas distintas (novo).
    // Coletas diferentes no mesmo dia (amostra/ordem distintas) nunca se juntam: só é
    // duplicado se for o mesmo valor de uma coleta não numerada.
    const loose = sameDay(p).filter((e) => compatible(e.collectedTime, p.collectedTime));
    const cands = byKey.get(key(p)) ?? loose.filter((e) => (e.sample ?? '') === (p.sample ?? ''));
    if (!cands.length) {
      const same = loose.find((e) => e.display === p.display && (!e.sample || !p.sample));
      return same ? { parsed: p, kind: 'duplicado', existing: same } : { parsed: p, kind: 'novo' };
    }
    const same = cands.find((e) => e.display === p.display);
    if (same) {
      if (same.status !== 'final' && p.status === 'final') return { parsed: p, kind: 'atualiza', existing: same };
      return { parsed: p, kind: 'duplicado', existing: same };
    }
    const e = cands[0];
    if ((e.status !== 'final' && p.status === 'final') || p.corrected) return { parsed: p, kind: 'atualiza', existing: e };
    return { parsed: p, kind: 'diverge', existing: e };
  });
}
