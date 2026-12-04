// The explain layer (I), for the part of the video where he explains how the app works.
// - Hand tags: a dot on each palm, a thin leader line and a "21 points" pill on the outer
//   side of the hand, away from his face in the middle.
// - Pinch tag: while a hand pinches, a pill above the hand with a short line down to the
//   pinch point. It reads "grab" while that hand holds something, and briefly names a
//   gesture of that hand ("grab", "throw").
// - Spot tags: two hand gestures and the swipe ("pull open", "back", "forward", "swipe",
//   "clap") show a pill 1.3 times larger, between the pinch points or above the hands,
//   for about 1.5 s. They used to sit below the hands, where his forearms and dark shirt hid them.
// - Timer: while a diagram is fetched from the model, "Claude Code, Haiku" and the seconds.
// - Key chips: the key and what it did, in the bottom right corner.
// Plain elements moved with transform, like the Glass cursors; the look is in style.css.
// They live inside the stage, so record mode (X) mirrors them with everything else.
// Every entry point does nothing while the layer is off.
// One tag at a time, the most relevant wins: a spot tag shows alone while it lasts; otherwise
// each hand shows exactly one tag, "throw" over "grab" over "pinch" over "21 points" (idle).

const EASE_S = 0.09;          // pill follow time constant: takes out the last tremor, still keeps up
const SIDE_HYST = 0.04;       // a hand crosses this far (in W) past the middle before its tag changes side
const PINCH_HOLD_MS = 300;    // the pinch pill stays this long after the pinch ends, then fades
const EVENT_MS = 1000;        // a gesture name stays this long
const SPOT_MS = 1250;         // plus the 0.25 s fade: about 1.5 s on screen, long enough to read
const SPOT_SCALE = 1.3;       // spot tags are one step larger than the hand tags
const TIMER_HOLD_MS = 1500;   // the timer keeps its final value this long after the panes arrive
const CHIP_MS = 1200;
const OFF_MS = 420;
const MIN_SHOW_MS = 250;      // a hand's tag stays at least this long once shown, so a pinch at the threshold never flickers           // the off fade (400 ms in style.css) plus a frame

const layer = document.getElementById('tags');
export const tags = { on: false };

function el(cls, text = '') {
  const e = document.createElement('div');
  e.className = cls;
  e.textContent = text;
  layer.append(e);
  return e;
}

/** One callout: a dot at the anchor, a line, a pill. ex, ey is the eased pill position. */
function callout(text) {
  return { dot: el('tag-dot'), line: el('tag-line'), pill: el('tag-pill', text), text, w: 0, h: 0, ex: 0, ey: 0, shown: false };
}

const slots = [0, 1].map(() => ({ hand: callout('21 points'), pinch: callout('pinch'), side: 0, pinchEnd: -1e9, evText: '', evUntil: -1e9, seen: false, cur: null, since: 0 }));
const spots = [0, 1].map(() => ({ pill: el('tag-pill'), until: -1e9 }));
let nextSpot = 0;
const timer = el('tag-pill tag-timer');
timer.innerHTML = 'Claude Code, Haiku<span class="secs"></span>';
const secs = timer.querySelector('.secs');
const chip = el('tag-pill tag-chip');
chip.innerHTML = '<span class="cap"></span><span class="what"></span>';
const chipCap = chip.querySelector('.cap'), chipWhat = chip.querySelector('.what');
let chipTimer = 0, offTimer = 0;

let W = 1, H = 1, tfs = 12;
let heldBy = () => false;   // (hand index) -> true while that hand holds a pane or a string
let holdingBy = () => false;   // (hand index) -> true while that hand's hold to reveal ring fills

/** The page tells the layer how to ask whether a hand holds something (diagram or music). */
export function setHeldQuery(fn) { heldBy = fn; }
export function setHoldQuery(fn) { holdingBy = fn; }

/** Called on resize: the tag size follows the frame height, about the music note labels. */
export function setTagStage(w, h, baseFs) {
  W = w; H = h;
  tfs = Math.round(baseFs * 0.66);
  layer.style.setProperty('--tfs', `${tfs}px`);
  for (const sp of spots) sp.pill.style.setProperty('--tfs', `${Math.round(tfs * SPOT_SCALE)}px`);
  for (const s of slots) for (const c of [s.hand, s.pinch]) c.w = 0;   // measure again at the new size
}

/**
 * Layer on or off. Off fades everything visible out together, then hides the layer, so it
 * costs nothing while off; nothing new appears meanwhile because every entry point checks tags.on.
 */
export function toggleTags() {
  tags.on = !tags.on;
  clearTimeout(offTimer);
  if (tags.on) {
    layer.classList.remove('hidden', 'out');
    for (const s of slots) { s.pinchEnd = s.evUntil = -1e9; s.seen = false; s.cur = null; }
    return true;
  }
  layer.classList.add('out');
  for (const s of slots) { show(s.hand, false); show(s.pinch, false); }
  for (const sp of spots) { sp.until = -1e9; sp.pill.style.opacity = '0'; }
  timer.style.opacity = chip.style.opacity = '0';
  offTimer = setTimeout(() => layer.classList.add('hidden'), OFF_MS);
  return false;
}

function show(c, on) {
  if (c.shown === on) return;
  c.shown = on;
  const v = on ? '1' : '0';
  c.dot.style.opacity = c.line.style.opacity = c.pill.style.opacity = v;
}

function setText(c, text) {
  if (c.text === text) return;
  c.text = text;
  c.pill.textContent = text;
  c.w = 0;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Places one callout: dot at (ax, ay), pill top-left eased toward (tx, ty), line from the
 * dot to the pill edge facing it (edge 'left', 'right' or 'bottom'). snap jumps straight there.
 */
function place(c, ax, ay, tx, ty, edge, k, snap) {
  const m = tfs * 0.5;   // keeps every pill fully inside the stage
  tx = clamp(tx, m, W - m - c.w);
  ty = clamp(ty, m, H - m - c.h);
  if (snap) { c.ex = tx; c.ey = ty; } else { c.ex += k * (tx - c.ex); c.ey += k * (ty - c.ey); }
  const lx = edge === 'left' ? c.ex : edge === 'right' ? c.ex + c.w : c.ex + c.w / 2;
  const ly = edge === 'bottom' ? c.ey + c.h : c.ey + c.h / 2;
  const dx = lx - ax, dy = ly - ay;
  c.dot.style.transform = `translate3d(${ax.toFixed(1)}px,${ay.toFixed(1)}px,0)`;
  c.line.style.transform = `translate3d(${ax.toFixed(1)}px,${ay.toFixed(1)}px,0) rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
  c.line.style.width = `${Math.hypot(dx, dy).toFixed(1)}px`;
  c.pill.style.transform = `translate3d(${c.ex.toFixed(1)}px,${c.ey.toFixed(1)}px,0)`;
}

const measure = (c) => { if (!c.w) { c.w = c.pill.offsetWidth; c.h = c.pill.offsetHeight; } };

/** A gesture of one hand (0 or 1): its pinch pill names it for about a second. */
export function handEvent(i, text) {
  if (!tags.on || i > 1) return;
  const s = slots[i], now = performance.now();
  s.evText = text;
  s.evUntil = now + EVENT_MS;
  s.pinchEnd = Math.max(s.pinchEnd, s.evUntil);
}

/**
 * A gesture not owned by one pinch: a pill centred on x with its bottom at y (stage px), about
 * 1.5 s. Kept inside the stage and above the bottom fifth, where the H readout sits.
 */
export function spotEvent(text, x, y) {
  if (!tags.on) return;
  const sp = spots[nextSpot];
  nextSpot = (nextSpot + 1) % spots.length;
  // Only the newest spot tag: the previous one cross fades out as this one comes in.
  const other = spots[nextSpot];
  other.until = 0;
  other.pill.style.opacity = '0';
  sp.pill.textContent = text;
  const w = sp.pill.offsetWidth, h = sp.pill.offsetHeight, m = tfs * 0.5;
  sp.pill.style.transform = `translate3d(${clamp(x - w / 2, m, W - m - w).toFixed(1)}px,${clamp(y - h, m, H * 0.8 - h).toFixed(1)}px,0)`;
  sp.pill.style.opacity = '1';
  sp.until = performance.now() + SPOT_MS;
}

/** A little above a point, so the fingers around it do not cover a spot tag placed there. */
export const lifted = (y) => y - tfs * 1.1;

/** Just above the highest point of the given hands (fingertips), or null when none is visible. */
export function aboveHands(list) {
  let y = Infinity;
  for (const h of list) {
    if (!h.visible) continue;
    for (let k = 1; k < 42; k += 2) if (h.pts[k] < y) y = h.pts[k];
  }
  return y === Infinity ? null : y - tfs * 0.8;
}

/** A key that did something: its cap and a few words, bottom right, about 1.2 s. */
export function keyChip(cap, what, legendH) {
  if (!tags.on) return;
  chipCap.textContent = cap;
  chipCap.style.display = cap ? '' : 'none';   // a chip with no key, such as "built in"
  chipWhat.textContent = what;
  // Above the key legend while it is shown, else in the corner.
  chip.style.right = `${Math.round(W * 0.025)}px`;
  chip.style.bottom = `${Math.round(legendH ? legendH + 14 + tfs : H * 0.04)}px`;
  chip.style.opacity = '1';
  clearTimeout(chipTimer);
  chipTimer = setTimeout(() => { chip.style.opacity = '0'; }, CHIP_MS);
}

/**
 * Called every render frame while the layer is on. Reads the smoothed points and pinch state
 * only. level is the current diagram level (null in music mode), for the timer.
 */
export function updateTags(hands, now, dt, level) {
  const k = 1 - Math.exp(-dt / EASE_S);
  // A spot tag (pull open, back, forward, swipe, clap) is the only tag while it shows.
  const solo = spots.some((sp) => sp.until && now <= sp.until);
  for (let i = 0; i < 2; i++) {
    const h = hands[i], s = slots[i];
    if (!h.visible) { show(s.hand, false); show(s.pinch, false); s.seen = false; s.cur = null; continue; }
    const fresh = !s.seen;   // the hand just appeared: tags start in place instead of sliding in
    s.seen = true;
    const p = h.pts;
    // Palm centre: wrist and the four knuckles. Steadier than any single point.
    const ax = (p[0] + p[10] + p[18] + p[26] + p[34]) / 5;
    const ay = (p[1] + p[11] + p[19] + p[27] + p[35]) / 5;
    let minX = p[0], maxX = p[0], minY = p[1];
    for (let j = 2; j < 42; j += 2) {
      if (p[j] < minX) minX = p[j]; else if (p[j] > maxX) maxX = p[j];
      if (p[j + 1] < minY) minY = p[j + 1];
    }
    // Outer side of the frame for this hand: left half points left, right half right.
    if (fresh || s.side === 0) s.side = ax < W / 2 ? -1 : 1;
    else if (s.side < 0 && ax > W * (0.5 + SIDE_HYST)) s.side = 1;
    else if (s.side > 0 && ax < W * (0.5 - SIDE_HYST)) s.side = -1;

    // Which of the two callouts this hand wants. The pinch callout covers a pinch (from the
    // app's own pinch state, kept PINCH_HOLD_MS after it ends), a hold and a gesture name.
    if (h.pinching) s.pinchEnd = Math.max(s.pinchEnd, now + PINCH_HOLD_MS);
    const want = now < s.pinchEnd ? s.pinch : s.hand;
    if (want !== s.cur && (!s.cur || now - s.since >= MIN_SHOW_MS)) { s.cur = want; s.since = now; }

    // Both callouts keep following the hand even while hidden, so a cross fade starts in place.
    const c = s.hand;
    measure(c);
    const gap = tfs * 1.6;
    const tx = s.side < 0 ? minX - gap - c.w : maxX + gap;
    const ty = ay - h.size * 0.45 - tfs * 0.9;
    place(c, ax, ay, tx, ty, s.side < 0 ? 'right' : 'left', k, fresh);
    const pc = s.pinch;
    // throw over grab over hold over pinch: one tag per hand.
    setText(pc, now < s.evUntil ? s.evText : heldBy(i) ? 'grab' : holdingBy(i) ? 'hold' : 'pinch');
    measure(pc);
    // Above the highest point of the hand, so no finger covers it.
    place(pc, h.x, h.y, h.x - pc.w / 2, Math.min(minY, h.y) - tfs * 1.1 - pc.h, 'bottom', k, fresh);
    show(c, !solo && s.cur === c);
    show(pc, !solo && s.cur === pc);
  }
  for (const sp of spots) if (sp.until && now > sp.until) { sp.until = 0; sp.pill.style.opacity = '0'; }

  // Timer: only for a real model request (sentAt), counting until the panes arrive, then held.
  const sent = level && level.sentAt;
  const end = sent && level.waitEnd >= sent ? level.waitEnd : 0;
  if (sent && (!end || now - end < TIMER_HOLD_MS)) {
    secs.textContent = `${(((end || now) - sent) / 1000).toFixed(1)} s`;
    timer.style.opacity = '1';
  } else if (timer.style.opacity === '1') timer.style.opacity = '0';
}
