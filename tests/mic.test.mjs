import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLRC } from '../js/parse.js';
import { buildTimeline } from '../js/timeline.js';
import { MicSync } from '../js/mic.js';

const rec = JSON.parse(readFileSync(new URL('./fixtures/bohemian.json', import.meta.url)));
const tl = buildTimeline(parseLRC(rec.syncedLyrics), { duration: rec.duration, mode: 'line' });
const landslide = tl.lines.find((l) => /landslide/.test(l.text));

function fakeApp({ running, t }) {
  const app = {
    t,
    on: running,
    log: [],
    settings: { micLatency: 0.7, autoSync: true },
    timeline: () => tl,
    displayTime: () => app.t,
    running: () => app.on,
    start: (x) => {
      app.on = true;
      app.t = x;
      app.log.push(['start', x]);
    },
    correct: (d, how) => {
      app.t += d;
      app.log.push(['correct', d, how]);
    },
    status: () => {},
    lang: () => 'en-US',
  };
  return app;
}

test('finds the place from sung words when the clock is not running', () => {
  const app = fakeApp({ running: false, t: 0 });
  const mic = new MicSync(app);
  mic._onSpeech('caught in a landslide no escape from reality', true);
  const [kind, t] = app.log[0];
  assert.equal(kind, 'start');
  assert.ok(t > landslide.start && t < landslide.end + 2.5, `started at ${t}`);
});

test('jumps when lyrics are far off and the match is strong', () => {
  const app = fakeApp({ running: true, t: landslide.end + 20 });
  const mic = new MicSync(app);
  mic._onSpeech('caught in a landslide no escape from reality', true);
  const c = app.log.find((l) => l[0] === 'correct');
  assert.ok(c && c[2].jump, 'big correction is a jump');
  assert.ok(Math.abs(app.t - (landslide.end + 1)) < 2.5);
});

test('small drift is nudged smoothly, not jumped', () => {
  const words = tl.flat.filter((w) => w.line === landslide.i);
  const last = words[words.length - 1];
  const truth = Math.min(last.end, last.start + 0.6) + 0.7 + 0.35;
  const app = fakeApp({ running: true, t: truth + 1.2 });
  const mic = new MicSync(app);
  mic._onSpeech('caught in a landslide no escape from reality', true);
  const c = app.log.find((l) => l[0] === 'correct');
  assert.ok(c && !c[2].jump && c[2].smooth > 0);
  assert.ok(c[1] < 0 && c[1] > -1.2);
});

test('ignores weak or unrelated speech', () => {
  const app = fakeApp({ running: true, t: 30 });
  const mic = new MicSync(app);
  mic._onSpeech('okay google what is the weather', true);
  mic._onSpeech('the', true);
  assert.equal(app.log.length, 0);
});
