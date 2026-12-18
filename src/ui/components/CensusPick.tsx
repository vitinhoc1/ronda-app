import { censusRows, parseTSV, type CensusRow } from '../../core/census';
import { similarity } from '../../core/patientList';
import { nameKey } from '../../core/util';
import { Icon } from './Icon';

/** Tabela lida é o censo (cabeçalho/colunas reconhecidos, com ao menos um paciente)? */
export const isCensusTable = (t: string[][]) => censusRows(t).length > 0;

/** Linhas do censo no que foi lido (foto em grade ou planilha colada); vazio se não for censo. */
export function censusRowsOf(text: string, origin: string, tables?: string[][][]): CensusRow[] {
  const table = tables?.flat() ?? (origin === 'texto' ? parseTSV(text) : undefined);
  return table ? censusRows(table) : [];
}

/** Linha do paciente: pelo nome (quando já escolhido) ou a única linha do censo. */
export function censusRowFor(rows: CensusRow[], patientName?: string): number {
  if (patientName) {
    const i = rows.findIndex((r) => !!r.name && similarity(nameKey(r.name), nameKey(patientName)) >= 0.6);
    if (i >= 0) return i;
  }
  return rows.length === 1 ? 0 : -1;
}

/** Censo com vários pacientes: escolher de qual linha ler. */
export function CensusRowPicker({ rows, onPick, what }: { rows: CensusRow[]; onPick: (i: number) => void; what: string }) {
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Censo reconhecido</h3>
      <div className="small muted" style={{ marginBottom: 8 }}>{rows.length} paciente(s) na foto. Escolha de qual linha ler {what}.</div>
      <div className="list">
        {rows.map((r, i) => (
          <button key={i} className="row" onClick={() => onPick(i)}>
            <div className="grow"><b>{r.name ?? `Linha ${i + 1}`}</b><div className="small muted">{[r.sector, r.bed].filter(Boolean).join(' · ')}</div></div>
            <Icon name="chevR" size={16} className="chev" />
          </button>
        ))}
      </div>
    </div>
  );
}
