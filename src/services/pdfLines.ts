// Reconstrói as linhas de uma página de PDF a partir da posição dos itens de texto.
// Agrupa por proximidade vertical (não por faixas fixas): em laudos o nome do exame
// e os valores ficam ~1 pt desalinhados e não podem cair em linhas diferentes.

export interface RawPdfItem { x: number; y: number; s: string }

const TOL = 2.5;

export function itemsToLines(items: RawPdfItem[]): string[] {
  const sorted = items.filter((i) => i.s !== '').sort((a, b) => b.y - a.y);
  const rows: { y: number; items: RawPdfItem[] }[] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && row.y - it.y <= TOL) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows
    .map(({ items: r }) => {
      r.sort((a, b) => a.x - b.x);
      let line = '';
      let lastEnd = -1;
      for (const it of r) {
        if (lastEnd >= 0 && it.x - lastEnd > 12) line += '\t';
        else if (line && !line.endsWith(' ')) line += ' ';
        line += it.s;
        lastEnd = it.x + it.s.length * 4.5;
      }
      return line.trim();
    })
    .filter(Boolean);
}
