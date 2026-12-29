import { DurableObject } from 'cloudflare:workers';
import {
  TYPES, EMOJI, MAX_STEPS, addDays, clock, daysBetween, isDay, phase, readPush, standings, streak, validTz,
} from './logic.js';

const MAX_MEMBERS = 20;
const MAX_OPEN = 20;
const HISTORY = 35;
const COLORS = ['#ff7a1a', '#3ea6ff', '#b07cff', '#2fd08a', '#ff5d8f', '#ffd23f', '#38d6d6', '#c3cbd4'];

class Oops extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function secret(n) {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => abc[b % 32]).join('');
}

function text(v, max, what) {
  if (typeof v !== 'string') throw new Oops(400, `Please enter ${what}.`);
  const s = v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim();
  if ([...s].length > max) throw new Oops(400, `Please keep ${what} under ${max + 1} characters.`);
  return s;
}

function need(v, max, what) {
  const s = text(v, max, what);
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(s)) throw new Oops(400, `Please enter ${what}.`);
  return s;
}

function int(v, min, max, what) {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Oops(400, `${what} must be between ${min.toLocaleString('en')} and ${max.toLocaleString('en')}.`);
  }
  return v;
}

// The whole group lives in this one object, which handles one request at a time.
export class Group extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.setup();
  }

  setup() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, token TEXT UNIQUE, push TEXT UNIQUE,
        admin INTEGER NOT NULL DEFAULT 0, share INTEGER NOT NULL DEFAULT 1, gone INTEGER NOT NULL DEFAULT 0,
        joined INTEGER NOT NULL, synced INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT '', problem TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS goals (member TEXT, day TEXT, goal INTEGER NOT NULL, PRIMARY KEY (member, day));
      CREATE TABLE IF NOT EXISTS days (member TEXT, day TEXT, auto INTEGER, typed INTEGER, PRIMARY KEY (member, day));
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
        target INTEGER, people TEXT NOT NULL, creator TEXT NOT NULL, created INTEGER NOT NULL, result TEXT);
      CREATE TABLE IF NOT EXISTS sent (key TEXT PRIMARY KEY, ref TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reactions (scope TEXT, target TEXT, sender TEXT, emoji TEXT NOT NULL, PRIMARY KEY (scope, target, sender));
    `);
    // Kept in memory so opening the app doesn't re-read every day from the database.
    this.days = new Map();
    for (const r of this.sql.exec('SELECT * FROM days')) this.dayMap(r.member).set(r.day, { auto: r.auto, typed: r.typed });
  }

  dayMap(member) {
    if (!this.days.has(member)) this.days.set(member, new Map());
    return this.days.get(member);
  }

  // The higher count wins, so a typed number helps when syncing falls short and steps aside once it catches up.
  steps(member, day) {
    const r = this.days.get(member)?.get(day);
    if (!r) return null;
    const typed = r.typed !== null && r.typed > (r.auto ?? -1);
    return { s: typed ? r.typed : r.auto ?? 0, m: typed };
  }

  saveDay(member, day, change) {
    const r = { auto: null, typed: null, ...this.dayMap(member).get(day), ...change };
    if (r.auto === null && r.typed === null) {
      this.sql.exec('DELETE FROM days WHERE member = ? AND day = ?', member, day);
      this.dayMap(member).delete(day);
      return;
    }
    this.sql.exec('INSERT OR REPLACE INTO days (member, day, auto, typed) VALUES (?, ?, ?, ?)', member, day, r.auto, r.typed);
    this.dayMap(member).set(day, r);
  }

  get(key) { return this.sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray()[0]?.value ?? null; }
  set(key, value) { this.sql.exec('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, value); }
  members() { return this.sql.exec('SELECT * FROM members ORDER BY joined, id').toArray(); }
  active() { return this.members().filter((m) => !m.gone); }

  challenge(id) {
    const c = this.sql.exec('SELECT * FROM challenges WHERE id = ?', id).toArray()[0];
    if (!c) throw new Oops(404, 'This challenge no longer exists.');
    return { ...c, people: JSON.parse(c.people) };
  }

  challenges() {
    return this.sql.exec('SELECT * FROM challenges ORDER BY end DESC, created DESC').toArray()
      .map((c) => ({ ...c, people: JSON.parse(c.people), result: c.result && JSON.parse(c.result) }));
  }

  // Results are fixed the first time anyone looks after the deadline, before new steps are saved,
  // so a late sync can't change who won.
  settle(now) {
    for (const c of this.challenges()) {
      const ph = phase(c, now);
      if (c.result || ph === 'soon' || ph === 'live') continue;
      const joined = Object.values(c.people).filter((p) => p.in).length;
      if (!joined || (c.type === 'battle' && joined < 2)) this.dropChallenge(c.id);
      else if (ph === 'done') {
        const r = standings(c, (m, d) => this.steps(m, d), now.today);
        this.sql.exec('UPDATE challenges SET result = ? WHERE id = ?', JSON.stringify(r), c.id);
      }
    }
    this.sql.exec('DELETE FROM sent WHERE at < ?', now.ms - 86400000);
    this.sql.exec("DELETE FROM reactions WHERE scope LIKE '____-__-__' AND scope < ?", addDays(now.today, -7));
  }

  // Phones send a random key with anything that creates something. If the answer got lost and
  // they try again, the same key gets the earlier result instead of a second copy.
  once(key, now, make) {
    if (typeof key !== 'string' || !/^[\w-]{16,64}$/.test(key)) return make();
    const old = this.sql.exec('SELECT ref FROM sent WHERE key = ?', key).toArray()[0];
    if (old) return old.ref;
    const ref = make();
    this.sql.exec('INSERT INTO sent (key, ref, at) VALUES (?, ?, ?)', key, ref, now.ms);
    return ref;
  }

  dropChallenge(id) {
    this.sql.exec('DELETE FROM challenges WHERE id = ?', id);
    this.sql.exec('DELETE FROM reactions WHERE scope = ?', id);
  }

  async fetch(request) {
    try {
      const { data, headers } = await this.route(request);
      return Response.json(data, { headers: { 'cache-control': 'no-store', ...headers } });
    } catch (e) {
      if (e instanceof Oops) return Response.json({ error: e.message }, { status: e.status, headers: { 'cache-control': 'no-store' } });
      console.error(e.stack || e);
      return Response.json({ error: 'Something went wrong on the server. Please try again.' }, { status: 500 });
    }
  }

  async route(request) {
    const url = new URL(request.url);
    const path = url.pathname.slice('/api/'.length).split('/');
    const method = request.method;
    const bearer = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1] || '';
    let body = {};
    if (method === 'POST') {
      const raw = await request.text();
      if (raw.length > 500000) throw new Oops(413, 'That was too much data.');
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        if (path[0] !== 'push') throw new Oops(400, 'That could not be read.');
        body = null;
      }
    }
    // No await below this line: each request then runs to the end before the next one starts.
    const tz = this.get('tz') || 'UTC';
    const now = { ms: Date.now(), ...clock(Date.now(), tz) };
    this.settle(now);
    return this.ctx.storage.transactionSync(() => this.handle({ method, path, body, bearer, now, url, request }));
  }

  handle({ method, path, body, bearer, now, url, request }) {
    const [a, b, c] = path;
    const on = (m, ...p) => method === m && p.length === path.length && p.every((x, i) => x === null || x === path[i]);
    const ok = (data = { ok: true }) => ({ data });

    if (on('GET', 'hello')) return ok({ claimed: !!this.get('invite') });
    if (on('POST', 'create')) return this.create(body, now, url);
    if (on('GET', 'invite', null)) return ok(this.invited(b));
    if (on('POST', 'join')) {
      this.invited(body.code);
      return this.signedIn(this.once(body.key, now, () => this.addMember(body.name, now, false)), url);
    }
    // Safari may clear a page's own storage after a week without a visit, but not this cookie.
    if (on('GET', 'session')) {
      const t = /(?:^|;\s*)stepoff=([a-z0-9]+)/.exec(request.headers.get('cookie') || '')?.[1];
      return ok({ token: this.active().some((m) => m.token === t) ? t : null });
    }
    if (a === 'push' && b !== 'reset' && method === 'POST' && path.length <= 2) return ok(this.push(b || bearer, body, now));

    const me = this.active().find((m) => m.token === bearer);
    if (!bearer || !me) throw new Oops(401, 'This link no longer works.');
    const admin = () => { if (!me.admin) throw new Oops(403, 'Only the person who started the group can do that.'); };
    const state = () => ok(this.state(me.id, now));

    if (on('GET', 'state')) return { data: this.state(me.id, now), headers: this.cookie(me.token, url) };
    if (on('POST', 'me')) { this.editMe(me, body, now); return state(); }
    if (on('POST', 'steps')) { this.typeSteps(me, body, now); return state(); }
    if (on('POST', 'react')) { this.react(me, body, now); return state(); }
    if (on('POST', 'push', 'reset')) {
      this.sql.exec("UPDATE members SET push = ?, synced = 0, source = '', problem = '' WHERE id = ?", secret(16), me.id);
      return state();
    }
    if (on('POST', 'leave')) { this.removeMember(me); return { data: { ok: true }, headers: this.cookie('', url) }; }

    if (on('POST', 'challenges')) { this.once(body.key, now, () => this.addChallenge(me, body, now)); return state(); }
    if (on('POST', 'challenges', null)) { this.editChallenge(me, this.challenge(b), body, now); return state(); }
    if (on('POST', 'challenges', null, 'delete')) {
      this.mayChange(me, this.challenge(b));
      this.dropChallenge(b);
      return state();
    }
    if (on('POST', 'challenges', null, null)) { this.takePart(me, this.challenge(b), c, body, now); return state(); }

    if (on('POST', 'group')) {
      admin();
      if (body.name !== undefined) this.set('name', need(body.name, 30, 'a group name'));
      if (body.shortcut !== undefined) {
        const link = text(body.shortcut, 200, 'the link');
        if (link && !/^https:\/\/www\.icloud\.com\/shortcuts\/[A-Za-z0-9]+\/?$/.test(link)) {
          throw new Oops(400, 'That should be a link starting with https://www.icloud.com/shortcuts/');
        }
        this.set('shortcut', link);
      }
      return state();
    }
    if (on('POST', 'newinvite')) { admin(); this.set('invite', secret(12)); return state(); }
    if (on('POST', 'members', null, null)) {
      admin();
      const who = this.active().find((m) => m.id === b);
      if (!who) throw new Oops(404, 'That person is no longer in the group.');
      if (c === 'link') return ok({ token: who.token });
      if (c === 'remove') {
        if (who.id === me.id) throw new Oops(400, 'To remove yourself, use "Leave group".');
        this.removeMember(who);
        return state();
      }
    }
    throw new Oops(404, 'Not found.');
  }

  cookie(token, url) {
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return { 'set-cookie': `stepoff=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? 34000000 : 0}${secure}` };
  }

  signedIn(token, url) { return { data: { token }, headers: this.cookie(token, url) }; }

  create(body, now, url) {
    const again = typeof body.key === 'string' && this.sql.exec('SELECT ref FROM sent WHERE key = ?', body.key).toArray()[0];
    if (again) return this.signedIn(again.ref, url);
    if (this.get('invite')) throw new Oops(409, 'This group already exists. Ask for an invite link.');
    const name = need(body.group, 30, 'a group name');
    need(body.name, 20, 'your name');
    const tz = validTz(body.tz) ? body.tz : 'UTC';
    this.set('name', name);
    this.set('tz', tz);
    this.set('invite', secret(12));
    return this.signedIn(this.once(body.key, now, () => this.addMember(body.name, { ...now, ...clock(now.ms, tz) }, true)), url);
  }

  invited(code) {
    const invite = this.get('invite');
    if (!invite || code !== invite) throw new Oops(404, 'This invite link no longer works. Ask for a new one.');
    return { group: this.get('name'), people: this.active().map((m) => m.name) };
  }

  freeName(name, except) {
    const same = (x) => x.normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase();
    if (same(name) === 'you') throw new Oops(400, 'Please pick a different name.');
    if (this.active().some((m) => m.id !== except && same(m.name) === same(name))) {
      if (except) throw new Oops(409, `Someone is already called ${name}.`);
      throw new Oops(409, `${name} is already in this group. If that's you, open your personal link instead, or ask the person who started the group for it.`);
    }
  }

  addMember(rawName, now, admin) {
    const name = need(rawName, 20, 'your name');
    this.freeName(name);
    const active = this.active();
    if (active.length >= MAX_MEMBERS) throw new Oops(409, 'This group is full.');
    const used = active.map((m) => m.color);
    const color = COLORS.find((x) => !used.includes(x)) || COLORS[active.length % COLORS.length];
    const m = { id: secret(8), token: secret(26) };
    this.sql.exec('INSERT INTO members (id, name, color, token, push, admin, joined) VALUES (?, ?, ?, ?, ?, ?, ?)',
      m.id, name, color, m.token, secret(16), admin ? 1 : 0, now.ms);
    this.sql.exec('INSERT INTO goals (member, day, goal) VALUES (?, ?, ?)', m.id, now.today, 10000);
    return m.token;
  }

  removeMember(m) {
    const rest = this.active().filter((x) => x.id !== m.id);
    if (!rest.length) {
      for (const t of ['meta', 'members', 'goals', 'days', 'challenges', 'reactions', 'sent']) this.sql.exec(`DELETE FROM ${t}`);
      this.days.clear();
      return;
    }
    if (m.admin) this.sql.exec('UPDATE members SET admin = 1 WHERE id = ?', rest[0].id);
    for (const c of this.challenges()) {
      if (c.result || !c.people[m.id]) continue;
      delete c.people[m.id];
      this.savePeople(c);
    }
    this.sql.exec("UPDATE members SET gone = 1, name = 'Someone who left', color = '#77818c', token = NULL, push = NULL, admin = 0, source = '', problem = '' WHERE id = ?", m.id);
    this.sql.exec('DELETE FROM days WHERE member = ?', m.id);
    this.sql.exec('DELETE FROM goals WHERE member = ?', m.id);
    this.sql.exec('DELETE FROM reactions WHERE target = ? OR sender = ?', m.id, m.id);
    this.sql.exec('DELETE FROM sent WHERE ref = ?', m.token);
    this.days.delete(m.id);
  }

  editMe(me, body, now) {
    if (body.name !== undefined) {
      const name = need(body.name, 20, 'your name');
      this.freeName(name, me.id);
      this.sql.exec('UPDATE members SET name = ? WHERE id = ?', name, me.id);
    }
    if (body.goal !== undefined) {
      int(body.goal, 500, 100000, 'Your daily goal');
      this.sql.exec('INSERT OR REPLACE INTO goals (member, day, goal) VALUES (?, ?, ?)', me.id, now.today, body.goal);
    }
    if (body.share !== undefined) this.sql.exec('UPDATE members SET share = ? WHERE id = ?', body.share ? 1 : 0, me.id);
  }

  typeSteps(me, body, now) {
    if (!isDay(body.day) || body.day > now.today || body.day < addDays(now.today, -14)) {
      throw new Oops(400, 'You can enter steps for today and the last two weeks.');
    }
    if (body.steps !== null) int(body.steps, 0, MAX_STEPS, 'Steps');
    this.saveDay(me.id, body.day, { typed: body.steps });
  }

  push(code, body, now) {
    const m = code && this.active().find((x) => x.push === code);
    if (!m) throw new Oops(401, 'This sync code no longer works. Copy the new one from the Stepoff app.');
    const android = body?.from === 'android';
    let list;
    try {
      list = readPush(body, now.today);
    } catch (e) {
      // Answered with 200 so the message is kept: an error response would undo the save.
      this.sql.exec('UPDATE members SET problem = ? WHERE id = ?', e.message, m.id);
      return { ok: false, error: e.message };
    }
    let saved = 0;
    for (const { day, steps, cutOff } of list) {
      const old = this.days.get(m.id)?.get(day)?.auto ?? null;
      if (!steps && old) continue;
      if (cutOff && steps < old) continue;
      this.saveDay(m.id, day, { auto: steps });
      saved++;
    }
    let source = android ? 'Android' : 'iPhone';
    if (typeof body.source === 'string' && body.source.trim()) source = text(body.source.slice(0, 40), 40, 'a source');
    this.sql.exec("UPDATE members SET synced = ?, source = ?, problem = '' WHERE id = ?", now.ms, source, m.id);
    return { ok: true, saved };
  }

  react(me, body, now) {
    const to = this.active().find((m) => m.id === body.to);
    if (!to || to.id === me.id) throw new Oops(400, 'Pick someone else to react to.');
    let scope;
    if (body.scope === 'today') {
      if (!to.share) throw new Oops(403, `${to.name} keeps their steps private.`);
      scope = now.today;
    } else {
      const c = this.challenge(String(body.scope));
      if (!c.people[to.id]?.in) throw new Oops(400, `${to.name} isn't in this challenge.`);
      scope = c.id;
    }
    if (!body.emoji) this.sql.exec('DELETE FROM reactions WHERE scope = ? AND target = ? AND sender = ?', scope, to.id, me.id);
    else if (EMOJI.includes(body.emoji)) this.sql.exec('INSERT OR REPLACE INTO reactions (scope, target, sender, emoji) VALUES (?, ?, ?, ?)', scope, to.id, me.id, body.emoji);
    else throw new Oops(400, 'That reaction is not available.');
  }

  checkTarget(type, target) {
    if (type === 'goal') return int(target, 500, 100000, 'The daily goal');
    if (type === 'group') return int(target, 1000, 100000000, 'The shared goal');
    return null;
  }

  addChallenge(me, body, now) {
    const { type, start, end } = body;
    if (!TYPES.includes(type)) throw new Oops(400, 'Pick a kind of challenge.');
    if (!isDay(start) || !isDay(end) || end < start) throw new Oops(400, 'The last day must be on or after the first day.');
    if (start < now.today) throw new Oops(400, "A challenge can't start in the past.");
    if (daysBetween(now.today, start) > 60) throw new Oops(400, 'Please start within the next 60 days.');
    if (daysBetween(start, end) > 91) throw new Oops(400, 'A challenge can last up to 92 days.');
    if (this.challenges().filter((c) => !c.result).length >= MAX_OPEN) throw new Oops(409, 'There are too many open challenges. End one first.');
    const target = this.checkTarget(type, body.target);
    const active = this.active();
    const wanted = new Set(Array.isArray(body.people) ? body.people : []);
    wanted.delete(me.id);
    if ([...wanted].some((id) => !active.some((m) => m.id === id))) throw new Oops(400, 'Someone you picked is no longer in the group.');
    if (type === 'battle' && wanted.size !== 1) throw new Oops(400, 'Pick one person to battle.');
    const people = { [me.id]: { in: true } };
    // A challenge shows people's steps, so anyone who keeps theirs private is asked first.
    for (const m of active) if (wanted.has(m.id)) people[m.id] = { in: !!m.share };
    if (type === 'goal' && body.goals && typeof body.goals === 'object') {
      for (const id of Object.keys(people)) {
        if (body.goals[id] !== undefined && body.goals[id] !== target) people[id].goal = int(body.goals[id], 500, 100000, 'Each daily goal');
      }
    }
    const id = secret(10);
    this.sql.exec('INSERT INTO challenges (id, type, title, start, end, target, people, creator, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, type, text(body.title ?? '', 40, 'the name'), start, end, target, JSON.stringify(people), me.id, now.ms);
    return id;
  }

  mayChange(me, c) {
    if (c.creator !== me.id && !me.admin) throw new Oops(403, 'Only the person who started this challenge can change it.');
  }

  editChallenge(me, c, body, now) {
    this.mayChange(me, c);
    if (c.result) throw new Oops(409, 'This challenge is already over.');
    if (phase(c, now) === 'waiting') throw new Oops(409, 'This challenge has ended and is waiting for the last steps.');
    const title = body.title === undefined ? c.title : text(body.title, 40, 'the name');
    const end = body.end === undefined ? c.end : body.end;
    if (!isDay(end) || end < c.start || end < now.today) throw new Oops(400, "The last day can't be in the past.");
    if (daysBetween(c.start, end) > 91) throw new Oops(400, 'A challenge can last up to 92 days.');
    const target = body.target === undefined ? c.target : this.checkTarget(c.type, body.target);
    // People who keep their steps private agreed to certain days, so more days need a new yes.
    if (end > c.end) {
      for (const m of this.active()) if (!m.share && m.id !== me.id && c.people[m.id]?.in) c.people[m.id].in = false;
    }
    this.sql.exec('UPDATE challenges SET title = ?, end = ?, target = ?, people = ? WHERE id = ?', title, end, target, JSON.stringify(c.people), c.id);
  }

  savePeople(c) {
    const inside = Object.values(c.people).filter((p) => p.in).length;
    if (!inside || (c.type === 'battle' && Object.values(c.people).filter((p) => !p.left).length < 2)) this.dropChallenge(c.id);
    else this.sql.exec('UPDATE challenges SET people = ? WHERE id = ?', JSON.stringify(c.people), c.id);
  }

  goalOpen(c, id, now) {
    const p = c.people[id];
    return c.type === 'goal' && !!p?.in && now.today <= (p.since > c.start ? p.since : c.start);
  }

  takePart(me, c, action, body, now) {
    const ph = phase(c, now);
    if (ph !== 'soon' && ph !== 'live') throw new Oops(409, 'This challenge is already over.');
    const mine = c.people[me.id];
    if (action === 'join') {
      if (c.type === 'battle' && !mine) throw new Oops(403, 'This battle is between two other people.');
      c.people[me.id] = { goal: mine?.goal, in: true, since: mine?.since || now.today };
    } else if (action === 'leave') {
      if (!mine || mine.left) return;
      if (c.type === 'battle' && mine.in) throw new Oops(409, "You can't leave a battle. The person who started it can end it.");
      // Kept so that coming back brings back their own goal and not a new chance to pick one.
      c.people[me.id] = { goal: mine.goal, since: mine.in ? mine.since || c.start : undefined, in: false, left: true };
    } else if (action === 'goal') {
      if (c.type !== 'goal' || !mine?.in) throw new Oops(400, "You're not in this challenge.");
      if (!this.goalOpen(c, me.id, now)) throw new Oops(409, 'You can only change your goal until the end of your first day.');
      c.people[me.id] = { ...mine, goal: int(body.goal, 500, 100000, 'Your daily goal') };
    } else throw new Oops(404, 'Not found.');
    this.savePeople(c);
  }

  state(meId, now) {
    const all = this.members();
    const me = all.find((m) => m.id === meId);
    const goals = new Map();
    for (const g of this.sql.exec('SELECT * FROM goals ORDER BY day')) {
      if (!goals.has(g.member)) goals.set(g.member, []);
      goals.get(g.member).push(g);
    }
    const goalOn = (id) => (day) => {
      const list = goals.get(id) || [];
      return (list.findLast((g) => g.day <= day) || list[0])?.goal ?? 10000;
    };
    const from = addDays(now.today, -(HISTORY - 1));
    const members = all.map((m) => {
      if (m.gone) return { id: m.id, name: m.name, color: m.color, gone: true };
      const open = !!m.share || m.id === meId;
      const out = { id: m.id, name: m.name, color: m.color, admin: !!m.admin, share: !!m.share };
      if (!open) return out;
      out.days = {};
      for (const [day] of this.days.get(m.id) || []) if (day >= from && day <= now.today) out.days[day] = this.steps(m.id, day);
      out.goal = goalOn(m.id)(now.today);
      out.streak = streak((d) => this.steps(m.id, d)?.s ?? 0, goalOn(m.id), now);
      out.synced = m.synced;
      return out;
    });
    const reactions = {};
    for (const r of this.sql.exec('SELECT * FROM reactions')) {
      const scope = r.scope === now.today ? 'today' : r.scope;
      ((reactions[scope] ||= {})[r.target] ||= {})[r.sender] = r.emoji;
    }
    for (const m of all) if (!m.share && reactions.today) delete reactions.today[m.id];
    const challenges = this.challenges().map((c) => {
      const r = c.result || standings(c, (m, d) => this.steps(m, d), now.today);
      return {
        id: c.id, type: c.type, title: c.title, start: c.start, end: c.end, target: c.target, creator: c.creator,
        phase: phase(c, now), asked: Object.keys(c.people).filter((id) => !c.people[id].in && !c.people[id].left),
        myGoal: c.type === 'goal' ? c.people[meId]?.goal || c.target : null, goalOpen: this.goalOpen(c, meId, now),
        canEdit: c.creator === meId || !!me.admin, ...r,
      };
    });
    const typed = {};
    for (const [day, r] of this.days.get(meId) || []) if (r.typed !== null && day >= from) typed[day] = r.typed;
    return {
      now: now.ms, today: now.today, emoji: EMOJI,
      group: { name: this.get('name'), tz: this.get('tz'), invite: this.get('invite'), shortcut: this.get('shortcut') || '' },
      me: { id: meId, push: me.push, source: me.source, problem: me.problem, typed },
      members, challenges, reactions,
    };
  }
}
