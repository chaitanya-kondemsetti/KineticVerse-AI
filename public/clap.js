// A clap toggles music mode. This is the camera path (the sound path is clapsound.js;
// both go through claimClap, so one clap toggles once). It reads the raw, unsmoothed
// palm samples that swipe.js also reads. A clap is two open hands closing fast from clearly apart
// and ending in contact; contact is either the palms meeting or the tracker
// losing a hand right after the fast approach, since touching hands usually merge.
// Also owns the small ring of light that answers a clap.

import { hands, HIST_LEN } from './tracking.js';

// Thresholds. Distances in frame widths (W), speeds in W per second.
export const START_DIST = 0.20;     // palms must have been at least this far apart just before
export const CLOSE_SPEED = 0.9;     // palm distance must shrink at least this fast; resting or praying hands stay far below
const SPEED_WINDOW_MS = 110;        // the closing speed is measured over this much history (3 camera frames)
const START_MEMORY_MS = 450;        // how long ago the start distance may have been seen
const MIN_SHARE = 0.2;              // each hand must do at least this share of the closing, so a swipe past a still hand is no clap
const OPEN_SHARE = 0.5;             // share of recent samples showing an open hand; lenient because fast hands blur
const MAX_PINCH_SAMPLES = 1;        // more pinching samples than this: it is the back gesture or a two-pinch stretch
const CONTACT_PALMS = 1.0;          // contact: palm centres closer than this many palm sizes
const LOSS_MS = 70;                 // no new sample for this long: the tracker lost the hand
const LOSS_AFTER_MS = 120;          // a loss this soon after a fast approach counts as contact
const LOSS_MAX_DIST = 0.16;         // and only if the palms were already this close when last seen
const COOLDOWN_MS = 600;            // one clap, one toggle; short enough that a missed clap can be repeated at once
const REARM_DIST = 0.15;            // hands must be this far apart again before the next clap can count
const PLUCK_QUIET_MS = 200;         // music mode: a hand that just plucked a string was playing, not clapping
const VETO_MS = 500;                // a clap's own motion must not also be read as a clearing swipe

/** Last values, for the readout shown with the hand skeleton (H). */
export const clapRead = { speed: 0, start: 0, peak: 0, peakAt: 0, fired: 0 };

let armed = false, lastFire = -1e9, fastAt = -1e9, fastDist = 0, midX = 0, midY = 0;
let farDist = 0, farAt = -1e9;
const tally = { open: 0, pinch: 0, count: 0 };

const newest = (slot) => ((slot.hn - 1) % HIST_LEN) * 4;
/** Index of the oldest sample not older than since. */
function sampleAt(slot, since) {
  const n = Math.min(slot.hn, HIST_LEN);
  let i = newest(slot);
  for (let a = slot.hn - 2; a >= slot.hn - n; a--) {
    const j = (a % HIST_LEN) * 4;
    if (slot.hist[j] < since) break;
    i = j;
  }
  return i;
}
function countFlags(slot, since) {
  const n = Math.min(slot.hn, HIST_LEN);
  tally.open = tally.pinch = tally.count = 0;
  for (let a = slot.hn - n; a < slot.hn; a++) {
    const j = (a % HIST_LEN) * 4;
    if (slot.hist[j] < since) continue;
    tally.count++;
    if (slot.hist[j + 3] & 1) tally.open++;
    if (slot.hist[j + 3] & 2) tally.pinch++;
  }
  return tally.count > 0 && tally.open / tally.count >= OPEN_SHARE && tally.pinch <= MAX_PINCH_SAMPLES;
}

/**
 * The one gate both clap paths pass: true if a clap may toggle now, and then the
 * cooldown starts and the hands must part before the camera path can count again.
 */
export function claimClap(now) {
  if (now - lastFire < COOLDOWN_MS) return false;
  lastFire = clapRead.fired = now;
  armed = false;
  farDist = 0;
  return true;
}

/** True around a clap, so swipe.js does not also clear the screen with the same motion. */
export function clapVeto() {
  const now = performance.now();
  return now - fastAt < VETO_MS || now - lastFire < VETO_MS;
}

/**
 * Call every frame. Returns the clap point { x, y } (stage px) when a clap just
 * happened, else null. pluckedAt(handIndex), when given, is the time that hand
 * last plucked a string.
 */
export function checkClap(now, W, pluckedAt) {
  const a = hands[0], b = hands[1];
  if (!a.hn || !b.hn) return null;
  const ha = a.hist, hb = b.hist, ia = newest(a), ib = newest(b);
  const lost = now - ha[ia] > LOSS_MS || now - hb[ib] > LOSS_MS;
  let contact = false;
  if (!lost) {
    const dist = Math.hypot(ha[ia + 1] - hb[ib + 1], ha[ia + 2] - hb[ib + 2]);
    if (dist >= REARM_DIST * W) armed = true;
    // Widest the hands were in the recent past: where this approach started from.
    if (dist >= farDist || now - farAt > START_MEMORY_MS) { farDist = dist; farAt = now; }
    const since = Math.min(ha[ia], hb[ib]) - SPEED_WINDOW_MS;
    const ja = sampleAt(a, since), jb = sampleAt(b, since);
    const dt = Math.min(ha[ia] - ha[ja], hb[ib] - hb[jb]) / 1000;
    let speed = 0, both = false;
    if (dt > 0.02) {
      const ex = hb[jb + 1] - ha[ja + 1], ey = hb[jb + 2] - ha[ja + 2], then = Math.hypot(ex, ey) || 1;
      speed = (then - dist) / dt / W;
      // How far each palm moved along the line between them, toward the other.
      const moveA = ((ha[ia + 1] - ha[ja + 1]) * ex + (ha[ia + 2] - ha[ja + 2]) * ey) / then;
      const moveB = -((hb[ib + 1] - hb[jb + 1]) * ex + (hb[ib + 2] - hb[jb + 2]) * ey) / then;
      both = moveA >= MIN_SHARE * (moveA + moveB) && moveB >= MIN_SHARE * (moveA + moveB);
    }
    clapRead.speed = speed; clapRead.start = farDist / W;
    if (speed > clapRead.peak || now - clapRead.peakAt > 2000) { clapRead.peak = speed; clapRead.peakAt = now; }
    if (speed >= CLOSE_SPEED && both && farDist >= START_DIST * W && countFlags(a, since - 40) && countFlags(b, since - 40)) {
      fastAt = now; fastDist = dist;
      midX = (ha[ia + 1] + hb[ib + 1]) / 2; midY = (ha[ia + 2] + hb[ib + 2]) / 2;
    }
    contact = dist < CONTACT_PALMS * Math.max(a.size, b.size) && now - fastAt <= LOSS_AFTER_MS;
  } else {
    contact = now - fastAt <= LOSS_AFTER_MS + LOSS_MS && fastDist <= LOSS_MAX_DIST * W;
  }
  if (!contact || !armed) return null;
  if (pluckedAt && (now - pluckedAt(0) < PLUCK_QUIET_MS || now - pluckedAt(1) < PLUCK_QUIET_MS)) return null;
  return claimClap(now) ? { x: midX, y: midY } : null;
}

// Fusion with the sound path: the camera saw the palms close, or closing, near the sound.
const NEAR_DIST = 0.22;             // palms closer than this (W) within the window
const NEAR_CLOSING = 0.05;          // or their distance shrank by at least this much (W) within it
const NEAR_WINDOW_MS = 300;         // around the sound, both ways

/**
 * What the camera saw around a sound at perfAt: { near, dist } with near true when both
 * palms were within 0.22 W of each other, or approaching by 0.05 W, within 300 ms.
 * A hand lost right after being close counts, since its last samples were close.
 */
export function handsNear(perfAt, W) {
  const a = hands[0], b = hands[1];
  const res = { near: false, dist: null };
  if (!a.hn || !b.hn) return res;
  let minD = Infinity, first = null, last = null;
  const na = Math.min(a.hn, HIST_LEN), nb = Math.min(b.hn, HIST_LEN);
  for (let p = a.hn - na; p < a.hn; p++) {
    const i = (p % HIST_LEN) * 4, t = a.hist[i];
    if (Math.abs(t - perfAt) > NEAR_WINDOW_MS) continue;
    // The b sample closest in time to this a sample.
    let bestJ = -1, bestDt = 40;
    for (let q = b.hn - nb; q < b.hn; q++) {
      const j = (q % HIST_LEN) * 4, dt = Math.abs(b.hist[j] - t);
      if (dt < bestDt) { bestDt = dt; bestJ = j; }
    }
    if (bestJ < 0) continue;
    const d = Math.hypot(a.hist[i + 1] - b.hist[bestJ + 1], a.hist[i + 2] - b.hist[bestJ + 2]);
    if (d < minD) minD = d;
    if (first === null) first = d;
    last = d;
  }
  if (minD === Infinity) return res;
  res.dist = +(minD / W).toFixed(3);
  res.near = minD < NEAR_DIST * W || first - last >= NEAR_CLOSING * W;
  return res;
}

const ring = document.getElementById('clapRing');
/**
 * One soft ring of light at the clap point. Entering music mode it starts bright
 * and small and opens out as it fades; leaving, the same ring closes in and
 * brightens toward the point as the panes return.
 */
export function clapRing(x, y, entering) {
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  ring.className = '';
  void ring.offsetWidth;   // restarts the animation when two claps follow each other
  ring.className = entering ? 'open' : 'close';
}
