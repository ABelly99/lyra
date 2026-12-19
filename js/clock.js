// The song clock. Song time advances with performance.now() while running.
// Small corrections are slewed (blended in) so lyrics never visibly jerk.

export class Clock {
  constructor() {
    this.running = false;
    this.base = 0;
    this.t0 = 0;
    this.slew = null; // { d, t0, dur }
  }

  _raw() {
    return this.base + (this.running ? (performance.now() - this.t0) / 1000 : 0);
  }

  now() {
    const t = this._raw();
    if (!this.slew) return t;
    const p = Math.min(1, (performance.now() - this.slew.t0) / (this.slew.dur * 1000));
    if (p >= 1) {
      this.base += this.slew.d;
      this.slew = null;
      return this._raw();
    }
    return t + this.slew.d * (1 - Math.pow(1 - p, 3));
  }

  _settle() {
    if (this.slew) {
      const cur = this.now();
      this.slew = null;
      this.base = cur - (this.running ? (performance.now() - this.t0) / 1000 : 0);
    }
  }

  play(at) {
    this._settle();
    this.base = at ?? this._raw();
    this.t0 = performance.now();
    this.running = true;
  }

  pause() {
    this._settle();
    this.base = this._raw();
    this.running = false;
  }

  seek(t) {
    this.slew = null;
    this.base = t;
    this.t0 = performance.now();
  }

  /** Shift song time by d seconds; smooth > 0 blends it in over that many seconds. */
  shift(d, smooth = 0) {
    this._settle();
    if (!smooth || !this.running) {
      this.base += d;
      return;
    }
    this.slew = { d, t0: performance.now(), dur: smooth };
  }
}
