import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Safari/iOS < 16.4 não interpreta regex com lookbehind: um único uso derruba o app (tela em branco).
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });

describe('compatibilidade com Safari/iOS', () => {
  it('código-fonte sem regex com lookbehind', () => {
    const bad = files('src').filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /\(\?<[=!]/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
