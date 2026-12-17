import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { isMVPrescription, parseMVPrescription, type PdfItem } from '../src/core/prescriptionMV';

// Itens posicionados de um PDF real do MV, anonimizados (3 páginas, materiais com "Obs.:").
const pages = JSON.parse(readFileSync(new URL('./fixtures/prescricao-mv-pdf-trauma.json', import.meta.url), 'utf8')) as PdfItem[][];
const text = pages.map((p) => [...p].sort((a, b) => b.y - a.y).map((i) => i.s).join(' ')).join('\n');

describe('prescrição MV em PDF (exemplo de trauma)', () => {
  const r = parseMVPrescription(pages, text);
  const by = (n: string) => r.items.find((i) => i.text.includes(n))!;

  it('cabeçalho e itens', () => {
    expect(isMVPrescription(pages)).toBe(true);
    expect(r.date).toBe('2026-12-17');
    expect(r.patientName).toBe('PACIENTE FICTICIO DOIS');
    expect(r.bed).toBe('MACA 10');
    expect(r.items.map((i) => i.name)).toEqual(['DIETA', 'BROMOPRIDA', 'CETOPROFENO', 'CLORIDRATO DE TRAMADOL', 'DIPIRONA SODICA', 'GLICOSE', 'INSULINA HUMANA REGULAR', 'CABECEIRA ELEVADA', 'CUIDADOS GERAIS DE ENFERMAGEM', 'SINAIS VITAIS']);
  });

  it('horários, via, dose e aprazamento', () => {
    expect(by('BROMOPRIDA')).toMatchObject({ kind: 'horario', route: 'IV', frequency: '8/8H', times: ['06h', '14h', '22h'], dose: '1 AMPOLA', schedule: ['17/12: 22h', '18/12: 06h 14h'] });
    expect(by('CETOPROFENO')).toMatchObject({ frequency: '12/12H', dose: '1 FRASCO/AMPOLA', diluent: 'SOLUCAO CLORETO DE SODIO 0,9% 100ML - EV' });
    expect(by('SINAIS VITAIS')).toMatchObject({ kind: 'cuidado', frequency: '6/6H' });
  });

  it('observação só do item, não dos materiais (agulha, seringa, diluente)', () => {
    expect(by('BROMOPRIDA').obs).toBe('Se náuseas ou vômitos');
    expect(by('DIPIRONA').obs).toBe('SE DOR OU FEBRE');
    expect(by('GLICOSE')).toMatchObject({ kind: 'sn', condition: 'SE DXT<70', dose: '4 AMPOLA' });
    expect(by('INSULINA').condition).toBe('180 - 200 = 2 UI; 200 - 250 = 4 UI; 250 - 300 = 6 UI; 300 -350 = 8 UI; 350 - 400 = 10 UI; > 400 = 12 UI');
    expect(r.items.some((i) => /AGULHA|SERINGA|LANCETA/.test(`${i.obs ?? ''} ${i.condition ?? ''} ${i.diluent ?? ''}`))).toBe(false);
  });
});
