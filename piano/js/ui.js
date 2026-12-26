// Small helpers for building screens, bottom sheets and icons.
const P = {
  back: '<path d="M15 5l-7 7 7 7"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M6 12h12"/>', mix: '<path d="M4 7h3.5c5 0 4 10 9 10H20M4 17h3.500c5 0 4-10 9-10H20M17 4l3 3-3 3M17 14l3 3-3 3"/>',
  play: '<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  prev: '<path d="M17 6l-8 6 8 6zM6.5 6v12"/>', next: '<path d="M7 6l8 6-8 6zM17.5 6v12"/>',
  more: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/>',
  mic: '<path d="M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.8"/>',
  metro: '<path d="M8.5 4h7l3 16h-13zM12 15l6-9M6.8 15h10.4"/>',
  band: '<ellipse cx="12" cy="9" rx="8" ry="3.5"/><path d="M4 9v7c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V9M15 5l5-3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  edit: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/>', image: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 16l4.5-4.5L15 18M13 15l2.5-2.5L20 17"/><circle cx="15.5" cy="8.5" r="1.3"/>',
  file: '<path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5"/>',
  text: '<path d="M5 6h14M5 11h14M5 16h9"/>', share: '<path d="M12 15V4M8 7.5L12 4l4 3.5M6 12v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6"/>',
  loop: '<path d="M17 3l3 3-3 3M4 11V9.5A3.5 3.5 0 0 1 7.500 6H20M7 21l-3-3 3-3M20 13v1.500a3.500 3.500 0 0 1-3.500 3.500H4"/>',
  gear: '<path d="M10.2 5.6L10.4 2.9L13.6 2.9L13.8 5.6L15.3 6.3L17.3 4.5L19.5 6.7L17.7 8.7L18.4 10.2L21.1 10.4L21.1 13.6L18.4 13.8L17.7 15.3L19.5 17.3L17.3 19.5L15.3 17.7L13.8 18.4L13.6 21.1L10.4 21.1L10.2 18.4L8.7 17.7L6.7 19.5L4.5 17.3L6.3 15.3L5.6 13.8L2.9 13.6L2.9 10.4L5.6 10.2L6.3 8.7L4.5 6.7L6.7 4.5L8.7 6.3z"/><circle cx="12" cy="12" r="2.8"/>',
  undo: '<path d="M8 5L4 9l4 4M4 9h9.500a5.500 5.500 0 0 1 0 11H9"/>', right: '<path d="M9 5l7 7-7 7"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2.500"/><path d="M16 5.500A2.500 2.500 0 0 0 13.500 4h-7A2.500 2.500 0 0 0 4 6.500v7A2.500 2.500 0 0 0 5.500 16"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>', dots: '<circle cx="5" cy="12" r="1.700" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.700" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.700" fill="currentColor" stroke="none"/>',
};
export const icon = (n, size = 24) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;

/** el('div.card', { onclick, html }, child, ...) */
export function el(spec, props = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const n = document.createElement(tag || 'div');
  if (cls.length) n.className = cls.join(' ');
  if (typeof props === 'string' || props instanceof Node || Array.isArray(props)) { kids.unshift(props); props = {}; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list' && k !== 'role') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
}
export const iconBtn = (name, label, onclick, cls = '') => {
  const b = el('button.ibtn', { type: 'button', html: icon(name), onclick, title: label });
  b.setAttribute('aria-label', label);
  if (cls) b.classList.add(...cls.split(' '));
  return b;
};
export const btn = (label, onclick, cls = '', ic = null) => {
  const b = el('button.btn', { type: 'button', onclick, html: ic ? icon(ic, 20) : '' });
  b.append(el('span', label));
  if (cls) b.classList.add(...cls.split(' '));
  return b;
};

let toastT;
export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  clearTimeout(toastT);
  if (!msg) { t.classList.remove('show'); return; }
  t.textContent = msg;
  t.classList.add('show');
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}

// Bottom sheets close with the phone's back button.
const open = [];
let ignorePop = 0;
export function sheet(title, content, { onclose, cls = '' } = {}) {
  const layer = document.getElementById('layer');
  const body = el('div.sheet-body', ...[content].flat());
  const box = el('div.sheet', { role: 'dialog', tabIndex: -1 }, el('div.sheet-head', el('h2', title || ''), iconBtn('close', 'Close', () => close())), body);
  if (cls) box.classList.add(cls);
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title || 'Options');
  const wrap = el('div.scrim', { onclick: (e) => { if (e.target === wrap) close(); } }, box);
  const before = document.activeElement;
  const entry = { done: false };
  const finish = () => {
    if (entry.done) return;
    entry.done = true;
    open.splice(open.indexOf(entry), 1);
    wrap.classList.add('out');
    setTimeout(() => wrap.remove(), 180);
    if (before && before.isConnected) before.focus({ preventScroll: true });
    onclose?.();
  };
  entry.finish = finish;
  const close = () => { if (entry.done) return; finish(); ignorePop++; history.back(); };
  open.push(entry);
  history.pushState({ sheet: open.length, d: history.state?.d || 0 }, '');
  layer.append(wrap);
  box.focus({ preventScroll: true });
  return { close, body, box, settled: () => entry.done };
}
/** Returns true if the back button was used up by a sheet. */
export function popSheet() {
  if (ignorePop) { ignorePop--; return true; }
  const top = open[open.length - 1];
  if (top) { top.finish(); return true; }
  return false;
}
/** Resolves once pending history steps from closing sheets are done, so it is safe to navigate. */
export const settle = () => new Promise((ok) => { const go = () => (ignorePop ? setTimeout(go, 10) : ok()); go(); });
export function dropSheets() { while (open.length) open[open.length - 1].finish(); }
/** Close every sheet and give back the history entries they used. */
export function closeSheets() {
  const n = open.length;
  if (!n) return;
  dropSheets();
  ignorePop++;
  history.go(-n);
}
export const sheetOpen = () => open.length > 0;
addEventListener('keydown', (e) => { if (e.key === 'Escape' && open.length) { e.preventDefault(); history.back(); } });

export function confirmSheet(title, text, yes, danger = false) {
  return new Promise((ok) => {
    let answer = false;
    const s = sheet(title, [el('p.muted', text), el('div.row', btn('Cancel', () => s.close(), 'ghost grow'), btn(yes, () => { answer = true; s.close(); }, danger ? 'danger grow' : 'grow'))], { onclose: () => settle().then(() => ok(answer)) });
  });
}
export function promptSheet(title, value, yes = 'Save') {
  return new Promise((ok) => {
    let out = null;
    const inp = el('input.field', { value, enterKeyHint: 'done', onkeydown: (e) => { if (e.key === 'Enter') go(); } });
    inp.setAttribute('aria-label', title);
    const go = () => { out = inp.value.trim(); s.close(); };
    const s = sheet(title, [inp, btn(yes, go, 'wide')], { onclose: () => settle().then(() => ok(out)) });
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
  });
}
/** A segmented control. options: [[value, label]] */
export function seg(options, value, onpick, label) {
  const box = el('div.seg', { role: 'group' });
  if (label) box.setAttribute('aria-label', label);
  const set = (v) => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
  for (const [v, l] of options) {
    const b = el('button', { type: 'button', onclick: () => { set(v); onpick(v); } }, l);
    b.dataset.v = v;
    box.append(b);
  }
  set(value);
  box.set = set;
  return box;
}
export function toggleRow(label, sub, value, onchange) {
  const inp = el('input', { type: 'checkbox', checked: value, onchange: () => onchange(inp.checked) });
  inp.setAttribute('role', 'switch');
  return el('label.toggle', el('span', el('b', label), sub ? el('small', sub) : null), inp, el('i'));
}
export const vibrate = (ms) => { try { navigator.vibrate?.(ms); } catch { /* not allowed */ } };
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
