// Leitura da prescrição impressa pelo sistema MV (SoulMV / "MV PEP"), usando a POSIÇÃO de cada texto
// no PDF para separar as colunas: Item | Dose Padrão | Qtd | Unidade | Duração | Frequência | SN | Apl |
// Datas/Horários. Apenas organiza o que está escrito; nada é criado ou alterado.

import type { ISODate, PrescriptionCategory, PrescriptionItem, PrescriptionKind } from './types';
import { itemName } from './prescription';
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
  if (/^CONTINUA$/i.test(f)) return { frequency: 'CONTÍNUA' };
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
  const bed = ft.match(/Leito\.*:\s*([0-9A-Z]+(?:\s*-\s*[A-Z0-9]+)?)/i)?.[1]?.replace(/\s+/g, ' ');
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
  let mode: 'main' | 'obs' | 'just' | 'sub' = 'main';
  let markerY = -Infinity;
  for (const l of dLines) {
    const txt = join(l);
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
  const freqRaw = all('freq').join(' ');
  const acm = /\b(ACM|A CRIT[EÉ]RIO M[EÉ]DICO)\b/i.test([freqRaw, ...main, ...obs].join(' '));
  const sn = !acm && (/^S$/i.test(all('sn').join('').trim()) || /^S\s*\/\s*N$/i.test(freqRaw.trim()));
  const apl = all('apl').join(' ').trim().toUpperCase() || undefined;
  const duration = all('dur').join(' ').trim() || undefined;
  const schedule = mvSchedule(all('datas'));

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
    diluent,
    obs: !sn && !obsRedundant ? obsText.slice(0, 200) : undefined,
    section: section || undefined,
  };
}
