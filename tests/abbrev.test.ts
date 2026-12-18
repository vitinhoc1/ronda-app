import { describe, expect, it } from 'vitest';
import { applyFixes, learnFixes, lookup, unknownAbbrevs } from '../src/core/abbrev';
import { parseCensusExams, parseCensusPrescription } from '../src/core/census';

describe('glossário de siglas', () => {
  it('embutidas e da equipe', () => {
    expect(lookup('svd')?.meaning).toBe('sonda vesical de demora');
    expect(lookup('HCTZ')?.cat).toBe('med');
    expect(lookup('XPTO', [{ abbr: 'XPTO', meaning: 'teste', cat: 'geral' }])?.custom).toBe(true);
  });
  it('siglas desconhecidas: só maiúsculas curtas, sem palavras comuns, ignoradas ou já conhecidas', () => {
    const t = 'PACIENTE EM BEG, SVD COM DIURESE. FAZER QWRT E ZZK 2X. HB 8,5. DOR LEVE. Texto livre com abc.';
    expect(unknownAbbrevs(t)).toEqual(['QWRT', 'ZZK']);
    expect(unknownAbbrevs(t, [{ abbr: 'QWRT', meaning: 'x', cat: 'geral' }], ['ZZK'])).toEqual([]);
  });
  it('ATB e imagem ensinados passam a ser reconhecidos no censo', () => {
    const custom = [{ abbr: 'CEFTA', meaning: 'ceftazidima-avibactam', cat: 'atb' as const }, { abbr: 'ANGIORM', meaning: 'angiorressonância', cat: 'imagem' as const }];
    expect(parseCensusPrescription('CEFTA D2/7', custom).atb).toEqual([{ drug: 'CEFTA', day: 2, planned: 7, text: 'CEFTA D2/7' }]);
    expect(parseCensusPrescription('CEFTA D2/7').atb).toEqual([]);
    expect(parseCensusExams('- 12/12: ANGIORM: SEM ALTERAÇÕES', undefined, '2026-12-17', custom).imaging).toEqual(['12/12 - ANGIORM: SEM ALTERAÇÕES']);
  });
});

describe('correções de leitura aprendidas', () => {
  it('aprende troca de letras e aplica na próxima leitura', () => {
    const f = learnFixes('SEM NECESSIDADE DE\nANTICAOGULAÇÃO PLENA', 'SEM NECESSIDADE DE\nANTICOAGULAÇÃO PLENA');
    expect(f).toEqual([{ from: 'ANTICAOGULAÇÃO', to: 'ANTICOAGULAÇÃO' }]);
    expect(applyFixes('sem anticaogulação. ANTICAOGULAÇÃO', f)).toBe('sem ANTICOAGULAÇÃO. ANTICOAGULAÇÃO');
  });
  it('não aprende reescritas (palavras diferentes) nem palavras curtas', () => {
    expect(learnFixes('PACIENTE ESTAVEL', 'PACIENTE GRAVE')).toEqual([]);
    expect(learnFixes('HB 7', 'HB 8')).toEqual([]);
    expect(learnFixes('LINHA A\nB', 'LINHA A')).toEqual([]);
  });
});
