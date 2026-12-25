// Reads MusicXML (.musicxml, .xml, .mxl) and MIDI files.
import { newId, timeTicks, voiceTicks } from './model.js';
import { PPQ, WHOLE, spell, writeDuration, stepOf } from './theory.js';

export async function importFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const name = file.name.replace(/\.[^.]+$/, '');
  if (buf[0] === 0x4d && buf[1] === 0x54 && buf[2] === 0x68) return importMidi(buf, name);
  if (buf[0] === 0x50 && buf[1] === 0x4b) return importMusicXML(await unzipScore(buf), name);
  const text = decodeText(buf);
  if (/<score-partwise|<score-timewise/i.test(text)) return importMusicXML(text, name);
  return { text };
}
function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  return new TextDecoder().decode(b);
}

async function unzipScore(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This .mxl file is damaged.');
  let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const at = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true);
    files[name] = async () => {
      const raw = b.subarray(start, start + size);
      if (method === 0) return decodeText(raw);
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return decodeText(new Uint8Array(await new Response(s).arrayBuffer()));
    };
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const root = files['META-INF/container.xml'] && /full-path="([^"]+)"/.exec(await files['META-INF/container.xml']());
  const key = root && files[root[1]] ? root[1] : Object.keys(files).find((n) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'));
  if (!key) throw new Error('No sheet music found inside this .mxl file.');
  return files[key]();
}

const okTime = ([n, d]) => n >= 1 && n <= 32 && [1, 2, 4, 8, 16, 32].includes(d);
const TYPES = { whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32 };

export function importMusicXML(xml, name = 'New song', Parser = globalThis.DOMParser) {
  const doc = new Parser().parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This MusicXML file is damaged. Try downloading it again.');
  const $ = (el, tag) => el.getElementsByTagName(tag)[0];
  const txt = (el, tag) => { const x = el && $(el, tag); return x ? x.textContent.trim() : ''; };
  const kids = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 1);
  if (doc.getElementsByTagName('score-timewise').length) throw new Error('This MusicXML variant (timewise) is not supported.');
  const parts = Array.from(doc.getElementsByTagName('part'));
  if (!parts.length) throw new Error('No notes found in this file.');
  const song = { id: newId(), title: txt(doc, 'work-title') || txt(doc, 'movement-title') || name, composer: '', key: 0, time: [4, 4], tempo: 100, bars: [] };
  for (const c of Array.from(doc.getElementsByTagName('creator'))) if (c.getAttribute('type') === 'composer') song.composer = c.textContent.trim();

  // A piano is one part with two staves, or sometimes two parts with one staff each.
  const stavesOf = (p) => Math.max(1, ...Array.from(p.getElementsByTagName('staves')).map((s) => +s.textContent || 1));
  let use = parts.find((p) => stavesOf(p) >= 2);
  let lanes;
  if (use) lanes = [{ part: use, hand: (staff) => (staff >= 2 ? 'L' : 'R') }];
  else if (parts.length >= 2) lanes = [{ part: parts[0], hand: () => 'R' }, { part: parts[1], hand: () => 'L' }];
  else lanes = [{ part: parts[0], hand: () => 'R' }];

  let first = { key: true, time: true, tempo: true };
  lanes.forEach(({ part, hand }, li) => {
    let div = 1;
    let time = [4, 4];
    kids(part).filter((m) => m.tagName === 'measure').forEach((m, i) => {
      const bar = (song.bars[i] ||= { R: [], L: [] });
      const lines = new Map(); // hand+voice -> [{at, ev}]
      let at = 0;
      let lastEv = null;
      for (const el of kids(m)) {
        switch (el.tagName) {
          case 'attributes': {
            if (+txt(el, 'divisions') > 0) div = +txt(el, 'divisions');
            const fifths = txt(el, 'fifths');
            if (fifths !== '' && li === 0) { if (first.key) { song.key = +fifths; first.key = false; } else if (+fifths !== lastKey(song, i)) bar.key = +fifths; }
            if (txt(el, 'beats') && /^\d+$/.test(txt(el, 'beats'))) {
              const t = [+txt(el, 'beats'), +txt(el, 'beat-type')];
              if (!okTime(t)) break;
              if (li === 0) { if (first.time) { song.time = t; first.time = false; } else if (t.join() !== time.join()) bar.time = t; }
              time = t;
            }
            for (const c of Array.from(el.getElementsByTagName('clef'))) {
              const h = hand(+(c.getAttribute('number') || 1));
              const sign = txt(c, 'sign');
              const want = sign === 'F' ? 'F' : 'G';
              if (at === 0 && want !== lastClef(song, i, h)) bar[`clef${h}`] = want;
            }
            break;
          }
          case 'direction': case 'sound': {
            const s = el.tagName === 'sound' ? el : $(el, 'sound');
            let tempo = s && +s.getAttribute('tempo');
            if (!tempo && txt(el, 'per-minute')) tempo = parseFloat(txt(el, 'per-minute')) * (4 / (TYPES[txt(el, 'beat-unit')] || 4)) * ($(el, 'beat-unit-dot') ? 1.5 : 1);
            if (tempo >= 20 && li === 0) { if (first.tempo) { song.tempo = Math.round(tempo); first.tempo = false; if (i) song.bars[0].tempo = undefined; } else if (Math.round(tempo) !== lastTempo(song, i)) bar.tempo = Math.round(tempo); }
            if (txt(el, 'rehearsal') && li === 0) bar.section = txt(el, 'rehearsal');
            break;
          }
          case 'barline': {
            const r = $(el, 'repeat');
            if (r) bar[r.getAttribute('direction') === 'forward' ? 'repeatStart' : 'repeatEnd'] = true;
            const e = $(el, 'ending');
            if (e && e.getAttribute('type') === 'start') bar.ending = parseInt(e.getAttribute('number'), 10) || 1;
            else if (e) bar.endingStop = true;
            if (/light-light/.test(txt(el, 'bar-style'))) bar.double = true;
            break;
          }
          case 'backup': at -= (+txt(el, 'duration') / div) * PPQ; break;
          case 'forward': at += (+txt(el, 'duration') / div) * PPQ; break;
          case 'note': {
            if ($(el, 'grace') || $(el, 'cue')) break;
            const dur = Math.min(PPQ * 32, Math.max(0, Math.round((+txt(el, 'duration') / div) * PPQ) || 0));
            const chord = !!$(el, 'chord');
            const h = hand(+(txt(el, 'staff') || 1));
            const pitch = $(el, 'pitch');
            let p = null;
            if (pitch) {
              p = { l: 'CDEFGAB'.indexOf(txt(pitch, 'step')), a: Math.round(+txt(pitch, 'alter') || 0), o: +txt(pitch, 'octave') };
              const f = parseInt(txt(el, 'fingering'), 10);
              if (f >= 1 && f <= 5) { p.f = f; p.fu = true; }
              if (Array.from(el.getElementsByTagName('tie')).some((t) => t.getAttribute('type') === 'start')) p.tie = true;
            }
            if (chord && lastEv) { if (p) { lastEv.ev.n.push(p); lastEv.ev.n.sort((x, y) => stepOf(x) - stepOf(y)); } break; }
            const type = TYPES[txt(el, 'type')];
            const an = +txt(el, 'actual-notes');
            const nn = +txt(el, 'normal-notes');
            const ev = type
              ? { b: type, dots: Array.from(el.getElementsByTagName('dot')).length, tup: an && nn && an !== nn ? [an, nn] : null, n: p ? [p] : [] }
              : { ...(writeDuration(dur)[0] || { b: dur && dur < PPQ ? 32 : 1 }), n: p ? [p] : [] };
            if (ev.base) { ev.b = ev.base; delete ev.base; }
            if ($(el, 'arpeggiate')) ev.arp = true;
            const rest = $(el, 'rest');
            if (rest && rest.getAttribute('measure') === 'yes') { ev.b = 1; ev.dots = 0; ev.tup = null; }
            if (el.getAttribute('print-object') === 'no' && !p) ev.hid = true;
            const key = `${h}${li}.${txt(el, 'voice') || 1}`;
            const line = lines.get(key) || lines.set(key, { h, list: [] }).get(key);
            lastEv = { at: Math.round(at), dur, ev };
            line.list.push(lastEv);
            at += dur;
            break;
          }
          default:
        }
      }
      const full = timeTicks(time);
      for (const { h, list } of lines.values()) {
        if (!list.some((x) => x.ev.n.length) && bar[h].length) continue;
        const voice = [];
        let pos = 0;
        list.sort((a, b) => a.at - b.at);
        for (const x of list) {
          if (x.at > pos + 1) gap(voice, x.at - pos);
          if (x.ev.b === 1 && !x.ev.n.length && full !== WHOLE) { gap(voice, Math.min(x.dur, full), false); pos = x.at + x.dur; continue; }
          voice.push(x.ev);
          pos = x.at + x.dur;
        }
        if (voice.some((e) => e.n.length) || !bar[h].length) bar[h].push(voice);
      }
      if (i === 0 && li === lanes.length - 1) {
        const len = Math.max(0, ...['R', 'L'].flatMap((h) => bar[h].map(voiceTicks)));
        if (len && len < full - 1) bar.pickup = true;
      }
      for (const h of ['R', 'L']) for (const v of bar[h]) {
        const t = voiceTicks(v);
        if (t < full - 1 && !bar.pickup) gap(v, full - t, v !== bar[h][0]);
      }
    });
  });
  for (const b of song.bars) for (const h of ['R', 'L']) if (!b[h].length) b[h] = [];
  // An ending bracket runs from where it opens to where it closes.
  song.bars.forEach((b, i) => { const p = song.bars[i - 1]; if (p?.ending && !p.endingStop && !b.ending) b.ending = p.ending; });
  song.bars.forEach((b) => { delete b.endingStop; });
  return { song };
}
function gap(voice, ticks, hid = true) {
  for (const w of writeDuration(Math.round(ticks))) voice.push({ b: w.base, dots: w.dots, tup: w.tup, n: [], ...(hid ? { hid: true } : {}) });
}
const lastKey = (s, i) => { for (let k = i - 1; k >= 0; k--) if (s.bars[k].key != null) return s.bars[k].key; return s.key; };
const lastTempo = (s, i) => { for (let k = i; k >= 0; k--) if (s.bars[k].tempo) return s.bars[k].tempo; return s.tempo; };
const lastClef = (s, i, h) => { for (let k = i - 1; k >= 0; k--) if (s.bars[k][`clef${h}`]) return s.bars[k][`clef${h}`]; return h === 'R' ? 'G' : 'F'; };

// ---------------------------------------------------------------- MIDI
export function importMidi(b, name = 'New song') {
  let p = 0;
  const u32 = () => { p += 4; return (b[p - 4] << 24 | b[p - 3] << 16 | b[p - 2] << 8 | b[p - 1]) >>> 0; };
  const u16 = () => { p += 2; return b[p - 2] << 8 | b[p - 1]; };
  p = 8; u16();
  const nTracks = u16();
  const division = u16();
  if (division & 0x8000) throw new Error('This MIDI file uses a timing format that is not supported.');
  const tracks = [];
  let tempo = 0; let key = null; const metres = [];
  for (let t = 0; t < nTracks && p < b.length - 8; t++) {
    const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]); p += 4;
    const end = u32() + p;
    if (id !== 'MTrk') { p = end; t--; continue; }
    let tick = 0; let status = 0;
    const on = new Map();
    const byChannel = new Map();
    let trackName = '';
    const vlq = () => { let v = 0; let c; do { c = b[p++]; v = v << 7 | c & 127; } while (c & 128); return v; };
    while (p < end) {
      tick += vlq();
      if (b[p] & 0x80) status = b[p++];
      const hi = status & 0xf0;
      if (status === 0xff) {
        const type = b[p++]; const len = vlq();
        if (type === 0x51 && !tempo) tempo = Math.round(60000000 / (b[p] << 16 | b[p + 1] << 8 | b[p + 2]));
        if (type === 0x58) { const time = [b[p], 2 ** b[p + 1]]; if (okTime(time)) metres.push({ t: tick, time }); }
        if (type === 0x59 && key == null) key = b[p] << 24 >> 24;
        if (type === 0x03) trackName = new TextDecoder().decode(b.subarray(p, p + len));
        p += len;
      } else if (status === 0xf0 || status === 0xf7) p += vlq();
      else if (hi === 0x90 || hi === 0x80) {
        const m = b[p++] | (status & 15) << 8; const v = b[p++];
        if ((status & 15) === 9) continue; // drums
        if (hi === 0x90 && v) { if (!on.has(m)) on.set(m, tick); }
        else if (on.has(m)) { const c = m >> 8; (byChannel.get(c) || byChannel.set(c, []).get(c)).push({ s: on.get(m), e: tick, m: m & 127 }); on.delete(m); }
      } else p += hi === 0xc0 || hi === 0xd0 ? 1 : 2;
    }
    p = end;
    for (const [channel, notes] of byChannel) tracks.push({ notes, channel, name: trackName });
  }
  // MuseScore plays the chord symbols on a channel of their own, inside the right hand's track.
  if (tracks.length > 2) {
    const most = tracks.map((t) => t.channel).sort((x, y) => tracks.filter((t) => t.channel === y).length - tracks.filter((t) => t.channel === x).length)[0];
    const same = tracks.filter((t) => t.channel === most);
    if (same.length === 2) tracks.splice(0, tracks.length, ...same);
  }
  if (!tracks.length) throw new Error('No notes found in this MIDI file.');
  const scale = PPQ / division;
  // A short first metre that is replaced after one bar is an upbeat.
  metres.sort((x, y) => x.t - y.t);
  let time = metres[0]?.time || [4, 4];
  const second = metres[1];
  if (second && timeTicks(second.time) > timeTicks(time) && Math.abs(second.t * scale - timeTicks(time)) < 2) {
    const shift = (timeTicks(second.time) - timeTicks(time)) / scale;
    for (const t of tracks) for (const n of t.notes) { n.s += shift; n.e += shift; }
    time = second.time;
  }
  const full = timeTicks(time);
  // Snap to the finer of a 16th or triplet-8th grid.
  const snap = (x) => { const a = Math.round(x / 120) * 120; const c = Math.round(x / 160) * 160; return Math.abs(c - x) < Math.abs(a - x) * 0.55 ? c : a; };
  let R; let L;
  const mean = (t) => t.notes.reduce((s, n) => s + n.m, 0) / t.notes.length;
  if (tracks.length === 2) [R, L] = mean(tracks[0]) >= mean(tracks[1]) ? [tracks[0].notes, tracks[1].notes] : [tracks[1].notes, tracks[0].notes];
  else { const all = tracks.flatMap((t) => t.notes); R = all.filter((n) => n.m >= 60); L = all.filter((n) => n.m < 60); }
  const song = { id: newId(), title: name, composer: '', key: Math.max(-7, Math.min(7, key || 0)), time, tempo: tempo || 100, bars: [] };
  const last = Math.max(...R.concat(L).map((n) => snap(n.e * scale)));
  const count = Math.max(1, Math.ceil(last / full));
  for (let i = 0; i < count; i++) song.bars.push({ R: [], L: [] });
  for (const [h, src] of [['R', R], ['L', L]]) {
    const at = new Map();
    for (const n of src) {
      const s = snap(n.s * scale);
      const e = Math.max(s + 60, snap(n.e * scale));
      const g = at.get(s) || at.set(s, { s, e, m: new Set() }).get(s);
      g.m.add(n.m); g.e = Math.max(g.e, e);
    }
    const list = [...at.values()].sort((a, c) => a.s - c.s);
    list.forEach((g, i) => { if (list[i + 1]) { g.e = Math.min(g.e, list[i + 1].s); const r = list[i + 1].s - g.e; if (r <= 120 || (r % 60 && r % 160)) g.e = list[i + 1].s; } });
    for (let i = 0; i < count; i++) {
      const t0 = i * full; const t1 = t0 + full;
      const v = []; let pos = t0;
      for (const g of list) {
        if (g.e <= t0 || g.s >= t1) continue;
        const s = Math.max(g.s, t0); const e = Math.min(g.e, t1);
        if (s > pos) put(v, s - pos, [], false, pos - t0);
        put(v, e - s, [...g.m].sort((a, c) => a - c).map((m) => spell(m, song.key)), g.e > t1, s - t0);
        pos = e;
      }
      if (v.length) { if (pos < t1) put(v, t1 - pos, [], false, pos - t0); song.bars[i][h].push(v); }
    }
  }
  return { song };
}
/** Write a length as tied notes that respect the beat. */
function put(v, ticks, n, tieOut, at = 0) {
  const pieces = [];
  let left = ticks; let pos = at;
  while (left > 0) {
    const whole = writeDuration(left);
    const toBeat = PPQ - (pos % PPQ);
    let take = left;
    if (whole.length > 1 && pos % PPQ && toBeat < left) take = toBeat;
    const w = writeDuration(take);
    if (!w.length) break;
    for (const x of w) pieces.push(x);
    pos += take; left -= take;
  }
  pieces.forEach((w, i) => v.push({ b: w.base, dots: w.dots, tup: w.tup, n: n.map((q) => ({ ...q, ...((i < pieces.length - 1 || tieOut) && n.length ? { tie: true } : {}) })) }));
}
