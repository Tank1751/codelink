// The pages. Each takes (state, app) and returns elements; app.do() sends a change to the server.
import { h, icon, num, randomKey, short, plural, addDays, daysBetween, letter, niceDay, range, ago, sheet, ask, copy, share, toast } from './ui.js';
import { KINDS, card, board, duel, dot, memberOf, nameOf, titleOf, when, standing } from './challenge.js';

const top = (title, back, action) => h('header.top',
  back && h('a.iconbtn', { href: back, 'aria-label': 'Back' }, icon('back')), h('h1', title), action);
const field = (label, input, hint) => h('label.field', h('span', label), input, hint && h('small', hint));
const stepsInput = (value, props) => h('input.input.big', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value, ...props });
// Accepts 10000, 10,000 and 10.000, but not 8123.5, which would otherwise turn into 81,235.
const typedNumber = (el) => { const s = el.value.trim(); return /^(\d{1,9}|\d{1,3}([.,'’\s]\d{3}){1,2})$/.test(s) ? Number(s.replace(/\D/g, '')) : NaN; };
const SHOWS = 'Joining shows the others your steps for these days.';
const mine = (s) => memberOf(s, s.me.id);
const stepsOn = (m, day) => m.days?.[day]?.s ?? 0;

function ring(steps, goal) {
  const r = 88; const all = 2 * Math.PI * r; const arc = all * 0.75; const done = Math.min(1, steps / goal);
  const c = (cls, len) => h('circle', { class: cls, cx: 100, cy: 100, r, 'stroke-dasharray': `${len} ${all}`, transform: 'rotate(135 100 100)' });
  return h('div.ring', { role: 'img', 'aria-label': `${num(steps)} of ${num(goal)} steps today` },
    h('svg', { viewBox: '0 0 200 200' }, c('track', arc), done > 0 && c(done === 1 ? 'fill full' : 'fill', Math.max(0.1, arc * done))),
    h('div.ring-in', h('b', num(steps)), h('span', steps >= goal ? 'Goal reached' : `of ${num(goal)}`)));
}

function week(s, m, onDay) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(s.today, i - 6));
  const max = Math.max(m.goal * 1.15, ...days.map((d) => stepsOn(m, d)));
  return h('div.week', { style: { '--goal': `${(m.goal / max) * 100}%` } }, days.map((d) => {
    const x = m.days[d]; const n = x?.s ?? 0;
    const inside = [h('span.n', x ? [short(n), x.m && '*'] : '–'), h('span.col', h('i', { class: n >= m.goal ? 'full' : '', style: { height: `${(n / max) * 100}%` } })), h('span', { class: d === s.today ? 'now' : '' }, letter(d))];
    const label = `${niceDay(d)}: ${num(n)} steps${x?.m ? ', typed in by hand' : ''}`;
    return onDay ? h('button.day', { onclick: () => onDay(d), 'aria-label': `${label}. Change` }, inside) : h('div.day', { 'aria-label': label, role: 'img' }, inside);
  }));
}

export function today(s, app) {
  const m = mine(s);
  const got = Object.entries(s.reactions.today?.[s.me.id] || {});
  const live = s.challenges.filter((c) => (c.phase === 'live' || c.phase === 'waiting') && c.people.some((p) => p.id === s.me.id));
  const asked = s.challenges.filter((c) => c.phase !== 'done' && c.phase !== 'waiting' && c.asked.includes(s.me.id));
  const none = !m.synced && !Object.keys(m.days).length;
  return [
    h('header.top', h('h1', s.group.name), h('a.me', { href: '#me', 'aria-label': 'Your settings' }, dot(m))),
    h('section.hero', ring(stepsOn(m, s.today), m.goal),
      m.streak > 0 && h('div.streak', icon('flame'), `${plural(m.streak, 'day')} in a row`),
      got.length > 0 && h('div.gotline', got.map(([id, e]) => h('span', e, ' ', memberOf(s, id).name)))),
    none ? h('a.card.notice', { href: '#sync' }, h('div.grow', h('strong', 'Connect your steps'), h('span.sub', 'So they count without you doing anything')), icon('next'))
      : [week(s, m, (d) => typeSteps(s, app, d)), syncLine(s, m)],
    asked.map((c) => h('div.card.asked', h('div', h('strong', titleOf(s, c)), h('span.sub', `${nameOf(s, c.creator)} invited you.${c.type === 'goal' ? ` Your goal: ${num(c.myGoal)} a day.` : ''} ${m.share ? '' : SHOWS}`)),
      h('div.row2', h('button.btn.quiet', { onclick: () => app.do(`challenges/${c.id}/leave`, {}) }, 'No thanks'), h('button.btn', { onclick: () => app.do(`challenges/${c.id}/join`, {}, "You're in") }, 'Join')))),
    live.length > 0 && h('section', h('h2', 'Your challenges'), live.map((c) => card(s, c))),
    !live.length && !asked.length && h('section.empty', h('p', 'No challenge running.'), h('a.btn', { href: '#new' }, 'Start one')),
  ];
}

function syncLine(s, m) {
  if (s.me.problem) return h('a.syncline.bad', { href: '#sync' }, 'Your phone had trouble sending steps');
  if (!m.synced) return h('a.syncline', { href: '#sync' }, 'Not connected. Connect your phone');
  return h('a.syncline', { href: '#sync', class: s.now - m.synced > 2 * 86400000 ? 'bad' : '' }, `Steps from ${s.me.source}, ${ago(m.synced, s.now)}`);
}

function typeSteps(s, app, day) {
  const typed = s.me.typed[day];
  const box = stepsInput(typed ?? '', { placeholder: num(stepsOn(mine(s), day)), 'aria-label': 'Steps' });
  const send = async (steps, done) => { if (await app.do('steps', { day, steps }, done)) d.close(); };
  const save = () => {
    const n = typedNumber(box); const x = mine(s).days[day];
    if (Number.isNaN(n)) toast('Please enter a whole number.');
    else if (x && !x.m && n <= x.s) toast(`Your phone counted ${num(x.s)}, and the higher number is used.`);
    else send(n, 'Saved');
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  const d = sheet(niceDay(day), h('p', 'Did syncing miss some steps? Type the right number. Friends see a small pencil next to it, and the higher count is used.'), box,
    h('div.row2', typed !== undefined ? h('button.btn.quiet', { onclick: () => send(null, 'Removed') }, 'Remove') : h('button.btn.quiet', { onclick: () => d.close() }, 'Cancel'),
      h('button.btn', { onclick: save }, 'Save')));
}

export function react(s, app, m, scope, extra) {
  const now = s.reactions[scope]?.[m.id]?.[s.me.id];
  const d = sheet(m.name, extra, h('div.emoji', s.emoji.map((e) => h('button', {
    class: e === now ? 'on' : '', 'aria-label': `React ${e}`, 'aria-pressed': String(e === now),
    onclick: () => { d.close(); app.do('react', { scope, to: m.id, emoji: e === now ? null : e }); },
  }, e))));
}

export function challenges(s) {
  const part = (title, list) => list.length > 0 && h('section', h('h2', title), list.map((c) => card(s, c)));
  const by = (...p) => s.challenges.filter((c) => p.includes(c.phase));
  return [
    top('Challenges', null, h('a.iconbtn.add', { href: '#new', 'aria-label': 'New challenge' }, icon('plus'))),
    !s.challenges.length && h('section.empty', h('p', 'Nothing here yet. Anyone in the group can start a challenge.'), h('a.btn', { href: '#new' }, 'Start the first one')),
    part('Running', by('live', 'waiting').reverse()), part('Coming up', by('soon').reverse()), part('Finished', by('done')),
  ];
}

export function challenge(s, app, id) {
  const c = s.challenges.find((x) => x.id === id);
  if (!c) return [top('Challenge', '#challenges'), h('section.empty', h('p', 'This challenge no longer exists.'))];
  const inside = c.people.some((p) => p.id === s.me.id);
  const asked = c.asked.includes(s.me.id);
  const open = c.phase === 'soon' || c.phase === 'live';
  const me = c.people.find((p) => p.id === s.me.id);
  const others = c.asked.filter((x) => x !== s.me.id).map((x) => memberOf(s, x).name);
  return [
    top(titleOf(s, c), '#challenges', c.canEdit && open && h('a.textbtn', { href: `#edit/${c.id}` }, 'Edit')),
    h('p.meta', `${KINDS[c.type].name}, ${range(c.start, c.end)}`),
    h('div.verdict', h('strong', standing(s, c)), h('span.sub', c.phase === 'waiting' ? 'Late steps still count until noon' : when(s, c))),
    c.type === 'group' && c.phase !== 'soon' && h('div.team', h('div.bar.fat', h('i', { style: { width: `${Math.min(1, c.total / c.target) * 100}%` } })), h('span', `${num(c.total)} of ${num(c.target)}`)),
    (c.type === 'battle' && c.people.length === 2 && c.phase !== 'soon' ? duel : board)(s, c, (m) => react(s, app, m, c.id)),
    open && !inside && !mine(s).share && (asked || c.type !== 'battle') && h('p.hint', SHOWS),
    asked && open && c.type === 'goal' && h('p.hint', `Your goal would be ${num(c.myGoal)} a day.`),
    others.length > 0 && open && h('p.hint', `Not joined yet: ${others.join(', ')}`),
    c.phase !== 'soon' && c.people.some((p) => p.id !== s.me.id) && h('p.hint', 'Tap a friend to react.'),
    h('div.actions',
      open && !inside && (asked || c.type !== 'battle') && h('button.btn', { onclick: () => app.do(`challenges/${c.id}/join`, {}, "You're in") }, 'Join'),
      open && asked && h('button.btn.quiet', { onclick: () => app.do(`challenges/${c.id}/leave`, {}) }, 'No thanks'),
      c.goalOpen && me && open && h('button.btn.quiet', { onclick: () => ownGoal(app, c, me) }, 'Change my goal'),
      open && inside && c.type !== 'battle' && h('button.btn.quiet', { onclick: () => ask('Leave this challenge?', 'Your steps will no longer count in it.', 'Leave', () => app.do(`challenges/${c.id}/leave`, {})) }, 'Leave')),
  ];
}

function ownGoal(app, c, me) {
  const box = stepsInput(me.goal, { 'aria-label': 'Steps a day' });
  const d = sheet('Your goal', h('p', 'Pick what is a stretch for you. You can change it until the end of your first day.'), box,
    h('button.btn', { onclick: async () => { const goal = typedNumber(box); if (Number.isNaN(goal)) toast('Please enter a whole number.'); else if (await app.do(`challenges/${c.id}/goal`, { goal }, 'Saved')) d.close(); } }, 'Save'));
}

// Keeps what was entered while the form is open; the page is never redrawn under someone's fingers.
export function newChallenge(s, app) {
  const others = s.members.filter((m) => !m.gone && m.id !== s.me.id);
  const f = { type: null, len: 7, start: s.today, end: addDays(s.today, 6), custom: false, target: { goal: 10000, group: null }, picked: new Set(others.map((m) => m.id)), rival: others.length === 1 ? others[0].id : null, own: false, goals: {}, title: '', key: randomKey() };
  let live = []; // small texts that follow what is typed, so the page isn't rebuilt under a finger
  const follow = (el, update) => { live.push(() => update(el)); update(el); return el; };
  const changed = () => live.forEach((x) => x());
  const box = h('div');
  const head = h('div');
  const people = () => [s.me.id, ...f.picked];
  const draw = () => {
    const chip = box.contains(document.activeElement) && document.activeElement.matches('.chip') && document.activeElement.textContent;
    live = [];
    head.replaceChildren(top(f.type ? KINDS[f.type].name : 'New challenge', f.type ? null : '#challenges'));
    box.replaceChildren(...(f.type ? form() : pick()));
    if (chip) [...box.querySelectorAll('.chip')].find((x) => x.textContent === chip)?.focus({ preventScroll: true });
  };
  const pick = () => Object.entries(KINDS).map(([type, k]) => h('button.card.ch', {
    onclick: () => {
      if (type === 'battle' && !others.length) return toast('Invite a friend first.');
      f.type = type; draw(); scrollTo(0, 0);
    },
  }, h('span.kind', icon(type)), h('div.grow', h('strong', k.name), h('span.sub', k.about)), icon('next')));
  const chips = (list, on, set) => h('div.chips', list.map(([v, label]) => h('button.chip', { class: on(v) ? 'on' : '', 'aria-pressed': String(on(v)), onclick: () => { set(v); draw(); } }, label)));
  const days = () => daysBetween(f.start, f.end) + 1;
  const idea = () => people().length * days() * 8000;
  const typedDates = (e, key) => { if (e.target.value) { f[key] = e.target.value; changed(); } };
  // A page left open overnight must not start yesterday.
  const catchUp = () => { const now = app.today(); if (f.start < now) { const n = days(); f.start = now; f.end = addDays(now, n - 1); return true; } return false; };
  app.onNewDay = () => { if (catchUp()) draw(); };
  const setLen = (n) => { f.custom = n === 0; if (n) { f.len = n; f.start = app.today(); f.end = addDays(f.start, n - 1); } };
  const form = () => {
    const kids = [];
    if (f.type === 'battle') kids.push(h('div.field', h('span', 'Against'), chips(others.map((m) => [m.id, m.name]), (v) => f.rival === v, (v) => { f.rival = v; })));
    kids.push(h('div.field', h('span', 'How long'), chips([[1, 'One day'], [3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '30 days'], [0, 'Pick dates']], (v) => (f.custom ? v === 0 : v === f.len), setLen),
      f.custom ? h('div.row2',
        field('First day', h('input.input', { type: 'date', value: f.start, min: app.today(), max: addDays(app.today(), 60), oninput: (e) => typedDates(e, 'start') })),
        field('Last day', follow(h('input.input', { type: 'date', value: f.end, oninput: (e) => typedDates(e, 'end') }), (el) => { el.min = f.start; el.max = addDays(f.start, 91); })))
        : h('small', `${range(f.start, f.end)}, starting today`)));
    if (f.type === 'goal') kids.push(field('Steps a day', stepsInput(Number.isNaN(f.target.goal) ? '' : num(f.target.goal), { oninput: (e) => { f.target.goal = typedNumber(e.target); changed(); } })));
    if (f.type === 'group') {
      const total = () => f.target.group ?? idea();
      const box2 = stepsInput('', { oninput: (e) => { f.target.group = typedNumber(e.target); changed(); } });
      kids.push(field('Steps together', follow(box2, (el) => { if (f.target.group === null) el.value = num(idea()); else if (!el.value) el.value = Number.isNaN(f.target.group) ? '' : num(f.target.group); }),
        follow(h('span'), (el) => { el.textContent = total() > 0 && days() > 0 ? `That's about ${num(total() / days() / people().length)} a day each` : ''; })));
    }
    if (f.type !== 'battle' && others.length) {
      kids.push(h('div.field', h('span', 'Who plays'), chips([[s.me.id, 'You'], ...others.map((m) => [m.id, m.name])], (v) => v === s.me.id || f.picked.has(v), (v) => { if (v !== s.me.id) f.picked.has(v) ? f.picked.delete(v) : f.picked.add(v); })));
    }
    const hidden = (f.type === 'battle' ? [f.rival] : [...f.picked]).map((id) => others.find((m) => m.id === id)).filter((m) => m && !m.share);
    if (hidden.length) kids.push(h('p.hint', `${hidden.map((m) => m.name).join(', ')} will be asked first, because their steps are private.`));
    if (f.type === 'goal' && f.picked.size) {
      kids.push(h('label.switch', h('span', 'Different goal for each person'), h('input', { type: 'checkbox', role: 'switch', checked: f.own, onchange: (e) => { f.own = e.target.checked; draw(); } })));
      if (f.own) kids.push(h('div.own', people().map((id) => field(nameOf(s, id), follow(stepsInput(f.goals[id] ? num(f.goals[id]) : '', { oninput: (e) => { f.goals[id] = e.target.value.trim() ? typedNumber(e.target) : undefined; } }), (el) => { el.placeholder = f.target.goal ? num(f.target.goal) : ''; })))));
    }
    kids.push(field('Name (optional)', h('input.input', { type: 'text', maxlength: 40, value: f.title, placeholder: 'Loser cooks dinner', oninput: (e) => { f.title = e.target.value; } })));
    kids.push(h('div.row2', h('button.btn.quiet', { onclick: () => { f.type = null; draw(); } }, 'Back'), h('button.btn', { onclick: send }, 'Start')));
    return kids;
  };
  const send = async (e) => {
    if (f.type === 'battle' && !f.rival) return toast('Pick who you want to battle.');
    if (f.end < f.start) return toast('The last day must be on or after the first day.');
    catchUp();
    const body = { key: f.key, type: f.type, title: f.title, start: f.start, end: f.end, people: f.type === 'battle' ? [f.rival] : [...f.picked] };
    if (f.type === 'goal') { body.target = f.target.goal; if (f.own) body.goals = Object.fromEntries(people().filter((id) => f.goals[id] !== undefined).map((id) => [id, f.goals[id]])); }
    if (f.type === 'group') body.target = f.target.group ?? idea();
    if ([body.target, ...Object.values(body.goals || {})].some(Number.isNaN)) return toast('Please enter whole numbers for the steps.');
    const b = e.target; b.disabled = true;
    if (await app.do('challenges', body, 'Challenge started')) app.go('#challenges');
    b.disabled = false;
  };
  draw();
  return [head, box];
}

export function editChallenge(s, app, id) {
  const c = s.challenges.find((x) => x.id === id);
  if (!c || !c.canEdit) return challenge(s, app, id);
  const title = h('input.input', { type: 'text', maxlength: 40, value: c.title });
  const end = h('input.input', { type: 'date', value: c.end, min: c.start > s.today ? c.start : s.today, max: addDays(c.start, 91) });
  const target = c.target && stepsInput(num(c.target));
  const save = async () => {
    const body = { title: title.value, end: end.value };
    if (target) { body.target = typedNumber(target); if (Number.isNaN(body.target)) return toast('Please enter a whole number.'); }
    if (await app.do(`challenges/${c.id}`, body, 'Saved')) app.go(`#c/${c.id}`);
  };
  return [top('Edit challenge', `#c/${c.id}`), field('Name (optional)', title), field('Last day', end),
    target && field(c.type === 'goal' ? 'Steps a day' : 'Steps together', target, c.type === 'goal' && 'Personal goals stay as they are'),
    h('button.btn.wide', { onclick: save }, 'Save'),
    h('button.btn.wide.quiet.red', { onclick: () => ask('Delete this challenge?', 'It disappears for everyone. Steps are kept.', 'Delete', async () => { if (await app.do(`challenges/${c.id}/delete`, {}, 'Deleted')) app.go('#challenges'); }) }, 'Delete challenge')];
}

export function group(s, app) {
  const list = s.members.filter((m) => !m.gone).sort((a, b) => (b.days ? stepsOn(b, s.today) : -1) - (a.days ? stepsOn(a, s.today) : -1));
  return [
    top('Group today'),
    h('div.people', list.map((m) => {
      const x = m.days?.[s.today];
      const got = Object.values(s.reactions.today?.[m.id] || {});
      const inside = [dot(m), h('div.grow', h('div.line', h('strong', nameOf(s, m.id)), got.length > 0 && h('span.got', got.join(''))),
        !m.days ? h('span.sub', 'Keeps steps private') : m.streak > 0 && h('span.sub', `${plural(m.streak, 'day')} in a row`)),
      m.days ? h('span.steps', num(x?.s ?? 0), x?.m && h('span.typed', { title: 'Typed in by hand' }, icon('pencil'))) : h('span.steps.off', icon('lock'))];
      if (m.id === s.me.id) return h('div.person.mine', inside);
      if (!m.days) return h('div.person', inside);
      return h('button.person', { onclick: () => react(s, app, m, 'today', [week(s, m), h('p.hint', m.synced ? `Last synced ${ago(m.synced, s.now)}` : 'Not synced yet')]) }, inside);
    })),
    h('button.btn.wide', { onclick: () => share(`Join ${s.group.name} on Stepoff:`, `${location.origin}/#join=${s.group.invite}`) }, 'Invite a friend'),
  ];
}

export function me(s, app) {
  const m = mine(s);
  const name = h('input.input', { type: 'text', maxlength: 20, value: m.name, autocomplete: 'off', onchange: () => app.do('me', { name: name.value }, 'Saved') });
  const goal = stepsInput(num(m.goal), { onchange: () => { const n = typedNumber(goal); Number.isNaN(n) ? toast('Please enter a whole number.') : app.do('me', { goal: n }, 'Saved'); } });
  const link = `${location.origin}/#me=${app.token()}`;
  const others = s.members.filter((x) => !x.gone && x.id !== s.me.id);
  return [
    top('You', '#today'),
    field('Name', name), field('Daily goal', goal, 'Used for your ring and your streak'),
    h('label.switch', h('span', 'Show my steps to the group', h('small', 'When off, friends only see your steps inside challenges you join')),
      h('input', { type: 'checkbox', role: 'switch', checked: m.share, onchange: (e) => app.do('me', { share: e.target.checked }, 'Saved').then((ok) => { if (!ok) e.target.checked = !e.target.checked; }) })),
    h('a.card', { href: '#sync' }, h('div.grow', h('strong', 'Step syncing'), h('span.sub', s.me.problem || (m.synced ? `${s.me.source}, ${ago(m.synced, s.now)}` : 'Not connected yet'))), icon('next')),
    h('section', h('h2', 'Your personal link'), h('p.hint', 'There is no account, so this link is how you get back in on a new phone. Save it somewhere and keep it to yourself.'),
      h('div.row2', h('button.btn.quiet', { onclick: () => copy(link, 'Link copied') }, 'Copy'), h('button.btn.quiet', { onclick: () => share('My Stepoff link (private):', link) }, 'Save or send'))),
    m.admin && h('section', h('h2', 'Look after the group'),
      field('Group name', h('input.input', { type: 'text', maxlength: 30, value: s.group.name, onchange: (e) => app.do('group', { name: e.target.value }, 'Saved') })),
      field('iPhone Shortcut link', h('input.input', { type: 'url', value: s.group.shortcut, placeholder: 'https://www.icloud.com/shortcuts/…', onchange: (e) => app.do('group', { shortcut: e.target.value.trim() }, 'Saved') }), 'Once someone has built it, paste its link here so others can add it with one tap'),
      others.map((o) => h('div.person', dot(o), h('div.grow', h('strong', o.name)),
        h('button.textbtn', { onclick: async () => { const r = await app.get(`members/${o.id}/link`); if (r) share(`${o.name}, this is your personal Stepoff link:`, `${location.origin}/#me=${r.token}`); } }, 'Get link'),
        h('button.textbtn.red', { onclick: () => ask(`Remove ${o.name}?`, 'Their steps are deleted. This cannot be undone.', 'Remove', async () => { if (await app.do(`members/${o.id}/remove`, {}, 'Removed')) app.go('#me'); }) }, 'Remove'))),
      h('button.btn.wide.quiet', { onclick: () => ask('Make a new invite link?', 'The old one stops working. People already in the group stay.', 'New link', () => app.do('newinvite', {}, 'New invite link ready'), false) }, 'New invite link')),
    h('button.btn.wide.quiet.red', { onclick: () => ask('Leave the group?', others.length ? 'Your steps and your place in running challenges are deleted.' : "You're the last one here, so the whole group is deleted.", 'Leave', () => app.leave()) }, 'Leave group'),
  ];
}
