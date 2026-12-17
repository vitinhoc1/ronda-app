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

const key = (r: { code: string; collectedDate?: string; collectedTime?: string }) => `${r.code}|${r.collectedDate ?? ''}|${r.collectedTime ?? ''}`;

export function compareWithExisting(parsed: ParsedLab[], existing: LabResult[]): MergeDecision[] {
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
    const cands = byKey.get(key(p)) ?? sameDay(p).filter((e) => !e.collectedTime || !p.collectedTime);
    if (!cands.length) return { parsed: p, kind: 'novo' };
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
