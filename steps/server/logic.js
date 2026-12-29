// Dates, challenge results, streaks and reading what phones send. No storage or network in here.
// A "day" is always a string like "2026-12-29".

export const TYPES = ['most', 'goal', 'battle', 'group'];
export const EMOJI = ['👏', '🔥', '💪', '😂', '👀', '🐌'];
export const MAX_STEPS = 200000;
// Watches often deliver the last steps of a day the next morning, so results wait until noon.
export const GRACE_HOUR = 12;

export function isDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function addDays(day, n) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function listDays(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export function clock(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { today: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

export function validTz(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

export function phase(ch, { today, hour }) {
  if (ch.start > today) return 'soon';
  if (ch.end >= today) return 'live';
  if (addDays(ch.end, 1) === today && hour < GRACE_HOUR) return 'waiting';
  return 'done';
}

// ch.people = { memberId: { in: true|false, goal? } }; steps(memberId, day) -> { s, m } (steps, typed by hand)
export function standings(ch, steps, today) {
  const days = listDays(ch.start, ch.end);
  const people = Object.entries(ch.people).filter(([, p]) => p.in).map(([id, p]) => {
    const list = days.map((d) => (d > today ? null : steps(id, d)));
    const total = list.reduce((a, x) => a + (x ? x.s : 0), 0);
    const row = { id, total, days: list };
    if (ch.type === 'goal') {
      row.goal = p.goal || ch.target;
      row.hits = list.filter((x) => x && x.s >= row.goal).length;
    }
    return row;
  });
  const score = (r) => (ch.type === 'goal' ? [r.hits, r.total] : [r.total, 0]);
  const cmp = (a, b) => score(b)[0] - score(a)[0] || score(b)[1] - score(a)[1];
  people.sort(cmp);
  people.forEach((r, i) => { r.rank = i && cmp(people[i - 1], r) === 0 ? people[i - 1].rank : i + 1; });
  const total = people.reduce((a, r) => a + r.total, 0);
  let winners = [];
  if (ch.type === 'goal') winners = people.filter((r) => r.hits === days.length).map((r) => r.id);
  else if (ch.type === 'group') winners = total >= ch.target ? people.map((r) => r.id) : [];
  else winners = people.filter((r) => r.rank === 1 && r.total > 0).map((r) => r.id);
  return { people, total, winners };
}

// Days in a row at or above the goal. Today can only add to it, and a missed yesterday
// doesn't break it until noon, because its last steps may still be on the way.
export function streak(steps, goalOn, { today, hour }) {
  const hit = (d) => steps(d) >= goalOn(d);
  let n = hit(today) ? 1 : 0;
  let d = addDays(today, -1);
  if (!hit(d) && hour < GRACE_HOUR) d = addDays(d, -1);
  while (hit(d)) { n++; d = addDays(d, -1); }
  return n;
}

// "8,123", "8.123", "8 123", "8123.4", "8123,4 count" -> 8123
export function readNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/[\p{L}\s]+$/u, '').replace(/[\s\u00a0\u202f'’]/g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  const m = /^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d+))?$/.exec(s);
  if (!m) return null;
  return Math.round(Number(m[1].replace(/[.,]/g, '') + '.' + (m[2] || 0)));
}

const MONTHS = { jan: 1, feb: 2, mar: 3, mär: 3, mrz: 3, apr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12 };

export function readDay(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const make = (y, m, d) => {
    const day = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return isDay(day) ? day : null;
  };
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return make(m[1], m[2], m[3]);
  m = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/.exec(s);
  if (m) return make(m[3], m[2], m[1]);
  m = /(\d{1,2})\.?\s+(\p{L}{3})\p{L}*\.?,?\s+(\d{4})/u.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return make(m[3], MONTHS[m[2].toLowerCase()], m[1]);
  m = /(\p{L}{3})\p{L}*\.?\s+(\d{1,2}),?\s+(\d{4})/u.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return make(m[3], MONTHS[m[1].toLowerCase()], m[2]);
  return null;
}

const lines = (v) => (Array.isArray(v) ? v : typeof v === 'number' ? [v] : typeof v === 'string' ? v.split(/\r?\n/) : [])
  .filter((x) => typeof x === 'number' || (typeof x === 'string' && x.trim()));

// Turns either format into [{ day, steps }], with cutOff on a day that may be incomplete, or throws an Error whose message is shown to the person.
//   Android:  { days: [{ day, steps }] }
//   Shortcut: { steps: "8123\n9011", dates: "2026-12-28T00:00:00+01:00\n2026-12-29T..." }
export function readPush(body, today) {
  if (!body || typeof body !== 'object') throw new Error('Nothing readable arrived.');
  const sums = new Map();
  let cutOff = null;
  if (Array.isArray(body.days)) {
    for (const x of body.days) {
      const steps = x && typeof x.steps === 'number' ? readNumber(x.steps) : null;
      if (!x || !isDay(x.day) || steps === null) throw new Error('The phone sent a day or step count that makes no sense.');
      sums.set(x.day, steps);
    }
  } else {
    const steps = lines(body.steps);
    const dates = lines(body.dates);
    if (!steps.length) throw new Error('The Shortcut found no steps. Check that it may read Steps in the Health app.');
    const nums = steps.map(readNumber);
    const bad = nums.indexOf(null);
    if (bad >= 0) throw new Error(`The Shortcut sent "${String(steps[bad]).slice(0, 40)}" where a step count should be.`);
    if (!dates.length) {
      if (nums.length > 1) throw new Error('The Shortcut sent several step counts but no dates.');
      sums.set(today, nums[0]);
    } else {
      if (dates.length !== nums.length) throw new Error(`The Shortcut sent ${nums.length} step counts but ${dates.length} dates.`);
      dates.forEach((d, i) => {
        const day = readDay(d);
        if (!day) throw new Error(`The Shortcut sent a date I can't read: "${String(d).slice(0, 40)}". Set the date format to ISO 8601.`);
        sums.set(day, (sums.get(day) || 0) + nums[i]);
      });
      // "In the last 7 days" starts in the middle of a day, so the oldest day is usually cut off.
      if (sums.size > 1) cutOff = [...sums.keys()].sort()[0];
      if (cutOff && cutOff < addDays(today, -1)) sums.delete(cutOff);
    }
  }
  const out = [];
  for (const [day, steps] of sums) {
    // Someone east of the group's time zone can already be in tomorrow.
    if (day > addDays(today, 1) || day < addDays(today, -40)) continue;
    if (steps > MAX_STEPS) throw new Error(`${steps} steps in one day can't be right.`);
    out.push(day === cutOff ? { day, steps, cutOff: true } : { day, steps });
  }
  return out;
}
