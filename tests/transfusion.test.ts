import { describe, it, expect } from 'vitest';
import { addPickedTransfusions, parseTransfusionText, transfusionsInText, txChartEvents, txDayLabel, txLine, txPicks, txResponse } from '../src/core/transfusion';
import type { LabResult, Transfusion } from '../src/core/types';

const lab = (code: string, date: string, value: number, time?: string): LabResult => ({ id: `${code}${date}${time ?? ''}`, admissionId: 'a', code, name: code, value, display: String(value).replace('.', ','), collectedDate: date, collectedTime: time } as LabResult);
const tx = (id: string, date: string, component: Transfusion['component'], units: number, time?: string): Transfusion => ({ id, date, component, units, time, at: '' });

describe('hemotransfusão', () => {
  it('lê quantidade e componente do texto (censo/evolução)', () => {
    expect(parseTransfusionText('Transfusão: 2CH')).toEqual([{ component: 'CH', units: 2 }]);
    expect(parseTransfusionText('RECEBEU 2 CH + 1 CP')).toEqual([{ component: 'CH', units: 2 }, { component: 'CP', units: 1 }]);
    expect(parseTransfusionText('1 CONCENTRADO DE PLAQUETAS')).toEqual([{ component: 'CP', units: 1 }]);
    expect(parseTransfusionText('2 BOLSAS DE CH')).toEqual([{ component: 'CH', units: 2 }]);
    expect(parseTransfusionText('4 UI PFC e 10 UI de crioprecipitado')).toEqual([{ component: 'PFC', units: 4 }, { component: 'CRIO', units: 10 }]);
    // sem número não vira registro (não se inventa a quantidade)
    expect(parseTransfusionText('TRANSFUNDIDO CH')).toEqual([]);
  });

  it('soma por dia e componente; marcador só nas curvas dos exames ligados', () => {
    const xs = [tx('1', '2026-12-15', 'CH', 1, '08:00'), tx('2', '2026-12-15', 'CH', 1, '20:00'), tx('3', '2026-12-15', 'CP', 1)];
    expect(txDayLabel(xs)).toBe('2 CH + 1 CP');
    expect(txChartEvents(xs)).toEqual([
      { date: '2026-12-15', label: '2 CH', codes: ['HB', 'HT'], kind: 'tx' },
      { date: '2026-12-15', label: '1 CP', codes: ['PLAQ'], kind: 'tx' },
    ]);
    expect(txLine(xs)).toBe('HEMOTRANSFUSÕES: 15/12 2 CH + 1 CP');
    expect(txLine(xs, '2026-12-16')).toBe('');
  });

  it('controle hematimétrico: última coleta antes e primeira depois, com a variação medida', () => {
    const labs = [lab('HB', '2026-12-14', 7.4), lab('HB', '2026-12-15', 6.8, '06:00'), lab('HT', '2026-12-15', 20.1, '06:00'),
      lab('HB', '2026-12-16', 8.9, '06:00'), lab('HT', '2026-12-16', 26.5, '06:00'), lab('HB', '2026-12-17', 8.6)];
    const t = tx('1', '2026-12-15', 'CH', 2, '10:00');
    const r = txResponse(t, labs, [t]);
    expect(r.map((x) => [x.code, x.before?.display, x.after?.display, x.delta])).toEqual([['HB', '6,8', '8,9', 2.1], ['HT', '20,1', '26,5', 6.4]]);
  });

  it('depois = até a próxima transfusão do mesmo componente; sem coleta depois fica em aberto', () => {
    const labs = [lab('PLAQ', '2026-12-15', 18000, '06:00'), lab('PLAQ', '2026-12-17', 45000)];
    const a = tx('1', '2026-12-15', 'CP', 1, '10:00');
    const b = tx('2', '2026-12-16', 'CP', 1, '10:00');
    expect(txResponse(a, labs, [a, b])[0].after).toBeUndefined();
    expect(txResponse(b, labs, [a, b])[0].after?.display).toBe('45000');
    expect(txResponse(tx('3', '2026-12-15', 'PFC', 2), labs, [])).toEqual([]);
  });

  it('reconhece a transfusão escrita junto dos exames, com a data da linha', () => {
    const t = `- 14/12: HB 6,9 | HT 21 | PLAQ 18000
- 15/12: 2CH | HB 8,0 | HT 24 | PLAQ 120000
16/12 (PÓS 2 CH): HB 8,4 | HT 26
RECEBEU 1 CP
17/12: SOLICITO 2 CH
18/12/2026 - DIPIRONA 1 CP 6/6H`;
    const f = transfusionsInText(t, '2026-12-18');
    expect(f.map((x) => [x.date, `${x.units} ${x.component}`, !!x.doubt])).toEqual([
      ['2026-12-15', '2 CH', false],
      ['2026-12-16', '1 CP', false], // linha sem data: a da última linha datada
      ['2026-12-17', '2 CH', true], // solicitação, não transfusão feita
      ['2026-12-18', '1 CP', true], // "1 CP" de comprimido
    ]);
    // "PÓS 2 CH" sozinho (sem a transfusão antes): transfusão antes das coletas do dia
    const p = transfusionsInText('16/12 (PÓS 2 CH): HB 8,4', '2026-12-18');
    expect(p).toEqual([expect.objectContaining({ date: '2026-12-16', units: 2, component: 'CH', beforeLabs: true })]);
    // "28/12" lido em janeiro é do ano anterior
    expect(transfusionsInText('28/12: 1 PFC', '2027-01-03')[0].date).toBe('2026-12-28');
  });

  it('registra só as marcadas, sem duplicar; "PÓS" conta as coletas do dia como depois', () => {
    const picks = txPicks(transfusionsInText('- 15/12: 2CH | HB 8,0\n17/12: SOLICITO 2 CH\nRECEBEU 1 CP', '2026-12-18'));
    const adm: { transfusions?: Transfusion[] } = { transfusions: [tx('x', '2026-12-17', 'CP', 1)] };
    let k = 0;
    expect(addPickedTransfusions(adm, picks, 'teste', () => `n${k++}`)).toBe(1); // 2 CH; o CP de 17/12 já existia; a solicitação fica fora
    expect(adm.transfusions!.map((x) => `${x.date} ${x.units} ${x.component}`)).toEqual(['2026-12-17 1 CP', '2026-12-15 2 CH']);
    const labs = [lab('HB', '2026-12-16', 7.1), lab('HB', '2026-12-16', 8.4, '13:00')];
    const post = { ...tx('p', '2026-12-16', 'CH', 2), beforeLabs: true };
    expect(txResponse(post, labs, [post])[0].before).toBeUndefined();
    expect(txResponse(post, labs, [post])[0].after?.display).toBe('7,1');
  });
});

import { txChartPos, txGaps } from '../src/core/transfusion';

describe('transfusão entre valores de HB na curva', () => {
  const T = (k: string) => new Date(`${k}:00`).getTime();
  const labs = [lab('HB', '2026-12-14', 7.4), lab('HB', '2026-12-15', 6.8, '06:00'), lab('HB', '2026-12-16', 8.9, '06:00'), lab('HB', '2026-12-17', 8.6)];

  it('sem hora, no mesmo dia da coleta: fica no meio entre o valor de antes e o de depois', () => {
    const t = tx('1', '2026-12-15', 'CH', 1);
    const pos = txChartPos(t, labs, [t]);
    expect(pos).toBeGreaterThan(T('2026-12-15T06:00'));
    expect(pos).toBeLessThan(T('2026-12-16T06:00'));
  });

  it('lista os espaços e a escolha muda a posição e o controle (antes → depois)', () => {
    const t = tx('1', '2026-12-15', 'CH', 1);
    const gaps = txGaps(t, labs);
    expect(gaps.map((g) => [g.before.display, g.next.display])).toEqual([['7,4', '6,8'], ['6,8', '8,9'], ['8,9', '8,6']]);
    const chosen = { ...t, gapAfter: gaps[0].after };
    const pos = txChartPos(chosen, labs, [chosen]);
    expect(pos).toBeGreaterThan(T('2026-12-14T12:00'));
    expect(pos).toBeLessThan(T('2026-12-15T06:00'));
    const r = txResponse(chosen, labs, [chosen]);
    expect([r[0].before?.display, r[0].after?.display]).toEqual(['7,4', '6,8']);
  });

  it('marcadores com posição quando há exames; agrupa só transfusões do mesmo espaço', () => {
    const a1 = tx('1', '2026-12-15', 'CH', 1), a2 = { ...tx('2', '2026-12-15', 'CH', 1), gapAfter: '2026-12-14T12:00' };
    const ev = txChartEvents([a1, a2], labs);
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => typeof e.t === 'number')).toBe(true);
  });
});
