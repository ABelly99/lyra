// LRCLIB + iTunes (artwork only). Both send CORS headers, so no proxy is needed.
import { normText } from './util.js';

const LRCLIB = 'https://lrclib.net/api';

async function getJSON(url, signal) {
  const r = await fetch(url, { signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.json();
}

export function quality(rec) {
  if (rec.instrumental) return 1;
  if (rec.hasWordSync) return 4;
  if (rec.syncedLyrics) return 3;
  if (rec.plainLyrics) return 2;
  return 0;
}

/** Search and group duplicates (same title + artist), best version first. */
export async function search(q, signal) {
  const list = (await getJSON(`${LRCLIB}/search?q=${encodeURIComponent(q)}`, signal)) || [];
  const groups = new Map();
  for (const rec of list) {
    const key = `${normText(rec.trackName || '')}|${normText(rec.artistName || '')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(rec);
  }
  return [...groups.values()].map((versions) => {
    versions.sort((a, b) => quality(b) - quality(a));
    return { best: versions[0], versions };
  });
}

export async function getById(id, signal) {
  return getJSON(`${LRCLIB}/get/${id}`, signal);
}

export async function versionsFor(rec, signal) {
  const url = `${LRCLIB}/search?track_name=${encodeURIComponent(rec.trackName)}&artist_name=${encodeURIComponent(rec.artistName)}`;
  const list = (await getJSON(url, signal)) || [];
  return list.sort((a, b) => quality(b) - quality(a) || Math.abs(a.duration - rec.duration) - Math.abs(b.duration - rec.duration));
}

function scoreCandidate(rec, artist, title, seconds) {
  const want = normText(rec.artistName);
  let s = 0;
  if (normText(artist).includes(want) || want.includes(normText(artist))) s += 3;
  if (normText(title).startsWith(normText(rec.trackName).slice(0, 12))) s += 2;
  if (rec.duration && seconds) s -= Math.min(3, Math.abs(seconds - rec.duration) / 5);
  return s;
}

// iTunes. Note: adding media=music makes iOS Safari get redirected to a musics:// app link.
async function itunesArt(rec, signal) {
  const term = `${rec.artistName} ${rec.trackName}`.slice(0, 120);
  const data = await getJSON(`https://itunes.apple.com/search?entity=song&limit=8&term=${encodeURIComponent(term)}`, signal);
  const best = (data?.results || [])
    .map((r) => ({ r, s: scoreCandidate(rec, r.artistName, r.trackName, r.trackTimeMillis / 1000) }))
    .sort((a, b) => b.s - a.s)[0];
  return best?.r.artworkUrl100 ? best.r.artworkUrl100.replace('100x100bb', '600x600bb') : null;
}

// Deezer has no CORS headers on its API, but supports JSONP; its image CDN does allow CORS.
function deezerArt(rec) {
  return new Promise((resolve) => {
    const cb = `__dz${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    const done = (v) => {
      delete window[cb];
      script.remove();
      resolve(v);
    };
    window[cb] = (data) => {
      const best = (data?.data || [])
        .map((r) => ({ r, s: scoreCandidate(rec, r.artist?.name || '', r.title || '', r.duration) }))
        .sort((a, b) => b.s - a.s)[0];
      done(best?.r.album?.cover_xl || best?.r.album?.cover_big || null);
    };
    script.onerror = () => done(null);
    setTimeout(() => window[cb] && done(null), 6000);
    const q = `artist:"${rec.artistName}" track:"${rec.trackName}"`;
    script.src = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5&output=jsonp&callback=${cb}`;
    document.head.append(script);
  });
}

/** Album artwork, matched on artist + title + duration. */
export async function findArtwork(rec, signal) {
  try {
    const url = await itunesArt(rec, signal);
    if (url) return url;
  } catch {
    /* rate-limited or blocked: try Deezer */
  }
  try {
    return await deezerArt(rec);
  } catch {
    return null;
  }
}
