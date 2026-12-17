import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { parseRecord } from '../src/core/prontuario';
import { parseLabText } from '../src/core/labs/parse';

// Admissão no formato "# HDA: … • COMORBIDADES: … # CD ORIENTADA POR …" (médica fictícia).
const text = readFileSync(new URL('./fixtures/admissao-smu.txt', import.meta.url), 'utf8');

describe('admissão colada com marcadores "#" e "•"', () => {
  const r = parseRecord(text);
  const m = r.merged;
  it('separa as seções, inclusive as que vêm na mesma linha', () => {
    expect(m.hpma).toMatch(/^PACIENTE COMPARECE AO SMU.*COLICA RENAL À DIREITA PREVIAMENTE\.$/);
    expect(m.ap).toBe('HAS | DM | LAM PREVIO HA 4 ANOS COM COLOCAÇÃO DE STENT');
    expect(m.meds).toBe('GUFAGE 500 (1-0-0) | LOSARTANA 50 MG (1-0-1) | AAS 100 MG (0-1-0)');
    expect(m.alergias).toBe('NEGA ALERGIAS');
    expect(m.cirurgicos).toBe('NEGA');
    expect(m.habitos).toBe('NEGA');
    expect(m.hd).toBe('URETEROLITIASE À DIREITA?');
    expect(m.exameFisico).toMatch(/^BEG, CORADO.*EXTREMIDADES: SEM ALTERAÇÕES$/s);
    expect(m.condutas).toBe('(ORIENTADA POR DRA FICTICIA)\nINTERNO AOS CUIDADOS DA CIRURGIA GERAL\nSOLICITO TC ABD TOTAL\nSOLICITO NOVOS LABS- JEJUM POR ORA');
  });
  it('não inventa identificação a partir da história ("HÁ 4 ANOS", "PACIENTE REFERE")', () => {
    expect(r.identification).toEqual({});
    expect(r.blocks).toHaveLength(1);
  });
  it('labs: sangue importado, urina 1 fora (sem leucócitos/Hb urinários no hemograma)', () => {
    const l = parseLabText(m.labs!, { defaultDate: '2026-12-17' });
    const v = Object.fromEntries(l.results.map((x) => [x.code, x.value]));
    expect(v).toMatchObject({ CREAT: 2.4, HB: 14.4, HT: 44.2, LEUCO: 16800, SEG: 84.2, LINF: 8.3, PLAQ: 258000, PCR: 3.2, NA: 142, URE: 72 });
    expect(l.results.filter((x) => x.code === 'LEUCO')).toHaveLength(1);
    expect(l.results.some((x) => x.conflict)).toBe(false);
    expect(l.warnings.join(' ')).toMatch(/Urina 1/);
  });
});
