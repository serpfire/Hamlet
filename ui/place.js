// Where a small window floats: never past the edge of what is in sight, beside what it is about where there is room, and
// anywhere a person drags it. The Hamlet page and the comment layer on a preview both use it, so it uses nothing from outside itself.

const EDGE = 12, STEP = 24, ARROWS = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
/** What is in sight. The keyboard of a phone takes room from this one, and not from `innerHeight`. */
export const sight = () => { const v = visualViewport; return { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height }; };

/** The place nearest to this one where all of it is in sight. */
export function inside(el, x, y) {
  const s = sight(), fit = (at, from, size, room) => Math.max(from + EDGE, Math.min(at, from + room - size - EDGE));
  return { x: fit(x, s.left, el.offsetWidth, s.width), y: fit(y, s.top, el.offsetHeight, s.height) };
}
/** How much of a rectangle this hides from its place, in square pixels. */
export const hides = (x, y, w, h, r) => Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top));

/** Under it, else over it, else at a side: the first place that hides nothing of it, or the one that hides least. */
export function beside(el, r, gap = 8) {
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  return [[r.left, r.bottom + gap], [r.left, r.top - gap - h], [r.right + gap, r.top], [r.left - gap - w, r.top]]
    .map(([x, y]) => inside(el, x, y)).map((p) => [p, hides(p.x, p.y, w, h, r)]).sort((a, b) => a[1] - b[1])[0][0];
}

/** Lets a person drag it by the part that `handle` finds, or move it with the arrow keys from its `.move` button.
 *  The rest of it is left alone, so its words can be selected. `move` puts it at a place. */
export function movable(el, handle, move) {
  let from = null;
  const to = (x, y) => move(inside(el, x, y));
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.target.closest(handle) || e.target.closest("button:not(.move), a, input, textarea")) return;
    const r = el.getBoundingClientRect();
    from = { x: e.clientX - r.left, y: e.clientY - r.top };
    el.setPointerCapture(e.pointerId);
    el.classList.add("moving");
  });
  // A press on the handle leaves the cursor in the box one was writing in, and the selected words selected.
  el.addEventListener("mousedown", (e) => { if (from) e.preventDefault(); });
  el.addEventListener("pointermove", (e) => { if (from) to(e.clientX - from.x, e.clientY - from.y); });
  el.addEventListener("lostpointercapture", () => { from = null; el.classList.remove("moving"); });
  el.addEventListener("keydown", (e) => {
    const by = ARROWS[e.key], r = el.getBoundingClientRect();
    if (!by || !e.target.closest(".move")) return;
    e.preventDefault();
    e.stopPropagation();
    to(r.left + by[0], r.top + by[1]);
  });
}
/** Pulls it back into sight when it grows, or when what is in sight gets smaller. */
export function stays(el, move) {
  const back = () => {
    if (!el.isConnected) return void visualViewport.removeEventListener("resize", back);
    el.style.maxHeight = `${sight().height - 2 * EDGE}px`;
    const r = el.getBoundingClientRect(), p = inside(el, r.left, r.top);
    if (r.width > 0 && (Math.abs(p.x - r.left) > 1 || Math.abs(p.y - r.top) > 1)) move(p);
  };
  visualViewport.addEventListener("resize", back);
  new ResizeObserver(back).observe(el);
}
export const GRIP = `<svg viewBox="0 0 20 12" aria-hidden="true"><path d="M3 3h.01M10 3h.01M17 3h.01M3 9h.01M10 9h.01M17 9h.01"/></svg>`;
