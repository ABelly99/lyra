// Small shared helpers. Pure functions here are covered by tests/.

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function fmtTime(s) {
  if (!isFinite(s)) s = 0;
  const neg = s < 0;
  s = Math.abs(s);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${neg ? '-' : ''}${m}:${String(r).padStart(2, '0')}`;
}

export function fmtOffset(s) {
  const sign = s >= 0 ? '+' : '−';
  return `${sign}${Math.abs(s).toFixed(2)}s`;
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;

/** Rough syllable count; good enough to weight singing time. */
export function syllables(word) {
  const cjk = word.match(CJK);
  if (cjk) return cjk.length;
  const w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
  if (!w) return /[\p{L}\p{N}]/u.test(word) ? 1 : 0;
  if (w.length <= 3) return 1;
  const s = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = s.match(/[aeiouy]{1,3}/g);
  return Math.max(1, m ? m.length : 1);
}

/** Normalise a word for fuzzy matching against speech recognition. */
export function normWord(w) {
  return w
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function normText(t) {
  return t.split(/\s+/).map(normWord).filter(Boolean).join(' ');
}

/** Levenshtein distance, early exit above max. */
export function lev(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const c = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(c);
      if (c < rowMin) rowMin = c;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export function hashHue(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
}

const STOP = {
  'en-US': ['the', 'and', 'you', 'i', 'me', 'my', 'is', 'it', 'to', 'in', 'love', 'what', 'that', 'your', 'dont', 'im', 'oh', 'baby', 'we', 'be'],
  'de-DE': ['ich', 'und', 'die', 'der', 'das', 'nicht', 'du', 'mich', 'ist', 'ein', 'wir', 'mit', 'auf', 'dich', 'sie', 'es'],
  'es-ES': ['que', 'el', 'la', 'de', 'y', 'no', 'me', 'te', 'mi', 'tu', 'yo', 'en', 'los', 'por', 'amor', 'como', 'es'],
  'fr-FR': ['je', 'le', 'la', 'et', 'les', 'de', 'tu', 'pas', 'moi', 'toi', 'que', 'un', 'une', 'est', 'mon', 'dans'],
  'pt-BR': ['que', 'eu', 'você', 'voce', 'não', 'nao', 'de', 'e', 'o', 'a', 'me', 'meu', 'com', 'pra', 'amor'],
  'it-IT': ['che', 'il', 'di', 'e', 'non', 'mi', 'ti', 'la', 'io', 'sei', 'per', 'un', 'amore', 'sono'],
  'nl-NL': ['ik', 'je', 'de', 'het', 'een', 'en', 'niet', 'van', 'dat', 'mijn', 'wij', 'jij', 'is'],
};

/** Guess the BCP-47 language of a lyric so speech recognition listens for the right one. */
export function guessLang(text, fallback = 'en-US') {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja-JP';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko-KR';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru-RU';
  const words = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (words.length < 5) return fallback;
  let best = fallback;
  let bestScore = 0;
  for (const [lang, list] of Object.entries(STOP)) {
    const set = new Set(list);
    const score = words.filter((w) => set.has(w.normalize('NFC'))).length / words.length;
    if (score > bestScore) {
      bestScore = score;
      best = lang;
    }
  }
  return bestScore > 0.04 ? best : fallback;
}
