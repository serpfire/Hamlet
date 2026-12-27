// Where each step of a run goes when it is told across the page: a section of the bar, and a box under it. Steps go in groups.
// A group reads down in time: its first box is the highest and each next one is lower. A box ends before the next step's line,
// and grows to the left under the boxes before it when it needs more room, so the line down to a box crosses no other box.

/** Pixels between boxes, from a box to the next section, the least width of a section, from the bar to the first box, and the widest box. */
const GAP = 12, BESIDE = 3, LEAST = 16, TOP = 44, WIDEST = 370;
/** What one more group costs, so that a short run is one stair from its oldest step to its newest. */
const APART = 80;

/** As wide as each took time, but no narrower than `least`, and as wide as the page together. */
function widths(times, least, width) {
  const at = (k) => times.map((t, i) => Math.max(least[i], k * t)), sum = (k) => at(k).reduce((a, b) => a + b, 0);
  let low = 0, high = width / Math.max(1, ...times);
  for (let n = 0; n < 40; n++) [low, high] = sum((low + high) / 2) > width ? [low, (low + high) / 2] : [(low + high) / 2, high];
  const got = at(low), rest = (width - got.reduce((a, b) => a + b, 0)) / got.length;
  return got.map((w) => w + rest);
}

/** One way to group them, and how bad it is: too tall for the screen first, then sections that do not look as long as they were. */
function lay(first, { times, need, tall, width, room }) {
  const n = times.length, last = times.map((_, i) => i === n - 1 || first.has(i + 1)), least = last.map((l) => (l ? LEAST + GAP - BESIDE : LEAST));
  // Every box of a group may begin where the group does, so its first section makes the room that any of them needs.
  for (let i = 0, start = 0; i < n; i++) {
    if (first.has(i)) start = i;
    least[start] = Math.max(least[start], need[i] + GAP - LEAST * (i - start));
  }
  if (least.reduce((a, b) => a + b, 0) > width) return null;
  const wide = widths(times, least, width), x = wide.map((_, i) => wide.slice(0, i).reduce((a, b) => a + b, 0)), all = times.reduce((a, b) => a + b, 0) || 1;
  const boxes = [];
  let start = 0, y = TOP, deep = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    if (first.has(i)) [start, y] = [x[i], TOP];
    const end = i === n - 1 ? width : x[i + 1] - (last[i] ? GAP : BESIDE), w = Math.min(end - start, Math.max(WIDEST, need[i]));
    boxes[i] = { x: x[i], left: Math.min(x[i], end - w), y, w, wide: wide[i] };
    y += tall(i, w) + GAP;
    deep = Math.max(deep, y - GAP);
    bad += Math.abs(wide[i] - (width * times[i]) / all);
    // A shorter step that looks longer than another says something untrue.
    for (let j = i + 1; j < n; j++) {
      const [long, short] = times[i] >= times[j] ? [i, j] : [j, i];
      if (times[long] > times[short] * 1.3 && wide[long] < wide[short]) bad += (wide[short] - wide[long]) * 0.6;
    }
  }
  return { boxes, deep, fits: deep <= room, first, score: Math.max(0, deep - room) * 100 + bad + deep / 2 + first.size * APART };
}

/** The same grouping with each box as tall as it turned out to be. */
export function stack(got, heights) {
  const boxes = [];
  let y = TOP, deep = 0;
  for (let i = 0; i < heights.length; i++) {
    if (got.first.has(i)) y = TOP;
    boxes[i] = { ...got.boxes[i], y };
    y += heights[i] + GAP;
    deep = Math.max(deep, y - GAP);
  }
  return { ...got, boxes, deep };
}

/**
 * The best grouping found, or null when there are more steps than the page is wide enough for. `times` are the lengths, `need` the
 * least width of each box and `tall` how tall a box is at a width. With `keep`, the grouping of before stays while it is about as
 * good, so a run that goes on does not jump about.
 */
export function spread(given, keep = null) {
  const n = given.times.length;
  if (n === 0) return null;
  const starts = [1, 2, 3, 4, 6, n].map((size) => new Set(given.times.map((_, i) => i).filter((i) => i > 0 && i % size === 0)));
  const seen = new Map(), of = (first) => { const key = [...first].sort((a, b) => a - b).join(); if (!seen.has(key)) seen.set(key, lay(first, given)); return seen.get(key); };
  const score = (l) => l?.score ?? Infinity;
  // From each start, the one change that helps most is made until none does: a group begins here or not, or begins one step on.
  const climb = (from) => {
    for (let best = from; ; ) {
      const next = given.times.flatMap((_, i) => {
        if (i === 0) return [];
        const other = new Set(best);
        if (!other.delete(i)) return [other.add(i)];
        return [other, ...[i - 1, i + 1].filter((j) => j > 0 && j < n && !best.has(j)).map((j) => new Set(other).add(j))];
      }).reduce((a, b) => (score(of(b)) < score(of(a)) ? b : a), best);
      if (next === best) return of(best);
      best = next;
    }
  };
  const best = starts.map(climb).reduce((a, b) => (score(b) < score(a) ? b : a)), before = keep && of(new Set([...keep].filter((i) => i < n)));
  return before && before.fits === best?.fits && before.score <= best.score * 1.2 ? before : best;
}
