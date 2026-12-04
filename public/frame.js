// The frame gesture: both hands make an L with thumb and index finger, like a director framing
// a shot, and the armed shared screen appears inside that rectangle. Diagram mode only, and
// only while a screen is armed (Shift+S) and hidden; otherwise nothing here runs.
// Built forgiving: the other three fingers may be half open, fingertips need not touch, a short
// tracking dropout or a one frame pose break does not reset the hold. frameRead tells, for the
// H readout, exactly which check failed, so the thresholds below can be tuned from a recording.

import { panel, revealPanel } from './panel.js';
import { spotEvent } from './tags.js';

// Thresholds. Lengths are in hand sizes (wrist to middle knuckle), like the pinch; frame
// distances are in frame widths (W).
const ANGLE_MIN = 50;        // degrees between thumb and index: a loose L still counts...
const ANGLE_MAX = 130;       // ...and a wide one; a flat open hand sits lower, about 20 to 45
const THUMB_LEN = 0.45;      // thumb knuckle to tip: shorter means the thumb is folded in
const INDEX_EXT = 0.12;      // index tip this much further from the wrist than its middle joint: extended
const STRAIGHT = 0.8;        // a finger's base to tip over its summed joint lengths: below is bent
const FINGER_EXT = 0.12;     // middle, ring, little finger: extended past this like the index
const OPEN_MAX = 2;          // at most this many of those three extended, so a flat open hand is not an L
const DX_MIN = 0.12;         // corners at least this far apart sideways: a real frame, not hands together
const DX_MAX = 0.6;          // and at most this, so two hands far out at the sides are not a frame
const DY_MIN = 0.08;         // corners at least this far apart in height: diagonally opposite corners
const SPEED_MAX = 0.15;      // corners slower than this (W per second): held, not passing through
const HOLD_MS = 400;         // held this long before the screen appears
const LOST_MS = 150;         // one hand may drop out of tracking this long during the hold
const BREAK_MS = 120;        // a pose check may fail this long (one or two frames) without resetting the hold
const COOLDOWN_MS = 1000;    // after a summon, nothing for this long
const MIN_W = 0.25;          // the panel is at least this wide, however small the frame

/** Live state for the H readout: angles of the left and right hand's L, corner gaps, hold, reason. */
export const frameRead = { la: NaN, ra: NaN, dx: 0, dy: 0, hold: 0, why: '' };

const rectEl = document.getElementById('frameRect');
let holdMs = 0, lastOkAt = -1e9, firedAt = -1e9, lastT = 0;
const prev = [{ x: 0, y: 0, t: 0 }, { x: 0, y: 0, t: 0 }];
let shown = 0;   // the hairline's last opacity, so it is only written on change
let busy = false;
/** True while a frame pose is being held: other gestures of these hands must not fire meanwhile. */
export const frameBusy = () => busy;

const d = (p, a, b) => Math.hypot(p[a * 2] - p[b * 2], p[a * 2 + 1] - p[b * 2 + 1]);
const ext = (p, tip, mid, s) => (d(p, tip, 0) - d(p, mid, 0)) / s;
const straight = (p, a, b, c, e) => d(p, a, e) / (d(p, a, b) + d(p, b, c) + d(p, c, e));
// The thumb from its knuckle (2) only: the joint below it bends in every hand pose.
const straightThumb = (p) => d(p, 2, 4) / (d(p, 2, 3) + d(p, 3, 4));

/** One hand's L: { ok, angle, why, cx, cy } with the corner between the thumb base and the index base. */
function handL(h) {
  const p = h.pts, s = h.size;
  const tx = p[8] - p[4], ty = p[9] - p[5];       // thumb knuckle (2) to tip (4)
  const ix = p[16] - p[10], iy = p[17] - p[11];   // index knuckle (5) to tip (8)
  const cos = (tx * ix + ty * iy) / (Math.hypot(tx, ty) * Math.hypot(ix, iy) || 1);
  const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  const out = { ok: false, angle, why: '', cx: (p[4] + p[10]) / 2, cy: (p[5] + p[11]) / 2 };
  if (h.pinching) out.why = 'pinch';
  else if (d(p, 2, 4) / s < THUMB_LEN || straightThumb(p) < STRAIGHT) out.why = 'thumb';
  else if (ext(p, 8, 6, s) < INDEX_EXT || straight(p, 5, 6, 7, 8) < STRAIGHT) out.why = 'index';
  else if (angle < ANGLE_MIN || angle > ANGLE_MAX) out.why = 'angle';
  else if ([12, 16, 20].filter((t) => ext(p, t, t - 2, s) > FINGER_EXT).length > OPEN_MAX) out.why = 'open hand';
  else out.ok = true;
  return out;
}

/** Music mode or anything else that rules the gesture out: no hold, no hairline, the reason for the readout. */
export function frameIdle(why) {
  holdMs = 0;
  busy = false;
  frameRead.hold = 0;
  frameRead.why = why;
  hideRect();
}

/** Hides the hairline frame. */
function hideRect() {
  if (shown) { shown = 0; rectEl.style.opacity = '0'; }
}

/**
 * Call every diagram mode frame. Does the work only while a screen is armed and hidden, or the
 * readout (H) is on. Returns true while a frame pose is being held, so the page can keep other
 * gestures of these hands from firing.
 */
export function checkFrame(hands, now, W, H, readout) {
  const dt = lastT ? Math.min(now - lastT, 100) : 16;
  lastT = now;
  const armedHidden = panel.armed && !panel.active;
  if (!armedHidden && !readout) { holdMs = 0; hideRect(); return false; }
  let why = '';
  const [a, b] = hands;
  // Left and right by position on the stage, so the readout's L and R match what he sees in the edit.
  const seen = [a, b].filter((h) => h.visible && now - h.lastSeen <= LOST_MS);
  frameRead.la = frameRead.ra = NaN;
  let L = null, R = null;
  if (seen.length < 2) { why = seen.length ? 'one hand' : 'no hands'; frameRead.dx = frameRead.dy = 0; }
  else {
    const [hl, hr] = a.palmX <= b.palmX ? [a, b] : [b, a];
    L = handL(hl); R = handL(hr);
    frameRead.la = L.angle; frameRead.ra = R.angle;
    frameRead.dx = Math.abs(R.cx - L.cx) / W;
    frameRead.dy = Math.abs(R.cy - L.cy) / W;
    if (!L.ok) why = `left ${L.why}`;
    else if (!R.ok) why = `right ${R.why}`;
    else if (frameRead.dx < DX_MIN) why = 'too close';
    else if (frameRead.dx > DX_MAX) why = 'too wide';
    else if (frameRead.dy < DY_MIN) why = 'too flat';
    else {
      // Corner speeds from the last frame, in W per second.
      const cs = [L, R].map((c, i) => {
        const q = prev[i], v = q.t ? Math.hypot(c.cx - q.x, c.cy - q.y) / W / Math.max((now - q.t) / 1000, 0.008) : 0;
        q.x = c.cx; q.y = c.cy; q.t = now;
        return v;
      });
      if (Math.max(...cs) > SPEED_MAX) why = 'moving';
    }
  }
  if (!why && !armedHidden) why = panel.active ? 'screen shown' : 'not armed';
  // Corners not measured this frame: the next speed must not be taken against stale positions.
  if (why && why !== 'moving') prev[0].t = prev[1].t = 0;
  if (!why && now - firedAt < COOLDOWN_MS) why = 'cooldown';
  frameRead.why = why;

  // The hold: grows while every check passes, survives a break shorter than BREAK_MS.
  if (!why) { holdMs += dt; lastOkAt = now; } else if (now - lastOkAt > BREAK_MS) holdMs = 0;
  frameRead.hold = holdMs / 1000;
  const holding = holdMs > 0 && armedHidden;
  busy = holding;
  if (holding && L && R) {
    // The hairline between the two corners, firming up as the hold fills.
    const x0 = Math.min(L.cx, R.cx), y0 = Math.min(L.cy, R.cy), x1 = Math.max(L.cx, R.cx), y1 = Math.max(L.cy, R.cy);
    rectEl.style.transform = `translate3d(${x0.toFixed(1)}px,${y0.toFixed(1)}px,0)`;
    rectEl.style.width = `${(x1 - x0).toFixed(1)}px`;
    rectEl.style.height = `${(y1 - y0).toFixed(1)}px`;
    shown = 0.25 + 0.75 * Math.min(1, holdMs / HOLD_MS);
    rectEl.style.opacity = shown.toFixed(3);
    if (holdMs >= HOLD_MS) {
      summon(x0, y0, x1, y1, W, H);
      firedAt = now;
      holdMs = 0;
      hideRect();
    }
  } else if (now - lastOkAt > BREAK_MS) hideRect();
  return holding;
}

/** The armed screen appears inside the framed rectangle, keeping its aspect, centred, inside the stage. */
function summon(x0, y0, x1, y1, W, H) {
  const fw = (x1 - x0) / W, fh = (y1 - y0) / W;   // both in frame widths
  let w = Math.min(fw, fh * panel.aspect);
  w = Math.min(0.8, Math.max(MIN_W, w));
  const hw = w / 2, hh = w / panel.aspect * W / H / 2;   // half height in frame heights
  const cx = Math.min(1 - hw, Math.max(hw, (x0 + x1) / 2 / W));
  const cy = Math.min(1 - hh, Math.max(hh, (y0 + y1) / 2 / H));
  revealPanel(cx, cy, w, true);
  // Explain layer: the one larger tag, above the panel.
  spotEvent('screen', cx * W, (cy - hh) * H - 8);
}

/** The H readout line: angles, corner gaps in W, hold time, armed state, and the failing check. */
export function frameLine() {
  const ang = (v) => (Number.isNaN(v) ? '--' : `${Math.round(v)}°`);
  return `frame L ${ang(frameRead.la)} R ${ang(frameRead.ra)}  dx ${frameRead.dx.toFixed(2)} dy ${frameRead.dy.toFixed(2)}`
    + `  hold ${frameRead.hold.toFixed(2)} s  ${panel.armed ? 'armed' : 'not armed'}${frameRead.why && frameRead.why !== 'not armed' ? `  ${frameRead.why}` : ''}`;
}
