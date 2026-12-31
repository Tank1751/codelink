// A grid of cells to choose from: tap one, or slide sideways over several. Used for bars and for whole parts.
import { el } from './ui.js';

/**
 * items: [{ label, name, cls }]; box: { sel } holds a Set, whatever is in it; on(i): is this cell chosen?
 * put(i, yes): choose or drop it; changed(): after every change.
 */
export function cellGrid(items, box, { name, on, put, changed }) {
  let slide = null;
  let slid = false;
  const cells = items.map((x, i) => {
    const b = el('button.cell', { type: 'button', onclick: (e) => { if (slid && e.detail) return; put(i, !on(i)); changed(); } }, x.label);
    if (x.cls) b.classList.add(...x.cls.split(' '));
    b.dataset.i = i;
    b.setAttribute('aria-label', x.name);
    return b;
  });
  const grid = el('div.cells', { role: 'group' }, cells);
  grid.setAttribute('aria-label', name);
  // Sliding sideways takes in several, up and down still scrolls.
  const cellAt = (e) => { const c = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.cell'); return c && grid.contains(c) ? +c.dataset.i : null; };
  grid.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    slid = false;
    const i = cellAt(e);
    slide = i == null ? null : { i, last: i, before: new Set(box.sel), add: !on(i) };
  });
  grid.addEventListener('pointermove', (e) => {
    if (!slide || !e.isPrimary) return;
    const i = cellAt(e);
    if (i == null || i === slide.last) return;
    slide.last = i;
    slid = true;
    box.sel = new Set(slide.before);
    for (let k = Math.min(i, slide.i); k <= Math.max(i, slide.i); k++) put(k, slide.add);
    changed();
  });
  grid.addEventListener('pointerup', () => { slide = null; });
  grid.addEventListener('pointercancel', () => { if (slide && slid) { box.sel = slide.before; changed(); } slide = null; });
  grid.addEventListener('contextmenu', (e) => e.preventDefault());
  const show = () => cells.forEach((c, i) => {
    const yes = on(i);
    c.setAttribute('aria-pressed', String(yes));
    c.classList.toggle('first', yes && !(i && on(i - 1)));
    c.classList.toggle('last', yes && !(i < cells.length - 1 && on(i + 1)));
  });
  return { grid, cells, show };
}
/** The bars of a song as cells; cls(i) may add a look, say(i) more words for screen readers. */
export function barGrid(song, barNo, box, { cls = () => '', say = () => '', changed }) {
  const g = cellGrid(song.bars.map((_, i) => { const no = barNo(song, i); return { label: no ? String(no) : 'Up', name: `${no ? `Bar ${no}` : 'Upbeat'}${say(i)}`, cls: cls(i) }; }), box,
    { name: 'Bars of the song', on: (i) => box.sel.has(i), put: (i, yes) => { if (yes) box.sel.add(i); else box.sel.delete(i); }, changed });
  g.grid.classList.add('bars');
  return g;
}
export const barsOf = (c) => Array.from({ length: c.to - c.from + 1 }, (_, i) => c.from + i);
