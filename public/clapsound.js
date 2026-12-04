// The sound of a clap toggles music mode, hands in the picture or not. The
// microphone is analysed on the audio thread (clap-worklet.js); this file starts
// it, applies the vetoes that need the rest of the page (hands far apart, our own
// sounds, Space held for speech) and hands a counted clap to the render loop.
// If the microphone is denied or missing nothing here runs and the camera clap
// of clap.js is the only path, as before.

import { hands } from './tracking.js';
import { ownSoundTimes } from './sound.js';
import { isHolding } from './voice.js';
import { handsNear } from './clap.js';

// What counts as a clap. Levels are sample peaks, 1.0 is full scale. The audio thread
// only measures; judge() below decides, with two sets of gates:
// - sound only (hands not seen close): peak at least 0.10 and 5 times the background
//   (a clipped peak passes level and rise), rising within 12 ms, bright (energy above
//   2500 Hz at least 0.3 of that below 800 Hz), down to 30 percent within 220 ms.
// - fused (the camera saw both palms within 0.22 W, or closing, within 300 ms of it):
//   peak at least 0.04 and 3 times the background, rise within 20 ms, ratio 0.15, decay 300 ms.
// These were loosened in build-09 from synthetic-only tuning (0.25 floor, 8 times
// background, 5 ms rise, ratio 0.5, 100 ms decay) after real claps were missed.
export const SOUND = {
  lowHz: 800, highHz: 2500,
  riseRatio: 4,           // a transient is a block this many times the quietest of the last ~16 ms
  measureMs: 13,          // loudness and brightness are taken over this long
  decayTo: 0.3,           // "died away" is under this share of the peak
  maxMs: 300,             // longer than this is a tone, a shout or a chord, reported as long
  reportMin: 0.03,        // quieter transients are not even reported
  bgCap: 0.05,            // the background estimate never climbs above this
};
const STRICT = { floor: 0.10, overBg: 5, riseMs: 12, ratio: 0.3, decayMs: 220 };
const FUSED = { floor: 0.04, overBg: 3, riseMs: 20, ratio: 0.15, decayMs: 300 };
const HANDS_APART = 0.35;       // both hands tracked and palms further apart than this (W): the sound was not his clap
const HAND_FRESH_MS = 120;      // a hand counts as tracked if its last sample is this recent
const OWN_BEFORE_MS = 30;       // our own sounds are ignored from this long before they start (scheduling slack)
const OWN_AFTER_MS = 110;       // to this long after: only note starts are stamped, so a ringing tail never blocks a clap
const KEY_MS = 150;             // a key press this close to the transient: it was the keyboard
export const soundRead = { peak: 0, ratio: 0, ms: 0, need: STRICT.floor, verdict: 'no microphone yet' };

let ac = null, node = null, started = false, pending = null;
let lastKey = -1e9;
window.addEventListener('keydown', () => { lastKey = performance.now(); }, true);

/** Which gate a transient fails, or '' when it passes. */
function judge(m, g) {
  if (m.long) return 'too long';
  if (!m.clipped && m.peak < Math.max(g.floor, m.bg * g.overBg)) return 'too quiet';
  if (!m.clipped && m.rise > g.riseMs) return 'slow rise';
  if (m.ratio < g.ratio) return 'too dull';
  if (m.ms > g.decayMs) return 'slow decay';
  return '';
}

/** Why a transient that passed its gates still does not count, or '' when it does. */
function veto(perfAt, W) {
  if (isHolding()) return 'Space held';
  if (Math.abs(perfAt - lastKey) < KEY_MS) return 'key press';
  for (const t of ownSoundTimes) if (perfAt - t > -OWN_BEFORE_MS && perfAt - t < OWN_AFTER_MS) return 'own sound';
  const a = hands[0], b = hands[1], now = performance.now();
  if (a.visible && b.visible && now - a.lastSeen < HAND_FRESH_MS && now - b.lastSeen < HAND_FRESH_MS
    && Math.hypot(a.palmX - b.palmX, a.palmY - b.palmY) > HANDS_APART * W) return 'vetoed by hands';
  return '';
}

let stageW = 1;
function onTransient(m) {
  // When it happened on the page's clock: the audio clock's distance from now, taken off now.
  const perfAt = performance.now() - (ac.currentTime - m.at) * 1000;
  const cam = handsNear(perfAt, stageW);
  const why = judge(m, cam.near ? FUSED : STRICT) || veto(perfAt, stageW);
  soundRead.peak = m.peak; soundRead.ratio = m.ratio; soundRead.ms = m.ms;
  soundRead.need = cam.near ? FUSED.floor : Math.max(STRICT.floor, m.bg * STRICT.overBg);
  soundRead.verdict = why || 'counted';
  if (!why) pending = perfAt;
}

/**
 * Call from the first user gesture, after the audio context exists. Loads the
 * detector and asks for the microphone once; failure of either is silent.
 */
export async function startClapSound(context) {
  if (started || !context) return;
  started = true;
  ac = context;
  try {
    await ac.audioWorklet.addModule('/public/clap-worklet.js');
    node = new AudioWorkletNode(ac, 'clap-detector', { numberOfOutputs: 0, processorOptions: SOUND });
    node.port.onmessage = (e) => onTransient(e.data);
    // Echo cancellation takes the page's own string sound out of the microphone; noise
    // suppression and automatic gain would flatten the very transient we listen for.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    ac.createMediaStreamSource(stream).connect(node);
    soundRead.verdict = 'listening';
  } catch {
    soundRead.verdict = 'no microphone';
  }
}

/**
 * Call every frame. Returns the point for the ring { x, y } when a clap was
 * heard since the last call, else null: between the hands if both are in the
 * picture, otherwise the middle of the frame.
 */
export function takeSoundClap(W, H) {
  stageW = W;
  if (pending === null) return null;
  pending = null;
  const a = hands[0], b = hands[1];
  return a.visible && b.visible ? { x: (a.palmX + b.palmX) / 2, y: (a.palmY + b.palmY) / 2 } : { x: W / 2, y: H / 2 };
}

/** Machine checks only: plays samples into the detector as if they came from the microphone. */
export function injectAudio(samples, sampleRate) {
  const buf = ac.createBuffer(1, samples.length, sampleRate);
  buf.getChannelData(0).set(samples);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(node);
  src.start();
  return new Promise((done) => { src.onended = () => setTimeout(done, 150); });
}
