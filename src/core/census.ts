// Censo da enfermaria (planilha com uma linha por paciente) → prontuário do Ronda.
// Colunas típicas: IDENTIFICAÇÃO | CASO | ANTECEDENTES | EXAMES | DIETA/ANALGESIA/ATB/CONTROLES | CONDUTA.
// Nada é inventado: cada coluna vai para o campo correspondente, como está escrita.
import type { ISODate, PrescriptionCategory, PrescriptionItem, PrescriptionKind, VitalSigns } from './types';
import { foldSameLength } from './labs/parse';
import { parseLabText } from './labs/parse';
import { splitSections, type ParsedRecord, type SectionKey } from './prontuario';
import { parseBRDate, shortDateYear, todayISO } from './util';
import { abbrevsOf, lookup, type Abbrev } from './abbrev';

export type CensusRole = 'ident' | 'caso' | 'antecedentes' | 'exames' | 'prescricao' | 'conduta';

export const CENSUS_ROLE_LABEL: Record<CensusRole, string> = {
  ident: 'Identificação',
  caso: 'Caso',
  antecedentes: 'Antecedentes',
  exames: 'Exames',
  prescricao: 'Dieta | analgesia | ATB | controles',
  conduta: 'Conduta',
};

const ROLE_RE: [CensusRole, RegExp][] = [
  ['ident', /IDENTIFICA|^PACIENTES?$|^LEITOS?$|^NOME$/],
  ['caso', /^CASO|HIST[OÓ]RIA|HPMA|RESUMO|EVOLU/],
  ['antecedentes', /ANTECED|COMORBID/],
  ['exames', /^EXAMES?|LABORAT/],
  ['prescricao', /DIETA|ANALGESIA|\bATB\b|PRESCRI|CONTROLES|D[EÉ]BITO/],
  ['conduta', /CONDUTA|^PLANO|PEND[EÊ]NCIA/],
];
const DEFAULT_ORDER: CensusRole[] = ['ident', 'caso', 'antecedentes', 'exames', 'prescricao', 'conduta'];

export interface CensusRow {
  cells: Partial<Record<CensusRole, string>>;
  /** Faixa de setor da planilha ("C2"), quando houver. */
  sector?: string;
  /** Nome lido na identificação (para escolher o paciente). */
  name?: string;
  bed?: string;
}

const fold = (s: string) => foldSameLength(s.toUpperCase());

function roleOf(cell: string): CensusRole | undefined {
  const f = fold(cell.replace(/\s+/g, ' ').trim());
  if (!f || f.length > 60) return undefined;
  return ROLE_RE.find(([, re]) => re.test(f))?.[0];
}

/** Linha de cabeçalho: ao menos 3 células reconhecidas e nenhuma longa. */
function headerRoles(row: string[]): (CensusRole | undefined)[] | undefined {
  const roles = row.map(roleOf);
  if (roles.filter(Boolean).length < 3 || row.some((c) => c.trim().length > 60)) return undefined;
  return fillRoles(roles);
}

/**
 * Título de coluna que o OCR não leu (célula vazia ou ilegível, ex.: "EXAMES" em letra pequena):
 * a coluna recebe o papel que falta, na ordem padrão do censo, em vez de ser descartada.
 */
export function fillRoles(roles: (CensusRole | undefined)[]): (CensusRole | undefined)[] {
  const used = new Set(roles.filter(Boolean));
  const missing = DEFAULT_ORDER.filter((r) => !used.has(r));
  const empty = roles.map((r, i) => (r ? -1 : i)).filter((i) => i >= 0);
  if (!missing.length || !empty.length) return roles;
  const out = [...roles];
  if (roles.length === DEFAULT_ORDER.length) {
    // mesma quantidade de colunas do modelo: vale a posição
    for (const i of empty) if (!used.has(DEFAULT_ORDER[i])) { out[i] = DEFAULT_ORDER[i]; used.add(DEFAULT_ORDER[i]); }
    return out;
  }
  if (empty.length === missing.length) empty.forEach((i, k) => { out[i] = missing[k]; });
  return out;
}

/**
 * Linhas da tabela (células já separadas) → pacientes. Usa a linha de cabeçalho para saber
 * qual coluna é qual; sem cabeçalho, aceita a ordem padrão de 6 colunas.
 */
export function censusRows(table: string[][]): CensusRow[] {
  let roles: (CensusRole | undefined)[] | undefined;
  for (const r of table) { const h = headerRoles(r); if (h) { roles = h; break; } }
  const out: CensusRow[] = [];
  let sector: string | undefined;
  for (const r of table) {
    const cells = r.map((c) => c.trim());
    if (headerRoles(cells)) continue;
    const filled = cells.filter(Boolean);
    if (filled.length === 0) continue;
    // Faixa do setor (uma célula curta): "C2", "ENFERMARIA 3"
    if (filled.length === 1 && filled[0].length <= 30 && !/\n/.test(filled[0])) { sector = filled[0]; for (const p of out) if (!p.sector) p.sector = sector; continue; }
    const rr = roles ?? (cells.length === DEFAULT_ORDER.length ? DEFAULT_ORDER : undefined);
    if (!rr) continue;
    const row: CensusRow = { cells: {} };
    cells.forEach((c, i) => {
      const k = rr[i];
      if (k && c) row.cells[k] = row.cells[k] ? `${row.cells[k]}\n${c}` : c;
    });
    if (!row.cells.ident) continue;
    const id = parseCensusIdent(row.cells.ident);
    row.name = id.name;
    row.bed = id.bed;
    out.push(row);
  }
  return out;
}

/** Texto colado de planilha (Google Planilhas / Excel): células separadas por tabulação, com aspas nas que têm várias linhas. */
export function parseTSV(text: string): string[][] | undefined {
  if (!text.includes('\t')) return undefined;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const t = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.some((r) => r.filter((c) => c.trim()).length >= 4) ? rows : undefined;
}

// ---------- Leitura de cada coluna ----------

/** Data curta "22/11" com o ano da referência (o anterior se cair muito no futuro). */
export function shortDate(d: string, ref: ISODate = todayISO()): ISODate | undefined {
  const m = d.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return undefined;
  if (m[3] && m[3].length >= 2) return parseBRDate(`${m[1]}/${m[2]}/${m[3]}`);
  return parseBRDate(`${m[1]}/${m[2]}/${shortDateYear(+m[1], +m[2], ref)}`);
}

/** Correções de OCR em texto todo em maiúsculas: "Ill" → "III", espaços repetidos. */
export function ocrFix(s: string): string {
  return s.replace(/\b[Il1|]{2,4}\b/g, (w) => (/[l|]/.test(w) && /I/.test(w) ? w.replace(/[l1|]/g, 'I') : w)).replace(/[ \t]{2,}/g, ' ');
}

const lines = (s: string | undefined) => ocrFix(s ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim());
const compact = (s: string | undefined) => lines(s).filter(Boolean).join('\n');

/**
 * Junta as linhas quebradas pela largura da célula em itens: um item novo começa com marcador
 * ("-", ">", "•", "="), data ("08/12:") ou título ("CIRURGIAS PRÉVIAS:"); linha em branco também separa.
 * Palavra cortada sem hífen ("GASTROENTEROAN" + "ASTOMOSE") é unida se a palavra inteira aparece em outro lugar.
 */
export function reflow(text: string, vocab: Set<string> = new Set()): string[] {
  const items: string[] = [];
  let cur = '';
  let blank = true;
  for (const l of lines(text)) {
    if (!l) { blank = true; continue; }
    const f = fold(l);
    const starts = blank || !cur || /^[-–—•*>=#●▪]/.test(l) || /^(DIA\s+)?\d{1,2}\/\d{1,2}\b/.test(f) || /^[A-Z][A-Z ]{2,40}:\s*$/.test(f) || /\b(HD|DIH)\b\s*:/.test(f.slice(0, 8)) || /^PO\s+(DE|DA|DO)?\b/.test(f) || /^[A-Z]\s*-\s/.test(f);
    if (starts) { if (cur) items.push(cur); cur = l; }
    else {
      const a = cur.match(/(\S+)$/)?.[1] ?? '';
      const b = l.match(/^(\S+)/)?.[1] ?? '';
      if (/-$/.test(a) && !/\s-$/.test(cur)) cur = cur.slice(0, -1) + l;
      else if (vocab.has(fold(a + b).replace(/[^A-Z]/g, '')) && a.length >= 3 && b.length >= 2) cur += l;
      else cur += ` ${l}`;
    }
    blank = false;
  }
  if (cur) items.push(cur);
  return items;
}

function vocabOf(row: CensusRow): Set<string> {
  const v = new Set<string>();
  for (const c of Object.values(row.cells)) for (const w of fold(c ?? '').split(/[^A-Z]+/)) if (w.length >= 8) v.add(w);
  return v;
}

const stripMark = (s: string) => s.replace(/^[-–—•*>=#●▪\s]+/, '').trim();

export interface CensusIdent { bed?: string; name?: string; age?: number; dih?: string; admitDate?: ISODate; hd?: string; extra?: string }

/** Coluna IDENTIFICAÇÃO: leito, nome, idade, DIH e HD. */
export function parseCensusIdent(text: string, ref?: ISODate): CensusIdent {
  const ls = lines(text).filter(Boolean);
  const out: CensusIdent = {};
  const extra: string[] = [];
  let i = 0;
  for (; i < ls.length; i++) {
    const l = ls[i];
    const f = fold(l);
    if (/^#?\s*(HD|H\.D\.|HIPOTESES?|DIAGNOSTICOS?)\b/.test(f)) break;
    const dih = f.match(/^(?:[^A-Z0-9\s]{1,2}|[A-Z]\s)?\s*D\.?I\.?H\.?\s*:?\s*(.*)$/); // OCR lê "#" como "H"
    if (dih) {
      const parts = [l.slice(l.length - dih[1].length)];
      while (i + 1 < ls.length && /^[\d/\s\-–,;E]+$/.test(fold(ls[i + 1])) && /\d\/\d/.test(ls[i + 1])) parts.push(ls[++i]);
      out.dih = parts.join(' ').replace(/\s+/g, ' ').trim();
      const first = out.dih.match(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/)?.[0];
      out.admitDate = first ? shortDate(first, ref) : undefined;
      continue;
    }
    if (!out.bed && /^(LEITO\s*:?\s*)?[0-9]{1,4}\s*-?\s*[A-Z]{0,3}(\s*-?\s*[A-Z0-9]{1,3})?$/.test(f) && /\d/.test(f) && !/^\d{1,3}\s*(ANOS)?$/.test(f)) { out.bed = l.replace(/^LEITO\s*:?\s*/i, ''); continue; }
    const age = f.match(/^(?:IDADE\s*:?\s*)?(\d{1,3})\s*(ANOS|A)?$/);
    if (out.age === undefined && age && +age[1] <= 120) { out.age = +age[1]; continue; }
    if (!out.name && /^[A-ZÀ-Ýa-zà-ÿ' .]{5,80}$/.test(l) && l.trim().split(/\s+/).length >= 2) { out.name = l.replace(/\s+/g, ' ').trim(); continue; }
    extra.push(l);
  }
  if (i < ls.length) {
    const body = ls.slice(i).join('\n').replace(/^#?\s*(HD|H\.D\.|HIP[OÓ]TESES? DIAGN[OÓ]STICAS?|DIAGN[OÓ]STICOS?)\s*:?\s*/i, '');
    out.hd = body.trim();
  }
  if (extra.length) out.extra = extra.join('\n');
  return out;
}

export const ATB_NAMES = /\b(PENICILIN\w*|BENZETACIL|CEFALEXIN\w*|CEFADROXIL|CEFTAROLIN\w*|NORFLOX\w*|OFLOX\w*|ERITROMICIN\w*|TOBRAMICIN\w*|ESTREPTOMICIN\w*|RIFAMPICIN\w*|ISONIAZID\w*|VORICONAZ\w*|ITRACONAZ\w*|ISAVUCONAZ\w*|SECNIDAZOL|TINIDAZOL|CLORANFENICOL|VANCO\w*|MERO\w*|MEROPENEM|IMIPENEM|ERTAPENEM|CEFTRIAX\w*|CEFTRIAXONA|CEFEPIM\w*|CEFAZOLIN\w*|CEFALOTIN\w*|CEFUROX\w*|CEFTAZ\w*|CEFOXITIN\w*|PIPE\w*|TAZO\w*|TAZOCIN|METRO\w*|METRONIDAZOL|CIPRO\w*|LEVOFLOX\w*|MOXIFLOX\w*|AMICA\w*|GENTA\w*|AMPI\w*|AMOX\w*|OXACILIN\w*|CLINDA\w*|TEICO\w*|LINEZOL\w*|POLIMIX\w*|DAPTO\w*|TIGECIC\w*|AZITRO\w*|CLARITRO\w*|SMX|BACTRIM|SULFAMET\w*|FLUCONAZ\w*|MICAFUNG\w*|ANIDULAF\w*|CASPOFUNG\w*|ANFO\w*|ANFOTERICINA|ACICLOVIR|GANCICLOVIR|DOXICIC\w*|NITROFUR\w*|FOSFOMIC\w*|COLISTIN\w*|CEFTOLOZANE|CEFTAZIDIMA|AZTREONAM)\b/;

export interface CensusAtb { drug: string; day?: number; planned?: number; text: string }

/** Coluna DIETA | ANALGESIA | ATB | CONTROLES: antibióticos ("VANCO D10/10") separados do resumo da prescrição. */
/** Primeira palavra é sigla de uma categoria do glossário (embutido + ensinado pela equipe)? */
function startsWithAbbrev(f: string, keys: string[]): boolean {
  const w = f.match(/^[A-Z0-9]+/)?.[0];
  return !!w && keys.includes(w);
}

/** Item da prescrição resumida do censo (sem id: criado ao salvar). */
export type CensusPrescItem = Omit<PrescriptionItem, 'id'>;

const DIET = /^(GERAL|LIVRE|BRANDA|PASTOSA|LIQUIDA|LIQUIDA PASTOSA|LIQUIDA COMPLETA|LIQUIDA RESTRITA|LEVE|HIPOSSODICA|HIPOGLICIDICA|DIABETICA|ZERO|JEJUM|DIETA|NPT|NPP|NUTRICAO|SNE|SNG ABERTA|SUPLEMENTO|WHEY|DVO|VO)\b/;
const CARE = /^(FISIO|CURATIVO|MUDANCA DE DECUBITO|MUDAR DECUBITO|DEAMBUL|CABECEIRA|BALANCO HIDRICO|BH\b|DIURESE|HGT|DX\b|GLICEMIA CAPILAR|ISOLAMENTO|PRECAUCAO|CONTROLE|SSVV|ORIENTAR|BANHO|MEIAS|COMPRESSOR|INCENTIVADOR|ESPIROMETRIA|OXIGENIO|O2\b|CATETER DE O2|DECUBITO)/;
const HYDRA = /^(SF|SG|SGF|SORO|RINGER|RL\b|HV\b|HIDRATACAO|SOLUCAO FISIOLOGICA|SOLUCAO GLICOSADA)/;
const FREQ = /\b(\d{1,2}\s?\/\s?\d{1,2}\s?H|\d\s?X\s?\/?\s?(?:D|DIA)\b|\d\s?X\s?AO\s?DIA|SN|S\/N|SE NECESSARIO|ACM|CONTINUO|DOSE UNICA|MANHA|NOITE|A NOITE)\b/;
const DOSE = /\b(\d+(?:[.,]\d+)?\s?(?:MG|G|GR|ML|UI|MCG|GTS|GOTAS|CP|CPS|AMP|MEQ)\b|PLENO|PLENA|1\/2 CP|DOBRO)/;
const VITAL_START = /^(FC|PA|PAS|PAD|PAM|FR|SAT|SATO2|SPO2|TAX|TEMP|T\b|TAX\.|DX|HGT|GLIC|DIURESE)\b/;

/** Linha de sinal vital do censo: "FC ATÉ 105", "PA ATÉ 170X100", "TAX 38,2", "SAT 90%". */
export function parseCensusVitals(ls: string[]): VitalSigns | undefined {
  const v: VitalSigns = {};
  for (const l of ls) {
    const f = fold(l);
    const pre = (m: string | undefined) => (m && /ATE|MAX|PICO/.test(m) ? 'até ' : m && /MIN/.test(m) ? 'mín. ' : '');
    const q = '\\s*:?\\s*(ATE|MAX\\.?|MAXIMA|PICO|MIN\\.?|MINIMA)?\\s*:?\\s*';
    let m: RegExpMatchArray | null;
    if ((m = f.match(new RegExp('\\bFC' + q + '(\\d{2,3})')))) v.fc = pre(m[1]) + m[2];
    if ((m = f.match(new RegExp('\\bFR' + q + '(\\d{1,2})')))) v.fr = pre(m[1]) + m[2];
    if ((m = f.match(new RegExp('\\bPA' + q + '(\\d{2,3})\\s*[X/]\\s*(\\d{2,3})')))) { v.pas = pre(m[1]) + m[2]; v.pad = pre(m[1]) + m[3]; }
    else if ((m = f.match(new RegExp('\\bPAS' + q + '(\\d{2,3})')))) v.pas = pre(m[1]) + m[2];
    if ((m = f.match(new RegExp('\\bPAM' + q + '(\\d{2,3})')))) v.pam = pre(m[1]) + m[2];
    if ((m = f.match(new RegExp('\\b(?:SAT|SATO2|SPO2)' + q + '(\\d{2,3})')))) v.sat = pre(m[1]) + m[2];
    if ((m = f.match(new RegExp('\\b(?:TAX|TEMP|T)' + q + '(\\d{2}(?:[.,]\\d)?)')))) v.temp = pre(m[1]) + m[2].replace('.', ',');
    if ((m = f.match(new RegExp('\\b(?:DX|HGT|GLIC)' + q + '(\\d{2,3})')))) v.glic = pre(m[1]) + m[2];
  }
  return Object.keys(v).length ? v : undefined;
}

/** Item resumido ("ENALAPRIL 10 2X/D", "VANCO D10/10", "DIP") → item de prescrição, sem inventar dose ou horário. */
export function censusPrescItem(line: string, abbrev: Abbrev[] = [], atbKeys: string[] = []): CensusPrescItem {
  const f = fold(line);
  const atbM = f.match(/\bD\s?(\d{1,2})(?:\s*(?:\/|DE)\s*(\d{1,2}))?\b/);
  const isAtb = ATB_NAMES.test(f) || startsWithAbbrev(f, atbKeys);
  const freq = f.match(FREQ)?.[1];
  const dose = f.match(DOSE)?.[1];
  const category: PrescriptionCategory = DIET.test(f) ? 'dieta' : HYDRA.test(f) ? 'hidratacao' : CARE.test(f) ? 'cuidado' : 'medicamento';
  // nome para comparar com outros dias: a sigla do glossário vira o nome por extenso (DIP → DIPIRONA)
  const first = f.match(/^[A-Z0-9]+/)?.[0] ?? '';
  const g = first ? lookup(first, abbrev) : undefined;
  const expand = g && (g.cat === 'med' || g.cat === 'atb') ? foldSameLength(g.meaning.split(/[(/,;]/)[0].trim().toUpperCase()) : undefined;
  const base = f.replace(isAtb && atbM ? atbM[0] : '', ' ').replace(FREQ, ' ').replace(DOSE, ' ').replace(/\b\d+(?:[.,]\d+)?\b/g, ' ').replace(/\s+/g, ' ').trim();
  const name = expand && first === base.split(' ')[0] ? [expand, ...base.split(' ').slice(1)].join(' ') : base || f;
  const kind: PrescriptionKind = category === 'cuidado' || category === 'dieta' ? 'cuidado' : freq && /^(SN|S\/N|SE NECESSARIO)$/.test(freq) ? 'sn' : freq === 'ACM' ? 'acm' : freq === 'CONTINUO' ? 'continuo' : 'horario';
  return {
    text: line.trim().toUpperCase(),
    name,
    kind,
    category,
    frequency: freq && kind === 'horario' ? freq.replace(/\s+/g, '') : undefined,
    dose: dose && category === 'medicamento' ? dose : undefined,
    atbDay: isAtb && atbM ? `D${atbM[1]}${atbM[2] ? `/${atbM[2]}` : ''}` : undefined,
  };
}

/**
 * Coluna DIETA | ANALGESIA | ATB | CONTROLES | DÉBITO: é a prescrição resumida do paciente.
 * Antibióticos ("VANCO D10/10") também vão para a antibioticoterapia; o bloco "SSVV:" traz o
 * sinal vital alterado ("FC ATÉ 105"), que fica separado da prescrição.
 */
export function parseCensusPrescription(text: string | undefined, abbrev: Abbrev[] = []): { atb: CensusAtb[]; summary: string; items: CensusPrescItem[]; vitals?: VitalSigns; vitalsText: string } {
  const atbKeys = abbrevsOf('atb', abbrev).filter((k) => k !== 'ATB');
  const atb: CensusAtb[] = [];
  const rest: string[] = [];
  const items: CensusPrescItem[] = [];
  const vit: string[] = [];
  let inVitals = false;
  for (const raw of lines(text)) {
    if (!raw) continue;
    const l = stripMark(raw);
    const f = fold(l);
    // "SSVV:" / "SINAIS VITAIS:" abre o bloco do sinal vital alterado (pode vir na mesma linha)
    const hv = f.match(/^(SSVV|SINAIS VITAIS|SV|DADOS VITAIS)\b\s*:?\s*(.*)$/);
    if (hv) { inVitals = true; if (hv[2].trim()) vit.push(l.slice(l.length - hv[2].length).trim()); continue; }
    if (inVitals || (VITAL_START.test(f) && /\d/.test(f) && !/\b\d+\s?X\s?\/?\s?D/.test(f))) {
      if (VITAL_START.test(f) || inVitals) { vit.push(l); inVitals = true; continue; }
    }
    const d = f.match(/^(.{2,40}?)\s+D\s?(\d{1,2})(?:\s*(?:\/|DE)\s*(\d{1,2}))?\b/);
    if ((d && (ATB_NAMES.test(d[1]) || startsWithAbbrev(d[1], atbKeys))) || ((ATB_NAMES.test(f) || startsWithAbbrev(f, atbKeys)) && !/^ATB\s*:?\s*$/.test(f))) {
      const drug = (d ? l.slice(0, d[1].length) : l.replace(/\s+D\s?\d.*$/i, '')).replace(/^ATB\s*:?\s*/i, '').trim();
      atb.push({ drug, day: d ? +d[2] : undefined, planned: d?.[3] ? +d[3] : undefined, text: l });
    }
    if (/^(DIETA|ANALGESIA|ATB|CONTROLES?|DEBITOS?)\s*:?\s*$/.test(f)) continue; // só o título
    rest.push(l);
    items.push(censusPrescItem(l.replace(/^(DIETA|ANALGESIA|ATB)\s*:\s*/i, ''), abbrev, atbKeys));
  }
  return { atb, summary: rest.join('\n'), items, vitals: parseCensusVitals(vit), vitalsText: vit.join('\n') };
}

export interface CensusExams { labs: string[]; imaging: string[]; surgeries: string[]; notes: string[]; events: { date: ISODate; label: string }[] }

const IMG_START = /^(RX|RAIO-?X|RADIOGRAFIA|TC|TCMD|TOMOGRAFIA|ANGIO\S*|USG?|ULTRA\S*|ECOGRAFIA|DOPPLER|ECO(CARDIO\S*)?|ECOTT|RM|RNM|RESSONANCIA|COLANGIO\S*|CPRE|EDA|ENDOSCOPIA|COLONOSCOPIA|RETOSSIGMOIDOSCOPIA|CINTILOGRAFIA|PET-?CT|ANATOMO\S*|HISTOPATOLOG\S*|BIOPSIA)\b/;

/** Coluna EXAMES: laboratório por data, imagem/endoscopia, cirurgias prévias e anotações (ex.: transfusão). */
export function parseCensusExams(text: string | undefined, vocab?: Set<string>, ref?: ISODate, abbrev: Abbrev[] = []): CensusExams {
  const imgKeys = abbrevsOf('imagem', abbrev);
  const out: CensusExams = { labs: [], imaging: [], surgeries: [], notes: [], events: [] };
  let section: 'cir' | 'img' | undefined;
  for (const it of reflow(text ?? '', vocab)) {
    const item = stripMark(it).replace(/^[_\s]+|[_\s]+$/g, '');
    if (!item) continue;
    const f = fold(item);
    if (/^(CIRURGIAS? PREVIAS?|ANTECEDENTES? CIRURGICOS?)\s*:?\s*$/.test(f)) { section = 'cir'; continue; }
    if (/^(EXAMES DE IMAGEM|IMAGEM|EXAMES COMPLEMENTARES|COMPLEMENTARES)\s*:?\s*$/.test(f)) { section = 'img'; continue; }
    const dm = f.match(/^(?:DIA\s+)?(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*[:\-–]?\s*/);
    const body = dm ? item.slice(dm[0].length) : item;
    const fb = fold(body);
    if (IMG_START.test(fb) || startsWithAbbrev(fb, imgKeys) || (section === 'img' && !dm)) {
      out.imaging.push(dm ? `${dm[1]} - ${body}` : item);
      continue;
    }
    if (section === 'cir' && !dm) { out.surgeries.push(item); continue; }
    if (dm && body) {
      // OCR junta sigla e valor: "K4,2" → "K 4,2"
      const lab = body.replace(/(^|[|(]\s*)(K|NA|MG|CA|CL|P|PH|HB|HT|INR|RNI|TP|PCR|URE|UREIA|CREAT|GLI|GLIC|GL|GUC|LACT)(\d)/gi, '$1$2 $3')
        // OCR: "SAT 02" (zero no lugar do O), "GUC" (LI lido como U), "PO235" (pO2 colado ao valor)
        .replace(/\bSAT\s*0\s?2\b/gi, 'SAT O2')
        // glicose: na coluna EXAMES "GLIC/GLI/GL" é do laboratório (glicemia capilar fica nos controles)
        .replace(/\b(?:GUC|GLIC|GLI|GL)\b\s*(?=\d)/g, 'GLICOSE ').replace(/\b(P[O0]2)(\d{2,3})\b/g, 'PO2 $2');
      const n = parseLabText(`${dm[1]}: ${lab}`, { refDate: ref }).results.length;
      if (n >= 2) { out.labs.push(`- ${dm[1]}: ${lab}`); section = undefined; continue; }
      const tx = fb.match(/RECEB\w*\s+(\d+\s*(?:CH|CONCENTRADOS?(?: DE HEMACIAS)?|BOLSAS?|PFC|CRIO\w*|PLAQUETAS?|CP))\b/);
      const date = shortDate(dm[1], ref);
      if (tx && date) out.events.push({ date, label: `Transfusão: ${tx[1]}` });
      out.notes.push(item);
      continue;
    }
    if (section === 'cir') { out.surgeries.push(item); continue; }
    out.notes.push(item);
  }
  return out;
}

/** Procedimentos datados no caso/HD: "16/12 PO DE AMPUTAÇÃO…" ou "PO LAPAROTOMIA … (22/11)". */
export function censusProcedures(texts: string[], vocab?: Set<string>, ref?: ISODate): { name: string; date: ISODate }[] {
  const out: { name: string; date: ISODate }[] = [];
  for (const t of texts) {
    for (const it of reflow(t, vocab).flatMap((x) => x.split(/\s*>>\s*/))) {
      const s = stripMark(it);
      const f = fold(s);
      let m = f.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*[-–:]?\s*PO\s+(?:DE\s+|DA\s+|DO\s+)?(.+)$/);
      let date: string | undefined;
      let name: string | undefined;
      if (m) { date = m[1]; name = s.slice(s.length - m[2].length); }
      else {
        m = f.match(/^PO\s+(?:DE\s+|DA\s+|DO\s+)?(.+?)\s*\(\s*(\d{1,2}\/\d{1,2}(?:\/\d{1,4})?)\s*\)/);
        if (m) { date = m[2]; name = s.slice(f.indexOf(m[1]), f.indexOf(m[1]) + m[1].length); }
      }
      if (!date || !name) continue;
      const iso = shortDate(date.replace(/\/(\d)$/, ''), ref);
      // nome até o primeiro ponto final (o resto é conduta: "VOLTAR ENOXA PROFILATICA")
      const nm = name.split(/\.\s+/)[0].replace(/[.\s]+$/, '').trim();
      if (iso && nm.length > 3 && !out.some((p) => p.date === iso && fold(p.name) === fold(nm))) out.push({ name: nm, date: iso });
    }
  }
  return out;
}

/** Exame de imagem/endoscopia: nome do exame (+ "INTRAOP") e o que vem depois são os achados escritos. */
const IMG_HEAD = /^((?:RX|RAIO-?X|TC|TCMD|TOMOGRAFIA|USG?|ULTRA\S*|RM|RNM|COLANGIO\S*|CPRE|EDA|ENDOSCOPIA(?: DIGESTIVA ALTA)?|COLONOSCOPIA|RETOSSIGMOIDOSCOPIA)(?:\s+INTRA[- ]?OP\S*)?)\s*[:\-–]?\s*/;

/**
 * Exames feitos junto com um procedimento datado ("16/12 PO DE AMPUTAÇÃO … + EDA INTRAOP ULCERA
 * FORREST 3 EM GEA"): viram exame complementar com a data do procedimento e só o texto escrito.
 */
export function censusProcedureExams(procs: { name: string; date: ISODate }[]): string[] {
  const out: string[] = [];
  for (const p of procs) {
    p.name.split(/\s+\+\s+/).slice(1).forEach((part) => {
      const f = fold(part);
      const m = f.match(IMG_HEAD);
      if (!m) return;
      const head = part.slice(0, m[1].length).trim();
      const rest = part.slice(m[0].length).replace(/[.\s]+$/, '').trim();
      const d = p.date.split('-').reverse().join('/');
      const line = `${d} - ${head}: ${rest || 'realizada (sem descrição no censo)'}`;
      if (!out.includes(line)) out.push(line);
    });
  }
  return out;
}

export interface CensusExtras {
  atb: CensusAtb[];
  /** Prescrição resumida (coluna DIETA | ANALGESIA | ATB | CONTROLES | DÉBITO) → aba Prescrição. */
  prescription: CensusPrescItem[];
  procedures: { name: string; date: ISODate }[];
  events: { date: ISODate; label: string }[];
  sector?: string;
}

/**
 * Uma linha do censo → registro no mesmo formato da importação do prontuário (um bloco, sem data:
 * a data de referência do censo é confirmada na tela). Exame físico não é criado (o censo não traz);
 * o bloco SSVV traz o sinal vital alterado ("FC ATÉ 105" → FC até 105 na data do censo).
 */
export function censusToRecord(row: CensusRow, ref: ISODate = todayISO(), opts: { abbrev?: Abbrev[] } = {}): ParsedRecord & { census: CensusExtras } {
  const vocab = vocabOf(row);
  const c = row.cells;
  const id = parseCensusIdent(c.ident ?? '', ref);
  const ante = splitSections(c.antecedentes ?? '');
  const ex = parseCensusExams(c.exames, vocab, ref, opts.abbrev);
  const pr = parseCensusPrescription(c.prescricao, opts.abbrev);
  const sections: Partial<Record<SectionKey, string>> = {};
  const put = (k: SectionKey, v: string | undefined) => { const t = v?.trim(); if (t) sections[k] = sections[k] ? `${sections[k]}\n${t}` : t; };
  put('hd', id.hd && reflow(id.hd, vocab).join('\n'));
  put('dih', id.dih);
  put('hpma', c.caso && reflow(c.caso, vocab).join('\n'));
  // Antecedentes: seções reconhecidas; o que sobrar sem título fica em "antecedentes pessoais"
  for (const k of ['ap', 'meds', 'alergias', 'habitos', 'familiares', 'cirurgicos'] as SectionKey[]) put(k, ante[k]);
  if (c.antecedentes && !['ap', 'meds', 'alergias', 'habitos', 'familiares', 'cirurgicos'].some((k) => ante[k as SectionKey])) put('ap', c.antecedentes);
  put('cirurgicos', ex.surgeries.join('\n'));
  put('labs', ex.labs.join('\n'));

  put('atb', pr.atb.map((a) => a.text).join('\n'));
  put('condutas', compact(c.conduta));
  put('sinaisVitais', pr.vitalsText);
  const evo = [
    ex.notes.length ? `OBSERVAÇÕES (EXAMES):\n${ex.notes.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
  put('evolucao', evo);
  const procedures = censusProcedures([c.caso ?? '', id.hd ?? ''], vocab, ref);
  // exames da coluna EXAMES + os feitos junto a um procedimento datado (ex.: EDA intraoperatória)
  // (sem repetir o que a coluna EXAMES já traz: mesmo exame na mesma data)
  const procExams = censusProcedureExams(procedures).filter((l) => {
    const [, dd, mm, word] = l.match(/^(\d\d)\/(\d\d)\/\d{4} - (\S+)/) ?? [];
    return !ex.imaging.some((x) => { const fx = fold(x); return fx.includes(fold(word)) && new RegExp(`\\b0?${+dd}\\/0?${+mm}\\b`).test(fx); });
  });
  put('complementares', [...ex.imaging, ...procExams].join('\n'));
  if (procedures.length) put('procedimentos', procedures.map((p) => `${p.name} (${p.date.split('-').reverse().join('/')})`).join('\n'));
  const raw = (Object.keys(CENSUS_ROLE_LABEL) as CensusRole[]).filter((k) => c[k]).map((k) => `# ${CENSUS_ROLE_LABEL[k].toUpperCase()}\n${c[k]}`).join('\n\n');
  const block = { sections, raw, title: 'Censo (importado)' };
  const warnings: string[] = [];
  if (!id.admitDate) warnings.push('Data de internação não identificada: confirme antes de salvar.');
  return {
    identification: { name: id.name, age: id.age, bed: id.bed },
    admitDate: id.admitDate,
    blocks: [block],
    latest: block,
    merged: { ...sections },
    warnings,
    vitals: pr.vitals,
    census: { atb: pr.atb, prescription: pr.items, procedures, events: ex.events, sector: row.sector },
  };
}
