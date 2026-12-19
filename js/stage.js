// The lyric stage: builds the DOM for a timeline and animates it every frame.
// - Each item rides its own spring toward the scroll target, delayed by its distance
//   from the focus line, which gives the cascading "wave" when lines advance.
// - Active words fill continuously; long held words split into letters that glow and lift.
// - Interludes breathe and count down; solos get a bar visualiser (live from the mic if on).

import { clamp, el, fmtTime } from './util.js';

const K = 150; // spring stiffness
const C = 22; // spring damping
const CASCADE = 0.038; // s delay per item of distance
const HOLD_MIN = 1.1; // s: a word held this long gets letter animation

export class Stage {
  constructor(root, { onLineTap, onManual }) {
    this.root = root;
    this.inner = root.firstElementChild;
    this.onLineTap = onLineTap;
    this.onManual = onManual;
    this.tl = null;
    this.nodes = [];
    this.focus = -1;
    this.manual = false;
    this.manualY = 0;
    this.lastTouch = 0;
    this.bands = null; // () => Float32Array | null
    this.energy = () => 0;
    this.opts = { wordAnim: true, effects: true };
    this._bindGestures();
    new ResizeObserver(() => this.measure()).observe(root);
  }

  load(tl, opts = {}) {
    Object.assign(this.opts, opts);
    this.tl = tl;
    this.inner.replaceChildren();
    this.nodes = [];
    this.focus = -1;
    this.root.classList.toggle('est', tl.mode === 'estimated');
    for (const it of tl.items) {
      const node = it.kind === 'line' ? this._lineNode(it) : this._gapNode(it);
      node.dataset.idx = it.idx;
      this.inner.append(node);
      this.nodes.push({ it, node, y: 0, v: 0, target: 0, pending: null, lastY: NaN, words: node._words || [], state: '' });
    }
    this.inner.append(el('div', { class: 'stage-end', 'aria-hidden': 'true' }));
    this.measure();
    this._snap = true;
  }

  _lineNode(line) {
    const cls = ['line'];
    if (line.onlyBg) cls.push('only-bg');
    if (line.stanzaStart && line.i > 0) cls.push('stanza');
    const node = el('div', { class: cls.join(' '), role: 'button', tabindex: '-1', 'aria-label': `Jump to: ${line.text}` });
    if (line.tag) node.append(el('span', { class: 'tag', text: line.tag }));
    const words = [];
    const body = el('span', { class: 'words' });
    line.words.forEach((w, i) => {
      const held = w.end - w.start >= HOLD_MIN && w.text.length > 1 && line.words.length > 0;
      const span = el('span', { class: `w${w.bg ? ' bg' : ''}${held ? ' held' : ''}` });
      let chars = null;
      if (held) {
        chars = [...w.text].map((ch) => el('span', { class: 'ch', text: ch }));
        span.append(...chars);
      } else span.textContent = w.text;
      body.append(span);
      if (i < line.words.length - 1) body.append(' ');
      words.push({ w, span, chars, p: -1 });
    });
    node.append(body);
    node._words = words;
    return node;
  }

  _gapNode(gap) {
    const node = el('div', { class: `gap ${gap.type}`, 'aria-hidden': 'true' });
    const dots = el('div', { class: 'dots' }, el('i'), el('i'), el('i'));
    node.append(dots);
    node._dots = dots;
    if (gap.type === 'solo') {
      const canvas = el('canvas', { class: 'viz' });
      const label = el('div', { class: 'glabel', text: 'Instrumental' });
      node.append(canvas, label);
      node._canvas = canvas;
      node._label = label;
    }
    return node;
  }

  measure() {
    if (!this.nodes.length) return;
    const h = this.root.clientHeight;
    this.anchor = h * 0.3;
    // Read layout without transforms affecting offsetTop (transforms don't change offsetTop).
    for (const n of this.nodes) {
      n.top = n.node.offsetTop;
      n.h = n.node.offsetHeight;
    }
    this.maxScroll = Math.max(0, this.inner.scrollHeight - h * 0.5);
    for (const n of this.nodes) {
      if (n.it.kind === 'gap' && n.node._canvas) {
        const c = n.node._canvas;
        const dpr = Math.min(2, devicePixelRatio || 1);
        c.width = Math.round(c.clientWidth * dpr);
        c.height = Math.round(c.clientHeight * dpr);
      }
    }
    this._snap = true;
  }

  /** Scroll target for the current focus item. */
  _targetScroll() {
    const n = this.nodes[this.focus];
    if (!n) return 0;
    const centerGap = n.it.kind === 'gap' ? n.h * 0.15 : 0;
    return n.top - this.anchor + centerGap;
  }

  setFocus(idx, now) {
    if (idx === this.focus) return;
    const prev = this.focus;
    this.focus = idx;
    const S = this._targetScroll();
    const forward = idx >= prev;
    this.nodes.forEach((n, i) => {
      // Lines ahead of the motion move first: classic cascade.
      const dist = forward ? Math.max(0, i - idx + 1) : Math.max(0, idx - i + 1);
      const delay = this.opts.effects && !this._snap ? Math.min(dist, 10) * CASCADE : 0;
      n.pending = { S, at: now + delay };
    });
    this._applyStates();
  }

  _applyStates() {
    const f = this.focus;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const d = i - f;
      let state = d === 0 ? 'active' : d < 0 ? 'past' : 'future';
      if (n.it.kind === 'gap' && d !== 0) state += ' idle';
      if (n.state !== state) {
        n.node.className = n.node.className.replace(/\b(active|past|future|idle)\b/g, '').trim() + ' ' + state;
        n.state = state;
        if (d !== 0 && n.it.kind === 'line') this._resetWords(n);
        if (d !== 0 && n.node._label) n.node._label.textContent = 'Instrumental';
      }
      n.node.classList.toggle('near', Math.abs(d) <= 8);
      const blur = this.opts.effects && !this.manual ? clamp((Math.abs(d) - 1) * 0.55, 0, 2.2) : 0;
      const b = blur.toFixed(1);
      if (n.blur !== b) {
        n.node.style.filter = blur ? `blur(${b}px)` : '';
        n.blur = b;
      }
    }
  }

  _resetWords(n) {
    for (const wd of n.words) {
      if (wd.p === -1) continue;
      wd.p = -1; // forces a fresh render if this line becomes active again
      wd.span.style.removeProperty('--p');
      wd.span.classList.remove('on');
      wd.span.style.removeProperty('--glow');
      if (wd.chars) for (const c of wd.chars) c.style.removeProperty('--p'), c.style.removeProperty('--lift');
    }
  }

  frame(t, dt, nowSec) {
    if (!this.tl) return;
    // Springs
    const manual = this.manual;
    const step = Math.min(dt, 1 / 20);
    for (const n of this.nodes) {
      if (n.pending && nowSec >= n.pending.at) {
        n.target = n.pending.S;
        n.pending = null;
      }
      const target = manual ? this.manualY : n.target;
      if (this._snap) {
        n.y = target;
        n.v = 0;
      } else {
        // semi-implicit Euler, sub-stepped for stability
        const sub = Math.ceil(step / (1 / 120));
        const h = step / sub;
        for (let s = 0; s < sub; s++) {
          const a = -K * (n.y - target) - C * n.v;
          n.v += a * h;
          n.y += n.v * h;
        }
        if (Math.abs(n.y - target) < 0.05 && Math.abs(n.v) < 0.05) {
          n.y = target;
          n.v = 0;
        }
      }
      if (Math.abs(n.y - n.lastY) > 0.04 || Number.isNaN(n.lastY)) {
        n.node.style.transform = `translate3d(0, ${(-n.y).toFixed(2)}px, 0)`;
        n.lastY = n.y;
      }
    }
    this._snap = false;

    const f = this.nodes[this.focus];
    if (!f) return;
    if (f.it.kind === 'line') this._animateLine(f, t);
    else this._animateGap(f, t);
    // Anticipation: the gap ahead fades its dots in during the last second of the line
  }

  _animateLine(n, t) {
    const wordAnim = this.opts.wordAnim;
    for (const wd of n.words) {
      const { w } = wd;
      let p = wordAnim ? clamp((t - w.start) / Math.max(0.05, w.end - w.start), 0, 1) : t >= n.it.start ? 1 : 0;
      if (Math.abs(p - wd.p) < 0.004 && p !== 1 && p !== 0) continue;
      if (p === wd.p) continue;
      wd.p = p;
      wd.span.style.setProperty('--p', p.toFixed(3));
      wd.span.classList.toggle('on', p > 0);
      if (wd.chars) {
        const L = wd.chars.length;
        wd.chars.forEach((c, i) => {
          const cp = clamp(p * L - i, 0, 1);
          c.style.setProperty('--p', cp.toFixed(3));
          // a lift wave that travels across the letters while the note is held
          const lift = Math.sin(clamp(p * L - i + 0.5, 0, 2) * Math.PI * 0.5) * (p < 1 ? 1 : 0.6);
          c.style.setProperty('--lift', lift.toFixed(3));
        });
        wd.span.style.setProperty('--glow', (Math.sin(p * Math.PI) * 0.6 + p * 0.4).toFixed(3));
      }
    }
  }

  _animateGap(n, t) {
    const { it, node } = n;
    const span = Math.max(0.1, it.end - it.start);
    const p = clamp((t - it.start) / span, 0, 1);
    const dots = node._dots;
    const remain = it.end - t;
    const e = this.energy();
    // Breathing: slow sine, pushed by live energy when the mic is on.
    const breath = this.opts.effects ? 1 + 0.06 * Math.sin(t * Math.PI * 0.85) + e * 0.14 : 1;
    // Pop away right before vocals return
    const out = remain < 0.45 ? clamp(remain / 0.45, 0, 1) : 1;
    const pre = clamp((t - it.start) / 0.35, 0, 1);
    const scale = breath * (0.6 + 0.4 * pre) * (out < 1 ? 0.6 + 0.4 * out : 1);
    dots.style.transform = `scale(${scale.toFixed(3)})`;
    dots.style.opacity = (pre * out).toFixed(3);
    const kids = dots.children;
    for (let k = 0; k < 3; k++) {
      const fill = clamp(p * 3 - k, 0, 1);
      kids[k].style.setProperty('--f', fill.toFixed(3));
    }
    if (node._label) {
      const label = it.whole ? 'Instrumental' : `Instrumental · ${fmtTime(Math.max(0, remain))}`;
      if (node._label.textContent !== label) node._label.textContent = label;
      this._drawViz(node._canvas, t, out * pre);
    }
  }

  _drawViz(c, t, alpha) {
    const ctx = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    if (!W || !H) return;
    ctx.clearRect(0, 0, W, H);
    const N = 28;
    const live = this.bands && this.bands();
    const gap = W / N;
    const bw = gap * 0.46;
    ctx.fillStyle = getComputedStyle(this.root).getPropertyValue('--c-text').trim() || '#f6f1e7';
    ctx.globalAlpha = 0.85 * alpha;
    for (let i = 0; i < N; i++) {
      let v;
      if (live) v = live[i];
      else {
        // procedural: two drifting sines and a slow swell, mirrored from the centre
        const k = Math.abs(i - (N - 1) / 2) / (N / 2);
        v = 0.28 + 0.32 * (1 - k) + 0.22 * Math.sin(t * 3.1 + i * 0.7) * Math.sin(t * 1.3 + i * 0.31) + 0.1 * Math.sin(t * 7 + i * 2.1);
      }
      v = clamp(v, 0.04, 1);
      const bh = Math.max(bw, v * H * 0.9);
      const x = i * gap + (gap - bw) / 2;
      const y = (H - bh) / 2;
      const r = bw / 2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, bw, bh, r) : ctx.rect(x, y, bw, bh);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ----- gestures: drag to browse, tap a line to jump -----
  _bindGestures() {
    let startY = 0;
    let startScroll = 0;
    let moved = 0;
    let t0 = 0;
    const begin = (y) => {
      startY = y;
      moved = 0;
      t0 = performance.now();
      const n = this.nodes[this.focus];
      startScroll = this.manual ? this.manualY : n ? n.y : 0;
    };
    const move = (y) => {
      const dy = y - startY;
      moved = Math.max(moved, Math.abs(dy));
      if (moved > 8) {
        if (!this.manual) {
          this.manual = true;
          this._applyStates();
          this.onManual?.(true);
        }
        this.manualY = clamp(startScroll - dy, -this.anchor, this.maxScroll);
        this.lastTouch = performance.now();
      }
    };
    this.root.addEventListener('touchstart', (e) => begin(e.touches[0].clientY), { passive: true });
    this.root.addEventListener('touchmove', (e) => move(e.touches[0].clientY), { passive: true });
    this.root.addEventListener('touchend', () => (this.lastTouch = performance.now()), { passive: true });
    this.root.addEventListener(
      'wheel',
      (e) => {
        if (!this.manual) {
          this.manual = true;
          const n = this.nodes[this.focus];
          this.manualY = n ? n.y : 0;
          this._applyStates();
          this.onManual?.(true);
        }
        this.manualY = clamp(this.manualY + e.deltaY, -this.anchor, this.maxScroll);
        this.lastTouch = performance.now();
      },
      { passive: true },
    );
    this.root.addEventListener('click', (e) => {
      if (moved > 8 && performance.now() - t0 < 1500) return;
      const line = e.target.closest('.line');
      if (!line) return;
      const it = this.tl.items[+line.dataset.idx];
      this.onLineTap?.(it);
      this.resume();
    });
  }

  /** Called each frame by the app: leave manual mode after a few idle seconds. */
  tickManual(nowMs) {
    if (this.manual && nowMs - this.lastTouch > 3000) this.resume();
  }

  resume() {
    if (!this.manual) return;
    this.manual = false;
    const S = this._targetScroll();
    const now = performance.now() / 1000;
    // cascade back from wherever the reader was
    this.nodes.forEach((n, i) => {
      n.target = this.manualY;
      n.pending = { S, at: now + (this.opts.effects ? Math.min(Math.abs(i - this.focus), 10) * CASCADE * 0.6 : 0) };
    });
    this._applyStates();
    this.onManual?.(false);
  }
}
