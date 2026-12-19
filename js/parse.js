// Parsers for the lyric formats LRCLIB serves.
// Every parser returns { lines: [{ time, text, end?, words?: [{ text, time }] }], meta }.
// Lines with empty text are kept: they mark the end of a vocal phrase (a break).

const TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g;

function toSec(m, s) {
  return parseInt(m, 10) * 60 + parseFloat(s.replace(':', '.'));
}

/** Standard LRC, including multi-timestamp lines, [offset:], and enhanced <mm:ss.xx> word tags. */
export function parseLRC(text) {
  const lines = [];
  let offset = 0;
  const meta = {};
  for (const raw of text.split(/\r?\n/)) {
    const metaM = raw.match(/^\[(ar|ti|al|by|length|offset|re|ve):(.*)\]\s*$/i);
    if (metaM) {
      const k = metaM[1].toLowerCase();
      meta[k] = metaM[2].trim();
      if (k === 'offset') offset = (parseInt(metaM[2], 10) || 0) / 1000;
      continue;
    }
    const times = [];
    TAG.lastIndex = 0;
    let m;
    let last = 0;
    while ((m = TAG.exec(raw)) && m.index === last) {
      times.push(toSec(m[1], m[2]));
      last = TAG.lastIndex;
    }
    if (!times.length) continue;
    let body = raw.slice(last);
    let words;
    if (WORD_TAG.test(body)) {
      WORD_TAG.lastIndex = 0;
      words = [];
      const parts = body.split(WORD_TAG); // [pre, m, s, text, m, s, text...]
      for (let i = 1; i + 2 < parts.length; i += 3) {
        const t = toSec(parts[i], parts[i + 1]);
        const w = parts[i + 2];
        if (w.trim()) words.push({ text: w.trim(), time: t });
      }
      body = words.map((w) => w.text).join(' ');
    }
    for (const t of times) {
      lines.push({
        time: Math.max(0, t - offset),
        text: body.trim(),
        words: words?.map((w) => ({ ...w, time: Math.max(0, w.time - offset + (t - times[0])) })),
      });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return { lines, meta };
}

function yamlScalar(v) {
  v = v.trim();
  if (v === '' || v === '~' || v === 'null') return '';
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v;
}

/**
 * LRCLIB "lyricsfile": a small YAML document with line and (sometimes) word timing.
 * Only the subset LRCLIB emits is supported; returns null when it doesn't look right.
 */
export function parseLyricsfile(yaml) {
  if (!yaml || !/^lines:/m.test(yaml)) return null;
  const out = [];
  const meta = {};
  let section = '';
  let line = null;
  let word = null;
  for (const raw of yaml.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const top = raw.match(/^(\w+):\s*(.*)$/);
    if (top) {
      section = top[1];
      continue;
    }
    if (section === 'metadata') {
      const m = raw.match(/^\s+(\w+):\s*(.*)$/);
      if (m) meta[m[1]] = yamlScalar(m[2]);
      continue;
    }
    if (section !== 'lines') continue;
    const m = raw.match(/^(\s*)(- )?(\w+):\s?(.*)$/);
    if (!m) continue;
    const indent = m[1].length + (m[2] ? 2 : 0);
    const key = m[3];
    const val = m[4];
    if (indent <= 2) {
      if (m[2]) {
        line = { text: '', time: 0 };
        out.push(line);
        word = null;
      }
      if (!line) continue;
      if (key === 'text') line.text = String(yamlScalar(val));
      else if (key === 'start_ms') line.time = Number(val) / 1000;
      else if (key === 'end_ms') line.end = Number(val) / 1000;
      else if (key === 'words') line.words = [];
    } else if (line?.words) {
      if (m[2]) {
        word = { text: '', time: 0 };
        line.words.push(word);
      }
      if (!word) continue;
      if (key === 'text') word.text = String(yamlScalar(val));
      else if (key === 'start_ms') word.time = Number(val) / 1000;
      else if (key === 'end_ms') word.end = Number(val) / 1000;
    }
  }
  if (!out.length) return null;
  for (const l of out) {
    if (l.words) {
      l.words = l.words.filter((w) => w.text.trim()).map((w) => ({ ...w, text: w.text.trim() }));
      if (!l.words.length) delete l.words;
    }
  }
  out.sort((a, b) => a.time - b.time);
  return { lines: out, meta };
}

/** Plain lyrics: returns rows with blank rows preserved as stanza breaks. */
export function parsePlain(text) {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((t) => t.trim());
}

/** Serialise lines back to LRC (used for tap-sync exports). */
export function toLRC(lines, meta = {}) {
  const ts = (t) => {
    const m = Math.floor(t / 60);
    const s = (t % 60).toFixed(2).padStart(5, '0');
    return `[${String(m).padStart(2, '0')}:${s}]`;
  };
  const head = [];
  if (meta.ti) head.push(`[ti:${meta.ti}]`);
  if (meta.ar) head.push(`[ar:${meta.ar}]`);
  if (meta.al) head.push(`[al:${meta.al}]`);
  head.push('[by:Lyra tap-sync]');
  return [...head, ...lines.map((l) => ts(l.time) + l.text)].join('\n');
}
