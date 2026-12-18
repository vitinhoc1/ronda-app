import { describe, it, expect } from 'vitest';
import { PDF_MAX_BYTES, readPdfFile } from '../src/services/pdfFile';

describe('PDF do laudo anexado', () => {
  it('aceita PDF verdadeiro e guarda como data URL', async () => {
    const f = new File(['%PDF-1.4\n%fictício\n'], 'TC abdome <laudo>.pdf', { type: 'application/pdf' });
    const p = await readPdfFile(f);
    expect(p.mime).toBe('application/pdf');
    expect(p.name).toBe('TC abdome _laudo_.pdf');
    expect(p.data.startsWith('data:application/pdf;base64,JVBERi0')).toBe(true);
    expect(p.size).toBe(f.size);
  });
  it('recusa o que não é PDF (mesmo com extensão .pdf) e arquivo grande demais', async () => {
    await expect(readPdfFile(new File(['<html>'], 'x.pdf', { type: 'application/pdf' }))).rejects.toThrow('não é um PDF válido');
    await expect(readPdfFile(new File(['%PDF-'], 'x.png', { type: 'image/png' }))).rejects.toThrow('não é um PDF');
    await expect(readPdfFile(new File([new Uint8Array(PDF_MAX_BYTES + 1)], 'grande.pdf', { type: 'application/pdf' }))).rejects.toThrow('limite para guardar é 3 MB');
  });
});
