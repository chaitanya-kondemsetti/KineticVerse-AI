// The stack of diagram levels: the top topic, then each box opened into its own
// sub-diagram. Also the server calls, sub-diagram prefetch and the open and back
// transitions. Box positions live on each level's diagram, so they survive a round trip.

import { createDiagram, isAnimating, isGone, prune } from './diagram.js';
import { measureDiagram, drawDiagram, drawThinking, drawTitle, drawCrumb, drawPortal } from './look.js';
import { rememberModel } from './live.js';
import { setupDiagram } from './reveal.js';
import { DEMO, DEMO_CHILDREN } from './demo.js';

export { HOW, HOW_CHILDREN } from './demo.js';

const TRANSITION_MS = 480;

/**
 * Level: { diagram (null while waiting), crumb, topic, path, demo, waitStart, waitEnd,
 * recedeAt, returnAt, focusX, focusY, sentAt, kids }. topic and path are what the server needs.
 * sentAt is when a model request went out (the explain layer's timer reads it); kids holds
 * the canned sub-diagrams of a canned top level (D or W). live names the live pane a level
 * holds instead of a diagram (live.js), liveFromX where its box was.
 */
export const view = { stack: [], leaving: [], portal: null, ctx: null, fs: 20 };
export const forwardCount = () => forward.length;
export const prefetchStats = { calls: 0, done: 0, failed: 0, startedAt: 0, lastDoneAt: 0 };

const forward = [];             // levels he came back from, newest last (a browser's forward button)
const childCache = new Map();   // JSON [topic, ...path] -> diagram data
const keyOf = (topic, path) => JSON.stringify([topic.toLowerCase(), ...path]);
// Bumped on every root ask, so a prefetch answer from an earlier root never lands in childCache.
let rootGen = 0;
const easeOut = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

export const current = () => view.stack[view.stack.length - 1] || null;
export const currentDiagram = () => (current() ? current().diagram : null);

let onError = () => {};
let onLanded = () => {};
/** Hooks for the page: error captions and the "boxes landing" sound. */
export function setHooks(err, landed) { onError = err; onLanded = landed; }

function build(data, crumb, now) {
  const d = createDiagram({ ...data, title: crumb }, now);
  setupDiagram(d, now);
  measureDiagram(d, view.ctx, view.fs);
  onLanded(d);
  return d;
}

/** Sends every visible level (and anything on its way out) off with a fade. */
function dropAll(now) {
  forward.length = 0;
  for (const lv of view.stack) {
    if (lv.diagram && lv === current()) { lv.diagram.fadeOutAt = now; view.leaving.push({ d: lv.diagram, mode: 'fade', at: now }); }
  }
  view.stack.length = 0;
}

/** Shows the waiting state for a new top-level topic, at once. */
export function beginRoot(topic) {
  const lv = current();
  if (lv && !lv.diagram && view.stack.length === 1) { lv.crumb = topic; return lv; }
  const now = performance.now();
  dropAll(now);
  const level = { diagram: null, crumb: topic, topic, path: [], demo: false, waitStart: now, waitEnd: 0, recedeAt: 0, returnAt: 0 };
  view.stack.push(level);
  return level;
}

export function endWait() {
  const lv = current();
  if (lv && !lv.diagram && !lv.waitEnd) lv.waitEnd = performance.now();
}

/** A canned diagram with canned sub-diagrams, no model call: the D demo, or W "How this works". */
export function showDemo(data = DEMO, kids = DEMO_CHILDREN) {
  const now = performance.now();
  dropAll(now);
  view.stack.push({ diagram: build(data, data.title, now), crumb: data.title, topic: data.title, path: [], demo: true, kids, waitStart: 0, waitEnd: 0, recedeAt: 0, returnAt: 0 });
}

export function clearLevels() { dropAll(performance.now()); }

async function post(body) {
  try {
    const r = await fetch('/api/diagram', { method: 'POST', body: JSON.stringify(body) });
    return await r.json();
  } catch {
    return { error: 'server not reachable' };
  }
}

/** Top-level request from voice or the type box. */
export async function requestRoot(topic) {
  const level = beginRoot(topic);
  // A re-asked topic gets a real model call (fresh) and its old sub-diagrams are
  // dropped, so a pane never opens a child of the earlier answer.
  rootGen++;
  const t = topic.toLowerCase();
  for (const key of [...childCache.keys()]) if (JSON.parse(key)[0] === t) childCache.delete(key);
  level.sentAt = performance.now();
  const res = await post({ topic, fresh: true });
  if (!view.stack.includes(level)) return;   // replaced meanwhile
  level.waitEnd = performance.now();
  if (res.error) return onError(res.error);
  level.topic = topic;
  level.crumb = res.diagram.title;
  // Kept for the Claude Code live pane, with the same seconds the timer tag showed.
  rememberModel(topic, res.diagram, (level.waitEnd - level.sentAt) / 1000);
  level.diagram = build(res.diagram, res.diagram.title, performance.now());
  prefetchChildren(level);
}

/** Asks the server for every box's sub-diagram in the background (one level down only). */
function prefetchChildren(level) {
  if (level.demo) return;
  if (!prefetchStats.calls) prefetchStats.startedAt = performance.now();
  for (const b of level.diagram.boxes) {
    const path = [...level.path, b.label];
    const key = keyOf(level.topic, path);
    if (childCache.has(key)) continue;
    childCache.set(key, null);   // null marks "asked for"
    prefetchStats.calls++;
    const gen = rootGen;
    post({ topic: level.topic, path, prefetch: true }).then((res) => {
      if (gen !== rootGen) return;   // asked for an earlier root answer
      if (res.error) { childCache.delete(key); prefetchStats.failed++; return; }
      if (!childCache.get(key)) childCache.set(key, res.diagram);
      prefetchStats.done++;
      prefetchStats.lastDoneAt = performance.now();
    });
  }
}

/** True when the box's sub-diagram is ready to show without waiting. */
export function isCached(box) {
  const lv = current();
  if (lv.demo && lv.path.length === 0) return !!lv.kids[box.label];
  return !!childCache.get(keyOf(lv.topic, [...lv.path, box.label]));
}

/** Opens a box of the current level into its sub-diagram. frame = the stretched box rect in px. */
export function openBox(box, frame) {
  const parent = current();
  const now = performance.now();
  const path = [...parent.path, box.label];
  const key = keyOf(parent.topic, path);
  const crumb = `${parent.crumb} / ${box.label}`;
  const data = parent.demo && parent.path.length === 0 ? parent.kids[box.label] : childCache.get(key);
  box.sw = box.sh = 0; box.openP = 0; box.held = false;
  forward.length = 0;
  parent.recedeAt = now;
  parent.returnAt = 0;
  parent.focusX = box.x; parent.focusY = box.y;
  view.portal = { ...frame, at: now };
  const level = { diagram: null, crumb, topic: parent.topic, path, demo: parent.demo, waitStart: now, waitEnd: 0, recedeAt: 0, returnAt: 0 };
  view.stack.push(level);
  if (data && data.live) {
    level.live = data.live;
    level.liveFromX = box.x;
    return;
  }
  if (data) {
    level.diagram = build(data, crumb, now + 120);
    prefetchChildren(level);
    return;
  }
  level.sentAt = performance.now();   // not prefetched yet: a real wait, so the timer shows it
  post({ topic: parent.topic, path }).then((res) => {
    if (!view.stack.includes(level)) return;
    level.waitEnd = performance.now();
    if (res.error) return onError(res.error);
    childCache.set(key, res.diagram);
    level.diagram = build(res.diagram, crumb, performance.now());
    prefetchChildren(level);
  });
}

/** Goes up one level. Returns false at the top. */
export function goBack() {
  if (view.stack.length < 2) return false;
  const now = performance.now();
  const child = view.stack.pop();
  if (child.diagram) view.leaving.push({ d: child.diagram, mode: 'zoom', at: now });
  forward.push(child);
  const parent = current();
  parent.recedeAt = 0;
  parent.returnAt = now;
  // Comes back out of the box it was opened from.
  parent.returnScale = 0.7; parent.returnFX = parent.focusX; parent.returnFY = parent.focusY;
  return true;
}

/** Goes forward again to the level last left with goBack. Returns false when there is none. */
export function goForward() {
  if (!forward.length || !current()) return false;
  const now = performance.now();
  const parent = current();
  const child = forward.pop();
  parent.recedeAt = now;   // recedes toward the box it opened, like a pull-open
  parent.returnAt = 0;
  view.leaving = view.leaving.filter((l) => l.d !== child.diagram);
  // Zooms in from slightly larger than the frame, the reverse of going back.
  child.returnAt = now; child.returnScale = 1.25; child.returnFX = 0.5; child.returnFY = 0.5;
  child.recedeAt = 0;
  view.stack.push(child);
  return true;
}

/** Draws d scaled by s around (fx, fy) in frame fractions. */
function drawScaled(ctx, d, now, W, H, fs, s, fx, fy, opacity) {
  ctx.save();
  ctx.translate(fx * W, fy * H);
  ctx.scale(s, s);
  ctx.translate(-fx * W, -fy * H);
  drawDiagram(ctx, d, now, W, H, fs, opacity);
  ctx.restore();
}

export function drawLevels(ctx, now, W, H, fs) {
  const n = view.stack.length;
  const lv = current();
  const parent = n > 1 ? view.stack[n - 2] : null;
  // The parent recedes: shrinks toward the opened box and fades.
  if (parent && parent.diagram && now - parent.recedeAt < TRANSITION_MS) {
    const t = easeOut((now - parent.recedeAt) / TRANSITION_MS);
    drawScaled(ctx, parent.diagram, now, W, H, fs, 1 - 0.3 * t, parent.focusX, parent.focusY, 1 - t);
  }
  for (const l of view.leaving) {
    if (l.mode === 'fade') drawDiagram(ctx, l.d, now, W, H, fs);
    else {
      const t = easeOut((now - l.at) / TRANSITION_MS);
      drawScaled(ctx, l.d, now, W, H, fs, 1 + 0.25 * t, 0.5, 0.5, 1 - t);
    }
  }
  // The opened box's frame grows out to the edges of the picture and fades.
  const p = view.portal;
  if (p && now - p.at < TRANSITION_MS) {
    drawPortal(ctx, p, easeOut((now - p.at) / TRANSITION_MS), W, H);
  }
  if (!lv) return;
  if (lv.live) return drawCrumb(ctx, lv.crumb, W, H, fs);   // the pane itself is an element (live.js)
  if (lv.waitStart && (!lv.diagram || now - lv.waitEnd < 400)) {
    drawThinking(ctx, lv.waitStart, lv.waitEnd, now, W, H, fs);
    if (!lv.diagram) drawTitle(ctx, lv.crumb, (now - lv.waitStart) / 400, W, H, fs, 0.8);
  }
  if (!lv.diagram) return;
  if (lv.returnAt && now - lv.returnAt < TRANSITION_MS) {
    const t = easeOut((now - lv.returnAt) / TRANSITION_MS);
    const s0 = lv.returnScale;
    drawScaled(ctx, lv.diagram, now, W, H, fs, s0 + (1 - s0) * t, lv.returnFX, lv.returnFY, t);
  } else {
    drawDiagram(ctx, lv.diagram, now, W, H, fs);
  }
}

/** Housekeeping each frame; returns true while something is moving. */
export function updateLevels(now) {
  view.leaving = view.leaving.filter((l) => (l.mode === 'fade' ? !isGone(l.d, now) : now - l.at < TRANSITION_MS));
  const lv = current();
  if (lv && lv.diagram) {
    prune(lv.diagram, now);
    // Everything flung away: the level is done.
    if (!lv.diagram.boxes.length && !lv.diagram.links.length) { view.stack.length = 0; forward.length = 0; }
  }
  const parent = view.stack[view.stack.length - 2];
  return view.leaving.length > 0
    || (view.portal && now - view.portal.at < TRANSITION_MS)
    // A live pane level has no diagram at all (not one still on its way), so it is neither waiting nor animating.
    || (lv && ((!lv.diagram && !lv.live) || (lv.diagram && isAnimating(lv.diagram, now)) || now - lv.returnAt < TRANSITION_MS || now - lv.waitEnd < 400))
    || (parent && now - parent.recedeAt < TRANSITION_MS);
}

/** Remeasures every level's boxes after a resize. */
export function remeasure() {
  // Levels waiting behind the forward key are included: a look switch changes every pane's size.
  for (const lv of [...view.stack, ...forward]) if (lv.diagram) measureDiagram(lv.diagram, view.ctx, view.fs);
}
