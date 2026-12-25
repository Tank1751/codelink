// Names the offline cache after the files in it, so phones notice every new version.
import fs from 'node:fs';
import crypto from 'node:crypto';
const root = new URL('../', import.meta.url);
export function stamp() {
  const sw = fs.readFileSync(new URL('sw.js', root), 'utf8');
  const h = crypto.createHash('sha256').update(sw.replace(/const CACHE = '.*';/, ''));
  for (const dir of ['', 'js/', 'css/', 'fonts/', 'icons/', 'sounds/']) {
    for (const f of fs.readdirSync(new URL(dir || './', root), { withFileTypes: true }).filter((x) => x.isFile()).map((x) => x.name).sort()) {
      if (!dir && !['index.html', 'manifest.webmanifest'].includes(f)) continue;
      h.update(f).update(fs.readFileSync(new URL(dir + f, root)));
    }
  }
  const want = `kanade-${h.digest('hex').slice(0, 10)}`;
  return { sw, want, have: /const CACHE = '(.*)';/.exec(sw)[1] };
}
if (process.argv[1]?.endsWith('stamp.mjs')) {
  const { sw, want } = stamp();
  fs.writeFileSync(new URL('sw.js', root), sw.replace(/const CACHE = '.*';/, `const CACHE = '${want}';`));
  console.log(want);
}
