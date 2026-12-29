// Everything about showing one challenge: its name, standing, card and full page.
import { h, icon, num, short, plural, nth, names, niceDay, range, daysBetween, addDays, letter } from './ui.js';

export const KINDS = {
  most: { name: 'Most steps', about: 'Whoever walks the most wins' },
  goal: { name: 'Daily goal', about: 'Reach your goal every day' },
  battle: { name: 'Battle', about: 'You against one friend' },
  group: { name: 'Team goal', about: 'Reach one big number together' },
};

export const memberOf = (s, id) => s.members.find((m) => m.id === id) || { id, name: 'Someone who left', color: '#77818c', gone: true };
export const nameOf = (s, id) => (id === s.me.id ? 'You' : memberOf(s, id).name);
export const dot = (m) => h('span.avatar', { style: { '--c': m.color } }, [...m.name][0].toUpperCase());

export function titleOf(s, c) {
  if (c.title) return c.title;
  const ids = [...c.people.map((p) => p.id), ...c.asked];
  if (c.type === 'battle' && ids.length === 2) {
    const a = ids.includes(s.me.id) ? s.me.id : c.creator;
    const b = ids.find((i) => i !== a);
    return `${nameOf(s, a)} vs ${memberOf(s, b).name}`;
  }
  if (c.type === 'group') return `${short(c.target)} together`;
  if (c.type === 'goal') return `${short(c.target)} a day`;
  return 'Most steps';
}

export function when(s, c) {
  if (c.phase === 'soon') { const n = daysBetween(s.today, c.start); return n === 1 ? 'Starts tomorrow' : `Starts in ${n} days`; }
  if (c.phase === 'live') { const n = daysBetween(s.today, c.end); return n === 0 ? 'Last day' : n === 1 ? '1 day left' : `${n} days left`; }
  if (c.phase === 'waiting') return 'Result at noon';
  return `Ended ${niceDay(c.end)}`;
}

// One sentence saying how it's going, from the viewer's side.
export function standing(s, c) {
  const me = c.people.find((p) => p.id === s.me.id);
  const open = c.phase === 'live' || c.phase === 'waiting';
  if (c.asked.includes(s.me.id) && (c.phase === 'soon' || c.phase === 'live')) return `${nameOf(s, c.creator)} invited you`;
  if (c.type === 'battle' && c.people.length < 2) return `Waiting for ${names(c.asked.map((id) => memberOf(s, id).name))} to accept`;
  if (c.phase === 'soon') return range(c.start, c.end);
  if (c.type === 'group') {
    if (c.total >= c.target) return open ? 'Goal reached!' : 'You made it!'.replace('You', me ? 'You' : 'They');
    return open ? `${short(c.target - c.total)} to go` : `${short(c.target - c.total)} short`;
  }
  if (c.type === 'goal') {
    const days = daysBetween(c.start, c.end) + 1;
    if (!open) return c.winners.length ? `${names(c.winners.map((id) => nameOf(s, id)))} did it` : 'Nobody hit every day';
    return me ? `${me.hits} of ${plural(days, 'day')} done` : plural(c.people.length, 'person', 'people');
  }
  const [first, second] = c.people;
  if (!first || !first.total) return open ? 'No steps yet' : 'No steps were counted';
  if (!second && (me || !open)) return `${num(first.total)} ${open ? 'so far' : 'steps'}`;
  if (!open) return c.winners.length > 1 ? `Draw between ${names(c.winners.map((id) => nameOf(s, id)))}` : `${nameOf(s, first.id)} won`;
  if (!me) return second?.rank === 1 ? 'Tied for first' : `${nameOf(s, first.id)} leads`;
  if (me.rank === 1) {
    if (second.rank === 1) return 'Tied for first';
    return `You lead by ${num(me.total - second.total)}`;
  }
  const ahead = c.people.findLast((p) => p.total > me.total);
  return c.people.length === 2 ? `${num(ahead.total - me.total)} behind ${nameOf(s, ahead.id)}`
    : `${nth(me.rank)}, ${num(ahead.total - me.total)} behind ${nameOf(s, ahead.id)}`;
}

export function card(s, c) {
  const share = c.type === 'group' ? Math.min(1, c.total / c.target) : null;
  return h('a.card.ch', { href: `#c/${c.id}` },
    h('span.kind', icon(c.type)),
    h('div.grow', h('strong', titleOf(s, c)), h('span.sub', standing(s, c)),
      share !== null && c.phase !== 'soon' && h('div.bar', h('i', { style: { width: `${share * 100}%` } }))),
    h('span.when', when(s, c)));
}

// Two people side by side, with one bar split between them.
export function duel(s, c, onPerson) {
  const two = [...c.people].sort((a) => (a.id === s.me.id ? -1 : 0));
  const all = two[0].total + two[1].total;
  const side = (p) => {
    const m = memberOf(s, p.id);
    const inside = [dot(m), h('b', { class: p.total >= 1e6 ? 'long' : '' }, num(p.total)), h('span.line', nameOf(s, p.id), Object.values(s.reactions[c.id]?.[p.id] || {}).join(''), p.days.some((x) => x?.m) && mark({ m: true })),
      c.phase === 'done' && c.winners.includes(p.id) && h('span.pill', c.winners.length > 1 ? 'Draw' : 'Winner')];
    return p.id === s.me.id || m.gone ? h('div.side', inside) : h('button.side', { onclick: () => onPerson(m), 'aria-label': `${m.name}, ${num(p.total)} steps. React` }, inside);
  };
  return [h('div.duel', two.map(side)),
    h('div.split', two.map((p) => h('i', { style: { 'flex-grow': all ? Math.max(0.02, p.total / all) : 1, background: memberOf(s, p.id).color } })))];
}

const mark = (x) => x?.m && h('span.typed', { title: 'Typed in by hand' }, icon('pencil'));

function dayRow(s, c, p) {
  const days = p.days.map((x, i) => {
    const day = addDays(c.start, i);
    const hit = x && x.s >= p.goal;
    const state = hit ? 'hit' : x === null && day > s.today ? '' : day === s.today && c.phase === 'live' ? 'now' : 'miss';
    return h('span.tick', { class: state, title: `${niceDay(day)}: ${x ? num(x.s) : 'no steps yet'}` }, hit ? icon('check') : letter(day));
  });
  return h('div.ticks', days);
}

export function board(s, c, onPerson) {
  if (c.phase === 'soon') {
    return h('div.people', c.people.map((p) => {
      const m = memberOf(s, p.id);
      return h('div.person', dot(m), h('div.grow', h('strong', nameOf(s, p.id)), c.type === 'goal' && h('span.sub', `${num(p.goal)} a day`)));
    }));
  }
  const top = Math.max(1, ...c.people.map((p) => p.total));
  return h('div.people', c.people.map((p) => {
    const m = memberOf(s, p.id);
    const typed = p.days.find((x) => x?.m);
    const got = Object.entries(s.reactions[c.id]?.[p.id] || {});
    const won = c.phase === 'done' && c.type !== 'group' && c.winners.includes(p.id);
    const inside = [
      c.type !== 'group' && c.type !== 'goal' && h('span.rank', { class: p.rank === 1 && p.total ? 'first' : '' }, p.rank),
      dot(m),
      h('div.grow',
        h('div.line', h('strong', nameOf(s, p.id)), won && h('span.pill', c.type === 'goal' ? 'Did it' : c.winners.length > 1 ? 'Draw' : 'Winner'),
          got.length > 0 && h('span.got', got.map(([, e]) => e).join(''))),
        c.type === 'goal' ? [h('span.sub', `${num(p.goal)} a day`), dayRow(s, c, p)]
          : h('div.bar', h('i', { style: { width: `${(p.total / top) * 100}%`, background: m.color } }))),
      h('span.steps', num(p.total), mark(typed)),
    ];
    return p.id === s.me.id || m.gone ? h('div.person', { class: p.id === s.me.id ? 'mine' : '' }, inside)
      : h('button.person', { onclick: () => onPerson(m), 'aria-label': `${m.name}, ${num(p.total)} steps. React` }, inside);
  }));
}
