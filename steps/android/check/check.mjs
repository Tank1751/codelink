// Drives the real app on an emulator: group link, page, step reading, background sync.
// Needs a running emulator, the shrunk debug APK, and "npm start -- --port 8790" with an empty database.
import { execFileSync } from 'node:child_process';

const SERVER = 'http://localhost:8790';
const APP = 'app.stepoff';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
const shell = (cmd) => { try { return adb('shell', cmd); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (kind, text) => console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${text.replace(/\r?\n/g, ' ~ ')}` : text);

let failed = 0;
const lines = [];
async function check(name, test, seconds = 40) {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    try { last = await test(); if (last === true) break; } catch (e) { last = e.message; }
  }
  if (last !== true) failed++;
  lines.push(`${last === true ? 'ok' : 'FAIL'} ${name}${last === true ? '' : `: ${JSON.stringify(last)?.slice(0, 6000)}`}`);
  console.log(lines.at(-1));
}

async function api(path, body, token) {
  const r = await fetch(`${SERVER}/api/${path}`, {
    method: body ? 'POST' : 'GET', headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body),
  });
  return r.json();
}

function screen() {
  shell('uiautomator dump /data/local/tmp/ui.xml');
  return [...shell('cat /data/local/tmp/ui.xml').matchAll(/<node [^>]*>/g)].map(([n]) => {
    const get = (k) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] || '';
    const [x1, y1, x2, y2] = get('bounds').match(/\d+/g).map(Number);
    return { text: get('text') || get('content-desc'), x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }).filter((n) => n.text);
}
const why = async () => ({ ...await me(), status: await status().catch((e) => e.message), seed: shell('logcat -d -s Seed:V').slice(0, 900) });
const see = (re) => { const s = screen(); return s.some((n) => re.test(n.text)) || s.map((n) => n.text); };
const tap = (re) => { const n = screen().find((x) => re.test(x.text)); if (!n) return screen().map((x) => x.text); shell(`input tap ${n.x} ${n.y}`); return true; };

async function page(expression) {
  const pid = shell(`pidof ${APP}`).trim();
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const [target] = await (await fetch('http://localhost:9333/json', { signal: AbortSignal.timeout(10000) })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('page did not answer')), 15000);
      ws.onerror = () => reject(new Error('no connection to the page'));
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
      ws.onmessage = (m) => { const { result } = JSON.parse(m.data); resolve(result.exceptionDetails ? `threw ${result.exceptionDetails.exception?.description}` : result.result.value); };
    });
  } finally { ws.close(); }
}
const seed = (steps, ago = 0) => shell(`am broadcast -n ${APP}/.Seed --ei steps ${steps} --ei ago ${ago}`);
const open = (link) => shell(`am start -a android.intent.action.VIEW -d 'stepoff://open?u=${encodeURIComponent(link)}'`);
const status = () => page('JSON.parse(StepoffNative.status())');

adb('reverse', 'tcp:8790', 'tcp:8790');
process.on('uncaughtException', (e) => { note('error', [...lines, `stopped: ${e.message}`].join('\n')); process.exit(1); });
const { token } = await api('create', { group: 'Robots', name: 'Droid', tz: 'UTC' });
const me = async () => { const s = await api('state', null, token); const m = s.members[0]; return { source: s.me.source, today: m.days[s.today]?.s, days: Object.values(m.days).map((d) => d.s), problem: s.me.problem }; };

shell(`am start -n ${APP}/.MainActivity`);
await check('first start asks for a link', () => see(/invite|link/i));
open(`${SERVER}/#me=${token}`);
await check('a link from outside asks first', () => see(/Open this group/));
await check('open the group', () => tap(/^open$/i));
await check('the page loads and is signed in', async () => (await page('document.body.innerText')).includes('Robots') || page('document.body.innerText'));
await check('the page can talk to the app', async () => { const s = await status(); return (s.health === 'ok' && s.canRead === false && s.connected === true) || s; });
await check('content stays clear of the status bar', async () => (await page('innerHeight')) > 300);

await page("location.hash = '#sync'");
await check('sync page offers to allow reading', async () => (await page('document.body.innerText')).includes('Allow step reading'));
const askAccess = async () => {
  await page("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Allow step reading').click()");
  await sleep(5000);
  await tap(/^get started$/i); // Health Connect's own welcome page on Android 14
  await sleep(2000);
  return see(/Allow Stepoff to|Allow all|app info|privacy policy/i) === true;
};
if (!await askAccess()) {
  lines.push(`info first permission screen closed by itself; crash log: ${shell('logcat -d -b crash').slice(0, 1800)}`);
  lines.push(`info why its process ended: ${shell('logcat -d | grep -iE "Killing|has died|am_kill|am_proc_died|force.?stop|installPackage" | grep -iE "health|stepoff" | tail -5').slice(0, 900)}`);
  await askAccess();
}
await check('Health Connect asks for permission', async () => {
  const s = see(/Allow Stepoff to|Allow all|app info|privacy policy/i);
  return s === true || { s, top: shell('dumpsys activity activities | grep -E "topResumed|Hist " | head -6'), log: shell(`logcat -d --pid=$(pidof ${APP}) | grep -vE 'chromium|cr_|WebView|Choreo' | tail -12 | cut -c1-260`), starts: shell('logcat -d | grep -E "START u0|GrantPermission|HealthConnectPerm|PermissionsActivity" | tail -8 | cut -c1-330'), access: await status() };
});
lines.push(`info permission screen: ${screen().map((n) => n.text).join(' | ').slice(0, 300)}`);
shell('input keyevent BACK');
await sleep(2000);
for (const p of ['READ_STEPS', 'WRITE_STEPS', 'READ_HEALTH_DATA_IN_BACKGROUND']) shell(`pm grant ${APP} android.permission.health.${p}`);
shell(`am start -n ${APP}/.MainActivity`); // Health Connect may refuse writes from an app in the background
await sleep(5000);
seed(1234); seed(5000, 1); seed(7777, 3);
await check('pretend steps are stored', () => { const l = shell('logcat -d -s Seed:V'); return (l.match(/: ok/g) || []).length === 3 || l; }, 20);
shell(`am force-stop ${APP}`);
shell(`am start -n ${APP}/.MainActivity`);
await check('steps reach the server by themselves', async () => { const m = await me(); return (m.today === 1234 && m.days.includes(5000) && m.days.includes(7777)) || why(); });
await check('still signed in after a restart', async () => (await page('document.body.innerText')).includes('Robots'));

await page("location.hash = '#sync'");
await check('the page lists where steps come from', async () => { const t = await page("document.getElementById('sources')?.innerText"); return /Stepoff/.test(t) || t; });
await page(`StepoffNative.setSource('${APP}')`);
await check('a chosen source is used', async () => { const m = await me(); return m.source === 'Stepoff' || why(); });

await page("location.hash = '#today'");
await check('a sheet opens', () => page("document.querySelector('.day')?.click(); !!document.querySelector('dialog[open]')"));
shell('input keyevent BACK');
await check('Back closes the sheet and stays on the page', async () => (await page("!document.querySelector('dialog') && location.hash")) === '#today' || page('location.hash'));

shell('settings put system accelerometer_rotation 0; settings put system user_rotation 1');
await check('survives turning the phone', async () => (await page('innerWidth > innerHeight && document.body.innerText.includes("Robots")')));
shell('settings put system user_rotation 0');

const st = await status().catch(() => ({}));

// The page's own process dies: once is repaired quietly, twice in a row must not loop forever.
const killPage = () => shell("su 0 sh -c 'kill -9 $(pgrep -f sandboxed_process)'");
await sleep(2000);
lines.push(`info killing the page: ${killPage().trim() || 'done'}`);
await sleep(3000);
await check('the page comes back after a crash', async () => (await page('document.body.innerText')).includes('Robots'));
await sleep(2000);
killPage();
await check('a second crash ends at the Retry screen', () => see(/^retry$/i));
await sleep(8000);
await check('and stays there', () => see(/^retry$/i), 5);
await tap(/^retry$/i);
await check('Retry opens the group again', async () => (await page('document.body.innerText')).includes('Robots'));

if (st.canBackground) {
  shell('input keyevent HOME');
  await sleep(2000);
  shell(`am kill ${APP}`); // like Android does to save memory; a force-stop would also cancel the job
  await sleep(2000);
  lines.push(`info app process before the background run: ${shell(`pidof ${APP}`).trim() || 'none'}`);
  const service = 'androidx.work.systemjobscheduler';
  const jobs = () => shell(`dumpsys jobscheduler ${APP}`);
  // The pretend steps are written by the app's debug receiver, which doesn't sync by itself.
  seed(1000, 2);
  await sleep(4000);
  const early = (await me()).days.includes(1000);
  await check('nothing was sent before the hour is up', () => !early || 'already sent', 3);
  // The hourly job refuses to run early, so let an hour pass.
  const moved = shell(`su 0 date @$(( $(date +%s) + 3900 ))`).trim();
  await sleep(2000);
  const job = /JOB [^\n]*u0a\d+\/(\d+)[^\n]*stepoff/.exec(jobs())?.[1];
  const said = shell(`cmd jobscheduler run -f -n ${service} ${APP} ${job}`).trim();
  await check('steps arrive while the app is closed', async () => {
    const m = await me();
    return m.days.includes(1000) || { job, said, moved, ...m, log: shell("logcat -d | grep -E 'WM-|SyncWorker' | tail -10 | cut -c1-220") };
  });
} else lines.push('info this Health Connect has no background reading');

shell(`am start -W -n ${APP}/.MainActivity`);
await sleep(2000);
adb('reverse', '--remove', 'tcp:8790');
for (const round of [1, 2, 3, 4]) {
  shell(`am force-stop ${APP}`);
  await sleep(2000);
  shell('logcat -c');
  const said = shell(`am start -W -n ${APP}/.MainActivity`).trim();
  await check(`without the server it still opens or says so, round ${round}`, () => {
    const s = see(/Robots|Can't load your group|No connection/);
    return s === true || {
      s, said, pid: shell(`pidof ${APP}`).trim(),
      log: shell("logcat -d | grep -E 'ActivityTaskManager|ActivityManager|WindowManager|AndroidRuntime|cr_' | grep -iE 'stepoff|webview|kill|died|launcher' | head -25 | cut -c1-240"),
    };
  }, 25);
}
adb('reverse', 'tcp:8790', 'tcp:8790');

// Only Stepoff's own crashes count; tools such as uiautomator sometimes crash too, which is just mentioned.
const crashes = shell('logcat -d -b crash').split(/(?=^.*(?:FATAL EXCEPTION|\*\*\* \*\*\* \*\*\*))/m).filter((c) => /FATAL EXCEPTION|\*\*\* \*\*\*/.test(c));
const ours = crashes.filter((c) => c.includes(`Process: ${APP},`) || c.includes(`>>> ${APP} <<<`));
if (ours.length) { failed++; lines.push(`FAIL Stepoff crashed: ${ours.join('\n').slice(0, 3000)}`); }
if (crashes.length > ours.length) lines.push(`info other programs crashed: ${crashes.find((c) => !ours.includes(c)).slice(0, 700)}`);
note(failed ? 'error' : 'notice', lines.join('\n'));
process.exit(failed ? 1 : 0);
