// Interpretação de resultados laboratoriais colados (texto/HTML), extraídos de
// PDF ou de OCR. Determinístico, local e auditável: nada sai do aparelho.

import type { ISODate, LabResult, LabStatus } from '../types';
import { parseBRDate } from '../util';
import { findLabDef, LAB_BY_CODE, type LabDef } from './catalog';
import { normalizeMVTable } from './mvTable';
import { normalizeEvolutiveReport } from './evolutive';

export type ParsedLab = Omit<LabResult, 'id' | 'admissionId' | 'importedAt' | 'source' | 'collectedDate'> & {
  collectedDate?: ISODate;
  /** Linha de origem, para conferência. */
  line: string;
  historical?: boolean;
  conflict?: boolean;
};

export interface LabParseResult {
  results: ParsedLab[];
  /** Grupos (código+data) com valores divergentes que exigem conferência. */
  conflicts: { code: string; date?: ISODate; values: string[] }[];
  undated: number;
  dates: ISODate[];
  cleanText: string;
  warnings: string[];
}

// ---------- HTML ----------

const ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", deg: '°', micro: 'µ', sup3: '³', sup2: '²',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', atilde: 'ã', otilde: 'õ', ccedil: 'ç',
  acirc: 'â', ecirc: 'ê', ocirc: 'ô', agrave: 'à', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó',
  Uacute: 'Ú', Atilde: 'Ã', Otilde: 'Õ', Ccedil: 'Ç', Acirc: 'Â', Ecirc: 'Ê', Ocirc: 'Ô', ordm: 'º', ordf: 'ª',
};

/** Remove tags HTML preservando o conteúdo e as quebras de linha lógicas. */
export function stripHtml(input: string): string {
  if (!/[<&]/.test(input)) return input;
  return input
    .replace(/<\s*(script|style|head)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|tr|li|h\d|table|thead|tbody|section)\s*>/gi, '\n')
    .replace(/<\s*(td|th)[^>]*>/gi, '\t')
    .replace(/<\/?[a-zA-Z][^<>]*>/g, '') // só marcações reais: "TEC < 3 SEG" e "TFG > 90" ficam
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e] ?? m;
    })
    .replace(/[ \t\u00a0]*\n[ \t\u00a0]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Maiúsculas sem acento, preservando o comprimento (índices alinhados). */
export function foldSameLength(s: string): string {
  let out = '';
  for (const ch of s) {
    const base = ch.normalize('NFD')[0] ?? ch;
    const up = base.toUpperCase();
    out += up.length === ch.length ? up : ch;
  }
  return out;
}

// ---------- Números ----------

const NUM_RE = /([<>≤≥]=?\s*)?(\d+(?:[.,]\d+)*)/;

export interface ParsedNumber {
  value: number;
  display: string; // vírgula decimal, casas preservadas
  prefix: string;
}

/** Interpreta número em formato brasileiro preservando casas decimais. */
export function parseBRNumber(raw: string): ParsedNumber | undefined {
  const m = raw.match(NUM_RE);
  if (!m) return undefined;
  const prefix = (m[1] ?? '').replace(/\s+/g, '');
  let s = m[2];
  let display: string;
  let value: number;
  if (s.includes(',')) {
    const intPart = s.slice(0, s.lastIndexOf(',')).replace(/[.,]/g, '');
    const dec = s.slice(s.lastIndexOf(',') + 1);
    value = parseFloat(`${intPart}.${dec}`);
    display = `${String(parseInt(intPart || '0', 10))},${dec}`;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
    value = parseInt(s, 10);
    display = String(value);
  } else if (s.includes('.')) {
    const parts = s.split('.');
    const dec = parts.pop()!;
    const intPart = parts.join('');
    value = parseFloat(`${intPart}.${dec}`);
    display = `${String(parseInt(intPart || '0', 10))},${dec}`;
  } else {
    value = parseInt(s, 10);
    display = String(value);
  }
  if (!Number.isFinite(value)) return undefined;
  return { value, display: prefix + display, prefix };
}

function multiplyDisplay(n: ParsedNumber, factor: number): ParsedNumber {
  const value = Math.round(n.value * factor);
  return { value, display: n.prefix + String(value), prefix: n.prefix };
}

// Faixas plausíveis para descartar números que não são resultados.
/** Exames que podem ter valor negativo. */
const CAN_BE_NEGATIVE = new Set(['BE']);

const PLAUSIBLE: Record<string, [number, number]> = {
  HB: [1, 25], HT: [5, 75], LEUCO: [50, 500000], PLAQ: [1000, 3000000], K: [1, 12], NA: [90, 200],
  CREAT: [0.05, 30], URE: [1, 600], MG: [0.2, 10], RNI: [0.5, 20], TP: [5, 200], TTPA: [10, 300],
  BT: [0, 60], BD: [0, 50], BI: [0, 50], PCR: [0, 1000], TFG: [1, 250], GLIC: [5, 2000], PH: [6.5, 8],
  ALB: [0.5, 7], CA: [2, 20], LACT: [0, 30],
};

// ---------- Datas ----------

const DATE_RE = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s*(?:ÀS|AS|A|-|,|H)?\s*(\d{1,2})\s*[:H]\s*(\d{2}))?/g;

interface FoundDate { iso: ISODate; time?: string; index: number; end: number }

function findDates(folded: string): FoundDate[] {
  const out: FoundDate[] = [];
  DATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DATE_RE.exec(folded))) {
    const iso = parseBRDate(`${m[1]}/${m[2]}/${m[3]}`);
    if (!iso) continue;
    const time = m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : undefined;
    out.push({ iso, time, index: m.index, end: m.index + m[0].length });
  }
  return out;
}

// ---------- Parser principal ----------

interface Ctx {
  date?: ISODate;
  time?: string;
  released?: string;
  status: LabStatus;
  corrected: boolean;
  columnDates?: FoundDate[];
  /** Coleta dentro do dia (amostra do laudo ou ordem: "2" = 2ª coleta). */
  sample?: string;
}

const LEAD_NOISE = /^\s*(?:\[[^\]]*\]\s*|\d{2,}\s*[-–:.]\s*|[-*•·>]+\s*|\d+\)\s*)+/;

function statusOf(folded: string): LabStatus | undefined {
  if (/\bPARCIA(L|IS)\b/.test(folded)) return 'parcial';
  if (/\bPRELIMINAR(ES)?\b/.test(folded)) return 'preliminar';
  if (/\b(LAUDO|RESULTADO)S? (FINAL|DEFINITIVO|LIBERADO)/.test(folded)) return 'final';
  return undefined;
}

interface Candidate { start: number; def: LabDef; nameEnd: number }

/** Localiza nomes de exames numa linha (permite vários por linha). */
function findCandidates(folded: string, extra: { pattern: string; code: string }[]): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 0; i < folded.length; i++) {
    const prev = i === 0 ? ' ' : folded[i - 1];
    if (!/[\s|;:,\t(]/.test(prev) && i !== 0) continue;
    if (!/[A-Z]/.test(folded[i])) continue;
    if (out.length && i < out[out.length - 1].nameEnd) continue;
    const rest = folded.slice(i);
    const def = matchDefAt(rest, extra);
    if (!def) continue;
    // Após o primeiro, só aceita se o trecho anterior já tiver um número
    // e se houver número depois (evita casar palavras de referência).
    if (out.length) {
      const prevSeg = folded.slice(out[out.length - 1].nameEnd, i);
      if (!/\d/.test(prevSeg)) continue;
      if (!/\d/.test(folded.slice(i + def.len))) continue;
    }
    out.push({ start: i, def: def.def, nameEnd: i + def.len });
  }
  return out;
}

function matchDefAt(rest: string, extra: { pattern: string; code: string }[]): { def: LabDef; len: number } | undefined {
  const clean = rest.replace(/[^A-Z0-9+\-/ .%()]/g, ' ');
  for (const a of extra) {
    const p = foldSameLength(a.pattern.trim());
    if (p && clean.startsWith(p) && !/[A-Z0-9]/.test(clean[p.length] ?? ' ')) {
      return { def: LAB_BY_CODE.get(a.code.toUpperCase()) ?? { code: a.code.toUpperCase(), label: a.pattern, patterns: [] }, len: p.length };
    }
  }
  const def = findLabDef(rest.slice(0, 60), []);
  if (!def) return undefined;
  for (const r of def.patterns) {
    const m = clean.match(r);
    if (m) {
      // estende até o fim da palavra
      let len = m[0].length;
      while (len < clean.length && /[A-Z]/.test(clean[len])) len++;
      return { def, len };
    }
  }
  return undefined;
}

const URINE = /(?:^|[|;,\s])(URINA\s*(?:1|I|TIPO\s*(?:1|I))\b|EAS\b|SUMARIO DE URINA|URINALISE|PARCIAL DE URINA)/;
const URINE_NOTE = 'Urina 1 (EAS) não foi importada como exame de sangue: confira no texto.';

/** Itens que pertencem à Urina 1 (EAS) quando vêm logo depois dela. */
const URINE_KEYS = /^(DENS\w*|D|PH|NIT\w*|BAC\w*|EST\w*|ESTERASE|SANG\w*|KET\w*|CORPOS?|CET\w*|PIG\w*|BIL\w*|NITRIT\w*|HB|HEMOGLOBINA|HEMAC\w*|HEMAT\w*|ERITRO\w*|LEUCO\w*|BACT\w*|PROT\w*|GLIC\w*|ASPECTO|COR|CILINDR\w*|CRISTA\w*|CEL\w*|MUCO|FILAMENT\w*|LEVEDUR\w*|UROBIL\w*|ALARANJAD\w*|AMAREL\w*|LIMPID\w*|TURV\w*|GRUMOS|FLORA|OXALATO\w*|URATO\w*|FOSFATO\w*)$/;

/**
 * Tira da linha só o trecho da Urina 1 (do nome até o último item urinário seguido). O sangue
 * que vem depois na mesma linha ("URINA 1: DENS 1005 | … | BACT + | HB: 14,5 | HT: 42,3 …")
 * continua: termina a urina o item repetido (HB de novo), um item que não é de urina ou a
 * hemoglobina com valor numérico de sangue.
 */
function withoutUrine(line: string, start: number): string {
  const rest = line.slice(start);
  const sep = /\s*(?:[|;]|\s\/\s?)\s*/g;
  const parts: { text: string; at: number }[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = sep.exec(rest))) { parts.push({ text: rest.slice(last, m.index), at: last }); last = m.index + m[0].length; }
  parts.push({ text: rest.slice(last), at: last });
  const seen = new Set<string>();
  for (let i = 1; i < parts.length; i++) {
    const t = foldSameLength(parts[i].text.trim().toUpperCase());
    if (!t) continue;
    const key = t.split(/[\s:=]+/)[0];
    const blood = /^(HB|HEMOGLOBINA|HT)$/.test(key) && /\d+[,.]\d/.test(t);
    if (!URINE_KEYS.test(key) || seen.has(key) || blood) return line.slice(0, start) + rest.slice(parts[i].at);
    seen.add(key);
  }
  return line.slice(0, start);
}

export function parseLabText(
  input: string,
  opts: { defaultDate?: ISODate; /** Só para completar o ano de datas curtas ("11/12"), sem datar resultados. */ refDate?: ISODate; aliases?: { pattern: string; code: string }[] } = {},
): LabParseResult {
  const text0 = stripHtml(input).replace(/\r/g, '');
  const text = normalizeEvolutiveReport(text0) ?? normalizeMVTable(text0) ?? text0;
  const aliases = opts.aliases ?? [];
  const lines = text.split('\n');
  const ctx: Ctx = { status: 'final', corrected: false, date: opts.defaultDate };
  const docStatus = statusOf(foldSameLength(text));
  if (docStatus) ctx.status = docStatus;
  const results: ParsedLab[] = [];
  const warnings: string[] = [];
  // Mesma data em outra linha/cabeçalho = outra coleta (horários diferentes): nunca juntar,
  // na ordem enviada. Textos normalizados (laudo evolutivo/tabela MV) trazem "AMOSTRA nº".
  const ordinal = text === text0;
  const seenDates = new Map<string, number>();
  const startCollection = (iso: ISODate, time: string | undefined, rest: string) => {
    const am = rest.match(/^\s*AMOSTRA\s+(\w+)/);
    if (am) { ctx.sample = am[1]; return; }
    const k = `${iso}|${time ?? ''}`;
    const n = (seenDates.get(k) ?? 0) + 1;
    seenDates.set(k, n);
    ctx.sample = ordinal && n > 1 ? String(n) : undefined;
  };

  // ano para datas curtas ("- 11/12: HB …"): o da data de referência; se ficar no futuro, ano anterior
  const refISO = opts.defaultDate ?? opts.refDate ?? new Date().toISOString().slice(0, 10);
  const fullShort = (d: string, m: string) => {
    let y = +refISO.slice(0, 4);
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (iso > refISO) y--;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  };
  for (const rawLine00 of lines) {
    const rawLine0 = rawLine00
      .replace(/^(\s*[-•*]?\s*)(\d{1,2})\/(\d{1,2})(?![\d/])(?=\s*[:\-–(]|\s+[A-Z])/i, (_m, pre: string, d: string, mo: string) => `${pre}${fullShort(d, mo)}`)
      .replace(/([|;]\s*[-•]?\s*)(\d{1,2})\/(\d{1,2})(?![\d/])(?=\s*:)/g, (_m, pre: string, d: string, mo: string) => `${pre}${fullShort(d, mo)}`);
    // Urina 1 / EAS na mesma linha do sangue ("… | URINA 1 … | LEUCO 27000"): leucócitos e hemácias
    // urinários não são do hemograma — ficam fora (o texto continua no documento).
    const um = foldSameLength(rawLine0).match(URINE);
    if (um && !warnings.includes(URINE_NOTE)) warnings.push(URINE_NOTE);
    const rawLine = um ? withoutUrine(rawLine0, um.index! + um[0].indexOf(um[1])) : rawLine0;
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim()) continue;
    // Curva/tendência ("TGO: 4650 > 2540 > 1886"): repete coletas anteriores, sem data — não é resultado
    if (/^\s*[A-Z][\wÀ-ú ]{0,20}:?\s*-?[\d.,]+\s*(?:>|→|->|=>)\s*-?[\d.,]+/i.test(line)) continue;
    const folded = foldSameLength(line);

    // Contexto: status/correção
    const st = statusOf(folded);
    if (st) ctx.status = st;
    const lineCorrected = /\b(CORRIGID[OA]|RETIFICAD[OA]|RESULTADO ALTERADO|LAUDO SUBSTITUTO)\b/.test(folded);

    const dates = findDates(folded);
    const cands = findCandidates(folded.replace(LEAD_NOISE, (m) => ' '.repeat(m.length)), aliases);

    if (!cands.length) {
      if (dates.length >= 2 && !/LIBERA|ASSINAD|IMPRESS|EMISS/.test(folded)) {
        ctx.columnDates = dates;
        continue;
      }
      if (dates.length && !/NASC/.test(folded)) {
        const kw = (x: FoundDate) => folded.slice(Math.max(0, x.index - 28), x.index);
        let collected: FoundDate | undefined;
        for (const d of dates) {
          const k = kw(d);
          if (/LIBERA|ASSINAD|EMITID|IMPRESS|EMISS|VALIDAD/.test(k) && !/COLET|COLHID/.test(k)) {
            ctx.released = d.iso + (d.time ? ` ${d.time}` : '');
          } else if (!collected && (/COLET|COLHID|DATA|REALIZA|ENTRADA|RECEB|ATENDIMENTO|PEDIDO|REQUISI/.test(k) || folded.trim().length <= 22)) {
            collected = d;
          }
        }
        if (collected) {
          ctx.date = collected.iso;
          ctx.time = collected.time;
          startCollection(collected.iso, collected.time, folded.slice(collected.end));
          ctx.columnDates = undefined;
          ctx.corrected = false;
          if (!docStatus) ctx.status = statusOf(folded) ?? 'final';
        }
      }
      if (lineCorrected) ctx.corrected = true;
      continue;
    }

    // Linha que começa com a data ("- 12/12/2026: HB 13,0 | …"): vale para esta linha e as seguintes
    const lead = dates[0];
    if (lead && cands[0].start > lead.index && /^[\s\-•*]*$/.test(folded.slice(0, lead.index))) {
      ctx.date = lead.iso; ctx.time = lead.time; ctx.columnDates = undefined; ctx.corrected = false;
      startCollection(lead.iso, lead.time, folded.slice(lead.end));
    }
    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci];
      const segEnd = ci + 1 < cands.length ? cands[ci + 1].start : line.length;
      const seg = line.slice(c.nameEnd, segEnd);
      const fseg = folded.slice(c.nameEnd, segEnd);
      const name = line.slice(c.start, c.nameEnd).trim();
      const parsed = parseSegment(c.def, seg, fseg, ctx);
      for (const p of parsed) {
        results.push({
          ...p,
          name,
          status: ctx.status,
          corrected: lineCorrected || ctx.corrected || undefined,
          ...(ctx.sample && p.collectedDate === ctx.date ? { sample: ctx.sample } : {}),
          line: line.trim(),
        });
      }
    }
  }

  // Remover duplicidades idênticas e marcar divergências
  const final: ParsedLab[] = [];
  const conflicts: LabParseResult['conflicts'] = [];
  const groups = new Map<string, ParsedLab[]>();
  for (const r of results) {
    const k = `${r.code}|${r.collectedDate ?? '?'}|${r.collectedTime ?? ''}|${r.sample ?? ''}`;
    const g = groups.get(k) ?? [];
    g.push(r);
    groups.set(k, g);
  }
  for (const g of groups.values()) {
    // "1,8" e "1,80" são o mesmo resultado (exame repetido em outro painel do laudo)
    const uniq = Array.from(new Map(g.map((r) => [r.value !== null && !/[<>≤≥]/.test(r.display) ? `n${r.value}` : r.display, r])).values());
    if (uniq.length === 1) { final.push(uniq[0]); continue; }
    const corrected = uniq.filter((r) => r.corrected);
    if (corrected.length === 1) { final.push(corrected[0]); continue; }
    const finals = uniq.filter((r) => r.status === 'final');
    if (finals.length === 1 && uniq.length === 2 && uniq.some((r) => r.status !== 'final')) { final.push(finals[0]); continue; }
    conflicts.push({ code: g[0].code, date: g[0].collectedDate, values: uniq.map((r) => r.display) });
    for (const r of uniq) final.push({ ...r, conflict: true });
  }

  const undated = final.filter((r) => !r.collectedDate).length;
  if (undated) warnings.push(`${undated} resultado(s) sem data de coleta identificada: confirme a data.`);
  if (conflicts.length) warnings.push(`${conflicts.length} exame(s) com valores divergentes para a mesma data: conferir.`);
  if (final.some((r) => r.status !== 'final')) warnings.push('Há resultados parciais ou preliminares.');

  const dates = Array.from(new Set(final.map((r) => r.collectedDate).filter(Boolean) as string[])).sort();
  return { results: final, conflicts, undated, dates, cleanText: text0, warnings };
}

function parseSegment(def: LabDef, seg: string, fseg: string, ctx: Ctx): Omit<ParsedLab, 'name' | 'status' | 'line'>[] {
  // Remove parênteses com letras logo após o nome (ex.: "(CKD-EPI 2021)", "(g/dL)")
  let work = fseg;
  work = work.replace(/^\s*\([^)]*[A-Z][^)]*\)/, (m) => ' '.repeat(m.length));
  // Apaga datas (tratadas como histórico)
  const dateRe = new RegExp(DATE_RE.source, 'g');
  const datesInSeg: { iso: ISODate; idx: number; end: number }[] = [];
  work = work.replace(dateRe, (m, d1, m1, y1, _h, _mi, off: number) => {
    const iso = parseBRDate(`${d1}/${m1}/${y1}`);
    if (iso) datesInSeg.push({ iso, idx: off, end: off + m.length });
    return ' '.repeat(m.length);
  });

  // Corte na referência
  let refIdx = work.search(/\b(VR|V\.R\.|VALOR(ES)? DE REFER|REFERENCIA|REF\b|REF\.|INTERVALO DE REFER|ADULTOS?|HOMENS?|MULHERES?|ANTERIOR(ES)?|RESULTADO ANTERIOR|ATE|INFERIOR A|SUPERIOR A|MENOR QUE|MAIOR QUE)/);
  // Faixa de referência sem rótulo ("13,5 a 17,5") após o primeiro número
  const firstNum = work.search(/\d/);
  if (firstNum >= 0 && !ctx.columnDates) {
    const afterFirst = work.slice(firstNum).replace(/^[<>≤≥]?\d+(?:[.,]\d+)*/, (m) => ' '.repeat(m.length));
    const rm = afterFirst.match(/\d+(?:[.,]\d+)*\s*(?:A|-|–)\s*\d+(?:[.,]\d+)*/);
    if (rm && rm.index !== undefined) {
      const abs = firstNum + rm.index;
      if (refIdx < 0 || abs < refIdx) refIdx = abs;
    }
  }
  const head = refIdx >= 0 ? work.slice(0, refIdx) : work;
  const tail = refIdx >= 0 ? seg.slice(refIdx) : '';
  const ftail = refIdx >= 0 ? work.slice(refIdx) : '';

  // Números do cabeçalho (valor e possivelmente absoluto/percentual)
  const nums: { n: ParsedNumber; idx: number; end: number; pct: boolean }[] = [];
  const re = /([<>≤≥]=?\s*)?\d+(?:[.,]\d+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(head))) {
    const n = parseBRNumber(m[0]);
    if (!n) continue;
    const after = head.slice(m.index + m[0].length, m.index + m[0].length + 4);
    // ignora expoentes de unidade (10³, 10^3, x10)
    if (/^\s*[³^]/.test(after) || /X\s*$/.test(head.slice(Math.max(0, m.index - 2), m.index))) continue;
    if (/^10$/.test(m[0]) && /^\s*(\^|³|E3|\*\*)/.test(after)) continue;
    // sinal negativo colado ao número ("BE -2,0"): não confundir com separador "BE - 2,0" nem faixa "3-5"
    let idx = m.index;
    if (CAN_BE_NEGATIVE.has(def.code) && !m[1] && head[idx - 1] === '-' && (idx < 2 || /[\s:=(]/.test(head[idx - 2]))) {
      n.value = -n.value;
      n.display = `-${n.display}`;
      idx--;
    }
    nums.push({ n, idx, end: m.index + m[0].length, pct: /^\s*%/.test(after) });
    if (nums.length >= 3) break;
  }

  const base = {
    collectedDate: ctx.date,
    collectedTime: ctx.time,
    releasedAt: ctx.released,
  };

  const out: Omit<ParsedLab, 'name' | 'status' | 'line'>[] = [];

  // Tabela cumulativa: uma coluna por data
  if (ctx.columnDates && nums.length >= 2 && nums.length === ctx.columnDates.length) {
    nums.forEach((x, i) => {
      const cd = ctx.columnDates![i];
      out.push(makeResult(def, x.n, false, fseg, '', { ...base, collectedDate: cd.iso, collectedTime: cd.time }));
    });
    return out.filter(Boolean);
  }
  if (!nums.length) return out;

  const unitZone = head.slice(nums[0].end, nums[0].end + 18);
  if (def.percent) {
    const pctN = nums.find((x) => x.pct);
    const absN = nums.find((x) => !x.pct && x !== pctN);
    if (pctN) out.push(makeResult(def, pctN.n, true, fseg, tail, base));
    if (absN && (absN.n.value > 100 || pctN)) out.push(makeResult({ ...def, code: def.code + '_ABS', percent: false }, absN.n, false, fseg, '', base));
    else if (!pctN && absN) {
      const pctHint = /%/.test(head) || /%/.test(ftail.slice(0, 20));
      if (absN.n.value <= 100 && (pctHint || !/MM|UL|µL|\/L/.test(head))) out.push(makeResult(def, absN.n, true, fseg, tail, base));
      else out.push(makeResult({ ...def, code: def.code + '_ABS', percent: false }, absN.n, false, fseg, '', base));
    }
  } else {
    let n = nums[0].n;
    if (def.thousands && /MIL|10\s*[³^]|10\s*E\s*3|X\s*10|K\s*\/\s*[UM]/.test(unitZone + ' ' + fseg) && n.value < 2000) n = multiplyDisplay(n, 1000);
    // "PLAQ 258" na evolução = 258 mil
    if (def.code === 'PLAQ' && Number.isInteger(n.value) && n.value >= 10 && n.value < 1000) n = multiplyDisplay(n, 1000);
    const plaus = PLAUSIBLE[def.code];
    if (plaus && (n.value < plaus[0] || n.value > plaus[1])) return out;
    out.push(makeResult(def, n, false, fseg, tail, base));
  }

  // Histórico inline: "ANTERIOR: 11,2 (10/12/2026)" ou "10/12/2026: 11,2"
  if (/ANTERIOR/.test(fseg) && datesInSeg.length) {
    for (const d of datesInSeg) {
      const after = seg.slice(d.end, d.end + 14).match(/^\s*[:=\-–]?\s*([<>]?\d+(?:[.,]\d+)*)/);
      const before = seg.slice(Math.max(0, d.idx - 16), d.idx).match(/([<>]?\d+(?:[.,]\d+)*)\s*(?:EM|em|\(|-)?\s*$/);
      const raw = after?.[1] ?? before?.[1];
      if (!raw) continue;
      let n = parseBRNumber(raw);
      if (!n) continue;
      if (def.thousands && n.value < 2000 && /MIL/.test(fseg)) n = multiplyDisplay(n, 1000);
      if (d.iso === ctx.date) continue;
      out.push({ ...makeResult(def, n, !!def.percent && /%/.test(fseg), fseg, '', { collectedDate: d.iso }), historical: true });
    }
  }
  return out;
}

function cleanRef(t: string): string {
  let r = t.trim().slice(0, 80);
  const open = (r.match(/\(/g) ?? []).length;
  const close = (r.match(/\)/g) ?? []).length;
  if (close > open) r = r.replace(/\)+\s*$/, '');
  if (open > close) r = r.replace(/^\(\s*/, '');
  return r.trim();
}

function makeResult(
  def: LabDef,
  n: ParsedNumber,
  pct: boolean,
  fseg: string,
  tail: string,
  base: { collectedDate?: ISODate; collectedTime?: string; releasedAt?: string },
): Omit<ParsedLab, 'name' | 'status' | 'line'> {
  const ft = foldSameLength(tail);
  let refLow: number | undefined;
  let refHigh: number | undefined;
  let refText: string | undefined;
  const range = ft.match(/(\d+(?:[.,]\d+)*)\s*(?:A|-|–|ATE)\s*(\d+(?:[.,]\d+)*)/);
  if (range) {
    refLow = parseBRNumber(range[1])?.value;
    refHigh = parseBRNumber(range[2])?.value;
    refText = cleanRef(tail);
  } else {
    const upTo = ft.match(/(?:INFERIOR A|ATE|MENOR (?:QUE|DO QUE)|<\s*=?)\s*(\d+(?:[.,]\d+)*)/);
    const over = ft.match(/(?:SUPERIOR A|MAIOR (?:QUE|DO QUE)|ACIMA DE|>\s*=?)\s*(\d+(?:[.,]\d+)*)/);
    if (upTo) { refLow = 0; refHigh = parseBRNumber(upTo[1])?.value; refText = cleanRef(tail); }
    else if (over) { refLow = parseBRNumber(over[1])?.value; refText = cleanRef(tail); }
  }
  if (def.thousands && refHigh !== undefined && refHigh < 2000 && /MIL|10\s*[³^]/.test(ft + fseg)) {
    refLow = refLow !== undefined ? refLow * 1000 : undefined;
    refHigh = refHigh * 1000;
  }
  // Flags do laboratório
  let flag: ParsedLab['flag'] = '';
  const fz = fseg.replace(/\d+(?:[.,]\d+)*/, '#');
  // Só o trecho logo após o valor, antes da faixa de referência (evita ler o "A" de "13,5 A 17,5" como flag)
  const afterVal = fz.slice(fz.indexOf('#') + 1, fz.indexOf('#') + 24).split(/[(\[]|\d/)[0];
  if (/CRITIC|PANICO|ALERTA/.test(fseg)) flag = n.value >= (refHigh ?? Infinity) ? 'HH' : n.value <= (refLow ?? -Infinity) ? 'LL' : 'A';
  else if (/(^|\s)(H|↑|ALTO|\(H\)|\(\+\))(\s|$)|↑/.test(afterVal)) flag = 'H';
  else if (/(^|\s)(L|↓|BAIXO|\(L\)|\(-\))(\s|$)|↓/.test(afterVal)) flag = 'L';
  else if (/(^|\s)(\*|A)(\s|$)|\(A\)/.test(fz.slice(fz.indexOf('#') + 1, fz.indexOf('#') + 24).replace(/\d+(?:[.,]\d+)*\s*A\s*\d/g, ''))) flag = 'A';
  if (flag === 'A' && refLow !== undefined && n.value < refLow) flag = 'L';
  else if (flag === 'A' && refHigh !== undefined && n.value > refHigh) flag = 'H';

  const unit = pct ? '%' : extractUnit(afterVal) ?? def.unit;
  return {
    code: def.code,
    value: n.value,
    display: n.display,
    unit,
    refLow,
    refHigh,
    refText,
    flag,
    critical: flag === 'HH' || flag === 'LL' || /CRITIC|PANICO/.test(fseg) || undefined,
    ...base,
  };
}

function extractUnit(after: string): string | undefined {
  const m = after.match(/^\s*([A-Zµ%/³²0-9^.*]+(?:\/[A-Zµ0-9³².]+)?)/i);
  if (!m) return undefined;
  const u = m[1];
  if (/^(H|L|A|\*)$/.test(u)) return undefined;
  if (!/[A-Zµ%/]/i.test(u)) return undefined;
  const KNOWN: Record<string, string> = { 'MG/DL': 'mg/dL', 'G/DL': 'g/dL', 'MEQ/L': 'mEq/L', 'MMOL/L': 'mmol/L', 'U/L': 'U/L', 'UI/L': 'UI/L', 'NG/ML': 'ng/mL', 'PG/ML': 'pg/mL', 'MG/L': 'mg/L', 'ML/MIN': 'mL/min', 'SEG': 's', 'S': 's', 'FL': 'fL', 'PG': 'pg', 'MMHG': 'mmHg', '/MM3': '/mm³', '/MM³': '/mm³', '/UL': '/µL', '/µL': '/µL' };
  return KNOWN[u.toUpperCase()] ?? u;
}
