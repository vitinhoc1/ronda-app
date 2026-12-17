// Laudo do sistema MV em tabela (copiado da tela de resultados):
//
//   CRE - CREATININA SORO 	SAB	ASSINADO	 	**	N
//      RESULTADO	0,30	0,30	mg/dL	**	N
//      TGF	> 90	> 90	mL/min/1,73m²	 	N
//
// Cada exame começa numa linha "CÓDIGO - NOME" e os resultados vêm nas linhas recuadas
// (nome, valor, valor de novo, unidade, marcação). "RESULTADO" leva o nome do exame.
// Aqui a tabela vira linhas simples ("CREATININA: 0,30 mg/dL") para o leitor de exames,
// sem ambiguidades: o "3" de "GE3" (setor) não é lido como valor, % e absoluto do
// diferencial ficam juntos, plaquetas não entram duas vezes e itens sem valor ficam fora.

const STATUS = 'ASSINADO|LIBERADO|CONFERIDO|DIGITADO|PENDENTE|EM ANDAMENTO';
/** "CRE - CREATININA SORO" (com tabs) ou "CRE - CREATININA SORO SAB ASSINADO" (tabs viraram espaço). */
const HEADER = new RegExp(`^([A-Z0-9]{2,8})\\s+-\\s+(.+?)(?:\\s+\\S+\\s+(?:${STATUS})\\b.*|\\t.*|\\s{2,}.*|\\s*)$`, 'i');
/** Linha recuada sem tabs: "RESULTADO 0,30 0,30 mg/dL ** N". */
const ROW1 = /^(\D.*?)\s+([<>≤≥]?\s?-?\d[\d.,]*)(?:\s+[<>≤≥]?\s?-?\d[\d.,]*)?(?:\s+(.*))?$/;
const SEP = /\t|\s{2,}/;

/** Linhas que não são resultado (texto, controle interno do aparelho). */
const SKIP = /^(OBS\b|FLAG\b|CALCULO DO HEMOGRAMA|FAZER LAMINA|VOL\.? ?PLAQ|VPM\b|PDW\b|RAZAO\b|RELACAO\b|CO2 ?T\b|OBSERVA)/;

/** Nome da linha → nome que o catálogo entende sem ambiguidade. */
const RENAME: [RegExp, string][] = [
  [/^TGF\b/, 'TFG'],
  [/^SO2\b/, 'SATO2'],
  [/^IMG\b/, 'GRANULOCITOS IMATUROS'],
  [/^PROTEINAS$/, 'PROTEINAS TOTAIS'],
  [/^HEMACIAS\b/, 'HEMACIAS'],
];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** Nome do exame no cabeçalho sem o material ("CREATININA SORO" → "CREATININA"). */
function examName(h: string): string {
  return fold(h).replace(/\b(SORO|SERIC[OA]|PLASMA|SANGUE|ARTERIAL|VENOS[OA])\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^CALCIO IONIZ(AVEL|ADO)$/, 'CALCIO IONIZADO');
}

const isValue = (v: string) => /^[<>≤≥]?\s*-?\d[\d.,]*$/.test(v.trim());
const num = (v: string) => Number(v.replace(/[<>≤≥\s]/g, '').replace(/\./g, '').replace(',', '.'));

/** Converte a tabela do MV; undefined quando o texto não está nesse formato. */
export function normalizeMVTable(text: string): string | undefined {
  const lines = text.split('\n');
  const headers = lines.filter((l) => /^\S/.test(l) && HEADER.test(l) && new RegExp(`\\b(${STATUS})\\b`, 'i').test(l)).length;
  const rows = lines.filter((l) => /^\s+\S/.test(l) && (l.trim().split(SEP).length >= 2 || ROW1.test(l.trim()))).length;
  if (headers < 2 || rows < 2) return undefined;

  const out: string[] = [];
  let exam = '';
  let block: { name: string; value: string; unit: string }[] = [];
  const seen = new Map<string, number>();
  const flush = () => {
    // diferencial: "NEUTROFILOS 85,2 %" + "NEUTROFILOS QUANT. 7668" → uma linha só
    const quant = new Map<string, string>();
    for (const r of block) { const m = r.name.match(/^(.+?)\s+QUANT\.?$/); if (m) quant.set(m[1], r.value); }
    const hasCorr = block.some((r) => /^PLAQUETAS CORRIGIDAS/.test(r.name));
    for (const r of block) {
      if (/\s+QUANT\.?$/.test(r.name) && block.some((x) => x.name === r.name.replace(/\s+QUANT\.?$/, ''))) continue;
      let name = r.name;
      if (/^PLAQUETAS CORRIGIDAS/.test(name)) name = 'PLAQUETAS';
      else if (name === 'PLAQUETAS' && hasCorr) continue;
      name = name.replace(/\s+QUANT\.?$/, '');
      // o mesmo exame dentro de outro painel (albumina em "proteínas e frações"): só uma vez
      const prev = seen.get(name);
      if (prev !== undefined && prev === num(r.value)) continue;
      seen.set(name, num(r.value));
      const q = quant.get(r.name);
      const unit = r.unit && !/^\/?u?l$|^\/µl$/i.test(r.unit.replace(/\s/g, '')) ? ` ${r.unit}` : '';
      out.push(q ? `${name}: ${r.value}${r.unit === '%' ? ' %' : ''} ${q} /mm³` : `${name}: ${r.value}${unit}`);
    }
    block = [];
  };

  for (const raw of lines) {
    let cols = raw.trim().split(SEP).map((c) => c.trim());
    const h = /^\S/.test(raw) ? raw.trim().match(HEADER) : null;
    if (h) { flush(); exam = examName(h[2]); continue; }
    if (/^\s+\S/.test(raw) && cols.length < 2) {
      const m = raw.trim().match(ROW1);
      if (m) cols = [m[1], m[2], m[2], ...(m[3] ?? '').split(/\s+/)];
    }
    if (!/^\s+\S/.test(raw) || cols.length < 2) {
      flush();
      if (raw.trim()) out.push(raw); // datas, cabeçalhos do laudo etc. seguem para o leitor
      continue;
    }
    let name = fold(cols[0]).replace(/\s+/g, ' ').trim();
    const value = cols[1];
    if (!isValue(value) || SKIP.test(name)) continue;
    if (name === 'RESULTADO') name = exam;
    for (const [re, to] of RENAME) if (re.test(name)) { name = to; break; }
    // unidade: primeira coluna depois do valor repetido que não é número nem marcação
    const unit = cols.slice(2).find((c, i) => !(i === 0 && isValue(c)) && c && !/^\*+$|^[NS]$/.test(c) && !isValue(c)) ?? '';
    block.push({ name, value: value.replace(/\s+/g, ''), unit });
  }
  flush();
  return out.join('\n');
}
