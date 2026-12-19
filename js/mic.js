// Mic sync. Three signals, from strongest to weakest:
// 1. Speech recognition → fuzzy-match sung words to the lyrics → exact position.
// 2. Music onset → auto-start the clock when the song begins.
// 3. Vocal-band energy vs. the timeline's sung/silent pattern → small drift corrections.
// It also feeds live spectrum bands to the solo visualiser.

import { matchTranscript } from './match.js';
import { vocalAt } from './timeline.js';
import { clamp } from './util.js';

const BANDS = 28;

export class MicSync {
  /**
   * @param {object} app  { timeline(), displayTime(), running(), start(t), correct(d, how), status(msg, tone), settings, lang() }
   */
  constructor(app) {
    this.app = app;
    this.enabled = false;
    this.bands = new Float32Array(BANDS);
    this.energy = 0;
    this.hasLive = false;
    this.history = [];
    this.lastFix = 0;
    this.lastJ = -1;
    this.pending = null;
    this.SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  get speechSupported() {
    return !!this.SR;
  }

  async enable() {
    if (this.enabled) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.app.status('This browser can’t use the microphone.', 'warn');
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      this.app.status('Microphone access was blocked. Allow it in your browser settings.', 'warn');
      return false;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    await this.ctx.resume().catch(() => {});
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.5;
    src.connect(this.analyser);
    this.freq = new Float32Array(this.analyser.frequencyBinCount);
    this.enabled = true;
    this.hasLive = true;
    this.floor = null;
    this.calib = [];
    this.loud = 0;
    this.armed = !this.app.running();
    this.hiddenWhileArmed = false;
    this.history = [];
    this.lastJ = -1;
    this.pending = null;
    this.timer = setInterval(() => this._tick(), 50);
    this._visHandler = () => {
      if (document.hidden && this.armed) this.hiddenWhileArmed = true;
    };
    document.addEventListener('visibilitychange', this._visHandler);
    this._startSpeech();
    this.app.status(this.armed ? 'Listening. Play the song.' : 'Listening for the lyrics…', 'live');
    return true;
  }

  disable() {
    this.enabled = false;
    this.hasLive = false;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this._visHandler);
    try {
      this.rec?.abort();
    } catch {
      /* already stopped */
    }
    this.rec = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.energy = 0;
    this.bands.fill(0);
  }

  /** Forget energy history (after a seek or a big jump). */
  resetHistory() {
    this.history = [];
    this.lastJ = -1;
    this.pending = null;
  }

  arm() {
    this.armed = true;
    this.hiddenWhileArmed = false;
    this.floor = null;
    this.calib = [];
  }

  // ---------- energy ----------
  _tick() {
    const a = this.analyser;
    a.getFloatFrequencyData(this.freq);
    const binHz = this.ctx.sampleRate / a.fftSize;
    let total = 0;
    let vocal = 0;
    let low = 0;
    const f = this.freq;
    const lo = Math.floor(50 / binHz);
    const hi = Math.min(f.length - 1, Math.ceil(9000 / binHz));
    for (let i = lo; i <= hi; i++) {
      const p = Math.pow(10, f[i] / 10);
      total += p;
      const hz = i * binHz;
      if (hz >= 300 && hz <= 3400) vocal += p;
      else if (hz < 250) low += p;
    }
    const level = 10 * Math.log10(total + 1e-12);

    // Bands for the visualiser (log-spaced 60 Hz … 8 kHz).
    for (let b = 0; b < BANDS; b++) {
      const f0 = 60 * Math.pow(8000 / 60, b / BANDS);
      const f1 = 60 * Math.pow(8000 / 60, (b + 1) / BANDS);
      const i0 = Math.max(1, Math.floor(f0 / binHz));
      const i1 = Math.max(i0, Math.floor(f1 / binHz));
      let s = 0;
      for (let i = i0; i <= i1; i++) s += f[i];
      const db = s / (i1 - i0 + 1);
      const v = clamp((db + 95) / 60, 0, 1);
      const prev = this.bands[b];
      this.bands[b] = v > prev ? prev + (v - prev) * 0.6 : prev + (v - prev) * 0.18;
    }

    // Noise floor: calibrate briefly, then let it drift up slowly.
    if (this.floor == null) {
      this.calib.push(level);
      if (this.calib.length >= 16) {
        const s = [...this.calib].sort((x, y) => x - y);
        this.floor = s[Math.floor(s.length * 0.5)];
      }
      return;
    }
    if (level < this.floor) this.floor = this.floor * 0.9 + level * 0.1;
    else if (!this.app.running()) this.floor += 0.01;
    const e = clamp((level - this.floor - 3) / 28, 0, 1);
    this.energy = this.energy + (e - this.energy) * (e > this.energy ? 0.5 : 0.12);

    // 2) Auto-start when the music begins.
    if (this.armed && !this.app.running()) {
      if (this.hiddenWhileArmed) {
        // The user left to start the music in another app: we missed the beginning,
        // so let speech recognition find the place instead.
        this.armed = false;
        this.app.status('Couldn’t hear the start. Finding your place from the lyrics…', 'live');
      } else if (level > this.floor + 10) {
        this.loud++;
        if (this.loud >= 5) {
          this.armed = false;
          // 250 ms to confirm + mic input latency
          this.app.start(0.25 + 0.05);
          this.app.status('Heard the music. Started.', 'ok');
        }
      } else this.loud = Math.max(0, this.loud - 1);
    }

    // 3) Energy history for correlation (10 Hz).
    if (this.app.running() && (this._n = (this._n || 0) + 1) % 2 === 0) {
      const gated = level < this.floor + 6;
      const v = gated ? -30 : 10 * Math.log10((vocal + 1e-12) / (low + total * 0.05 + 1e-12));
      this.history.push({ t: this.app.displayTime(), v });
      if (this.history.length > 320) this.history.shift();
      if (this._n % 80 === 0) this._correlate();
    }
  }

  _correlate() {
    const app = this.app;
    const tl = app.timeline();
    if (!tl || !app.settings.autoSync || tl.mode === 'estimated' || !tl.lines.length) return;
    if (performance.now() - this.lastFix < 12000) return;
    const H = this.history;
    if (H.length < 200) return;
    let transitions = 0;
    for (let k = 1; k < H.length; k++) if (vocalAt(tl, H[k].t) !== vocalAt(tl, H[k - 1].t)) transitions++;
    if (transitions < 2) return;
    const xs = H.map((h) => h.v);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sx = Math.sqrt(xs.reduce((a, b) => a + (b - mx) ** 2, 0)) || 1;
    const corr = (L) => {
      const ys = H.map((h) => vocalAt(tl, h.t + L));
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0;
      let sy = 0;
      for (let k = 0; k < ys.length; k++) {
        num += (xs[k] - mx) * (ys[k] - my);
        sy += (ys[k] - my) ** 2;
      }
      return sy ? num / (sx * Math.sqrt(sy)) : 0;
    };
    let best = 0;
    let bestL = 0;
    for (let L = -5; L <= 5.001; L += 0.1) {
      const c = corr(L);
      if (c > best) {
        best = c;
        bestL = L;
      }
    }
    const c0 = corr(0);
    if (best >= 0.3 && best - c0 >= 0.12 && Math.abs(bestL) >= 0.3) {
      app.correct(bestL * 0.6, { smooth: 1.2, source: 'energy' });
      this.history = [];
    }
  }

  // ---------- speech ----------
  _startSpeech() {
    if (!this.SR) {
      this.app.status('Listening (energy only: this browser has no speech recognition).', 'live');
      return;
    }
    const r = new this.SR();
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.lang = this.app.lang();
    r.onresult = (e) => {
      let txt = '';
      for (let i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript + ' ';
      this._onSpeech(txt.trim(), e.results[e.results.length - 1].isFinal);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.speechBlocked = true;
        this.app.status('Speech recognition is off. Using music energy only.', 'warn');
      }
    };
    r.onend = () => {
      if (this.enabled && !this.speechBlocked && this.rec === r) {
        setTimeout(() => {
          if (this.enabled && this.rec === r) {
            try {
              r.start();
            } catch {
              /* already running */
            }
          }
        }, 250);
      }
    };
    this.rec = r;
    try {
      r.start();
    } catch {
      /* ignore */
    }
  }

  _onSpeech(txt, isFinal) {
    const app = this.app;
    const tl = app.timeline();
    if (!tl || !tl.flat.length || !txt) return;
    const now = performance.now();
    if (!isFinal && now - (this.lastProc || 0) < 300) return;
    this.lastProc = now;

    const running = app.running();
    const disp = app.displayTime();
    const m = matchTranscript(txt, tl.flat, { now: disp, near: running && tl.mode !== 'estimated' });
    const heardSnippet = txt.split(/\s+/).slice(-5).join(' ');
    if (!m || m.raw < 6.5 || m.matched < 3) {
      app.status(`Heard “${heardSnippet}”`, 'live', true);
      return;
    }
    if (m.j === this.lastJ) return; // already used this word
    this.lastJ = m.j;

    const w = tl.flat[m.j];
    const latency = app.settings.micLatency + (isFinal ? 0.35 : 0);
    const est = Math.min(w.end, w.start + 0.6) + latency;
    const ambiguous = m.second >= m.raw - 1;
    const strong = m.raw >= 11 && !ambiguous;

    if (!running) {
      if (ambiguous && !strong) {
        app.status(`Heard “${heardSnippet}”. That part repeats; listening for more…`, 'live');
        return;
      }
      app.start(est);
      this.lastFix = now;
      app.status('Found your place from the lyrics.', 'ok');
      return;
    }

    if (!app.settings.autoSync) return;
    const err = est - disp;
    if (Math.abs(err) < 0.3) {
      this.lastFix = now;
      app.status('In sync', 'ok', true);
      return;
    }
    if (Math.abs(err) <= 2.5) {
      app.correct(err * 0.7, { smooth: 0.8, source: 'speech' });
      this.lastFix = now;
      return;
    }
    // Big jump: needs a strong, unique match or two matches that agree.
    const agree = this.pending && now - this.pending.at < 9000 && Math.abs(err - this.pending.err) < 1.5;
    if (strong || agree || (tl.mode === 'estimated' && !ambiguous)) {
      app.correct(err, { jump: true, source: 'speech' });
      this.pending = null;
      this.lastFix = now;
      this.history = [];
    } else {
      this.pending = { err, at: now };
      app.status(`Heard “${heardSnippet}”. Checking…`, 'live', true);
    }
  }
}
