// Simulação mínima do Supabase (Auth + PostgREST) usada nos testes de sincronização.
// Implementa só o que o Ronda usa e aplica a mesma regra de acesso (cada conta vê só o que é seu).
export function createMockSupabase(anon = 'anon-key-teste') {
  const users = new Map(); // email -> {id, password}
  const tokens = new Map(); // access -> userId
  const refresh = new Map(); // refresh -> userId
  const rows = []; // {owner, space, id, seq, data}
  let seq = 0;
  let n = 0;
  const log = [];
  const issue = (userId) => {
    const a = 'acc_' + ++n, r = 'ref_' + n;
    tokens.set(a, userId); refresh.set(r, userId);
    return { access_token: a, refresh_token: r, expires_in: 3600, user: { id: userId } };
  };
  const res = (status, json) => ({ status, json });
  function handle(method, urlStr, headers, bodyText) {
    const url = new URL(urlStr);
    log.push(method + ' ' + url.pathname + url.search);
    if ((headers.apikey ?? headers.Apikey) !== anon) return res(401, { message: 'Invalid API key' });
    const body = bodyText ? JSON.parse(bodyText) : undefined;
    if (url.pathname === '/auth/v1/signup') {
      if (users.has(body.email)) return res(422, { msg: 'User already registered' });
      const id = 'u' + (users.size + 1) + '-0000-0000';
      users.set(body.email, { id, password: body.password });
      return res(200, issue(id));
    }
    if (url.pathname === '/auth/v1/token') {
      const gt = url.searchParams.get('grant_type');
      if (gt === 'password') {
        const u = users.get(body.email);
        if (!u || u.password !== body.password) return res(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        return res(200, issue(u.id));
      }
      const uidR = refresh.get(body.refresh_token);
      if (!uidR) return res(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
      refresh.delete(body.refresh_token);
      return res(200, issue(uidR));
    }
    if (url.pathname === '/rest/v1/ronda_records') {
      const auth = (headers.Authorization ?? headers.authorization ?? '').replace('Bearer ', '');
      const owner = tokens.get(auth);
      if (!owner) return res(401, { message: 'JWT expired' });
      if (method === 'GET') {
        const p = url.searchParams;
        const space = p.get('space').replace('eq.', '');
        let out = rows.filter((r) => r.owner === owner && r.space === space);
        if (p.get('seq')) { const g = Number(p.get('seq').replace('gt.', '')); out = out.filter((r) => r.seq > g); }
        if (p.get('id')) { const ids = p.get('id').replace(/^in\.\(/, '').replace(/\)$/, '').split(',').map((s) => s.replace(/"/g, '')); out = out.filter((r) => ids.includes(r.id)); }
        out.sort((a, b) => a.seq - b.seq);
        if (p.get('limit')) out = out.slice(0, Number(p.get('limit')));
        const cols = p.get('select').split(',');
        return res(200, out.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))));
      }
      if (method === 'POST') {
        const out = [];
        for (const b of body) {
          if (b.owner !== owner) return res(403, { message: 'new row violates row-level security policy' });
          let r = rows.find((x) => x.owner === owner && x.space === b.space && x.id === b.id);
          if (!r) { r = { owner, space: b.space, id: b.id }; rows.push(r); }
          r.data = b.data; r.seq = ++seq;
          out.push({ id: r.id, seq: r.seq });
        }
        return res(201, out);
      }
    }
    return res(404, { message: 'not found' });
  }
  /** fetch compatível, para injetar no cliente. */
  const fetchFn = async (input, init = {}) => {
    const r = handle(init.method ?? 'GET', String(input), init.headers ?? {}, init.body);
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  };
  return { handle, fetchFn, rows, users, log, expireTokens: () => tokens.clear() };
}
