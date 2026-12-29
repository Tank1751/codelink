import { h, icon, ago, ask, closeSheets, names, randomKey, toast } from './ui.js';
import { call, ApiError, token, setToken, lastState, keepState } from './api.js';
import * as pages from './views.js';
import { sync, showSources, native, nativeStatus, isAndroid, getApp } from './sync.js';

history.scrollRestoration = 'manual';
const root = document.getElementById('app');
let state = null;
let offline = false;
let shown = '';
let pushed = null; // the sync code this page last gave to the Android app
let welcome = null; // what to show while this phone belongs to nobody

const TABS = [['today', 'Today'], ['challenges', 'Challenges'], ['group', 'Group']];
// Pages with inputs keep what someone is typing, so new data never redraws them.
const FORMS = new Set(['new', 'edit', 'me']);

const route = () => { const [page, id] = location.hash.slice(1).split('/'); return { page: page || 'today', id }; };

const app = {
  token,
  today: () => state.today,
  onNewDay: null, // set by the New challenge page
  go(hash) { location.hash === hash ? draw(true) : (location.hash = hash); },
  // Sends a change, takes over the new state and says whether it worked.
  async do(path, body, done) {
    const who = token();
    try {
      accept(await call(path, body), who);
      if (done) toast(done);
      return true;
    } catch (e) { failed(e); return false; }
  },
  async get(path) { try { return await call(path, {}); } catch (e) { failed(e); return null; } },
  async refresh(say) {
    const ok = await load();
    if (say && ok) { const m = state.members.find((x) => x.id === state.me.id); toast(state.me.problem ? state.me.problem : m.synced ? `Last steps arrived ${ago(m.synced, state.now)}` : 'Nothing has arrived yet'); }
  },
  async leave() {
    try { await call('leave', {}); } catch (e) { return failed(e); }
    native?.disconnect();
    setToken(null); state = null; welcome = null;
    history.replaceState(null, '', '#');
    start();
  },
};

function failed(e) {
  if (e.status === 401 && state) { lost(); return; }
  if (!(e instanceof ApiError)) console.error(e);
  toast(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
}

function lost() {
  closeSheets();
  setToken(null); state = null;
  native?.disconnect();
  welcome = { page: 'lost' };
  draw(true);
}

// Answers can overtake each other, or arrive after this phone switched to someone else.
function accept(next, who) {
  if (who !== token() || (state && state.now > next.now)) return;
  const newDay = state && state.today !== next.today;
  state = next; offline = false;
  keepState(next);
  linkManifest();
  if (native) { const st = nativeStatus(); if (st && (!st.connected || pushed !== next.me.push)) native.connect(pushed = next.me.push); }
  if (newDay && route().page === 'new') app.onNewDay?.();
  draw();
}

async function load() {
  if (!token()) return false;
  const who = token();
  try {
    accept(await call('state'), who);
    return true;
  } catch (e) {
    if (who !== token()) return false;
    if (e.status === 401) lost();
    else { offline = true; if (state) draw(); else { welcome = { page: 'offline', message: e.message }; draw(true); } }
    return false;
  }
}

function linkManifest() {
  const link = document.querySelector('link[rel=manifest]');
  const href = `/manifest.webmanifest?me=${token()}`;
  if (link.getAttribute('href') !== href) link.setAttribute('href', href);
}

function draw(force = false) {
  const { page, id } = route();
  const key = JSON.stringify([location.hash, state && { ...state, now: Math.floor(state.now / 60000) }, offline, native && nativeStatus()]);
  if (!force && key === shown) return;
  const same = root.dataset.page === location.hash;
  if (!force && same && state && FORMS.has(page) && root.dataset.signed) return;
  shown = key;
  const y = same ? scrollY : 0;
  const opened = same ? [...root.querySelectorAll('details')].map((d) => d.open) : [];
  const focus = same && document.activeElement?.getAttribute('aria-label');
  if (!state) root.replaceChildren(h('main.plain', entry()));
  else {
    const view = { today: pages.today, challenges: pages.challenges, group: pages.group, me: pages.me, sync, new: pages.newChallenge, c: pages.challenge, edit: pages.editChallenge }[page] || pages.today;
    const tab = { c: 'challenges', new: 'challenges', edit: 'challenges', group: 'group' }[page] || (page === 'challenges' ? page : 'today');
    root.replaceChildren(...[
      offline && h('div.offline', 'No connection. These are the last numbers this phone saw.'),
      h('main', view(state, app, id)),
      h('nav.tabs', TABS.map(([k, label]) => h('a', { href: `#${k}`, class: k === tab ? 'on' : '', 'aria-current': k === tab ? 'page' : null }, icon(k), label))),
    ].filter(Boolean).flat());
    if (page === 'sync' && native && nativeStatus()?.canRead) native.sources();
  }
  root.dataset.page = location.hash;
  root.dataset.signed = state ? '1' : '';
  root.querySelectorAll('details').forEach((d, i) => { d.open = !!opened[i]; });
  scrollTo(0, y);
  if (focus) root.querySelector(`[aria-label="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

// ---- Getting in: starting the group, an invite link or a personal link ----

function entry() {
  const w = welcome || { page: 'loading' };
  const logo = h('img.logo', { src: '/icons/icon.svg', alt: '' });
  if (w.page === 'loading') return [logo];
  if (w.page === 'offline') return [logo, h('h1', 'No connection'), h('p', w.message), h('button.btn.wide', { onclick: start }, 'Try again')];
  if (w.page === 'lost') return [logo, h('h1', 'This link stopped working'), h('p', 'You may have left the group or been removed from it. Ask for a new invite link to join again.')];
  if (w.page === 'badinvite') return [logo, h('h1', "This invite doesn't work"), h('p', w.message)];
  if (w.page === 'ask') return [logo, h('h1', 'You need an invite'), h('p', 'Ask a friend for the invite link. If you were here before, open your personal link.')];
  const enterKey = (e) => { if (e.key === 'Enter') root.querySelector('.btn.wide').click(); };
  const name = h('input.input', { type: 'text', maxlength: 20, autocomplete: 'given-name', onkeydown: enterKey });
  w.key ||= randomKey();
  const send = (path, body) => async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await enter((await call(path, { ...body(), name: name.value, key: w.key }, null)).token); } catch (err) { failed(err); }
    b.disabled = false;
  };
  if (w.page === 'create') {
    const g = h('input.input', { type: 'text', maxlength: 30, value: 'Step crew', onkeydown: enterKey });
    return [logo, h('h1', 'Start your group'), h('p', 'You do this once. Afterwards you get a link to invite the others.'),
      h('label.field', h('span', 'Your name'), name), h('label.field', h('span', 'Group name'), g),
      h('button.btn.wide', { onclick: send('create', () => ({ group: g.value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })) }, 'Start group')];
  }
  const join = [h('label.field', h('span', 'Your name'), name), h('button.btn.wide', { onclick: send('join', () => ({ code: w.code })) }, 'Join')];
  const who = w.people.length > 4 ? `${w.people.length} people are` : `${names(w.people)} ${w.people.length === 1 ? 'is' : 'are'}`;
  return [logo, h('h1', `Join ${w.group}`), h('p', `${who} in. No account, just your name.`),
    isAndroid && !native ? [h('ol.steps-list', getApp(`${location.origin}/#join=${w.code}`)), h('details', h('summary', 'Continue without the app'), join)] : join];
}

// A personal link may be out of date: true, false, or null when the server can't be reached.
async function works(code) {
  try { await call('state', undefined, code); return true; } catch (e) { return e.status === 401 ? false : null; }
}

async function enter(t) {
  pushed = null;
  setToken(t); state = null; welcome = { page: 'loading' };
  if (native) native.disconnect(); // a different person's sync code may still be stored
  history.replaceState(null, '', '#today');
  await load();
}

async function start() {
  welcome = { page: 'loading' };
  closeSheets();
  const [, kind, code] = /^#(join|me)=([a-z0-9]+)$/i.exec(location.hash) || [];
  if (kind) history.replaceState(null, '', '#today');
  if (kind === 'me' && code !== token()) {
    if (!state) { state = lastState(); draw(true); }
    const good = await works(code);
    if (!token()) {
      // An old Home Screen icon keeps opening the link it was made with, so fall back to the cookie.
      if (good !== false) return enter(code);
      const { token: t } = await call('session').catch(() => ({}));
      if (t) return enter(t);
      welcome = { page: 'lost' };
      return draw(true);
    }
    if (good === false) toast("That link is out of date, so you're staying as you are.");
    if (good) ask('Switch to this personal link?', 'This phone already belongs to someone in the group. Make sure you saved their personal link first.', 'Switch', () => enter(code), false);
  }
  if (token()) {
    state = lastState();
    draw(true);
    if (kind === 'join') toast("You're already in the group.");
    return load();
  }
  draw(true);
  try {
    const { token: t } = await call('session');
    if (t) return enter(t);
    if (kind === 'join') welcome = { page: 'join', code, ...await call(`invite/${code}`) };
    else welcome = { page: (await call('hello')).claimed ? 'ask' : 'create' };
  } catch (e) {
    const down = !e.status || e.status >= 500;
    welcome = { page: down ? 'offline' : 'badinvite', message: e.message };
    if (kind && down) history.replaceState(null, '', `#${kind}=${code}`);
  }
  draw(true);
}

addEventListener('hashchange', () => (/^#(join|me)=/.test(location.hash) ? start() : (closeSheets(), draw())));
let synced = native ? nativeStatus()?.lastSync : 0;
addEventListener('stepoff-native', (e) => {
  if (route().page === 'sync') draw();
  if (e.detail.lastSync !== synced) { synced = e.detail.lastSync; load(); } // new steps were just sent
});
addEventListener('stepoff-sources', (e) => showSources(e.detail));
addEventListener('online', load);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden && token()) load(); }, 60000);
navigator.serviceWorker?.register('/sw.js').catch(() => {});
start();
