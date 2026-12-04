// Music mode: strings stretched in the air between two pinches, plucked by a fingertip.
// Pitch comes from length (shorter is higher), snapped to the pentatonic scale in pluck.js.
// Plucks are detected in the hand tracker's frame callback on the unsmoothed fingertip,
// so they fire as soon as a camera frame is analysed, not on the next screen refresh.

import { hands, setFrameListener, HIST_LEN } from './tracking.js';
import { NOTES, pluck, prepareStrings, linger, isTrippy, cancelPhrases, setFollowHook } from './pluck.js';
import { spawn, burst, updateSparks, sparkCount } from './sparks.js';
import { THROW_MIN, FRICTION } from './gestures.js';
import { handEvent } from './tags.js';
import { play } from './sound.js';
import { musicLook, accent } from './musiclook.js';
import { afterPluck, isTouching, updateTouch, checkTouches, releaseAll, resonate, touchBusy } from './touch.js';

const L_MIN = 0.06;              // string length (frame widths) of the highest note
const L_MAX = 0.45;              // and of the lowest; longer strings stay on the lowest note
const PLUCK_MIN_SPEED = 0.25;    // W/s across the string; slower drift (or tracking jitter) does not pluck
const PLUCK_COOLDOWN_MS = 120;   // same hand, same string: ignores a jittery re-cross right after a pluck
const PINCH_QUIET_MS = 200;      // a hand that just let go of a pinch does not pluck yet
const GRAB_D = 0.9;              // grab reach in label font sizes, the same as the pluck hit distance (about 0.013 W)
const GRAB_HOLD_MS = 120;        // a pinch must last this long before it takes a string
// Played strings light up in spectrum colour by pitch: low notes red, high notes violet.
/** Spark colour index (sparks.js spectrum colours 5 to 14) for a note. */
export const hueColor = (note) => 5 + Math.round(9 * note / (NOTES.length - 1));
// Effects shared with the drawing: lightning arcs between strings and the strum bloom.
export const fx = { arcs: [], bloomAt: -1e9, recent: [] };
const BLOOM_PLUCKS = 4;          // this many plucks within 150 ms light the whole frame
const ARC_VEL = 0.55;            // a pluck this hard throws lightning to nearby strings

/** s: { ax, ay, bx, by (frame fractions), note, amp, at, held, vx, vy, creating, preset, last: [t, t] } */
export const music = { on: false, strings: [] };

let W = 1, H = 1, fs = 20;
let create = null;   // { a, b, s }: a string being stretched by two pinches
const grabs = [0, 1, 2].map(() => ({ s: null, pending: null, oax: 0, oay: 0, obx: 0, oby: 0, was: false, empty: false }));

export function setMusicStage(w, h, f) { W = w; H = h; fs = f; }
/** True while hand i holds a string (the explain layer shows "grab" then). */
export const isHoldingString = (i) => !!grabs[i].s;

const span = Math.log(L_MAX / L_MIN);
/** Note index for a string length in px: log scale, shorter is higher. */
function noteFor(lenPx) {
  const t = Math.min(1, Math.max(0, Math.log(Math.max(lenPx / W, 1e-4) / L_MIN) / span));
  return Math.round((1 - t) * (NOTES.length - 1));
}
const lengthFor = (idx) => L_MIN * Math.exp(span * (1 - idx / (NOTES.length - 1)));

function makeString(ax, ay, bx, by, note, preset) {
  return { ax, ay, bx, by, note, amp: 0, at: -1e9, held: false, vx: 0, vy: 0, creating: false, preset, last: [-1e9, -1e9],
    pv: 0.5, c2: 0, c3: 0 };   // pluck point along the string and its overtone weights
}

/** Eight tuned strings, low ones in the left third and high ones in the right, like a harp. */
export function dropPreset() {
  music.strings = music.strings.filter((s) => !s.preset);
  const notes = [0, 4, 7, 8, 10, 12, 13, 15];   // G2 D3 G3 Bb3 D4 G4 Bb4 D5: a slow strum is a G minor opening
  notes.forEach((n, i) => {
    const x = i < 4 ? 0.06 + i * 0.055 : 0.775 + (i - 4) * 0.055;
    const half = lengthFor(n) * W / H / 2;
    music.strings.push(makeString(x, 0.5 - half, x, 0.5 + half, n, true));
  });
  play('open');
}

export function clearStrings() {
  cancelPhrases();
  releaseAll();
  if (music.strings.length) play('whoosh');
  music.strings = [];
  create = null;
}

function distToString(s, px, py) {
  const ax = s.ax * W, ay = s.ay * H, dx = s.bx * W - ax, dy = s.by * H - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Edit gestures in music mode: move, throw, and stretch new strings. Returns true while anything moves. */
export function updateMusic(pointers, now, dt) {
  checkTouches(hands);
  for (let i = 0; i < pointers.length; i++) {
    const p = pointers[i], g = grabs[i];
    const pinch = p.visible && p.pinching;
    if (pinch && !g.was) {
      // A grab must start on the string (within the pluck hit distance), from a hand that
      // is not plucking or bowing, and is only taken after the pinch has held 120 ms.
      const s = i < 2 && touchBusy(i) ? null
        : music.strings.find((q) => !q.held && !q.creating && distToString(q, p.x, p.y) < fs * GRAB_D);
      if (s) g.pending = { s, at: now };
      else {
        g.empty = true;
        for (let j = 0; j < pointers.length; j++) {
          if (j === i || !grabs[j].empty || !pointers[j].pinching || create) continue;
          const q = pointers[j];
          const s2 = makeString(q.x / W, q.y / H, p.x / W, p.y / H, noteFor(Math.hypot(p.x - q.x, p.y - q.y)), false);
          s2.creating = true;
          music.strings.push(s2);
          create = { a: j, b: i, s: s2 };
        }
      }
    } else if (!pinch && g.was) {
      g.empty = false;
      g.pending = null;
      if (g.s) {
        const s = g.s;
        s.held = false; g.s = null;
        if (Math.hypot(p.vx / W, p.vy / W) > THROW_MIN) { s.vx = p.vx / W; s.vy = p.vy / H; play('whoosh'); handEvent(i, 'throw'); } else play('release');
      }
    }
    if (g.pending && pinch && now - g.pending.at >= GRAB_HOLD_MS) {
      const s = g.pending.s;
      g.pending = null;
      if (!s.held && distToString(s, p.x, p.y) < fs * GRAB_D * 1.5) {
        g.s = s; s.held = true; s.vx = s.vy = 0;
        g.oax = s.ax * W - p.x; g.oay = s.ay * H - p.y; g.obx = s.bx * W - p.x; g.oby = s.by * H - p.y;
        play('grab');
        handEvent(i, 'grab');
      }
    }
    if (g.s && pinch) {
      const s = g.s;
      s.ax = (p.x + g.oax) / W; s.ay = (p.y + g.oay) / H; s.bx = (p.x + g.obx) / W; s.by = (p.y + g.oby) / H;
    }
    g.was = pinch;
  }
  if (create) updateCreate(pointers);
  let moving = !!create;
  for (const s of music.strings) {
    if (s.held || (!s.vx && !s.vy)) continue;
    moving = true;
    s.ax += s.vx * dt; s.bx += s.vx * dt; s.ay += s.vy * dt; s.by += s.vy * dt;
    const f = Math.exp(-FRICTION * dt);
    s.vx *= f; s.vy *= f;
    if (Math.hypot(s.vx, s.vy) < 0.01) s.vx = s.vy = 0;
    const mx = (s.ax + s.bx) / 2, my = (s.ay + s.by) / 2;
    if (mx < -0.02 || mx > 1.02 || my < -0.02 || my > 1.02) s.gone = true;   // thrown out of the frame
  }
  if (music.strings.some((s) => s.gone)) music.strings = music.strings.filter((s) => !s.gone);
  updateSparks(dt);
  // Strings glow for as long as they audibly ring, so keep drawing that long.
  const ring = isTrippy() ? 12000 : 4000;
  return moving || sparkCount() > 0 || grabs.some((g) => g.s)
    || music.strings.some((s) => now - s.at < ring || s.bowed || now - (s.symAt || -1e9) < ring);
}

function updateCreate(pointers) {
  const { a, b, s } = create;
  const ga = grabs[a], gb = grabs[b];
  const A = pointers[a], B = pointers[b];
  if (!ga.was || !gb.was) {
    // Released: keep it if it is long enough to see and play, otherwise drop it.
    s.creating = false;
    if (Math.hypot((s.bx - s.ax) * W, (s.by - s.ay) * H) < L_MIN * W * 0.6) music.strings.splice(music.strings.indexOf(s), 1);
    else {
      play('release');
      // Lock-in: a soft spray of sparks off both sides along the whole string.
      const ax = s.ax * W, ay = s.ay * H, ex = s.bx * W - ax, ey = s.by * H - ay, len = Math.hypot(ex, ey) || 1;
      // In the arc look: fewer, faster, short lived, white with a little accent.
      const arc = musicLook.arc, n = arc ? 14 : 36, tint = arc ? accent() : hueColor(s.note);
      for (let k = 0; k < n; k++) {
        const f = Math.random(), side = k % 2 ? 1 : -1, sp = W * (arc ? 0.08 + Math.random() * 0.08 : 0.03 + Math.random() * 0.06);
        spawn(ax + ex * f, ay + ey * f, -ey / len * sp * side, ex / len * sp * side, arc ? 0.2 + Math.random() * 0.15 : 0.4 + Math.random() * 0.4, k % 3 ? 0 : tint);
      }
    }
    ga.empty = gb.empty = false;
    create = null;
    return;
  }
  s.ax = A.x / W; s.ay = A.y / H; s.bx = B.x / W; s.by = B.y / H;
  // A faint shimmer of particles along the string while it is being stretched.
  for (let k = 0; k < (musicLook.arc ? 1 : 2); k++) {
    const f = Math.random();
    spawn(A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f, (Math.random() - 0.5) * W * 0.03, -Math.random() * W * 0.03,
      0.3 + Math.random() * 0.3, Math.random() < 0.7 ? 0 : musicLook.arc ? accent() : hueColor(s.note));
  }
  const n = noteFor(Math.hypot(A.x - B.x, A.y - B.y));
  // A quiet preview on every scale step, so he can tune by ear while stretching.
  if (n !== s.note) { s.note = n; pluck(n, 0.12, 'preview'); s.amp = 0.25; s.at = performance.now(); }
}

/** Called by the tracker right after each new hand sample: checks fingertip crossings. */
function onHandSample(slot, t) {
  if (!music.on) return;
  const hi = hands.indexOf(slot);
  updateTouch(slot, hi, t, W, H, fs);   // a resting finger bows the string it plucked
  if (slot.pinching || t - slot.lastPinchAt < PINCH_QUIET_MS) return;
  const dt = (slot.tipT - slot.prevTipT) / 1000;
  if (dt <= 0) return;
  const p0x = slot.prevTipX, p0y = slot.prevTipY;
  const dx = slot.tipX - p0x, dy = slot.tipY - p0y;
  const hits = [];
  for (const s of music.strings) {
    if (s.creating || s.held || t - s.last[hi] < PLUCK_COOLDOWN_MS || isTouching(hi, s)) continue;
    const ax = s.ax * W, ay = s.ay * H, ex = s.bx * W - ax, ey = s.by * H - ay;
    // The fingertip's path since the last frame as a segment, tested against the string segment,
    // so a fast finger that jumps over the thin line between frames still plucks it.
    const den = dx * ey - dy * ex;
    if (!den) continue;
    const u = ((ax - p0x) * ey - (ay - p0y) * ex) / den;   // along the finger path
    const v = ((ax - p0x) * dy - (ay - p0y) * dx) / den;   // along the string
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const across = Math.abs(den) / Math.hypot(ex, ey) / dt / W;   // speed across the string, W/s
    if (across < PLUCK_MIN_SPEED) continue;
    hits.push({ s, u, v, across });
  }
  if (!hits.length) return;
  hits.sort((h1, h2) => h1.u - h2.u);
  // Several strings crossed in one camera frame (a fast strum): the first sounds now, the
  // rest follow in crossing order a few ms apart. All of them finish before the next
  // frame's notes start, so the order holds across frames too.
  const step = Math.min(0.008, dt / hits.length);
  for (let r = 0; r < hits.length; r++) {
    const h = hits[r];
    const delay = r * step;
    const vel = Math.min(1, Math.max(0.15, h.across / 3));
    h.s.last[hi] = t;
    lastPluck[hi] = t;
    h.s.amp = vel;
    h.s.at = t + delay * 1000;
    pluck(h.s.note, vel, h.s, delay);
    // Standing wave shape from where it was plucked: overtone n weighs sin(n pi v) / n^2.
    h.s.pv = h.v;
    h.s.c2 = Math.sin(2 * Math.PI * h.v) / 4;
    h.s.c3 = Math.sin(3 * Math.PI * h.v) / 9;
    // Flare at the crossing and sparks thrown along the finger's direction; louder means more and faster.
    const cx = p0x + dx * h.u, cy = p0y + dy * h.u;
    const lm = linger();
    h.s.flareX = cx; h.s.flareY = cy;
    if (musicLook.arc) {
      // A welding spray: few short white lines thrown along the pluck, a few in the accent,
      // fast and gone in about 250 to 400 ms.
      burst(cx, cy, dx, dy, Math.round(6 + 14 * vel), W * (0.45 + 0.7 * vel), 0.3, accent(), 0.55, 0.2, false);
    } else {
      const col = hueColor(h.s.note);
      burst(cx, cy, dx, dy, Math.round(30 + 80 * vel), W * (0.2 + 0.65 * vel), 0.8, col, lm, 0.75);
      burst(cx, cy, dx, dy, Math.round(10 + 30 * vel), W * (0.1 + 0.25 * vel), Math.PI, col, lm, 0.75);
    }
    if (vel >= ARC_VEL) arcsFrom(h.s, cx, cy, t + delay * 1000);
    fx.recent.push(t);
    resonate(h.s, music.strings, t, delay);
  }
  afterPluck(hi, hits[hits.length - 1].s, t);
  // A hard strum through many strings: the whole frame blooms.
  while (fx.recent.length && t - fx.recent[0] > 150) fx.recent.shift();
  if (fx.recent.length >= BLOOM_PLUCKS && t - fx.bloomAt > 400) fx.bloomAt = t;
}

/** Lightning from a hard pluck to the (up to two) nearest strings within 0.18 W. */
function arcsFrom(src, x, y, at) {
  const near = [];
  for (const s of music.strings) {
    if (s === src || s.creating) continue;
    const d = distToString(s, x, y);
    if (d < W * 0.18) near.push({ s, d });
  }
  near.sort((a, b) => a.d - b.d);
  for (const n of near.slice(0, 2)) {
    // Arc ends on the closest point of the other string.
    const ax = n.s.ax * W, ay = n.s.ay * H, ex = n.s.bx * W - ax, ey = n.s.by * H - ay;
    const k = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    if (fx.arcs.length >= 16) fx.arcs.shift();
    fx.arcs.push({ x1: x, y1: y, x2: ax + ex * k, y2: ay + ey * k, at, col: hueColor(src.note) });
  }
}

const lastPluck = [-1e9, -1e9];   // per hand, for telling a strum from a clear
/** When the given hand last plucked a string (clap.js: a playing hand is not clapping). */
export const lastPluckAt = (hi) => lastPluck[hi];

/**
 * Swipe veto in music mode: a hand that plucked a string, or whose palm path crossed one,
 * since the given time was strumming, so its motion must not clear the strings.
 */
export function strumVeto(slot, since) {
  const hi = hands.indexOf(slot);
  if (lastPluck[hi] >= since) return true;
  const h = slot.hist, n = Math.min(slot.hn, HIST_LEN);
  for (let a = slot.hn - n; a < slot.hn - 1; a++) {
    const i = (a % HIST_LEN) * 4, j = ((a + 1) % HIST_LEN) * 4;
    if (h[j] < since) continue;
    const px = h[i + 1], py = h[i + 2], dx = h[j + 1] - px, dy = h[j + 2] - py;
    for (const s of music.strings) {
      const ax = s.ax * W, ay = s.ay * H, ex = s.bx * W - ax, ey = s.by * H - ay;
      const den = dx * ey - dy * ex;
      if (!den) continue;
      const u = ((ax - px) * ey - (ay - py) * ex) / den, v = ((ax - px) * dy - (ay - py) * dx) / den;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return true;
    }
  }
  return false;
}

/** The swipe in music mode: every free string flies off sideways and leaves the frame. */
export function flingStrings(dir) {
  for (const s of music.strings) if (!s.held && !s.creating) { s.vx = dir * (2.6 + Math.random() * 0.6); s.vy = (Math.random() - 0.5) * 0.3; }
  if (music.strings.length) play('whoosh');
}
setFrameListener(onHandSample);

// Phrase mode: each follow up note re-excites the string that was plucked, smaller, with a
// faint spark, so the viewer sees the phrase come from the string he touched.
setFollowHook((s, gain) => {
  if (!s || s.ax === undefined || !music.strings.includes(s)) return;
  const now = performance.now();
  s.amp = Math.max(s.amp * Math.exp(-(now - s.at) / 1500), 0.35 * gain);
  s.at = now;
  const x = (s.ax + (s.bx - s.ax) * s.pv) * W, y = (s.ay + (s.by - s.ay) * s.pv) * H;
  s.flareX = x; s.flareY = y;
  if (musicLook.arc) burst(x, y, 0, -1, 3, W * 0.25 * gain, 1.2, accent(), 0.45, 0.5, false);
  else burst(x, y, 0, -1, 8, W * 0.15 * gain, 1.4, hueColor(s.note), linger() * 0.6, 0.6);
});

export function enterMusic() { music.on = true; prepareStrings(); }
export function leaveMusic() {
  music.on = false;
  cancelPhrases();
  releaseAll();
  for (const g of grabs) { if (g.s) g.s.held = false; g.s = null; g.empty = false; }
  if (create) { create.s.creating = false; create = null; }
}
