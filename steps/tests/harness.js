// Runs the real group code in Node with a real SQLite database and a clock the tests can set.
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  resolve: (name, ctx, next) => (name === 'cloudflare:workers' ? { url: 'stub:workers', shortCircuit: true } : next(name, ctx)),
  load: (url, ctx, next) => (url === 'stub:workers'
    ? { format: 'module', shortCircuit: true, source: 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }' }
    : next(url, ctx)),
});
const { Group } = await import('../server/group.js');

const realNow = Date.now;
export const setClock = (iso) => { const t = Date.parse(iso); Date.now = () => t; };
export const freeClock = () => { Date.now = realNow; };

function storage(db) {
  return {
    sql: {
      exec(sql, ...args) {
        if (!args.length && /;\s*\S/.test(sql)) { db.exec(sql); return []; }
        const rows = db.prepare(sql).all(...args).map((r) => ({ ...r }));
        return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() };
      },
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export function server(iso = '2026-03-02T10:00:00Z') {
  setClock(iso);
  const db = new DatabaseSync(':memory:');
  let group = new Group({ storage: storage(db) }, {});
  const send = async (method, path, { token, body, cookie } = {}) => {
    const r = await group.fetch(new Request(`https://x.test/api/${path}`, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(cookie && { cookie }) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }));
    return { status: r.status, cookie: r.headers.get('set-cookie'), ...(await r.json()) };
  };
  const s = {
    get: (path, token, more) => send('GET', path, { token, ...more }),
    post: (path, body, token) => send('POST', path, { token, body: body ?? {} }),
    state: (token) => send('GET', 'state', { token }),
    restart: () => { group = new Group({ storage: storage(db) }, {}); },
    // Starts a group; returns { Name: { token, id, push } }
    async crew(...list) {
      const out = {};
      let invite;
      for (const [i, name] of list.entries()) {
        const { token } = i ? await s.post('join', { code: invite, name }) : await s.post('create', { group: 'Crew', name, tz: 'Europe/Berlin' });
        const st = await s.state(token);
        invite = st.group.invite;
        out[name] = { token, id: st.me.id, push: st.me.push };
      }
      s.invite = invite;
      return out;
    },
    walk: (who, days, from = 'android') => s.post(`push/${who.push}`, { from, days: Object.entries(days).map(([day, steps]) => ({ day, steps })) }),
  };
  return s;
}
