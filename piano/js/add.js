// "Add a song": from screenshots, from an AI's answer, or from a file.
import { el, icon, btn, sheet, toast, settle, plural } from './ui.js';
import { songs, meta } from './store.js';
import { topbar, adopt, saveSong, go } from './app.js';
import { parseSongText, AI_PROMPT } from './text.js';
import { importFile } from './import.js';
import { findIssues, newId } from './model.js';
import { applyFingering } from './fingering.js';

const FULL = 'Could not save. The phone may be out of space.';

export async function openAdd(params) {
  const target = params.get('to') ? await songs.get(params.get('to')) : null;
  let files = [];
  let urls = [];

  const thumbs = el('div.thumbs');
  const status = el('p.muted.tight');
  const bar = el('div.bar', { hidden: true }, el('i'));
  const pick = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { addFiles([...pick.files]); pick.value = ''; } });
  const readB = btn('Read the music', () => read(), 'wide', 'check');
  const aiB = btn('Use a free AI instead', () => aiSheet(), 'ghost wide');
  const chooseB = btn('Choose screenshots', () => pick.click(), 'wide', 'image');

  function addFiles(list) {
    const pics = list.filter((f) => f.type.startsWith('image/'));
    const fresh = pics.filter((f) => !files.some((o) => o.name === f.name && o.size === f.size && o.lastModified === f.lastModified));
    if (!pics.length && list.length) toast('That is not a picture. Take a screenshot of the page and add that.', 4000);
    else if (fresh.length < pics.length) toast('That page is already in the list.');
    files.push(...fresh);
    show();
  }
  function show() {
    urls.forEach(URL.revokeObjectURL);
    urls = files.map((f) => URL.createObjectURL(f));
    thumbs.replaceChildren(...files.map((f, i) => {
      const b = el('button.thumb', { type: 'button', onclick: () => { files.splice(i, 1); show(); } }, el('img', { src: urls[i], alt: '' }), el('span', String(i + 1)));
      b.setAttribute('aria-label', `Page ${i + 1}. Tap to remove.`);
      return b;
    }));
    readB.hidden = aiB.hidden = !files.length;
    chooseB.lastChild.textContent = files.length ? 'Add another page' : 'Choose screenshots';
    chooseB.classList.toggle('ghost', files.length > 0);
    status.textContent = files.length ? `${plural(files.length, 'page')}, read in this order. Tap one to remove it.` : 'Works best with sharp screenshots from MuseScore and similar sites. Everything is read on your phone.';
  }

  let busy = false;
  let closed = false;
  async function read() {
    if (busy) return;
    busy = true;
    readB.disabled = aiB.disabled = chooseB.disabled = true;
    bar.hidden = false;
    try {
      const { readPages } = await import('./omr.js');
      const res = await readPages(files, (p, text) => { bar.firstChild.style.width = `${Math.round(p * 100)}%`; status.textContent = text; });
      if (closed) return;
      if (!res.bars.length) throw new Error('No sheet music was found. Use a straight screenshot, not a photo, with whole lines of music from the clef on the left to the end on the right. Or use a free AI instead.');
      await finish({ id: newId(), title: 'New song', composer: '', key: res.key, time: res.time, tempo: res.tempo, bars: res.bars }, res.crops, true, res);
    } catch (e) {
      console.error(e);
      status.textContent = e.message || 'Something went wrong while reading.';
      status.classList.add('bad');
    } finally {
      busy = false;
      readB.disabled = aiB.disabled = chooseB.disabled = false;
      bar.hidden = true;
    }
  }

  async function finish(song, crops, scanned, found = {}, sure = false) {
    if (target && !sure) {
      const bad = new Set(findIssues(song).map((i) => i.bar)).size;
      const s = sheet(`Found ${plural(song.bars.length, 'bar')}`, [
        el('p.muted.tight', `${bad ? `${plural(bad, 'bar')} may have mistakes. ` : ''}They go to the end of "${target.title}".`),
        btn(`Add ${plural(song.bars.length, 'bar')}`, async () => { s.close(); await settle(); await finish(song, crops, scanned, found, true).catch((e) => toast(e.message, 4500)); }, 'wide', 'check'),
        btn('Cancel', () => s.close(), 'ghost wide')]);
      return;
    }
    if (target) {
      const offset = target.bars.length;
      if (song.bars[0] && song.key !== lastOf(target, 'key')) song.bars[0].key = song.key;
      if (song.bars[0] && song.time.join() !== lastOf(target, 'time').join() && found.timeFound !== false) song.bars[0].time = song.time;
      target.bars.push(...song.bars);
      applyFingering(target);
      try { await saveSong(target); } catch (e) { target.bars.length = offset; throw new Error(FULL); }
      if (crops) { const old = (await meta.get(`crops:${target.id}`)) || []; while (old.length < offset) old.push(null); await meta.put(`crops:${target.id}`, old.concat(crops)).catch(() => {}); }
      toast(`Added ${plural(song.bars.length, 'bar')}${found.failed?.length ? `, but page ${found.failed.join(' and ')} could not be read` : ''}`);
      go(findIssues(target).length ? `#/edit/${target.id}?bar=${offset + 1}` : `#/song/${target.id}`, true);
      return;
    }
    const missed = found.failed?.length ? `Page ${found.failed.join(' and ')} could not be read and is left out. ` : '';
    const t = el('input.field', { value: song.title === 'New song' ? '' : song.title, placeholder: 'e.g. One Piece: Bink\'s Sake' });
    t.setAttribute('aria-label', 'Song name');
    const tempo = el('input.field', { type: 'number', min: 20, max: 300, value: song.tempo, inputMode: 'numeric' });
    const bad = new Set(findIssues(song).map((i) => i.bar)).size;
    let saved = false;
    const save = async () => {
      if (saved) return; saved = true;
      song.title = t.value.trim() || 'New song';
      const n = Math.round(+tempo.value);
      if (n >= 20 && n <= 300) song.tempo = n;
      try { await adopt(song); } catch (e) { console.error(e); saved = false; toast(FULL, 4500); return; }
      if (crops) await meta.put(`crops:${song.id}`, crops).catch(() => {});
      go(scanned && bad ? `#/edit/${song.id}?check=1` : `#/song/${song.id}`, true);
    };
    sheet(`Found ${plural(song.bars.length, 'bar')}`, [
      el('p.muted.tight', missed + (bad ? `${plural(bad, 'bar')} may have mistakes. You can compare them with your screenshot next.` : scanned ? 'The rhythm of every bar adds up. Tap Listen on the next page to catch any wrong notes.' : 'Everything adds up.')),
      el('label.lab', el('span', 'Song name'), t),
      el('label.lab', el('span', 'Full speed (beats per minute)'), tempo),
      scanned && crops ? el('p.muted.tight', 'The speed is not read from the picture. If your sheet shows a number at the top left, like "= 120", type it here.') : null,
      btn('Save song', save, 'wide', 'check')]);
  }
  const lastOf = (s, k) => { for (let i = s.bars.length - 1; i >= 0; i--) if (s.bars[i][k] != null) return s.bars[i][k]; return s[k]; };

  // --- Through a free AI chat ---
  async function copyPrompt() {
    try { await navigator.clipboard.writeText(AI_PROMPT); return true; } catch { return false; }
  }
  function aiSheet() {
    const canShare = files.length && navigator.canShare?.({ files });
    const ta = el('textarea.field.mono', { rows: 5, placeholder: 'Paste the answer here', spellcheck: false });
    ta.setAttribute('aria-label', 'The AI\'s answer');
    const err = el('p.muted.tight.bad', { hidden: true });
    const use = async () => {
      const { song, warnings } = parseSongText(ta.value);
      if (!song.bars.length) { err.hidden = false; err.textContent = 'No bars found in this text. Copy the AI\'s whole answer and paste it again.'; return; }
      if (warnings.length) toast(`${plural(warnings.length, 'thing')} could not be read`);
      s.close(); await settle();
      finish(song, null, true);
    };
    const s = sheet('Use a free AI', [
      el('ol.how',
        el('li', el('b', 'Copy the instructions'), btn('Copy instructions', async () => { toast((await copyPrompt()) ? 'Copied' : 'Copying was blocked by the browser'); }, 'ghost slim', 'copy')),
        el('li', el('b', 'Send them with your screenshot to an AI chat'), el('small', 'Claude, ChatGPT and Gemini all work in their free versions. Paste the instructions and attach the picture.'),
          canShare ? btn('Share the pictures', async () => { await copyPrompt(); try { await navigator.share({ files, text: AI_PROMPT }); } catch { /* cancelled */ } }, 'ghost slim', 'share') : null),
        el('li', el('b', 'Paste the answer'), ta, el('div.row', navigator.clipboard?.readText ? btn('Paste', async () => { try { ta.value = await navigator.clipboard.readText(); } catch { toast('Hold the text field and choose Paste'); } }, 'ghost slim') : null, btn('Create song', use, 'slim grow')), err)),
    ]);
  }

  // --- Files ---
  // No file type filter: Android labels downloads in its own way and would hide some of them.
  const fpick = el('input', { type: 'file', hidden: true, onchange: async () => {
    const f = fpick.files[0]; fpick.value = '';
    if (!f) return;
    try {
      const r = await importFile(f);
      if (/^\s*\{\s*"kanade"/.test(r.text || '')) throw new Error('This is a backup. Open it in the settings, under Backup, with "Restore".');
      const song = r.song || parseSongText(r.text).song;
      if (!song.bars.length) throw new Error('No music found in this file. Use MusicXML, MIDI or a Kanade text file.');
      await finish(song, null, false);
    } catch (e) { console.error(e); toast(e.message || 'This file could not be read.', 4500); }
  } });

  show();
  const node = el('main.page',
    topbar(target ? 'Add a page' : 'Add a song', target ? `#/song/${target.id}` : '#/'),
    target ? el('p.muted', `The new bars go to the end of "${target.title}".`) : null,
    el('section.box', el('h2', 'From a screenshot'), status, thumbs, bar, chooseB, readB, aiB, pick),
    el('section.box', el('h2', 'Other ways'),
      el('button.item', { type: 'button', html: icon('file'), onclick: () => fpick.click() }, el('span', 'Open a file', el('small', 'MusicXML, MIDI or a Kanade text file'))),
      el('button.item', { type: 'button', html: icon('text'), onclick: () => aiSheet() }, el('span', 'Use a free AI', el('small', 'Let Claude or ChatGPT read the notes, then paste the answer'))), fpick));
  const onPaste = (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) addFiles(fs); };
  addEventListener('paste', onPaste);
  return { node, close: () => { closed = true; removeEventListener('paste', onPaste); urls.forEach(URL.revokeObjectURL); } };
}
