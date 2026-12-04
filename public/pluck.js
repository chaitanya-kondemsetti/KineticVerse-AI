// The string instrument's voice manager: three voices (V), two depths (Y: trippy, the
// default, and dry, the build-04 sound), plucks, held (bowed) notes, sympathetic notes,
// the J drone, and the voice cap. Every new note start is stamped for the clap listener.

import { audioContext, isMuted, noteOwnSound } from './sound.js';
import { NOTES, startDry, startTrippy, holdVoice, toneVoice, unholdVoice } from './voices.js';
import { buildBus, ECHO_S } from './musicbus.js';
import { followUps, pickStarts, STRUM_MS, ECHO_PHRASE } from './phrase.js';
import { METAL_KINDS, METAL_NAMES, startMetal, holdMetal, toneMetal, unholdMetal, buildMetalBus } from './metal.js';

export { NOTES, ECHO_S };
// From the fourth on: the distorted guitars and the dark synth (metal.js), with their own amp bus.
export const VOICES = ['clean guitar', 'singing lead', 'analog synth', ...METAL_NAMES];
const FIRST_METAL = 3;
const LINGER = [1.3, 1.5, 1.2, 1.6, 1.3, 1.5, 1.6];    // how long sparks hang around, per voice
const kindOf = (v) => METAL_KINDS[v - FIRST_METAL];
// Phrase mode per voice (A toggles it in music mode): on for the four new voices, off for the
// original three, remembered for the session.
const phraseOn = VOICES.map((_, i) => i >= FIRST_METAL);
const ECHO_PLAIN = [ECHO_S, 0.44];   // each bus's own echo time when phrase mode is off
/** The voice's kind for the music look: 'guitar' for the distorted guitars (amber), else 'cool'. */
export const voiceTint = () => (voice >= FIRST_METAL && kindOf(voice) !== 'darksynth' ? 'hot' : 'cool');
const MAX_VOICES = 16;             // held and sympathetic notes need room; echo is ducked as it fills

let voice = 0;
let trippy = true;
let droneOn = false;
let bus = null;
let metalBus = null;               // the distorted voices' amp space; the original bus stays as it was
const isMetal = () => voice >= FIRST_METAL;
const curBus = () => (isMetal() ? metalBus : bus);
let echoFeedback = 0.55;
const voices = [];                 // { ...voice handles, key, start, sym, held }
export const pluckLog = [];
export const symLog = [];          // sympathetic notes, for the machine checks

export const voiceName = () => VOICES[voice];
export const linger = () => LINGER[voice] * (trippy ? 1.4 : 1);
export const isTrippy = () => trippy;
export const echoFb = () => echoFeedback;
export function cycleVoice() { return selectVoice((voice + 1) % VOICES.length); }

/** Picks voice i (V cycles, 1 to 6 pick directly in music mode). The drone moves to the new voice's bus. */
export function selectVoice(i) {
  const wasMetal = isMetal();
  voice = i;
  cancelPhrases();
  syncEcho();
  if (droneOn) {
    const ac = audioContext();
    if (ac && ensureBus(ac)) {
      if (wasMetal !== isMetal()) (wasMetal ? metalBus : bus).setDrone(false);
      curBus().setDrone(true, kindOf(voice));
    }
  }
  return VOICES[voice];
}

/** Y: trippy (long notes, holds, sympathetic notes, deep space) or dry (build-04). */
export function cycleDepth() {
  trippy = !trippy;
  if (bus) { bus.setDepth(trippy); metalBus.setDepth(trippy); echoFeedback = curBus().duck(voices.length); }
  return trippy ? 'trippy' : 'dry';
}

/** J: the root and fifth pad, fading in or out over about 2 s. */
export function toggleDrone() {
  droneOn = !droneOn;
  const ac = audioContext();
  if (ac && ensureBus(ac)) { curBus().setDrone(droneOn, kindOf(voice)); if (droneOn) noteOwnSound(performance.now()); }
  return droneOn;
}

function ensureBus(ac) {
  if (!bus) { bus = buildBus(ac, trippy); metalBus = buildMetalBus(ac, trippy); echoFeedback = bus.duck(0); syncEcho(); }
  return bus;
}

export function prepareStrings() {
  const ac = audioContext();
  return !!(ac && ensureBus(ac));
}

function release(v, t) {
  v.out.gain.cancelScheduledValues(t);
  v.out.gain.setValueAtTime(v.out.gain.value, t);
  v.out.gain.linearRampToValueAtTime(0, t + 0.05);
  for (const s of v.srcs) s.stop(t + 0.06);
}

/** Drops finished voices, frees one slot if the cap is reached, and re-ducks the space. */
function makeRoom(ac, t) {
  for (let i = voices.length - 1; i >= 0; i--) if (ac.currentTime > voices[i].endAt) voices.splice(i, 1);
  if (voices.length >= MAX_VOICES) {
    // Sympathetic notes give way first, then the oldest note not held, then the oldest.
    let i = voices.findIndex((v) => v.sym);
    if (i < 0) i = voices.findIndex((v) => !v.held);
    release(voices.splice(Math.max(0, i), 1)[0], t);
  }
}

function start(ac, idx, vel, key, delay, sym) {
  const t = ac.currentTime + delay;
  noteOwnSound(performance.now() + delay * 1000);   // the clap listener must not hear our own notes as claps
  // A new note on a string that is already ringing replaces it instead of stacking.
  const old = voices.findIndex((v) => v.key === key);
  if (old >= 0) release(voices.splice(old, 1)[0], t);
  makeRoom(ac, t);
  // The distorted voices play the same way in both depths; Y only changes their space.
  const v = isMetal() ? startMetal(ac, metalBus, kindOf(voice), idx, vel, t, sym)
    : trippy ? startTrippy(ac, bus, voice, idx, vel, t, sym) : { ...startDry(ac, bus, voice, idx, vel, t), endAt: t + 6 };
  voices.push({ ...v, key, start: t, sym, held: false });
  echoFeedback = curBus().duck(voices.length);
}

/**
 * Plucks note idx. vel 0..1 sets loudness. key identifies the string: plucking the
 * same string again replaces its note. delay (seconds) keeps a fast strum in order.
 */
export function pluck(idx, vel, key, delay = 0) {
  pluckLog.push({ key, note: NOTES[idx].name, vel: +vel.toFixed(2), at: performance.now() + delay * 1000 });
  if (pluckLog.length > 200) pluckLog.shift();
  const ac = audioContext();
  if (!ac || isMuted() || ac.state !== 'running') return;
  ensureBus(ac);
  start(ac, idx, vel, key, delay, false);
  if (phraseOn[voice] && key !== 'preview') collect(ac, idx, vel, key, ac.currentTime + delay);
}

// Phrase mode. Plucks within STRUM_MS are gathered first, so a strum gives phrases to its lowest
// and highest strings only; then the follow ups are scheduled on the audio clock.
let group = null, groupTimer = 0;
const phraseTimers = new Set();
let followHook = () => {};
/** The drawing re-excites the string for each follow up: fn(key, gain), called as it sounds. */
export function setFollowHook(fn) { followHook = fn; }

function collect(ac, idx, vel, key, t) {
  if (!group) {
    group = [];
    groupTimer = setTimeout(() => {
      const items = group;
      group = null;
      for (const it of pickStarts(items)) schedulePhrase(ac, it);
    }, STRUM_MS);
  }
  group.push({ idx, vel, key, t });
}

function schedulePhrase(ac, it) {
  for (const f of followUps(it.idx, it.t, ac.currentTime + 0.02)) {
    const delay = f.t - ac.currentTime;
    // Through the normal note start (same voice, same amp, voice cap, clap guard stamp); its own
    // key, so it does not cut the plucked note short.
    start(ac, f.idx, it.vel * f.gain, `${voices.length}:${f.t}`, delay, false);
    const tm = setTimeout(() => { phraseTimers.delete(tm); followHook(it.key, f.gain); }, delay * 1000);
    phraseTimers.add(tm);
  }
}

/** C, leaving music mode, mute and a voice change: every scheduled follow up stops at once. */
export function cancelPhrases() {
  clearTimeout(groupTimer); group = null;
  for (const tm of phraseTimers) clearTimeout(tm);
  phraseTimers.clear();
  const ac = audioContext();
  if (!ac) return;
  const now = ac.currentTime;
  for (let i = voices.length - 1; i >= 0; i--) if (voices[i].start > now + 0.005) release(voices.splice(i, 1)[0], now);
}

/** A toggles phrase mode for the current voice; the echo snaps to the tempo while it is on. */
export function togglePhrase() {
  phraseOn[voice] = !phraseOn[voice];
  if (!phraseOn[voice]) cancelPhrases();
  syncEcho();
  return phraseOn[voice];
}
export const phraseState = () => phraseOn[voice];

function syncEcho() {
  if (!bus) return;
  bus.setEcho(phraseOn[voice] && !isMetal() ? ECHO_PHRASE : ECHO_PLAIN[0]);
  metalBus.setEcho(phraseOn[voice] && isMetal() ? ECHO_PHRASE : ECHO_PLAIN[1]);
}

/** A quiet answer on another string (octave or fifth away). Never on a string playing its own note. */
export function sympathetic(idx, key, delay = 0) {
  // Off for the distorted guitars: through the clipper the quiet answers turn into mud.
  // The dark synth keeps them, quiet.
  if (!trippy || (isMetal() && kindOf(voice) !== 'darksynth')) return false;
  if (voices.some((v) => v.key === key && !v.sym)) return false;
  symLog.push({ key, note: NOTES[idx].name, at: performance.now() + delay * 1000 });
  if (symLog.length > 200) symLog.shift();
  const ac = audioContext();
  if (!ac || isMuted() || ac.state !== 'running') return true;
  ensureBus(ac);
  start(ac, idx, 0.6, key, delay, true);
  return true;
}

const find = (key) => voices.find((v) => v.key === key && !v.sym);

/** The finger rests on a string it plucked: the note is bowed until unhold. */
export function hold(key) {
  const ac = audioContext(), v = find(key);
  if (!ac || !v || !(v.metal ? holdMetal(ac, v) : holdVoice(ac, v))) return false;
  v.held = true;
  return true;
}
export function holdTone(key, pos) { const ac = audioContext(), v = find(key); if (ac && v && v.held) (v.metal ? toneMetal : toneVoice)(ac, v, pos); }
export function unhold(key) {
  const ac = audioContext(), v = find(key);
  if (ac && v && v.held) { (v.metal ? unholdMetal : unholdVoice)(ac, v); v.held = false; }
}

export const voiceCount = () => voices.length;
export const heldCount = () => voices.filter((v) => v.held).length;
export const maxVoices = MAX_VOICES;

export const voiceList = () => voices;   // machine checks only
