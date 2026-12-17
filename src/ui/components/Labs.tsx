import { Fragment, useMemo, useState } from 'react';
import type { ISODate, LabResult } from '../../core/types';
import { abnormality, lineItems, DISPLAY_LABEL } from '../../core/labs/format';
import { LAB_BY_CODE, STANDARD_ORDER, LAB_DEFS } from '../../core/labs/catalog';
import { fmtBR, fmtBRShort, brNumber } from '../../core/util';

/**
 * Linha padronizada, no mesmo formato do texto copiado:
 * "DD/MM/AAAA – HB 10,6 | HT 32,6 | LEUCO 6500 | ...". Valores alterados em cor.
 * Espaços reais entre os itens permitem quebra de linha também no Safari.
 */
export function LabLine({ results, date, showDate = true }: { results: LabResult[]; date: ISODate; showDate?: boolean; all?: LabResult[] }) {
  const items = lineItems(results.filter((r) => r.collectedDate === date));
  if (!items.length) return null;
  return (
    <div className="labline">
      {showDate && <><b className="it">{fmtBR(date)} –</b>{' '}</>}
      {items.map((it, i) => {
        const ab = abnormality(it.r);
        const cls = ab === 'critical' ? 'crit' : ab === 'high' ? 'hi' : ab === 'low' ? 'lo' : ab === 'flag' ? 'fl' : '';
        const partial = it.r.status !== 'final';
        return (
          <Fragment key={i}>
            {i > 0 && <>{' '}<span className="sep">|</span>{' '}</>}
            <span className={`it ${cls}`} title={`${LAB_BY_CODE.get(it.r.code.replace('_ABS', ''))?.label ?? it.r.code}${it.r.refText ? ' · VR ' + it.r.refText : ''}`}>
              {it.text}
              {partial && <sup className="tiny" style={{ color: 'var(--orange)' }}>{it.r.status === 'parcial' ? 'P' : 'PR'}</sup>}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}

/** Tabela por data (colunas) x exame (linhas). */
export function LabTable({ results, dates, onSelect }: { results: LabResult[]; dates: ISODate[]; onSelect?: (r: LabResult) => void }) {
  const codes = useMemo(() => {
    const present = new Set(results.map((r) => r.code));
    const order = [...STANDARD_ORDER, 'NEUT', ...LAB_DEFS.map((d) => d.code)];
    const out: string[] = [];
    for (const c of order) {
      if (present.has(c) && !out.includes(c)) out.push(c);
      if (present.has(c + '_ABS') && !out.includes(c + '_ABS')) out.push(c + '_ABS');
    }
    for (const c of present) if (!out.includes(c)) out.push(c);
    return out;
  }, [results]);
  const cell = (code: string, d: ISODate) => {
    const rs = results.filter((r) => r.code === code && r.collectedDate === d).sort((a, b) => ((a.collectedTime ?? '') < (b.collectedTime ?? '') ? 1 : -1));
    return rs[0];
  };
  return (
    <div className="scroll-x">
      <table className="labtable">
        <thead>
          <tr>
            <th>Exame</th>
            {dates.map((d) => <th key={d}>{fmtBRShort(d)}</th>)}
          </tr>
        </thead>
        <tbody>
          {codes.map((c) => (
            <tr key={c}>
              <td>{DISPLAY_LABEL[c] ?? c.replace('_ABS', ' (abs)')}</td>
              {dates.map((d) => {
                const r = cell(c, d);
                if (!r) return <td key={d} className="faint">–</td>;
                const ab = abnormality(r);
                const color = ab === 'critical' || ab === 'high' ? 'var(--red)' : ab === 'low' ? 'var(--accent)' : ab === 'flag' ? '#c26f00' : undefined;
                return (
                  <td key={d} style={{ color, fontWeight: ab ? 700 : 400, cursor: onSelect ? 'pointer' : undefined }} onClick={() => onSelect?.(r)}>
                    {r.display}{r.unit === '%' && LAB_BY_CODE.get(c)?.percent ? '%' : ''}{r.status !== 'final' ? '*' : ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const COLORS = ['#0a64ff', '#e5383b', '#22a447', '#ff9500', '#6e56cf', '#00a3bf', '#c2185b', '#5d4037'];

/**
 * Curva laboratorial em SVG: eixo X = data/hora da coleta, eixo Y = valor.
 * Sem interpolação para datas sem coleta (pontos ligados apenas entre coletas reais).
 */
export function LabChart({ results, codes, events = [], overlay = false, from }: { results: LabResult[]; codes: string[]; events?: { date: ISODate; label: string }[]; overlay?: boolean; from?: ISODate }) {
  const [sel, setSel] = useState<{ code: string; i: number } | null>(null);
  const series = codes.map((code) => ({
    code,
    def: LAB_BY_CODE.get(code.replace('_ABS', '')),
    pts: results
      .filter((r) => r.code === code && r.value !== null && (!from || r.collectedDate >= from))
      .map((r) => ({ r, t: new Date(`${r.collectedDate}T${r.collectedTime ?? '12:00'}:00`).getTime(), v: r.value as number }))
      .sort((a, b) => a.t - b.t),
  })).filter((s) => s.pts.length);
  if (!series.length) return <div className="empty">Sem valores numéricos para os exames selecionados no período.</div>;

  const W = 340, H = overlay ? 220 : 160, L = 40, R = 12, T = 14, B = 28;
  const allT = series.flatMap((s) => s.pts.map((p) => p.t));
  const evT = events.filter((e) => !from || e.date >= from).map((e) => new Date(`${e.date}T12:00:00`).getTime());
  let t0 = Math.min(...allT, ...evT), t1 = Math.max(...allT, ...evT);
  if (t0 === t1) { t0 -= 86400000; t1 += 86400000; }
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);

  const charts = overlay ? [series] : series.map((s) => [s]);
  return (
    <div className="col">
      {charts.map((group, gi) => {
        const vals = group.flatMap((s) => s.pts.map((p) => p.v));
        const refs = group.length === 1 ? (() => {
          const p = group[0].pts[group[0].pts.length - 1].r;
          return [p.refLow ?? group[0].def?.ref?.[0], p.refHigh ?? group[0].def?.ref?.[1]] as const;
        })() : [undefined, undefined] as const;
        let v0 = Math.min(...vals), v1 = Math.max(...vals);
        if (refs[0] !== undefined && refs[0] < v0 && refs[0] > v0 - (v1 - v0 + 1) * 1.5) v0 = refs[0];
        if (refs[1] !== undefined && refs[1] > v1 && refs[1] < v1 + (v1 - v0 + 1) * 1.5) v1 = refs[1];
        const pad = (v1 - v0) * 0.12 || Math.abs(v1) * 0.1 || 1;
        v0 -= pad; v1 += pad;
        const y = (v: number) => T + (1 - (v - v0) / (v1 - v0)) * (H - T - B);
        const ticks = [v0 + pad, (v0 + v1) / 2, v1 - pad];
        const last = group[0].pts[group[0].pts.length - 1];
        const prev = group[0].pts[group[0].pts.length - 2];
        return (
          <div key={gi} className="card" style={{ padding: '10px 10px 6px' }}>
            <div className="flex between small" style={{ marginBottom: 2 }}>
              <div className="flex wrap" style={{ gap: 10 }}>
                {group.map((s) => (
                  <span key={s.code} className="bold" style={{ color: COLORS[series.indexOf(s) % COLORS.length] }}>
                    {DISPLAY_LABEL[s.code] ?? s.code} <span className="faint tiny">{s.pts[0].r.unit ?? s.def?.unit ?? ''}</span>
                  </span>
                ))}
              </div>
              {group.length === 1 && prev && (
                <span className="tiny muted">
                  {last.v > prev.v ? '▲' : last.v < prev.v ? '▼' : '='} {brNumber(+(last.v - prev.v).toFixed(2))} vs {fmtBRShort(prev.r.collectedDate)}
                </span>
              )}
            </div>
            <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Curva de ${group.map((s) => s.code).join(', ')}`}>
              {refs[0] !== undefined && refs[1] !== undefined && y(refs[1]) < y(refs[0]) && (
                <rect x={L} width={W - L - R} y={Math.max(T, y(refs[1]))} height={Math.max(0, Math.min(H - B, y(refs[0])) - Math.max(T, y(refs[1])))} fill="var(--green)" opacity="0.08" />
              )}
              {ticks.map((tv, i) => (
                <g key={i}>
                  <line x1={L} x2={W - R} y1={y(tv)} y2={y(tv)} stroke="var(--sep)" />
                  <text x={L - 4} y={y(tv) + 3} textAnchor="end">{fmtNum(tv)}</text>
                </g>
              ))}
              {events.filter((e) => !from || e.date >= from).map((e, i) => {
                const ex = x(new Date(`${e.date}T12:00:00`).getTime());
                return (
                  <g key={i}>
                    <line x1={ex} x2={ex} y1={T} y2={H - B} stroke="var(--purple)" strokeDasharray="3 3" />
                    <text x={ex + 2} y={T + 8} style={{ fill: 'var(--purple)', fontSize: 9 }}>{e.label.slice(0, 18)}</text>
                  </g>
                );
              })}
              {group.map((s) => {
                const color = COLORS[series.indexOf(s) % COLORS.length];
                return (
                  <g key={s.code}>
                    <polyline fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" points={s.pts.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')} />
                    {s.pts.map((p, i) => {
                      const ab = abnormality(p.r);
                      return (
                        <circle key={i} cx={x(p.t)} cy={y(p.v)} r={sel?.code === s.code && sel.i === i ? 6 : 4} fill={ab ? (ab === 'low' ? 'var(--accent)' : 'var(--red)') : color} stroke="var(--card)" strokeWidth="1.5" onClick={() => setSel({ code: s.code, i })} style={{ cursor: 'pointer' }} />
                      );
                    })}
                  </g>
                );
              })}
              {[...new Set(allT)].filter((_, i, arr) => arr.length <= 6 || i % Math.ceil(arr.length / 6) === 0).map((t) => (
                <text key={t} x={x(t)} y={H - 10} textAnchor="middle">{fmtBRShort(isoLocal(t))}</text>
              ))}
            </svg>
            {sel && group.some((s) => s.code === sel.code) && (() => {
              const s = group.find((g) => g.code === sel.code)!;
              const p = s.pts[sel.i];
              if (!p) return null;
              const pr = s.pts[sel.i - 1];
              return (
                <div className="small" style={{ padding: '4px 4px 2px' }}>
                  <b>{DISPLAY_LABEL[s.code] ?? s.code} {p.r.display}{p.r.unit === '%' ? '%' : ''}</b> · coleta {fmtBR(p.r.collectedDate)} {p.r.collectedTime ?? ''}
                  {pr && <> · anterior {pr.r.display} ({fmtBRShort(pr.r.collectedDate)})</>}
                  {p.r.refText && <div className="faint tiny">VR: {p.r.refText}</div>}
                </div>
              );
            })()}
          </div>
        );
      })}
    </div>
  );
}

function isoLocal(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtNum(v: number): string {
  const a = Math.abs(v);
  if (a >= 10000) return `${Math.round(v / 1000)}k`;
  if (a >= 100) return String(Math.round(v));
  if (a >= 10) return brNumber(+v.toFixed(1));
  return brNumber(+v.toFixed(2));
}
