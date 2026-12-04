// Audio thread half of the sound clap (see clapsound.js). Watches the microphone in
// blocks of 128 samples (2.7 ms at 48 kHz) for a transient, measures it (peak, clipped,
// rise time, bright or dull, how long until it died away, the background it rose from)
// and posts the numbers. It decides nothing: clapsound.js judges, with stricter or
// looser gates depending on what the camera saw.

const RING = 6;   // recent block peaks kept, about 16 ms

class ClapDetector extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.o = options.processorOptions;
    // One pole filters: below lowHz is "low", above highHz is "high".
    this.aL = 1 - Math.exp(-2 * Math.PI * this.o.lowHz / sampleRate);
    this.aH = 1 - Math.exp(-2 * Math.PI * this.o.highHz / sampleRate);
    this.lp = 0; this.lp2 = 0;
    this.recent = new Float32Array(RING);   // block peaks before this one, newest first
    this.bg = 0.002;              // background peak level: slow, frozen during loud sound, capped
    this.ev = null;               // the transient being measured
    this.hold = 0;                // level the input must fall under before the next transient
  }

  process(inputs) {
    const x = inputs[0][0];
    if (!x) return true;
    let pk = 0, eL = 0, eH = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i], a = v < 0 ? -v : v;
      if (a > pk) pk = a;
      this.lp += this.aL * (v - this.lp);
      this.lp2 += this.aH * (v - this.lp2);
      const hi = v - this.lp2;
      eL += this.lp * this.lp; eH += hi * hi;
    }
    const o = this.o, blockMs = x.length / sampleRate * 1000, ev = this.ev;
    if (ev) {
      ev.ms += blockMs;
      if (ev.ms <= o.measureMs) {
        if (pk > ev.peak) ev.peak = pk;
        ev.eL += eL; ev.eH += eH;
      } else if (pk < ev.peak * o.decayTo) {
        // Two quiet blocks in a row: it has died away.
        if (++ev.quiet >= 2) this.finish(ev, ev.ms - blockMs * 2, false);
      } else {
        ev.quiet = 0;
        if (ev.ms > o.maxMs) this.finish(ev, ev.ms, true);
      }
    } else if (this.hold) {
      // After a long sound: wait for it to end, so its body is not read as new transients.
      if (pk < this.hold) this.hold = 0;
    } else {
      // A transient: this block is several times the quietest of the last ~16 ms (or the
      // background). Rise time: how far back the level was still under a quarter of now.
      let ref = Infinity, rise = 0;
      for (let k = 0; k < RING; k++) if (this.recent[k] < ref) ref = this.recent[k];
      ref = Math.max(ref, this.bg);
      if (pk >= o.reportMin && pk >= o.riseRatio * ref) {
        for (let k = 0; k < RING; k++) { rise = (k + 1) * blockMs; if (this.recent[k] < pk * 0.25) break; }
        this.ev = { peak: pk, eL, eH, ms: blockMs, quiet: 0, bg: this.bg, rise, at: currentTime };
      } else if (pk < this.bg * 3) {
        // Background follows slowly (about half a second), frozen while anything is loud, and capped.
        this.bg = Math.min(o.bgCap, this.bg + (pk - this.bg) * Math.min(1, blockMs / 500));
      }
    }
    for (let k = RING - 1; k > 0; k--) this.recent[k] = this.recent[k - 1];
    this.recent[0] = pk;
    return true;
  }

  finish(ev, ms, long) {
    const ratio = ev.eH / (ev.eL || 1e-12);
    this.port.postMessage({ peak: ev.peak, clipped: ev.peak >= 0.98, bg: ev.bg, rise: ev.rise, ratio, ms, long, at: ev.at });
    this.hold = long ? ev.peak * this.o.decayTo : 0;
    this.ev = null;
  }
}

registerProcessor('clap-detector', ClapDetector);
