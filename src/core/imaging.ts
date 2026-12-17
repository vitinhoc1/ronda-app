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

// ---------- Lista de exames dentro da evolução ("# EXAMES COMPLEMENTARES:") ----------

export interface ImagingEntry {
  /** Nome como escrito ("TC ABD C/C"). */
  label: string;
  kind: ImagingKind;
  /** Data escrita junto ao nome do exame; sem ela, fica a data da evolução. */
  date?: ISODate;
  text: string;
}

/** Nome de exame no início da linha: "RX TORAX:", "TC ABD C/C (16/12):", "16/12 - USG ABDOME:". */
const IMG_WORD = /\b(RX|RAIO-?X|RADIOGRAFIA|TC|TCMD|TOMOGRAFIA|ANGIO\S*|USG?|ULTRA\S*|ECOGRAFIA|DOPPLER|ECO(CARDIO\S*)?|ECOTT|RM|RNM|RESSONANCIA|COLANGIO\S*|CPRE|EDA|ENDOSCOPIA|COLONOSCOPIA|RETOSSIGMOIDOSCOPIA|CINTILOGRAFIA|PET-?CT|MAMOGRAFIA|ECG|ELETROCARDIOGRAMA|FAST|E-?FAST|ANATOMO\S*|HISTOPATOLOG\S*|BIOPSIA)\b/;
const SHORT_DATE = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/;

function entryDate(s: string, ref?: ISODate): ISODate | undefined {
  const m = s.match(SHORT_DATE);
  if (!m) return undefined;
  if (m[3]) return parseBRDate(`${m[1]}/${m[2]}/${m[3]}`);
  const refD = ref ?? new Date().toISOString().slice(0, 10);
  let y = +refD.slice(0, 4);
  const iso = (yy: number) => parseBRDate(`${m[1]}/${m[2]}/${yy}`);
  if ((iso(y) ?? '') > refD) y--; // "28/12" numa evolução de janeiro é do ano anterior
  return iso(y);
}

/**
 * Separa a seção de exames complementares da evolução em um exame por item, cada um com a data
 * escrita junto ao nome (ou nenhuma, para usar a data da evolução). Itens repetidos são unidos.
 * Nada é resumido nem reescrito aqui: o texto de cada exame é o do documento.
 */
export function splitImagingList(input: string, ref?: ISODate): ImagingEntry[] {
  const text = stripHtml(input).replace(/\r/g, '')
    .replace(/#?\s*EXAMES COMPLEMENTARES\s*:?\s*#?/gi, '\n')
    .replace(/\s+#+\s*$/gm, '');
  const out: { label: string; date?: ISODate; lines: string[] }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[\s#•*>●▪◦·-]+/, '').trim();
    if (!line) continue;
    const f = foldSameLength(line.toUpperCase());
    // "RX TORAX:" / "TC ABD C/C (16/12/2026):" / "16/12 - RX TORAX:" / "RX TORAX EM 16/12 -"
    const m = f.match(/^((?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*[-–:]?\s*)?[^:]{2,50}?)\s*[:–]\s*|^((?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*[-–]\s*)?[^-:]{2,50}?)\s+-\s+/);
    const head = m ? (m[1] ?? m[2]) : undefined;
    if (head && IMG_WORD.test(head) && !/^(CONCLUSAO|IMPRESSAO|REGIAO|ACHADOS|OBS)/.test(head)) {
      const date = entryDate(head, ref);
      const label = line.slice(0, head.length)
        .replace(/\(?\s*(EM\s+)?\d{1,2}\/\d{1,2}(\/\d{2,4})?\s*\)?/gi, ' ')
        .replace(/^\s*[-–:]\s*|\s*[-–:]\s*$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      out.push({ label: upper(label), date, lines: [line.slice(m![0].length).trim()] });
    } else if (out.length) {
      out[out.length - 1].lines.push(line);
    } else {
      out.push({ label: '', lines: [line] });
    }
  }
  const seen = new Set<string>();
  const result: ImagingEntry[] = [];
  for (const e of out) {
    const body = e.lines.join('\n').trim();
    if (!body && !e.label) continue;
    const key = `${foldSameLength(e.label.toUpperCase())}|${e.date ?? ''}|${foldSameLength(body.toUpperCase()).replace(/[^A-Z0-9]/g, '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const k = detectKind(e.label || body);
    result.push({ label: e.label || k.title, kind: k.kind, date: e.date, text: body });
  }
  return result;
}

/** Laudo de um item da lista: põe "CONCLUSÃO:" em linha própria para o resumo encontrá-la. */
export function imagingEntryReport(e: ImagingEntry): string {
  return e.text.replace(/\s+(CONCLUS[AÃ]O|IMPRESS[AÃ]O(?: DIAGN[OÓ]STICA)?)\s*:/gi, '\n$1:');
}
