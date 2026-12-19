// Fuzzy, order-aware matching of recognised speech against the lyric word list.
// Smith–Waterman local alignment: query tokens (most recent words heard) vs. every lyric word.

import { lev, normWord } from './util.js';

const MISMATCH = -1.2;
const GAP = -0.9;

function weight(w) {
  return 1 + Math.min(w.length, 7) / 3.5; // long words are stronger evidence than "I" or "the"
}

function sim(q, l) {
  if (q === l) return weight(q);
  if (q.length >= 4 && l.length >= 4) {
    const d = lev(q, l, 2);
    if (d <= (q.length >= 7 ? 2 : 1)) return weight(q) * 0.6;
    if ((q.startsWith(l) || l.startsWith(q)) && Math.min(q.length, l.length) >= 4) return weight(q) * 0.5;
  }
  return MISMATCH;
}

/**
 * @param {string} transcript      recognised text
 * @param {Array<{n:string,start:number,end:number}>} flat  lyric words
 * @param {{now?: number, near?: boolean, maxTokens?: number}} opts
 * @returns {null | {j:number, raw:number, adj:number, second:number, matched:number}}
 */
export function matchTranscript(transcript, flat, opts = {}) {
  const q = transcript.split(/\s+/).map(normWord).filter(Boolean).slice(-(opts.maxTokens || 9));
  const Q = q.length;
  const W = flat.length;
  if (Q < 2 || !W) return null;

  let prev = new Float32Array(W + 1);
  let prevM = new Uint8Array(W + 1); // matched-word count along best path
  const endScore = new Float32Array(W + 1).fill(-Infinity);
  const endMatched = new Uint8Array(W + 1);

  for (let i = 1; i <= Q; i++) {
    const cur = new Float32Array(W + 1);
    const curM = new Uint8Array(W + 1);
    const tail = (Q - i) * 0.8; // unmatched recent words make the match less trustworthy
    for (let j = 1; j <= W; j++) {
      const s = sim(q[i - 1], flat[j - 1].n);
      const diag = prev[j - 1] + s;
      const up = prev[j] + GAP;
      const left = cur[j - 1] + GAP;
      let best = 0;
      let m = 0;
      if (diag > best) {
        best = diag;
        m = prevM[j - 1] + (s > 0 ? 1 : 0);
      }
      if (up > best) {
        best = up;
        m = prevM[j];
      }
      if (left > best) {
        best = left;
        m = curM[j - 1];
      }
      cur[j] = best;
      curM[j] = m;
      // Only alignments that end on a real match count as a position.
      if (s > 0 && best - tail > endScore[j]) {
        endScore[j] = best - tail;
        endMatched[j] = m;
      }
    }
    prev = cur;
    prevM = curM;
  }

  let bestJ = -1;
  let bestAdj = -Infinity;
  for (let j = 1; j <= W; j++) {
    const raw = endScore[j];
    if (raw <= 0) continue;
    const dt = opts.now == null ? 0 : Math.abs(flat[j - 1].start - opts.now);
    const adj = raw - (opts.near ? Math.min(4, dt / 15) : 0);
    if (adj > bestAdj) {
      bestAdj = adj;
      bestJ = j;
    }
  }
  if (bestJ < 0) return null;
  const bestT = flat[bestJ - 1].start;
  let second = 0;
  for (let j = 1; j <= W; j++) {
    if (Math.abs(flat[j - 1].start - bestT) > 4 && endScore[j] > second) second = endScore[j];
  }
  return { j: bestJ - 1, raw: endScore[bestJ], adj: bestAdj, second, matched: endMatched[bestJ] };
}
