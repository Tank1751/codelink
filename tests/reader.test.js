// The pages hold random notes engraved with MuseScore; the .txt next to each is what they say.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readGray } from '../piano/js/omr.js';
import { parseSongText } from '../piano/js/text.js';
import { barSignature } from '../piano/js/model.js';

/** Minimal reader for 8-bit greyscale PNG files. */
function png(file) {
  const b = fs.readFileSync(file);
  let w = 0; let h = 0; const parts = [];
  for (let i = 8; i < b.length;) {
    const n = b.readUInt32BE(i); const type = b.toString('latin1', i + 4, i + 8); const d = b.subarray(i + 8, i + 8 + n);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); assert.deepEqual([...d.subarray(8)], [8, 0, 0, 0, 0]); }
    if (type === 'IDAT') parts.push(d);
    i += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)];
    for (let x = 0; x < w; x++) {
      const a = x ? g[y * w + x - 1] : 0; const u = y ? g[(y - 1) * w + x] : 0; const c = x && y ? g[(y - 1) * w + x - 1] : 0;
      const p = a + u - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - u), Math.abs(p - c)];
      const add = [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
      g[y * w + x] = raw[y * (w + 1) + 1 + x] + add;
    }
  }
  return { g, w, h };
}

for (const name of ['c-major', 'd-major', 'three-four']) {
  test(`reads the ${name} page`, () => {
    const dir = new URL('./pages/', import.meta.url);
    const { g, w, h } = png(new URL(`${name}.png`, dir));
    const want = parseSongText(fs.readFileSync(new URL(`${name}.txt`, dir), 'utf8')).song;
    const ctx = {};
    const { bars } = readGray(g, w, h, ctx);
    assert.equal(ctx.firstKey, want.key);
    assert.deepEqual(ctx.firstTime, want.time);
    assert.equal(bars.length, want.bars.length);
    const right = bars.filter((b, i) => barSignature(b) === barSignature(want.bars[i])).length;
    assert.ok(right >= want.bars.length - 1, `${right} of ${want.bars.length} bars right`);
  });
}

test('a page without music gives no bars', () => {
  assert.equal(readGray(new Uint8Array(400 * 600).fill(255), 400, 600, {}).bars.length, 0);
});
