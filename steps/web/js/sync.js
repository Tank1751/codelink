// Connecting a phone's steps: the Android app's own controls, or the iPhone Shortcut guide.
import { h, icon, num, plural, ago, ask, copy, toast } from './ui.js';
import { memberOf } from './challenge.js';

export const native = window.StepoffNative || null;
export const isPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/.test(navigator.userAgent);
export const appLink = (link) => `stepoff://open?u=${encodeURIComponent(link)}`;

export const nativeStatus = () => { try { return JSON.parse(native.status()); } catch { return null; } };

const top = h.bind(null, 'header.top');
const step = (n, title, ...body) => h('li.step', h('span.no', n), h('div.grow', h('strong', title), body));
const p = (...t) => h('p', ...t);
const HEALTH = {
  install: 'Your phone needs Health Connect, a free app from Google that collects steps from your watch apps.',
  update: 'Health Connect on your phone needs an update first.',
  unavailable: "This phone doesn't support Health Connect. You can still type your steps in by hand.",
};

export function getApp(link) {
  return [
    step(1, 'Install the app', p('Your phone will ask whether to allow this, because it is not from the Play Store.'), h('a.btn', { href: '/stepoff.apk', download: 'stepoff.apk' }, 'Download for Android')),
    step(2, 'Open it from here', p('This tells the app which group is yours.'), h('a.btn.quiet', { href: appLink(link) }, 'Open in the app')),
  ];
}

export function sync(s, app) {
  const m = memberOf(s, s.me.id);
  const page = [top(h('a.iconbtn', { href: '#today', 'aria-label': 'Back' }, icon('back')), h('h1', 'Step syncing'))];
  if (s.me.problem) page.push(h('div.card.warn', h('div', h('strong', "The last try didn't work"), h('span.sub', s.me.problem))));
  else if (m.synced) page.push(h('p.meta', `Last steps came from ${s.me.source}, ${ago(m.synced, s.now)}`));
  if (native) return [...page, ...inApp(s, app)];
  if (isAndroid) return [...page, h('ol.steps-list', getApp(`${location.origin}/#me=${app.token()}`))];
  if (isPhone) return [...page, ...iphone(s, app)];
  return [...page, p('Open Stepoff on your phone to connect your steps. Send yourself your personal link from the "You" page.'),
    h('details', h('summary', 'Show the iPhone instructions'), iphone(s, app))];
}

function inApp(s, app) {
  const st = nativeStatus();
  if (!st) return [p('The app did not answer. Please close and reopen it.')];
  if (st.health !== 'ok') return [p(HEALTH[st.health] || HEALTH.unavailable), st.health !== 'unavailable' && h('button.btn.wide', { onclick: () => native.openHealthConnect() }, 'Get Health Connect')];
  if (!st.canRead) {
    return [p('Stepoff reads how many steps you took each day, and nothing else. Only your group sees them.'),
      h('button.btn.wide', { onclick: () => { native.connect(s.me.push); native.requestAccess(); } }, 'Allow step reading'),
      watchHelp()];
  }
  return [
    st.lastError && h('div.card.warn', h('div', h('strong', 'Not working yet'), h('span.sub', st.lastError))),
    st.backgroundSupported && !st.canBackground && h('div.card.warn', h('div.grow', h('strong', 'Only syncs while open'), h('span.sub', 'Allow background access so your steps arrive on their own.')), h('button.textbtn', { onclick: () => native.requestAccess() }, 'Allow')),
    h('h2', 'Count steps from'),
    h('div.sources', { id: 'sources' }, h('p.hint', 'Looking for step sources…')),
    p('If you wear a watch or band, pick its app. That way steps are not mixed with the ones your phone counts.'),
    h('button.btn.wide', { onclick: () => { native.connect(s.me.push); native.sync(); toast('Syncing…'); setTimeout(() => app.refresh(), 4000); } }, 'Sync now'),
    watchHelp(),
  ];
}

export function showSources(list) {
  const box = document.getElementById('sources');
  if (!box) return;
  const now = nativeStatus()?.source || '';
  const total = [{ id: '', name: 'All together', hint: 'Health Connect sorts out doubles' }, ...list];
  box.replaceChildren(...total.map((x) => h('button.person', { class: x.id === now ? 'mine' : '', 'aria-pressed': String(x.id === now), onclick: () => { native.setSource(x.id); showSources(list); toast('Saved'); } },
    h('div.grow', h('strong', x.name), h('span.sub', x.hint || `${plural(x.week, 'step')} this week`)),
    x.id === now ? icon('check') : x.today !== undefined && h('span.steps', num(x.today)))));
  if (!list.length) box.append(h('p.hint', 'No app has put steps into Health Connect yet. See below.'));
}

function watchHelp() {
  const line = (name, text) => h('li', h('strong', name), ' ', text);
  return h('details', h('summary', 'My steps are missing'), h('ul.help',
    line('Xiaomi band', 'Open Mi Fitness, find Health Connect in its settings and turn on Steps.'),
    line('Garmin', 'Open Garmin Connect, go to Settings, then Health Connect, and turn on Steps.'),
    line('Samsung Health', 'Open its settings, then Health Connect, and allow Steps to be written.'),
    line('Only your phone', 'Newer Android phones start counting once Stepoff may read steps, so check again after a walk.')));
}

function iphone(s, app) {
  const address = `${location.origin}/api/push/${s.me.push}`;
  const ready = s.group.shortcut;
  const copyIt = h('button.btn.quiet', { onclick: () => copy(address, 'Address copied') }, 'Copy my address');
  return [
    h('ol.steps-list',
      step(1, 'Get watch steps into Apple Health', p('With a Garmin: open Garmin Connect, find Apple Health in its settings and turn on Steps. With a Xiaomi band: do the same in Mi Fitness. If you only use your iPhone, skip this.')),
      ready
        ? step(2, 'Add the Shortcut', p('Copy your address, then add the Shortcut. When it asks, paste the address.'), h('div.row2', copyIt, h('a.btn', { href: ready, target: '_blank', rel: 'noopener' }, 'Add Shortcut')))
        : step(2, 'Build the Shortcut', p('Someone has to do this once on an iPhone. After that, everyone else adds it from a link.'), copyIt, build()),
      step(3, 'Run it once', p('Open the Shortcuts app and tap "Stepoff". Allow it to read Steps and to connect. Then come back here.'), h('button.btn.quiet', { onclick: () => app.refresh(true) }, 'Check if steps arrived')),
      step(4, 'Make it automatic', h('ul.help',
        h('li', 'In Shortcuts, open the Automation tab and add a new one.'),
        h('li', 'Choose App, then pick an app you open every day, such as WhatsApp.'),
        h('li', 'Keep "Is Opened" and choose "Run Immediately".'),
        h('li', 'Pick the "Stepoff" Shortcut. Done.')),
      p('It needs an app rather than a time, because an iPhone hides health data while it is locked.'))),
    h('p.hint', 'Your address only lets someone send steps as you. If it got into the wrong hands, make a new one and paste it into the Shortcut.'),
    h('button.textbtn', { onclick: () => ask('Make a new address?', 'The Shortcut stops working until you paste the new one into it.', 'New address', () => app.do('push/reset', {}, 'New address ready'), false) }, 'Make a new address'),
  ];
}

function build() {
  return h('details', h('summary', 'Show me how'), h('ul.help',
    h('li', 'In the Shortcuts app, tap + and name it "Stepoff".'),
    h('li', 'Add the action "Find Health Samples". Set Type to Steps, and Start Date to "is in the last 7 days".'),
    h('li', 'In the same action, set Group By to Day.'),
    h('li', 'Add the action "Get Contents of URL" and paste your address as the URL.'),
    h('li', 'Open its details. Set Method to POST and Request Body to JSON.'),
    h('li', 'Add a Text field named steps. As its value, insert Health Samples, tap it and choose Value.'),
    h('li', 'Add a Text field named dates. Insert Health Samples again, tap it, choose Start Date and set the date format to ISO 8601.'),
    h('li', 'To share it: open the Shortcut\'s details, then Setup, and add an import question for the URL. Clear your own address from its default answer. Then share it as an iCloud link and give that link to whoever started the group.')),
  h('p.hint', 'If a day shows far too many steps, add the filter "Source is" and pick your watch app.'));
}

