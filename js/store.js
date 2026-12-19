// localStorage-backed settings and per-song memory.

const K = 'lyra.';
const read = (k, d) => {
  try {
    const v = localStorage.getItem(K + k);
    return v == null ? d : JSON.parse(v);
  } catch {
    return d;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(K + k, JSON.stringify(v));
  } catch {
    /* storage full or blocked: settings simply won't persist */
  }
};

const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const DEFAULTS = {
  outputDelay: 0, // s: Bluetooth / AirPlay latency. Lyrics are delayed by this much.
  reaction: 0.18, // s: how late a human tap typically is
  micLatency: 0.7, // s: speech recogniser delay
  lead: 0.06, // s: show highlights a hair early so they feel on the beat
  autoSync: true,
  wordAnim: true,
  effects: !reduce,
  keepAwake: true,
};

export const settings = { ...DEFAULTS, ...read('settings', {}) };
export function saveSettings() {
  write('settings', settings);
}

export function userSync(id) {
  return read(`sync.${id}`, null);
}
export function setUserSync(id, lrc) {
  write(`sync.${id}`, lrc);
}
export function clearUserSync(id) {
  localStorage.removeItem(K + `sync.${id}`);
}

export function cacheRecord(rec) {
  write(`rec.${rec.id}`, rec);
}
export function cachedRecord(id) {
  return read(`rec.${id}`, null);
}

export function recents() {
  return read('recent', []);
}
export function pushRecent(rec, art) {
  const list = recents().filter((r) => r.id !== rec.id);
  list.unshift({ id: rec.id, trackName: rec.trackName, artistName: rec.artistName, duration: rec.duration, art: art || null });
  write('recent', list.slice(0, 12));
}
export function setRecentArt(id, art) {
  const list = recents();
  const r = list.find((x) => x.id === id);
  if (r) {
    r.art = art;
    write('recent', list);
  }
}
