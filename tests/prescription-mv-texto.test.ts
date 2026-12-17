import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { isMVPrescriptionText, parseMVPrescriptionText } from '../src/core/prescriptionMV';
import { formatPrescription } from '../src/core/prescription';

// Prescrição do MV copiada como texto (colunas misturadas), com identificação fictícia.
const text = readFileSync(new URL('./fixtures/prescricao-mv-texto.txt', import.meta.url), 'utf8');

describe('prescrição do MV colada como texto', () => {
  const r = parseMVPrescriptionText(text);
  const by = (n: string) => r.items.find((i) => i.text.includes(n))!;
  it('reconhece o formato, data, paciente e leito; ignora rodapé e materiais', () => {
    expect(isMVPrescriptionText(text)).toBe(true);
    expect(r.date).toBe('2026-12-17');
    expect(r.patientName).toBe('PACIENTE FICTICIO TEXTO');
    expect(r.bed).toBe('1000-B');
    expect(r.items).toHaveLength(11);
    expect(JSON.stringify(r.items)).not.toMatch(/AGULHA|SERINGA|LANCETA|MEDICA FICTICIA|USUARIO|MAE/);
  });
  it('dieta e soro ACM (nome quebrado corrigido)', () => {
    expect(r.items[0]).toMatchObject({ text: 'DIETA BRANDA', category: 'dieta', kind: 'cuidado' });
    expect(by('LACTATO')).toMatchObject({ text: 'LACTATO DE SODIO+CALCIO+POTASSIO+SODIO 500ML', category: 'hidratacao', kind: 'acm', dose: '1 BOLSA', route: 'IV', frequency: 'ACM' });
  });
  it('se necessário: frequência, condição, diluente e escala de insulina', () => {
    expect(by('TRAMADOL')).toMatchObject({ text: 'CLORIDRATO DE TRAMADOL 50MG/ML 2ML - IM/SC/EV', kind: 'sn', dose: '2 AMPOLA', route: 'IV', frequency: '8/8H S/N', condition: 'SE DOR FORTE', diluent: 'SOLUCAO CLORETO DE SODIO 0,9% 100ML - EV' });
    expect(by('DIPIRONA')).toMatchObject({ kind: 'sn', dose: '1 AMPOLA', frequency: '6/6H S/N', condition: 'SE DOR OU FEBRE', diluent: 'AGUA DESTILADA 10ML' });
    expect(by('GLICOSE 50%')).toMatchObject({ kind: 'sn', dose: '4 AMPOLA', route: 'IV', frequency: 'S/N', condition: 'SE DX < 70' });
    expect(by('INSULINA')).toMatchObject({ kind: 'sn', dose: '1 UI', route: 'SC', condition: '180 - 200 = 2 UI; 200 - 250 = 4 UI; 250 - 300 = 6 UI; 300 -350 = 8 UI; 350 - 400 = 10 UI; > 400 = 12 UI' });
  });
  it('horário: unidade quebrada em duas linhas, frequência, horários e aprazamento', () => {
    expect(by('OMEPRAZOL')).toMatchObject({ kind: 'horario', dose: '1 FRASCO/AMP', route: 'IV', frequency: '12/12H', times: ['08h', '20h'], schedule: ['17/12: 20h', '18/12: 08h'] });
    expect(by('CLONAZEPAM')).toMatchObject({ kind: 'horario', dose: '1 COMPRIMIDO', route: 'VO', frequency: '1X AO DIA', schedule: ['17/12: 20h'] });
  });
  it('cuidados de enfermagem com frequência e aprazamento', () => {
    expect(r.items.filter((i) => i.category === 'cuidado').map((i) => i.text)).toEqual(['CUIDADOS GERAIS DE ENFERMAGEM', 'OBSERVAR, COMUNICAR E ANOTAR ALTERACOES', 'SINAIS VITAIS']);
    expect(by('OBSERVAR')).toMatchObject({ frequency: '4/4H', schedule: ['17/12: 20h', '18/12: 00h 04h 08h 12h 16h'] });
    expect(by('SINAIS VITAIS')).toMatchObject({ frequency: '6/6H', schedule: ['18/12: 00h 06h 12h 18h'] });
  });
  it('texto para copiar', () => {
    const t = formatPrescription({ id: 'p', admissionId: 'a', date: '2026-12-17', items: r.items, importedAt: '' });
    expect(t).toContain('OMEPRAZOL 40MG - EV – 1 FRASCO/AMP IV 12/12H (08h 20h)');
    expect(t).toContain('DIETA BRANDA');
  });
});
