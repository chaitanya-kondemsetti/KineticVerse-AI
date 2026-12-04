// Flow along the arrows: sparse pulses of light from source to target, in flow order.
// Pulse positions are a pure function of time (no state), so they follow dragged
// panels for free and cost nothing when nothing is drawn.

const LINK_DRAW_MS = 420;  // matches the arrow draw-in, no pulse before the arrow exists

// Timing of the clean look. Each look sets its own through setFlowTiming, so one
// look's pulses can be calmed without touching the other's.
export const CLEAN_TIMING = {
  period: 2400,   // one pulse per arrow every 2.4 s
  travel: 900,    // time a pulse takes along its arrow
  step: 300,      // stagger per flow step, so the diagram reads as a wave in link order
  flash: 420,     // target edge brightening after a pulse arrives
};
let T = CLEAN_TIMING;
export function setFlowTiming(t) { T = t; }

export const flow = { on: true };

/** Time into this link's pulse cycle, or -1 while it has no pulses yet. */
function cycle(l, now) {
  if (!flow.on || l.fadeAt || now < l.born + LINK_DRAW_MS) return -1;
  const t = now - l.base - l.k * T.step;
  return t < 0 ? -1 : t % T.period;
}

/** Fraction (0..1) along the arrow where its pulse is now, or -1 when there is none. */
export function linkPhase(l, now) {
  const m = cycle(l, now);
  return m >= 0 && m < T.travel ? m / T.travel : -1;
}

/** Sets each box's flash from pulses that just arrived on its incoming arrows. */
export function updateFlash(d, now) {
  for (const b of d.boxes) b.flash = 0;
  for (const l of d.links) {
    if (!l.a.shown || !l.b.shown) continue;
    const since = cycle(l, now) - T.travel;
    if (since >= 0 && since < T.flash) l.b.flash = Math.max(l.b.flash, 1 - since / T.flash);
  }
}
