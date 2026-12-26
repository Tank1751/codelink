// A short exercise around one or two keys that keep causing trouble. Made afresh every time, so it never gets old.
import { spell, stepOf, pitchFromStep, keyAcc, midiOf, letterName } from './theory.js';
import { applyFingering } from './fingering.js';
import { state } from './store.js';

// Steps away from the tricky key, along the scale. 'o' is the other tricky key when it is near.
const FIGURES = [[0, 1, 0, -1], [-1, 0, 1, 0], [1, 0, -1, 0], [-2, -1, 0, 0], [2, 1, 0, 0], [0, 2, 0, -2], [0, 0, 1, 0], [-2, 0, 2, 0]];
const PAIRS = [[0, 'o', 0, 'o'], ['o', 0, 'o', 0], [0, 0, 'o', 'o'], [0, 1, 'o', 0], ['o', 0, 1, 0]];
const pick = (a, rnd) => a[Math.floor(rnd() * a.length)];

export const keyText = (midi, fifths = 0) => { const p = spell(midi, fifths); return letterName(p) + p.o; };

/** keys: midi numbers. Returns a song of eight bars that is played as a loop. */
export function drillSong(keys, fifths = 0, rnd = Math.random) {
  const near = keys.length > 1 && Math.abs(keys[0] - keys[1]) <= 9 && handOf(keys[0]) === handOf(keys[1]);
  const song = { id: 'drill', title: keys.map((m) => keyText(m, fifths)).join(' and '), composer: '', key: fifths, time: [4, 4], tempo: 90, bars: [] };
  let before = null;
  for (let i = 0; i < 8; i++) {
    const m = keys[i % keys.length];
    const hand = handOf(m);
    const other = near ? keys[(i + 1) % 2] : null;
    let fig;
    do fig = pick(other != null && i % 2 ? PAIRS : FIGURES, rnd); while (fig === before);
    before = fig;
    const at = (d) => (d === 'o' ? spell(other, fifths) : d ? neighbour(m, d, fifths) : spell(m, fifths));
    const last = i === 7;
    const ev = (last ? [fig[0], fig[1], 0] : fig).map((d, k) => ({ b: last && k === 2 ? 2 : 4, dots: 0, tup: null, n: [{ ...at(d) }] }));
    song.bars.push({ R: hand === 'R' ? [ev] : [], L: hand === 'L' ? [ev] : [] });
  }
  applyFingering(song);
  return song;
}
const handOf = (m) => state.keys[m]?.hand || (m < 60 ? 'L' : 'R');
function neighbour(m, d, fifths) {
  let step = stepOf(spell(m, fifths)) + d;
  for (;; step += Math.sign(d)) { // a black key's neighbour on paper can be the same key
    const p = pitchFromStep(step);
    p.a = keyAcc(fifths, p.l);
    if (midiOf(p) !== m) return p;
  }
}
