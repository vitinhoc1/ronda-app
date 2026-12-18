// Correção depois do OCR, usando o que o app já sabe (catálogo de exames, medicamentos, vias).
// Só para texto vindo de imagem/PDF escaneado. Toda correção é listada para conferência.
import { LAB_DEFS, LAB_BY_CODE } from './labs/catalog';
import type { ParsedLab } from './labs/parse';

const deaccent = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Medicamentos e termos frequentes na enfermaria cirúrgica (sem acento, maiúsculas). */
const DRUGS = `ACICLOVIR ALBUMINA AMICACINA AMIODARONA AMOXICILINA AMPICILINA ANLODIPINO ATENOLOL AZITROMICINA
BROMOPRIDA BUSCOPAN BUTILBROMETO CAPTOPRIL CARVEDILOL CEFALEXINA CEFALOTINA CEFAZOLINA CEFEPIME CEFOXITINA
CEFTAZIDIMA CEFTRIAXONA CEFUROXIMA CETOPROFENO CIPROFLOXACINO CLARITROMICINA CLINDAMICINA CLONAZEPAM CLONIDINA
CLOPIDOGREL CLORETO CODEINA DEXAMETASONA DEXCLORFENIRAMINA DIAZEPAM DIMENIDRINATO DIPIRONA DOBUTAMINA DOMPERIDONA
ENOXAPARINA ERTAPENEM ESCOPOLAMINA ESPIRONOLACTONA FENITOINA FENTANIL FITOMENADIONA FLUCONAZOL FUROSEMIDA
GENTAMICINA GLICOSE GLUCONATO HALOPERIDOL HEPARINA HIDRALAZINA HIDROCLOROTIAZIDA HIDROCORTISONA INSULINA
IMIPENEM LACTULOSE LEVOFLOXACINO LIDOCAINA LINEZOLIDA LOSARTANA MEROPENEM METADONA METFORMINA METILPREDNISOLONA
METOCLOPRAMIDA METOPROLOL METRONIDAZOL MIDAZOLAM MORFINA NALBUFINA NORADRENALINA NOREPINEFRINA OCTREOTIDE
OMEPRAZOL ONDANSETRONA OXACILINA PANTOPRAZOL PARACETAMOL PIPERACILINA POLIMIXINA POTASSIO PREDNISONA PROPOFOL
RANITIDINA RINGER SIMETICONA SINVASTATINA SULFAMETOXAZOL TAZOBACTAM TEICOPLANINA TENOXICAM TIGECICLINA TRAMADOL
TRIMETOPRIMA VANCOMICINA VASOPRESSINA BICARBONATO SORO FISIOLOGICO GLICOSADO LACTATO MANITOL OCITOCINA`;

const TERMS = `ENDOVENOSO ENDOVENOSA INTRAVENOSO INTRAVENOSA SUBCUTANEO SUBCUTANEA INTRAMUSCULAR SUBLINGUAL
COMPRIMIDO COMPRIMIDOS AMPOLA AMPOLAS FRASCO SOLUCAO SUSPENSAO HORARIO HORARIOS CONTINUO DILUIR INFUNDIR
RESULTADO RESULTADOS REFERENCIA VALORES MATERIAL METODO COLETA LIBERADO LIBERACAO HEMOGRAMA BIOQUIMICA
COAGULOGRAMA GASOMETRIA ARTERIAL VENOSA URINA SANGUE SERICO SORO`;

let dict: Map<string, string> | undefined;
/** Dicionário: chave normalizada (sem acento, maiúsculas) → forma correta. */
export function ocrDictionary(extra: string[] = []): Map<string, string> {
  if (!dict) {
    dict = new Map();
    const add = (w: string) => { const k = deaccent(w).toUpperCase(); if (k.length >= 5 && /^[A-Z]+$/.test(k)) dict!.set(k, k); };
    for (const d of LAB_DEFS) {
      for (const p of d.patterns) for (const m of p.source.match(/[A-Z]{5,}/g) ?? []) add(m);
      for (const w of deaccent(d.label).split(/[^A-Za-z]+/)) add(w);
    }
    for (const w of (DRUGS + ' ' + TERMS).split(/\s+/)) add(w);
  }
  if (!extra.length) return dict;
  const m = new Map(dict);
  for (const w of extra) { const k = deaccent(w).toUpperCase(); if (k.length >= 5 && /^[A-Z]+$/.test(k)) m.set(k, k); }
  return m;
}

/** Distância de Damerau-Levenshtein (transposição conta 1), com limite. */
export function damerau(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** Pares de letras que o OCR confunde. */
const SIMILAR = new Set(['IL', 'IT', 'IJ', 'LT', 'OD', 'OQ', 'OC', 'CG', 'CE', 'EF', 'FP', 'HN', 'NM', 'UV', 'VY', 'BR', 'BE', 'RK', 'SG', 'UO', 'NU'].flatMap((p) => [p, p[1] + p[0]]));
/** Distância ponderada para erros típicos de OCR (ver fixWord). */
export function ocrDistance(a: string, b: string, max = 2): number {
  const n = a.length, m = b.length;
  let prev = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j * 2;
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i * 2;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const x = a[i - 1], y = b[j - 1];
      const sub = x === y ? 0 : SIMILAR.has(x + y) ? 0.4 : 1;
      cur[j] = Math.min(prev[j] + 2, cur[j - 1] + 2, prev[j - 1] + sub);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return Infinity;
    prev = cur;
  }
  return prev[m];
}

/** Letras que o OCR troca por números/símbolos dentro de palavras. */
const ALPHA_CONF: Record<string, string> = { '0': 'O', '1': 'I', '|': 'I', '5': 'S', '8': 'B', '!': 'I' };
/** Dentro de números: letras que são dígitos lidos errado. */
const NUM_CONF: Record<string, string> = { O: '0', o: '0', l: '1', I: '1', i: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };

function keepCase(orig: string, fixed: string): string {
  const letters = orig.replace(/[^\p{L}]/gu, '');
  const up = letters.replace(/[^\p{Lu}]/gu, '').length;
  if (up >= letters.length * 0.6 && up > 1) return fixed.toUpperCase();
  if (orig[0] === orig[0].toUpperCase()) return fixed[0].toUpperCase() + fixed.slice(1).toLowerCase();
  return fixed.toLowerCase();
}

export interface OcrFix { from: string; to: string; why: 'dicionário' | 'número' }

/** Corrige uma palavra pelo dicionário; undefined = não mexe. */
export function fixWord(w: string, d = ocrDictionary()): string | undefined {
  if (w.length < 5) return undefined;
  const plain = deaccent(w).toUpperCase();
  if (d.has(plain)) return undefined; // já está certo (acento original é mantido)
  // trocas típicas de OCR dentro da palavra (l/1/I, 0/O…): "CREATlNlNA", "P0TASSIO"
  const conf = plain.replace(/[015|8!]/g, (c) => ALPHA_CONF[c] ?? c).replace(/L/g, 'L');
  if (!/^[A-Z]+$/.test(conf)) return undefined;
  if (d.has(conf)) return keepCase(w, d.get(conf)!);
  // l minúsculo lido no lugar de I
  const lI = deaccent(w).replace(/l/g, 'I').toUpperCase();
  if (lI !== plain && d.has(lI)) return keepCase(w, d.get(lI)!);
  // distância "de OCR": só trocas de letra (sem letra a mais/a menos, que mudaria plural e outras palavras);
  // troca entre letras parecidas custa 0,4, outras 1. Palavras curtas só aceitam trocas parecidas (CLARO não vira CLORO).
  const max = conf.length >= 9 ? 1.6 : 0.8;
  let best: string | undefined, bestD = Infinity, ties = 0;
  for (const k of d.keys()) {
    if (k.length !== conf.length) continue;
    const dist = ocrDistance(conf, k, max);
    if (dist < bestD - 1e-9) { bestD = dist; best = k; ties = 0; } else if (Math.abs(dist - bestD) < 1e-9) ties++;
  }
  if (!best || bestD > max || ties) return undefined;
  return keepCase(w, best);
}

/** Corrige um token que deveria ser número: "1O,5" → "10,5", "l2" → "12", "4,S" → "4,5". */
export function fixNumber(tok: string): string | undefined {
  if (!/\d/.test(tok) || !/[OolIi|SsBZz]/.test(tok)) return undefined;
  const ch = [...tok];
  const isDig = (i: number) => i >= 0 && i < ch.length && /\d/.test(ch[i]);
  const digitish = (i: number, dir: -1 | 1) => isDig(i) || (i >= 0 && i < ch.length && /[.,]/.test(ch[i]) && isDig(i + dir));
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    if (!(c in NUM_CONF)) continue;
    const left = digitish(i - 1, -1), right = digitish(i + 1, 1);
    const end = i === ch.length - 1, start = i === 0;
    if (start && ch.length <= 2) continue; // "O2", "B6": é texto
    const weak = /[SsBZzi]/.test(c); // letras que também são comuns no texto: exigem dígito à esquerda
    if (weak ? left && (right || end) : left || (right && (start || isDig(i - 1)))) ch[i] = NUM_CONF[c];
  }
  const out = ch.join('');
  return out !== tok && /^\d+(?:[.,]\d+)*$/.test(out) ? out : undefined;
}

/**
 * Corrige o texto do OCR: números com letras trocadas e palavras do dicionário médico.
 * `extra`: palavras do usuário (glossário próprio) que também valem como corretas.
 */
export function fixOcrText(text: string, extra: string[] = []): { text: string; fixes: OcrFix[] } {
  const d = ocrDictionary(extra);
  const fixes: OcrFix[] = [];
  // símbolos que o OCR gruda nas letras ("C€ reativa", "Na®"): não existem nos documentos clínicos
  const clean = text.replace(/([\p{L}])[€£¢©®™¥§]+/gu, (m, l: string) => { fixes.push({ from: m, to: l, why: 'dicionário' }); return l; });
  const out = clean.replace(/[\p{L}\d|!]+(?:[.,][\p{L}\d|!]+)*/gu, (tok) => {
    const n = fixNumber(tok);
    if (n) { fixes.push({ from: tok, to: n, why: 'número' }); return n; }
    if (/\d/.test(tok) && !/[A-Za-z]{3,}/.test(tok)) return tok;
    // palavra (pode estar grudada a pontuação interna, ex.: "CREATlNlNA:")
    return tok.replace(/[\p{L}\d|!]{5,}/gu, (w) => {
      if (/^\d+$/.test(w)) return w;
      const f = fixWord(w, d);
      if (f && f !== w) { fixes.push({ from: w, to: f, why: 'dicionário' }); return f; }
      return w;
    });
  });
  return { text: out, fixes };
}

/** Faixa em que um resultado é fisiologicamente possível (fora dela, quase certamente erro de leitura). */
const PLAUSIBLE: Record<string, [number, number]> = {
  HB: [2, 25], HT: [6, 75], LEUCO: [100, 300_000], PLAQ: [1000, 2_500_000], CREAT: [0.1, 25], URE: [2, 500],
  K: [1, 10], NA: [95, 190], MG: [0.3, 8], CA: [3, 20], CAI: [0.3, 3], P: [0.3, 20], CL: [60, 150], PCR: [0, 80],
  BT: [0, 60], BD: [0, 50], BI: [0, 40], RNI: [0.5, 15], TP: [5, 200], TTPA: [10, 250], ALB: [0.5, 7], LACT: [0.1, 30],
  GLIC: [10, 1500], PH: [6.5, 8], TGO: [1, 20_000], TGP: [1, 20_000], FA: [5, 5000], GGT: [1, 5000], AMIL: [1, 20_000], LIP: [1, 50_000],
  BAST: [0, 80], SEG: [0, 100], LINF: [0, 100], MONO: [0, 60], EOS: [0, 60], BASO: [0, 20],
};

/**
 * Valor fora do possível: provavelmente vírgula perdida ou dígito trocado ("HB 95" → 9,5).
 * Devolve a explicação e a sugestão, para marcar como duvidoso (nunca corrige sozinho).
 */
export function implausible(code: string, value: number | null | undefined): { msg: string; suggest?: number } | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) return undefined;
  const r = PLAUSIBLE[code.replace('_ABS', '')];
  if (!r || (value >= r[0] && value <= r[1])) return undefined;
  const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  for (const f of [10, 100, 1000, 0.1, 0.01]) {
    const v = Math.round(value / f * 1000) / 1000;
    if (v >= r[0] && v <= r[1]) {
      const def = LAB_BY_CODE.get(code.replace('_ABS', ''));
      // escolhe a sugestão dentro da referência quando possível
      return { msg: `${code} ${fmt(value)} fora do possível — seria ${fmt(v)}?${def?.unit ? ' ' + def.unit : ''}`, suggest: v };
    }
  }
  return { msg: `${code} ${fmt(value)} fora do possível — confira no documento` };
}

/** Marca resultados implausíveis (campo `doubt`). */
export function flagImplausible<T extends Pick<ParsedLab, 'code' | 'value'>>(list: T[]): (T & { doubt?: string })[] {
  return list.map((p) => {
    const x = implausible(p.code, p.value);
    return x ? { ...p, doubt: x.msg } : p;
  });
}

/** O trecho contém alguma palavra de confiança baixa? (para destacar a linha na conferência) */
export function hasLowConf(line: string, low: { text: string }[]): boolean {
  if (!low.length || !line) return false;
  const words = new Set(line.toUpperCase().split(/[^\p{L}\d,.]+/u).filter((w) => w.length > 1));
  return low.some((w) => words.has(w.text.toUpperCase().replace(/[^\p{L}\d,.]+/gu, '')));
}

/**
 * Aprendizado: pares "OCR leu X → era Y" guardados (cifrados) com contagem. Uma troca vista
 * ao menos `min` vezes vira regra automática.
 */
export interface LearnedPair { from: string; to: string; n: number; at: string }
export function addPairs(list: LearnedPair[] = [], pairs: { from: string; to: string }[], now = new Date().toISOString()): LearnedPair[] {
  const out = list.map((p) => ({ ...p }));
  for (const { from, to } of pairs) {
    if (!from || !to || from === to) continue;
    const ex = out.find((p) => p.from.toUpperCase() === from.toUpperCase() && p.to.toUpperCase() === to.toUpperCase());
    if (ex) { ex.n++; ex.at = now; } else out.push({ from, to, n: 1, at: now });
  }
  return out.sort((a, b) => b.n - a.n).slice(0, 500);
}
export function activeRules(list: LearnedPair[] = [], min = 2): { from: string; to: string }[] {
  return list.filter((p) => p.n >= min).map(({ from, to }) => ({ from, to }));
}
