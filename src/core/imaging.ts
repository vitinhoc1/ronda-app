// Resumo extrativo de laudos de imagem: só reaproveita frases do próprio
// laudo (nunca acrescenta diagnósticos), em maiúsculas. O resumo traz apenas
// os achados ALTERADOS e a conclusão; o laudo completo fica sempre disponível.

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
  /** Todas as frases do relatório, classificadas; só as alteradas vêm marcadas para o resumo. */
  sentences: ImagingSentence[];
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


const NEGATIVE = /(N[AÃ]O (H[AÁ]|SE OBSERVA|SE CARACTERIZ|FORAM|SE IDENTIFIC|SE EVIDENCI)|AUS[EÊ]NCIA DE|SEM SINAIS DE|SEM EVID[EÊ]NCIAS? DE|SEM )/;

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

export function summarizeImaging(input: string): ImagingSummary {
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
  const classified: ImagingSentence[] = all.map((t) => {
    const cls = classifySentence(t);
    return { text: upper(t.replace(/[.;]$/, '')), cls, included: cls === 'alterado' };
  });

  const concl = conclusion.join(' ').replace(/\s+/g, ' ').trim();
  const certaintyM = foldSameLength(concl + ' ' + findText).match(/\b(COMPAT[IÍ]VEL COM|SUGESTIV[OA] DE|PODENDO CORRESPONDER|NAO SE PODE EXCLUIR|A CRITERIO CLINICO|INESPEC[IÍ]FIC[OA]|PROVAVEL|POSSIVEL|INDETERMINAD[OA])\b/);
  const conclusionU = concl ? upper(concl) : undefined;

  return {
    kind, title, date,
    summary: composeImagingSummary(classified, conclusionU),
    conclusion: conclusionU,
    sentences: classified,
    negatives: classified.filter((x) => x.cls === 'negativo').map((x) => x.text),
    certainty: certaintyM?.[1],
  };
}

// ---------- Classificação das frases: só os achados ALTERADOS entram no resumo ----------

/** Termos que indicam achado alterado (texto sem acentos, maiúsculas). */
const ABNORMAL = new RegExp([
  'AUMENTAD', 'REDUZID', 'ESPESSAD', 'ESPESSAMENTO', 'DISTENDID', 'DISTENSAO', 'DILATAD', 'DILATACAO', 'ECTASIA', 'ESTENOSE', 'ESTREITAMENTO',
  'HETEROGEN', 'HIPODENS', 'HIPERDENS', 'HIPOECO', 'HIPERECOGEN', 'HIPOATENUA', 'HIPERATENUA', 'HIPERCAPTA', 'REALCE (ANOMALO|PERIFERICO|PARIETAL|ANELAR)',
  'IRREGULAR', 'NODUL', '\\bCISTOS?\\b', '(FORMACAO|LESAO|IMAGEM) CISTICA', 'CALCUL', 'LITIASE', 'COLELIT', 'COLEDOCOLIT', 'CALCIFICA', 'LESAO', 'LESOES', 'MASSA',
  'FORMACAO (EXPANSIVA|SOLIDA|NODULAR|HIPO|HIPER|HETERO)', 'COLECAO', 'COLECOES', 'ABSCESS', 'LIQUIDO LIVRE', 'LAMINA LIQUIDA', 'ASCITE', 'PNEUMOPERIT', 'AR LIVRE',
  'GAS EXTRALUMINAL', 'DENSIFICA', 'BORRAMENTO', 'INFLAMAT', 'EDEMA', 'FLEIM', 'DIVERTICUL', 'COLITE', 'ENTERITE', 'APENDICITE', 'COLECISTITE', 'COLANGITE',
  'PANCREATITE', 'NECROSE', 'OBSTRU', 'SUBOCLUS', 'OCLUS', 'NIVEIS HIDROAEREOS', 'ZONA DE TRANSICAO', 'HERNIA', 'EVENTRA', 'DEISCENCIA', 'FISTULA', 'PERFURA',
  'ISQUEMIA', 'PNEUMATOSE', 'TROMBO', 'HEMATOMA', 'SANGRAMENTO', 'EXTRAVASAMENTO', 'NEOPLAS', 'TUMOR', 'LINFONODOMEGALIA', 'LINFONODOS? (AUMENTAD|PROEMINENT|NUMEROS)',
  'IMPLANTE', 'CARCINOMATOSE', 'METAST', 'ESTEATOSE', 'MEGALIA', 'ATROFIA', 'ATEROM', 'DERRAME', 'ATELECTASIA', 'CONSOLIDA', 'PNEUMOTORAX', 'OPACIDADE',
  'DRENO', 'CATETER', 'SONDA', 'PROTESE', 'STENT', 'CLIPE', 'GRAMPE', 'ANASTOMOSE', 'POS-?OPERAT', 'POS-?CIRURG', 'STATUS POS', 'POS-?[A-Z]*ECTOMIA', 'HERNIAD',
  'SOFRIMENTO', 'ALTERAD', 'ANORMAL', 'SUGESTIV', 'COMPATIVEL COM', 'SINAIS DE', 'NAO SE PODE (EXCLUIR|DESCARTAR)', 'PODENDO CORRESPONDER', 'INDETERMINAD', 'SUSPEIT',
].join('|'));

/** Trechos negados/normais removidos antes de procurar alteração ("sem dilatação", "normodistendida"). */
const NEGATED_PART = /\b(SEM|NAO|AUSENCIA DE|AUSENTES?)\b[^,;.(]*/g;
const NORMAL_WORDS = /\bNORMO[A-Z]*|\bNORMA(L|IS)\b|\bPRESERVAD[AO]S?\b|\bCONSERVAD[AO]S?\b|\bHABITUA(L|IS)\b|\bUSUA(L|IS)\b|\bTOPIC[AO]S?\b|\bHOMOGENE[AO]S?\b|\bSIMETRIC[AO]S?\b|\bREGULAR(ES)?\b|\bLIS[AO]S\b|\bFIN[AO]S\b|\bPERVI[AO]S?\b|\bANECOIC[AO]\b|\bLIVRES?\b|BOA REPLECAO|DENTRO DA NORMALIDADE|SEM ALTERAC|SEM PARTICULARIDADE/;

export type SentenceClass = 'alterado' | 'normal' | 'negativo' | 'indefinido';
export interface ImagingSentence { text: string; cls: SentenceClass; included: boolean }

export function classifySentence(sentence: string): SentenceClass {
  const f = foldSameLength(sentence.toUpperCase());
  if (/NAO SE PODE (EXCLUIR|DESCARTAR)/.test(f)) return 'alterado';
  const rest = f.replace(NEGATED_PART, ' ').replace(/\bNORMO[A-Z]*/g, ' ');
  if (ABNORMAL.test(rest)) return 'alterado';
  if (rest.trim().length < f.trim().length && (NEGATIVE.test(f) || /\b(SEM|NAO|AUSENCIA)\b/.test(f)) && !NORMAL_WORDS.test(rest)) return 'negativo';
  if (NORMAL_WORDS.test(f)) return 'normal';
  if (NEGATIVE.test(f)) return 'negativo';
  return 'indefinido';
}

/** Resumo = frases alteradas selecionadas + "CONCLUSÃO: ..." (quando houver). Só texto do laudo. */
export function composeImagingSummary(sentences: ImagingSentence[], conclusion?: string): string {
  const parts: string[] = [];
  const inc = sentences.filter((x) => x.included).map((x) => x.text.replace(/[.;]$/, ''));
  if (inc.length) parts.push(inc.join('. ') + '.');
  if (conclusion) parts.push(`CONCLUSÃO: ${conclusion.replace(/\s+/g, ' ')}`);
  return upper(parts.join(' ').replace(/\s+/g, ' ').trim());
}

export function formatImagingHeader(title: string, date?: ISODate): string {
  const d = date ? date.split('-').reverse().join('/') : 'DATA NÃO INFORMADA';
  return `${upper(title)} – ${d}:`;
}
