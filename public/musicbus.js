// The music bus: everything the string voices play into. Two depths:
// "dry" is the build-04 space (ping-pong echo at 40 percent, 1.2 s plate, guitar chorus
// and phaser). "trippy" adds: echo feedback up to 55 percent with the repeats drifting
// across the stereo field, a high-passed echo return, an octave shimmer blooming in a
// long dark hall, a slow phaser over the whole bus, and the J drone. Echo and shimmer are
// ducked as more voices ring, so ten long notes do not blur into noise.
// buildBus takes any AudioContext, so an OfflineAudioContext renders the same graph.

import { masterTail } from './metal.js';

export const ECHO_S = 0.41;
const FB = { dry: 0.4, trippy: 0.55 };
const SHIMMER = 0.4;              // shimmer hall return level in trippy depth
const HALL_SEND = 0.12;           // a little of everything into the hall in trippy depth

function noiseIR(ac, seconds, power, dark) {
  const len = Math.round(ac.sampleRate * seconds);
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += dark * ((Math.random() * 2 - 1) - lp);   // one pole low-pass: smaller dark is darker
      d[i] = lp * Math.pow(1 - i / len, power);
    }
  }
  return ir;
}

function lfo(ac, rate, ...targets) {
  const o = ac.createOscillator();
  o.frequency.value = rate;
  o.start();
  const gains = targets.map(([param, depth]) => {
    const g = ac.createGain();
    g.gain.value = depth;
    o.connect(g); g.connect(param);
    return g;
  });
  return gains;
}

const allpassChain = (ac, from, freqs) => {
  let node = from;
  const params = [];
  for (const f of freqs) {
    const ap = ac.createBiquadFilter();
    ap.type = 'allpass';
    ap.frequency.value = f;
    node.connect(ap);
    node = ap;
    params.push(ap.frequency);
  }
  return { last: node, params };
};

/** Builds the bus. Voices connect guitar layers to .fx, others to .input, octave partials to .shimmer. */
export function buildBus(ac, trippy) {
  const g = (v) => { const n = ac.createGain(); n.gain.value = v; return n; };
  const input = g(0.5), sum = g(1);
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -12; limiter.knee.value = 8; limiter.ratio.value = 12;
  limiter.attack.value = 0.003; limiter.release.value = 0.25;
  const out = g(0.8);
  // A 28 Hz high pass at the very end (metal.js masterTail): no DC, no sub rumble for small speakers.
  limiter.connect(out); masterTail(ac, out, false);
  input.connect(sum);

  // Slow phaser over the whole bus (its wet part is silent in dry depth).
  sum.connect(limiter);
  const ph = allpassChain(ac, sum, [400, 700, 1100, 1600]);
  const phWet = g(0);
  ph.last.connect(phWet); phWet.connect(limiter);
  lfo(ac, 0.07, ...ph.params.map((p) => [p, 300]));

  // Ping-pong echo; repeats darken, wobble like tape and drift across the stereo field.
  const dL = ac.createDelay(1), dR = ac.createDelay(1);
  dL.delayTime.value = dR.delayTime.value = ECHO_S;
  const lpL = ac.createBiquadFilter(), lpR = ac.createBiquadFilter();
  lpL.type = lpR.type = 'lowpass';
  lpL.frequency.value = lpR.frequency.value = 2600;
  const fbL = g(FB.dry), fbR = g(FB.dry);
  input.connect(dL);
  dL.connect(lpL); lpL.connect(fbL); fbL.connect(dR);
  dR.connect(lpR); lpR.connect(fbR); fbR.connect(dL);
  lfo(ac, 0.55, [dL.delayTime, 0.0018], [dR.delayTime, 0.0018]);
  const panL = ac.createStereoPanner(), panR = ac.createStereoPanner();
  panL.pan.value = -1; panR.pan.value = 1;
  const [driftL, driftR] = lfo(ac, 0.06, [panL.pan, 0], [panR.pan, 0]);
  const echoHP = ac.createBiquadFilter();
  echoHP.type = 'highpass';
  echoHP.frequency.value = 20;
  lpL.connect(panL); lpR.connect(panR);
  panL.connect(echoHP); panR.connect(echoHP);
  const echo = g(0.55);
  echoHP.connect(echo); echo.connect(sum);

  // Short plate, about 1.2 s.
  const plate = ac.createConvolver();
  plate.buffer = noiseIR(ac, 1.2, 4, 0.6);
  const plateWet = g(0.16);
  input.connect(plate); plate.connect(plateWet); plateWet.connect(sum);

  // Shimmer: octave partials (sent by the voices) and a little of everything bloom in a long dark hall.
  const shimmer = g(1), hallSend = g(0), hallWet = g(0);
  const hall = ac.createConvolver();
  hall.buffer = noiseIR(ac, 4.5, 2.5, 0.25);
  shimmer.connect(hall); input.connect(hallSend); hallSend.connect(hall);
  hall.connect(hallWet); hallWet.connect(sum);

  // Guitar effects: chorus into a slow phaser, then the bus input.
  const fx = g(1);
  const chorus = ac.createDelay(0.05);
  chorus.delayTime.value = 0.018;
  lfo(ac, 0.8, [chorus.delayTime, 0.003]);
  const chorusMix = g(0.6), phaserIn = g(1);
  fx.connect(chorus); chorus.connect(chorusMix);
  fx.connect(phaserIn); chorusMix.connect(phaserIn);
  const gph = allpassChain(ac, phaserIn, [700, 1050, 1400, 1750]);
  lfo(ac, 0.22, ...gph.params.map((p) => [p, 500]));
  const phaseMix = g(0.7);
  gph.last.connect(phaseMix); phaseMix.connect(input); phaserIn.connect(input);

  let deep = trippy;
  let drone = null;
  const set = (p, v) => p.setTargetAtTime(v, ac.currentTime, 0.15);
  const bus = {
    input, fx, shimmer,
    get trippy() { return deep; },
    /** Switches depth: every trippy layer fades in or out. */
    setDepth(on) {
      deep = on;
      set(phWet.gain, on ? 0.6 : 0);
      set(panL.pan, on ? -0.6 : -1); set(panR.pan, on ? 0.6 : 1);
      set(driftL.gain, on ? 0.4 : 0); set(driftR.gain, on ? -0.4 : 0);
      set(echoHP.frequency, on ? 240 : 20);
      bus.duck(0);
    },
    /** Less echo feedback and shimmer the more voices ring: full up to 4, down to half at 11. */
    duck(n) {
      const k = n <= 4 ? 1 : Math.max(0.5, 1 - (n - 4) * 0.07);
      const fb = deep ? FB.trippy * k : FB.dry;
      set(fbL.gain, fb); set(fbR.gain, fb);
      set(hallWet.gain, deep ? SHIMMER * k : 0);
      set(hallSend.gain, deep ? HALL_SEND * k : 0);
      return fb;
    },
    /** Echo time in seconds: phrase mode (phrase.js) sets a dotted eighth of its tempo. */
    setEcho(s) { dL.delayTime.setTargetAtTime(s, ac.currentTime, 0.05); dR.delayTime.setTargetAtTime(s, ac.currentTime, 0.05); },
    /** The J pad: root and fifth (G2 and D3), slowly filtered, fading over about 2 s. */
    setDrone(on) {
      if (!drone && on) drone = makeDrone(ac, input);
      if (drone) drone.gain.gain.setTargetAtTime(on ? 0.1 : 0, ac.currentTime, 0.6);
    },
  };
  bus.setDepth(trippy);
  return bus;
}

function makeDrone(ac, dest) {
  const gain = ac.createGain();
  gain.gain.value = 0;
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 500;
  lp.Q.value = 2;
  lfo(ac, 0.05, [lp.frequency, 350]);
  lp.connect(gain); gain.connect(dest);
  for (const [f, det] of [[98, -6], [98, 6], [146.83, -4], [146.83, 4], [49, 0]]) {
    const o = ac.createOscillator();
    o.type = f === 49 ? 'sine' : 'sawtooth';
    o.frequency.value = f;
    o.detune.value = det;
    const og = ac.createGain();
    og.gain.value = f === 49 ? 0.5 : 0.25;
    o.connect(og); og.connect(lp);
    o.start();
  }
  return { gain };
}
