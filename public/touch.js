// Fingers resting on strings, and strings answering each other.
// Hold: after a pluck, if that fingertip stays within the string's hit distance for
// 150 ms, the note is bowed: it sustains while the finger stays, its tone follows the
// finger along the string, and it lets go with the long tail when the finger leaves.
// While a finger rests on a string it plucked, that string cannot be re-plucked by it.
// Sympathy: a pluck makes strings an octave or a fifth away answer quietly. Only plucks
// do this, so sympathetic notes never chain.

import { NOTES, hold, holdTone, unhold, sympathetic } from './pluck.js';
import { spawn } from './sparks.js';
import { musicLook } from './musiclook.js';

const HOLD_MS = 150;
const NEAR = 0.9;          // hit distance, in label font sizes (about 0.023 W at 1080p)
const LEAVE = 1.4;         // once held, the finger may wander this far before letting go
const SPARK_MS = 70;       // a slow stream of sparks under a held finger

const touch = [null, null];   // per hand: { s, since, held, sparkAt }

/** Distance (px) from a point to a string, and where along it (0..1) the nearest point is. */
function near(s, px, py, W, H, out) {
  const ax = s.ax * W, ay = s.ay * H, dx = s.bx * W - ax, dy = s.by * H - ay;
  const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  out.d = Math.hypot(px - ax - dx * k, py - ay - dy * k);
  out.k = k;
  return out;
}
const N = { d: 0, k: 0 };

function end(hi) {
  const tc = touch[hi];
  if (!tc) return;
  if (tc.held) { unhold(tc.s); tc.s.bowed = Math.max(0, (tc.s.bowed || 0) - 1); }
  touch[hi] = null;
}

/** Called after a hand plucks: the last string it crossed is the one it may rest on. */
export function afterPluck(hi, s, t) {
  if (touch[hi] && touch[hi].s !== s) end(hi);
  if (!touch[hi]) touch[hi] = { s, since: t, held: false, sparkAt: 0 };
  else touch[hi].since = t;
}

export const isTouching = (hi, s) => !!touch[hi] && touch[hi].s === s;
/** A hand resting on (or just after plucking) a string is playing, so it does not grab. */
export const touchBusy = (hi) => !!touch[hi];

/** Per hand sample (raw fingertip): starts, steers or ends a hold. */
export function updateTouch(slot, hi, t, W, H, fs) {
  const tc = touch[hi];
  if (!tc) return;
  if (slot.pinching || tc.s.gone) return end(hi);
  near(tc.s, slot.tipX, slot.tipY, W, H, N);
  if (N.d > fs * (tc.held ? LEAVE : NEAR)) return end(hi);
  if (!tc.held && t - tc.since >= HOLD_MS && hold(tc.s)) {
    tc.held = true;
    tc.s.bowed = (tc.s.bowed || 0) + 1;
  }
  if (!tc.held) return;
  holdTone(tc.s, N.k);
  tc.s.bowK = N.k;
  if (t - tc.sparkAt > SPARK_MS) {
    tc.sparkAt = t;
    // The arc look shows a held note as a still bright point on the string, no stream of sparks.
    if (!musicLook.arc) spawn(slot.tipX, slot.tipY, (Math.random() - 0.5) * W * 0.04, -W * (0.02 + Math.random() * 0.04), 0.6 + Math.random() * 0.4, 1);
  }
}

/** Every frame: a hand that is gone, or a string that was removed, lets go. */
export function checkTouches(hands) {
  for (let hi = 0; hi < 2; hi++) if (touch[hi] && (!hands[hi].visible || touch[hi].s.gone)) end(hi);
}

export function releaseAll() { end(0); end(1); }

/** Strings an octave or a fifth away from the plucked one answer quietly. */
export function resonate(src, strings, now, delay) {
  const m = NOTES[src.note].midi;
  for (const o of strings) {
    if (o === src || o.creating) continue;
    const diff = Math.abs(NOTES[o.note].midi - m);
    if ((diff === 7 || diff === 12) && sympathetic(o.note, o, delay)) o.symAt = now + delay * 1000;
  }
}
