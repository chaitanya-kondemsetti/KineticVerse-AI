// The hold to reveal ring: a thin circle around the pinch point that fills clockwise while a
// still pinch is held in step by step reveal (gestures.js). One per hand, an SVG in the stage
// like the cursors, so record mode mirrors it with everything else. Only opacity fades.

const layer = document.getElementById('holdRings');
const NS = 'http://www.w3.org/2000/svg';
const R = 15;   // ring radius in css px, just outside the pinch cursor's ring

const rings = [0, 1].map(() => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'hold-ring');
  svg.setAttribute('width', 2 * R + 4);
  svg.setAttribute('height', 2 * R + 4);
  svg.setAttribute('viewBox', `${-R - 2} ${-R - 2} ${2 * R + 4} ${2 * R + 4}`);
  const track = document.createElementNS(NS, 'circle');
  track.setAttribute('r', R); track.setAttribute('class', 'track');
  const arc = document.createElementNS(NS, 'circle');
  // Starts at twelve o'clock and runs clockwise: rotated a quarter turn back, normal sweep.
  arc.setAttribute('r', R); arc.setAttribute('class', 'arc'); arc.setAttribute('pathLength', '1');
  arc.setAttribute('transform', 'rotate(-90)');
  svg.append(track, arc);
  layer.append(svg);
  return { svg, arc, shown: false };
});

/** Shows ring i at (x, y) stage px, filled to t (0 to 1); null hides it with a fade. */
export function setRing(i, x, y, t) {
  const r = rings[i];
  // Only the two hands have rings. The mouse (pointer 2) ends holds too; without this its
  // release threw every frame and froze the whole stage with its pinch dot on it.
  if (!r) return;
  if (t === null) {
    if (r.shown) { r.shown = false; r.svg.style.opacity = '0'; }
    return;
  }
  r.svg.style.transform = `translate3d(${(x - R - 2).toFixed(1)}px,${(y - R - 2).toFixed(1)}px,0)`;
  r.arc.style.strokeDashoffset = (1 - t).toFixed(3);
  if (!r.shown) { r.shown = true; r.svg.style.opacity = '1'; }
}
