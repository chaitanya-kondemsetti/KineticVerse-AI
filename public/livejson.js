// The Claude Code live pane, built once per opening: what he asked, what ran, and the data
// becoming the diagram. Left the returned JSON, right a miniature of the diagram made from
// that same data, a hairline from each "label" line to its box. A short CSS animation plays
// the steps in reading order, then everything is still.
// Laid out in units of 1 percent of the pane width. When the pane is resized live.js builds it
// again at the new width (shown finished), so text is always set at its real size, never
// stretched as an image.

const SVGNS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const q = (s) => esc(JSON.stringify(s));

// Animation timing in seconds: header, then JSON lines top to bottom, each box and hairline
// as its label line arrives, links last. About 2 s in all.
const T_HEAD = 0.12, T_LINES = 0.25, T_STEP = 0.055, T_LINKS_GAP = 0.12, T_LINK_STEP = 0.06;

/**
 * The real data in a compact form: one box and one link per line, so every label line fits
 * however many boxes there are (at most 7). Returns lines as { html, box } with box the
 * index of the box a label line belongs to, else -1.
 */
function jsonLines(d) {
  const k = (s) => `<i>${q(s)}</i>`;
  const v = (s) => `<b>${q(s)}</b>`;
  const out = [{ html: '{', box: -1 }, { html: `  ${k('title')}: ${v(d.title)},`, box: -1 }, { html: `  ${k('boxes')}: [`, box: -1 }];
  d.boxes.forEach((b, i) => out.push({
    html: `    {${k('id')}: ${v(b.id)}, ${k('label')}: <span class="lab">${v(b.label)}</span>}${i < d.boxes.length - 1 ? ',' : ''}`, box: i,
  }));
  out.push({ html: '  ],', box: -1 }, { html: `  ${k('links')}: [`, box: -1 });
  d.links.forEach((l, i) => out.push({ html: `    {${k('from')}: ${v(l.from)}, ${k('to')}: ${v(l.to)}}${i < d.links.length - 1 ? ',' : ''}`, box: -1 }));
  out.push({ html: '  ]', box: -1 }, { html: '}', box: -1 });
  return out;
}

function svg(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, v);
  parent.append(e);
  return e;
}

/**
 * Fills root (BW by BH css px), on opening and again whenever the pane is resized, so text
 * and lines are always laid out at the size they are shown.
 * m: { topic, data, secs } from the last model call, or null for the built in W data.
 */
export function buildClaude(root, m, fallback, BW, BH, animate) {
  const u = BW / 100;
  // A rebuild for a resize is shown finished: the opening animation plays once per opening.
  root.classList.toggle('still', !animate);
  const d = m ? m.data : fallback;
  root.style.width = `${BW}px`;
  root.style.height = `${BH}px`;
  root.style.setProperty('--u', `${u}px`);
  // Step 1 and 2: what he asked, and what ran. Without a typed topic it says so plainly.
  root.innerHTML = (m
    ? `<div class="ask a" style="animation-delay:0s"><em>you</em>“${esc(m.topic)}”</div>`
      + `<div class="ran a" style="animation-delay:${T_HEAD}s">Claude Code, headless, Haiku&nbsp;&nbsp;${m.secs.toFixed(1)} s</div>`
    : `<div class="ask a" style="animation-delay:0s"><em>diagram</em>“${esc(d.title)}”</div>`
      + `<div class="ran a" style="animation-delay:${T_HEAD}s">built in, no model call</div>`)
    + '<div class="cols"><div class="code"></div><div class="mini"></div></div>';
  const cols = root.querySelector('.cols');
  const code = cols.querySelector('.code');
  const mini = cols.querySelector('.mini');

  const lines = jsonLines(d);
  const lineAt = [];   // delay per line
  const labelLine = [];   // box index -> line element
  lines.forEach((ln, i) => {
    const e = document.createElement('div');
    e.className = 'ln a';
    // The inline wrapper measures where the line's text ends; the block line is full width.
    e.innerHTML = `<span class="lw">${ln.html}</span>`;
    const at = T_LINES + i * T_STEP;
    e.style.animationDelay = `${at.toFixed(3)}s`;
    lineAt.push(at);
    if (ln.box >= 0) labelLine[ln.box] = { el: e, at };
    code.append(e);
  });

  // Geometry, in cols coordinates. offsetLeft and offsetTop ignore transforms, so the pane's
  // position, the record mode mirror and a later resize do not disturb it.
  const CW = cols.clientWidth, CH = cols.clientHeight;
  const mx = mini.offsetLeft, mw = mini.clientWidth;
  const n = d.boxes.length;
  const bw = Math.min(mw * 0.72, 24 * u), bh = 3.6 * u;
  const pitch = Math.min(CH / n, 7.2 * u);
  const top0 = (CH - pitch * n) / 2;
  const s = svg('svg', { class: 'wires', width: CW, height: CH, viewBox: `0 0 ${CW} ${CH}` }, cols);
  // Every hairline leaves its line's end straight, then bends from one common x: label lines
  // and boxes are in the same order, so no two hairlines cross.
  let xc = 0;
  for (const L of labelLine) { const w = L.el.querySelector('.lw'); xc = Math.max(xc, w.offsetLeft + w.offsetWidth); }
  xc = Math.min(xc + 1.6 * u, code.clientWidth);
  const boxAt = d.boxes.map((b, i) => {
    const y = top0 + pitch * i + (pitch - bh) / 2;
    const e = document.createElement('div');
    e.className = 'mbox a';
    e.textContent = b.label;
    Object.assign(e.style, { left: `${1.5 * u}px`, top: `${y}px`, width: `${bw}px`, height: `${bh}px` });
    const L = labelLine[i];
    e.style.animationDelay = `${(L.at + 0.28).toFixed(3)}s`;   // as its hairline arrives
    mini.append(e);
    // The hairline: from just after the label in the JSON to the box's left edge.
    // .code is the offset parent of the line's text and sits at the cols origin.
    const w = L.el.querySelector('.lw');
    const x0 = Math.min(w.offsetLeft + w.offsetWidth + 0.6 * u, xc);
    const y0 = L.el.offsetTop + L.el.offsetHeight / 2;
    const x1 = mx + 1.5 * u - 0.5 * u, y1 = y + bh / 2;
    const bend = (x1 - xc) * 0.5;
    svg('path', { class: 'hair draw', d: `M${x0},${y0} L${xc},${y0} C${xc + bend},${y0} ${x1 - bend},${y1} ${x1},${y1}`, pathLength: 1,
      style: `animation-delay:${(L.at + 0.05).toFixed(3)}s` }, s);
    return { x: mx + 1.5 * u, y, cx: mx + 1.5 * u + bw / 2 };
  });

  // Links last: neighbours as short straight arrows, any other link as a curve on the right.
  const idx = new Map(d.boxes.map((b, i) => [b.id, i]));
  const start = lineAt[lineAt.length - 1] + T_LINKS_GAP;
  const ah = 0.9 * u;   // arrowhead size
  d.links.forEach((l, k) => {
    const a = idx.get(l.from), b = idx.get(l.to);
    if (a === undefined || b === undefined) return;
    const A = boxAt[a], B = boxAt[b];
    const delay = `animation-delay:${(start + k * T_LINK_STEP).toFixed(3)}s`;
    let path, tip;
    if (b === a + 1) {
      path = `M${A.cx},${A.y + bh + 0.5 * u} L${B.cx},${B.y - 0.6 * u}`;
      tip = `M${B.cx - ah * 0.7},${B.y - 0.6 * u - ah} L${B.cx},${B.y - 0.6 * u} L${B.cx + ah * 0.7},${B.y - 0.6 * u - ah}`;
    } else {
      const xr = A.x + bw + 0.6 * u, out = xr + (2 + Math.abs(b - a) * 1.1) * u;
      const ya = A.y + bh / 2, yb = B.y + bh / 2;
      path = `M${xr},${ya} C${out},${ya} ${out},${yb} ${xr},${yb}`;
      tip = `M${xr + ah},${yb - ah * 0.7} L${xr},${yb} L${xr + ah},${yb + ah * 0.7}`;
    }
    svg('path', { class: 'link draw', d: path, pathLength: 1, style: delay }, s);
    svg('path', { class: 'tip a', d: tip, style: `animation-delay:${(start + k * T_LINK_STEP + 0.2).toFixed(3)}s` }, s);
  });
}
