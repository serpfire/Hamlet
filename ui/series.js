// How a time on Numbers moved: a small line in its row, and the same large in the popup, with its slowest tenth and how much ran.
// A part of the span that holds nothing is a gap in the line. Each starts at zero and has a scale of its own, since the slowest
// tenth can take twenty times as long as the typical one and would press it flat.
import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { ask, long } from "/parts.js";

export const SPANS = [[1, "day"], [7, "7 days"], [30, "30 days"], [90, "90 days"]];
const WIDE = 108, TALL = 28, EDGE = 4;

/** A path through the parts that have a value. One between two gaps is a line of no length, which its round ends make a dot. */
const path = (parts, x, y) => parts.map((p, i) => (p === null ? "" : `${i > 0 && parts[i - 1] !== null ? "L" : `M${x(i)} ${y(p)}L`}${x(i)} ${y(p)}`)).join("");
const last = (parts) => parts.findLastIndex((p) => p !== null);
const near = (n) => Math.round(n * 10) / 10;

export const Over = {
  props: ["name", "series", "days"],
  setup(props) {
    const hub = inject("hub"), parts = computed(() => props.series.parts), most = computed(() => Math.max(1, ...parts.value.map((p) => p?.typical ?? 0)));
    const x = (i) => near(EDGE + (i * (WIDE - 2 * EDGE)) / (parts.value.length - 1)), y = (p) => near(TALL - EDGE - ((TALL - 2 * EDGE) * p.typical) / most.value);
    return { WIDE, TALL, line: computed(() => path(parts.value, x, y)), end: computed(() => { const i = last(parts.value); return { x: x(i), y: y(parts.value[i]) }; }),
      enough: computed(() => parts.value.filter((p) => p !== null).length > 1), open: () => hub.open({ kind: "series", id: props.name, days: props.days }) };
  },
  template: `<button v-if="enough" class="over-time" :aria-label="name + ' over time, open the chart'" title="Open the chart" @click="open"><svg :width="WIDE" :height="TALL" aria-hidden="true"><path :d="line" /><circle :cx="end.x" :cy="end.y" r="3.5" /></svg></button>`,
};

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const STEPS = [SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 20 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 5 * HOUR, 10 * HOUR, DAY, 2 * DAY, 5 * DAY, 10 * DAY, 30 * DAY];
const round = (ms) => (ms === 0 ? "0" : ms < MINUTE ? `${ms / SECOND} s` : ms < HOUR ? `${ms / MINUTE} min` : `${ms / HOUR} h`);
const LEFT = 62, RIGHT = 10, NAME = 34, LINES = 130, GAP = 22, BARS = 44, FOOT = 28;

export const SeriesPage = {
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), days = ref(props.link.days ?? 7), n = shallowRef(null), wrong = ref(""), box = ref(null), wide = ref(800), picked = ref(null);
    // One read at a time: what happens during one asks for one more after it. The line stays while its new figures come, and
    // an answer or a failure for a span that was left meanwhile is not shown. A part picked in one span is none of the next.
    let reading = false, again = false;
    const read = async () => {
      if (reading) return void (again = true);
      reading = true;
      do {
        again = false;
        const asked = days.value;
        try {
          const got = await ask(`/api/numbers?days=${asked}`);
          if (asked !== days.value) continue;
          if (n.value?.days !== got.days) picked.value = null;
          (n.value = got, wrong.value = "");
        } catch (error) { if (asked === days.value) wrong.value = error.message; }
      } while (again);
      reading = false;
    };
    watch(hub.state, read, { immediate: true });
    watch(days, read);
    const size = new ResizeObserver(([e]) => (wide.value = Math.max(260, e.contentRect.width)));
    onMounted(() => size.observe(box.value));
    onUnmounted(() => size.disconnect());

    const series = computed(() => (n.value?.steps.find((s) => s.step === props.link.id) ?? n.value?.journeys.find((j) => j.size === props.link.id))?.series ?? null);
    const chart = computed(() => {
      if (series.value === null) return null;
      const { parts, from, each } = series.value, room = wide.value - LEFT - RIGHT, slot = room / parts.length, runs = Math.max(1, ...parts.map((p) => p?.runs ?? 0));
      const x = (i) => near(LEFT + (i + 0.5) * slot);
      const panel = (key, name, at) => {
        const most = Math.max(SECOND, ...parts.map((p) => p?.[key] ?? 0)), step = STEPS.find((s) => most / s <= 3) ?? Math.ceil(most / 3 / DAY) * DAY, top = Math.ceil(most / step) * step;
        const y = (ms) => near(at + NAME + LINES - (LINES * ms) / top);
        return { key, name, at, y: (p) => y(p[key]), line: path(parts, x, (p) => y(p[key])), rules: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => ({ y: y(i * step), label: round(i * step) })) };
      };
      const tall = NAME + LINES + GAP, base = 2 * tall + NAME + BARS;
      // Names of days stand whole days apart, or one day would be named twice.
      const day = each < DAY && each > HOUR ? DAY / each : 1, apart = Math.ceil(parts.length / Math.max(2, Math.floor(room / 90)) / day) * day;
      const time = (i) => new Date(from + i * each).toLocaleString([], each <= HOUR ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
      return { parts, slot, x, base, runs, tall: base + FOOT, panels: [panel("typical", "Typical time", 0), panel("slow", "The slowest tenth took this or more", tall)],
        bars: parts.flatMap((p, i) => (p === null ? [] : [{ i, x: x(i) - Math.max(1, slot - 2) / 2, w: Math.max(1, slot - 2), h: Math.max(2, (BARS * p.runs) / runs) }])),
        times: parts.flatMap((_, i) => (i % apart === 0 && x(i) < wide.value - 30 ? [{ x: x(i), label: time(i) }] : [])) };
    });
    const on = computed(() => (chart.value === null ? -1 : picked.value ?? last(chart.value.parts)));
    const told = computed(() => {
      if (on.value < 0) return null;
      const { from, each, parts } = series.value, p = parts[on.value], start = new Date(from + on.value * each), end = new Date(from + (on.value + 1) * each), day = { month: "short", day: "numeric" }, hour = { hour: "numeric", minute: "2-digit" };
      const when = `${start.toLocaleString([], { ...day, ...hour })} to ${end.toLocaleString([], end.getDate() === start.getDate() ? hour : { ...day, ...hour })}`;
      const what = n.value.journeys.some((j) => j.size === props.link.id) ? "change" : "run";
      return { when, words: p === null ? "Nothing in this time." : `Typical ${long(p.typical)}, slowest tenth ${long(p.slow)}, ${p.runs} ${what}${p.runs === 1 ? "" : "s"}${p.failed ? `, ${p.failed} did not go through` : ""}` };
    });
    const pick = (i) => (picked.value = Math.min(chart.value.parts.length - 1, Math.max(0, i)));
    const point = (e) => pick(Math.floor((e.clientX - box.value.getBoundingClientRect().left - LEFT) / chart.value.slot));
    const move = (e) => { const to = { ArrowLeft: on.value - 1, ArrowRight: on.value + 1, Home: 0, End: chart.value.parts.length - 1 }[e.key]; if (to !== undefined) (e.preventDefault(), pick(to)); };
    return { SPANS, LEFT, NAME, BARS, days, n, wrong, box, wide, chart, on, told, point, move };
  },
  template: `<section class="series"><div class="tabs" role="group" aria-label="Over the last"><button v-for="[d, name] in SPANS" :key="d" :aria-pressed="d === days" @click="days = d">{{ d === 1 ? "1 day" : name }}</button></div>
      <p v-if="wrong" class="said">{{ wrong }}</p>
      <p v-if="told" class="reading" aria-live="polite"><strong>{{ told.when }}</strong>{{ told.words }}</p><p v-else-if="n" class="empty">Nothing has been measured in this time.</p>
      <div ref="box" class="chart"><svg v-if="told" :viewBox="'0 0 ' + wide + ' ' + chart.tall" :height="chart.tall" tabindex="0" role="img" :aria-label="link.id + ' over time. The arrow keys go from part to part. ' + told.when + ': ' + told.words" @pointermove="point" @pointerdown="point" @keydown="move">
        <line class="cursor" :x1="chart.x(on)" :x2="chart.x(on)" :y1="NAME" :y2="chart.base" />
        <g v-for="g in chart.panels" :key="g.key" :class="g.key"><text class="name" x="0" :y="g.at + 16">{{ g.name }}</text>
          <template v-for="r in g.rules" :key="r.y"><line class="rule" :x1="LEFT" :x2="wide" :y1="r.y" :y2="r.y" /><text :x="LEFT - 10" :y="r.y + 5" text-anchor="end">{{ r.label }}</text></template>
          <path :d="g.line" /><circle v-if="chart.parts[on]" :cx="chart.x(on)" :cy="g.y(chart.parts[on])" r="4.5" /></g>
        <text class="name" x="0" :y="chart.base - BARS - 18">How many</text><text :x="LEFT - 10" :y="chart.base - BARS + 12" text-anchor="end">{{ chart.runs }}</text><text :x="LEFT - 10" :y="chart.base" text-anchor="end">0</text>
        <rect v-for="b in chart.bars" :key="b.i" :class="{ on: b.i === on }" :x="b.x" :y="chart.base - b.h" :width="b.w" :height="b.h" rx="2" />
        <text v-for="t in chart.times" :key="t.x" :x="t.x" :y="chart.tall - 6" text-anchor="middle">{{ t.label }}</text></svg></div></section>`,
};
