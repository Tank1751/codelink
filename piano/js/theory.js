// Pitch spelling, key signatures and note durations.

export const PPQ = 480; // ticks per quarter note
export const WHOLE = PPQ * 4;

const LETTERS = 'CDEFGAB';
const SEMIS = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

/** A pitch is { l: letter 0-6 (C=0), a: accidental -2..2, o: octave }. */
export function parsePitch(str) {
  const m = /^([A-Ga-g])(##|x|bb|♯♯|♭♭|#|b|♯|♭|n|♮)?(-?\d)$/.exec(str.trim());
  if (!m) return null;
  const acc = { '#': 1, '♯': 1, b: -1, '♭': -1, '##': 2, x: 2, '♯♯': 2, bb: -2, '♭♭': -2 }[m[2]] || 0;
  const p = { l: LETTERS.indexOf(m[1].toUpperCase()), a: acc, o: +m[3] };
  const midi = midiOf(p);
  return midi >= 21 && midi <= 108 ? p : null;
}

export const midiOf = (p) => (p.o + 1) * 12 + SEMIS[p.l] + p.a;
export const stepOf = (p) => p.o * 7 + p.l;
export const pitchName = (p) => LETTERS[p.l] + accText(p.a) + p.o;
export const letterName = (p) => LETTERS[p.l] + (p.a > 0 ? '♯'.repeat(p.a) : '♭'.repeat(-p.a));
export const accText = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));

export const pitchFromStep = (step, a = 0) => ({ l: ((step % 7) + 7) % 7, a, o: Math.floor(step / 7) });

/** Accidental the key signature gives to a letter. */
export function keyAcc(fifths, letter) {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(letter) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, -fifths).includes(letter) ? -1 : 0;
  return 0;
}
export const keyLetters = (fifths) =>
  fifths >= 0 ? SHARP_ORDER.slice(0, fifths) : FLAT_ORDER.slice(0, -fifths);

/** Spell a MIDI number sensibly for a key. */
export function spell(midi, fifths = 0) {
  const pc = midi % 12;
  const o = Math.floor(midi / 12) - 1;
  for (let l = 0; l < 7; l++) {
    const a = keyAcc(fifths, l);
    if ((SEMIS[l] + a + 12) % 12 === pc) {
      const oct = SEMIS[l] + a < 0 ? o + 1 : SEMIS[l] + a > 11 ? o - 1 : o;
      return { l, a, o: oct };
    }
  }
  const nat = SEMIS.indexOf(pc);
  if (nat >= 0) return { l: nat, a: 0, o };
  if (fifths < 0 || (fifths === 0 && (pc === 10 || pc === 3))) return { l: SEMIS.indexOf(pc + 1), a: -1, o };
  return { l: SEMIS.indexOf(pc - 1), a: 1, o };
}

const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
export const keyName = (fifths) => MAJOR[fifths + 7].replace('b', '♭').replace('#', '♯');

export function parseKey(str) {
  const s = String(str).trim().replace('♭', 'b').replace('♯', '#');
  let m = /^(-?\d)$/.exec(s);
  if (m) return clampKey(+m[1]);
  m = /^(\d)\s*(sharp|flat|#|b)/i.exec(s);
  if (m) return clampKey(/^(s|#)/i.test(m[2]) ? +m[1] : -m[1]);
  m = /^([A-Ga-g])([#b]?)\s*(m(?!aj)|min)?/.exec(s);
  if (!m) return 0;
  const name = m[1].toUpperCase() + m[2];
  const i = (m[3] ? MINOR : MAJOR).indexOf(name);
  return i < 0 ? 0 : i - 7;
}
const clampKey = (k) => Math.max(-7, Math.min(7, k));

/** Ticks for a written duration. base: 1,2,4,8,16,32; tup: [3,2] means 3 in the time of 2. */
export function ticksOf(base, dots = 0, tup = null) {
  let t = WHOLE / base;
  let d = t;
  for (let i = 0; i < dots; i++) { d /= 2; t += d; }
  return tup ? (t * tup[1]) / tup[0] : t;
}

/** Split any tick length into written durations (longest first). */
export function writeDuration(ticks) {
  const out = [];
  const options = [];
  for (const base of [1, 2, 4, 8, 16, 32]) {
    for (const dots of [1, 0]) options.push({ base, dots, tup: null, t: ticksOf(base, dots) });
  }
  const single = options.find((o) => o.t === ticks);
  if (single) return [{ base: single.base, dots: single.dots, tup: null }];
  for (const base of [2, 4, 8, 16]) {
    if (ticksOf(base, 0, [3, 2]) === ticks) return [{ base, dots: 0, tup: [3, 2] }];
  }
  options.sort((a, b) => b.t - a.t);
  let left = ticks;
  while (left >= 60) {
    const o = options.find((x) => x.t <= left);
    out.push({ base: o.base, dots: o.dots, tup: null });
    left -= o.t;
  }
  return out;
}
