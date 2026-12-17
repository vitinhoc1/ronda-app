// Integração laboratorial. Somente mecanismos autorizados (FHIR R4 com token
// fornecido pela instituição). Sem raspagem de páginas, sem contornar login.
// O modo demonstração gera resultados FICTÍCIOS claramente identificados.

import type { Admission, ISODate, Patient } from '../core/types';
import type { ParsedLab } from '../core/labs/parse';
import { findLabDef, LAB_BY_CODE } from '../core/labs/catalog';
import { parseBRNumber } from '../core/labs/parse';
import { nameKey, todayISO, toISODate } from '../core/util';
import { similarity } from '../core/patientList';

export interface LabQuery {
  patient: Patient;
  admission: Admission;
  from?: ISODate;
  to?: ISODate;
}

export interface LabFetchResult {
  results: ParsedLab[];
  sourceText: string;
  provider: string;
  demo: boolean;
}

export class IntegrationUnavailable extends Error {}

const LOINC: Record<string, string> = {
  '718-7': 'HB', '4544-3': 'HT', '6690-2': 'LEUCO', '26464-8': 'LEUCO', '777-3': 'PLAQ', '26515-7': 'PLAQ',
  '1975-2': 'BT', '1968-7': 'BD', '1971-1': 'BI', '2160-0': 'CREAT', '3094-0': 'URE', '22664-7': 'URE',
  '2823-3': 'K', '6298-4': 'K', '2951-2': 'NA', '2947-0': 'NA', '19123-9': 'MG', '2601-3': 'MG', '1988-5': 'PCR', '30522-7': 'PCR',
  '5902-2': 'TP', '6301-6': 'RNI', '34714-6': 'RNI', '3173-2': 'TTPA', '14979-9': 'TTPA', '33914-3': 'TFG', '62238-1': 'TFG', '98979-8': 'TFG',
  '2039-6': 'CEA', '24108-3': 'CA 19-9', '736-9': 'LINF', '770-8': 'NEUT', '769-8': 'SEG', '764-1': 'BAST', '26508-2': 'BAST',
  '1751-7': 'ALB', '1920-8': 'TGO', '1742-6': 'TGP', '6768-6': 'FA', '2324-2': 'GGT', '1798-8': 'AMIL', '3040-3': 'LIP',
  '2524-7': 'LACT', '2345-7': 'GLIC', '17861-6': 'CA', '2777-1': 'P', '2075-0': 'CL',
};

interface FhirObservation {
  resourceType: 'Observation';
  status?: string;
  code?: { text?: string; coding?: { system?: string; code?: string; display?: string }[] };
  effectiveDateTime?: string;
  issued?: string;
  valueQuantity?: { value?: number; unit?: string };
  valueString?: string;
  referenceRange?: { low?: { value?: number }; high?: { value?: number }; text?: string }[];
  interpretation?: { coding?: { code?: string }[] }[];
}

export function mapObservation(o: FhirObservation): ParsedLab | undefined {
  const loinc = o.code?.coding?.find((c) => c.system?.includes('loinc'))?.code;
  const name = o.code?.text ?? o.code?.coding?.[0]?.display ?? '';
  const code = (loinc && LOINC[loinc]) || findLabDef(name)?.code;
  if (!code) return undefined;
  const raw = o.valueQuantity?.value !== undefined ? String(o.valueQuantity.value) : o.valueString;
  if (raw === undefined) return undefined;
  const n = parseBRNumber(raw.replace('.', ','));
  if (!n) return undefined;
  const dt = o.effectiveDateTime ? new Date(o.effectiveDateTime) : undefined;
  const interp = o.interpretation?.[0]?.coding?.[0]?.code;
  const def = LAB_BY_CODE.get(code);
  return {
    code,
    name,
    value: n.value,
    display: n.display,
    unit: o.valueQuantity?.unit ?? def?.unit,
    refLow: o.referenceRange?.[0]?.low?.value,
    refHigh: o.referenceRange?.[0]?.high?.value,
    refText: o.referenceRange?.[0]?.text,
    flag: interp === 'H' ? 'H' : interp === 'L' ? 'L' : interp === 'HH' ? 'HH' : interp === 'LL' ? 'LL' : interp === 'A' ? 'A' : '',
    critical: interp === 'HH' || interp === 'LL' || interp === 'AA' || undefined,
    collectedDate: dt ? toISODate(dt) : undefined,
    collectedTime: dt ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}` : undefined,
    releasedAt: o.issued,
    status: o.status === 'preliminary' ? 'preliminar' : o.status === 'registered' || o.status === 'partial' ? 'parcial' : 'final',
    corrected: o.status === 'corrected' || o.status === 'amended' || undefined,
    line: `${name}: ${raw} ${o.valueQuantity?.unit ?? ''}`.trim(),
  };
}

export async function fetchFhir(baseUrl: string, token: string | undefined, identifierSystem: string | undefined, q: LabQuery): Promise<LabFetchResult> {
  const id = q.admission.atendimento ?? q.patient.prontuario;
  if (!id) throw new IntegrationUnavailable('Cadastre prontuário ou atendimento: a busca só por nome não é segura (homônimos).');
  const headers: Record<string, string> = { Accept: 'application/fhir+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const base = baseUrl.replace(/\/$/, '');
  const ident = encodeURIComponent(identifierSystem ? `${identifierSystem}|${id}` : id);
  const pr = await fetch(`${base}/Patient?identifier=${ident}`, { headers });
  if (!pr.ok) throw new IntegrationUnavailable(`Servidor respondeu ${pr.status}.`);
  const pb = (await pr.json()) as { entry?: { resource: { id: string; name?: { text?: string; given?: string[]; family?: string }[] } }[] };
  const pats = pb.entry?.map((e) => e.resource) ?? [];
  if (pats.length !== 1) throw new IntegrationUnavailable(pats.length ? 'Mais de um paciente com este identificador.' : 'Paciente não encontrado no laboratório.');
  const fn = pats[0].name?.[0];
  const remoteName = fn?.text ?? [...(fn?.given ?? []), fn?.family ?? ''].join(' ');
  if (remoteName && similarity(nameKey(remoteName), nameKey(q.patient.name)) < 0.8) {
    throw new IntegrationUnavailable('O nome no laboratório não confere com o paciente selecionado. Importação bloqueada.');
  }
  const params = new URLSearchParams({ patient: pats[0].id, category: 'laboratory', _count: '500', _sort: '-date' });
  let url = `${base}/Observation?${params}`;
  if (q.from) url += `&date=ge${q.from}`;
  if (q.to) url += `&date=le${q.to}`;
  const or = await fetch(url, { headers });
  if (!or.ok) throw new IntegrationUnavailable(`Servidor respondeu ${or.status}.`);
  const ob = (await or.json()) as { entry?: { resource: FhirObservation }[] };
  const obs = ob.entry?.map((e) => e.resource).filter((r) => r.resourceType === 'Observation') ?? [];
  const results = obs.map(mapObservation).filter(Boolean) as ParsedLab[];
  return { results, sourceText: JSON.stringify(obs, null, 1), provider: 'FHIR', demo: false };
}

/** Provedor de demonstração: valores FICTÍCIOS, marcados como tal. */
export async function fetchDemo(q: LabQuery): Promise<LabFetchResult> {
  await new Promise((r) => setTimeout(r, 400));
  const today = todayISO();
  const seed = [...q.admission.id].reduce((s, c) => s + c.charCodeAt(0), 0);
  const rnd = (min: number, max: number, dec = 1) => {
    const x = Math.sin(seed + min) * 10000;
    const f = x - Math.floor(x);
    return +(min + f * (max - min)).toFixed(dec);
  };
  const mk = (code: string, v: number, dec: number): ParsedLab => {
    const display = dec ? v.toFixed(dec).replace('.', ',') : String(Math.round(v));
    return { code, name: LAB_BY_CODE.get(code)?.label ?? code, value: dec ? v : Math.round(v), display, unit: LAB_BY_CODE.get(code)?.unit, status: 'final', collectedDate: today, collectedTime: '06:00', line: `[DEMONSTRAÇÃO] ${code} ${display}`, flag: '' };
  };
  const results = [mk('HB', rnd(8, 15), 1), mk('LEUCO', rnd(4000, 19000, 0), 0), mk('PLAQ', rnd(120000, 420000, 0), 0), mk('CREAT', rnd(0.6, 2.1, 2), 2), mk('K', rnd(3, 5.6), 1), mk('NA', rnd(131, 147, 0), 0), mk('PCR', rnd(0.3, 25, 2), 2)];
  return { results, sourceText: '[MODO DEMONSTRAÇÃO – RESULTADOS FICTÍCIOS]\n' + results.map((r) => r.line).join('\n'), provider: 'Demonstração', demo: true };
}

export function rangeFor(kind: 'hoje' | '24h' | '48h' | '7d' | 'tudo' | 'data', date?: ISODate): { from?: ISODate; to?: ISODate } {
  const t = todayISO();
  const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return toISODate(d); };
  switch (kind) {
    case 'hoje': return { from: t, to: t };
    case '24h': return { from: back(1) };
    case '48h': return { from: back(2) };
    case '7d': return { from: back(7) };
    case 'data': return { from: date, to: date };
    default: return {};
  }
}
