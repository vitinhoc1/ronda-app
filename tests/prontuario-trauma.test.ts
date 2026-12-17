import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseRecord, splitSections } from '../src/core/prontuario';

const txt = readFileSync(new URL('./fixtures/admissao-trauma.txt', import.meta.url), 'utf8');

describe('admissão de trauma (ATLS: ABCDE + AMPLE)', () => {
  const r = parseRecord(txt);
  const m = r.merged;

  it('HPMA preservada, com L e A/E do AMPLE identificados', () => {
    expect(m.hpma).toMatch(/^PACIENTE TRAZIDO PELO SAMU/);
    expect(m.hpma).toContain('NEGA SINCOPE, NAUSEA, VOMITO, DISPNEIA E DOR ABDOMINAL');
    expect(m.hpma).toContain('AMPLE L (última refeição): ULIMA ALIMENTAÇÃO ÀS 14H');
    expect(m.hpma).toContain('AMPLE A (ambiente/eventos): VIA PÚBLICA. NEGA TCE');
    expect(m.hpma).not.toContain('PA: 160/90');
    expect(m.hpma).not.toContain('VIAS AÉREAS');
  });

  it('sinais vitais da linha solta', () => {
    expect(m.sinaisVitais).toBe('PA: 160/90 FC: 92 SAT: 97 DX: 101');
    expect(r.vitals).toMatchObject({ pas: '160', pad: '90', fc: '92', sat: '97', glic: '101' });
    expect(r.vitals?.temp).toBeUndefined();
  });

  it('avaliação primária ABCDE e secundária vão para o exame físico', () => {
    const ef = m.exameFisico!.split('\n');
    expect(ef.map((l) => l.slice(0, 2))).toEqual(['A:', 'B:', 'C:', 'D:', 'E:', 'SE']);
    expect(ef[3]).toContain('GCS 15 (A4/V5/M6)');
    expect(ef[5]).toMatch(/^SECUNDÁRIO: PALPAÇÃO DE COLUNAS/);
    expect(m.exameFisico).not.toContain('NEGA ALERGIAS');
  });

  it('AMPLE distribuído nos antecedentes', () => {
    expect(m.alergias).toBe('NEGA ALERGIAS');
    expect(m.meds).toBe('NEGA MEDICAMENTOS EM USO');
    expect(m.ap).toBe('NEGA PATOLOGIAS DE BASE');
    expect(m.cirurgicos).toBe('NEGA CIRURGIAS PRÉVIAS');
  });

  it('HD e conduta orientada (sem dois-pontos)', () => {
    expect(m.hd).toBe('TRAUMA POR COLISÃO COMBI X ONIBUS, SEM TCE ASSOCIADO. HEMODINAMICAMENTE ESTAVEL');
    expect(m.condutas).toBe('(ORIENTADA POR DRA FICTICIA T)\nPRESCREVO ANALGESIA\nSOLICITO RX DE TÓRAX E PELVE\nREAVALIAÇÃO SERIADA');
  });

  it('nada é inventado: sem identificação e data de internação a confirmar', () => {
    expect(r.identification).toEqual({});
    expect(r.admitDate).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/Data de internação não identificada/);
    expect(m.evolucao).toBeUndefined();
  });

  it('"A:" isolado (avaliação do SOAP) não vira ABCDE', () => {
    const s = splitSections('S: SEM QUEIXAS\nO: BEG\nA: ESTÁVEL\nP: ALTA AMANHÃ');
    expect(s.exameFisico).toBe('BEG\nA: ESTÁVEL');
    expect(s.condutas).toBe('ALTA AMANHÃ');
  });
});
