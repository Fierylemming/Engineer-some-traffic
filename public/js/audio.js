// Tiny WebAudio blips — no assets, everything synthesised.

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('ta.muted') === '1';
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('ta.muted', m ? '1' : '0');
  }

  tone(freq, dur, { type = 'sine', gain = 0.06, slide = 0, delay = 0 } = {}) {
    // sound is decoration: a grumpy audio context must never break a build
    try {
      const ctx = this._ensure();
      if (!ctx) return;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      /* ignore — audio is best effort */
    }
  }

  build() { this.tone(420, 0.09, { type: 'triangle', gain: 0.045, slide: 60 }); }
  erase() { this.tone(280, 0.11, { type: 'sawtooth', gain: 0.025, slide: -80 }); }
  error() { this.tone(150, 0.16, { type: 'square', gain: 0.035, slide: -40 }); }
  delivery() { this.tone(760, 0.07, { type: 'sine', gain: 0.03 }); this.tone(980, 0.08, { type: 'sine', gain: 0.02, delay: 0.05 }); }
  stage() {
    this.tone(523, 0.14, { type: 'triangle', gain: 0.05 });
    this.tone(659, 0.16, { type: 'triangle', gain: 0.05, delay: 0.1 });
    this.tone(784, 0.22, { type: 'triangle', gain: 0.05, delay: 0.2 });
  }
  chat() { this.tone(880, 0.05, { type: 'sine', gain: 0.025 }); }
  gameover() {
    this.tone(220, 0.4, { type: 'sine', gain: 0.06, slide: -80 });
    this.tone(165, 0.6, { type: 'sine', gain: 0.05, slide: -50, delay: 0.18 });
  }
  join() { this.tone(600, 0.1, { type: 'triangle', gain: 0.04 }); this.tone(900, 0.12, { type: 'triangle', gain: 0.035, delay: 0.08 }); }
}
