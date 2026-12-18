// Simulação mínima do Supabase (Auth + PostgREST) usada nos testes de sincronização.
// Implementa só o que o Ronda usa e aplica a mesma regra de acesso (cada conta vê só o que é seu).
export function createMockSupabase(anon = 'anon-key-teste') {
  const users = new Map(); // email -> {id, password}
  const tokens = new Map(); // access -> userId
  const refresh = new Map(); // refresh -> userId
  const rows = []; // {owner, space, id, seq, data}
  const members = []; // {owner, member, email, name, created_at}
  let teamEnabled = true;
  let teamVersion = 3; // 1 = SQL antigo, sem as funções de administração
  let requireConfirm = false; // projeto que exige confirmar o e-mail
  const canAccess = (me, owner) => owner === me || (teamEnabled && members.some((m) => m.owner === owner && m.member === me));
  let seq = 0;
  let clockOffset = 0; // relógio do servidor em relação ao do teste (ms)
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
      users.set(body.email, { id, password: body.password, confirmed: !requireConfirm });
      if (requireConfirm) return res(200, { id, email: body.email, identities: [{}] });
      return res(200, issue(id));
    }
    if (url.pathname === '/auth/v1/user' && method === 'PUT') {
      const me = tokens.get((headers.Authorization ?? headers.authorization ?? '').replace('Bearer ', ''));
      const u = [...users.values()].find((x) => x.id === me);
      if (!u) return res(401, { msg: 'JWT expired' });
      u.password = body.password;
      return res(200, { id: me });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.slice('/rest/v1/rpc/'.length);
      const me = tokens.get((headers.Authorization ?? headers.authorization ?? '').replace('Bearer ', ''));
      if (!me) return res(401, { message: 'JWT expired' });
      if (!teamEnabled || teamVersion < 2) return res(404, { code: 'PGRST202', message: `Could not find the function public.${fn}` });
      const mine = (id) => id !== me && members.some((m) => m.owner === me && m.member === id);
      const byId = (id) => [...users.entries()].find(([, u]) => u.id === id);
      if (fn === 'ronda_team_version') return res(200, teamVersion);
      if (fn === 'ronda_team_confirm') { let k = 0; for (const u of users.values()) if (!u.confirmed && mine(u.id)) { u.confirmed = true; k++; } return res(200, k); }
      if (fn === 'ronda_team_set_password') {
        if (!body.p_password || body.p_password.length < 8) return res(400, { code: 'P0001', message: 'A senha precisa ter ao menos 8 caracteres.' });
        if (!mine(body.p_member)) return res(400, { code: 'P0001', message: 'Esta conta não é da sua equipe.' });
        const u = byId(body.p_member)[1]; u.password = body.p_password; u.confirmed = true; return res(204);
      }
      if (fn === 'ronda_team_delete') {
        if (!mine(body.p_member)) return res(400, { code: 'P0001', message: 'Esta conta não é da sua equipe.' });
        users.delete(byId(body.p_member)[0]);
        for (let i = members.length - 1; i >= 0; i--) if (members[i].member === body.p_member || members[i].owner === body.p_member) members.splice(i, 1);
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].owner === body.p_member) rows.splice(i, 1);
        return res(204);
      }
      return res(404, { code: 'PGRST202', message: 'not found' });
    }
    if (url.pathname === '/rest/v1/ronda_members') {
      if (!teamEnabled) return res(404, { message: 'relation "public.ronda_members" does not exist' });
      const me = tokens.get((headers.Authorization ?? headers.authorization ?? '').replace('Bearer ', ''));
      if (!me) return res(401, { message: 'JWT expired' });
      const p = url.searchParams;
      const eq = (k) => p.get(k)?.replace('eq.', '');
      if (method === 'GET') {
        let out = members.filter((m) => m.owner === me || m.member === me);
        if (eq('owner')) out = out.filter((m) => m.owner === eq('owner'));
        if (eq('member')) out = out.filter((m) => m.member === eq('member'));
        const cols = p.get('select').split(',');
        if (cols.includes('perms') && teamVersion < 3) return res(400, { code: '42703', message: 'column ronda_members.perms does not exist' });
        return res(200, out.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))));
      }
      if (method === 'POST') {
        if (body.owner !== me) return res(403, { message: 'violates row-level security' });
        const i = members.findIndex((m) => m.owner === body.owner && m.member === body.member);
        const row = { perms: {}, ...body, created_at: new Date().toISOString() };
        if (i >= 0) members[i] = row; else members.push(row);
        return res(201, []);
      }
      if (method === 'PATCH') {
        if (teamVersion < 3 && 'perms' in body) return res(400, { code: 'PGRST204', message: "Could not find the 'perms' column" });
        // RLS: só o dono altera as linhas da equipe dele (o membro não muda as próprias permissões)
        const hit = members.filter((m) => m.owner === me && m.owner === eq('owner') && m.member === eq('member'));
        for (const m of hit) Object.assign(m, body);
        return res(204, null);
      }
      if (method === 'DELETE') {
        for (let i = members.length - 1; i >= 0; i--) if (members[i].owner === me && members[i].owner === eq('owner') && members[i].member === eq('member')) members.splice(i, 1);
        return res(204, null);
      }
    }
    if (url.pathname === '/auth/v1/token') {
      const gt = url.searchParams.get('grant_type');
      if (gt === 'password') {
        const u = users.get(body.email);
        if (!u || u.password !== body.password) return res(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        if (u.confirmed === false) return res(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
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
        const ownerQ = p.get('owner')?.replace('eq.', '');
        let out = rows.filter((r) => canAccess(owner, r.owner) && r.space === space && (!ownerQ ? r.owner === owner : r.owner === ownerQ));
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
          if (!canAccess(owner, b.owner)) return res(403, { message: 'new row violates row-level security policy' });
          let r = rows.find((x) => x.owner === b.owner && x.space === b.space && x.id === b.id);
          if (!r) { r = { owner: b.owner, space: b.space, id: b.id }; rows.push(r); }
          r.data = b.data; r.seq = ++seq; r.updated_at = new Date(Date.now() + clockOffset).toISOString();
          out.push({ id: r.id, seq: r.seq, updated_at: r.updated_at });
        }
        return res(201, out);
      }
      if (method === 'DELETE') {
        const p = url.searchParams;
        const o = p.get('owner').replace('eq.', ''), sp = p.get('space').replace('eq.', '');
        const ids = p.get('id').replace(/^in\.\(/, '').replace(/\)$/, '').split(',').map((x) => x.replace(/"/g, ''));
        if (!canAccess(owner, o)) return res(403, { message: 'rls' });
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].owner === o && rows[i].space === sp && ids.includes(rows[i].id)) rows.splice(i, 1);
        return res(204, null);
      }
    }
    return res(404, { message: 'not found' });
  }
  /** fetch compatível, para injetar no cliente. */
  const fetchFn = async (input, init = {}) => {
    const r = handle(init.method ?? 'GET', String(input), init.headers ?? {}, init.body);
    if (r.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  };
  return { handle, fetchFn, rows, users, members, log, expireTokens: () => tokens.clear(), disableTeam: () => { teamEnabled = false; }, setTeamVersion: (v) => { teamVersion = v; }, setRequireConfirm: (v) => { requireConfirm = v; }, setClockOffset: (ms) => { clockOffset = ms; }, bumpSeq: (n) => { seq += n; } };
}
