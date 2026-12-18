import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { shortDateYear } from '../src/core/util';
import { parseLabText } from '../src/core/labs/parse';
import { transfusionsInText } from '../src/core/transfusion';
import { shortDate } from '../src/core/census';
import { plusOneYear, suspectYearShifts } from '../src/core/yearFix';
import { xTicks } from '../src/ui/components/Labs';
import type { LabResult } from '../src/core/types';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';

const lab = (id: string, code: string, d: string, v: number): LabResult => ({
  id, admissionId: 'a1', code, name: code, display: String(v).replace('.', ','), value: v, collectedDate: d,
  importedAt: '2026-12-18T10:00:00Z', status: 'final', source: 'texto',
});

describe('ano de datas curtas', () => {
  it('fica no ano da referência mesmo alguns dias depois dela', () => {
    expect(shortDateYear(17, 12, '2026-12-11')).toBe(2026);
    expect(shortDateYear(18, 12, '2026-12-11')).toBe(2026);
  });
  it('"28/12" lido em janeiro é do ano anterior', () => {
    expect(shortDateYear(28, 12, '2027-01-05')).toBe(2026);
    expect(shortDate('28/12', '2027-01-05')).toBe('2026-12-28');
  });
  it('exames de 17/12 importados com a visita em 11/12 ficam em 2026', () => {
    const r = parseLabText('- 11/12: HB 5,2\n- 17/12: HB 9,4\n- 18/12: HB 8,9', { refDate: '2026-12-11' });
    expect(r.dates).toEqual(expect.arrayContaining(['2026-12-11', '2026-12-17', '2026-12-18']));
    expect(r.dates.some((d) => d.startsWith('2025'))).toBe(false);
  });
  it('transfusão em texto com data depois da referência', () => {
    const f = transfusionsInText('17/12: TRANSFUNDIDO 1 CH', '2026-12-11');
    expect(f[0]?.date).toBe('2026-12-17');
  });
});

describe('datas salvas um ano antes', () => {
  const labs = [lab('l1', 'HB', '2026-12-09', 6.1), lab('l2', 'HB', '2026-12-11', 5.2), lab('l3', 'HB', '2025-12-17', 9.4), lab('l4', 'HB', '2025-12-18', 8.9)];
  const tx = [{ id: 't1', date: '2025-12-12', component: 'CH' as const, units: 1, at: '' }];
  it('com data de internação', () => {
    const s = suspectYearShifts({ admitDate: '2026-12-05', transfusions: tx }, labs, '2026-12-18');
    expect(s.map((x) => [x.from, x.to])).toEqual([['2025-12-12', '2026-12-12'], ['2025-12-17', '2026-12-17'], ['2025-12-18', '2026-12-18']]);
    expect(s[0].txIds).toEqual(['t1']);
    expect(s[1].labIds).toEqual(['l3']);
  });
  it('sem data de internação', () => {
    const s = suspectYearShifts({ transfusions: [] }, labs, '2026-12-18');
    expect(s.map((x) => x.from)).toEqual(['2025-12-17', '2025-12-18']);
  });
  it('não sugere data no futuro nem mexe em internação normal', () => {
    expect(suspectYearShifts({ admitDate: '2026-12-05' }, [lab('x', 'HB', '2025-12-25', 9)], '2026-12-18')).toEqual([]);
    expect(suspectYearShifts({ admitDate: '2026-12-05' }, labs.slice(0, 2), '2026-12-18')).toEqual([]);
    expect(suspectYearShifts({}, [lab('a', 'HB', '2026-01-10', 9), lab('b', 'HB', '2026-02-10', 9)], '2026-12-18')).toEqual([]);
  });
  it('29/02', () => expect(plusOneYear('2028-02-29')).toBe('2029-02-28'));
});

describe('eixo X da curva', () => {
  const t = (d: string, h = '12:00') => new Date(`${d}T${h}:00`).getTime();
  it('um rótulo por dia e sem encavalar; a última data sempre aparece', () => {
    const ts = [t('2026-11-20'), t('2026-12-11', '06:00'), t('2026-12-11', '18:00'), t('2026-12-17'), t('2026-12-18')];
    const t0 = ts[0], t1 = ts[ts.length - 1];
    const x = (v: number) => 22 + ((v - t0) / (t1 - t0)) * 296;
    const r = xTicks(ts, x, false).map((l) => l.label);
    expect(new Set(r).size).toBe(r.length);
    expect(r[r.length - 1]).toBe('18/12');
    expect(r).not.toContain('17/12'); // a 1 dia de 18/12: encavalaria
    expect(xTicks(ts, x, true)[0].label).toBe('20/11/26');
  });
});

describe('corrigir o ano (store)', () => {
  it('muda só a data; repetido idêntico na data certa sai; transfusão acompanha', async () => {
    const v = await Vault.create('demo', '482913', 1000);
    const st = new Store(v);
    const a = st.createPatientAdmission({ name: 'Paciente Ano Ficticio', age: 60, sex: 'M' }, { bedKey: 'E1|1310' });
    st.updateAdmission(a.id, (x) => { x.admitDate = '2026-12-05'; x.transfusions = [{ id: 't1', date: '2025-12-12', component: 'CH', units: 1, at: '' }]; });
    const mk = (d: string, v: number) => ({ code: 'HB', name: 'Hemoglobina', display: String(v).replace('.', ','), value: v, unit: 'g/dL', status: 'final' as const, line: '', collectedDate: d });
    st.addLabs(a.id, [mk('2026-12-11', 5.2), mk('2025-12-17', 9.4), mk('2025-12-18', 8.9), mk('2026-12-18', 8.9)], 'texto');
    const s1 = suspectYearShifts(st.admissions.get(a.id)!, st.labsOf(a.id), '2026-12-18');
    const r = st.fixYears(a.id, s1);
    expect(r).toEqual({ labs: 1, tx: 1, dup: 1 });
    expect(st.labsOf(a.id).map((l) => l.collectedDate).sort()).toEqual(['2026-12-11', '2026-12-17', '2026-12-18']);
    expect(st.admissions.get(a.id)!.transfusions![0].date).toBe('2026-12-12');
    expect(suspectYearShifts(st.admissions.get(a.id)!, st.labsOf(a.id), '2026-12-18')).toEqual([]);
    await st.flush(); v.close(); await Vault.wipe('demo');
  });
});
