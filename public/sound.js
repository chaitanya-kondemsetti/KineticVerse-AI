// Small synthesized sounds, no audio files. Dry and quiet. Three sets with a
// different character; N cycles them, M mutes.
// Each event has a minimum gap and the number of live voices is capped, so a
// burst of events never piles up into a loud smear.

const SETS = ['soft clicks', 'low taps', 'airy ticks'];
const MIN_GAP_MS = { grab: 70, release: 70, land: 45, open: 300, back: 300, whoosh: 180 };
const MAX_VOICES = 12;

let ac = null;
let master = null;
let noise = null;
let set = 0;
let muted = false;
let voices = 0;
const lastAt = {};

/** Creates or resumes the audio context. Call from a user gesture (autoplay rule). */
export function unlockAudio() {
  if (!ac) {
    ac = new AudioContext({ latencyHint: 'interactive' });
    master = ac.createGain();
    master.gain.value = 0.22;
    master.connect(ac.destination);
    // One second of white noise, reused by every noise based sound.
    noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const ch = noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  }
  if (ac.state === 'suspended') ac.resume();
}

export function cycleSet() { set = (set + 1) % SETS.length; return SETS[set]; }
export function toggleMute() { muted = !muted; return muted; }
/** The shared audio context (null before the first user gesture) and the mute flag, for the string synth. */
export const audioContext = () => ac;
export const isMuted = () => muted;
/** Start times (page clock) of our own recent sounds, so the clap listener can ignore them. */
export const ownSoundTimes = new Float64Array(64).fill(-1e9);   // room for a strum plus its sympathetic notes
let ownN = 0;
export function noteOwnSound(at) { ownSoundTimes[ownN++ % ownSoundTimes.length] = at; }
export const soundState = () => ({ set: SETS[set], muted, voices, ready: !!ac && ac.state === 'running' });

/** Gain envelope: fast attack, exponential decay. */
function env(t, peak, decay) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  g.connect(master);
  return g;
}

function track(node, end) {
  voices++;
  node.onended = () => { voices--; };
  node.start(node.startAt);
  node.stop(end);
}

function tone(t, f0, f1, peak, decay, type = 'sine') {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + decay);
  o.connect(env(t, peak, decay));
  o.startAt = t;
  track(o, t + decay + 0.02);
}

function hiss(t, type, f0, f1, q, peak, decay) {
  const src = ac.createBufferSource();
  src.buffer = noise;
  const f = ac.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + decay);
  src.connect(f);
  f.connect(env(t, peak, decay));
  src.startAt = t;
  track(src, t + decay + 0.02);
}

// Per set: what each event sounds like. t is the start time in the audio clock.
const VOICES = [
  { // soft clicks: short band of noise, like a quiet switch
    grab: (t) => hiss(t, 'bandpass', 3200, 2800, 6, 0.5, 0.03),
    release: (t) => hiss(t, 'bandpass', 2400, 2100, 6, 0.35, 0.03),
    land: (t, i) => hiss(t, 'bandpass', 2600 + i * 180, 2400 + i * 180, 8, 0.28, 0.025),
    open: (t) => { hiss(t, 'bandpass', 900, 4200, 3, 0.25, 0.22); hiss(t + 0.2, 'bandpass', 3600, 3300, 6, 0.4, 0.03); },
    back: (t) => { hiss(t, 'bandpass', 4200, 900, 3, 0.25, 0.22); hiss(t + 0.2, 'bandpass', 2000, 1800, 6, 0.4, 0.03); },
    whoosh: (t) => hiss(t, 'bandpass', 500, 2500, 1.2, 0.35, 0.35),
  },
  { // low taps: soft sine thumps with a quick pitch drop, like tapping wood
    grab: (t) => tone(t, 220, 140, 0.6, 0.09),
    release: (t) => tone(t, 170, 110, 0.45, 0.09),
    land: (t, i) => tone(t, 180 + i * 22, 120 + i * 15, 0.35, 0.08),
    open: (t) => { tone(t, 150, 300, 0.35, 0.25); tone(t + 0.22, 330, 220, 0.4, 0.1); },
    back: (t) => { tone(t, 300, 150, 0.35, 0.25); tone(t + 0.22, 160, 110, 0.4, 0.1); },
    whoosh: (t) => { hiss(t, 'lowpass', 300, 1400, 0.7, 0.4, 0.35); },
  },
  { // airy ticks: tiny high sine ticks with a breath of noise
    grab: (t) => { tone(t, 2600, 2400, 0.12, 0.04); hiss(t, 'highpass', 6000, 6000, 0.7, 0.12, 0.05); },
    release: (t) => { tone(t, 2000, 1900, 0.1, 0.04); hiss(t, 'highpass', 5000, 5000, 0.7, 0.1, 0.05); },
    land: (t, i) => tone(t, 1800 + i * 160, 1700 + i * 150, 0.08, 0.05),
    open: (t) => { hiss(t, 'highpass', 2500, 7000, 0.7, 0.18, 0.3); tone(t + 0.25, 2900, 2800, 0.1, 0.06); },
    back: (t) => { hiss(t, 'highpass', 7000, 2500, 0.7, 0.18, 0.3); tone(t + 0.25, 1900, 1800, 0.1, 0.06); },
    whoosh: (t) => hiss(t, 'highpass', 1500, 6000, 0.7, 0.25, 0.35),
  },
];

/** Plays an event sound now, or delayMs from now. Quietly does nothing before audio is unlocked. */
export function play(name, delayMs = 0, i = 0) {
  if (muted || !ac || ac.state !== 'running' || voices >= MAX_VOICES) return;
  const now = performance.now() + delayMs;
  if (now - (lastAt[name] || -1e9) < MIN_GAP_MS[name]) return;
  lastAt[name] = now;
  noteOwnSound(now);
  VOICES[set][name](ac.currentTime + delayMs / 1000, i);
  return true;
}

/**
 * The pane landing click, used as a detent while panes move or resize. A small random
 * index varies its pitch by a few percent so a run of clicks does not sound mechanical.
 */
export const tickLog = { calls: 0, played: 0 };
export function tick() {
  tickLog.calls++;
  if (play('land', 0, Math.random() * 0.6)) tickLog.played++;
}

/** Schedules one landing tick per box at the moment its outline starts drawing. */
export function playLanding(d) {
  const now = performance.now();
  // Scheduled in advance, so the gap check uses each box's own time.
  d.boxes.forEach((b, i) => { if (b.shown) play('land', Math.max(0, b.born - now), i); });
}
