// Distorted electric guitar voices for the strings (V, after the three original voices):
// "doom" (thick, dark, slow, Iommi like), "metal" (tighter, brighter, more gain) and "lead"
// (one singing note for melodies). Plus "dark synth", a film score analog lead (startDarkSynth),
// which shares the amp bus's dark echo and hall but not the distortion. He found the original voices too soft and airy; these
// keep the long tail he likes but drop the airy part: no octave shimmer, no phaser.
// Per note: Karplus-Strong strings (note, fifth and octave for a power chord, each its own
// string so they beat), plus a quiet sustaining body, summed BEFORE the distortion so the
// distortion makes the growl; then an asymmetric soft clipper (4x oversampled) and a
// cabinet filter. The echo and the reverb come after all that, in the amp bus below.
// Everything takes any AudioContext, so an OfflineAudioContext renders the same graph.

import { NOTES } from './voices.js';

// Per voice settings. drive: input gain into the clipper. hp, lp: cabinet edges (Hz).
// bump: low body boost (Hz, dB). scoop: mid cut (Hz, dB, Q). tau: decay time constant
// of an unheld note (s). chord: string multiples and levels. level: loudness trim, set by
// measuring the same phrase against the clean guitar.
const KINDS = {
  doom: { drive: 10, hp: 80, lp: 3200, bump: [160, 6], scoop: [650, -5, 0.9], tau: 3.2, chord: [[1, 1], [1.4983, 0.8], [2, 0.45]], asym: 0.18, level: 0.225, vib: 0.006 },
  metal: { drive: 22, hp: 110, lp: 4800, bump: [140, 4], scoop: [720, -7, 1.1], tau: 1.3, chord: [[1, 1], [1.4983, 0.85], [2, 0.4]], asym: 0.12, level: 0.21, vib: 0.004 },
  lead: { drive: 5, hp: 90, lp: 4200, bump: [220, 3], scoop: [700, -2, 0.8], tau: 2.6, chord: [[1, 1]], asym: 0.1, level: 0.3, vib: 0.009 },
};
// The dark synth: detuned saws and a sub through a resonant 24 dB low pass that opens on the
// pluck (env.from to env.to Hz) and closes slowly (env.close s time constant).
const SYNTH = { detune: [-8, 0, 8], sub: 0.35, env: { from: 600, to: 2500, close: 0.9 }, q: 3.5, tau: 1.6, attack: 0.015, level: 0.6, vib: 0.004 };
export const METAL_KINDS = [...Object.keys(KINDS), 'darksynth'];
/** Names for the V caption and the key chips, in METAL_KINDS order. */
export const METAL_NAMES = ['doom', 'metal', 'lead', 'dark synth'];
const CURVE_RANGE = 24;   // the clipper curve spans inputs of plus or minus this; drive stays below it

const curves = new Map();
/** Asymmetric soft clipper: tanh with a small offset, so even harmonics thicken the tone like a valve. */
function clipCurve(asym) {
  if (curves.has(asym)) return curves.get(asym);
  const n = 4096, c = new Float32Array(n), norm = Math.tanh(CURVE_RANGE + asym) - Math.tanh(asym);
  for (let i = 0; i < n; i++) {
    const u = ((i / (n - 1)) * 2 - 1) * CURVE_RANGE;
    c[i] = (Math.tanh(u + asym) - Math.tanh(asym)) / norm;
  }
  curves.set(asym, c);
  return c;
}

const ksCache = new Map();
/** Karplus-Strong string at any frequency, cached per context rate (the original voices cache by note). */
function ksString(ac, f, damp, seconds) {
  const key = `${ac.sampleRate}:${f.toFixed(3)}:${damp}`;
  if (ksCache.has(key)) return ksCache.get(key);
  const sr = ac.sampleRate;
  const N = Math.max(2, Math.floor(sr / f - 0.5));
  const buf = ac.createBuffer(1, Math.round(sr * seconds), sr);
  const y = buf.getChannelData(0);
  let prev = 0;
  // A slightly brighter burst than the clean voices: a pick on a wound string.
  for (let i = 0; i < N; i++) { prev = prev * 0.45 + (Math.random() * 2 - 1) * 0.55; y[i] = prev * 1.5; }
  y[N] = damp * 0.5 * (y[0] + y[N - 1]);
  for (let i = N + 1; i < y.length; i++) y[i] = damp * 0.5 * (y[i - N] + y[i - N - 1]);
  const r = { buf, rate: f / (sr / (N + 0.5)) };
  ksCache.set(key, r);
  return r;
}

function biquad(ac, type, f, q, gain = 0) {
  const b = ac.createBiquadFilter();
  b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain;
  return b;
}

/**
 * The amp: drive, clipper, cabinet. Returns { input, output, lp } for one note or the drone.
 * high: 0..1 how far above G4 the note is; there distortion turns thin and harsh, so the
 * drive and the cabinet's top come down with it.
 */
function amp(ac, K, high = 0, density = 1) {
  const input = ac.createGain();
  input.gain.value = K.drive * Math.pow(0.55, high) / CURVE_RANGE * density;
  const shaper = ac.createWaveShaper();
  shaper.curve = clipCurve(K.asym);
  shaper.oversample = '4x';   // no aliasing from the clipper's harmonics
  const hp = biquad(ac, 'highpass', K.hp, 0.7);
  const bump = biquad(ac, 'peaking', K.bump[0], 0.8, K.bump[1]);
  const scoop = biquad(ac, 'peaking', K.scoop[0], K.scoop[2], K.scoop[1]);
  // Two low-pass stages: a steep 24 dB per octave edge like a speaker cabinet.
  const lpf = K.lp * (1 - 0.3 * high);
  const lp1 = biquad(ac, 'lowpass', lpf, 0.6), lp2 = biquad(ac, 'lowpass', lpf, 0.9);
  input.connect(shaper); shaper.connect(hp); hp.connect(bump); bump.connect(scoop); scoop.connect(lp1); lp1.connect(lp2);
  return { input, output: lp2, lp: [lp1, lp2], lpf };
}

/**
 * Starts one note of kind (doom, metal, lead) at time t into bus.input. Returns the voice
 * with the handles hold, tone and release need. sym: a sympathetic answer, very quiet.
 */
export function startMetal(ac, bus, kind, idx, vel, t, sym) {
  if (kind === 'darksynth') return startDarkSynth(ac, bus, idx, vel, t, sym);
  const K = KINDS[kind];
  // oct: register shift for this voice, in octaves (the scale itself stays G2 to D5).
  const f = NOTES[idx].freq * Math.pow(2, K.oct || 0);
  const high = Math.max(0, (NOTES[idx].midi - 67) / 7);   // 0 at G4, 1 at D5
  const srcs = [];
  // Less drive the more notes already ring: in a strum every chord driven flat out adds up to a
  // broadband hash that sounds like a failing speaker. A single pluck or a phrase is unchanged.
  const density = 1 / (1 + 0.06 * Math.max(0, (bus.notes || 0) - 2));
  const a = amp(ac, K, high, density);
  const out = ac.createGain();
  out.gain.value = K.level * (0.45 + 0.55 * vel) * (sym ? 0.08 : 1);
  const pan = ac.createStereoPanner();
  pan.pan.value = -0.3 + 0.6 * idx / (NOTES.length - 1);
  // The note's envelope after the amp: the clipper squashes the string's own decay into
  // sustain, so the length of an unheld note is set here.
  const env = ac.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(1, t + 0.006);
  env.gain.setTargetAtTime(0, t + 0.25, K.tau);
  a.output.connect(env); env.connect(out); out.connect(pan); pan.connect(bus.input);

  // The plucked strings, summed before the clipper.
  const strings = [];
  for (const [mul, lvl] of K.chord) {
    const s = ksString(ac, f * mul, 0.9996, 6);
    const src = ac.createBufferSource();
    src.buffer = s.buf; src.playbackRate.value = s.rate;
    const g = ac.createGain(); g.gain.value = lvl;
    src.connect(g); g.connect(a.input);
    src.start(t); srcs.push(src); strings.push(src);
  }
  // A quiet sustaining body (feedback like), so a held note keeps singing through the amp
  // after the string buffer has died away.
  const body = ac.createGain();
  body.gain.setValueAtTime(0, t);
  body.gain.linearRampToValueAtTime(0.05, t + 0.4);
  body.gain.setTargetAtTime(0, t + 0.5, K.tau * 0.6);
  body.connect(a.input);
  const oscs = [];
  for (const [mul, lvl] of K.chord) {
    const o = ac.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = f * mul;
    const og = ac.createGain(); og.gain.value = lvl;
    o.connect(og); og.connect(body);
    o.start(t); srcs.push(o); oscs.push(o);
  }
  // Slow vibrato, silent until the note is held.
  const vib = ac.createOscillator(); vib.frequency.value = 4.6;
  const vibDepth = ac.createGain(); vibDepth.gain.value = 0;
  vib.connect(vibDepth);
  for (const o of oscs) { const d = ac.createGain(); d.gain.value = f * 4; vibDepth.connect(d); d.connect(o.frequency); }
  for (const s of strings) { const d = ac.createGain(); d.gain.value = s.playbackRate.value; vibDepth.connect(d); d.connect(s.playbackRate); }
  vib.start(t); srcs.push(vib);
  const voice = { out, srcs, env, body, amp: a, vibDepth, K, f, kind, metal: true, endAt: t + 0.25 + 5 * K.tau + 0.5 };
  for (const s of srcs) s.stop(voice.endAt + 0.1);
  return voice;
}

/**
 * The dark synth: two or three slightly detuned saws and a quiet sub an octave down, through a
 * resonant 24 dB low pass that opens fast on the pluck and closes over a couple of seconds, a
 * soft 15 ms attack so it still plucks, and a long release. Heavy and wide, not glassy.
 * Returns the same handles as a guitar note, so hold, tone and release work unchanged.
 */
function startDarkSynth(ac, bus, idx, vel, t, sym) {
  const K = SYNTH, f = NOTES[idx].freq, srcs = [];
  const lp1 = biquad(ac, 'lowpass', K.env.from, 0.7), lp2 = biquad(ac, 'lowpass', K.env.from, K.q);
  for (const lp of [lp1, lp2]) {
    lp.frequency.setValueAtTime(K.env.from, t);
    lp.frequency.linearRampToValueAtTime(K.env.to, t + 0.03);
    lp.frequency.setTargetAtTime(K.env.from * 1.1, t + 0.03, K.env.close);
  }
  const env = ac.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(1, t + K.attack);
  env.gain.setTargetAtTime(0, t + 0.2, K.tau);
  const out = ac.createGain();
  out.gain.value = K.level * (0.45 + 0.55 * vel) * (sym ? 0.08 : 1);
  const pan = ac.createStereoPanner();
  pan.pan.value = -0.3 + 0.6 * idx / (NOTES.length - 1);
  lp1.connect(lp2); lp2.connect(env); env.connect(out); out.connect(pan); pan.connect(bus.input);
  const oscs = [];
  // The saws spread a little left and right, which makes it wide without any chorus effect.
  K.detune.forEach((det, k) => {
    const o = ac.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
    const p = ac.createStereoPanner(); p.pan.value = (k - 1) * 0.5;
    const og = ac.createGain(); og.gain.value = 0.33;
    o.connect(og); og.connect(p); p.connect(lp1);
    o.start(t); srcs.push(o); oscs.push(o);
  });
  const sub = ac.createOscillator();
  sub.type = 'sine'; sub.frequency.value = f / 2;
  const sg = ac.createGain(); sg.gain.value = K.sub;
  sub.connect(sg); sg.connect(env);   // the sub skips the filter: its weight should not sweep
  sub.start(t); srcs.push(sub); oscs.push(sub);
  // Slow vibrato, silent until held. body is a stand in so hold and release find what they expect.
  const vib = ac.createOscillator(); vib.frequency.value = 0.9;
  const vibDepth = ac.createGain(); vibDepth.gain.value = 0;
  vib.connect(vibDepth);
  for (const o of oscs) { const d = ac.createGain(); d.gain.value = o.frequency.value; vibDepth.connect(d); d.connect(o.frequency); }
  vib.start(t); srcs.push(vib);
  const body = ac.createGain();
  const voice = { out, srcs, env, body, amp: { lp: [lp1, lp2], lpf: K.env.to }, vibDepth, K, f, kind: 'darksynth', metal: true, endAt: t + 0.2 + 5 * K.tau + 0.5 };
  for (const s of srcs) s.stop(voice.endAt + 0.1);
  return voice;
}

/** Holds a note: it rings on through the amp at a steady level, with a slow vibrato. */
export function holdMetal(ac, vo) {
  const t = ac.currentTime;
  for (const p of [vo.env.gain, vo.body.gain]) { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); }
  vo.env.gain.setTargetAtTime(0.9, t, 0.15);
  vo.body.gain.setTargetAtTime(0.12, t, 0.4);
  vo.vibDepth.gain.setTargetAtTime(vo.K.vib, t + 0.3, 0.5);
  vo.endAt = t + 3600;
  for (const s of vo.srcs) s.stop(vo.endAt);
  return true;
}

/** Finger position along the string (0..1) opens the cabinet's top a little: darker to brighter. */
export function toneMetal(ac, vo, pos) {
  const f = vo.amp.lpf * (0.6 + 0.6 * pos);
  for (const lp of vo.amp.lp) lp.frequency.setTargetAtTime(f, ac.currentTime, 0.05);
}

/** Lets a held note go with its normal tail. */
export function unholdMetal(ac, vo) {
  const t = ac.currentTime;
  vo.env.gain.setTargetAtTime(0, t, vo.K.tau);
  vo.body.gain.setTargetAtTime(0, t, vo.K.tau * 0.6);
  vo.vibDepth.gain.setTargetAtTime(0, t, 0.5);
  vo.endAt = t + 5 * vo.K.tau + 0.5;
  for (const s of vo.srcs) s.stop(vo.endAt + 0.1);
}

// The amp bus's output gain, set so a single pluck matches build-21's level (it had 0.62 into a
// harder compressor with more makeup gain).
const OUT_GAIN = 0.7;

const ceilCurve = (() => {
  // Linear up to 0.7 of full scale, then a soft knee that never passes 0.89 (-1 dBFS).
  // The shaper input is halved first, so the curve covers signals up to twice full scale.
  const n = 4096, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = ((i / (n - 1)) * 2 - 1) * 2, a = Math.abs(u);
    c[i] = Math.sign(u) * (a < 0.7 ? a : 0.7 + 0.19 * Math.tanh((a - 0.7) / 0.19));
  }
  return c;
})();

/**
 * The end of a bus: a 28 Hz high pass (inaudible; it removes DC and sub rumble that small
 * speakers cannot play but still have to move for), and for the amp bus the soft ceiling.
 */
export function masterTail(ac, from, ceiling) {
  const hp = biquad(ac, 'highpass', 28, 0.7);
  from.connect(hp);
  if (!ceiling) { hp.connect(ac.destination); return; }
  const pre = ac.createGain(); pre.gain.value = 0.5;
  const sh = ac.createWaveShaper(); sh.curve = ceilCurve; sh.oversample = '4x';
  hp.connect(pre); pre.connect(sh); sh.connect(ac.destination);
}

function noiseIR(ac, seconds, power, dark) {
  const len = Math.round(ac.sampleRate * seconds);
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += dark * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * Math.pow(1 - i / len, power);
    }
  }
  return ir;
}

/**
 * The amp's space, used only by these voices: a dark ping-pong echo whose repeats sink back
 * (each one low-passed), a long dark hall, and a limiter. Trippy depth: 440 ms echo at about
 * half feedback plus the hall. Dry depth: amp only with a short room.
 */
export function buildMetalBus(ac, trippy) {
  const g = (v) => { const n = ac.createGain(); n.gain.value = v; return n; };
  // dens: the whole bus comes down as notes pile up (duck), so dense playing does not lean on
  // the compressor. In build-21 it sat at 7 to 9 dB gain reduction half the time with dense
  // playing, which pumps; that and the hash from hard driven strums is what a small speaker
  // makes sound broken.
  const input = g(1), dens = g(1), sum = g(1);
  input.connect(dens);
  // A gentle glue compressor (Web Audio adds its own makeup gain), then a soft ceiling at -1 dBFS
  // that catches what the compressor's attack lets through, oversampled so it adds no aliasing.
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -16; limiter.knee.value = 10; limiter.ratio.value = 4;
  limiter.attack.value = 0.006; limiter.release.value = 0.2;
  const out = g(OUT_GAIN);
  dens.connect(sum); sum.connect(limiter); limiter.connect(out);
  masterTail(ac, out, true);

  const dL = ac.createDelay(1), dR = ac.createDelay(1);
  dL.delayTime.value = 0.44; dR.delayTime.value = 0.44;
  const lpL = biquad(ac, 'lowpass', 2700, 0.7), lpR = biquad(ac, 'lowpass', 2700, 0.7);
  const fbL = g(0), fbR = g(0), send = g(0);
  dens.connect(send); send.connect(dL);
  dL.connect(lpL); lpL.connect(fbL); fbL.connect(dR);
  dR.connect(lpR); lpR.connect(fbR); fbR.connect(dL);
  const panL = ac.createStereoPanner(), panR = ac.createStereoPanner();
  panL.pan.value = -0.7; panR.pan.value = 0.7;
  const echo = g(0.6);
  lpL.connect(panL); lpR.connect(panR); panL.connect(echo); panR.connect(echo); echo.connect(sum);

  const hall = ac.createConvolver();
  hall.buffer = noiseIR(ac, 4, 2.2, 0.2);
  const hallWet = g(0);
  dens.connect(hall); hall.connect(hallWet); hallWet.connect(sum);
  const room = ac.createConvolver();
  room.buffer = noiseIR(ac, 0.5, 3, 0.35);
  const roomWet = g(0);
  dens.connect(room); room.connect(roomWet); roomWet.connect(sum);

  let deep = trippy, drone = null, synthDrone = null;
  const set = (p, v) => p.setTargetAtTime(v, ac.currentTime, 0.15);
  const FB = 0.5;
  const bus = {
    input, limiter,
    notes: 0,   // notes ringing, as of the last duck: startMetal drives the clipper less when many ring
    setDepth(on) {
      deep = on;
      set(send.gain, on ? 1 : 0);
      set(roomWet.gain, on ? 0 : 0.25);
      bus.duck(0);
    },
    /** Echo time in seconds: phrase mode (phrase.js) sets a dotted eighth of its tempo. */
    setEcho(s) { dL.delayTime.setTargetAtTime(s, ac.currentTime, 0.05); dR.delayTime.setTargetAtTime(s, ac.currentTime, 0.05); },
    /** Less echo and hall the more notes ring, so a strum does not wash into noise. */
    duck(n) {
      bus.notes = n;
      const k = n <= 4 ? 1 : Math.max(0.5, 1 - (n - 4) * 0.07);
      // Up to three notes untouched (single plucks and phrases keep their level), then down.
      set(dens.gain, n <= 3 ? 1 : Math.max(0.5, Math.sqrt(3 / n)));
      const fb = deep ? FB * k : 0;
      set(fbL.gain, fb); set(fbR.gain, fb);
      set(hallWet.gain, deep ? 0.22 * k : 0);
      return fb;
    },
    /**
     * The J drone: a low G and D fifth, quiet. Through the same amp for the guitars, from the
     * same detuned saws and filter for the dark synth.
     */
    setDrone(on, kind = 'doom') {
      const synth = kind === 'darksynth';
      if (on && synth && !synthDrone) synthDrone = makeSynthDrone(ac, input);
      if (on && !synth && !drone) drone = makeDrone(ac, input);
      if (drone) drone.gain.gain.setTargetAtTime(on && !synth ? 0.22 : 0, ac.currentTime, 0.6);
      if (synthDrone) synthDrone.gain.gain.setTargetAtTime(on && synth ? 0.16 : 0, ac.currentTime, 0.6);
    },
  };
  bus.setDepth(trippy);
  return bus;
}

function makeSynthDrone(ac, dest) {
  const gain = ac.createGain();
  gain.gain.value = 0;
  const lp1 = biquad(ac, 'lowpass', 700, 0.7), lp2 = biquad(ac, 'lowpass', 700, 2);
  lp1.connect(lp2); lp2.connect(gain); gain.connect(dest);
  for (const f of [98, 146.83]) {
    for (const det of SYNTH.detune) {
      const o = ac.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
      const og = ac.createGain(); og.gain.value = 0.2;
      o.connect(og); og.connect(lp1);
      o.start();
    }
  }
  return { gain };
}

function makeDrone(ac, dest) {
  const a = amp(ac, { ...KINDS.doom, drive: 4 });
  const gain = ac.createGain();
  gain.gain.value = 0;
  a.output.connect(gain); gain.connect(dest);
  for (const [f, det, lvl] of [[98, -5, 0.5], [98, 5, 0.5], [146.83, -3, 0.4], [146.83, 3, 0.4]]) {
    const o = ac.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
    const og = ac.createGain(); og.gain.value = lvl;
    o.connect(og); og.connect(a.input);
    o.start();
  }
  return { gain };
}
