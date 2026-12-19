// Turns parsed lyrics into a presentation timeline:
// lines with per-word timing (real or estimated), interludes (intro / break / solo / outro),
// chorus tags, and a flat word list for mic matching.

import { clamp, normText, normWord, syllables } from './util.js';

export const GAP_MIN = 4.5; // seconds of silence before we show an interlude
export const SOLO_MIN = 11; // long mid-song gap → labelled instrumental with visualiser

/** Split a lyric line into display words, marking (background vocals). */
export function tokenize(texts) {
  let depth = 0;
  const out = [];
  for (const tok of texts) {
    const opens = (tok.match(/\(/g) || []).length;
    const closes = (tok.match(/\)/g) || []).length;
    const bg = depth > 0 || tok.startsWith('(');
    depth = Math.max(0, depth + opens - closes);
    const text = bg ? tok.replace(/[()]/g, '') : tok;
    if (!text) continue;
    out.push({ text, bg, sylls: Math.max(1, syllables(text)) });
  }
  return out;
}

/** Typical sung duration of a phrase, used when we only know where lines start. */
export function estPhraseDur(sylls, pace = 0.27) {
  return 0.45 + sylls * pace;
}

/**
 * Learn this song's singing pace (seconds per syllable) from how closely lines follow each other.
 * Ballads come out slow, rap fast, so pause detection adapts to the song.
 */
export function estimatePace(raw) {
  const rates = [];
  for (let i = 0; i + 1 < raw.length; i++) {
    const a = raw[i];
    const b = raw[i + 1];
    if (!a.text.trim() || !b.text.trim()) continue;
    const sylls = tokenize(a.text.split(/\s+/).filter(Boolean)).reduce((x, w) => x + w.sylls, 0);
    const d = b.time - a.time;
    if (sylls >= 3 && d > 0.5 && d < 15) rates.push((d - 0.3) / sylls);
  }
  if (rates.length < 4) return 0.27;
  rates.sort((x, y) => x - y);
  return clamp(rates[Math.floor(rates.length * 0.4)], 0.2, 0.55);
}

function spreadWords(words, start, end) {
  const weights = words.map((w) => w.sylls + 0.35);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let t = start;
  const span = Math.max(0.2, end - start);
  for (let i = 0; i < words.length; i++) {
    const d = (weights[i] / total) * span;
    words[i].start = t;
    words[i].end = t + d;
    t += d;
  }
}

/**
 * @param {{lines: Array}} parsed  output of a parser (time-sorted)
 * @param {{duration?: number, mode: 'word'|'line'|'estimated'|'user'}} opts
 */
export function buildTimeline(parsed, opts) {
  const duration = opts.duration > 0 ? opts.duration : 0;
  const raw = parsed.lines;
  const lines = [];
  let breakPending = false;
  const pace = estimatePace(raw);

  for (let r = 0; r < raw.length; r++) {
    const l = raw[r];
    if (!l.text || !l.text.trim()) {
      breakPending = true;
      continue;
    }
    // Next timestamped entry (blank or not) bounds this line.
    const nextRaw = raw[r + 1];
    const nextT = nextRaw ? nextRaw.time : duration || l.time + 8;
    const nextIsBreak = nextRaw && !nextRaw.text.trim();

    let words;
    let end;
    if (l.words && l.words.length) {
      words = tokenize(l.words.map((w) => w.text));
      // map timing onto tokens (tokenize can drop pure "(" tokens; keep alignment by text order)
      const timed = l.words.filter((w) => w.text.replace(/[()]/g, ''));
      words.forEach((w, i) => {
        w.start = timed[i] ? timed[i].time : l.time;
      });
      end = l.end ?? Math.min(nextT, words[words.length - 1].start + 1.2);
      for (let i = 0; i < words.length; i++) {
        const nextStart = i + 1 < words.length ? words[i + 1].start : end;
        const cap = 0.4 + words[i].sylls * 0.45;
        words[i].end = Math.max(words[i].start + 0.08, Math.min(nextStart, words[i].start + cap, end));
      }
      end = Math.max(end, words[words.length - 1].end);
    } else {
      words = tokenize(l.text.split(/\s+/).filter(Boolean));
      const sylls = words.reduce((a, w) => a + w.sylls, 0);
      const est = estPhraseDur(sylls, pace);
      const avail = Math.max(0.3, nextT - l.time);
      if (nextIsBreak) end = l.time + Math.min(avail, est * 2.4);
      else end = l.time + (avail <= est * 1.6 + 1.2 ? avail - 0.05 : est * 1.3);
      spreadWords(words, l.time, end);
    }

    lines.push({
      kind: 'line',
      start: l.time,
      end,
      text: words.map((w) => w.text).join(' '),
      words,
      breakBefore: breakPending,
      onlyBg: words.every((w) => w.bg),
    });
    breakPending = false;
  }

  // Overlap fix: a line never ends after the next one starts (except tiny overlaps).
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].end > lines[i + 1].start + 0.05) {
      lines[i].end = Math.max(lines[i].start + 0.2, lines[i + 1].start);
      for (const w of lines[i].words) w.end = Math.min(w.end, lines[i].end);
    }
  }

  const songEnd = Math.max(duration, lines.length ? lines[lines.length - 1].end + 2 : 0);

  // Interludes
  const items = [];
  if (lines.length && lines[0].start >= 4) {
    items.push({ kind: 'gap', type: 'intro', start: 0, end: lines[0].start - 0.35 });
  }
  lines.forEach((line, i) => {
    line.i = i;
    items.push(line);
    const next = lines[i + 1];
    if (next) {
      const gap = next.start - line.end;
      if (gap >= GAP_MIN) {
        items.push({
          kind: 'gap',
          type: gap >= SOLO_MIN ? 'solo' : 'break',
          start: line.end + 0.15,
          end: next.start - 0.35,
        });
      }
    } else if (songEnd - line.end >= 6) {
      items.push({ kind: 'gap', type: 'outro', start: line.end + 0.3, end: songEnd });
    }
  });
  if (!lines.length && songEnd > 0) items.push({ kind: 'gap', type: 'solo', start: 0, end: songEnd, whole: true });

  // Chorus detection: stanzas that repeat verbatim.
  const stanzas = [];
  let cur = [];
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    const split = !prev || l.breakBefore || l.start - prev.end > 2.5;
    if (split && cur.length) {
      stanzas.push(cur);
      cur = [];
    }
    cur.push(l);
  });
  if (cur.length) stanzas.push(cur);
  const counts = new Map();
  const keyOf = (s) => s.map((l) => normText(l.text)).join('/');
  for (const s of stanzas) if (s.length >= 2) counts.set(keyOf(s), (counts.get(keyOf(s)) || 0) + 1);
  for (const s of stanzas) {
    if (s.length >= 2 && counts.get(keyOf(s)) >= 2) s[0].tag = 'Chorus';
    s[0].stanzaStart = true;
  }

  items.forEach((it, idx) => (it.idx = idx));

  const flat = [];
  for (const l of lines) {
    for (const w of l.words) {
      const n = normWord(w.text);
      if (n) flat.push({ n, start: w.start, end: w.end, line: l.i });
    }
  }

  return { items, lines, flat, duration: songEnd, mode: opts.mode, pace };
}

/**
 * Plain lyrics → estimated timing. Lines are spread over the song by syllable weight,
 * leaving room for an intro, outro, and breaths between stanzas.
 */
export function estimateFromPlain(rows, duration) {
  const D = duration > 20 ? duration : 210;
  const intro = clamp(D * 0.06, 3, 16);
  const outro = clamp(D * 0.07, 4, 18);
  const entries = [];
  let brk = false;
  for (const t of rows) {
    if (!t) {
      brk = entries.length > 0;
      continue;
    }
    const sylls = tokenize(t.split(/\s+/)).reduce((a, w) => a + w.sylls, 0);
    entries.push({ text: t, sylls, brk });
    brk = false;
  }
  const BREAK_W = 7;
  const total = entries.reduce((a, e) => a + e.sylls + 1.6 + (e.brk ? BREAK_W : 0), 0) || 1;
  const scale = clamp((D - intro - outro) / total, 0.16, 0.6);
  let t = intro;
  const lines = [];
  for (const e of entries) {
    if (e.brk) {
      lines.push({ time: Math.max(0, t - BREAK_W * scale * 0.7), text: '' });
      t += BREAK_W * scale;
    }
    lines.push({ time: t, text: e.text });
    t += (e.sylls + 1.6) * scale;
  }
  return { lines, meta: {} };
}

/** Index of the item that should be in focus at time t. */
export function focusAt(tl, t) {
  const { items } = tl;
  let lo = 0;
  let hi = items.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (ans < 0) return 0;
  const it = items[ans];
  // A gap that has ended hands focus back to the previous line until the next one starts.
  if (it.kind === 'gap' && t > it.end && ans > 0 && items[ans + 1]) return ans;
  return ans;
}

/** Is someone singing at time t? (used for mic energy correlation) */
export function vocalAt(tl, t) {
  const L = tl.lines;
  let lo = 0;
  let hi = L.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (L[mid].start <= t) {
      if (t <= L[mid].end) return 1;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return 0;
}
