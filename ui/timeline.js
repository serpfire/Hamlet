// A run as time: across the page with a box for each step, or down it where the page is narrow. A task, a batch and the runs
// behind Numbers share the colors, so a color means the same everywhere.
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "/vue.js";
import { Go } from "/links.js";
import { spread, stack } from "/spread.js";

const NAMES = { build: "Building", check: "Review", you: "Waiting for you", wait: "Waiting", find: "Finding the fault", land: "Landing" };
const ORDER = Object.keys(NAMES);
/** The least width, in pixels, at which a run is told across the page. */
const WIDE = 960;

export const span = (ms) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "under 1 min" : m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

/** Whole shares that add up to 100. */
const shares = (totals) => {
  const all = Object.values(totals).reduce((a, b) => a + b, 0) || 1;
  const exact = Object.entries(totals).map(([k, ms]) => [k, (100 * ms) / all]);
  const short = 100 - exact.reduce((n, [, x]) => n + Math.floor(x), 0);
  const up = new Set([...exact].sort((a, b) => (b[1] % 1) - (a[1] % 1)).slice(0, short).map(([k]) => k));
  return Object.fromEntries(exact.map(([k, x]) => [k, Math.floor(x) + (up.has(k) ? 1 : 0)]));
};

/** The bar across. `parts` are [kind, ms] pairs; `most` is the time that fills the whole width. */
export const Across = {
  props: ["parts", "most"],
  setup: (props) => ({ whole: computed(() => props.most ?? Math.max(1, props.parts.reduce((n, [, ms]) => n + ms, 0))) }),
  template: `<span class="across" aria-hidden="true"><i v-for="([k, ms], i) in parts" :key="i" :class="'k-' + k" :style="{ width: (100 * ms) / whole + '%' }"></i></span>`,
};

/** The big time, the bar and what each color took, as times or as shares. `beside` leaves the bar out and puts them on one line. */
export const Sum = {
  components: { Across },
  props: { ms: Number, about: String, parts: Array, totals: Object, share: Boolean, beside: Boolean, names: Object },
  setup: (props) => ({ span, NAMES, part: computed(() => shares(props.totals)), kinds: computed(() => ORDER.filter((k) => props.totals[k] > 0)) }),
  template: `<section class="took" :class="{ beside }"><p class="total">{{ span(ms) }} <span>{{ about }}</span></p><Across v-if="!beside" :parts="parts" />
      <ul class="key"><li v-for="k in kinds" :key="k"><i :class="'k-' + k"></i><span>{{ names?.[k] ?? NAMES[k] }}</span><strong>{{ share ? part[k] + "%" : span(totals[k]) }}</strong></li></ul></section>`,
};

const hour = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const date = (ms) => new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
const day = (ms) => new Date(ms).toDateString();
/** The day is said where it changes, and at the start of a run that is not today's. */
const newDay = (spans, i) => day(spans[i].at) !== day(i === 0 ? Date.now() : spans[i - 1].at);
const endOf = (run) => { const last = run.spans.at(-1); return last ? last.at + last.ms : run.from; };

/** What is known about a step, under its name. */
const Told = {
  components: { Go },
  props: ["s"],
  template: `<p v-if="s.note" class="mute">{{ s.note }}</p><p v-if="s.answer">You: {{ s.answer }}</p>
      <ul v-if="s.list" class="found"><li v-for="(l, n) in s.list" :key="n"><Go v-if="l.task" :to="{ kind: 'task', id: l.task }">{{ l.text }}</Go><template v-else>{{ l.text }}</template></li></ul>`,
};

/** The log down the page. */
export const Strip = {
  components: { Told },
  props: ["run"],
  setup: () => ({ span, newDay, hour, date, endOf }),
  template: `<ol class="strip"><template v-for="(s, i) in run.spans" :key="s.at"><li v-if="newDay(run.spans, i)" class="day">{{ date(s.at) }}</li>
      <li><time :datetime="new Date(s.at).toISOString()">{{ hour(s.at) }}</time><i :class="['k-' + s.kind, { going: s.going }]"></i><div><p class="what"><strong :class="{ bad: s.bad }">{{ s.what }}</strong><span>{{ span(s.ms) }}</span></p><Told :s="s" /></div></li></template>
      <li v-if="run.end" class="end" :class="{ good: run.good }"><time>{{ hour(endOf(run)) }}</time><i></i><p class="what"><strong>{{ run.end }}</strong></p></li></ol>`,
};

/** The run across the page: the bar, and under each section a line down to its box. `ui/spread.js` says where they go. */
export const Spread = {
  components: { Told },
  props: ["run"],
  emits: ["full"],
  setup(props, { emit }) {
    const root = ref(null), at = shallowRef(null), cut = shallowRef(new Set()), open = ref(null);
    const steps = computed(() => [...props.run.spans.map((s, i) => ({ ...s, key: s.at, day: newDay(props.run.spans, i) })), ...(props.run.end ? [{ key: "end", at: endOf(props.run), ms: 0, kind: props.run.good ? "end good" : "end", what: props.run.end }] : [])]);
    let shape = null, seen = "";
    const place = () => {
      const el = root.value, width = el?.clientWidth;
      if (!width) return;
      const now = JSON.stringify([width, innerHeight, steps.value]);
      if (now === seen) return;
      seen = now;
      const boxes = [...el.querySelectorAll(":scope > li > .box")], sheet = el.closest(".inside")?.parentElement;
      const room = (sheet ? sheet.clientHeight - (el.getBoundingClientRect().top - sheet.getBoundingClientRect().top + sheet.scrollTop) : innerHeight - el.getBoundingClientRect().top) - 24;
      el.classList.add("measuring");
      const need = boxes.map((b) => Math.max(...[...b.querySelectorAll(".when")].map((t) => t.offsetWidth)) + 34);
      const isCut = (b) => [...b.querySelectorAll("p.mute, p.mute ~ p, .found > li")].some((t) => t.scrollHeight > t.clientHeight + 1);
      let got = null;
      // Long words are told in fewer lines only when the run does not fit the screen otherwise.
      for (const lines of [4, 3, 2]) {
        el.style.setProperty("--lines", lines);
        const known = new Map(), tall = (i, w) => {
          const by = Math.floor(w / 8) * 8, key = `${i} ${by}`;
          if (!known.has(key)) { boxes[i].style.width = `${by}px`; known.set(key, boxes[i].offsetHeight + (isCut(boxes[i]) ? 28 : 0)); }
          return known.get(key);
        };
        // The time a change was live before it was opened again is no work, so it takes no room for its length.
        got = spread({ times: steps.value.map((s) => (s.kind === "live" ? 0 : s.ms)), need, tall, width, room }, shape);
        if (!got || got.fits) break;
      }
      if (got) got.boxes.forEach((b, i) => { boxes[i].style.width = `${b.w}px`; });
      const heights = boxes.map((b) => b.offsetHeight + (isCut(b) ? 28 : 0));
      cut.value = new Set(steps.value.filter((_, i) => isCut(boxes[i])).map((s) => s.key));
      el.classList.remove("measuring");
      if (!got) return emit("full");
      shape = got.first;
      at.value = stack(got, heights);
    };
    const watcher = new ResizeObserver(place);
    onMounted(() => { watcher.observe(root.value); document.fonts.ready.then(() => { seen = ""; place(); }); });
    onBeforeUnmount(() => watcher.disconnect());
    watch(steps, place, { flush: "post" });
    return { root, at, cut, open, steps, span, hour, date };
  },
  template: `<ol ref="root" class="spread" :style="{ height: at ? at.deep + 'px' : null }"><li v-for="(s, i) in steps" :key="s.key" :class="{ open: open === s.key }">
      <template v-if="at?.boxes[i]"><i class="part" :class="['k-' + s.kind, { going: s.going }]" :style="{ left: at.boxes[i].x + 'px', width: at.boxes[i].wide - 3 + 'px' }"></i><i class="down" :class="'k-' + s.kind" :style="{ left: at.boxes[i].x + 7 + 'px', height: at.boxes[i].y - 12 + 'px' }"></i></template>
      <div class="box" :style="{ left: (at?.boxes[i]?.left ?? 0) + 'px', top: (at?.boxes[i]?.y ?? 0) + 'px' }"><strong :class="{ bad: s.bad, good: s.kind === 'end good' }">{{ s.what }}</strong><span v-if="s.day" class="when">{{ date(s.at) }}</span><span class="when"><time :datetime="new Date(s.at).toISOString()">{{ hour(s.at) }}</time><span v-if="!s.kind.startsWith('end')">{{ span(s.ms) }}</span></span><Told :s="s" />
        <button v-if="cut.has(s.key)" type="button" class="link" :aria-expanded="open === s.key" :aria-label="(open === s.key ? 'Less about ' : 'More about ') + s.what" @click="open = open === s.key ? null : s.key">{{ open === s.key ? "Less" : "More" }}</button></div></li></ol>`,
};

const inOrder = (run) => run.spans.filter((s) => s.kind !== "live").map((s) => [s.kind, s.ms]);

/** One task's or batch's whole timeline. */
export const Timeline = {
  components: { Spread, Strip, Sum },
  props: ["run", "about", "names"],
  setup() {
    // A run with more steps than the page has room for is told down the page too.
    const root = ref(null), wide = ref(false), full = ref(false), watcher = new ResizeObserver(() => { wide.value = root.value?.clientWidth >= WIDE; });
    onMounted(() => { wide.value = root.value.clientWidth >= WIDE; watcher.observe(root.value); });
    onBeforeUnmount(() => watcher.disconnect());
    return { inOrder, root, full, across: computed(() => wide.value && !full.value) };
  },
  template: `<div ref="root" class="run"><Sum :ms="run.ms" :about="about" :parts="inOrder(run)" :totals="run.totals" :names="names" :beside="across" /><Spread v-if="across" :run="run" @full="full = true" /><Strip v-else :run="run" /></div>`,
};

/** The runs behind a time on Numbers, slowest first. Each opens as its own timeline. */
export const Runs = {
  components: { Across, Go, Sum },
  props: ["size", "days"],
  setup(props) {
    const hub = inject("hub"), got = shallowRef(null);
    watch([() => props.size, () => props.days, hub.state], async () => { const x = await hub.read(`/api/runs?size=${props.size}&days=${props.days}`); if (x) got.value = x; }, { immediate: true });
    const pairs = (totals) => ORDER.filter((k) => totals[k] > 0).map((k) => [k, totals[k]]);
    return { got, span, pairs, all: ref(false), most: computed(() => got.value.runs[0]?.ms ?? 1) };
  },
  template: `<p v-if="!got" class="empty">Reading…</p><p v-else-if="!got.changes" class="empty">Nothing of this size went live in this time.</p><template v-else>
      <Sum :ms="got.typical" :about="'typical of ' + got.changes" :parts="pairs(got.totals)" :totals="got.totals" share />
      <section><h2>Slowest first</h2><ul class="runs"><li v-for="r in all ? got.runs : got.runs.slice(0, 10)" :key="r.task"><Go :to="{ kind: 'task', id: r.task }">{{ r.title }}</Go><strong>{{ span(r.ms) }}</strong><Across :parts="pairs(r.totals)" :most="most" /></li></ul>
        <button v-if="got.runs.length > 10 && !all" class="link" @click="all = true">Show {{ got.runs.length - 10 }} more</button></section></template>`,
};
