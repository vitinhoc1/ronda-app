import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Vault } from '../src/data/vault';
import { Store } from '../src/data/store';

describe('mudança de leito', () => {
  it('leito só reconhecido (texto → mesmo leito) não conta como transferência; troca real conta', async () => {
    const v = await Vault.create('demo', '482913', 1000);
    const s = new Store(v);
    const a = s.createPatientAdmission({ name: 'Paciente Leito Ficticio', age: 60, sex: 'M' }, { bedKey: 'E1|1310' });
    s.updateAdmission(a.id, (x) => { x.bedKey = undefined; x.bedRaw = 'E1 1312'; x.bedHistory = []; });
    s.moveBed(a.id, 'E1|1312');
    expect(s.admissions.get(a.id)!.bedHistory).toHaveLength(0);
    s.moveBed(a.id, 'E1|1314');
    const h = s.admissions.get(a.id)!.bedHistory;
    expect(h.map((x) => [x.from, x.to])).toEqual([['E1|1312', 'E1|1314']]);
    await s.flush(); v.close(); await Vault.wipe('demo');
  });
});
