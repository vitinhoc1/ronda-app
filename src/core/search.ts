// Busca contextual restrita ao paciente/internação selecionados.
import type { Admission, ImagingReport, LabResult, SourceDocument } from './types';
import { LAB_BY_CODE } from './labs/catalog';
import { norm, fmtBR } from './util';

export interface SearchHit {
  area: 'Exames' | 'Imagem' | 'Evolução' | 'Procedimento' | 'Diagnóstico' | 'Antecedentes' | 'Conduta' | 'ATB' | 'Pendência' | 'Documento' | 'Dispositivo';
  title: string;
  snippet: string;
  date?: string;
  ref?: string;
}

function snip(text: string, q: string, len = 90): string {
  const n = norm(text);
  const i = n.indexOf(q);
  if (i < 0) return text.slice(0, len);
  const s = Math.max(0, i - 30);
  return (s > 0 ? '…' : '') + text.slice(s, s + len).replace(/\s+/g, ' ') + (s + len < text.length ? '…' : '');
}

export function searchPatient(query: string, a: Admission, labs: LabResult[], imaging: ImagingReport[], docs: SourceDocument[]): SearchHit[] {
  const q = norm(query);
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  const has = (s?: string) => !!s && norm(s).includes(q);

  for (const r of labs) {
    const def = LAB_BY_CODE.get(r.code.replace(/_ABS$/, ''));
    if (norm(r.code).startsWith(q) || has(r.name) || has(def?.label)) {
      hits.push({ area: 'Exames', title: `${r.code} ${r.display}${r.unit === '%' ? '%' : ''}`, snippet: def?.label ?? r.name, date: fmtBR(r.collectedDate), ref: r.collectedDate });
    }
  }
  for (const im of imaging) if (has(im.title) || has(im.summary) || has(im.fullText)) hits.push({ area: 'Imagem', title: im.title, snippet: snip(im.summary || im.fullText, q), date: fmtBR(im.date), ref: im.id });
  for (const e of a.evolutions) if (has(e.text)) hits.push({ area: 'Evolução', title: e.title, snippet: snip(e.text, q), date: fmtBR(e.date), ref: e.id });
  for (const p of a.procedures) if (has(p.name) || has(p.findings) || has(p.description) || has(p.complications)) hits.push({ area: 'Procedimento', title: p.name, snippet: snip([p.description, p.findings, p.complications].filter(Boolean).join(' · ') || p.name, q), date: fmtBR(p.date), ref: p.id });
  const c = a.clinical;
  for (const [k, v] of [['Diagnóstico', c.diagnosisMain], ['Diagnóstico', c.diagnosesSecondary], ['Diagnóstico', c.complications], ['Diagnóstico', c.investigating]] as const) if (has(v)) hits.push({ area: k, title: 'Hipóteses diagnósticas', snippet: snip(v!, q) });
  for (const v of [c.comorbidities, c.surgicalHistory, c.meds, c.allergies, c.habits, c.familyHistory, c.hpma, c.previousAdmissions]) if (has(v)) hits.push({ area: 'Antecedentes', title: 'Antecedentes / HPMA', snippet: snip(v!, q) });
  for (const cd of a.conducts) if (has(cd.text)) hits.push({ area: 'Conduta', title: 'Conduta', snippet: snip(cd.text, q), date: fmtBR(cd.date), ref: cd.id });
  for (const ab of a.antibiotics) if (has(ab.drug) || has(ab.notes)) hits.push({ area: 'ATB', title: ab.drug, snippet: ab.active ? 'Em uso' : 'Encerrado', date: fmtBR(ab.start) });
  for (const d of a.devices) if (has(d.kind) || has(d.site) || has(d.notes)) hits.push({ area: 'Dispositivo', title: d.kind, snippet: [d.site, d.notes].filter(Boolean).join(' · '), date: fmtBR(d.insertedAt) });
  for (const t of a.tasks) if (!t.deletedAt && (has(t.text) || has(t.note))) hits.push({ area: 'Pendência', title: t.text, snippet: t.state === 'done' ? 'Concluída' : t.state === 'requested' ? 'Solicitada' : 'Pendente', ref: t.id });
  for (const d of docs) if (has(d.text)) hits.push({ area: 'Documento', title: d.fileName ?? `Documento (${d.kind})`, snippet: snip(d.text, q), date: fmtBR(d.importedAt.slice(0, 10)), ref: d.id });
  return hits.slice(0, 200);
}
