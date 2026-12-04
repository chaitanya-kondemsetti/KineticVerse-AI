// String voices. Dry depth: the build-04 voices, unchanged. Trippy depth: each note gets
// a long body under the pluck (8 to 12 s audible on mid and high strings, 5 to 7 on the
// lowest), an octave shimmer partial for the hall, and a slow pitch drift that wakes up
// while the note is held. Held notes sustain at a steady level; the finger position sweeps
// a tone filter. Sympathetic notes are the body alone, 20 dB down, with a slow fade in.

// G minor pentatonic with the Dorian 2nd (A) and 6th (E) added in the low octave,
// G2 to D5. Everything still sounds good together; the low A and E add colour.
const SCALE = [['G2', 43], ['A2', 45], ['Bb2', 46], ['C3', 48], ['D3', 50], ['E3', 52], ['F3', 53],
  ['G3', 55], ['Bb3', 58], ['C4', 60], ['D4', 62], ['F4', 65], ['G4', 67], ['Bb4', 70], ['C5', 72], ['D5', 74]];
export const NOTES = SCALE.map(([name, midi]) => ({ name, midi, freq: 440 * Math.pow(2, (midi - 69) / 12) }));

const RING_S = 6;                 // dry voices stop after this long
let lastSynth = { f: 0, t: -1 };  // for the synth's glide between consecutive notes

/** Body decay time constant: about 1.3 s on the lowest string to 2.2 s on the highest (-43 dB after 5 of them). */
export const tauFor = (idx) => 1.3 + 0.9 * idx / (NOTES.length - 1);

const ksCache = new Map();
/** Karplus-Strong string: a softened noise burst in a damped two-point averaging loop. */
function ks(ac, idx, damp, seconds) {
  const key = `${ac.sampleRate}:${idx}:${damp}`;
  if (ksCache.has(key)) return ksCache.get(key);
  const sr = ac.sampleRate, f = NOTES[idx].freq;
  const N = Math.max(2, Math.floor(sr / f - 0.5));
  const buf = ac.createBuffer(1, Math.round(sr * seconds), sr);
  const y = buf.getChannelData(0);
  let prev = 0;
  for (let i = 0; i < N; i++) { prev = prev * 0.6 + (Math.random() * 2 - 1) * 0.4; y[i] = prev * 1.6; }
  y[N] = damp * 0.5 * (y[0] + y[N - 1]);
  for (let i = N + 1; i < y.length; i++) y[i] = damp * 0.5 * (y[i - N] + y[i - N - 1]);
  const r = { buf, rate: f / (sr / (N + 0.5)) };   // playbackRate fixes the integer delay rounding
  ksCache.set(key, r);
  return r;
}

let curve = null;
function softClip(ac) {
  if (curve) return curve;
  curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = Math.tanh(x * 4) / Math.tanh(4); }
  return curve;
}

function filter(ac, type, f, q) {
  const b = ac.createBiquadFilter();
  b.type = type; b.frequency.value = f; b.Q.value = q;
  return b;
}

/** Build-04 voices (dry depth). Starts one note of voice v at time t. */
export function startDry(ac, chain, v, idx, vel, t) {
  const f = NOTES[idx].freq;
  const srcs = [];
  const out = ac.createGain();
  out.gain.value = 0.3 + 0.7 * vel;
  const pan = ac.createStereoPanner();
  pan.pan.value = -0.35 + 0.7 * idx / (NOTES.length - 1);
  out.connect(pan);
  if (v === 2) {
    // Analog synth: two detuned saws and a sub through a resonant low-pass that sweeps down.
    pan.connect(chain.input);
    const lp = filter(ac, 'lowpass', f * 14, 7);
    lp.frequency.setValueAtTime(Math.min(16000, f * 14), t);
    lp.frequency.setTargetAtTime(f * 2.5, t + 0.01, 0.25);
    const amp = ac.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.45, t + 0.004);
    amp.gain.setTargetAtTime(0.28, t + 0.004, 0.3);
    amp.gain.setTargetAtTime(0, t + 1.4, 0.9);
    lp.connect(amp); amp.connect(out);
    // Glide from the previous note when they follow closely.
    const from = t - lastSynth.t < 0.5 && lastSynth.f ? lastSynth.f : f;
    lastSynth = { f, t };
    for (const [type, mul, det, g] of [['sawtooth', 1, -9, 0.5], ['sawtooth', 1, 9, 0.5], ['square', 0.5, 0, 0.3]]) {
      const o = ac.createOscillator();
      o.type = type; o.detune.value = det;
      o.frequency.setValueAtTime(from * mul, t);
      o.frequency.exponentialRampToValueAtTime(f * mul, t + 0.06);
      const og = ac.createGain(); og.gain.value = g;
      o.connect(og); og.connect(lp);
      o.start(t); o.stop(t + RING_S); srcs.push(o);
    }
    return { out, srcs };
  }
  pan.connect(chain.fx);
  const src = ac.createBufferSource();
  const s = ks(ac, idx, v === 0 ? 0.9993 : 0.9997, v === 0 ? 4 : 5);
  src.buffer = s.buf;
  src.playbackRate.value = s.rate;
  src.start(t); src.stop(t + RING_S); srcs.push(src);
  if (v === 0) {
    // Clean guitar: warm top, long sustain; chorus and phaser come from the shared fx chain.
    const tone = filter(ac, 'lowpass', 3800, 0.7);
    src.connect(tone); tone.connect(out);
    return { out, srcs };
  }
  // Singing lead: soft clipping drive, mid-focused tone, a swell after the attack, late vibrato.
  const drive = ac.createGain(); drive.gain.value = 3;
  const shaper = ac.createWaveShaper(); shaper.curve = softClip(ac); shaper.oversample = '2x';
  const mid = filter(ac, 'peaking', 900, 0.8); mid.gain.value = 6;
  const top = filter(ac, 'lowpass', 3000, 0.7);
  const swell = ac.createGain();
  swell.gain.setValueAtTime(0.35, t);
  swell.gain.linearRampToValueAtTime(0.5, t + 0.45);
  swell.gain.setTargetAtTime(0, t + 0.6, 2.6);
  src.connect(drive); drive.connect(shaper); shaper.connect(mid); mid.connect(top); top.connect(swell); swell.connect(out);
  const vib = ac.createOscillator(); vib.frequency.value = 5.4;
  const depth = ac.createGain();
  depth.gain.setValueAtTime(0, t);
  depth.gain.setValueAtTime(0, t + 0.3);
  depth.gain.linearRampToValueAtTime(s.rate * 0.007, t + 0.8);
  vib.connect(depth); depth.connect(src.playbackRate);
  vib.start(t); vib.stop(t + RING_S); srcs.push(vib);
  return { out, srcs };
}

function osc(ac, type, f, det, t, dest, gain, srcs) {
  const o = ac.createOscillator();
  o.type = type; o.frequency.value = f; o.detune.value = det;
  const g = ac.createGain(); g.gain.value = gain;
  o.connect(g); g.connect(dest);
  o.start(t); srcs.push(o);
  return o;
}

/**
 * Trippy depth: one note of voice v. sym = sympathetic (body only, 20 dB down, slow
 * fade in, no attack). Returns the voice with the handles hold and release need.
 */
export function startTrippy(ac, bus, v, idx, vel, t, sym) {
  const f = NOTES[idx].freq, tau = tauFor(idx);
  const srcs = [], oscs = [];
  const out = ac.createGain();
  out.gain.value = (0.3 + 0.7 * vel) * (sym ? 0.1 : 1);
  const pan = ac.createStereoPanner();
  pan.pan.value = -0.35 + 0.7 * idx / (NOTES.length - 1);
  out.connect(pan);
  pan.connect(v === 2 ? bus.input : bus.fx);
  const body = ac.createGain();
  const level = [0.32, 0.3, 0.3][v];
  const rise = sym ? 0.3 : [0.25, 0.6, 0.004][v];
  body.gain.setValueAtTime(0, t);
  body.gain.linearRampToValueAtTime(level, t + rise);
  body.gain.setTargetAtTime(0, t + rise + (v === 1 ? 0.6 : 0.05), tau);
  body.connect(out);
  let tone;
  if (v === 0) {
    // Guitar: an e-bow like tail under the pluck, triangle plus a soft octave.
    tone = filter(ac, 'lowpass', 1800, 0.8);
    tone.connect(body);
    oscs.push(osc(ac, 'triangle', f, 0, t, tone, 0.7, srcs), osc(ac, 'sine', f * 2, 0, t, tone, 0.15, srcs));
  } else if (v === 1) {
    // Singing lead: driven, mid-focused, blooms after the attack, vibrato after 300 ms.
    tone = filter(ac, 'lowpass', 2600, 0.7);
    const drive = ac.createGain(); drive.gain.value = 2.5;
    const shaper = ac.createWaveShaper(); shaper.curve = softClip(ac);
    const mid = filter(ac, 'peaking', 900, 0.8); mid.gain.value = 5;
    drive.connect(shaper); shaper.connect(mid); mid.connect(tone); tone.connect(body);
    oscs.push(osc(ac, 'sawtooth', f, -4, t, drive, 0.25, srcs), osc(ac, 'triangle', f, 4, t, drive, 0.4, srcs));
    const vib = ac.createOscillator(); vib.frequency.value = 5.2;
    const vd = ac.createGain();
    vd.gain.setValueAtTime(0, t); vd.gain.setValueAtTime(0, t + 0.3); vd.gain.linearRampToValueAtTime(14, t + 0.9);
    vib.connect(vd); for (const o of oscs) vd.connect(o.detune);
    vib.start(t); srcs.push(vib);
  } else {
    // Synth: detuned saws and a sub; the filter closes slowly over the long release.
    tone = filter(ac, 'lowpass', f * 14, 6);
    tone.frequency.setValueAtTime(Math.min(16000, f * 14), t);
    tone.frequency.setTargetAtTime(f * 1.2, t + 0.02, 2.5);
    tone.connect(body);
    const from = !sym && t - lastSynth.t < 0.5 && lastSynth.f ? lastSynth.f : f;
    if (!sym) lastSynth = { f, t };
    for (const [type, mul, det, g] of [['sawtooth', 1, -9, 0.5], ['sawtooth', 1, 9, 0.5], ['square', 0.5, 0, 0.3]]) {
      const o = osc(ac, type, from * mul, det, t, tone, g, srcs);
      o.frequency.exponentialRampToValueAtTime(f * mul, t + 0.06);
      oscs.push(o);
    }
  }
  // Slow pitch drift, silent until the note is held.
  const drift = ac.createOscillator(); drift.frequency.value = 0.13;
  const driftDepth = ac.createGain(); driftDepth.gain.value = 0;
  drift.connect(driftDepth); for (const o of oscs) driftDepth.connect(o.detune);
  drift.start(t); srcs.push(drift);
  // Octave shimmer partial into the hall, blooming slowly.
  const shim = ac.createGain();
  shim.gain.setValueAtTime(0, t);
  shim.gain.linearRampToValueAtTime(sym ? 0.02 : 0.1, t + 1.5);
  shim.gain.setTargetAtTime(0, t + 1.5, tau * 1.3);
  shim.connect(bus.shimmer);
  osc(ac, 'sine', f * 2, 0, t, shim, 1, srcs);
  if (!sym && v !== 2) {
    // The plucked attack: the build-04 string, so the pluck still starts instantly.
    const src = ac.createBufferSource();
    const s = ks(ac, idx, v === 0 ? 0.9993 : 0.9997, v === 0 ? 4 : 5);
    src.buffer = s.buf; src.playbackRate.value = s.rate;
    const pg = ac.createGain(); pg.gain.value = v === 0 ? 0.6 : 0.35;
    if (v === 0) { const top = filter(ac, 'lowpass', 3800, 0.7); src.connect(top); top.connect(pg); } else src.connect(pg);
    pg.connect(out);
    src.start(t); srcs.push(src);
  }
  const voice = { out, srcs, body, shim, tone, driftDepth, level, tau, f, v, endAt: t + rise + 5 * tau + 1 };
  for (const s of srcs) s.stop(voice.endAt + 0.1);
  return voice;
}

/** Holds a trippy voice at a steady level (bowed) with the slow drift on. */
export function holdVoice(ac, vo) {
  if (!vo.body) return false;
  const t = ac.currentTime;
  for (const p of [vo.body.gain, vo.shim.gain]) { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); }
  vo.body.gain.setTargetAtTime(vo.level * 0.8, t, 0.12);
  vo.shim.gain.setTargetAtTime(0.08 * (vo.out.gain.value > 0.1 ? 1 : 0.2), t, 0.5);
  vo.driftDepth.gain.setTargetAtTime(7, t, 0.5);
  vo.endAt = t + 3600;
  for (const s of vo.srcs) s.stop(vo.endAt);
  return true;
}

/** Finger position along the string (0..1) sweeps the tone from dark to bright. */
export function toneVoice(ac, vo, pos) {
  if (!vo.tone) return;
  const f = vo.v === 2 ? vo.f * (1.2 + 9 * pos) : 400 * Math.pow(2, pos * 4);
  vo.tone.frequency.setTargetAtTime(f, ac.currentTime, 0.05);
}

/** Lets a held voice go: the long tail, then stop. */
export function unholdVoice(ac, vo) {
  if (!vo.body) return;
  const t = ac.currentTime;
  vo.body.gain.setTargetAtTime(0, t, vo.tau);
  vo.shim.gain.setTargetAtTime(0, t, vo.tau * 1.3);
  vo.driftDepth.gain.setTargetAtTime(0, t, 1);
  vo.endAt = t + 5 * vo.tau + 1;
  for (const s of vo.srcs) s.stop(vo.endAt + 0.1);
}
