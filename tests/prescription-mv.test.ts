import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { isMVPrescription, mvFrequency, parseMVPrescription, type PdfItem } from '../src/core/prescriptionMV';
import { comparePrescriptions, formatPrescription } from '../src/core/prescription';

// Layout real do sistema MV com TODOS os dados de identificação trocados por fictícios.
const pages = JSON.parse(readFileSync(new URL('./fixtures/prescricao-mv-ficticia.json', import.meta.url), 'utf8')) as PdfItem[][];
const text = pages.map((p) => p.map((i) => i.s).join(' ')).join('\n');

describe('prescrição do sistema MV (leitura pelas colunas do PDF)', () => {
  const r = parseMVPrescription(pages, text);
  const by = (n: string) => r.items.find((i) => i.text.includes(n))!;

  it('reconhece o formato, a data, o paciente e o leito', () => {
    expect(isMVPrescription(pages)).toBe(true);
    expect(r.date).toBe('2026-12-17');
    expect(r.patientName).toBe('PACIENTE FICTICIO TESTE');
    expect(r.bed).toBe('1310 - A');
    expect(r.items).toHaveLength(13);
    expect(JSON.stringify(r.items)).not.toMatch(/AGULHA|SERINGA|LANCETA|MEDICO|CRM/); // materiais e assinatura fora
  });

  it('dieta', () => {
    const d = r.items.filter((i) => i.category === 'dieta');
    expect(d).toHaveLength(1);
    expect(d[0].text).toBe('DIETA BRANDA HIPOGORD');
  });

  it('medicamentos de horário: quantidade, via, frequência, horários, aprazamento e dia de ATB', () => {
    const m = by('METRONIDAZOL');
    expect(m).toMatchObject({ kind: 'horario', dose: '1 BOLSA', route: 'IV', frequency: '8/8H', times: ['06h', '14h', '22h'], atbDay: 'D2/7' });
    expect(m.schedule).toEqual(['17/12: 22h', '18/12: 06h 14h']);
    expect(m.obs).toBeUndefined(); // observação só repetia o nome
    expect(by('CEFTRIAXONA')).toMatchObject({ dose: '1 FRASCO/AMPOLA', route: 'IV', frequency: '12/12H', times: ['08h', '20h'], atbDay: 'D2/7' });
    expect(by('TRAMADOL')).toMatchObject({ text: 'CLORIDRATO DE TRAMADOL 50MG/ML 2ML - IM/SC/EV', dose: '1 AMPOLA', frequency: '8/8H', diluent: 'SOLUCAO CLORETO DE SODIO 0,9% 100ML - EV' });
    expect(by('OMEPRAZOL')).toMatchObject({ dose: '1 CAPSULA', route: 'VO', frequency: 'JEJUM', times: ['06h'] });
  });

  it('soro: nome corrigido (palavra quebrada no PDF) e classificado como hidratação', () => {
    expect(by('LACTATO')).toMatchObject({ text: 'LACTATO DE SODIO+CALCIO+POTASSIO+SODIO 500ML', category: 'hidratacao', dose: '1 BOLSA', frequency: '12/12H', times: ['08h', '20h'] });
  });

  it('se necessário: coluna SN, condição e escala de insulina', () => {
    expect(by('DIPIRONA')).toMatchObject({ kind: 'sn', dose: '1 AMPOLA', route: 'IV', frequency: '6/6H S/N', diluent: 'AGUA DESTILADA 10ML' });
    expect(by('GLICOSE 50%')).toMatchObject({ kind: 'sn', dose: '4 AMPOLA', condition: 'SE DX <70' });
    const ins = by('INSULINA');
    expect(ins).toMatchObject({ kind: 'sn', route: 'SC', dose: '1 UI' });
    expect(ins.condition).toBe('180 - 200 = 2 UI; 200 - 250 = 4 UI; 250 - 300 = 6 UI; 300 -350 = 8 UI; 350 - 400 = 10 UI; > 400 = 12 UI');
  });

  it('cuidados de enfermagem (inclui item 10+ com número colado ao texto) e assinatura ignorada', () => {
    const c = r.items.filter((i) => i.category === 'cuidado').map((i) => i.text);
    expect(c).toEqual(['SINAIS VITAIS', 'CUIDADOS GERAIS DE ENFERMAGEM', 'CABECEIRA ELEVADA', 'OBSERVAR, COMUNICAR E ANOTAR ALTERACOES']);
    expect(by('CABECEIRA').frequency).toBe('CONTÍNUA');
  });

  it('texto para copiar traz quantidade, via e horários; comparação detecta mudança de frequência', () => {
    const p = { id: 'p1', admissionId: 'a', date: '2026-12-17', items: r.items, importedAt: '' };
    const t = formatPrescription(p);
    expect(t).toContain('(D2/7) METRONIDAZOL 5MG/ML 100ML - EV – 1 BOLSA IV 8/8H (06h 14h 22h)');
    expect(t).toContain('GLICOSE 50% 10ML EV – 4 AMPOLA IV S/N – + AGUA DESTILADA 10ML – SE DX <70');
    const next = r.items.map((i) => (i.text.includes('DIPIRONA') ? { ...i, id: 'x', frequency: '8/8H S/N' } : { ...i, id: i.id + 'b' }));
    const cmp = comparePrescriptions(next, p);
    expect([...cmp.changes.values()].filter((v) => v === 'alterado')).toHaveLength(1);
    expect(cmp.suspended).toHaveLength(0);
  });

  it('frequência do MV', () => {
    expect(mvFrequency('12/12H - 12/12H 20 E 08')).toEqual({ frequency: '12/12H', times: ['08h', '20h'] });
    expect(mvFrequency('JEJUM - JEJUM AS 6H')).toEqual({ frequency: 'JEJUM', times: ['06h'] });
    expect(mvFrequency('4/4H - 4/4H')).toEqual({ frequency: '4/4H', times: undefined });
  });
});

describe('MV: item a critério médico', () => {
  it('frequência "ACM" vira tipo ACM, sem horários', () => {
    // mesma fixture, com o omeprazol prescrito ACM
    const p2 = pages.map((pg) => pg
      .filter((i) => !(i.y > 520 && i.y < 545 && (i.x > 355 && i.x < 400 && i.s !== 'JEJUM -' || i.x === 460 && i.s.includes('[18/12] . 06') && i.y > 540)))
      .map((i) => (i.s === 'JEJUM -' ? { ...i, s: 'ACM' } : i)));
    const r2 = parseMVPrescription(p2, text);
    const om = r2.items.find((i) => i.text.includes('OMEPRAZOL'))!;
    expect(om).toMatchObject({ kind: 'acm', frequency: 'ACM', route: 'VO', dose: '1 CAPSULA' });
    expect(om.times).toBeUndefined();
    expect(r2.items.find((i) => i.text.includes('DIPIRONA'))!.kind).toBe('sn');
  });
});
