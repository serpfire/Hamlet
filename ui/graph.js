// The swarm's dependency graph: drag to move, pinch or Ctrl-scroll to zoom, Tab and Enter to open a task.
import dagre from "/dagre.js";
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "/vue.js";

const WORDS = { open: "Ready", blocked: "Waiting on another task", running: "Being built", waiting: "Waiting for an answer", checking: "Being checked", reviewing: "Being reviewed", done: "Built", landed: "Built and landed", failed: "Needs help", queued: "Built, in line to land", held: "Built, held back", batched: "Built, landing now", ejected: "Sent back" };
const OVER = ["done", "landed", "queued", "batched"];
/** Built: its work is finished and reviewed, wherever its landing has got to. */
const BUILT = [...OVER, "held"];
const W = 330, H = 106;
const ROOM = 31;
/** A title on at most two lines, broken between words. */
function twoLines(text) {
  if (text.length <= ROOM) return [text];
  const at = text.lastIndexOf(" ", ROOM);
  const first = at > 8 ? text.slice(0, at) : text.slice(0, ROOM);
  const rest = text.slice(first.length).trim();
  return [first, rest.length > ROOM ? `${rest.slice(0, ROOM - 1)}…` : rest];
}

/** The edges on the longest chain of unfinished tasks. */
function longest(nodes, edges) {
  const left = new Set(nodes.filter((n) => !OVER.includes(n.show)).map((n) => n.id));
  const from = Map.groupBy(edges.filter((e) => left.has(e.needs) && left.has(e.task)), (e) => e.needs);
  const best = new Map();
  const walk = (id) => {
    if (!best.has(id)) best.set(id, (from.get(id) ?? []).map((e) => [e.task, ...walk(e.task)]).reduce((a, b) => (b.length > a.length ? b : a), []));
    return best.get(id);
  };
  const chain = [...left].map((id) => [id, ...walk(id)]).reduce((a, b) => (b.length > a.length ? b : a), []);
  return new Set(chain.slice(1).map((id, i) => `${chain[i]} ${id}`));
}

export const SwarmGraph = {
  props: ["nodes", "edges"],
  emits: ["open"],
  setup(props, { emit }) {
    const box = ref(null), view = reactive({ x: 0, y: 0, k: 1 });
    let touched = false;
    // Laid out again only when the shape changes, so a task changing state never makes the picture jump.
    const shape = computed(() => JSON.stringify([props.nodes.map((n) => n.id), props.edges.filter((e) => props.nodes.some((n) => n.id === e.task) && props.nodes.some((n) => n.id === e.needs)).map((e) => [e.needs, e.task])]));
    const laid = computed(() => {
      const [ids, links] = JSON.parse(shape.value);
      const g = new dagre.graphlib.Graph();
      g.setGraph({ rankdir: "LR", nodesep: 18, ranksep: 70, marginx: 24, marginy: 24 });
      g.setDefaultEdgeLabel(() => ({}));
      ids.forEach((id) => g.setNode(id, { width: W, height: H }));
      links.forEach(([a, b]) => g.setEdge(a, b));
      dagre.layout(g);
      const at = new Map(ids.map((id) => [id, { x: g.node(id).x - W / 2, y: g.node(id).y - H / 2 }]));
      return { at, w: g.graph().width ?? W, h: g.graph().height ?? H, lines: g.edges().map((e) => {
        // From the right side of one task to the left side of the next, by the points the layout routed it through.
        const a = at.get(e.v), b = at.get(e.w);
        const from = [a.x + W, a.y + H / 2], to = [b.x, b.y + H / 2];
        const via = g.edge(e).points.slice(1, -1).filter((p) => p.x > from[0] && p.x < to[0]).map((p) => [p.x, p.y]);
        const stops = via.length > 1 ? [from, ...via, to] : [from, to];
        const d = stops.slice(1).map(([x, y], i) => { const [px, py] = stops[i], m = (px + x) / 2; return `C${m} ${py} ${m} ${y} ${x} ${y}`; }).join("");
        return { from: e.v, to: e.w, d: `M${from[0]} ${from[1]}${d}` };
      }) };
    });
    const chain = computed(() => longest(props.nodes, props.edges));
    const lines = computed(() => laid.value.lines.map((l) => ({ ...l, kind: chain.value.has(`${l.from} ${l.to}`) ? "long" : OVER.includes(props.nodes.find((n) => n.id === l.from)?.show) ? "over" : "" })));
    const cards = computed(() => props.nodes.filter((n) => laid.value.at.has(n.id)).map((n) => ({ ...n, ...laid.value.at.get(n.id), label: twoLines(n.title), word: WORDS[n.show] ?? n.show, built: BUILT.includes(n.show) })));
    const fit = () => {
      if (!box.value) return;
      const { clientWidth: w, clientHeight: h } = box.value;
      const k = Math.min(1, w / laid.value.w, h / laid.value.h);
      // Below this the words cannot be read, so a big graph starts at its left edge at a size that can.
      const size = Math.max(k, 0.62);
      Object.assign(view, { k: size, x: k < size ? 0 : (w - laid.value.w * size) / 2, y: laid.value.h * size > h ? 0 : (h - laid.value.h * size) / 2 });
    };
    const zoom = (f, cx = box.value.clientWidth / 2, cy = box.value.clientHeight / 2) => {
      const k = Math.min(2.5, Math.max(0.15, view.k * f));
      touched = true;
      Object.assign(view, { k, x: cx - ((cx - view.x) * k) / view.k, y: cy - ((cy - view.y) * k) / view.k });
    };
    const fingers = new Map();
    let moved = 0, spread = 0;
    const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const down = (e) => { fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; if (fingers.size === 2) spread = gap(); };
    const move = (e) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved += Math.abs(e.clientX - was.x) + Math.abs(e.clientY - was.y);
      if (fingers.size === 2) {
        const now = gap(), r = box.value.getBoundingClientRect(), [a, b] = [...fingers.values()];
        if (spread > 0) zoom(now / spread, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        spread = now;
      } else if (moved > 4) {
        touched = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        view.x += e.clientX - was.x;
        view.y += e.clientY - was.y;
      }
    };
    const up = (e) => fingers.delete(e.pointerId);
    const wheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = box.value.getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    };
    const open = (id) => { if (moved <= 4) emit("open", id); };
    const key = (e, id) => { if (e.key === "Enter" || e.key === " ") (e.preventDefault(), emit("open", id)); };
    const again = () => ((touched = false), fit());
    // The browser's own full screen where it has one for a part of a page; an iPhone has none, so there it fills the window.
    const whole = ref(false);
    const grow = async () => {
      if (whole.value) return document.fullscreenElement ? document.exitFullscreen() : void (whole.value = false, touched = false);
      whole.value = true;
      touched = false;
      if (box.value.requestFullscreen) await box.value.requestFullscreen().catch((error) => console.warn("full screen:", error.message));
    };
    const left = () => { if (!document.fullscreenElement) (whole.value = false, touched = false); };
    // An open task or a search is on top of the graph, and Escape is theirs first.
    const leave = (e) => { if (e.key === "Escape" && whole.value && !document.fullscreenElement && !document.querySelector("dialog[open]")) (whole.value = false, touched = false); };
    const watcher = new ResizeObserver(() => touched || fit());
    onMounted(() => (watcher.observe(box.value), fit(), document.addEventListener("fullscreenchange", left), addEventListener("keydown", leave)));
    onUnmounted(() => (watcher.disconnect(), document.removeEventListener("fullscreenchange", left), removeEventListener("keydown", leave)));
    watch(shape, () => touched || fit(), { flush: "post" });
    return { whole, grow, box, view, cards, lines, W, H, zoom, again, down, move, up, wheel, open, key };
  },
  template: `<div class="graph" :class="{ whole }" ref="box">
      <svg role="group" aria-label="Dependency graph" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @wheel="wheel">
        <defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mute)" /></marker></defs>
        <g :transform="'translate(' + view.x + ' ' + view.y + ') scale(' + view.k + ')'">
          <path v-for="l in lines" :key="l.from + l.to" class="edge" :class="l.kind" :d="l.d" marker-end="url(#tip)" />
          <g v-for="n in cards" :key="n.id" class="node" :class="[n.show, { built: n.built }]" :transform="'translate(' + n.x + ' ' + n.y + ')'" tabindex="0" role="button" :aria-label="n.title + ', ' + n.word" @click="open(n.id)" @keydown="key($event, n.id)">
            <title>{{ n.title }}</title><rect :width="W" :height="H" rx="9" /><text x="14" y="31" class="st"><tspan v-for="(l, i) in n.label" :key="i" x="14" :dy="i * 25">{{ l }}</tspan></text><text x="14" :y="n.label.length > 1 ? 86 : 60">{{ n.word }}</text><g v-if="n.built" class="check" :transform="'translate(' + (W - 8) + ' 8)'"><circle r="17" /><path d="M-7.5 0.5L-2.5 5.5L7.5 -5.5" /></g></g>
        </g></svg>
      <p v-if="!cards.length" class="empty" style="position:absolute;inset:40% 0 auto;text-align:center">No tasks to show.</p>
      <div class="tools"><button @click="zoom(1.25)" aria-label="Zoom in">+</button><button @click="zoom(0.8)" aria-label="Zoom out">−</button><button @click="again">Fit</button><button @click="grow" :aria-pressed="whole">{{ whole ? "Leave full screen" : "Full screen" }}</button></div></div>`,
};
