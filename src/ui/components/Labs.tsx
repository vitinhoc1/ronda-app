import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ISODate, LabResult } from '../../core/types';
import { abnormality, collectionKey, collectionsOn, lineItems, DISPLAY_LABEL } from '../../core/labs/format';
import { LAB_BY_CODE, STANDARD_ORDER, LAB_DEFS } from '../../core/labs/catalog';
import { fmtBR, fmtBRShort, brNumber } from '../../core/util';

/**
 * Linha padronizada, no mesmo formato do texto copiado:
 * "DD/MM/AAAA – HB 10,6 | HT 32,6 | LEUCO 6500 | ...". Valores alterados em cor.
 * Espaços reais entre os itens permitem quebra de linha também no Safari.
 */
export function LabLine({ results, date, showDate = true }: { results: LabResult[]; date: ISODate; showDate?: boolean; all?: LabResult[] }) {
  // Coletas diferentes no mesmo dia (horários/amostras) ficam em linhas separadas, na ordem
  const cols = collectionsOn(results, date);
  if (cols.length > 1) return <>{cols.map((c) => <OneLine key={c.key} results={c.results} date={date} showDate={showDate} label={c.label} />)}</>;
  return <OneLine results={results.filter((r) => r.collectedDate === date)} date={date} showDate={showDate} />;
}

function OneLine({ results, date, showDate, label }: { results: LabResult[]; date: ISODate; showDate: boolean; label?: string }) {
  const items = lineItems(results);
  if (!items.length) return null;
  return (
    <div className="labline">
      {showDate && <><b className="it">{fmtBR(date)}{label ? ` (${label})` : ''} –</b>{' '}</>}
      {!showDate && label && <><b className="it">{label} –</b>{' '}</>}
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
  // Uma coluna por coleta: mesma data com horários/amostras diferentes vira colunas separadas
  // da coleta mais antiga (esquerda) para a mais recente (direita)
  const cols = useMemo(() => [...dates].sort().flatMap((d) => {
    const cs = collectionsOn(results, d);
    return cs.length ? cs.map((c) => ({ d, key: c.key, label: c.label })) : [{ d, key: '', label: '' }];
  }), [results, dates]);
  const cell = (code: string, d: ISODate, key: string) => {
    const rs = results.filter((r) => r.code === code && r.collectedDate === d && collectionKey(r) === key);
    return rs[0];
  };
  // abre já mostrando a coleta mais recente (fim da tabela)
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollLeft = el.scrollWidth; }, [cols.length]);
  return (
    <div className="scroll-x" ref={box}>
      <table className="labtable">
        <thead>
          <tr>
            <th>Exame</th>
            {cols.map((c) => <th key={`${c.d}${c.key}`}>{fmtBRShort(c.d)}{c.label && <div className="tiny faint">{c.label}</div>}</th>)}
          </tr>
        </thead>
        <tbody>
          {codes.map((c) => (
            <tr key={c}>
              <td>{DISPLAY_LABEL[c] ?? c.replace('_ABS', ' (abs)')}</td>
              {cols.map(({ d, key }) => {
                const r = cell(c, d, key);
                if (!r) return <td key={`${d}${key}`} className="faint">–</td>;
                const ab = abnormality(r);
                const color = ab === 'critical' || ab === 'high' ? 'var(--red)' : ab === 'low' ? 'var(--accent)' : ab === 'flag' ? '#c26f00' : undefined;
                return (
                  <td key={`${d}${key}`} style={{ color, fontWeight: ab ? 700 : 400, cursor: onSelect ? 'pointer' : undefined }} onClick={() => onSelect?.(r)}>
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

/** Evento na curva. `codes`: só nas curvas desses exames; kind 'tx' = hemotransfusão (marcador vermelho com a quantidade). */
export interface ChartEvent { date: ISODate; label: string; codes?: string[]; kind?: 'tx'; /** Posição exata (ms); sem ela, meio-dia da data. */ t?: number }
const evTime = (e: ChartEvent) => e.t ?? new Date(`${e.date}T12:00:00`).getTime();

/**
 * Rótulos do eixo X: um por dia (duas coletas no mesmo dia não repetem "17/12"), sem encavalar —
 * pula o que ficaria a menos de ~1 rótulo do anterior; a última data sempre aparece.
 */
export function xTicks(ts: number[], x: (t: number) => number, withYear: boolean): { t: number; label: string }[] {
  const byDay = new Map<string, number>();
  for (const t of [...ts].sort((a, b) => a - b)) { const d = isoLocal(t); if (!byDay.has(d)) byDay.set(d, t); }
  const all = [...byDay].map(([d, t]) => ({ t, label: withYear ? `${fmtBRShort(d)}/${d.slice(2, 4)}` : fmtBRShort(d) }));
  const gap = withYear ? 44 : 32;
  const out: typeof all = [];
  for (let i = 0; i < all.length; i++) {
    const it = all[i];
    const isLast = i === all.length - 1;
    if (out.length && x(it.t) - x(out[out.length - 1].t) < gap) {
      if (!isLast) continue;
      out.pop(); // a data mais recente vence a anterior encavalada
    }
    out.push(it);
  }
  return out;
}

export function LabChart({ results, codes, events = [], overlay = false, from }: { results: LabResult[]; codes: string[]; events?: ChartEvent[]; overlay?: boolean; from?: ISODate }) {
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

  // com transfusão no período: faixa extra no topo para os rótulos ("2 CH")
  const txRows = Math.max(0, ...[...new Set(events.filter((e) => e.kind === 'tx' && (!from || e.date >= from)).map(evTime))].map((d) => events.filter((e) => e.kind === 'tx' && evTime(e) === d).length));
  const W = 340, L = 22, R = 22, T = 40 + txRows * 18, B = 30, H = (overlay ? 250 : 200) + txRows * 18;
  const allT = series.flatMap((s) => s.pts.map((p) => p.t));
  const evT = events.filter((e) => !from || e.date >= from).map(evTime);
  let t0 = Math.min(...allT, ...evT), t1 = Math.max(...allT, ...evT);
  if (t0 === t1) { t0 -= 86400000; t1 += 86400000; }
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  // dados de anos diferentes: datas com o ano (dd/mm/aa), senão "17/12" de um ano e de outro se confundem
  const multiYear = new Set([...allT, ...evT].map((t) => isoLocal(t).slice(0, 4))).size > 1;
  const day = (iso: ISODate) => (multiYear ? `${fmtBRShort(iso)}/${iso.slice(2, 4)}` : fmtBRShort(iso));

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
                  {last.v > prev.v ? '▲' : last.v < prev.v ? '▼' : '='} {brNumber(+(last.v - prev.v).toFixed(2))} vs {day(prev.r.collectedDate)}
                </span>
              )}
            </div>
            <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Curva de ${group.map((s) => s.code).join(', ')}`}>
              {refs[0] !== undefined && refs[1] !== undefined && y(refs[1]) < y(refs[0]) && (
                <rect x={L} width={W - L - R} y={Math.max(T, y(refs[1]))} height={Math.max(0, Math.min(H - B, y(refs[0])) - Math.max(T, y(refs[1])))} fill="var(--green)" opacity="0.08" />
              )}
              {refs[0] !== undefined && refs[1] !== undefined && <text x={W - R} y={12} textAnchor="end" className="chart-tick">faixa verde = referência {fmtNum(refs[0])}–{fmtNum(refs[1])}</text>}
              <defs>
                {group.map((s) => {
                  const color = COLORS[series.indexOf(s) % COLORS.length];
                  return (
                    <linearGradient key={s.code} id={`g-${gi}-${series.indexOf(s)}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={color} stopOpacity={group.length === 1 ? 0.28 : 0.1} />
                      <stop offset="100%" stopColor={color} stopOpacity="0" />
                    </linearGradient>
                  );
                })}
              </defs>
              {ticks.map((tv, i) => (
                <g key={i}>
                  <line x1={L} x2={W - R} y1={y(tv)} y2={y(tv)} stroke="var(--sep)" strokeDasharray="2 4" />
                </g>
              ))}
              {events.filter((e) => (!from || e.date >= from) && (!e.codes || group.some((s) => e.codes!.includes(s.code)))).map((e, i, arr) => {
                const ex = x(evTime(e));
                if (e.kind === 'tx') {
                  // vários componentes no mesmo dia: rótulos empilhados
                  const k = arr.slice(0, i).filter((o) => o.kind === 'tx' && evTime(o) === evTime(e)).length;
                  const w = e.label.length * 6.2 + 12;
                  const lx = Math.min(Math.max(ex, L + w / 2), W - R - w / 2);
                  return (
                    <g key={i} aria-label={`Transfusão ${e.label} em ${fmtBRShort(e.date)}`}>
                      <title>{`${fmtBRShort(e.date)} · Transfusão ${e.label}`}</title>
                      <line x1={ex} x2={ex} y1={T - 4} y2={H - B} stroke="var(--red)" strokeWidth="1.6" strokeDasharray="4 3" />
                      <rect x={lx - w / 2} y={T - 22 - k * 18} width={w} height={16} rx={8} fill="var(--red)" />
                      <text x={lx} y={T - 10.5 - k * 18} textAnchor="middle" className="chart-val">{e.label}</text>
                    </g>
                  );
                }
                return (
                  <g key={i}>
                    <title>{`${fmtBRShort(e.date)} · ${e.label}`}</title>
                    <line x1={ex} x2={ex} y1={T} y2={H - B} stroke="var(--purple)" strokeDasharray="3 3" />
                    <line x1={ex} x2={ex} y1={T} y2={H - B} stroke="transparent" strokeWidth={10} />
                  </g>
                );
              })}
              {group.map((s) => {
                const color = COLORS[series.indexOf(s) % COLORS.length];
                const xy = s.pts.map((p) => [x(p.t), y(p.v)] as [number, number]);
                const line = smoothPath(xy);
                const base = H - B;
                return (
                  <g key={s.code}>
                    {xy.length > 1 && <path d={`${line} L${xy[xy.length - 1][0]},${base} L${xy[0][0]},${base} Z`} fill={`url(#g-${gi}-${series.indexOf(s)})`} stroke="none" />}
                    <path d={line} fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                );
              })}
              {pointLabels(group.map((s) => ({ color: COLORS[series.indexOf(s) % COLORS.length], pts: s.pts.map((p) => ({ x: x(p.t), y: y(p.v), text: labelOf(p.r), ab: abnormality(p.r) })) })), T, H - B, W).map((l) => (
                <g key={l.key} onClick={() => setSel({ code: group[l.si].code, i: l.pi })} style={{ cursor: 'pointer' }}>
                  <circle cx={l.px} cy={l.py} r={sel?.code === group[l.si].code && sel.i === l.pi ? 6.5 : 5} fill="var(--card)" stroke={l.ab ? (l.ab === 'low' ? 'var(--accent)' : 'var(--red)') : l.color} strokeWidth="2.6" />
                  {l.show && (
                    <>
                      <rect x={l.lx - l.w / 2} y={l.ly - 9} width={l.w} height={17} rx={8.5} fill={l.ab ? (l.ab === 'low' ? 'var(--accent)' : 'var(--red)') : l.color} />
                      <text x={l.lx} y={l.ly + 3.6} textAnchor="middle" className="chart-val">{l.text}</text>
                    </>
                  )}
                </g>
              ))}
              {xTicks(allT, x, multiYear).map(({ t, label }) => (
                <text key={t} x={x(t)} y={H - 10} textAnchor="middle">{label}</text>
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
                  {(() => {
                    const tx = events.filter((e) => e.kind === 'tx' && e.codes?.includes(s.code) && (!pr || evTime(e) > pr.t) && evTime(e) < p.t);
                    return pr && tx.length > 0 && <div style={{ color: 'var(--red)', fontWeight: 600 }}>Transfusão entre as coletas: {tx.map((e) => `${e.label} (${fmtBRShort(e.date)})`).join(', ')} · variação {brNumber(+(p.v - pr.v).toFixed(2))}</div>;
                  })()}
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

/** Valor exibido no ponto (o próprio resultado, sem arredondar além do laudo). */
function labelOf(r: LabResult): string {
  return `${r.display}${r.unit === '%' ? '%' : ''}`;
}

/** Curva suave sem "ultrapassar" os valores reais (interpolação monotônica de Fritsch–Carlson). */
function smoothPath(p: [number, number][]): string {
  if (!p.length) return '';
  if (p.length < 3) return p.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join(' ');
  const n = p.length;
  const d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  let out = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (p[i + 1][0] - p[i][0]) / 3;
    out += ` C${p[i][0] + dx},${p[i][1] + m[i] * dx} ${p[i + 1][0] - dx},${p[i + 1][1] - m[i + 1] * dx} ${p[i + 1][0]},${p[i + 1][1]}`;
  }
  return out;
}

type PointIn = { x: number; y: number; text: string; ab: ReturnType<typeof abnormality> };
/** Etiquetas de valor sobre os pontos: acima (ou abaixo em vales/topo), sem sobreposição; o último ponto sempre aparece. */
function pointLabels(groups: { color: string; pts: PointIn[] }[], top: number, bottom: number, width: number) {
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const out: { key: string; si: number; pi: number; px: number; py: number; lx: number; ly: number; w: number; text: string; color: string; ab: PointIn['ab']; show: boolean }[] = [];
  const order: [number, number][] = [];
  groups.forEach((g, si) => { if (g.pts.length) order.push([si, g.pts.length - 1]); g.pts.forEach((_, pi) => { if (pi !== g.pts.length - 1) order.push([si, pi]); }); });
  for (const [si, pi] of order) {
    const g = groups[si], p = g.pts[pi];
    const w = Math.max(24, p.text.length * 6.6 + 12);
    const prev = g.pts[pi - 1], next = g.pts[pi + 1];
    const valley = (prev ? p.y > prev.y : true) && (next ? p.y > next.y : true) && (prev || next);
    const sides = valley && p.y + 20 < bottom ? [1, -1] : [-1, 1];
    const lx = Math.min(width - w / 2 - 1, Math.max(w / 2 + 1, p.x));
    let show = false, ly = 0;
    for (const sd of sides) {
      const cy = p.y + sd * 17;
      if (cy - 9 < top - 26 || cy + 9 > bottom + 2) continue;
      const box = { x0: lx - w / 2 - 2, x1: lx + w / 2 + 2, y0: cy - 10, y1: cy + 10 };
      if (placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
      placed.push(box); show = true; ly = cy; break;
    }
    out.push({ key: `${si}-${pi}`, si, pi, px: p.x, py: p.y, lx, ly, w, text: p.text, color: g.color, ab: p.ab, show });
  }
  return out.sort((a, b) => a.si - b.si || a.pi - b.pi);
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
