// Small building blocks: elements, number and date formats, toasts and bottom sheets.
const SVG = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'circle', 'g', 'line', 'rect']);

// h('div.card', { onclick }, 'text', child) - text is always inserted as text, never as HTML.
export function h(spec, props, ...kids) {
  if (props instanceof Node || typeof props !== 'object' || props === null || Array.isArray(props)) { kids.unshift(props); props = {}; }
  const [tag, ...classes] = spec.split('.');
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag || 'div');
  if (classes.length) el.setAttribute('class', classes.join(' '));
  if (tag === 'button') el.type = 'button';
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'value') el.value = v;
    else if (k === 'class') el.setAttribute('class', `${el.getAttribute('class') || ''} ${v}`.trim());
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false && k !== '').map((k) => (k instanceof Node ? k : String(k))));
  return el;
}

const PATHS = {
  today: 'M4 17a8 8 0 1 1 16 0M12 17l4-5',
  challenges: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4v1a4 4 0 0 0 4 4M16 6h4v1a4 4 0 0 1-4 4M12 13v4M8 20h8',
  group: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-6 6.5-6s6.500 2.400 6.500 6M16 4.500a3.500 3.500 0 0 1 0 6.200M18 14.600c2.100.9 3.500 2.800 3.500 5.400',
  plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', check: 'M5 12.500l4.500 4.500L19 7.500',
  most: 'M5 20v-7M12 20V4M19 20v-11', goal: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M8 12.300l2.800 2.800L16 9.700',
  battle: 'M13 3L5 13.500h6L10 21l9-11h-6.500z', pencil: 'M4 20l1-4L16 5l3 3L8 19z', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  flame: 'M12 21c-3.900 0-6.500-2.600-6.500-6 0-4.500 4-6 4.500-11 4 2 8.500 6.500 8.500 11 0 3.400-2.600 6-6.500 6z',
};
export const icon = (name) => h('svg.icon', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: PATHS[name] }));

export const num = (n) => Math.round(n).toLocaleString('en');
export const short = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : num(n));
export const plural = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const nth = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
export const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

const ms = (day) => Date.parse(day + 'T00:00:00Z');
export const addDays = (day, n) => new Date(ms(day) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
const fmt = (day, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(ms(day));
export const letter = (day) => fmt(day, { weekday: 'narrow' });
export const niceDay = (day) => fmt(day, { weekday: 'short', day: 'numeric', month: 'short' });
export const range = (a, b) => (a === b ? niceDay(a) : `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short' })}`);

export function ago(then, now = Date.now()) {
  const min = Math.floor((now - then) / 60000);
  if (min < 2) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  // An open sheet covers everything outside it, so the message has to move in.
  (document.querySelector('dialog[open]') || document.body).append(el);
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500 + message.length * 40);
}

export function sheet(title, ...content) {
  const d = h('dialog.sheet', { 'aria-label': title },
    h('div.sheet-in', h('h2', title), content));
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => {
    if (d.contains(document.getElementById('toast'))) document.body.append(document.getElementById('toast'));
    d.remove();
    if (!d.replaced && history.state?.sheet) history.back();
  });
  // An entry of its own in the history, so the phone's back button closes the sheet and not the page.
  if (!closeSheets(true)) history.pushState({ sheet: true }, '');
  document.body.append(d);
  d.showModal();
  return d;
}

export function closeSheets(replaced = false) {
  const open = document.querySelectorAll('dialog[open]');
  open.forEach((d) => { d.replaced = replaced; d.close(); });
  return open.length > 0;
}
addEventListener('popstate', () => { if (!history.state?.sheet) closeSheets(); });

export const randomKey = () => crypto.randomUUID();

export function ask(title, message, yes, action, danger = true) {
  const d = sheet(title, h('p', message),
    h('div.row2',
      h('button.btn.quiet', { onclick: () => d.close() }, 'Cancel'),
      h('button.btn', { class: danger ? 'danger' : '', onclick: () => { d.close(); action(); } }, yes)));
}

export async function copy(value, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(value);
    toast(done);
  } catch {
    const box = h('input.input', { value, readonly: true, onfocus: (e) => e.target.select() });
    sheet('Copy this', box);
    box.focus();
  }
}

export async function share(message, url) {
  if (window.StepoffNative) return window.StepoffNative.share(`${message} ${url}`);
  if (navigator.share) {
    try { await navigator.share({ text: message, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  return copy(url, 'Link copied');
}
