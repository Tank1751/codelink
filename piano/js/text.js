// "Song text": a small plain-text format for songs. It is what the app asks an AI to write,
// what it exports, and what you can edit by hand.
import { parsePitch, parseKey, pitchName, keyName } from './theory.js';
import { newId, fillEndings } from './model.js';

const OPT = /(repeat[- ]?start|repeat[- ]?end|\|:|:\||double|pickup|tempo\s*=?\s*\d+|time\s*=?\s*\d+\s*\/\s*\d+|key\s*=\s*[A-G][#b♯♭]?m?|ending\s*=?\s*\d|section\s*=\s*"[^"]*"|section\s*=\s*\S+|clef[RL]\s*=\s*[GF])/gi;

export function parseSongText(raw) {
  const warnings = [];
  const song = { id: newId(), title: '', composer: '', key: 0, time: [4, 4], tempo: 100, bars: [] };
  let bar = null;
  let base = 0; // the bar that a line of notes starts in
  let last = 0; // number of the bar before
  let headed = false; // are there "bar 1" lines?
  let text = String(raw).replace(/\r/g, '');
  // Take only the code blocks when the answer has any with notes in them.
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)(?:```|$)/g)].map((q) => q[1]).filter((q) => /\/\s*\d/.test(q));
  text = (blocks.length ? blocks.join('\n') : text.replace(/```[a-z]*\n?/gi, ''))
    .replace(/[*_]{2}|`/g, '')
    // Both hands on the line of the bar number: give each its own line.
    .split('\n').map((l) => (/^\W*(title|composer|artist)\s*[:=]/i.test(l) ? l : l.replace(/(\S)[ \t]*[:|,;-]?[ \t]+(?=(?:RH|LH|R|L|right(?: hand)?|left(?: hand)?)\s*\d?\s*:)/gi, '$1\n'))).join('\n');
  const lines = text.split('\n');
  lines.forEach((lineRaw, ln) => {
    const line = lineRaw.trim().replace(/^(?:[-*•>]|#{1,6})\s+/, '');
    if (/^[-*•>#]*$/.test(line) || line.startsWith('//')) return;
    let m;
    if (!bar && (m = /^(title|composer|artist|key|time|tempo|bpm)\s*[:=]\s*(.*)$/i.exec(line))) {
      const v = m[2].trim();
      switch (m[1].toLowerCase()) {
        case 'title': song.title = v; break;
        case 'composer': case 'artist': song.composer = v; break;
        case 'key': song.key = parseKey(v); break;
        case 'time': { const t = parseTime(v); if (t) song.time = t; break; }
        default: { const n = parseFloat(v.replace(/^[^\d]*/, '')); if (n >= 20 && n <= 400) song.tempo = Math.round(n); }
      }
      return;
    }
    if ((m = /^(?:bar|measure|m)\s*\.?\s*(\d+)\b(.*)$/i.exec(line) || /^\[(\d+)\](.*)$/.exec(line))) {
      bar = { R: [], L: [] };
      base = song.bars.length;
      headed = true;
      song.bars.push(bar);
      const no = +m[1];
      if (last && no > last + 1) bar.unsure = no === last + 2 ? `Bar ${last + 1} is missing before this one` : `Bars ${last + 1} to ${no - 1} are missing before this one`;
      last = no;
      readOptions(m[2], bar);
      return;
    }
    if ((m = /^(RH|LH|R|L|right(?: hand)?|left(?: hand)?)\s*(\d)?\s*:\s*(.*)$/i.exec(line))) {
      const hand = m[1][0].toUpperCase();
      const parts = m[3].split('|').map((q) => q.trim()).filter((q) => /[^\s:]/.test(q));
      // Without bar numbers, the same hand again means the next bar.
      if (!headed && !(+m[2] > 1) && song.bars[base]?.[hand].length) base = song.bars.length;
      parts.forEach((part, i) => {
        while (song.bars.length <= base + i) song.bars.push({ R: [], L: [] });
        bar = song.bars[base + i];
        const voice = parseVoice(part, (w) => { warnings.push(`Line ${ln + 1}: ${w}`); bar.unsure = 'Part of this bar could not be read'; });
        if (voice.length) bar[hand].push(voice);
      });
      return;
    }
    if (bar && /[A-G][#b♯♭]?\d\s*\/\s*\d/i.test(line)) bar.unsure = 'Part of this bar could not be read'; // notes were lost
    if (bar) warnings.push(`Line ${ln + 1}: skipped "${line.slice(0, 40)}"`);
  });
  for (const b of song.bars) if (!b.R.length && !b.L.length) b.unsure = 'There are no notes for this bar';
  if (!song.title) song.title = 'New song';
  fillEndings(song.bars);
  return { song, warnings };
}

function parseTime(v) {
  if (/^c$/i.test(v)) return [4, 4];
  const m = /(\d+)\s*\/\s*(\d+)/.exec(v);
  if (!m) return null;
  const n = +m[1];
  const d = +m[2];
  return n >= 1 && n <= 24 && [1, 2, 4, 8, 16].includes(d) ? [n, d] : null;
}

function readOptions(str, bar) {
  for (const o of str.match(OPT) || []) {
    const s = o.toLowerCase();
    if (/^(repeat[- ]?start|\|:)/.test(s)) bar.repeatStart = true;
    else if (/^(repeat[- ]?end|:\|)/.test(s)) bar.repeatEnd = true;
    else if (s === 'double') bar.double = true;
    else if (s === 'pickup') bar.pickup = true;
    else if (s.startsWith('tempo')) { const n = +/\d+/.exec(s)[0]; if (n >= 20 && n <= 400) bar.tempo = n; }
    else if (s.startsWith('time')) { const t = parseTime(s); if (t) bar.time = t; }
    else if (s.startsWith('key')) bar.key = parseKey(o.split('=')[1]);
    else if (s.startsWith('ending')) bar.ending = +/\d/.exec(s)[0];
    else if (s.startsWith('section')) bar.section = o.slice(o.indexOf('=') + 1).trim().replace(/"/g, '');
    else if (s.startsWith('clef')) bar[`clef${o[4].toUpperCase()}`] = o.split('=')[1].trim().toUpperCase();
  }
}

const tupOf = (s) => { const q = /^t(\d+):(\d+)$/.exec(s || ''); return q ? (+q[1] && +q[2] ? [+q[1], +q[2]] : null) : s ? [3, 2] : null; };
export function parseVoice(str, warn = () => {}) {
  const voice = [];
  str = str.replace(/<([^<>]*)>/g, '[$1]')
    .replace(/\/\s*1\/(?=(?:1|2|4|8|16|32)(?!\d))/g, '/') // C5/1/4
    .replace(/\/\s*(whole|half|quarter|eighth|sixteenth|w|h|q|e|s)(?![a-z])/gi, (_, n) => `/${{ w: 1, h: 2, q: 4, e: 8, s: 16 }[n[0].toLowerCase()]}`);
  const re = /(\[[^\]]*\]|\([^)]*\)|[^\s/[\]()]+)\s*\/\s*(\d+)(\.{0,2})(t\d+:\d+|t|T|\(3\))?(\.{0,2})(~?)(\s*arp\b)?|(\S+)/g;
  let m;
  while ((m = re.exec(str))) {
    if (m[8]) { if (!/^[|:,]+$/.test(m[8])) warn(`couldn't read "${m[8]}"`); continue; }
    const base = +m[2];
    if (![1, 2, 4, 8, 16, 32].includes(base)) { warn(`unknown length "/${m[2]}"`); continue; }
    const e = { b: base, dots: (m[3] || m[5] || '').length, tup: tupOf(m[4]), n: [] };
    const body = m[1].replace(/^[[(]|[\])]$/g, '').trim();
    if (/^(r|rest)$/i.test(body)) { /* rest */ }
    else if (/^(s|x)$/i.test(body)) e.hid = true;
    else {
      for (const tok of body.split(/[\s,+]+/).filter(Boolean)) {
        const q = /^(.*?)(?::([1-5]))?(~)?$/.exec(tok);
        const p = parsePitch(q[1]) || parsePitch(q[1].replace(/-(?=\d$)/, ''));
        if (!p) { warn(`couldn't read note "${tok}"`); continue; }
        if (q[2]) { p.f = +q[2]; p.fu = true; }
        if (q[3] || m[6]) p.tie = true;
        if (!e.n.some((z) => z.l === p.l && z.o === p.o && z.a === p.a)) e.n.push(p);
      }
      e.n.sort((a, b) => a.o * 7 + a.l - (b.o * 7 + b.l) || a.a - b.a);
    }
    if (m[7]) e.arp = true;
    voice.push(e);
  }
  return voice;
}

export function formatVoice(v) {
  return v.map((e) => {
    const len = `/${e.b}${'.'.repeat(e.dots || 0)}${e.tup ? (e.tup[0] === 3 && e.tup[1] === 2 ? 't' : `t${e.tup[0]}:${e.tup[1]}`) : ''}`;
    if (!e.n.length) return (e.hid ? 's' : 'r') + len;
    const allTied = e.n.every((p) => p.tie);
    const one = (p) => pitchName(p) + (p.f && p.fu ? `:${p.f}` : '') + (p.tie && !allTied ? '~' : '');
    const body = e.n.length === 1 ? one(e.n[0]) : `[${e.n.map(one).join(' ')}]`;
    return body + len + (allTied ? '~' : '') + (e.arp ? ' arp' : '');
  }).join(' ');
}

export function formatSongText(song) {
  const out = [`title: ${song.title}`];
  if (song.composer) out.push(`composer: ${song.composer}`);
  out.push(`key: ${plainKey(song.key)}`, `time: ${song.time.join('/')}`, `tempo: ${song.tempo}`, '');
  song.bars.forEach((b, i) => {
    const o = [];
    if (b.pickup) o.push('pickup');
    if (b.section) o.push(`section="${b.section.replace(/"/g, "'")}"`);
    if (b.time) o.push(`time=${b.time.join('/')}`);
    if (b.key != null) o.push(`key=${plainKey(b.key)}`);
    if (b.tempo) o.push(`tempo=${b.tempo}`);
    if (b.clefR) o.push(`clefR=${b.clefR}`);
    if (b.clefL) o.push(`clefL=${b.clefL}`);
    if (b.ending) o.push(`ending=${b.ending}`);
    if (b.repeatStart) o.push('repeat-start');
    if (b.repeatEnd) o.push('repeat-end');
    if (b.double) o.push('double');
    out.push(`bar ${i + 1}${o.length ? ' ' + o.join(' ') : ''}`);
    for (const h of ['R', 'L']) (b[h] || []).forEach((v, vi) => out.push(`${h}${vi ? vi + 1 : ''}: ${formatVoice(v)}`));
  });
  return out.join('\n') + '\n';
}
const plainKey = (k) => keyName(k).replace('♭', 'b').replace('♯', '#');

/** The instructions a person gives to any AI chat together with a screenshot. */
export const AI_PROMPT = `Read the piano sheet music in this image and write it out in the exact text format below. Reply with only the text, inside one code block, no explanations.

FORMAT
title: Song name
key: C            (the major key with this key signature, e.g. G, F, Bb)
time: 4/4
tempo: 120        (quarter notes per minute, 100 if not printed)

bar 1
R: r/4 [E5 G5]/8 G4/8 C5/2
L: C3/2 G2/2
L2: s/4 [E3 G3]/4 s/4 [E3 G3]/4

RULES
- One "bar" block for every bar, in order. R = upper staff, L = lower staff.
- A note is letter + octave + "/" + length. Middle C is C4. Lengths: 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth. Add "." for a dotted note.
- Chords go in brackets: [C4 E4 G4]/4. Rests are r/4.
- Triplet notes get a "t": C5/8t D5/8t E5/8t.
- Tied notes: put "~" after the first one: C5/2~ C5/8
- ALWAYS write sharps and flats into the note name (F#4, Bb3), also when they come from the key signature or from earlier in the same bar.
- If two rhythms overlap on one staff (a long low note held under other notes), write the second one on its own line, L2: or R2:, and use s/4 for invisible gaps.
- Each line must add up to exactly one full bar. Check this for every bar.
- If finger numbers 1-5 are printed, add them after the note: C4:1/4
- After the bar number you may add: repeat-start, repeat-end, double, pickup, tempo=100, time=3/4, key=G, ending=1, section="Chorus"
- Write ending=1 or ending=2 on every bar under that bracket
- Work slowly, one bar at a time. Count lines and spaces for each note.`;
