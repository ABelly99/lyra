import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLRC, parseLyricsfile, parsePlain, toLRC } from '../js/parse.js';
import { buildTimeline, estimateFromPlain, focusAt, tokenize } from '../js/timeline.js';
import { matchTranscript } from '../js/match.js';
import { syllables, guessLang } from '../js/util.js';

const load = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const bohemian = load('bohemian.json');
const billie = load('billie.json');

test('parses LRC with multi tags, offset and word tags', () => {
  const { lines } = parseLRC('[offset:500]\n[00:01.00][00:10.00]Hello there\n[00:05.50]<00:05.50>One <00:06.00>two\n[00:07.00]');
  assert.equal(lines.length, 4);
  assert.equal(lines[0].time, 0.5);
  assert.equal(lines[1].words.length, 2);
  assert.equal(lines[1].text, 'One two');
  assert.equal(lines[2].text, '');
  assert.equal(lines[3].time, 9.5);
});

test('parses LRCLIB lyricsfile with word timing', () => {
  const p = parseLyricsfile(billie.lyricsfile);
  assert.ok(p && p.lines.length > 20);
  const first = p.lines.find((l) => l.words);
  assert.ok(first.words.length >= 5);
  assert.ok(first.words[1].time > first.words[0].time);
  assert.ok(!first.words[0].text.endsWith(' '));
});

test('builds a timeline with intro and interludes from real synced lyrics', () => {
  const tl = buildTimeline(parseLRC(bohemian.syncedLyrics), { duration: bohemian.duration, mode: 'line' });
  assert.ok(tl.lines.length > 30);
  assert.ok(tl.items.some((i) => i.kind === 'gap'), 'detects at least one pause');
  for (const l of tl.lines) {
    assert.ok(l.end > l.start);
    for (const w of l.words) assert.ok(w.end >= w.start);
  }
  // Items are time ordered
  for (let i = 1; i < tl.items.length; i++) assert.ok(tl.items[i].start >= tl.items[i - 1].start - 0.01);
});

test('word-synced timeline keeps real word times', () => {
  const p = parseLyricsfile(billie.lyricsfile);
  const tl = buildTimeline(p, { duration: billie.duration, mode: 'word' });
  assert.equal(tl.items[0].type, 'intro');
  const l0 = tl.lines[0];
  assert.ok(Math.abs(l0.words[0].start - p.lines.find((l) => l.text.trim()).words[0].time) < 1e-6);
});

test('background vocals in parentheses are flagged', () => {
  const w = tokenize('Any way the wind blows (to me)'.split(' '));
  assert.deepEqual(w.map((x) => x.bg), [false, false, false, false, false, true, true]);
  assert.equal(w[5].text, 'to');
});

test('estimates timing for plain lyrics inside the song length', () => {
  const p = estimateFromPlain(parsePlain(bohemian.plainLyrics), bohemian.duration);
  const tl = buildTimeline(p, { duration: bohemian.duration, mode: 'estimated' });
  assert.ok(tl.lines[0].start > 2);
  assert.ok(tl.lines.at(-1).end <= bohemian.duration);
});

test('focusAt finds the current line and interludes', () => {
  const tl = buildTimeline(parseLRC('[00:06.00]First line here\n[00:20.00]Second line\n[00:23.00]Third'), { duration: 40, mode: 'line' });
  assert.equal(tl.items[focusAt(tl, 1)].type, 'intro');
  assert.equal(tl.items[focusAt(tl, 6.5)].text, 'First line here');
  assert.equal(tl.items[focusAt(tl, 12)].kind, 'gap');
  assert.equal(tl.items[focusAt(tl, 21)].text, 'Second line');
});

test('matches noisy speech to the right lyric position', () => {
  const tl = buildTimeline(parseLRC(bohemian.syncedLyrics), { duration: bohemian.duration, mode: 'line' });
  const m = matchTranscript('caught in a landslide no escape from reality', tl.flat);
  assert.ok(m);
  const line = tl.lines[tl.flat[m.j].line];
  assert.match(line.text, /landslide/);
  assert.ok(m.matched >= 5);
  // misheard words still land
  const m2 = matchTranscript('i see a little silhouetto of a man scaramouch', tl.flat);
  assert.match(tl.lines[tl.flat[m2.j].line].text, /silhouetto|Scaramouche/i);
  // nonsense does not match strongly
  const m3 = matchTranscript('pizza delivery tomorrow afternoon', tl.flat);
  assert.ok(!m3 || m3.raw < 5);
});

test('round-trips tap-sync LRC', () => {
  const lrc = toLRC([{ time: 1.5, text: 'a' }, { time: 65.25, text: 'b' }], { ti: 'T' });
  const { lines } = parseLRC(lrc);
  assert.equal(lines[1].time, 65.25);
});

test('helpers', () => {
  assert.equal(syllables('beautiful'), 3);
  assert.equal(syllables('the'), 1);
  assert.equal(guessLang(bohemian.plainLyrics), 'en-US');
  assert.equal(guessLang('Ich liebe dich und du liebst mich nicht, das ist die Wahrheit'), 'de-DE');
});

test('learns a slow ballad pace so held notes are not mistaken for pauses', () => {
  const tl = buildTimeline(parseLRC(bohemian.syncedLyrics), { duration: bohemian.duration, mode: 'line' });
  assert.ok(tl.pace > 0.3, `pace ${tl.pace}`);
  const early = tl.items.filter((i) => i.kind === 'gap' && i.type !== 'intro' && i.start < 40);
  assert.equal(early.length, 0, 'no false break during the opening verse');
  assert.ok(tl.items.some((i) => i.type === 'solo'), 'finds the long instrumental');
});
