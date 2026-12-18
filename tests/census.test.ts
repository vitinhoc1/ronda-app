import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { censusRows, censusToRecord, parseTSV, reflow } from '../src/core/census';
import { detectGrid } from '../src/services/tableOcr';
import { parseLabText } from '../src/core/labs/parse';
import { splitImagingList } from '../src/core/imaging';
import { censusProcedureExams, parseCensusExams } from '../src/core/census';

const fx = JSON.parse(readFileSync(new URL('./fixtures/censo-linha.json', import.meta.url), 'utf8')) as { cells: string[]; header: string[] };

describe('censo (print de planilha) → prontuário', () => {
  const rows = censusRows([fx.cells, ['C2'], fx.header]);
  const r = censusToRecord(rows[0], '2026-12-17');
  const s = r.latest!.sections;

  it('acha o paciente, o setor e a identificação', () => {
    expect(rows).toHaveLength(1);
    expect(rows[0].sector).toBe('C2');
    expect(r.identification).toEqual({ name: 'MARIA TESTE FICTICIA', age: 48, bed: '305 CT' });
    expect(r.admitDate).toBe('2026-11-20');
    expect(s.dih).toBe('20/11 - 10/12 13/12');
  });

  it('HD e caso com as linhas quebradas unidas', () => {
    expect(s.hd).toContain('ABD AGUDO POR DEISCÊNCIA DE ANASTOMOSE');
    expect(s.hd).toContain('EM GASTROENTEROANASTOMOSE.');
    expect(s.hd).toContain('RUTHERFORD III');
    expect(s.hpma).toContain('- LÍQUIDO SERO PURULENTO PELA CAVIDADE');
    expect(s.hpma).toContain('DECISÃO CIRÚRGICA:');
  });

  it('antecedentes separados', () => {
    expect(s.ap).toBe('HAS');
    expect(s.meds).toContain('ENALAPRIL 5 MG');
    expect(s.alergias).toMatch(/NEGA ALERGIAS/);
    expect(s.habitos).toMatch(/TABAGISMO/);
    expect(s.cirurgicos).toContain('BARIÁTRICA HÁ 17 ANOS');
    expect(s.cirurgicos).toContain('GASTRECTOMIA TOTAL');
  });

  it('exames de sangue por data (cada linha uma coleta), imagem à parte, anotações e transfusão', () => {
    expect(s.labs!.split('\n')).toHaveLength(4);
    const p = parseLabText(s.labs!, { refDate: '2026-12-17' });
    const by = (d: string) => p.results.filter((x) => x.collectedDate === d && x.code === 'HB').map((x) => x.display);
    expect(by('2026-12-10')).toEqual(['5,9', '5,1']);
    expect(p.results.find((x) => x.code === 'PLAQ' && x.collectedDate === '2026-12-08')?.value).toBe(254000);
    // TC da coluna EXAMES + EDA intraoperatória escrita junto ao procedimento de 16/12 (só o texto do censo)
    expect(s.complementares).toBe('16/12 - TC ABDOME C/C: COLEÇÃO PÉLVICA DE 3 CM\n16/12/2026 - EDA INTRAOP: ULCERA FORREST 3 EM GASTROENTEROANASTOMOSE');
    const img = splitImagingList(s.complementares!, '2026-12-17');
    expect(img.map((e) => [e.kind, e.date])).toEqual([['TC', '2026-12-16'], ['ENDOSCOPIA', '2026-12-16']]);
    expect(s.evolucao).toContain('DIA 11/12 RECEBEU 2CH');
    expect(s.evolucao).toContain('15/12: AGUARDO COLETAR HEMOGRAMA');
    expect(r.census.events).toEqual([{ date: '2026-12-11', label: 'Transfusão: 2CH' }]);
  });

  it('prescrição resumida, ATB com o dia, SSVV alterado e procedimentos datados; sem exame físico inventado', () => {
    expect(r.census.atb.map((x) => [x.drug, x.day, x.planned])).toEqual([['VANCO', 10, 10], ['MERO', 10, 10]]);
    // a coluna DIETA | ANALGESIA | ATB | CONTROLES é a prescrição resumida; SSVV é o sinal vital alterado
    expect(r.census.prescription.map((i) => i.text)).toContain('GERAL');
    expect(r.census.prescription.some((i) => /FC|SSVV/.test(i.text))).toBe(false);
    expect(s.evolucao ?? '').not.toContain('GERAL');
    expect(s.sinaisVitais).toBe('FC ATE 105');
    expect(r.vitals).toEqual({ fc: 'até 105' });
    expect(s.exameFisico).toBeUndefined();
    expect(r.census.procedures).toEqual([
      { name: 'AMPUTAÇÃO TRANSRADIAL DE MSD + EDA INTRAOP ULCERA FORREST 3 EM GASTROENTEROANASTOMOSE', date: '2026-12-16' },
      { name: 'LAPAROTOMIA EXPLORADORA DEVIDO ABSCESSO EM PELVE', date: '2026-11-20' },
    ]);
    expect(s.condutas).toContain('CURATIVO SECO DIARIO');
    expect(s.condutas).toContain('+ EDA INTRA OP');
  });

  it('sem data no censo: nenhuma data presumida para a evolução', () => {
    expect(r.latest!.date).toBeUndefined();
  });
});

describe('planilha colada (Google Planilhas / Excel)', () => {
  it('células com várias linhas entre aspas', () => {
    const q = (c: string) => `"${c.replace(/"/g, '""')}"`;
    const text = [fx.header.join('\t'), fx.cells.map(q).join('\t')].join('\n');
    const t = parseTSV(text)!;
    expect(t).toHaveLength(2);
    const rows = censusRows(t);
    expect(rows[0].name).toBe('MARIA TESTE FICTICIA');
    expect(rows[0].cells.conduta).toContain('FULANO FICTICIO');
  });
  it('texto comum não vira tabela', () => {
    expect(parseTSV('HD: COLECISTITE\nCONDUTA: CPRE')).toBeUndefined();
  });
});

describe('reflow', () => {
  it('não une linhas que começam com marcador ou data', () => {
    expect(reflow('- 08/12: HB 7 | PLAQ\n254.000\n- 10/12: HB 8')).toEqual(['- 08/12: HB 7 | PLAQ 254.000', '- 10/12: HB 8']);
  });
});

describe('grade da tabela na imagem', () => {
  it('acha linhas e colunas; faixa sem divisões vira uma célula', () => {
    const w = 300, h = 200;
    const m = new Uint8Array(w * h);
    const hline = (y: number) => { for (let x = 10; x < 290; x++) m[y * w + x] = 1; };
    const vline = (x: number, y0: number, y1: number) => { for (let y = y0; y <= y1; y++) m[y * w + x] = 1; };
    [10, 120, 160, 190].forEach(hline);
    [10, 100, 200, 289].forEach((x) => vline(x, 10, 120));
    vline(10, 120, 190); vline(289, 120, 190);
    [100, 200].forEach((x) => vline(x, 160, 190));
    for (let x = 30; x < 60; x += 2) m[50 * w + x] = 1; // texto
    const g = detectGrid(m, w, h);
    expect(g.map((r) => r.length)).toEqual([3, 1, 3]);
    expect(g[0][1]).toEqual({ x0: 102, y0: 12, x1: 198, y1: 118 });
  });
});

describe('correções de OCR do censo', () => {
  it('"H DIH" (# lido como H) e "K4,2" sem espaço', () => {
    const rows = censusRows([fx.cells, fx.header]);
    const r = censusToRecord(rows[0], '2026-12-17');
    expect(r.admitDate).toBe('2026-11-20');
    const p = parseLabText(r.latest!.sections.labs!, { refDate: '2026-12-17' });
    expect(p.results.find((x) => x.code === 'K' && x.collectedDate === '2026-12-15')?.display).toBe('4,2');
  });
});

describe('identificação: leito com letra e "#" lido como "*"', () => {
  it('"410 A" é leito, 67 é idade', () => {
    const rows = censusRows([['410 A\n\nJOSE FICTICIO SILVA\n67\n\n& DIH: 12/12\n\nHD: COLECISTITE AGUDA\n-- PO COLECISTECTOMIA VLP\n(14/12)', 'ESTAVEL', '- NEGA ALERGIAS.', '- 16/12: HB 12,1 | HT 36,0', 'CEFTRIAXONA D3/7', 'ALTA AMANHA']]);
    const r = censusToRecord(rows[0], '2026-12-17');
    expect(r.identification).toEqual({ name: 'JOSE FICTICIO SILVA', age: 67, bed: '410 A' });
    expect(r.admitDate).toBe('2026-12-12');
    expect(r.census.procedures).toEqual([{ name: 'COLECISTECTOMIA VLP', date: '2026-12-14' }]);
    expect(r.census.atb[0]).toMatchObject({ drug: 'CEFTRIAXONA', day: 3, planned: 7 });
  });
});

describe('censo: coluna EXAMES com gasometria e leitura imperfeita do OCR', () => {
  it('SAT 02, GUC, PO235, LACT, GL e CO2T reconhecidos na data escrita', () => {
    const ex = parseCensusExams('- 08/12: HB 7,0 | GASOA PH 7,37 | PCO2 37 | PO235 |\nHCO3 21,4 | BE -3,6 | CO2T 22,5 | SAT 02 65% | LACT 1,3 | GUC 71 | MG 2,0\n\n- 15/12: HB 8,5 | URE 41 |\nGL 123', undefined, '2026-12-17');
    expect(ex.labs).toHaveLength(2);
    const p = parseLabText(ex.labs.join('\n'), { refDate: '2026-12-17' });
    const v = (d: string, c: string) => p.results.find((x) => x.collectedDate === d && x.code === c)?.value;
    expect(v('2026-12-08', 'PO2')).toBe(35);
    expect(v('2026-12-08', 'SATO2')).toBe(65);
    expect(v('2026-12-08', 'LACT')).toBe(1.3);
    expect(v('2026-12-08', 'GLIC')).toBe(71);
    expect(v('2026-12-08', 'CO2T')).toBe(22.5);
    expect(v('2026-12-08', 'BE')).toBe(-3.6);
    expect(v('2026-12-15', 'GLIC')).toBe(123);
  });

  it('exame junto a procedimento: só com a parte "+ EXAME"; procedimento sem exame não gera nada', () => {
    expect(censusProcedureExams([{ name: 'LAPAROTOMIA EXPLORADORA', date: '2026-11-20' }])).toEqual([]);
    expect(censusProcedureExams([{ name: 'GASTROSTOMIA + EDA', date: '2026-12-01' }])).toEqual(['01/12/2026 - EDA: realizada (sem descrição no censo)']);
  });
});

describe('censo: título de coluna não lido pelo OCR', () => {
  it('coluna EXAMES sem título continua sendo lida (papel pela ordem padrão)', () => {
    const header = fx.header.map((h) => (h === 'EXAMES' ? '' : h));
    const rows = censusRows([fx.cells, ['C2'], header]);
    expect(rows).toHaveLength(1);
    expect(rows[0].cells.exames).toContain('08/12: HB 7,0');
    const r = censusToRecord(rows[0], '2026-12-17');
    expect(r.latest!.sections.labs!.split('\n')).toHaveLength(4);
  });

  it('dois títulos não lidos: ordem padrão por posição', () => {
    const header = fx.header.map((h) => (h === 'EXAMES' || h === 'CASO:' ? '' : h));
    const rows = censusRows([fx.cells, header]);
    expect(rows[0].cells.caso).toContain('ACHADO CIRÚRGICO');
    expect(rows[0].cells.exames).toContain('08/12');
  });
});
