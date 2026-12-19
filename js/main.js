// App wiring: screens, controls, song loading, sync actions.
import * as api from './api.js';
import { Clock } from './clock.js';
import { MicSync } from './mic.js';
import { loadImage, paletteFromImage, paletteFromString } from './palette.js';
import { parseLRC, parseLyricsfile, parsePlain, toLRC } from './parse.js';
import { Stage } from './stage.js';
import * as store from './store.js';
import { buildTimeline, estimateFromPlain, focusAt } from './timeline.js';
import { $, debounce, el, fmtOffset, fmtTime, guessLang, hashHue } from './util.js';

const S = store.settings;
const clock = new Clock();
const state = { rec: null, versions: null, tl: null, lang: 'en-US', useUser: true, artToken: 0, started: false };

// ---------- time helpers ----------
const songTime = () => clock.now() - S.outputDelay; // what the listener hears right now
const startAt = (t) => clock.play(t + S.outputDelay);
/** Song time at the moment of an input event (uses the event's own timestamp for precision). */
const songTimeAt = (e) => songTime() - Math.max(0, (performance.now() - (e?.timeStamp || performance.now())) / 1000);

// ---------- elements ----------
const home = $('#home');
const player = $('#player');
const recorder = $('#recorder');
const stageEl = $('#stage');
const statusEl = $('#status');
const playBtn = $('#play');
const micBtn = $('#mic');
const seek = $('#seek');
const hint = $('#hint');
const sheet = $('#sheet');

document.documentElement.classList.toggle('no-fx', !S.effects);

const stage = new Stage(stageEl, {
  onLineTap: (it) => syncToLine(it, 'tap'),
  onManual: (on) => ($('#resync').hidden = !on),
});

const mic = new MicSync({
  timeline: () => state.tl,
  displayTime: songTime,
  running: () => clock.running,
  start: (t) => {
    startAt(t);
    onPlayState();
  },
  correct: (d, how) => correct(d, how),
  status: (m, tone, transient) => status(m, tone, transient),
  settings: S,
  lang: () => state.lang,
});
stage.bands = () => (mic.hasLive ? mic.bands : null);
stage.energy = () => mic.energy;

// ---------- status chip ----------
let statusTimer;
function status(msg, tone = '', transient = false) {
  statusEl.textContent = msg;
  statusEl.className = `status show ${tone}`;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => statusEl.classList.remove('show'), transient ? 2200 : 4200);
}

// ---------- sync actions ----------
function correct(d, { jump = false, smooth = 0.8, source = '' } = {}) {
  if (jump) {
    clock.shift(d);
    mic.resetHistory();
    status(`Synced from what I heard (${fmtOffset(d)})`, 'ok');
  } else {
    clock.shift(d, smooth);
    if (source === 'speech') status(`Fine-tuned ${fmtOffset(d)}`, 'ok', true);
    if (source === 'energy') status(`Drift corrected ${fmtOffset(d)}`, 'ok', true);
  }
}

/** The listener says this line is starting right now (their tap is a little late). */
function syncToLine(line, why, e) {
  if (!line || line.kind !== 'line') return;
  const target = line.start + S.reaction;
  if (!clock.running) {
    startAt(target);
    onPlayState();
    status('Started from that line', 'ok', true);
  } else {
    const d = target - songTimeAt(e);
    clock.shift(d);
    mic.resetHistory();
    status(why === 'now' ? `Snapped to the line (${fmtOffset(d)})` : 'Jumped to that line', 'ok', true);
  }
}

function snapNow(e) {
  const tl = state.tl;
  if (!tl?.lines.length) return;
  const t = songTimeAt(e) - S.reaction;
  let best = null;
  for (const l of tl.lines) if (!best || Math.abs(l.start - t) < Math.abs(best.start - t)) best = l;
  if (!clock.running) {
    // Not started yet: assume the first line just began.
    syncToLine(tl.lines[0], 'now', e);
    return;
  }
  if (Math.abs(best.start - t) > 12) {
    status('No line starts near here. Tap the line you hear instead.', 'warn');
    return;
  }
  syncToLine(best, 'now', e);
}

// ---------- play state ----------
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && S.keepAwake && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* not allowed right now */
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && clock.running) keepAwake(true);
});

function onPlayState() {
  const running = clock.running;
  state.started ||= running;
  playBtn.classList.toggle('start', !running && !state.started);
  playBtn.setAttribute('aria-label', running ? 'Pause' : state.started ? 'Resume' : 'Start');
  $('#playIcon use').setAttribute('href', running ? '#i-pause' : '#i-play');
  keepAwake(running);
  if (running) mic.armed = false;
  updateHint();
  bumpIdle();
}

function updateHint() {
  const tl = state.tl;
  if (!tl) return (hint.textContent = '');
  if (!clock.running && !state.started) {
    hint.textContent = mic.enabled
      ? 'Play the song. Lyra starts when it hears it.'
      : 'Press play in your music app and tap Start at the same moment. Or turn on the mic and let Lyra find the spot.';
  } else if (tl.mode === 'estimated') {
    hint.textContent = 'No timestamps exist for this song, so timing is estimated. Tap lines as you hear them, or use the mic.';
  } else {
    hint.textContent = 'Out of sync? Tap Now when a line starts, or tap the line you hear.';
  }
}

playBtn.addEventListener('click', () => {
  if (!state.tl) return;
  if (clock.running) clock.pause();
  else clock.play();
  onPlayState();
});
$('#nudgeBack').addEventListener('click', () => {
  clock.shift(-0.5, 0.25);
  status('Lyrics held back 0.5s', '', true);
});
$('#nudgeFwd').addEventListener('click', () => {
  clock.shift(0.5, 0.25);
  status('Lyrics moved ahead 0.5s', '', true);
});
$('#tapLine').addEventListener('pointerdown', (e) => snapNow(e));
$('#tapLine').addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), snapNow(e)));
$('#resync').addEventListener('click', () => stage.resume());

micBtn.addEventListener('click', async () => {
  if (mic.enabled) {
    mic.disable();
    micBtn.setAttribute('aria-pressed', 'false');
    status('Mic off', '', true);
  } else {
    micBtn.setAttribute('aria-pressed', 'true');
    const ok = await mic.enable();
    if (!ok) micBtn.setAttribute('aria-pressed', 'false');
  }
  updateHint();
});

let dragging = false;
seek.addEventListener('input', () => {
  dragging = true;
  clock.seek(+seek.value + S.outputDelay);
  state.started = true;
  onPlayState();
});
seek.addEventListener('change', () => {
  dragging = false;
  mic.resetHistory();
});

// idle chrome while playing
let idleTimer;
function bumpIdle() {
  player.classList.remove('idle');
  clearTimeout(idleTimer);
  if (clock.running) idleTimer = setTimeout(() => player.classList.add('idle'), 6000);
}
player.addEventListener('pointerdown', bumpIdle, { passive: true });

// ---------- song loading ----------
const MODE_LABEL = { word: 'Word sync', line: 'Synced', estimated: 'Estimated', user: 'Your sync', instrumental: 'Instrumental' };

function buildFromRecord() {
  const rec = state.rec;
  const user = store.userSync(rec.id);
  const lf = parseLyricsfile(rec.lyricsfile);
  let parsed = null;
  let mode = null;
  if (user && state.useUser) {
    parsed = parseLRC(user);
    mode = 'user';
  } else if (lf && lf.lines.some((l) => l.words)) {
    parsed = lf;
    mode = 'word';
  } else if (rec.syncedLyrics) {
    parsed = parseLRC(rec.syncedLyrics);
    mode = 'line';
  } else if (rec.plainLyrics) {
    parsed = estimateFromPlain(parsePlain(rec.plainLyrics), rec.duration);
    mode = 'estimated';
  } else if (rec.instrumental) {
    parsed = { lines: [] };
    mode = 'instrumental';
  }

  const msg = $('#stageMsg');
  if (!parsed) {
    state.tl = null;
    stage.load({ items: [], lines: [], flat: [], duration: 0, mode: 'none' });
    msg.hidden = false;
    msg.replaceChildren(
      'No lyrics in this version.',
      el('small', { text: 'LRCLIB has an entry for this song but no words. Another version often does.' }),
      el('button', { class: 'chip', type: 'button', text: 'See other versions', onclick: openVersions }),
    );
    $('#pBadge').textContent = '';
    updateHint();
    return;
  }
  msg.hidden = true;
  state.tl = buildTimeline(parsed, { duration: rec.duration, mode });
  stage.load(state.tl, { wordAnim: S.wordAnim, effects: S.effects });
  $('#pBadge').textContent = MODE_LABEL[mode];
  $('#pBadge').className = `badge${mode === 'word' ? ' q4' : mode === 'estimated' ? ' q2' : ''}`;
  seek.max = String(Math.max(1, state.tl.duration));
  $('#tDur').textContent = fmtTime(state.tl.duration);
  const langMeta = lf?.meta?.language;
  state.lang = langMeta ? langMeta : guessLang(state.tl.lines.map((l) => l.text).join(' '), navigator.language || 'en-US');
  if (mic.rec) mic.rec.lang = state.lang;
  updateHint();
  if (mode === 'estimated' && !clock.running) status('No timestamps for this song. Timing is estimated.', 'warn');
}

function setPalette(colors) {
  const r = document.documentElement.style;
  colors.forEach((c, i) => r.setProperty(`--art-${i + 1}`, c));
}

async function loadArt(rec) {
  const token = ++state.artToken;
  const img = $('#pArt');
  const bgArt = $('#bgArt');
  img.classList.remove('on');
  bgArt.classList.remove('on');
  setPalette(paletteFromString(`${rec.trackName}${rec.artistName}`));
  const recent = store.recents().find((r) => r.id === rec.id);
  const url = recent?.art || (await api.findArtwork(rec));
  if (token !== state.artToken || !url) return;
  try {
    const image = await loadImage(url);
    if (token !== state.artToken) return;
    img.src = url;
    img.classList.add('on');
    bgArt.style.backgroundImage = `url("${url}")`;
    bgArt.classList.add('on');
    const pal = paletteFromImage(image);
    if (pal) setPalette(pal);
    store.setRecentArt(rec.id, url);
  } catch {
    /* keep the generated palette */
  }
}

function openSong(rec, versions = null, { push = true, keepTime = false } = {}) {
  const t = songTime();
  const wasRunning = clock.running;
  state.rec = rec;
  state.versions = versions;
  state.useUser = true;
  store.cacheRecord(rec);
  store.pushRecent(rec, store.recents().find((r) => r.id === rec.id)?.art);
  if (push) history.pushState({ song: rec.id }, '', `#${rec.id}`);
  home.hidden = true;
  player.hidden = false;
  $('#pTitle').textContent = rec.trackName;
  $('#pArtist').textContent = rec.artistName;
  document.title = `${rec.trackName} · Lyra`;
  if (keepTime && wasRunning) {
    buildFromRecord();
    startAt(t);
  } else {
    clock.pause();
    clock.seek(0);
    state.started = false;
    buildFromRecord();
  }
  mic.resetHistory();
  if (mic.enabled && !clock.running) mic.arm();
  onPlayState();
  loadArt(rec);
}

function closePlayer() {
  clock.pause();
  mic.disable();
  micBtn.setAttribute('aria-pressed', 'false');
  keepAwake(false);
  player.hidden = true;
  recorder.hidden = true;
  home.hidden = false;
  document.title = 'Lyra';
  $('#bgArt').classList.remove('on');
  state.artToken++;
  renderRecents();
}

$('#back').addEventListener('click', () => {
  if (history.state?.song) history.back();
  else closePlayer();
});
window.addEventListener('popstate', () => {
  if (!recorder.hidden) recorder.hidden = true;
  if (!history.state?.song && !player.hidden && !/^#\d+$/.test(location.hash)) closePlayer();
});
// A pasted / shared link (#<lrclib id>) while the app is open.
window.addEventListener('hashchange', () => {
  const id = parseInt(location.hash.slice(1), 10);
  if (id && id !== state.rec?.id) {
    history.replaceState({ song: id }, '', `#${id}`);
    openById(id, false);
  }
});

// ---------- the render loop ----------
let lastTs = performance.now();
let lastUi = 0;
function loop(ts) {
  const dt = Math.max(0, (ts - lastTs) / 1000);
  lastTs = ts;
  if (!player.hidden && state.tl) {
    const t = songTime() + S.lead;
    stage.setFocus(focusAt(state.tl, t), ts / 1000);
    stage.frame(t, dt, ts / 1000);
    stage.tickManual(ts);
    if (ts - lastUi > 120) {
      lastUi = ts;
      const st = Math.max(0, songTime());
      $('#tCur').textContent = fmtTime(st);
      if (!dragging) seek.value = String(Math.min(st, +seek.max));
      seek.style.setProperty('--fill', `${(Math.min(st, +seek.max) / +seek.max) * 100}%`);
      if (clock.running && st > state.tl.duration + 2) {
        clock.pause();
        onPlayState();
      }
    }
    if (!recorder.hidden) $('#recTime').textContent = fmtRec(Math.max(0, songTime()));
  }
  document.documentElement.style.setProperty('--energy', mic.energy.toFixed(3));
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- home: search, recents, suggestions ----------
const resultsEl = $('#results');
const qEl = $('#q');
let searchCtl;

function tile(rec, art) {
  const t = el('div', { class: 'tile', style: `--h:${hashHue(rec.trackName + rec.artistName)}` });
  if (art) t.append(el('img', { src: art, alt: '', loading: 'lazy' }));
  else t.textContent = (rec.trackName || '?').trim().charAt(0).toUpperCase();
  return t;
}

function badgeFor(rec) {
  const q = api.quality(rec);
  const label = { 4: 'Word sync', 3: 'Synced', 2: 'Plain', 1: 'Instrumental', 0: 'No lyrics' }[q];
  return el('span', { class: `badge q${q}`, text: label });
}

function row(rec, i, onClick, art) {
  return el(
    'button',
    { class: 'row-item', type: 'button', style: `--i:${i}`, onclick: onClick },
    tile(rec, art),
    el('div', { class: 'ri-text' }, el('div', { class: 'ri-title', text: rec.trackName }), el('div', { class: 'ri-sub', text: rec.artistName })),
    el('div', { class: 'ri-side' }, rec.syncedLyrics !== undefined ? badgeFor(rec) : null, rec.duration ? el('span', { class: 'dur', text: fmtTime(rec.duration) }) : null),
  );
}

async function runSearch(q) {
  q = q.trim();
  searchCtl?.abort();
  if (!q) {
    resultsEl.replaceChildren();
    $('#recentWrap').hidden = !store.recents().length;
    $('#suggestWrap').hidden = false;
    return;
  }
  $('#recentWrap').hidden = true;
  $('#suggestWrap').hidden = true;
  resultsEl.replaceChildren(...Array.from({ length: 4 }, () => el('div', { class: 'skeleton' })));
  searchCtl = new AbortController();
  try {
    const groups = await api.search(q, searchCtl.signal);
    if (!groups.length) {
      resultsEl.replaceChildren(el('p', { class: 'empty', text: `Nothing on LRCLIB for “${q}”. Try the title and artist, or fewer words.` }));
      return;
    }
    resultsEl.replaceChildren(...groups.slice(0, 25).map((g, i) => row(g.best, i, () => openSong(g.best, g.versions))));
  } catch (err) {
    if (err.name === 'AbortError') return;
    resultsEl.replaceChildren(el('p', { class: 'empty', text: 'Couldn’t reach LRCLIB. Check your connection and try again.' }));
  }
}

const debounced = debounce((v) => runSearch(v), 350);
qEl.addEventListener('input', () => debounced(qEl.value));
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  qEl.blur();
  runSearch(qEl.value);
});

async function openById(id, push = true) {
  let rec = store.cachedRecord(id);
  if (!rec) {
    try {
      rec = await api.getById(id);
    } catch {
      rec = null;
    }
  }
  if (rec) openSong(rec, null, { push });
  else status('Couldn’t load that song.', 'warn');
}

function renderRecents() {
  const list = store.recents();
  const ul = $('#recent');
  ul.replaceChildren(...list.map((r, i) => el('li', {}, row(r, i, () => openById(r.id), r.art))));
  $('#recentWrap').hidden = !list.length || !!qEl.value.trim();
}

const SUGGEST = ['Bohemian Rhapsody', 'Billie Jean', 'Dancing Queen', 'Blinding Lights', 'Mr. Brightside', 'Hotel California', 'Rolling in the Deep'];
$('#suggest').replaceChildren(
  ...SUGGEST.map((s) =>
    el('button', {
      class: 'chip',
      type: 'button',
      text: s,
      onclick: () => {
        qEl.value = s;
        runSearch(s);
      },
    }),
  ),
);

// ---------- sheets ----------
function openSheet(title, ...content) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').replaceChildren(...content);
  if (!sheet.open) sheet.showModal();
}
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) sheet.close(); // tap on backdrop
});

function opt(label, sub, onClick, cls = '') {
  return el('button', { class: `opt ${cls}`, type: 'button', onclick: onClick }, el('span', {}, label, sub ? el('small', { text: sub }) : null));
}

async function openVersions() {
  const rec = state.rec;
  openSheet('Other versions', el('div', { class: 'skeleton' }));
  let versions = state.versions;
  if (!versions || versions.length < 2) {
    try {
      versions = await api.versionsFor(rec);
    } catch {
      versions = [];
    }
    state.versions = versions;
  }
  const list = versions.length ? versions : [rec];
  $('#sheetBody').replaceChildren(
    el('p', { class: 'empty', style: 'padding:0 0 8px', text: 'Pick the one whose length matches your recording. Radio edits and live takes differ.' }),
    ...list.map((v) => {
      const q = api.quality(v);
      const label = { 4: 'Word sync', 3: 'Synced', 2: 'Plain', 1: 'Instrumental', 0: 'No lyrics' }[q];
      return opt(
        `${fmtTime(v.duration)} · ${label}${v.id === rec.id ? ' · current' : ''}`,
        v.albumName || '',
        () => {
          sheet.close();
          if (v.id !== rec.id) openSong(v, state.versions, { push: false, keepTime: true });
        },
        v.id === rec.id ? 'current' : '',
      );
    }),
  );
}

$('#more').addEventListener('click', () => {
  if (!state.rec) return;
  const hasUser = !!store.userSync(state.rec.id);
  const items = [
    opt('Other versions', 'Different lengths, albums and sync quality', openVersions),
    state.tl?.lines.length ? opt('Tap-sync this song', 'Tap along once for exact timing. Saved on this device.', () => (sheet.close(), openRecorder())) : null,
  ];
  if (hasUser) {
    items.push(
      opt(state.useUser ? 'Use LRCLIB timing instead' : 'Use your tap-sync', '', () => {
        state.useUser = !state.useUser;
        sheet.close();
        const t = songTime();
        const run = clock.running;
        buildFromRecord();
        if (run) startAt(t);
      }),
      opt('Delete your tap-sync', '', () => {
        store.clearUserSync(state.rec.id);
        sheet.close();
        buildFromRecord();
        status('Your tap-sync was deleted', '', true);
      }, 'danger'),
    );
  }
  if (state.tl && ['word', 'line', 'user'].includes(state.tl.mode)) {
    items.push(
      opt('Copy as LRC', 'Synced lyrics as text', async () => {
        const lrc = toLRC(state.tl.lines.map((l) => ({ time: l.start, text: l.text })), { ti: state.rec.trackName, ar: state.rec.artistName });
        try {
          await navigator.clipboard.writeText(lrc);
          status('Copied', 'ok', true);
        } catch {
          status('Copy isn’t allowed here', 'warn');
        }
        sheet.close();
      }),
    );
  }
  items.push(opt('Settings', 'Delays, mic and effects', openSettings));
  openSheet(state.rec.trackName, ...items.filter(Boolean));
});

function rangeSetting(key, label, desc, min, max, stepMs, fmt = (v) => `${Math.round(v * 1000)} ms`) {
  const out = el('output', { text: fmt(S[key]) });
  const input = el('input', { type: 'range', min, max, step: stepMs, value: Math.round(S[key] * 1000), 'aria-label': label });
  const fill = () => input.style.setProperty('--fill', `${((input.value - min) / (max - min)) * 100}%`);
  fill();
  input.addEventListener('input', () => {
    S[key] = input.value / 1000;
    out.textContent = fmt(S[key]);
    fill();
    store.saveSettings();
  });
  return el('div', { class: 'set' }, el('div', { class: 'set-head' }, el('span', { text: label }), out), el('p', { text: desc }), input);
}

function toggleSetting(key, label, desc, after) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!S[key];
  input.addEventListener('change', () => {
    S[key] = input.checked;
    store.saveSettings();
    after?.();
  });
  return el('div', { class: 'set' }, el('label', { class: 'switch' }, el('span', {}, label, el('p', { text: desc })), input));
}

function openSettings() {
  const applyStage = () => {
    document.documentElement.classList.toggle('no-fx', !S.effects);
    stage.opts.wordAnim = S.wordAnim;
    stage.opts.effects = S.effects;
    stage._applyStates?.();
  };
  openSheet(
    'Settings',
    rangeSetting('outputDelay', 'Speaker delay', 'Bluetooth and AirPlay play late. Lyrics wait this long. Typical Bluetooth is 150–250 ms.', 0, 1000, 10),
    rangeSetting('reaction', 'Tap reaction', 'Your taps land a little after a line starts. Lyra moves them back by this much.', 0, 400, 10),
    rangeSetting('micLatency', 'Mic recognition delay', 'How long speech recognition takes to report a word. Raise it if mic sync puts lyrics behind.', 0, 2000, 50),
    rangeSetting('lead', 'Highlight lead', 'Light words up slightly early so they land on the beat.', -200, 300, 10, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 1000)} ms`),
    toggleSetting('autoSync', 'Auto-correct with mic', 'While the mic is on, jump and nudge to match what it hears.'),
    toggleSetting('wordAnim', 'Word-by-word highlight', 'Fill each word as it’s sung. Off highlights whole lines.', applyStage),
    toggleSetting('effects', 'Motion effects', 'Cascading lines, depth blur, glow and moving light.', applyStage),
    toggleSetting('keepAwake', 'Keep screen on', 'While lyrics are playing.', () => keepAwake(clock.running)),
  );
}
$('#openSettings').addEventListener('click', openSettings);

// ---------- tap-sync recorder ----------
const rec = { lines: [], entries: [], idx: 0, started: false };
const fmtRec = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

function openRecorder() {
  rec.lines = state.tl.lines.map((l) => l.text);
  rec.entries = [];
  rec.idx = 0;
  rec.started = false;
  clock.pause();
  clock.seek(0);
  state.started = false;
  onPlayState();
  recorder.hidden = false;
  history.pushState({ song: state.rec.id, rec: true }, '', `#${state.rec.id}`);
  renderRecorder();
}

function renderRecorder() {
  const { lines, idx } = rec;
  $('#recPrev').textContent = lines[idx - 1] || '';
  $('#recCur').textContent = rec.started ? lines[idx] || '' : lines[0] || '';
  $('#recNext').textContent = rec.started ? lines[idx + 1] || '' : lines[1] || '';
  $('#recCount').textContent = rec.started ? `${idx} / ${lines.length}` : `${lines.length} lines`;
  const pad = $('#recPad');
  pad.textContent = rec.started ? 'Tap as this line starts' : 'Tap when the music starts';
  pad.classList.toggle('rec', rec.started);
  $('#recUndo').disabled = !rec.started;
}

$('#recPad').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const pad = e.currentTarget;
  pad.classList.add('hit');
  setTimeout(() => pad.classList.remove('hit'), 110);
  navigator.vibrate?.(8);
  if (!rec.started) {
    startAt(S.reaction + Math.max(0, (performance.now() - e.timeStamp) / 1000));
    rec.started = true;
    state.started = true;
    onPlayState();
  } else {
    rec.entries.push({ time: Math.max(0, songTimeAt(e) - S.reaction), text: rec.lines[rec.idx] });
    rec.idx++;
    if (rec.idx >= rec.lines.length) return finishRecorder();
  }
  renderRecorder();
});

$('#recUndo').addEventListener('click', () => {
  if (rec.entries.length) {
    rec.entries.pop();
    rec.idx--;
  } else {
    rec.started = false;
    clock.pause();
    clock.seek(0);
    state.started = false;
    onPlayState();
  }
  renderRecorder();
});

function closeRecorder() {
  recorder.hidden = true;
  if (history.state?.rec) history.back();
}

$('#recCancel').addEventListener('click', () => {
  if (rec.entries.length > 3 && !confirm('Discard this tap-sync?')) return;
  closeRecorder();
});

function finishRecorder() {
  const lrc = toLRC(rec.entries, { ti: state.rec.trackName, ar: state.rec.artistName });
  store.setUserSync(state.rec.id, lrc);
  state.useUser = true;
  const t = songTime();
  buildFromRecord();
  startAt(t); // keep playing with the new timing
  onPlayState();
  closeRecorder();
  status('Saved your tap-sync', 'ok');
}

// ---------- keyboard (desktop nicety) ----------
document.addEventListener('keydown', (e) => {
  if (player.hidden || e.target.matches('input, textarea') || sheet.open) return;
  if (e.key === ' ') {
    e.preventDefault();
    playBtn.click();
  } else if (e.key === 'ArrowLeft') $('#nudgeBack').click();
  else if (e.key === 'ArrowRight') $('#nudgeFwd').click();
  else if (e.key.toLowerCase() === 'n') snapNow(e);
});

// ---------- boot ----------
renderRecents();
runSearch('');
const hashId = parseInt(location.hash.slice(1), 10);
if (hashId) {
  history.replaceState(null, '', location.pathname);
  history.pushState({ song: hashId }, '', `#${hashId}`);
  openById(hashId, false);
}
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
