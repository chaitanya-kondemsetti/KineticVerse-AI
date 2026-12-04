// Flow order and step by step reveal. The order comes from the links: a topological
// walk from boxes with no incoming links; inside a cycle it falls back to array order.
// Reveal state lives on each diagram, so back and forward keep each level's progress.

export const reveal = { on: false };
const LINK_DELAY_MS = 260;   // the arrow to a newly revealed panel starts a moment after it

/** Boxes in flow order. */
function flowOrder(d) {
  const indeg = new Map(d.boxes.map((b) => [b, 0]));
  for (const l of d.links) indeg.set(l.b, indeg.get(l.b) + 1);
  const order = [];
  const done = new Set();
  const queue = d.boxes.filter((b) => indeg.get(b) === 0);
  while (order.length < d.boxes.length) {
    // A cycle with no entry point: take the first box not placed yet, in array order.
    if (!queue.length) queue.push(d.boxes.find((b) => !done.has(b)));
    const b = queue.shift();
    if (done.has(b)) continue;
    done.add(b);
    order.push(b);
    for (const l of d.links) {
      if (l.a !== b || done.has(l.b)) continue;
      indeg.set(l.b, indeg.get(l.b) - 1);
      // Newly freed boxes go first, so a chain is walked to its end before the next branch.
      if (indeg.get(l.b) <= 0) queue.unshift(l.b);
    }
  }
  return order;
}

/** Called once per new diagram: flow order, panel numbers, flow stagger, and the reveal start. */
export function setupDiagram(d, now) {
  d.order = flowOrder(d);
  d.order.forEach((b, i) => { b.idx = String(i + 1).padStart(2, '0'); });
  for (const l of d.links) { l.k = d.order.indexOf(l.a); l.base = d.born; }
  d.revealed = d.boxes.length;
  if (!reveal.on) return;
  d.revealed = 1;
  d.order.forEach((b, i) => { b.shown = i === 0; b.born = now; });
  for (const l of d.links) l.born = Infinity;
  d.settled = now + 1000;
}

/** Shows the next panel and the arrows that connect it to panels already shown. */
export function revealNext(d, now) {
  if (!d || d.revealed >= d.order.length) return false;
  const b = d.order[d.revealed++];
  b.shown = true;
  b.born = now;
  for (const l of d.links) {
    if ((l.a === b && l.b.shown) || (l.b === b && l.a.shown)) l.born = now + LINK_DELAY_MS;
  }
  d.settled = Math.max(d.settled, now + 1200);
  return true;
}

/** Hides the last revealed panel again (never the first). */
export function revealPrev(d) {
  if (!d || d.revealed <= 1) return false;
  const b = d.order[--d.revealed];
  b.shown = false;
  b.held = false;
  for (const l of d.links) if (l.a === b || l.b === b) l.born = Infinity;
  return true;
}

/** Shows everything still hidden, for when reveal mode is switched off. */
export function revealAll(d, now) {
  while (revealNext(d, now));
}
