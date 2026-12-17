import { describe, expect, it } from 'vitest';
import { parseLabText, parseBRNumber, stripHtml } from '../src/core/labs/parse';
import { formatLabLine, currentLabs, abnormality } from '../src/core/labs/format';
import type { LabResult } from '../src/core/types';

const toResults = (txt: string, defaultDate?: string) =>
  parseLabText(txt, { defaultDate }).results.map((r, i) => ({ ...r, id: String(i), admissionId: 'a', importedAt: '', source: 'texto', collectedDate: r.collectedDate ?? '' }) as LabResult);

const SAMPLE = `
LABORATÓRIO CIENTÍFICO - Pedido 998877  Atendimento 123456
Paciente: FULANO FICTÍCIO DE TESTE   Data Nasc.: 01/02/1960
Data da coleta: 15/12/2026 06:10     Liberado em: 15/12/2026 09:45
HEMOGRAMA COMPLETO
Hemácias ..........: 3,45 milhões/mm³        4,50 a 5,90
Hemoglobina .......: 10,6 g/dL  L      13,5 a 17,5
Hematócrito .......: 32,6 %   L        39,0 a 50,0
VCM ...............: 94,5 fL
Leucócitos ........: 6.500 /mm³        4.000 a 11.000
Neutrófilos .......: 81,8 %   5.317 /mm³
Granulócitos imaturos: 0,5 %
Linfócitos ........: 10,2 %   663 /mm³
Plaquetas .........: 193.000 /mm³      150.000 a 450.000
Bilirrubina total..: 1,20 mg/dL     0,20 a 1,20
Bilirrubina direta.: 1,00 mg/dL  H   até 0,30
Bilirrubina indireta: 0,20 mg/dL
Creatinina ........: 1,00 mg/dL     0,70 a 1,20
TFG (CKD-EPI 2021) : 74,22 mL/min/1,73m²
Proteína C reativa : 15,40 mg/dL  H   inferior a 0,50
Potássio ..........: 4,0 mEq/L      3,5 a 5,1
Sódio .............: 146 mEq/L  H   136 a 145
Tempo de protrombina: 14,10 seg
Atividade de protrombina: 78 %
RNI ...............: 1,07
TTPA ..............: 39,3 seg
Ureia .............: 56 mg/dL
Assinado eletronicamente por Dr. Exemplo CRM 00000 em 15/12/2026 09:45
`;

describe('números BR', () => {
  it('preserva casas decimais e milhares', () => {
    expect(parseBRNumber('1,20')).toMatchObject({ value: 1.2, display: '1,20' });
    expect(parseBRNumber('6.500')).toMatchObject({ value: 6500, display: '6500' });
    expect(parseBRNumber('193.000')).toMatchObject({ value: 193000, display: '193000' });
    expect(parseBRNumber('1.234,5')).toMatchObject({ value: 1234.5, display: '1234,5' });
    expect(parseBRNumber('14.10')).toMatchObject({ value: 14.1, display: '14,10' });
  });
});

describe('HTML', () => {
  it('remove tags sem perder conteúdo', () => {
    const t = stripHtml('<table><tr><td>Hemoglobina</td><td><b>10,6</b> g/dL</td></tr><tr><td>Pot&aacute;ssio</td><td>4,0</td></tr></table>');
    expect(t).toContain('Hemoglobina');
    expect(t).toContain('10,6');
    expect(t).toContain('Potássio');
    expect(t).not.toMatch(/<|>/);
  });
  it('extrai exames de HTML', () => {
    const r = parseLabText('<p>Coleta: 10/12/2026</p><table><tr><td>Hemoglobina</td><td>11,2</td></tr><tr><td>S&oacute;dio</td><td>140</td></tr></table>');
    expect(r.results.map((x) => [x.code, x.display, x.collectedDate])).toEqual([['HB', '11,2', '2026-12-10'], ['NA', '140', '2026-12-10']]);
  });
});

describe('extração e linha padronizada', () => {
  it('gera a linha no padrão exigido', () => {
    const res = toResults(SAMPLE);
    const line = formatLabLine(res, '2026-12-15');
    expect(line).toBe('15/12/2026 – HB 10,6 | HT 32,6 | LEUCO 6500 | LINF 10,2% | PLAQ 193000 | BT 1,20 | BD 1,00 | BI 0,20 | CREAT 1,00 | TFG 74,22 | PCR 15,40 | K 4,0 | NA 146 | TP 14,10 | RNI 1,07 | TTPA 39,3 | URE 56 | NEUT 81,8% | GI 0,5% | AP 78%');
  });
  it('não confunde neutrófilos com segmentados nem GI com bastonetes', () => {
    const res = toResults(SAMPLE);
    expect(res.find((r) => r.code === 'SEG')).toBeUndefined();
    expect(res.find((r) => r.code === 'BAST')).toBeUndefined();
    expect(res.find((r) => r.code === 'NEUT')?.display).toBe('81,8');
    expect(res.find((r) => r.code === 'NEUT_ABS')?.display).toBe('5317');
    expect(res.find((r) => r.code === 'GI')).toBeDefined();
  });
  it('não cria exame ausente com zero', () => {
    const res = toResults(SAMPLE);
    expect(res.find((r) => r.code === 'MG')).toBeUndefined();
    expect(res.find((r) => r.code === 'CEA')).toBeUndefined();
  });
  it('usa data da coleta, não liberação nem nascimento', () => {
    const r = parseLabText(SAMPLE);
    expect(r.dates).toEqual(['2026-12-15']);
    expect(r.results.every((x) => x.collectedTime === '06:10')).toBe(true);
    expect(r.results[0].releasedAt).toContain('2026-12-15');
  });
  it('captura referência e flags', () => {
    const res = toResults(SAMPLE);
    const hb = res.find((r) => r.code === 'HB')!;
    expect(hb.refLow).toBe(13.5);
    expect(hb.refHigh).toBe(17.5);
    expect(hb.flag).toBe('L');
    expect(abnormality(hb)).toBe('low');
    const pcr = res.find((r) => r.code === 'PCR')!;
    expect(pcr.refHigh).toBe(0.5);
    expect(abnormality(pcr)).toBe('high');
  });
  it('separa segmentados e bastonetes quando discriminados', () => {
    const res = toResults(`Coleta 16/12/2026\nBastonetes 3 %\nSegmentados 70 % 4.900 /mm³\nLinfócitos 20%`);
    expect(formatLabLine(res, '2026-12-16')).toBe('16/12/2026 – BAST 3% | SEG 70% | LINF 20%');
  });
});

describe('duplicidades, correções e datas', () => {
  it('elimina duplicidade idêntica', () => {
    const r = parseLabText('Coleta: 15/12/2026\nPotássio 4,0\nPotássio 4,0');
    expect(r.results.filter((x) => x.code === 'K')).toHaveLength(1);
  });
  it('marca divergência para conferência', () => {
    const r = parseLabText('Coleta: 15/12/2026\nPotássio 4,0\nPotássio 5,8');
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0].values).toEqual(['4,0', '5,8']);
  });
  it('prioriza resultado corrigido', () => {
    const r = parseLabText('Coleta: 15/12/2026\nPotássio 6,9\nPotássio 4,1 (resultado corrigido)');
    expect(r.results.filter((x) => x.code === 'K').map((x) => x.display)).toEqual(['4,1']);
  });
  it('identifica parcial', () => {
    const r = parseLabText('LAUDO PARCIAL\nColeta: 15/12/2026\nHemoglobina 9,0');
    expect(r.results[0].status).toBe('parcial');
  });
  it('separa exames por data (relatório com várias coletas)', () => {
    const res = toResults('Data da coleta: 12/12/2026\nHemoglobina 12,0\nCreatinina 0,9\n\nData da coleta: 15/12/2026\nHemoglobina 10,6\nCreatinina 1,0');
    expect(formatLabLine(res, '2026-12-12')).toBe('12/12/2026 – HB 12,0 | CREAT 0,9');
    expect(formatLabLine(res, '2026-12-15')).toBe('15/12/2026 – HB 10,6 | CREAT 1,0');
  });
  it('lê tabela cumulativa com colunas de datas', () => {
    const r = parseLabText('Exame\t13/12/2026\t14/12/2026\t15/12/2026\nHemoglobina\t12,1\t11,0\t10,6\nPCR\t20,1\t18,0\t15,4');
    expect(r.dates).toEqual(['2026-12-13', '2026-12-14', '2026-12-15']);
    expect(r.results.filter((x) => x.code === 'HB').map((x) => x.display)).toEqual(['12,1', '11,0', '10,6']);
  });
  it('resultado anterior inline vai para o histórico', () => {
    const r = parseLabText('Coleta: 15/12/2026\nHemoglobina 10,6 g/dL   Resultado anterior: 11,8 em 12/12/2026');
    const hist = r.results.find((x) => x.historical);
    expect(hist?.collectedDate).toBe('2026-12-12');
    expect(hist?.display).toBe('11,8');
  });
  it('sem data: avisa e não inventa', () => {
    const r = parseLabText('Hemoglobina 10,6');
    expect(r.undated).toBe(1);
    expect(r.results[0].collectedDate).toBeUndefined();
  });
  it('leucócitos em mil', () => {
    const r = parseLabText('Coleta 01/12/2026\nLeucócitos 12,5 mil/mm³');
    expect(r.results[0]).toMatchObject({ code: 'LEUCO', value: 12500, display: '12500' });
  });
  it('vários exames na mesma linha', () => {
    const r = parseLabText('Coleta 01/12/2026\nNa 138  K 3,2  Mg 1,8  Ureia 40');
    expect(r.results.map((x) => `${x.code}=${x.display}`)).toEqual(['NA=138', 'K=3,2', 'MG=1,8', 'URE=40']);
  });
});

describe('exames atuais x histórico', () => {
  it('usa a data da visita, senão os últimos com data original', () => {
    const res = toResults('Coleta 12/12/2026\nHemoglobina 12,0\nColeta 14/12/2026\nHemoglobina 11,0');
    expect(currentLabs(res, '2026-12-14')).toMatchObject({ isToday: true, date: '2026-12-14' });
    const c = currentLabs(res, '2026-12-16');
    expect(c.isToday).toBe(false);
    expect(c.date).toBe('2026-12-14');
  });
});

import { compareWithExisting } from '../src/core/labs/merge';
describe('mesclagem com resultados existentes', () => {
  const existing = toResults('Coleta 15/12/2026\nHemoglobina 10,6\nPotássio 4,0', undefined).map((r) => ({ ...r, status: r.code === 'K' ? 'parcial' : 'final' }) as LabResult);
  it('evita duplicidade, atualiza parcial, aponta divergência e novos', () => {
    const p = parseLabText('Coleta 15/12/2026\nHemoglobina 10,6\nPotássio 4,0\nSódio 140').results;
    expect(compareWithExisting(p, existing).map((d) => d.kind)).toEqual(['duplicado', 'atualiza', 'novo']);
    // mesmo dia sem horário e valor diferente: outra coleta (nunca juntar), não divergência
    const q = parseLabText('Coleta 15/12/2026\nHemoglobina 9,1').results;
    expect(compareWithExisting(q, existing).map((d) => [d.kind, d.parsed.sample])).toEqual([['novo', '2']]);
  });
});

describe('regressões do teste em navegador', () => {
  it('não lê o "a" da faixa de referência como flag de alteração', () => {
    const [hb] = parseLabText('Coleta 17/12/2026\nHEMOGLOBINA: 9,8 g/dL (13,5 a 17,5)').results;
    expect(hb.flag).not.toBe('A');
    expect(hb.refLow).toBe(13.5);
    expect(hb.refText).toBe('13,5 a 17,5');
    expect(abnormality(hb as unknown as LabResult)).toBeTruthy();
  });
  it('coletas em horários diferentes no mesmo dia não são divergência', () => {
    const a = parseLabText('Coleta 15/12/2026 06:00\nHemoglobina 10,6').results.map((r) => ({ ...r, id: 'x', importedAt: '', source: 'texto' }) as unknown as LabResult);
    const b = parseLabText('Coleta 15/12/2026 18:00\nHemoglobina 9,1').results;
    expect(compareWithExisting(b, a)[0].kind).toBe('novo');
    const c = parseLabText('Coleta 15/12/2026 06:00\nHemoglobina 9,1').results;
    expect(compareWithExisting(c, a)[0].kind).toBe('diverge');
  });
});
