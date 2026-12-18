import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';

const ITER = 1000;
const IMG = 'data:image/jpeg;base64,FERIDAFICTICIA' + 'A'.repeat(64);

describe('fotos de ferida', () => {
  it('grava cifrada, recarrega, edita e exclui junto com a internação', async () => {
    const v = await Vault.create('demo', '482913', ITER);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Foto Ficticio', age: 60, sex: 'M' }, { bedKey: 'E1|1310' });
    const p1 = s.addPhoto({ admissionId: a.id, site: 'FO mediana', date: '2026-12-10', image: IMG, w: 10, h: 10 });
    s.addPhoto({ admissionId: a.id, site: 'FO mediana', date: '2026-12-12', image: IMG, w: 10, h: 10, note: 'hiperemia' });
    s.updatePhoto(p1.id, { note: 'sem secreção' });
    await s.flush();
    const raw = JSON.stringify(await v.rawRows());
    expect(raw).not.toContain('FERIDAFICTICIA');
    expect(raw).not.toContain('hiperemia');
    v.close();

    const v2 = await Vault.unlockWithPin('demo', '482913');
    const s2 = new Store(v2);
    await s2.load();
    const ph = s2.photosOf(a.id);
    expect(ph).toHaveLength(2);
    expect(ph.find((p) => p.id === p1.id)?.note).toBe('sem secreção');
    expect(s2.kindOf(p1.id)).toBe('photo');
    s2.purgeAdmission(a.id);
    expect(s2.photosOf(a.id)).toHaveLength(0);
    await s2.flush();
    expect(JSON.stringify(await v2.rawRows())).not.toContain(p1.id);
    v2.close();
    await Vault.wipe('demo');
  });
});
