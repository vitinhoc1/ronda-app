// Hemotransfusões: registro (componente + unidades), marcadores nas curvas e controle
// hematimétrico (valor medido antes e depois). Só valores medidos: nada é estimado ou interpretado.
import type { HemoComponent, ISODate, LabResult, Transfusion } from './types';
import { foldSameLength } from './labs/parse';

export const HEMO: Record<HemoComponent, { label: string; name: string; codes: string[] }> = {
  CH: { label: 'CH', name: 'Concentrado de hemácias', codes: ['HB', 'HT'] },
  CP: { label: 'CP', name: 'Concentrado de plaquetas', codes: ['PLAQ'] },
  PFC: { label: 'PFC', name: 'Plasma fresco congelado', codes: ['RNI', 'TP', 'TTPA', 'FIB'] },
  CRIO: { label: 'CRIO', name: 'Crioprecipitado', codes: ['FIB', 'TTPA'] },
};
export const HEMO_ORDER: HemoComponent[] = ['CH', 'CP', 'PFC', 'CRIO'];

/** "2 CH", "1 CP". */
export const txLabel = (t: Pick<Transfusion, 'units' | 'component'>) => `${t.units} ${HEMO[t.component].label}`;

/** Transfusões do mesmo dia somadas por componente: "2 CH + 1 CP". */
export function txDayLabel(list: Transfusion[]): string {
  const sum = new Map<HemoComponent, number>();
  for (const t of list) sum.set(t.component, (sum.get(t.component) ?? 0) + t.units);
  return HEMO_ORDER.filter((c) => sum.has(c)).map((c) => `${sum.get(c)} ${HEMO[c].label}`).join(' + ');
}

/**
 * Texto livre → transfusões: "RECEBEU 2CH", "2 CH + 1 CP", "1 CONCENTRADO DE PLAQUETAS",
 * "2 BOLSAS DE CH", "4 UI PFC". Sem número não vira registro (não se inventa a quantidade).
 */
export function parseTransfusionText(text: string): { component: HemoComponent; units: number }[] {
  const f = foldSameLength(text.toUpperCase());
  const out: { component: HemoComponent; units: number }[] = [];
  const comp = (w: string): HemoComponent | undefined => {
    if (/^(CH|CHAD|CONCENTRADOS? DE HEMACIAS|HEMACIAS)/.test(w)) return 'CH';
    if (/^(CP|CPAF|CONCENTRADOS? DE PLAQUETAS|PLAQUETAS|AFERESE)/.test(w)) return 'CP';
    if (/^(PFC|PLASMA)/.test(w)) return 'PFC';
    if (/^CRIO/.test(w)) return 'CRIO';
    return undefined;
  };
  const re = /(\d{1,2})\s*(?:UI?\b|UNIDADES?|BOLSAS?)?\s*(?:DE\s+)?(CHAD|CH|CPAF|CP|PFC|CRIO\w*|CONCENTRADOS? DE (?:HEMACIAS|PLAQUETAS)|HEMACIAS|PLAQUETAS|PLASMA(?: FRESCO)?(?: CONGELADO)?|AFERESE)\b/g;
  for (const m of f.matchAll(re)) {
    const c = comp(m[2]);
    const n = Number(m[1]);
    if (c && n > 0 && n <= 20) out.push({ component: c, units: n });
  }
  return out;
}

const tOf = (date: ISODate, time?: string) => `${date}T${time ?? '12:00'}`;

export interface TxResponse { code: string; before?: LabResult; after?: LabResult; delta?: number }

/**
 * Controle hematimétrico de uma transfusão: para cada exame ligado ao componente (CH → HB e HT,
 * CP → plaquetas…), a última coleta antes e a primeira depois (até a transfusão seguinte do mesmo
 * componente). Coleta do mesmo dia sem hora fica "antes" se a transfusão também não tem hora.
 */
export function txResponse(t: Transfusion, labs: LabResult[], all: Transfusion[] = []): TxResponse[] {
  const start = tOf(t.date, t.time);
  const next = all.filter((x) => x.id !== t.id && x.component === t.component && tOf(x.date, x.time) > start).map((x) => tOf(x.date, x.time)).sort()[0];
  return HEMO[t.component].codes.map((code) => {
    const rs = labs.filter((r) => r.code === code && r.value !== null).sort((a, b) => (tOf(a.collectedDate, a.collectedTime) < tOf(b.collectedDate, b.collectedTime) ? -1 : 1));
    const before = rs.filter((r) => tOf(r.collectedDate, r.collectedTime) <= start).pop();
    const after = rs.find((r) => tOf(r.collectedDate, r.collectedTime) > start && (!next || tOf(r.collectedDate, r.collectedTime) <= next));
    const delta = before && after ? Math.round(((after.value as number) - (before.value as number)) * 100) / 100 : undefined;
    return { code, before, after, delta };
  }).filter((r) => r.before || r.after);
}

/** Marcadores das curvas: um por dia e componente, só nas curvas dos exames ligados a ele. */
export function txChartEvents(list: Transfusion[] | undefined): { date: ISODate; label: string; codes: string[]; kind: 'tx' }[] {
  const by = new Map<string, Transfusion[]>();
  for (const t of list ?? []) { const k = `${t.date}|${t.component}`; by.set(k, [...(by.get(k) ?? []), t]); }
  return [...by.values()].map((g) => ({ date: g[0].date, label: txDayLabel(g), codes: HEMO[g[0].component].codes, kind: 'tx' as const }));
}

/** Linha para o texto copiado: "HEMOTRANSFUSÕES: 15/12 2 CH; 16/12 1 CP". */
export function txLine(list: Transfusion[] | undefined, from?: ISODate, to?: ISODate): string {
  const xs = (list ?? []).filter((t) => (!from || t.date >= from) && (!to || t.date <= to)).sort((a, b) => (tOf(a.date, a.time) < tOf(b.date, b.time) ? -1 : 1));
  if (!xs.length) return '';
  const days = [...new Set(xs.map((t) => t.date))];
  return `HEMOTRANSFUSÕES: ${days.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)} ${txDayLabel(xs.filter((t) => t.date === d))}`).join('; ')}`;
}

/**
 * Linha da passagem de plantão: transfusões dos últimos `days` dias (até a data de referência),
 * somadas por dia e componente, com o exame principal de controle medido antes → depois
 * ("🩸 TRANSFUSÃO: 17/12 2 CH (HB 6,8 → 8,9); 17/12 1 CP (PLAQ 18000 → aguarda coleta)").
 */
export function txHandoffLine(list: Transfusion[] | undefined, labs: LabResult[], ref: ISODate, days = 3): string {
  const d0 = new Date(`${ref}T12:00:00`);
  d0.setDate(d0.getDate() - (days - 1));
  const from = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const xs = (list ?? []).filter((t) => t.date >= from && t.date <= ref);
  if (!xs.length) return '';
  const groups = new Map<string, Transfusion[]>();
  for (const t of [...xs].sort((a, b) => (tOf(a.date, a.time) < tOf(b.date, b.time) ? -1 : 1))) {
    const k = `${t.date}|${t.component}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const parts = [...groups.values()].map((g) => {
    const first = g[0];
    const last = g[g.length - 1];
    const code = HEMO[first.component].codes[0];
    // antes da primeira bolsa do dia → primeira coleta depois da última
    const before = txResponse(first, labs, list).find((r) => r.code === code)?.before;
    const after = txResponse(last, labs, list).find((r) => r.code === code)?.after;
    const resp = before || after ? ` (${code} ${before ? before.display : 'sem coleta antes'} → ${after ? after.display : 'aguarda coleta'})` : '';
    return `${first.date.slice(8, 10)}/${first.date.slice(5, 7)} ${txDayLabel(g)}${resp}`;
  });
  return `🩸 TRANSFUSÃO: ${parts.join('; ')}`;
}
