// Pull a small, dark-enough palette out of album artwork for the stage lighting.
import { hashHue } from './util.js';

function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

const css = ([h, s, l]) => `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;

/** Fallback palette from the song title so every song still gets its own light. */
export function paletteFromString(str) {
  const h = hashHue(str);
  return [css([h, 0.55, 0.34]), css([(h + 40) % 360, 0.6, 0.28]), css([(h + 320) % 360, 0.5, 0.22])];
}

export function paletteFromImage(img) {
  const c = document.createElement('canvas');
  const N = 40;
  c.width = c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, N, N);
  const { data } = ctx.getImageData(0, 0, N, N);
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = toHsl(data[i], data[i + 1], data[i + 2]);
    if (l < 0.06 || l > 0.96) continue;
    const key = s < 0.12 ? `g${Math.round(l * 4)}` : `${Math.round(h / 24)}`;
    const b = buckets.get(key) || { n: 0, h: 0, s: 0, l: 0, sx: 0, sy: 0 };
    b.n++;
    b.sx += Math.cos((h * Math.PI) / 180);
    b.sy += Math.sin((h * Math.PI) / 180);
    b.s += s;
    b.l += l;
    buckets.set(key, b);
  }
  const cands = [...buckets.values()]
    .map((b) => {
      const h = ((Math.atan2(b.sy, b.sx) * 180) / Math.PI + 360) % 360;
      const s = b.s / b.n;
      const l = b.l / b.n;
      return { hsl: [h, s, l], score: b.n * (0.35 + s) };
    })
    .sort((a, b) => b.score - a.score);
  if (!cands.length) return null;
  const picked = [];
  for (const c of cands) {
    if (picked.every((p) => Math.min(Math.abs(p[0] - c.hsl[0]), 360 - Math.abs(p[0] - c.hsl[0])) > 22 || Math.abs(p[1] - c.hsl[1]) > 0.35)) picked.push(c.hsl);
    if (picked.length === 3) break;
  }
  while (picked.length < 3) picked.push([(picked[0][0] + 30 * picked.length) % 360, picked[0][1], picked[0][2] * 0.8]);
  // Keep it a stage: rich but dark enough for paper-white text.
  return picked.map(([h, s, l], i) => css([h, Math.min(0.85, s * 1.15 + 0.05), Math.min(0.42 - i * 0.05, Math.max(0.16, l * 0.75))]));
}

export function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}
