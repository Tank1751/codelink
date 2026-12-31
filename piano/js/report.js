// After playing a song through: the weak bars in red, and one tap to practise just those.
import { el, icon, btn, sheet, plural } from './ui.js';
import { barNo } from './model.js';
import { barGrid, barsOf } from './picker.js';
import { formatBars, sayBars, sayChoice } from './bars.js';
import { lastRun, spotsOf } from './through.js';
import { go } from './app.js';

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0] || '');

export function reportSheet(song, chunks, { onclose } = {}) {
  const run = lastRun(song);
  if (!run) return null;
  const n = run.good.length + run.shaky.length + run.weak.length;
  const bad = run.weak.length ? run.weak : run.shaky;
  const play = (q) => go(`#/play/${song.id}${q}`, /^#\/play\//.test(location.hash));
  const what = (s) => and([s.wrong && plural(s.wrong, 'wrong note'), s.miss && `${s.miss} left out`, s.slow && plural(s.slow, 'long stop')].filter(Boolean));
  const part = (s) => chunks.filter((c) => !c.empty && s.bars.some((i) => i >= c.from && i <= c.to));
  const box = { sel: new Set(bad) };
  const start = btn('', () => play(`?bars=${formatBars(box.sel)}`), 'grow', 'loop');
  const whole = btn('', () => { const ps = part({ bars: bad }); play(ps.length === 1 ? `?chunk=${ps[0].sameAs || ps[0].n}` : `?bars=${formatBars(ps.flatMap(barsOf))}`); }, 'ghost grow', 'loop');
  const look = (i) => (run.weak.includes(i) ? 'weak' : run.shaky.includes(i) ? 'shaky' : run.good.includes(i) ? '' : 'unplayed');
  const { grid, show } = barGrid(song, barNo, box, { cls: look, say: (i) => ({ weak: ', needs work', shaky: ', a small slip', unplayed: ', not played' }[look(i)] || ''), changed: () => paint() });
  const paint = () => { show(); start.disabled = !box.sel.size; start.lastChild.textContent = box.sel.size ? `Practice ${sayBars(song, [...box.sel])}` : 'Choose bars'; };
  paint();
  const ps = part({ bars: bad });
  if (ps.length) whole.lastChild.textContent = ps.length === 1 ? `Practice part ${ps[0].n}` : ps.length > 3 ? 'Practice whole parts' : `Practice ${sayChoice(song, ps.flatMap(barsOf), chunks)}`;
  const spots = spotsOf(run);
  const s = sheet(bad.length ? `${plural(bad.length, 'bar')} to work on` : 'No weak bars', [
    el('p.muted.tight', `${run.good.length} of ${plural(n, 'bar')} went well.${run.weak.length ? ' Red ones need work' : ''}${run.weak.length && run.shaky.length ? ', light red had one small slip' : !run.weak.length && run.shaky.length ? ' The light red ones had one small slip' : ''}${bad.length ? '. ' : ' '}${bad.length ? 'Tap bars to choose others.' : 'Every note was there.'}`),
    grid,
    spots.length ? el('div.spotlist', spots.slice(0, 5).map((x) => el('button.wspot', { type: 'button', onclick: () => play(`?bars=${formatBars(x.bars)}`) },
      el('span', el('b', cap(sayBars(song, x.bars))), el('small', what(x))), el('span.more', el('span', 'Practice'), el('i', { html: icon('right', 18) }))))) : null,
    el('div.row.wrap', bad.length && ps.length ? whole : null, btn('See the sheet music', () => play('?sheet=1'), 'ghost grow', 'text'), btn('Play it through again', () => play(`?through=1&r=${Date.now() % 1e6}`), 'ghost grow', 'undo')),
    bad.length ? el('div.row.stick', start) : null], { onclose, cls: 'report' });
  return s;
}
