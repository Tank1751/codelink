// Stats, away from the playing screen: time, mistakes, stronger and weaker places.
import { el, icon, btn, plural } from './ui.js';
import { state, songs, dayKey } from './store.js';
import { go, topbar, chunksOf, barsText } from './app.js';
import { barNo } from './model.js';
import { secondsOf, dayRates, rates, barRate, handRates, bestAndWorst, troubles, sayTrouble } from './stats.js';

const cap = (t) => t[0].toUpperCase() + t.slice(1);
export function sayTime(s) {
  const m = Math.round(s / 60);
  if (m < 1) return s > 0 ? 'Under 1 min' : '0 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const sayDay = (key) => (key === dayKey() ? 'Today' : dateOf(key).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }));
const tile = (label, value, note = null) => el('div.tile', el('small', label), el('b', value), note ? el('small', note) : null);
const less = (x) => (Math.round(x) < 1 ? 'hardly any mistakes' : `${plural(Math.round(x), 'mistake')} in 100`);

const NS = 'http://www.w3.org/2000/svg';
const S = (tag, a) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); return n; };
/**
 * Columns or a line over days, one series. Touching it tells the value of that day above the chart.
 * points: [{ day, v, say }], top: a round number for the only grid line.
 */
function chart(kind, points, top, unit, label) {
  const read = el('p.read');
  const box = el('div.plot', { role: 'img' });
  box.setAttribute('aria-label', `${label}: ${points.filter((p) => p.v > 0 || kind === 'line').map((p) => `${sayDay(p.day)} ${p.say}`).join(', ')}`);
  const H = 116; const L = 0; const R = 46; const T = 10; const B = 20;
  let x = () => 0;
  let at = points.length - 1;
  const mark = S('line', { class: 'cross', y1: T, y2: H - B });
  const show = (i) => {
    at = i;
    read.replaceChildren(el('b', points[i].say), el('span', sayDay(points[i].day)));
    mark.setAttribute('x1', x(i)); mark.setAttribute('x2', x(i));
    box.querySelectorAll('[data-i]').forEach((n) => n.classList.toggle('on', +n.dataset.i === i));
  };
  const draw = () => {
    const w = box.clientWidth;
    if (!w) return;
    const slot = (w - L - R) / points.length;
    x = (i) => L + slot * (i + 0.5);
    const y = (v) => T + (H - T - B) * (1 - Math.min(1, v / top));
    const svg = S('svg', { width: w, height: H, viewBox: `0 0 ${w} ${H}`, 'aria-hidden': 'true' });
    svg.append(S('line', { class: 'grid', x1: 0, x2: w - R + 4, y1: y(top), y2: y(top) }), S('line', { class: 'base', x1: 0, x2: w - R + 4, y1: H - B, y2: H - B }));
    const text = (s, a) => { const t = S('text', a); t.textContent = s; svg.append(t); };
    text(`${top}${unit}`, { x: w, y: y(top) + 4, 'text-anchor': 'end' });
    text('0', { x: w, y: H - B + 4, 'text-anchor': 'end' });
    const short = (p) => (p.day === dayKey() ? 'Today' : dateOf(p.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));
    text(short(points[0]), { x: 0, y: H - 3 });
    if (points.length > 1) text(short(points[points.length - 1]), { x: w - R + 4, y: H - 3, 'text-anchor': 'end' });
    if (kind === 'bars') {
      const b = Math.min(24, slot - 2);
      points.forEach((p, i) => {
        if (!(p.v > 0)) return;
        const h = Math.max(3, H - B - y(p.v));
        const r = Math.min(4, b / 2, h);
        const n = S('path', { class: 'bar', d: `M${x(i) - b / 2} ${H - B}v${r - h}q0 ${-r} ${r} ${-r}h${b - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` });
        n.dataset.i = i; svg.append(n);
      });
    } else {
      svg.append(mark, S('polyline', { class: 'line', points: points.map((p, i) => `${x(i)},${y(p.v)}`).join(' ') }));
      points.forEach((p, i) => { const n = S('circle', { class: 'dot', cx: x(i), cy: y(p.v), r: 4.5 }); n.dataset.i = i; svg.append(n); });
    }
    box.replaceChildren(svg);
    show(at);
  };
  const touch = (e) => { if (e.type === 'pointermove' && e.pointerType === 'mouse' ? true : e.buttons || e.type === 'pointerdown') { const r = box.getBoundingClientRect(); const w = (r.width - L - R) / points.length; show(Math.max(0, Math.min(points.length - 1, Math.floor((e.clientX - r.left - L) / w)))); } };
  box.addEventListener('pointerdown', touch);
  box.addEventListener('pointermove', touch);
  return { node: el('div.chart', read, box), draw };
}
const nice = (v, steps) => steps.find((s) => s >= v) || Math.ceil(v / 60) * 60;

function page(title, parent, fill) {
  const node = el('main.page.stats', topbar(title, parent));
  const draws = [];
  fill(node, (c) => { node.append(c.node); draws.push(c.draw); });
  const draw = () => draws.forEach((f) => f());
  addEventListener('resize', draw);
  return { node, shown: draw, close: () => removeEventListener('resize', draw) };
}

/** Everything together. */
export async function statsPage() {
  const list = (await songs.all()).map((s) => ({ s, sec: secondsOf(s.id), r: rates(s.id) })).sort((a, b) => b.sec - a.sec);
  const last = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return dayKey(d); });
  const sec = (days) => days.reduce((t, d) => t + (state.log[d] || 0), 0);
  const all = Object.values(state.log).reduce((a, b) => a + b, 0);
  return page('Stats', '#/', (node, add) => {
    if (!all) { node.append(el('p.muted', 'Nothing here yet. Play a song for a minute and come back.')); return; }
    const month = last(28);
    node.append(el('div.tiles', tile('Last 7 days', sayTime(sec(last(7)))), tile('In total', sayTime(all)), tile('Days played', String(Object.values(state.log).filter((x) => x >= 60).length))));
    node.append(el('h2.sec', 'Minutes a day'));
    const pts = month.map((day) => ({ day, v: (state.log[day] || 0) / 60, say: sayTime(state.log[day] || 0) }));
    add(chart('bars', pts, nice(Math.max(...pts.map((p) => p.v)), [10, 20, 30, 45, 60, 90, 120]), ' min', 'Minutes practiced a day'));
    node.append(el('h2.sec', 'By song'));
    const known = list.filter((x) => x.sec >= 60);
    if (known.length) {
      node.append(el('div.rows', known.map(({ s, sec: t, r }) => el('button.srow', { type: 'button', onclick: () => go(`#/stats/${s.id}`) },
        el('span', el('b', s.title), el('small', r ? cap(less(r.wrong)) : 'Mistakes not counted yet')), el('span.val', sayTime(t)), el('i', { html: icon('right', 18) })))));
    }
    if (known.length < list.length) node.append(el('p.muted.tight', known.length ? 'The other songs have less than a minute so far.' : 'Time for each song is counted from now on. Practice one for a minute and it appears here.'));
  });
}

/** One song. */
export function songStatsPage(song) {
  const id = song.id;
  const { chunks } = chunksOf(song);
  const r = rates(id);
  const days = Object.keys(state.stats[id]?.days || {}).sort();
  return page(song.title, `#/song/${id}`, (node, add) => {
    node.append(el('div.tiles', tile('Practiced', sayTime(secondsOf(id))), tile('Mistakes in 100 notes', r ? String(r.wrong) : '–', r?.before != null ? `${r.before} before` : null), tile('Days played', String(days.length))));
    if (!r) { node.append(el('p.muted', 'Mistakes are counted while the app listens to you. Tap the microphone on the playing screen, play a little, and this page fills up.')); return; }

    const slips = troubles(song);
    if (slips.length) {
      node.append(el('h2.sec', 'Keeps slipping'), el('div.rows', slips.map((x) => el('button.srow', { type: 'button', onclick: () => go(`#/play/${id}?notes=${x.q}`) },
        el('span', el('b', cap(sayTrouble(song, x))), el('small', plural(x.count, 'note'))), el('span.val', 'Practice'), el('i', { html: icon('right', 18) })))));
    }

    const by = dayRates(id).slice(-14);
    if (by.length > 1) {
      node.append(el('h2.sec', 'Mistakes in 100 notes, day by day'));
      add(chart('line', by.map((d) => ({ day: d.day, v: d.rate, say: `${Math.round(d.rate)} in 100` })), nice(Math.max(...by.map((d) => d.rate)), [5, 10, 20, 30, 50, 75, 100]), '', 'Mistakes in 100 notes'));
    }

    const h = handRates(id);
    if (h) {
      const top = Math.max(h.R, h.L, 5);
      const [a, b] = [Math.round(h.L), Math.round(h.R)];
      node.append(el('h2.sec', Math.abs(a - b) < 3 ? 'Both hands are about equal' : `Your ${a < b ? 'left' : 'right'} hand is stronger`),
        el('div.hbars', [['Left hand', 'L', h.L], ['Right hand', 'R', h.R]].map(([name, k, v]) => el('div', el('span', name), el('i', el(`i.${k}`, { style: `width:${Math.max(1.5, (v / top) * 100)}%` })), el('b', String(Math.round(v)))))),
        el('p.muted.tight', 'Mistakes in 100 notes, where one hand plays alone.'));
    }

    const p = bestAndWorst(id, chunks);
    if (p) {
      const row = (label, { c, rate }) => el('button.srow', { type: 'button', onclick: () => go(`#/play/${id}?chunk=${c.n}`) }, el('span', el('small', label), el('b', `Part ${c.n}, ${barsText(c)}`)), el('span.val', less(rate)), el('i', { html: icon('right', 18) }));
      node.append(el('h2.sec', 'Your parts'), el('div.rows', row('Strongest', p.best), row('Needs the most work', p.worst)));
    }

    node.append(el('h2.sec', 'Where mistakes happen'));
    const info = song.bars.map((_, i) => barRate(id, i));
    const step = (x) => (x.n < 2 ? 'none' : x.rate < 4 ? 0 : x.rate < 12 ? 1 : x.rate < 25 ? 2 : x.rate < 40 ? 3 : 4);
    const say = el('span');
    const loop = btn('Practice', () => go(`#/play/${id}?bars=${at + 1}`), 'ghost slim');
    let at = info.reduce((m, x, i) => (x.n >= 2 && (m < 0 || x.rate > info[m].rate) ? i : m), -1);
    const cells = song.bars.map((_, i) => { const n = barNo(song, i); const c = el(`button.heat.h${step(info[i])}`, { type: 'button', onclick: () => pick(i) }, n ? String(n) : 'Up'); return c; });
    const pick = (i) => {
      at = i;
      cells.forEach((c, k) => c.setAttribute('aria-pressed', String(k === i)));
      say.replaceChildren(el('b', barNo(song, i) ? `Bar ${barNo(song, i)}` : 'Upbeat'), ` ${info[i].n < 2 ? 'not heard yet' : less(info[i].rate)}`);
    };
    node.append(el('div.heats', cells), el('div.legend', el('span', 'Few'), ...[0, 1, 2, 3, 4].map((k) => el(`i.h${k}`)), el('span', 'Many'), el('span.off', 'No box: not heard yet')), el('div.pickrow', say, loop));
    pick(Math.max(0, at));

    node.append(el('p.muted.tight.foot', `Counted while the app listens, since ${dateOf(days[0]).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. A mistake is a wrong key.${r.unheard ? ` Another ${r.unheard} in 100 notes were not heard: left out, very late, or too quiet for the microphone.` : ''}`));
  });
}
