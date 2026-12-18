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
  [/TRANSVAGINAL|ENDOVAGINAL/, 'PELVE (TRANSVAGINAL)'],
  [/PELVE|PELVICA/, 'PELVE'],
  [/ABDOME|ABDOMEN|ABDOMINAL/, 'ABDOME'],
  [/VIAS BILIARES/, 'VIAS BILIARES'],
  [/PAREDE ABDOMINAL/, 'PAREDE ABDOMINAL'],
  [/CERVICAL|PESCOCO/, 'CERVICAL'],
];


const NEGATIVE = /(N[AÃ]O (H[AÁ]|SE OBSERVA|SE CARACTERIZ|FORAM|SE IDENTIFIC|SE EVIDENCI)|AUS[EÊ]NCIA DE|SEM SINAIS DE|SEM EVID[EÊ]NCIAS? DE|SEM )/;

// Títulos de seção: com ":" ou sozinhos na linha ("contraste de seus componentes…" é texto do laudo)
const SECTION_FINDINGS = /^(RELAT[OÓ]RIO|ACHADOS(?: [A-Z ]{0,40})?|AN[AÁ]LISE|DESCRI[CÇ][AÃ]O|LAUDO|RESULTADO|ESTUDO)\s*(?::\s*|$)/;
const SECTION_CONCLUSION = /^(IMPRESS[AÃ]O( DIAGN[OÓ]STICA)?|CONCLUS[AÃ]O|OPINI[AÃ]O|DIAGN[OÓ]STICO|HIP[OÓ]TESE DIAGN[OÓ]STICA)\s*(?::\s*|$)/;
const SECTION_SKIP = /^(T[EÉ]CNICA|INDICA[CÇ][AÃ]O|INFORMA[CÇ][OÕ]ES CL[IÍ]NICAS|PROTOCOLO|M[EÉ]TODO|CONTRASTE|DOSE|NOTA|OBSERVA[CÇ][AÃ]O)\s*(?::|$)/;

function sentences(text: string): string[] {
  return text
    // "… que evidenciam:" no fim da linha encerra a frase (introdução da técnica)
    .replace(/:[ \t]*\n/g, ':\u0000')
    // palavra hifenizada na quebra de linha do PDF ("pós-\ncontraste")
    .replace(/(\S)-[ \t]*\n[ \t]*(?=[a-zà-ú])/g, '$1-')
    .replace(/\s*\n\s*[-•*]\s*/g, '. ')
    .replace(/\n+/g, ' ')
    // sem lookbehind (não suportado no Safari < 16.4): marca a quebra e divide
    .replace(/([.;])\s+(?=[A-ZÀ-Ú0-9])/g, '$1\u0000')
    .split('\u0000')
    .map((s) => s.trim())
    .filter((s) => s.length > 3)
    // introdução de técnica ("Realizados cortes tomográficos … que evidenciam:") não é achado
    .filter((s) => !(/:$/.test(s) && /^(REALIZAD|FORAM REALIZAD|OS CORTES|AS V[AÁ]RIAS SEQU|ESTUDO REALIZAD|EXAME REALIZAD)/i.test(foldSameLength(s.toUpperCase()))));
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
  const raw = stripHtml(input).replace(/\r/g, '');
  // cabeçalho/rodapé de página repetidos (paciente, médico, assinatura, "pág. 1/2") saem antes da leitura
  const text = cleanImagingReport(raw);
  const tl = titleLine(text);
  const { kind, title } = tl ? detectKind(tl) : detectKind(text);
  const f = foldSameLength(raw);
  const dm = f.match(/(?:DATA( DO EXAME| DE REALIZA[CÇ][AÃ]O)?|REALIZADO EM|EXAME EM|EM)\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/) ?? f.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
  const date = parseBRDate(dm?.[2] ?? dm?.[1]);

  // Divide em seções
  const lines = text.split('\n');
  let mode: 'pre' | 'find' | 'concl' | 'skip' = 'pre';
  const findings: string[] = [];
  const pre: string[] = [];
  const conclusion: string[] = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const fl = foldSameLength(l);
    if (SECTION_CONCLUSION.test(fl)) { mode = 'concl'; const rest = l.replace(new RegExp(SECTION_CONCLUSION.source, 'i'), ''); if (rest) conclusion.push(rest); continue; }
    if (SECTION_FINDINGS.test(fl)) { mode = 'find'; const rest = l.replace(new RegExp(SECTION_FINDINGS.source, 'i'), ''); if (rest) findings.push(rest); continue; }
    if (SECTION_SKIP.test(fl)) { mode = 'skip'; continue; }
    if (/^(DR\.?|DRA\.?|CRM|M[EÉ]DICO|ASSINADO|LAUDADO|RESPONS[AÁ]VEL)/.test(fl)) { mode = 'skip'; continue; }
    if (mode === 'concl') conclusion.push(l);
    else if (mode === 'find') findings.push(l);
    else if (mode === 'pre') pre.push(l);
  }
  // Linhas antes do relatório: cabeçalho (nome do exame, data, identificação). Só entram no resumo
  // se o laudo não tiver seção de relatório, e ainda assim sem as linhas de título/data.
  {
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
  'IRREGULAR', 'NODUL', '\\bCISTOS?\\b', '(FORMACA?O?E?S?|LESA?O?E?S?|IMAGE[MN]S?) CISTICAS?', 'CALCUL', 'LITIASE', 'COLELIT', 'COLEDOCOLIT', 'CALCIFICA', 'LESAO', 'LESOES', 'MASSA',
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
    const line = raw.replace(/^[\s#•*>●▪◦·-]+/, '').trim()
      // "15/12 (EXTERNO) : USG ABD TOTAL: …" → "15/12 - USG ABD TOTAL (EXTERNO): …"
      .replace(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*\(([^)]{1,25})\)\s*[:\-–]\s*([^:]{2,50}?)\s*:/, '$1 - $3 ($2):')
      // "AP (22/08/25) - …" na lista de exames é anatomopatológico
      .replace(/^AP\b(?=\s*(?:\(|\d|[:\-–]))/i, 'ANATOMOPATOLÓGICO');
    if (!line) continue;
    const f = foldSameLength(line.toUpperCase());
    // "RX TORAX:" / "TC ABD C/C (16/12/2026):" / "16/12 - RX TORAX:" / "RX TORAX EM 16/12 -"
    const m = f.match(/^((?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*[-–:]?\s*)?[^:]{2,50}?)\s*[:–]\s*|^((?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*[-–]\s*)?[^-:]{2,50}?)\s+-\s+/);
    // linha curta só com o nome e a data ("13/11/2026 - TC ABD E PELVE", "COLONOSCOPIA 20/02/26"): o laudo vem nas linhas seguintes
    const alone = f.length <= 60 && IMG_WORD.test(f) && SHORT_DATE.test(f) && !f.includes(':') && !/\s-\s.*\s-\s/.test(f) && !(m && IMG_WORD.test(m[1] ?? m[2] ?? '') && line.slice(m[0].length).trim()) ? f : undefined;
    const head = alone ?? (m ? (m[1] ?? m[2]) : undefined);
    if (head && IMG_WORD.test(head) && !/^(CONCLUSAO|IMPRESSAO|REGIAO|ACHADOS|OBS)/.test(head)) {
      const date = entryDate(head, ref);
      const label = (alone ? line : line.slice(0, head.length))
        .replace(/\(?\s*(EM\s+)?\d{1,2}\/\d{1,2}(\/\d{2,4})?\s*\)?/gi, ' ')
        .replace(/^\s*[-–:]\s*|\s*[-–:]\s*$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      out.push({ label: upper(label), date, lines: !alone && m ? [line.slice(m[0].length).trim()] : [] });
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

// ---------- Laudo em PDF: páginas com cabeçalho/rodapé repetidos e mais de um exame ----------

/** Linhas do cabeçalho de página (dados do paciente/solicitação). */
const PAGE_HEADER = /^(NOME D[OA] PACI\S*|PACIENTE|DATA DE NASCIMENTO|NASCIMENTO|DN|SEXO|IDADE|DATA DO EXAME|DATA DE REALIZA\S*|M[EÉ]DICO SOLICITANTE|SOLICITANTE|N[UÚ]MERO DO ATENDIMENTO|ATENDIMENTO|PRONTU[AÁ]RIO|CONV[EÊ]NIO|REGISTRO)\s*:/i;
/** Título de exame em linha própria ("TOMOGRAFIA COMPUTADORIZADA DO ABDOME E PELVE"). */
const TITLE_LINE = /^(TOMOGRAFIA|ANGIOTOMOGRAFIA|ANGIO-?TC|TC\b|ULTRA-?SSONOGRAFIA|ULTRASSOM|ECOGRAFIA|USG?\b|DOPPLER|RESSON[AÂ]NCIA|ANGIORRESSON|RM\b|COLANGIO|RADIOGRAFIA|RX\b|RAIO-?X|ENDOSCOPIA|COLONOSCOPIA|CINTILOGRAFIA|MAMOGRAFIA|ECOCARDIO|ELASTOGRAFIA|(\()?COLANGIORRESSON)/i;

/**
 * Remove o que o PDF repete em cada página: dados do paciente, assinatura do médico, CRM,
 * "pág. 1/2" e a nota padrão do laboratório de imagem. O texto do exame fica intacto.
 */
export function cleanImagingReport(input: string): string {
  const lines = input.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const out: string[] = [];
  let inNote = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = foldSameLength(l.toUpperCase());
    if (!l) { inNote = false; continue; }
    if (inNote) { if (/\.\s*$/.test(l)) inNote = false; continue; }
    // nota padrão do rodapé ("Obs: As informações contidas neste laudo …")
    if (/^OBS\.?:\s*AS INFORMACOES CONTIDAS/.test(f)) { inNote = !/METODOS DIAGNOSTICOS\.?\s*$/.test(f); continue; }
    if (PAGE_HEADER.test(f)) continue;
    if (/^P[AÁ]G(INA)?\.?\s*\d+\s*(\/|DE)\s*\d+$/i.test(l)) continue;
    if (/^(CRM|RQE)\b|\bCRM\s*[:\-]?\s*\d{3,}/.test(f)) continue;
    // assinatura: "Dr. Fulano" ou nome isolado logo acima do CRM
    if (/^DRA?\.?\s+[A-Z]/.test(f) && l.length < 60 && !/[:;]/.test(l)) continue;
    const next = foldSameLength((lines[i + 1] ?? '').toUpperCase());
    if (/^(CRM|RQE)\b/.test(next) && l.length < 60 && !/[.:;\d]/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n');
}

function titleLine(text: string): string | undefined {
  const ls = text.split('\n').slice(0, 4);
  const i = ls.findIndex((l) => l.length < 100 && TITLE_LINE.test(foldSameLength(l.toUpperCase())));
  if (i < 0) return undefined;
  // título em duas linhas: "Ressonância Magnética das Vias Biliares" + "(Colangioressonância)"
  const nxt = ls[i + 1] ?? '';
  return /^\(.*\)$/.test(nxt.trim()) ? `${ls[i]} ${nxt}` : ls[i];
}

/** Nome do paciente no cabeçalho do laudo (para conferir se é o paciente certo). */
export function reportPatientName(input: string): string | undefined {
  const m = input.match(/Nome d[oa] Paci\S*\s*:\s*([A-Za-zÀ-ÿ' ]{5,80}?)\s*$/im) ?? input.match(/^\s*Paciente\s*:\s*([A-Za-zÀ-ÿ' ]{5,80}?)\s*$/im);
  return m?.[1]?.trim();
}

/**
 * Um PDF pode trazer mais de um exame ("RM de abdome superior" + "Colangiorressonância"),
 * cada um com título, relatório e conclusão. Separa em laudos; a data do exame vale para todos.
 */
export function splitImagingReports(input: string): string[] {
  const raw = stripHtml(input).replace(/\r/g, '');
  const text = cleanImagingReport(raw);
  const lines = text.split('\n');
  const starts: number[] = [];
  let sawConclusion = false;
  lines.forEach((l, i) => {
    const f = foldSameLength(l.toUpperCase());
    if (SECTION_CONCLUSION.test(f)) sawConclusion = true;
    // novo exame: linha de título depois de um laudo já concluído, seguida de técnica/relatório
    const near = [lines[i + 1], lines[i + 2]].map((x) => foldSameLength((x ?? '').toUpperCase()));
    if (sawConclusion && l.length < 100 && !/[:;]/.test(l) && TITLE_LINE.test(f) && near.some((x) => /^(TECNICA|RELATORIO|REALIZAD|\()/.test(x))) {
      starts.push(i);
      sawConclusion = false;
    }
  });
  if (!starts.length) return [raw];
  // a data do exame (cabeçalho) vai para cada parte
  const dateLine = raw.split('\n').find((l) => /DATA DO EXAME|DATA DE REALIZA/i.test(foldSameLength(l.toUpperCase())));
  const cuts = [0, ...starts, lines.length];
  const parts: string[] = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const body = lines.slice(cuts[k], cuts[k + 1]).join('\n').trim();
    if (body) parts.push(`${dateLine ? dateLine.trim() + '\n' : ''}${body}`);
  }
  return parts;
}
