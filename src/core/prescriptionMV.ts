// Leitura da prescrição impressa pelo sistema MV (SoulMV / "MV PEP"), usando a POSIÇÃO de cada texto
// no PDF para separar as colunas: Item | Dose Padrão | Qtd | Unidade | Duração | Frequência | SN | Apl |
// Datas/Horários. Apenas organiza o que está escrito; nada é criado ou alterado.

import type { ISODate, PrescriptionCategory, PrescriptionItem, PrescriptionKind } from './types';
import { continuousFrequency, itemName } from './prescription';
import { foldSameLength } from './labs/parse';
import { parseBRDate, uid } from './util';

/** Texto posicionado (pdf.js): x, y (de baixo para cima), largura e conteúdo. */
export interface PdfItem { x: number; y: number; w: number; s: string }

export interface ParsedMV {
  date?: ISODate;
  items: PrescriptionItem[];
  skipped: string[];
  /** Identificação lida no cabeçalho (para conferir se é o paciente certo). */
  patientName?: string;
  bed?: string;
}

const HEADER_WORDS = /^(Dose Padr|Qtd$|Unidade$|Dura[cç][aã]o$|Frequ[eê]ncia$|SN$|Apl$|Datas\/Hor|Qtde Prescrita)/i;
const FOOTER = /^(MV \||MV PEP|SoulMV)|CRM\s*:|Rubrica|^P[aá]gina|^Emitido|^Em:$|^IRMANDADE|^SANTA CASA|^2ª VIA/i;
const MATERIAL = /^(AGULHA|SERINGA|LANCETA|EQUIPO|SCALP|CATETER|GAZE|LUVA|ALGOD|TORNEIRA|EXTENS|FRASCO VAZIO|BURETA|POLIFIX|CONECTOR|TAMPA|ALCOOL|CLOREXIDINA)/;

/** O PDF parece uma prescrição do MV? */
export function isMVPrescription(pages: PdfItem[][]): boolean {
  const all = pages.flat().map((i) => i.s);
  return all.some((s) => /^Dose Padr/i.test(s)) && all.some((s) => /^Frequ[eê]ncia$/i.test(s)) && all.some((s) => /^Datas\/Hor/i.test(s));
}

interface Cols { dose: number; qtd: number; unid: number; dur: number; freq: number; sn: number; apl: number; datas: number }
type Col = 'desc' | keyof Cols;

function colOf(x: number, c: Cols): Col {
  if (x >= c.datas - 5) return 'datas';
  if (x >= c.apl - 4) return 'apl';
  if (x >= c.sn - 4) return 'sn';
  if (x >= c.freq - 7) return 'freq';
  if (x >= c.dur - 4) return 'dur';
  if (x >= c.unid - 9) return 'unid';
  if (x >= c.qtd - 4) return 'qtd';
  if (x >= c.dose - 5) return 'dose';
  return 'desc';
}

/** Agrupa textos em linhas (mesmo y), cada linha ordenada da esquerda para a direita. */
function linesOf(items: PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const out: PdfItem[][] = [];
  for (const it of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0].y - it.y) <= 2) last.push(it);
    else out.push([it]);
  }
  for (const l of out) l.sort((a, b) => a.x - b.x);
  return out;
}

const join = (l: PdfItem[]) => l.map((i) => i.s.trim()).filter(Boolean).join(' ');
const clean = (s: string) => s.replace(/\[M\]\.?/g, '').replace(/\s+/g, ' ').replace(/\s*[-.]\s*$/, '').trim();
const squash = (s: string) => foldSameLength(s.toUpperCase()).replace(/[^A-Z0-9%+/,.]/g, '');

/** Frequência ("8/8H - 8/8H AS 6/14/22") → "8/8H" e horários ["06h","14h","22h"]. */
export function mvFrequency(raw: string): { frequency?: string; times?: string[] } {
  const f = raw.replace(/\s+/g, ' ').trim();
  if (!f) return {};
  let freq = f;
  let rest = '';
  const rep = f.match(/^(.+?)\s*-\s*\1\b\s*(.*)$/); // "6/6H - 6/6H 6/12/18/24"
  if (rep) { freq = rep[1]; rest = rep[2]; } else {
    const m = f.match(/^(\S+(?:\s+-)?)\s*(.*)$/);
    if (m) { freq = m[1].replace(/\s*-$/, ''); rest = m[2]; }
  }
  // "CONTÍNUO", "Contínua", "CONTINUO - CONTINUO", "CONTÍNUO 10 ML/H": sem horários (a vazão não é hora)
  if (/^CONT[IÍ]NU[OA]\b/i.test(f)) return { frequency: continuousFrequency(f) };
  let times: string[] | undefined;
  const hs = rest.replace(/\bAS\b|\bE\b|\bH\b/gi, ' ').match(/\b(2[0-4]|[01]?\d)(?::(\d{2}))?H?\b/g);
  if (hs?.length) times = [...new Set(hs.map((h) => h.replace(/H$/i, '').padStart(2, '0').replace(/^(\d\d)$/, '$1h')))].sort();
  return { frequency: freq.toUpperCase(), times };
}

/** Aprazamento: "[17/12] . 22" → "17/12: 22h". */
function mvSchedule(lines: string[]): string[] | undefined {
  const out: string[] = [];
  for (const l of lines) {
    const m = l.match(/\[(\d{1,2}\/\d{1,2})\]\s*(.*)$/);
    if (!m) continue;
    const hs = m[2].match(/\d{1,2}(?::\d{2})?/g) ?? [];
    out.push(`${m[1]}: ${hs.map((h) => (h.includes(':') ? h : h.padStart(2, '0') + 'h')).join(' ')}`.trim());
  }
  return out.length ? out : undefined;
}

function categoryOf(section: string): PrescriptionCategory | undefined {
  const s = foldSameLength(section.toUpperCase());
  if (/DIETA|NUTRI/.test(s)) return 'dieta';
  if (/SOROTERAPIA|HIDRATA|SOLU/.test(s)) return 'hidratacao';
  if (/PROCEDIMENTO|ENFERMAGEM|CUIDADO|OXIGENIO|FISIO/.test(s)) return 'cuidado';
  if (/MEDICAMENT|HEMO|ANTIMICROB/.test(s)) return 'medicamento';
  return undefined;
}

/** Monta a descrição juntando as linhas; corrige palavras quebradas usando a observação "C.C. <nome>". */
function description(lines: string[], obs?: string): string {
  let d = lines.join(' ');
  const ref = obs?.replace(/^C\.C\.\s*/i, '').trim();
  if (ref) {
    const core = d.replace(/^(\(D\d+\/\d+\)\s*)?(\(ATB\)\s*)?(P\d{3}\s+)?/i, '');
    const sr = squash(ref);
    if (sr.length > 4 && squash(core).startsWith(sr)) {
      // a observação traz o mesmo nome com os espaços corretos: usa-a e mantém o restante
      let n = 0; let i = 0;
      while (i < core.length && n < sr.length) { if (squash(core[i]).length) n++; i++; }
      d = d.slice(0, d.length - core.length) + ref + core.slice(i);
    }
  }
  return clean(d);
}

export function parseMVPrescription(pages: PdfItem[][], fullText = ''): ParsedMV {
  const items: PrescriptionItem[] = [];
  const skipped: string[] = [];
  for (const page of pages) {
    const its = page.filter((i) => i.s.trim() && !FOOTER.test(i.s.trim()));
    const doseHdr = its.filter((i) => /^Dose Padr/i.test(i.s)).sort((a, b) => b.y - a.y);
    if (!doseHdr.length) continue;
    const near = (re: RegExp, y: number) => its.find((i) => re.test(i.s.trim()) && Math.abs(i.y - y) <= 8);
    const h = doseHdr[0];
    const cols: Cols = {
      dose: h.x,
      qtd: near(/^Qtd$/i, h.y)?.x ?? h.x + 55,
      unid: near(/^Unidade$/i, h.y)?.x ?? h.x + 82,
      dur: near(/^Dura[cç][aã]o$/i, h.y)?.x ?? h.x + 141,
      freq: near(/^Frequ[eê]ncia$/i, h.y)?.x ?? h.x + 181,
      sn: near(/^SN$/i, h.y)?.x ?? h.x + 226,
      apl: near(/^Apl$/i, h.y)?.x ?? h.x + 250,
      datas: near(/^Datas\/Hor/i, h.y)?.x ?? h.x + 276,
    };
    // seções: texto à esquerda na mesma linha do cabeçalho da tabela
    const sections = doseHdr.map((d) => ({ y: d.y, name: its.find((i) => i.x < cols.dose - 40 && Math.abs(i.y - d.y) <= 4 && !HEADER_WORDS.test(i.s))?.s.trim() ?? '' }));
    const headerYs = doseHdr.map((d) => d.y);
    const body = its.filter((i) => i.y < h.y - 4 && !headerYs.some((y) => Math.abs(i.y - y) <= 10 && (HEADER_WORDS.test(i.s) || i.x < cols.dose - 40)));
    // início de cada item: número na margem esquerda
    const starts = body.filter((i) => i.x < cols.dose - 130 && /^\d{1,3}(\s|$)/.test(i.s.trim())).sort((a, b) => b.y - a.y);
    starts.forEach((st, k) => {
      const nextY = Math.max(starts[k + 1]?.y ?? -Infinity, ...headerYs.filter((y) => y < st.y).map((y) => y + 8));
      const region = body.filter((i) => i.y <= st.y + 3 && i.y > nextY + 3).sort((a, b) => b.y - a.y);
      // para no primeiro "buraco" grande (ex.: assinatura do médico abaixo do último item)
      const kept: PdfItem[] = [];
      for (const it of region) { if (kept.length && kept[kept.length - 1].y - it.y > 25) break; kept.push(it); }
      const section = sections.filter((s) => s.y > st.y).sort((a, b) => a.y - b.y)[0]?.name ?? '';
      items.push(buildItem(st, kept, cols, section));
    });
  }
  const ft = fullText.replace(/\r/g, '');
  const dm = ft.match(/Prescri[cç][aã]o\.*:\s*\d*\s*Data:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i) ?? ft.match(/\bData:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  const name = ft.match(/Atendimento:\s*\d+\s*-?\s*([A-ZÀ-Ú' ]+?)\s+Interna[cç][aã]o/i)?.[1]?.trim();
  const bed = ft.match(/Leito\.*:\s*([0-9A-Z]+(?:\s+\d{1,4}[A-Z]?\b)?(?:\s*-\s*[A-Z0-9]+)?)/i)?.[1]?.replace(/\s+/g, ' ');
  return { date: dm ? parseBRDate(dm[1]) : undefined, items: items.filter((i) => i.text), skipped, patientName: name, bed };
}

function buildItem(start: PdfItem, region: PdfItem[], cols: Cols, section: string): PrescriptionItem {
  const byCol = new Map<Col, PdfItem[]>();
  for (const it of region) {
    if (it === start) continue;
    let c = colOf(it.x, cols);
    // Qtd é sempre número; texto que começa um pouco antes da coluna Unidade ("FRASCO/AM") é unidade
    if (c === 'qtd' && !/^[\d.,\s]+$/.test(it.s)) c = 'unid';
    byCol.set(c, [...(byCol.get(c) ?? []), it]);
  }
  // número do item ("10 SINAIS VITAIS" vem junto)
  const startRest = start.s.trim().replace(/^\d{1,3}\s*/, '');
  const descItems = byCol.get('desc') ?? [];
  if (startRest) descItems.push({ ...start, s: startRest, x: start.x + 13 });
  const dLines = linesOf(descItems);

  const main: string[] = [];
  const obs: string[] = [];
  const subs: string[][] = [];
  let mode: 'main' | 'obs' | 'just' | 'sub' | 'subobs' = 'main';
  let markerY = -Infinity;
  for (const l of dLines) {
    const txt = join(l);
    // observação de material/diluente ("|-> AGULHA …" / "Obs.: AGULHA …"): repete o nome, não é do item
    if (/^Obs\.?:/i.test(txt) && (mode === 'sub' || mode === 'subobs')) { mode = 'subobs'; continue; }
    if (mode === 'subobs' && !/^(\|->|Justificativa:)/i.test(txt)) continue;
    if (/^Obs\.?:/i.test(txt)) { mode = 'obs'; markerY = Math.max(markerY, l[0].y); const t = txt.replace(/^Obs\.?:\s*/i, ''); if (t && t !== '.') obs.push(t); continue; }
    if (/^Justificativa:/i.test(txt)) { mode = 'just'; markerY = Math.max(markerY, l[0].y); continue; }
    if (/^\|->/.test(txt)) { mode = 'sub'; markerY = Math.max(markerY, l[0].y); subs.push([txt.replace(/^\|->\s*/, '')]); continue; }
    if (mode === 'main') main.push(txt);
    else if (mode === 'obs') obs.push(txt);
    else if (mode === 'sub') subs[subs.length - 1].push(txt);
  }
  // Qtd/Unidade/Dose só da parte principal (os materiais abaixo também têm quantidade)
  const top = (c: Col) => (byCol.get(c) ?? []).filter((i) => markerY === -Infinity || i.y > markerY + 2);
  const all = (c: Col) => linesOf(byCol.get(c) ?? []).map(join);
  const qtd = join(linesOf(top('qtd')).flat());
  const unid = linesOf(top('unid')).map(join).join('').replace(/\s+/g, ''); // "FRASCO/AM" + "POLA"
  const doseStd = join(linesOf(top('dose')).flat());
  return assembleItem({
    section, main, obs, subs, qtd, unid, doseStd,
    freqRaw: all('freq').join(' '),
    snCol: all('sn').join('').trim(),
    apl: all('apl').join(' ').trim().toUpperCase() || undefined,
    duration: all('dur').join(' ').trim() || undefined,
    schedule: mvSchedule(all('datas')),
  });
}

interface ItemParts {
  section: string; main: string[]; obs: string[]; subs: string[][];
  qtd: string; unid: string; doseStd: string; freqRaw: string; snCol: string;
  apl?: string; duration?: string; schedule?: string[];
}

/** Item a partir das colunas já separadas (PDF ou texto colado). */
function assembleItem({ section, main, obs, subs, qtd, unid, doseStd, freqRaw, snCol, apl, duration, schedule }: ItemParts): PrescriptionItem {
  const acm = /\b(ACM|A CRIT[EÉ]RIO M[EÉ]DICO)\b/i.test([freqRaw, ...main, ...obs].join(' '));
  const sn = !acm && (/^S$/i.test(snCol) || /^S\s*\/\s*N$/i.test(freqRaw.trim()));
  // escalas (ex.: insulina "180 - 200 = 2 UI") ficam separadas por ";"
  const obsText = obs.reduce((acc, l) => (acc ? acc + (/=/.test(l) ? '; ' : ' ') : '') + l, '').replace(/\s+/g, ' ').trim();
  const cc = obs[0] && /^(C\.C\.\s*)?[A-Z]/.test(obs[0]) ? obs[0] : undefined;
  const desc = description(main, cc);
  const atb = desc.match(/\((D\d+\/\d+)\)/)?.[1];
  const core = desc.replace(/^(\(D\d+\/\d+\)\s*)?(\(ATB\)\s*)?(P\d{3}\s+)?/i, '').trim();
  // observação que só repete o nome do item (ex.: "C.C. CEFTRIAXONA 1GR. - EV") não é mostrada
  const obsCore = squash(obsText.replace(/^C\.C\.\s*/i, ''));
  const sc = squash(core);
  const obsRedundant = !obsText || sc.startsWith(obsCore) || obsCore.startsWith(sc) || (/^C\.C\./i.test(obsText) && obsCore.slice(0, 10) === sc.slice(0, 10));
  const diluent = subs.map((s) => clean(s.join(' '))).filter((s) => !MATERIAL.test(foldSameLength(s.toUpperCase()))).join(' + ') || undefined;

  let category = categoryOf(section) ?? 'medicamento';
  const { frequency, times } = acm && /^(ACM|A CRIT[EÉ]RIO M[EÉ]DICO)$/i.test(freqRaw.trim()) ? { frequency: 'ACM', times: undefined } : sn && /^S\s*\/\s*N$/i.test(freqRaw.trim()) ? { frequency: undefined, times: undefined } : mvFrequency(freqRaw);
  let kind: PrescriptionKind;
  if (category === 'dieta' || category === 'cuidado') kind = 'cuidado';
  else if (acm) kind = 'acm';
  else if (sn) kind = 'sn';
  else if (/CONT[IÍ]NU|ML\s*\/\s*H/i.test(freqRaw + ' ' + desc)) kind = 'continuo';
  else kind = 'horario';
  if (category === 'medicamento' && /^(SORO|SOLU[CÇ][AÃ]O|SF\b|SG\b|RINGER|LACTATO)/.test(core)) category = 'hidratacao';

  const text = category === 'dieta' && !/^(DIETA|JEJUM|NPO|NPT|NUTRI)/.test(core) ? `DIETA ${core}` : core;
  const dose = [qtd, unid].filter(Boolean).join(' ') || undefined;
  const condition = sn ? (obsRedundant ? undefined : obsText.slice(0, 120)) : undefined;
  return {
    id: uid('rx_'),
    text,
    name: category === 'dieta' ? 'DIETA' : itemName(core),
    kind, category,
    route: apl,
    frequency: sn ? (frequency ? `${frequency} S/N` : 'S/N') : frequency,
    condition,
    times: sn ? undefined : times,
    dose,
    doseStd: doseStd && doseStd !== qtd ? doseStd : undefined,
    duration,
    schedule,
    atbDay: atb,
    ...(/\(ATB\)/i.test(desc) ? { atb: true } : {}),
    diluent,
    obs: !sn && !obsRedundant ? obsText.slice(0, 200) : undefined,
    section: section || undefined,
  };
}

// ---------- texto colado (copiado do PDF/tela do MV): as colunas vêm misturadas nas linhas ----------

const T_SECTION = /^(?:Qtde Prescrita\s+)?(.*?)\s*Dose Padr[aã]o\b/i;
/** Início de rodapé/cabeçalho de página: ignora até o próximo cabeçalho de tabela. */
const T_PAGE = /^(MV \||MV PEP|P[aá]gina:|Emitido por|IRMANDADE|SANTA CASA|HOSPITAL\b|Atendimento:|Prescri[cç][aã]o\.*:|Paciente\.*:|\dª VIA|Rubrica)/i;
const T_UNIT = /^(AMPOLAS?|AMP|BOLSAS?|UNIDADES?|FRASCO\S*|COMPRIMID\S*|CP|C[AÁ]PSULAS?|UI|ML|MG|MCG|G|GOTAS?|GTS|ENVELOPES?|SACH[EÊ]S?|TUBOS?|APLICA[CÇ][AÃ]O|DOSES?|BISNAGAS?|ADESIVOS?|SUPOSIT\S*|JATOS?|PUFFS?|LITROS?|L|FA|SERINGAS?|CANETAS?)$/i;
const T_QTY = /^(\d+(?:[.,]\d+)?)\s+(\S+)\s*(.*)$/;
const T_ROUTE = /^(IV|EV|VO|SC|IM|SNE|SNG|SL|ID|IT|VR|INAL|TOP|GTT|OFT|NAS|VAG|RET|TD)$/i;
/** Começo da coluna de frequência dentro de uma linha de descrição ("SINAIS VITAIS 6/6H - 6/6H"). */
const T_FREQ = /\s(?=\d{1,2}\/\d{1,2}H\b|S\/N\b|ACM\b|CONT[IÍ]NU|\d+X\s+(?:AO\s+)?DIA\b|\[\d{1,2}\/\d{1,2}\])/i;

/** O texto colado parece uma prescrição do MV? */
export function isMVPrescriptionText(text: string): boolean {
  return /Dose Padr[aã]o/i.test(text) && /Datas\/Hor/i.test(text) && /^\s*\d{1,3}\s+\S/m.test(text);
}

/** "1X AO DIA - 1X DIA AS 20:00" → "1X AO DIA - 1X AO DIA AS 20:00" (para mvFrequency). */
function textFrequency(raw: string) {
  const f = raw.replace(/\s+/g, ' ').trim();
  const m = f.match(/^(.+?)\s+-\s+(.*)$/);
  if (m && !squash(m[2]).startsWith(squash(m[1]))) return mvFrequency(`${m[1]} - ${m[1]} ${m[2].replace(/^.*?(?=\bAS\b|\b\d{1,2}(?::\d{2})?(?:[/\s]|$))/i, '')}`);
  return mvFrequency(f);
}

export function parseMVPrescriptionText(text: string): ParsedMV {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  const items: PrescriptionItem[] = [];
  const skipped: string[] = [];
  let section = '';
  let skipping = true; // até o primeiro cabeçalho de tabela
  let expect = 1;
  type Cur = { section: string; desc: string[]; descDone: boolean; qtd: string; unid: string; post: string[]; obs: string[]; subs: string[][]; mode: 'desc' | 'post' | 'obs' | 'sub' };
  let cur: Cur | undefined;
  const finish = () => {
    if (!cur) return;
    const c = cur; cur = undefined;
    let post = c.post.join(' ');
    const schedule = mvSchedule(post.match(/\[\d{1,2}\/\d{1,2}\][^[]*/g) ?? []);
    post = post.replace(/\[\d{1,2}\/\d{1,2}\][^[]*/g, ' ').replace(/\s+/g, ' ').trim();
    // via (coluna Apl) e "S" (coluna SN) ficam no meio do texto da frequência
    const tk = post.split(' ').filter(Boolean);
    let apl: string | undefined;
    const ri = tk.map((t, i) => (T_ROUTE.test(t) ? i : -1)).filter((i) => i >= 0).pop();
    if (ri !== undefined) { apl = tk[ri].toUpperCase(); tk.splice(ri, 1); }
    const si = tk.findIndex((t) => t === 'S');
    const snCol = si >= 0 ? 'S' : '';
    if (si >= 0) tk.splice(si, 1);
    const freqRaw = tk.join(' ').replace(/\s+-\s*$/, '').trim();
    // aprazamento que escapou para a observação ("… ALTERACOES 16")
    const lastObs = c.obs[c.obs.length - 1];
    const leak = lastObs?.match(/\s(\d{1,2})$/);
    if (leak && schedule?.length) { c.obs[c.obs.length - 1] = lastObs.replace(/\s\d{1,2}$/, ''); schedule[schedule.length - 1] += ` ${leak[1].padStart(2, '0')}h`; }
    const it = assembleItem({ section: c.section, main: c.desc, obs: c.obs, subs: c.subs, qtd: c.qtd, unid: c.unid, doseStd: '', freqRaw, snCol, apl, schedule });
    if (freqRaw && !/^(ACM|S\/N)$/i.test(freqRaw) && !it.frequency?.startsWith('ACM')) {
      const { frequency, times } = textFrequency(freqRaw);
      if (frequency) { it.frequency = it.kind === 'sn' ? `${frequency} S/N` : frequency; it.times = it.kind === 'sn' ? undefined : times; }
    }
    items.push(it);
  };
  const qtyOf = (s: string) => { const m = s.match(T_QTY); return m && T_UNIT.test(m[2].replace(/[.,]$/, '')) ? m : null; };

  for (const l of lines) {
    if (!l) continue;
    const sec = l.match(T_SECTION);
    if (sec) { finish(); section = sec[1].trim(); skipping = false; continue; }
    if (T_PAGE.test(l)) { finish(); skipping = true; skipped.push(l); continue; }
    if (skipping) { skipped.push(l); continue; }
    if (/^Qtd Unidade/i.test(l)) continue;
    // novo item: o próximo número da sequência, sem ser "1 AMPOLA"
    const st = l.match(/^(\d{1,3})\s+(.+)$/);
    if (st && Number(st[1]) === expect && !qtyOf(l)) {
      finish();
      expect++;
      cur = { section, desc: [], descDone: false, qtd: '', unid: '', post: [], obs: [], subs: [], mode: 'desc' };
      let rest = st[2];
      const mk = rest.match(/^(.*?)\s*\[M\]\.?\s*(.*)$/i);
      if (mk) { rest = mk[1]; cur.desc.push(rest); cur.mode = 'post'; if (mk[2]) { const q = qtyOf(mk[2]); if (q) { cur.qtd = q[1]; cur.unid = q[2]; if (q[3]) cur.post.push(q[3]); } else cur.post.push(mk[2]); } continue; }
      const fi = rest.search(T_FREQ);
      if (fi > 0) { cur.desc.push(rest.slice(0, fi)); cur.post.push(rest.slice(fi + 1)); cur.mode = 'post'; } else cur.desc.push(rest);
      continue;
    }
    if (!cur) { skipped.push(l); continue; }
    if (/^\|->/.test(l)) { cur.mode = 'sub'; cur.subs.push([l.replace(/^\|->\s*/, '').replace(/\s*\[M\].*$/i, '')]); continue; }
    if (/^Obs\.?:/i.test(l)) {
      if (cur.mode === 'sub') continue; // observação do material/diluente: repete o nome
      cur.mode = 'obs'; const t = l.replace(/^Obs\.?:\s*/i, ''); if (t && t !== '.') cur.obs.push(t); continue;
    }
    if (cur.mode === 'sub') {
      const sub = cur.subs[cur.subs.length - 1];
      if (qtyOf(l)) continue; // quantidade do material
      if (!/\[M\]/i.test(sub.join(' ')) || true) sub.push(l.replace(/\s*\[M\].*$/i, ''));
      continue;
    }
    if (cur.mode === 'obs') { cur.obs.push(l); continue; }
    if (cur.mode === 'desc') {
      const mk = l.match(/^(.*?)\s*\[M\]\.?\s*(.*)$/i);
      if (mk) { if (mk[1]) cur.desc.push(mk[1]); cur.mode = 'post'; if (mk[2]) { const q = qtyOf(mk[2]); if (q) { cur.qtd = q[1]; cur.unid = q[2]; if (q[3]) cur.post.push(q[3]); } } continue; }
      const q = qtyOf(l);
      if (q) { cur.qtd = q[1]; cur.unid = q[2]; if (q[3]) cur.post.push(q[3]); cur.mode = 'post'; continue; }
      const fi = (' ' + l).search(T_FREQ);
      if (fi === 0) { cur.post.push(l); cur.mode = 'post'; continue; }
      if (fi > 0) { cur.desc.push(l.slice(0, fi - 1)); cur.post.push(l.slice(fi)); cur.mode = 'post'; continue; }
      cur.desc.push(l);
      continue;
    }
    // depois da descrição: quantidade, resto da unidade ("COMPRIMID" + "O"), frequência, escala, aprazamento
    if (!cur.qtd) { const q = qtyOf(l); if (q) { cur.qtd = q[1]; cur.unid = q[2]; if (q[3]) cur.post.push(q[3]); continue; } }
    if (cur.unid && !cur.post.length && /^[A-Z]{1,3}$/.test(l)) { cur.unid += l; continue; }
    if (/=/.test(l)) { cur.obs.push(l); continue; } // escala (insulina)
    cur.post.push(l);
  }
  finish();
  const name = text.match(/Atendimento:\s*\d+\s*-?\s*([A-ZÀ-Ú' ]+?)\s+Interna[cç][aã]o/i)?.[1]?.trim();
  const bed = text.match(/Leito\.*:\s*([0-9A-Z]+(?:\s+\d{1,4}[A-Z]?\b)?(?:\s*-\s*[A-Z0-9]+)?)/i)?.[1]?.replace(/\s+/g, ' ');
  const dm = text.match(/Prescri[cç][aã]o\.*:\s*\d*\s*Data:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  return { date: dm ? parseBRDate(dm[1]) : undefined, items: items.filter((i) => i.text), skipped, patientName: name, bed };
}
