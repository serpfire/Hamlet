// Columns side by side, each scrolling on its own, with a handle between each pair that a drag, the arrow keys or a
// double click moves. Widths are kept in this browser. Under 1100px one column shows at a time.
import { computed, onMounted, onUnmounted, ref, shallowRef } from "/vue.js";

export const WIDE = "(min-width: 1100px)";
const MIN = 300;
const sum = (list) => list.reduce((n, x) => n + x, 0);
export const shares = (weights) => weights.map((w) => w / sum(weights));

/** Shares changed so no column is under `min` of `total`; equal ones when they cannot all be. */
export function fit(wanted, total, min) {
  if (!(total >= wanted.length * min)) return wanted.map(() => 1 / wanted.length);
  const widths = shares(wanted).map((s) => s * total);
  const short = sum(widths.map((w) => Math.max(0, min - w))), spare = sum(widths.map((w) => Math.max(0, w - min)));
  return widths.map((w) => (w < min ? min : short === 0 ? w : w - (short * (w - min)) / spare) / total);
}

/** Column i and the next trade `by` px, each kept at least `min`. */
export function trade(widths, i, by, min) {
  const pair = widths[i] + widths[i + 1];
  const left = Math.min(Math.max(widths[i] + by, min), pair - min);
  return widths.map((w, k) => (k === i ? left : k === i + 1 ? pair - left : w));
}

/** The saved shares, or null when there are none or they are not for these columns. */
export function saved(raw, ids) {
  try {
    const kept = JSON.parse(raw);
    const list = ids.map((id) => kept?.[id]);
    return Object.keys(kept ?? {}).length === ids.length && list.every((x) => Number.isFinite(x) && x > 0) ? shares(list) : null;
  } catch {
    return null; // Widths that cannot be read are only widths: the columns start again from their own.
  }
}

export const Columns = {
  props: { columns: Array, name: String, only: String },
  setup(props) {
    const ids = props.columns.map((c) => c.id), start = shares(props.columns.map((c) => c.weight));
    const grid = ref(null), wanted = shallowRef(saved(localStorage.getItem(props.name), ids) ?? start), total = ref(null), held = ref(null);
    const now = computed(() => (total.value === null ? wanted.value : fit(wanted.value, total.value, MIN)));
    const widths = () => now.value.map((s) => s * total.value);
    const keep = () => localStorage.setItem(props.name, JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, now.value[i]]))));
    const media = matchMedia(WIDE);
    const measure = () => { total.value = media.matches && grid.value ? grid.value.clientWidth - (ids.length - 1) * parseFloat(getComputedStyle(grid.value).columnGap) : null; };
    const watcher = new ResizeObserver(measure);
    let drag = null;
    const press = (i, e) => { if (e.button === 0) (e.preventDefault(), e.currentTarget.setPointerCapture(e.pointerId), (drag = { i, x: e.clientX, widths: widths() }), (held.value = i)); };
    const move = (e) => { if (drag) wanted.value = shares(trade(drag.widths, drag.i, e.clientX - drag.x, MIN)); };
    const drop = () => { if (drag) ((drag = null), (held.value = null), keep()); };
    const nudge = (i, by) => ((wanted.value = shares(trade(widths(), i, by, MIN))), keep());
    const reset = (i) => { const w = widths(), pair = w[i] + w[i + 1]; nudge(i, (pair * start[i]) / (start[i] + start[i + 1]) - w[i]); };
    const key = (i, e) => {
      const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
      if (by === undefined && e.key !== "Enter") return;
      e.preventDefault();
      by === undefined ? reset(i) : nudge(i, e.shiftKey ? by * 4 : by);
    };
    onMounted(() => (watcher.observe(grid.value), measure()));
    onUnmounted(() => watcher.disconnect());
    return { grid, total, held, press, move, drop, reset, key, template: computed(() => now.value.map((s) => `minmax(0, ${s}fr)`).join(" ")), part: (i) => Math.round((100 * now.value[i]) / (now.value[i] + now.value[i + 1])) };
  },
  template: `<div ref="grid" class="columns" :style="{ '--columns': template }"><div v-for="(c, i) in columns" :key="c.id" class="column" :class="{ off: c.id !== only }"><section :aria-label="c.label" class="well" :class="c.id"><slot :name="c.id" /></section>
      <div v-if="total !== null && i < columns.length - 1" class="handle" :class="{ held: held === i }" role="separator" tabindex="0" aria-orientation="vertical" :aria-valuenow="part(i)" aria-valuemin="0" aria-valuemax="100" :aria-label="'Resize ' + c.label + ' and ' + columns[i + 1].label" title="Drag to resize. Double-click to reset."
        @pointerdown="press(i, $event)" @pointermove="move" @pointerup="drop" @pointercancel="drop" @lostpointercapture="drop" @dblclick="reset(i)" @keydown="key(i, $event)"></div></div></div>`,
};
