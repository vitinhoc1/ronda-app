// Laudo do laboratório com histórico ("Resultado Atual | Resultados Anteriores | Laudo Evolutivo"):
//
//   HEMOGRAMA                                   ← tabela: atual + colunas de datas anteriores
//   74228129 / 15/12/2026 / 74189824 / 14/12/2026 …
//   Hemoglobina 8,7 g/dL 9,5 10,9 10,4 13,0 - 17,0 g/dL
//
//   SÓDIO                                       ← exame isolado: valor atual + linha de histórico
//   131 137 - 145 mmol/L mmol/L
//   74228129 - 15/12/2026 - 134 | 74189824 - 14/12/2026 - 137 |
//
// O texto vira uma linha por resultado já com a data ("15/12/2026: SODIO 134 mmol/L"), que o leitor
// de exames organiza por data. A data do resultado atual é a do "Recebido:" (ou "Entrada:"/coleta)
// do cabeçalho; sem ela, fica a data escolhida na importação. Faixas de referência, notas e
// cabeçalhos de página não viram resultado.

import { findLabDef, LAB_BY_CODE } from './catalog';

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const DATE = /(\d{2})\/(\d{2})\/(\d{4})/;
const HIST = /(\d{5,})\s*-\s*(\d{2}\/\d{2}\/\d{4})\s*-\s*([<>≤≥]?\s*-?\d[\d.,]*)\s*\|/g;
const NUM = /^[<>≤≥]?-?\d[\d.,]*$/;
/** Fim de um exame / rodapé: encerra o exame atual. */
const END = /^(MATERIAL:|DATA ASSINATURA|DATA DA IMPRESSAO|LAUDO ASSINADO|EXAMES ASSINADOS|NOTA:|FONTES:|REFERENCIA:|LICENCA|LABORATORIO REGISTRADO)/;
const UNIT = /^(%|[A-Za-zµ]*\/[\w\d,.²³^µ/]*|10\^?\d+\/\w+|mmHg|fL|pg|µ³|g%|U|UI|mEq|mmol|mg|ng|pg\/mL)$/i;
/** Faixa de referência (fica fora): "13,0 - 17,0", "De 0,5 a 1,6", "Inferior a 1,0". */
const RANGE = /(?:\bDE\s+)?[<>≤≥]?-?\d[\d.,]*\s*(?:-|–|\bA\b|\bATE\b)\s*[+]?-?\d[\d.,]*|\b(?:INFERIOR|SUPERIOR|MENOR|MAIOR)\s+(?:A|QUE|DE)\s+\d[\d.,]*/g;

/** Exame a partir de um nome ("FÓSFORO, SORO", "Creatinina Valor de Referência:", "eGFR"). */
function labOf(name: string): string | undefined {
  const f = fold(name).replace(/VALOR DE REFERENCIA:?/, '').replace(/[,;:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!f || f.length > 45) return undefined;
  return findLabDef(f)?.code;
}

/** Nome por extenso que o leitor reconhece sem ambiguidade. */
const nameOf = (code: string) => {
  const special: Record<string, string> = { TFG: 'TFG', PH: 'PH', PCO2: 'PCO2', PO2: 'PO2', HCO3: 'HCO3', BE: 'BE', SATO2: 'SATO2', CAI: 'CALCIO IONIZADO', PTN: 'PROTEINAS TOTAIS', GLOB: 'GLOBULINAS', PLAQ: 'PLAQUETAS', HEM: 'HEMACIAS', LEUCO: 'LEUCOCITOS' };
  return special[code] ?? fold(LAB_BY_CODE.get(code)?.label ?? code);
};

/** Valor atual numa linha de exame isolado; undefined quando é referência/nota. */
function valueLine(line: string): { name?: string; value: string; unit: string } | undefined {
  let s = fold(line).replace(RANGE, ' § ');
  // rótulos de referência seguidos de faixa ("MASCULINO: §", "ADULTO EM JEJUM: §", "SORO: §")
  s = s.replace(/[A-Z][A-Z .()/-]*:\s*§/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^((?:M?MOL|MG|G|U|ML|MEQ)\/\S*\s*)+/, '');
  const m = s.match(/^([A-Z][^:\d]*?)?\s*([<>≤≥]?\s*-?\d[\d.,]*)\s*(.*)$/);
  if (!m) return undefined;
  const rest = m[3].split(/\s+/).filter((t) => t && t !== '§');
  const orig = line.trim().split(/\s+/);
  if (!rest.every((t) => UNIT.test(t) || /^(MMOL\/L|MG\/DL|G\/DL|ML\/MIN\/1,73M²|U\/L|%)$/.test(t))) return undefined;
  const unit = orig.find((t) => UNIT.test(t) && !NUM.test(t)) ?? '';
  return { name: m[1]?.trim() || undefined, value: m[2].replace(/\s+/g, ''), unit };
}

/**
 * Junta pedaços que o PDF separa: subscritos ("pO 2", "HCO 3", "CO 2 T", "Saturação de O ⇥ 2")
 * e a unidade com expoente ("2,82 1 0 6/uL" → "2,82 10^6/uL").
 */
function tidy(line: string): string {
  return line
    .replace(/^(p?C?O|HCO|Satura[cç][aã]o de O)\s+([23])(?:\s+(T))?(?=\s|$)/i, (_m, a: string, b: string, c?: string) => `${a}${b}${c ?? ''}`)
    .replace(/(^|\s)1\s?0\s*\^?\s*([369])\s*\/\s*(u?L|mm³)/gi, '$110^$2/$3');
}

export function normalizeEvolutiveReport(text: string): string | undefined {
  const lines = text.split('\n').map((l) => tidy(l.trim()));
  HIST.lastIndex = 0;
  if (!/LAUDO EVOLUTIVO|RESULTADOS ANTERIORES/i.test(text) && !HIST.test(text)) return undefined;

  // data do resultado atual
  const f = fold(text);
  const cur = (f.match(/RECEBIDO:?\s*(\d{2}\/\d{2}\/\d{4})/) ?? f.match(/COLETA:?\s*(\d{2}\/\d{2}\/\d{4})/) ?? f.match(/ENTRADA:?\s*(\d{2}\/\d{2}\/\d{4})/))?.[1];
  const out: string[] = [];
  const seen = new Set<string>();
  // "AMOSTRA nº": coletas diferentes no mesmo dia ficam separadas (nunca juntadas)
  const tag = (date: string | undefined, id?: string) => (date ? `${date}${id ? ` AMOSTRA ${id}` : ''}: ` : '');
  const add = (date: string | undefined, code: string, value: string, unit = '', id?: string) => {
    if (!value || value === '---') return;
    const k = `${date}|${id ?? ''}|${code}|${value.replace(',', '.').replace(/0+$/, '')}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(`${tag(date, id)}${nameOf(code)} ${value}${unit ? ` ${unit}` : ''}`);
  };

  let title: string | undefined; // exame isolado em curso
  let cols: string[] | undefined; // datas das colunas anteriores (tabela)
  let colIds: string[] = []; // nº da amostra de cada coluna
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fl = fold(line);
    if (!line) continue;
    if (END.test(fl) || /^PAGINA:|^RA:|^CEP:|^DR\.?\(A\)|^UNIDADE:|^RECEBIDO:/.test(fl)) { title = undefined; if (/^MATERIAL:/.test(fl)) cols = undefined; continue; }

    // cabeçalho de colunas: "74228129" / "15/12/2026" (repetido para cada data anterior)
    if (/^\d{5,}$/.test(line) && DATE.test(lines[i + 1] ?? '')) {
      const ds: string[] = [];
      const ids: string[] = [];
      while (/^\d{5,}$/.test(lines[i] ?? '') && DATE.test(lines[i + 1] ?? '')) { ids.push(lines[i]); ds.push(lines[i + 1].match(DATE)![0]); i += 2; }
      i--;
      cols = ds; colIds = ids; title = undefined;
      continue;
    }

    // cabeçalho de colunas numa linha só ("74231805 74199216 74173069"), datas logo abaixo
    // (às vezes com "Adulto - Masculino" entre as duas linhas)
    if (/^\d{5,}(\s+\d{5,})+$/.test(line)) {
      const n = line.split(/\s+/).length;
      for (let k = i + 1; k <= i + 3 && k < lines.length; k++) {
        const ds = lines[k].match(/\d{2}\/\d{2}\/\d{4}/g);
        if (ds && ds.length === n && /^[\d/\s]+$/.test(lines[k])) { cols = ds; colIds = line.split(/\s+/); title = undefined; i = k; break; }
      }
      if (cols && i > 0 && lines[i].includes('/')) continue;
    }

    // histórico de exame isolado: "74228129 - 15/12/2026 - 1,07 | …"
    HIST.lastIndex = 0;
    if (HIST.test(line)) {
      HIST.lastIndex = 0;
      if (title) for (const m of line.matchAll(HIST)) add(m[2], title, m[3].replace(/\s+/g, ''), '', m[1]);
      continue;
    }

    // linha de tabela: "Nome atual [unid] ant1 ant2 ant3 referência"
    if (cols) {
      const tk = line.split(/\s+/);
      const k = tk.findIndex((t) => NUM.test(t));
      if (k <= 0) continue;
      const code = labOf(tk.slice(0, k).join(' '));
      if (!code) continue;
      let j = k;
      const first = tk[j++];
      let pct: string | undefined, abs: string | undefined;
      const def0 = LAB_BY_CODE.get(code);
      // "% + absoluto" só no leucograma ("Neutrófilos 85,2 % 7668 /uL"); no hematócrito o % é a unidade
      if (tk[j] === '%' && (def0?.percent || code === 'LEUCO')) { pct = first; j++; if (NUM.test(tk[j] ?? '')) { abs = tk[j++]; } } else abs = first;
      let unit = '';
      while (j < tk.length && !NUM.test(tk[j]) && tk[j] !== '---') { if (!unit) unit = tk[j]; j++; }
      const prev = tk.slice(j, j + cols.length);
      const def = LAB_BY_CODE.get(code);
      if (code === 'LEUCO') { add(cur, code, abs ?? first); prev.forEach((v, n) => add(cols![n], code, v, '', colIds[n])); continue; }
      if (def?.percent) {
        if (pct) out.push(`${cur ? `${cur}: ` : ''}${nameOf(code)} ${pct} %${abs ? ` ${abs} /mm³` : ''}`);
        else add(cur, code, first, unit);
        prev.forEach((v, n) => { if (NUM.test(v)) out.push(`${tag(cols![n], colIds[n])}${nameOf(code)} ${v} /mm³`); });
        continue;
      }
      add(cur, code, pct ?? first, /^\/u?l$/i.test(unit) ? '' : unit);
      prev.forEach((v, n) => add(cols![n], code, v, '', colIds[n]));
      continue;
    }

    // título de exame isolado ("CÁLCIO IÔNICO", "Creatinina Valor de Referência:", "eGFR")
    if (!/\d/.test(line)) {
      const code = labOf(line);
      if (code) { title = code; continue; }
      if (line === line.toUpperCase() && /[A-Z]{3}/.test(fl) && !/VALOR DE REFERENCIA|RESULTADO/.test(fl)) title = undefined;
      continue;
    }

    // valor atual (ou "Albumina 1,80 g/dL 3,5 a 5,0 g/dL" dentro de um painel)
    const v = valueLine(line);
    if (!v) continue;
    if (v.name) {
      const code = labOf(v.name);
      title = code;
      if (!code) continue;
    }
    if (title) add(cur, title, v.value, v.unit);
  }
  return out.join('\n');
}
