// Resumo extrativo de laudos de imagem: só reaproveita frases do próprio
// laudo (nunca acrescenta diagnósticos), em maiúsculas, priorizando achados
// relevantes para a Cirurgia Geral e preservando a conclusão.

import type { ImagingKind, ISODate } from './types';
import { parseBRDate, upper } from './util';
import { stripHtml, foldSameLength } from './labs/parse';

export interface ImagingSummary {
  kind: ImagingKind;
  title: string;
  date?: ISODate;
  summary: string;
  conclusion?: string;
  negatives: string[];
  certainty?: string;
}

const KIND_RULES: [RegExp, ImagingKind, string][] = [
  [/ANATOMO ?PATOLOG|HISTOPATOLOG|BIOPSIA/, 'ANATOMOPATOLOGICO', 'ANATOMOPATOLÓGICO'],
  [/COLANGIO ?(RESSONANCIA|RM)|COLANGIORRESSON/, 'COLANGIO', 'COLANGIORRESSONÂNCIA'],
  [/COLANGIOGRAFIA|CPRE|COLANGIOPANCREATOGRAFIA/, 'COLANGIO', 'COLANGIOGRAFIA'],
  [/ANGIO ?TOMOGRAFIA|ANGIOTC|ANGIO-TC/, 'TC', 'ANGIOTOMOGRAFIA'],
  [/TOMOGRAFIA|\bTC\b|\bTCMD\b/, 'TC', 'TC'],
  [/RESSONANCIA|\bRM\b|\bRNM\b/, 'RM', 'RM'],
  [/ULTRA-?SSONOGRAFIA|ULTRASSOM|ECOGRAFIA|\bUSG?\b|DOPPLER/, 'USG', 'USG'],
  [/RADIOGRAFIA|\bRX\b|\bRAIO-?X\b/, 'RX', 'RX'],
  [/ENDOSCOPIA|\bEDA\b|COLONOSCOPIA|RETOSSIGMOIDOSCOPIA/, 'ENDOSCOPIA', 'ENDOSCOPIA'],
];

const REGION_RULES: [RegExp, string][] = [
  [/ABDOME (TOTAL )?E PELVE|ABDOMEN E PELVE|ABDOMINAL E PELVICA/, 'ABDOME E PELVE'],
  [/ABDOME TOTAL|ABDOMEN TOTAL/, 'ABDOME TOTAL'],
  [/ABDOME SUPERIOR/, 'ABDOME SUPERIOR'],
  [/TORAX|TORACICA/, 'TÓRAX'],
  [/CRANIO|ENCEFALO/, 'CRÂNIO'],
  [/PELVE|PELVICA/, 'PELVE'],
  [/ABDOME|ABDOMEN|ABDOMINAL/, 'ABDOME'],
  [/VIAS BILIARES/, 'VIAS BILIARES'],
  [/PAREDE ABDOMINAL/, 'PAREDE ABDOMINAL'],
  [/CERVICAL|PESCOCO/, 'CERVICAL'],
];

const PRIORITY = [
  /COLE[CÇ][AÃ]O|COLE[CÇ][OÕ]ES|ABSCESSO|L[IÍ]QUIDO LIVRE|ASCITE|PNEUMOPERIT[OÔ]NIO|AR LIVRE|G[AÁ]S EXTRALUMINAL/,
  /OBSTRU[CÇ]|SUBOCLUS|OCLUS|DISTENS[AÃ]O|DILATA[CÇ][AÃ]O DE AL[CÇ]AS|N[IÍ]VEIS HIDROA[EÉ]REOS|ZONA DE TRANSI[CÇ]/,
  /DENSIFICA|BORRAMENTO|ESPESSAMENTO|INFLAMAT|EDEMA|FLEIM|APENDIC|DIVERTICUL|COLITE|ENTERITE/,
  /VES[IÍ]CULA|COL[EÉ]DOCO|COLEDOCO|VIAS BILIARES|C[AÁ]LCULO|LIT[IÍ]ASE|COLELIT|COLEDOCOLIT|HEP[AÁ]TIC|F[IÍ]GADO|ESTEATOSE/,
  /P[AÂ]NCREA|PANCREAT|WIRSUNG|NECROSE/,
  /H[EÉ]RNIA|EVENTRA|DEISC[EÊ]NCIA|F[IÍ]STULA|PERFURA|ISQUEMIA|PNEUMATOSE|TROMBOSE|HEMATOMA|SANGRAMENTO|EXTRAVASAMENTO/,
  /MASSA|LES[AÃ]O|N[OÓ]DULO|FORMA[CÇ][AÃ]O|NEOPLASIA|TUMOR|LINFONOD|IMPLANTE|CARCINOMATOSE|METAST/,
  /DRENO|CATETER|SONDA|PR[OÓ]TESE|STENT|CL[IÍ]PE|GRAMPEAMENTO|ANASTOMOSE|P[OÓ]S-?OPERAT|CIR[UÚ]RGICO/,
  /COMPARA|EM RELA[CÇ][AÃ]O AO|EXAME ANTERIOR|PR[EÉ]VIO|EVOLU[IÍ]|REDU[CÇ][AÃ]O|AUMENTO/,
  /DERRAME PLEURAL|ATELECTASIA|CONSOLIDA|PNEUMOT[OÓ]RAX/,
];

const NEGATIVE = /(N[AÃ]O (H[AÁ]|SE OBSERVA|SE CARACTERIZ|FORAM|SE IDENTIFIC|SE EVIDENCI)|AUS[EÊ]NCIA DE|SEM SINAIS DE|SEM EVID[EÊ]NCIAS? DE|SEM )/;
const NEG_TOPICS = /PNEUMOPERIT|COLE[CÇ]|ABSCESS|L[IÍ]QUIDO LIVRE|OBSTRU|DILATA[CÇ][AÃ]O|PERFURA|EXTRAVASAMENTO|ISQUEMIA|PNEUMATOSE|H[EÉ]RNIA|DEISC/;

const SECTION_FINDINGS = /^(RELAT[OÓ]RIO|ACHADOS|AN[AÁ]LISE|DESCRI[CÇ][AÃ]O|LAUDO|RESULTADO|ESTUDO)\s*:?\s*/;
const SECTION_CONCLUSION = /^(IMPRESS[AÃ]O( DIAGN[OÓ]STICA)?|CONCLUS[AÃ]O|OPINI[AÃ]O|DIAGN[OÓ]STICO|HIP[OÓ]TESE DIAGN[OÓ]STICA)\s*:?\s*/;
const SECTION_SKIP = /^(T[EÉ]CNICA|INDICA[CÇ][AÃ]O|INFORMA[CÇ][OÕ]ES CL[IÍ]NICAS|PROTOCOLO|M[EÉ]TODO|CONTRASTE|DOSE|NOTA|OBSERVA[CÇ][AÃ]O)\s*:?/;

function sentences(text: string): string[] {
  return text
    .replace(/\s*\n\s*[-•*]\s*/g, '. ')
    .replace(/\n+/g, ' ')
    // sem lookbehind (não suportado no Safari < 16.4): marca a quebra e divide
    .replace(/([.;])\s+(?=[A-ZÀ-Ú0-9])/g, '$1\u0000')
    .split('\u0000')
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

export function detectKind(text: string): { kind: ImagingKind; title: string } {
  const f = foldSameLength(text.slice(0, 600));
  let kind: ImagingKind = 'OUTRO';
  let prefix = 'EXAME COMPLEMENTAR';
  for (const [re, k, label] of KIND_RULES) {
    if (re.test(f)) { kind = k; prefix = label; break; }
  }
  let region = '';
  for (const [re, label] of REGION_RULES) {
    if (re.test(f)) { region = label; break; }
  }
  const title = region && kind !== 'ANATOMOPATOLOGICO' && kind !== 'COLANGIO' ? `${prefix} DE ${region}` : prefix;
  return { kind, title };
}

export function summarizeImaging(input: string, opts: { maxSentences?: number } = {}): ImagingSummary {
  const text = stripHtml(input).replace(/\r/g, '');
  const { kind, title } = detectKind(text);
  const f = foldSameLength(text);
  const dm = f.match(/(?:DATA( DO EXAME| DE REALIZA[CÇ][AÃ]O)?|REALIZADO EM|EXAME EM|EM)\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/) ?? f.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
  const date = parseBRDate(dm?.[2] ?? dm?.[1]);

  // Divide em seções
  const lines = text.split('\n');
  let mode: 'pre' | 'find' | 'concl' | 'skip' = 'pre';
  const findings: string[] = [];
  const pre: string[] = [];
  let sawFindings = false;
  const conclusion: string[] = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const fl = foldSameLength(l);
    if (SECTION_CONCLUSION.test(fl)) { mode = 'concl'; const rest = l.replace(new RegExp(SECTION_CONCLUSION.source, 'i'), ''); if (rest) conclusion.push(rest); continue; }
    if (SECTION_FINDINGS.test(fl)) { mode = 'find'; sawFindings = true; const rest = l.replace(new RegExp(SECTION_FINDINGS.source, 'i'), ''); if (rest) findings.push(rest); continue; }
    if (SECTION_SKIP.test(fl)) { mode = 'skip'; continue; }
    if (/^(DR\.?|DRA\.?|CRM|M[EÉ]DICO|ASSINADO|LAUDADO|RESPONS[AÁ]VEL)/.test(fl)) { mode = 'skip'; continue; }
    if (mode === 'concl') conclusion.push(l);
    else if (mode === 'find') findings.push(l);
    else if (mode === 'pre') pre.push(l);
  }
  // Linhas antes do relatório: cabeçalho (nome do exame, data, identificação). Só entram no resumo
  // se o laudo não tiver seção de relatório, e ainda assim sem as linhas de título/data.
  if (!sawFindings) {
    const header = (fl: string) =>
      /^(DATA|REALIZADO|EXAME EM|PACIENTE|NOME|ATENDIMENTO|PRONTUARIO|CONVENIO|SOLICITANTE|IDADE)\b/.test(fl) ||
      (fl.length < 80 && !/[.;:]/.test(fl) && /^(TOMOGRAFIA|TC|ULTRA|USG|US |ECOGRAFIA|RADIOGRAFIA|RX|RESSON|RM|ANGIO|COLANGIO|ENDOSCOPIA|COLONOSCOPIA|ANATOMO|EXAME)/.test(fl));
    findings.unshift(...pre.filter((l) => !header(foldSameLength(l))));
  }
  const findText = findings.join('\n');
  const all = sentences(findText);
  const max = opts.maxSentences ?? 8;

  const scored = all.map((s, i) => {
    const fs = foldSameLength(s);
    const isNeg = NEGATIVE.test(fs);
    let score = 0;
    PRIORITY.forEach((re, pi) => { if (re.test(fs)) score += 10 - pi * 0.5; });
    if (/\d+([.,]\d+)?\s*(CM|MM|ML|CC)\b/.test(fs)) score += 3;
    if (isNeg) score = NEG_TOPICS.test(fs) ? 1 : 0;
    return { s, i, score, isNeg };
  });
  const positives = scored.filter((x) => !x.isNeg && x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.i - b.i);
  const negatives = scored.filter((x) => x.isNeg && x.score > 0).map((x) => x.s);

  const concl = conclusion.join(' ').trim();
  const certaintyM = foldSameLength(concl + ' ' + findText).match(/\b(COMPAT[IÍ]VEL COM|SUGESTIV[OA] DE|PODENDO CORRESPONDER|NAO SE PODE EXCLUIR|A CRITERIO CLINICO|INESPEC[IÍ]FIC[OA]|PROVAVEL|POSSIVEL|INDETERMINAD[OA])\b/);

  const parts: string[] = [];
  if (positives.length) parts.push(positives.map((p) => p.s.replace(/[.;]$/, '')).join('. ') + '.');
  if (negatives.length) parts.push(negatives.slice(0, 4).map((n) => n.replace(/[.;]$/, '')).join('. ') + '.');
  if (concl) parts.push(`CONCLUSÃO: ${concl.replace(/\s+/g, ' ')}`);
  const summary = upper(parts.join(' ').replace(/\s+/g, ' ').trim() || findText.slice(0, 400));

  return { kind, title, date, summary, conclusion: concl ? upper(concl) : undefined, negatives: negatives.map(upper), certainty: certaintyM?.[1] };
}

export function formatImagingHeader(title: string, date?: ISODate): string {
  const d = date ? date.split('-').reverse().join('/') : 'DATA NÃO INFORMADA';
  return `${upper(title)} – ${d}:`;
}
