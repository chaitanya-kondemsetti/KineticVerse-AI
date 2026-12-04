// Gestures on top of the pointers (two hands and the mouse): grab and move,
// throw with momentum, two-hand pull-open, two-hand push back, two-hand panel
// resize, and the open-hand swipe that clears everything.
// Items are boxes of the current diagram, the screen panel and the live pane of W (live.js);
// all carry x, y, vx, vy, held. The panel and the live pane are "floats": sized by w and aspect.

import { hands } from './tracking.js';
import { hitTest, removeBox } from './diagram.js';
import { currentDiagram, openBox, goBack, goForward } from './levels.js';
import { panel, panelHit, place, hidePanel } from './panel.js';
import { frameBusy } from './frame.js';
import { reveal } from './reveal.js';
import { setRing } from './holdring.js';

// Hold to reveal, in step by step reveal while panes are still hidden: one hand holds a still
// pinch anywhere, a ring fills, and the next pane comes in. It replaced the quick air click as
// the main trigger because real quick pinches were missed; the air click still works too.
const HOLD_MS = 600;        // the pinch held this long reveals: long enough not to happen by accident
const HOLD_MOVE = 0.035;    // and stays within this (W) of where it started; real hands drift a little
const RING_FROM_MS = 150;   // the ring shows from here, so quick clicks and grabs never flash it
import { live, liveHit, placeLive } from './live.js';
import { play, tick } from './sound.js';
import { checkSwipe, swipeRead } from './swipe.js';
import { clapVeto } from './clap.js';
import { handEvent, spotEvent, lifted, aboveHands } from './tags.js';

const isFloat = (it) => it === panel || it === live;
const placeFloat = (it) => (it === panel ? place() : placeLive());

// Thresholds in frame widths (W) so they hold at any window size and camera distance.
const OPEN_PULL = 0.2;          // hands must move this much further apart than where they started
const SECOND_HAND_REACH = 0.14; // second hand may pinch this far outside the held item and still join
// Back and forward: two pinches on empty space, pushed together or pulled apart.
const NAV_TRAVEL = 0.08;        // distance change that triggers (W); was 0.15 until build-09
const NAV_BACK_START = 0.12;    // back needs the pinches at least this far apart at the start, so there is room to push
const NAV_LOST_TRAVEL = 0.05;   // a hand lost while closing counts as back once this much closing is done
const NAV_DROP_MS = 300;        // a pinch flag may be off this long mid gesture without resetting it (a 200 ms flicker plus the smoothing lag)
const NAV_PAIR_MS = 400;        // the second pinch may start this long after the first one flickered open
export const THROW_MIN = 0.45;         // release faster than this (W per second) keeps moving
export const FRICTION = 2.4;           // per second; a 1 W/s throw glides about 0.4 W
const FLING_FRICTION = 0.5;     // clear-all flings glide far enough to leave the frame
// Air click (next step in reveal mode): one pinch on empty space, released within 300 ms,
// moved less than 0.02 W, with no other pinch at any point. Grabs and two-hand moves never count.
const CLICK_MS = 300;
const CLICK_MOVE = 0.02;

// Detent clicks while a pane or the panel moves or resizes: one per 0.04 W of travel
// (measured from the last click, so jitter that never gets 0.04 W away stays silent), one
// per 7 percent of size change, and never more than 12 per second.
const TICK_STEP = 0.04;
const TICK_SCALE = Math.log(1.07);
const TICK_MIN_MS = 1000 / 12;
let lastTick = -1e9;
function detent() {
  const now = performance.now();
  if (now - lastTick < TICK_MIN_MS) return false;
  lastTick = now;
  tick();
  return true;
}

export const mouse = { visible: false, pinching: false, x: 0, y: 0, vx: 0, vy: 0, lastMove: 0 };
export const pointers = [hands[0], hands[1], mouse];
const grabs = pointers.map(() => ({ item: null, offX: 0, offY: 0, was: false, empty: false, clickAt: 0, clickX: 0, clickY: 0, clickOk: false }));
let onAirClick = () => {};
export function setAirClick(fn) { onAirClick = fn; }
let holdVeto = () => false;   // the page's own vetoes for a hold (Space held for speech)
export function setHoldVeto(fn) { holdVeto = fn; }
/** True while there are panes left to reveal step by step: the only time a hold does anything. */
const revealPending = () => { const d = currentDiagram(); return reveal.on && !!d && d.revealed < d.order.length; };
/** True while hand i's hold ring is filling: the explain layer shows "hold" then. */
export const isHoldFilling = (i) => !!grabs[i].hold && !grabs[i].hold.done && performance.now() - grabs[i].hold.at >= RING_FROM_MS;
let duo = null;   // a two-hand gesture in progress
const swipe = { lastAt: 0 };   // the swipe itself is measured in swipe.js
let W = 1, H = 1, fs = 20;

// click: the last air click verdict for the H readout, so a missed step is explained on screen.
export const gestureState = { duo: () => duo && duo.mode, lastSwipe: 0, nav: { state: 'idle', travel: 0, need: NAV_TRAVEL }, click: '' };
let navLock = false;   // after a back or forward, both pinches must open before the next one

export function setGestureStage(w, h, f) { W = w; H = h; fs = f; }

/** True while pointer i holds a pane or the panel (the explain layer shows "grab" then). */
export const isHolding = (i) => !!grabs[i].item;

/** Lets go of everything, for example when the diagram is replaced. */
export function dropGrabs() {
  for (const g of grabs) { if (g.item) g.item.held = false; g.item = null; g.empty = false; g.pending = null; g.hold = null; }
  setRing(0, 0, 0, null); setRing(1, 0, 0, null);
  duo = null;
}

/**
 * A pinch that started on a pane while revealing turns into a normal grab. The offset is taken
 * from the pinch start, so the pane sits under the hand exactly as if it had been grabbed then.
 */
function takePending(i, p, g) {
  const item = g.pending;
  g.pending = null;
  if (item.held || item.gone) return;
  g.item = item;
  item.held = true;
  item.vx = item.vy = 0;
  g.offX = item.x * W - g.startX;
  g.offY = item.y * H - g.startY;
  g.tickX = p.x; g.tickY = p.y;
  play('grab');
  handEvent(i, 'grab');
}

/** Ends hand i's hold, with its verdict for the readout. */
function endHold(i, g, verdict) {
  if (g.hold && !g.hold.done && verdict) gestureState.click = verdict;
  g.hold = null;
  setRing(i, 0, 0, null);
}

/** Each frame while hand i pinches with a hold running: cancel, fill the ring, or reveal. */
function updateHold(i, p, g, now) {
  const h = g.hold;
  if (h.done) return;
  const other = pointers.some((q, j) => j !== i && q.visible && q.pinching);
  if (other || frameBusy() || holdVeto() || duo || !revealPending()) {
    // Two hands are back, forward or pull open; a pending pane goes to the grab that may follow.
    if (g.pending && other) takePending(i, p, g);
    endHold(i, g, other ? 'hold: two hands' : 'hold: vetoed');
    return;
  }
  if (Math.hypot(p.x - h.x, p.y - h.y) / W > HOLD_MOVE) {
    // Moved: a pane under the pinch becomes a normal drag, an empty pinch simply cancels.
    if (g.pending) takePending(i, p, g);
    endHold(i, g, 'hold: moved');
    return;
  }
  const ms = now - h.at;
  gestureState.click = `hold ${(ms / 1000).toFixed(2)} s`;
  if (ms >= RING_FROM_MS) setRing(i, h.x, h.y, Math.min(1, (ms - RING_FROM_MS) / (HOLD_MS - RING_FROM_MS)));
  if (ms >= HOLD_MS) {
    // One reveal per hold: done stays set until the pinch is released. Never a grab after this.
    h.done = true;
    gestureState.click = 'hold ok';
    setRing(i, 0, 0, null);
    onAirClick();
    spotEvent('next', h.x, lifted(h.y));
  }
}

const halfW = (it) => (isFloat(it) ? it.w / 2 : (it.w + it.sw) / 2 / W);
const halfH = (it) => (isFloat(it) ? it.w * W / it.aspect / 2 / H : (it.h + it.sh) / 2 / H);

/** Distance (px) from a point to an item's rectangle, 0 when inside. */
function distToItem(it, px, py) {
  const dx = Math.max(0, Math.abs(px - it.x * W) - halfW(it) * W);
  const dy = Math.max(0, Math.abs(py - it.y * H) - halfH(it) * H);
  return Math.hypot(dx, dy);
}

function startDuo(mode, item, a, b) {
  const pa = pointers[a], pb = pointers[b];
  duo = { mode, item, a, b, startDist: Math.hypot(pa.x - pb.x, pa.y - pb.y),
    startW: item ? item.w : 0, startX: item ? item.x : 0, startY: item ? item.y : 0,
    midX: (pa.x + pb.x) / 2, midY: (pa.y + pb.y) / 2 };
}

function onPinchStart(i, p, g) {
  // Second hand joining an item the other hand already holds, or is about to (a pending hold).
  for (let j = 0; j < pointers.length; j++) {
    if (j !== i && grabs[j].pending) { takePending(j, pointers[j], grabs[j]); endHold(j, grabs[j], 'hold: two hands'); }
    const it = grabs[j].item;
    if (j === i || !it || duo) continue;
    if (distToItem(it, p.x, p.y) < SECOND_HAND_REACH * W) {
      startDuo(isFloat(it) ? 'resize' : 'stretch', it, j, i);
      return;
    }
  }
  const d = currentDiagram();
  // A box wins when the pinch is right on it; the panel wins over a box's forgiving margin.
  let item = d ? hitTest(d, p.x, p.y, W, H, 0) : null;
  if (!item && panelHit(p.x, p.y, fs)) item = panel;
  if (!item && liveHit(p.x, p.y, fs)) item = live;
  if (!item && d) item = hitTest(d, p.x, p.y, W, H, fs * 1.2);
  g.startAt = performance.now(); g.startX = p.x; g.startY = p.y;
  // While revealing, one hand pinching alone may be starting a hold: on a pane the grab waits
  // (pending) until the hand moves, so a still hold reveals instead of dragging the pane.
  const alone = i < 2 && !duo && !pointers.some((q, j) => j !== i && q.visible && q.pinching);
  const holdable = alone && revealPending() && !frameBusy() && !holdVeto();
  if (holdable) g.hold = { at: g.startAt, x: p.x, y: p.y, done: false };
  if (holdable && item && !item.held && !isFloat(item)) { g.pending = item; return; }
  if (item && !item.held) {
    g.item = item;
    item.held = true;
    item.vx = item.vy = 0;
    g.offX = item.x * W - p.x;
    g.offY = item.y * H - p.y;
    g.tickX = p.x; g.tickY = p.y;
    play('grab');
    handEvent(i, 'grab');
    return;
  }
  g.empty = true;
  const now = performance.now();
  g.clickAt = now; g.clickX = p.x; g.clickY = p.y;
  g.clickOk = !pointers.some((q, j) => j !== i && q.visible && q.pinching);
  if (!g.clickOk) g.clickWhy = 'two hands';
  for (let j = 0; j < pointers.length; j++) {
    if (j === i || duo || navLock) continue;
    // The other hand pinches on empty space now, or did until a moment ago (a flicker).
    const other = grabs[j];
    const holding = other.empty && pointers[j].pinching;
    const flickered = !pointers[j].pinching && now - (other.emptyEndAt || -1e9) < NAV_PAIR_MS;
    if (!holding && !flickered) continue;
    startDuo('nav', null, j, i);
    duo.seenA = duo.seenB = now;
    duo.ax = pointers[j].x; duo.ay = pointers[j].y; duo.bx = p.x; duo.by = p.y;
    other.clickOk = g.clickOk = false;
    other.clickWhy = g.clickWhy = 'two hands';
    gestureState.nav.state = 'tracking';
  }
}

/**
 * Back and forward. Positions are remembered through short dropouts (a pinch flickering
 * open, or a hand lost as they come close), so the gesture does not reset mid way.
 */
function updateNav() {
  const now = performance.now();
  const pa = pointers[duo.a], pb = pointers[duo.b];
  if (pa.visible && pa.pinching) { duo.ax = pa.x; duo.ay = pa.y; duo.seenA = now; }
  if (pb.visible && pb.pinching) { duo.bx = pb.x; duo.by = pb.y; duo.seenB = now; }
  const dist = Math.hypot(duo.ax - duo.bx, duo.ay - duo.by);
  const change = (dist - duo.startDist) / W;
  const roomToPush = duo.startDist >= NAV_BACK_START * W;
  gestureState.nav.travel = change;
  let dir = 0;
  if (change >= NAV_TRAVEL) dir = 1;
  else if (change <= -NAV_TRAVEL && roomToPush) dir = -1;
  const dropped = now - duo.seenA > NAV_DROP_MS || now - duo.seenB > NAV_DROP_MS;
  // A hand lost (not just its pinch) while closing: the hands met, count it as back.
  // (The tracker keeps a lost hand "visible" for a grace period, so lost = no new sample.)
  const lost = (q) => !q.visible || (q.lastSeen !== undefined && now - q.lastSeen > NAV_DROP_MS * 0.75);
  if (!dir && dropped && roomToPush && change <= -NAV_LOST_TRAVEL && (lost(pa) || lost(pb))) dir = -1;
  if (dir && frameBusy()) dir = 0;   // never back or forward out of a frame gesture
  if (dir) {
    if (dir < 0 ? goBack() : goForward()) {
      play(dir < 0 ? 'back' : 'open');
      // Between the two pinch points as last seen (remembered through dropouts, so a hand lost
      // as they meet still places it), lifted clear of the fingers.
      spotEvent(dir < 0 ? 'back' : 'forward', (duo.ax + duo.bx) / 2, lifted((duo.ay + duo.by) / 2));
    }
    gestureState.nav.state = dir < 0 ? 'back' : 'forward';
    navLock = true;
  } else if (!dropped) return;
  else gestureState.nav.state = 'reset';
  grabs[duo.a].empty = grabs[duo.b].empty = false;
  duo = null;
}

/** While an empty-space pinch is held: any movement or a second pinch rules out an air click. */
function watchClick(i, p, g) {
  if (!g.clickOk) return;
  if (Math.hypot(p.x - g.clickX, p.y - g.clickY) > CLICK_MOVE * W) { g.clickOk = false; g.clickWhy = 'moved'; }
  else if (pointers.some((q, j) => j !== i && q.visible && q.pinching)) { g.clickOk = false; g.clickWhy = 'two hands'; }
}

function onPinchEnd(i, p, g) {
  const now = performance.now();
  const held = g.hold && g.hold.done;   // this pinch already revealed by holding: nothing more
  // A hold let go before its ring filled: said so, rather than "too long" for an air click.
  const released = g.hold && !g.hold.done && now - g.hold.at >= CLICK_MS;
  endHold(i, g, '');
  if (held) {
    g.pending = null;
    g.empty = false; g.clickOk = false; g.clickWhy = '';
    g.emptyEndAt = now;
    return;
  }
  if (g.pending) {
    // A pane pinch that never moved nor completed a hold: a quick one is the on pane air click
    // (build-19 rule), a slower one does nothing, and the pane was never dragged.
    g.pending = null;
    if (released) gestureState.click = 'hold: released';
    if (now - g.startAt < CLICK_MS && Math.hypot(p.x - g.startX, p.y - g.startY) / W < CLICK_MOVE && !frameBusy()) {
      gestureState.click = 'click ok, on pane';
      onAirClick();
    }
    return;
  }
  if (g.empty) {
    // The verdict for the readout; an air click needs all of these. No air click from hands
    // that are holding the frame gesture.
    const ms = now - g.clickAt;
    if (!g.clickOk) gestureState.click = `click: ${g.clickWhy || 'two hands'}`;
    else if (ms >= CLICK_MS) gestureState.click = released ? 'hold: released' : `click: too long ${Math.round(ms)} ms`;
    else if (frameBusy()) gestureState.click = 'click: frame';
    else { gestureState.click = 'click ok'; onAirClick(); }
  }
  g.clickWhy = '';
  if (g.empty) g.emptyEndAt = performance.now();
  g.empty = false;
  g.clickOk = false;
  const it = g.item;
  if (!it) return;
  // Step by step reveal with panes still hidden: a short, still pinch by a hand that started on
  // a shown pane is an air click, not a grab. A newly revealed pane lands where his resting hand
  // is, and the next pinch there used to become a grab, so the reveal stalled (seen with the W
  // diagram, MediaPipe on the hand's side). Longer or moving pinches stay grabs, and once every
  // pane is shown grabbing works as before.
  const d0 = currentDiagram();
  if (i < 2 && !isFloat(it) && !duo) {
    const short = now - g.startAt < CLICK_MS && Math.hypot(p.x - g.startX, p.y - g.startY) / W < CLICK_MOVE;
    if (short && reveal.on && d0 && d0.revealed < d0.order.length && !frameBusy()
      && !pointers.some((q, j) => j !== i && q.visible && q.pinching)) {
      it.held = false; it.vx = it.vy = 0;
      g.item = null;
      gestureState.click = 'click ok, on pane';
      onAirClick();
      return;
    }
    if (short) gestureState.click = 'click: on pane';
  }
  it.held = false;
  g.item = null;
  if (isFloat(it)) placeFloat(it);
  if (Math.hypot(p.vx / W, p.vy / W) > THROW_MIN) {
    it.vx = p.vx / W;
    it.vy = p.vy / H;
    it.fric = FRICTION;
    play('whoosh');
    handEvent(i, 'throw');
  } else {
    play('release');
  }
}

function updateDuo() {
  if (duo.mode === 'nav') return updateNav();
  const pa = pointers[duo.a], pb = pointers[duo.b];
  if (!(pa.visible && pa.pinching && pb.visible && pb.pinching)) {
    // Ended before the threshold: the stretched box snaps back (eased in updateLooks);
    // a hand still pinching keeps holding it from where it is now.
    const ga = grabs[duo.a];
    if (ga.item && pa.pinching) { ga.offX = ga.item.x * W - pa.x; ga.offY = ga.item.y * H - pa.y; }
    duo = null;
    return;
  }
  const dist = Math.hypot(pa.x - pb.x, pa.y - pb.y);
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  // Stretching a pane or resizing the panel: a click per size step, growing or shrinking.
  {
    const scale = dist / Math.max(duo.startDist, 1);
    if (!duo.tickScale) duo.tickScale = 1;
    if (Math.abs(Math.log(scale / duo.tickScale)) >= TICK_SCALE && detent()) duo.tickScale = scale;
  }
  const it = duo.item;
  it.x = duo.startX + (mx - duo.midX) / W;
  it.y = duo.startY + (my - duo.midY) / H;
  if (duo.mode === 'resize') {
    it.w = Math.min(0.8, Math.max(0.12, duo.startW * dist / Math.max(duo.startDist, 1)));
    return;
  }
  // Stretch: the box becomes a frame spanning the two pinch points.
  it.sw = Math.max(0, Math.abs(pa.x - pb.x) + fs * 2 - it.w);
  const pull = (dist - duo.startDist) / W;
  it.openP = Math.min(1, Math.max(0, pull / OPEN_PULL));
  // The frame also grows taller as the pull nears the threshold, so it reads as opening.
  it.sh = Math.max(0, Math.abs(pa.y - pb.y) + fs * 1.2 - it.h) + it.openP * fs * 3;
  if (pull >= OPEN_PULL) {
    const w = it.w + it.sw, h = it.h + it.sh;
    const frame = { x: it.x * W - w / 2, y: it.y * H - h / 2, w, h };
    grabs[duo.a].item = null;
    duo = null;
    openBox(it, frame);
    play('open');
    spotEvent('pull open', mx, lifted(my));   // between the two pinch points
  }
}

/** Free items glide with friction; an item that leaves the frame is gone. */
function updateMomentum(dt, now) {
  const d = currentDiagram();
  const items = d ? d.boxes : [];
  for (let k = 0; k <= items.length + 1; k++) {
    const it = k < items.length ? items[k] : k === items.length ? panel : live;
    if (isFloat(it) && !it.active) continue;
    if (it.held || it.gone || (!it.vx && !it.vy)) continue;
    it.x += it.vx * dt;
    it.y += it.vy * dt;
    const f = Math.exp(-(it.fric || FRICTION) * dt);
    it.vx *= f;
    it.vy *= f;
    if (Math.hypot(it.vx, it.vy) < 0.01) it.vx = it.vy = 0;
    const out = it.x + halfW(it) < 0 || it.x - halfW(it) > 1 || it.y + halfH(it) < 0 || it.y - halfH(it) > 1;
    if (!out) continue;
    // Thrown out: an armed capture only hides, ready to be framed again; any other capture ends.
    if (it === panel) hidePanel();
    // The live pane thrown out of the frame: back to the W diagram, which closes it (live.js syncLive).
    else if (it === live) { it.vx = it.vy = 0; goBack(); }
    else removeBox(d, it, now);
  }
}

/** Sends every free item flying in one direction (the swipe and the C key). */
export function flingAll(dirX, dirY) {
  const d = currentDiagram();
  const items = d ? [...d.boxes] : [];
  if (panel.active) items.push(panel);
  if (live.active) items.push(live);
  for (const it of items) {
    if (it.held) continue;
    const speed = 2.2 + Math.random() * 0.6;
    it.vx = dirX * speed + (Math.random() - 0.5) * 0.3;
    it.vy = dirY * speed + (Math.random() - 0.5) * 0.3;
    it.fric = FLING_FRICTION;
  }
  if (items.length) play('whoosh');
}

function updateSwipe(now) {
  // Two hands closing for a clap are not a swipe, nor are hands holding the frame gesture.
  const dir = checkSwipe(now, W, () => clapVeto() || frameBusy());
  // A clear never happens while something is held or a two-hand move is running.
  if (dir && !grabs[0].item && !grabs[1].item && !duo) {
    swipe.lastAt = gestureState.lastSwipe = now;
    flingAll(dir, 0);
    const h = hands[swipeRead.slot];
    spotEvent('swipe', h.palmX, aboveHands([h]) ?? lifted(h.palmY));
  }
}

/** Eases lift, hover, and the stretch snap-back. Returns true while anything still moves. */
function updateLooks() {
  const d = currentDiagram();
  if (!d) return false;
  let moving = false;
  for (const b of d.boxes) {
    let hoverT = 0;
    for (const p of pointers) if (p.visible && hitTest(d, p.x, p.y, W, H, fs * 1.2) === b) hoverT = 1;
    const liftT = b.held ? 1 : 0;
    b.lift += (liftT - b.lift) * 0.2;
    b.hover += (hoverT - b.hover) * 0.2;
    if (!duo || duo.item !== b) {
      b.sw *= 0.78; b.sh *= 0.78; b.openP *= 0.78;
      if (b.sw < 0.5) b.sw = 0;
      if (b.sh < 0.5) b.sh = 0;
      if (b.openP < 0.01) b.openP = 0;
    }
    if (Math.abs(liftT - b.lift) > 0.005 || Math.abs(hoverT - b.hover) > 0.005 || b.sw || b.sh || b.vx || b.vy) moving = true;
  }
  return moving;
}

/** Runs every frame. Returns true while something is moving, so the frame must be drawn. */
export function updateGestures(now, dt) {
  if (now - mouse.lastMove > 80) mouse.vx = mouse.vy = 0;   // a resting mouse throws nothing
  if (navLock && !pointers.some((q) => q.visible && q.pinching)) { navLock = false; gestureState.nav.state = 'idle'; }
  for (let i = 0; i < pointers.length; i++) {
    const p = pointers[i];
    const g = grabs[i];
    const pinch = p.visible && p.pinching;
    if (pinch && !g.was) onPinchStart(i, p, g);
    else if (!pinch && g.was) onPinchEnd(i, p, g);
    else if (pinch && g.empty) watchClick(i, p, g);
    if (pinch && g.hold) updateHold(i, p, g, now);
    if (g.item && pinch && !(duo && duo.item === g.item)
      && Math.hypot(p.x - g.tickX, p.y - g.tickY) >= TICK_STEP * W && detent()) { g.tickX = p.x; g.tickY = p.y; }
    if (g.item && pinch && !(duo && duo.item === g.item)) {
      g.item.x = (p.x + g.offX) / W;
      g.item.y = (p.y + g.offY) / H;
    }
    g.was = pinch;
  }
  if (duo) updateDuo();
  updateMomentum(dt, now);
  updateSwipe(now);
  const moving = updateLooks();
  const panelMoving = panel.active && (panel.held || panel.vx || panel.vy || (duo && duo.item === panel));
  if (panelMoving) place();
  const liveMoving = live.active && (live.held || live.vx || live.vy || (duo && duo.item === live));
  if (liveMoving) placeLive();
  return moving || panelMoving || liveMoving || !!duo;
}
