import { describe, it, expect } from 'vitest';
import { parseTransfusionText, txChartEvents, txDayLabel, txLine, txResponse } from '../src/core/transfusion';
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
});
