// Progress: whether Hamlet gets better. What needs the owner stands first, then the biggest problem, the systems, the changes made
// to Hamlet and what is built next. A system and a change each open as a page of their own, by the address.
import { computed, inject, onMounted, shallowRef, watch } from "/vue.js";
import { Ask, AskPanel, useAsking } from "/asking.js";
import { Rich } from "/links.js";
import { Act, ask } from "/parts.js";

const WORDS = { better: "Better", worse: "Worse", unsure: "Can't tell yet", flat: "No clear difference", early: "Too early", none: "Not measured", test: "In a test", undoing: "Being taken back", undone: "Taken back", kept: "Kept", dropped: "Dropped", };
const FEW = 5, NEXT = 3;
const day = (ms) => new Date(ms).toDateString();
/** One that nobody wrote down has only the time it was marked as built. */
const live = ({ at, marked }) => {
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const on = day(at) === day(Date.now()) ? "today" : day(at) === day(Date.now() - 86_400_000) ? "yesterday" : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
  return `${marked ? "Marked as built" : "Live"} ${on}, ${time}`;
};
const numbers = (r) => `${r.before} to ${r.after} ${r.what}`;
/** What a lesson's test has shown so far. */
const tested = (l) => [
  !l.what ? "" : `${l.after} ${l.what} ${l.unit} with it, ${l.before} without`,
  l.has === undefined ? "" : `${Math.min(l.has, l.aim)} of ${l.aim} tasks with it, ${Math.min(l.not, l.aim)} of ${l.aim} without`,
].filter(Boolean);

/** The last rounds as bars, the later half bright. */
const Spark = {
  props: ["line"],
  setup: (props) => ({ most: computed(() => Math.max(1e-9, ...props.line.values)) }),
  template: `<span class="spark" role="img" :aria-label="'The last ' + line.values.length + ' checks: ' + line.values.join(', ')"><i v-for="(v, i) in line.values" :key="i" :class="{ now: i >= line.half }" :style="{ height: Math.max(4, (100 * v) / most) + '%' }"></i></span>`,
};

const Line = {
  components: { Spark },
  props: ["line", "to"],
  setup: () => ({ WORDS }),
  template: `<li class="system"><a v-if="to" :href="to"><strong>{{ line.name }}</strong></a><strong v-else>{{ line.name }}</strong>
      <span class="moved"><template v-if="line.before !== undefined"><b>{{ line.before }}</b> to <b class="now">{{ line.after }}</b></template><span class="mute">{{ line.what }} {{ line.unit }}</span></span><Spark :line="line" /><span class="verdict" :class="line.state">{{ WORDS[line.state] }}</span></li>`,
};

const Change = {
  props: ["c"],
  setup: () => ({ WORDS, live, numbers }),
  template: `<li><a :href="'#progress/' + c.id"><strong>{{ c.title }}</strong><span v-if="c.fresh" class="fresh">New</span><span class="mute">{{ c.result.state === "test" ? c.result.has + " tasks with it, " + c.result.not + " without" : live(c) + (c.result.what ? ", " + numbers(c.result) : "") }}</span></a>
      <span class="verdict" :class="c.result.state">{{ WORDS[c.result.state] }}</span></li>`,
};

const Overview = {
  components: { Act, Ask, Change, Line },
  props: ["p"],
  setup: () => ({ FEW, NEXT }),
  template: `<section><div class="head"><h1>Progress</h1><div class="row"><Ask on="progress" title="Progress as a whole" label="Ask Hamlet" /><Act label="Ask for an improvement" tool="ask_improvement" :args="{}" needs="words" /></div></div></section>
    <section v-if="p.needs.length"><h2>Needs you</h2><ul class="items"><li v-for="i in p.needs" :key="i.id"><a :href="'#progress/ask-' + i.id"><strong>{{ i.title }}</strong></a><span class="row"><Act label="Accept" tool="settle_improvement" :args="{ improvement: i.id, state: 'accepted' }" main /><Act label="Decline" tool="settle_improvement" :args="{ improvement: i.id, state: 'declined' }" /><Ask :on="'ask-' + i.id" :title="i.title" /></span></li></ul></section>
    <section v-if="p.problem"><h2>Biggest problem</h2><div class="trouble"><p class="lead">{{ p.problem.name }}</p><p class="mute">{{ p.problem.times }} of {{ p.problem.of }} stopped tries in {{ p.problem.days }} days</p><p v-if="p.problem.trying" class="try"><span>Being tried</span> <a :href="'#progress/' + p.problem.trying.id">{{ p.problem.trying.title }}</a></p><Ask :on="'problem-' + p.problem.key" :title="p.problem.name" /></div></section>
    <section><div class="head"><h2>Systems</h2><span class="mute">Next check in {{ p.nextIn }} {{ p.nextIn === 1 ? "task" : "tasks" }}</span></div><ul class="items"><Line v-for="s in p.systems" :key="s.key" :line="s" :to="'#progress/' + s.key" /></ul></section>
    <section v-if="p.changes.length"><div class="head"><h2>Changes to Hamlet</h2><a v-if="p.changes.length > FEW" href="#progress/changes">See all {{ p.changes.length }}</a></div><ul class="items"><Change v-for="c in p.changes.slice(0, FEW)" :key="c.id" :c="c" /></ul></section>
    <section v-if="p.waiting.length"><div class="head"><h2>Up next</h2><a v-if="p.waiting.length > NEXT" href="#progress/next">See all {{ p.waiting.length }}</a></div><ul class="items"><li v-for="(i, n) in p.waiting.slice(0, NEXT)" :key="i.id"><a :href="'#progress/ask-' + i.id"><strong>{{ i.title }}</strong></a><span class="row"><Act v-if="n > 0" label="Move to top" tool="move_improvement" :args="{ improvement: i.id }" /><Ask :on="'ask-' + i.id" :title="i.title" /></span></li></ul></section>`,
};

const Lessons = {
  props: ["list"],
  setup: () => ({ WORDS, tested }),
  template: `<section v-if="list.length"><h2>Lessons for builders</h2><ul class="items"><li v-for="l in list" :key="l.id"><div><details><summary><strong>{{ l.text.length > 90 ? l.text.slice(0, 89).trimEnd() + "…" : l.text }}</strong></summary><p class="said">{{ l.text }}</p></details><p v-for="t in tested(l)" :key="t" class="mute">{{ t }}</p></div><span class="verdict" :class="l.state">{{ WORDS[l.state] }}</span></li></ul></section>`,
};

const SystemPage = {
  components: { Ask, Change, Lessons, Line },
  props: ["p", "s"],
  setup: (props) => ({ mine: computed(() => props.p.changes.filter((c) => c.system === props.s.key)), lessons: computed(() => props.p.lessons.filter((l) => l.system === props.s.key)) }),
  template: `<section><a class="back" href="#progress">‹ Progress</a><div class="head"><h1>{{ s.name }}</h1><Ask :on="s.key" :title="s.name" /></div></section><section><ul class="items"><Line v-for="l in s.lines" :key="l.name" :line="l" /></ul></section>
    <section v-if="mine.length"><h2>Changes to Hamlet</h2><ul class="items"><Change v-for="c in mine" :key="c.id" :c="c" /></ul></section><Lessons :list="lessons" />`,
};

const ChangePage = {
  components: { Act, Ask, Rich },
  props: ["p", "c"],
  setup(props) {
    const system = computed(() => props.p.systems.find((s) => s.key === props.c.system));
    return { WORDS, live, system };
  },
  template: `<section><a class="back" :href="system ? '#progress/' + system.key : '#progress'">‹ {{ system ? system.name : "Progress" }}</a><h1>{{ c.title }}</h1><div class="head"><p class="mute">{{ live(c) }}</p><div class="row"><Ask :on="c.id" :title="c.title" /><Act v-if="!['undoing', 'undone'].includes(c.result.state)" label="Undo this change" undo tool="take_back_change" :args="{ change: c.id }" needs="why" /></div></div></section>
    <section><h2>Result</h2><div v-if="c.result.what" class="effect"><div><span class="huge">{{ c.result.before }}</span><span class="mute">{{ c.result.what }} {{ c.result.unit }} before</span></div><span class="arrow" aria-hidden="true">→</span><div><span class="huge" :class="c.result.state">{{ c.result.after }}</span><span class="mute">after, by the {{ c.result.tasks }} tasks on each side</span></div></div><p v-if="c.result.what"><strong class="verdict" :class="c.result.state">{{ WORDS[c.result.state] }}</strong><template v-if="c.result.others"> {{ c.result.others === 1 ? "One other change" : c.result.others + " other changes" }} went live among these tasks, so the difference may not be from this one.</template></p>
      <p v-if="!c.result.what">{{ c.result.state === "early" ? "Too early. " + c.result.tasks + " of " + p.enough + " tasks have finished since." : c.result.state === "test" ? "In a test: " + c.result.has + " tasks with it, " + c.result.not + " without." : c.result.state === "undoing" ? "You asked for this to be taken back. It is at the top of what is built next." : WORDS[c.result.state] + "." }}</p>
      <template v-if="c.beside.length"><p>{{ c.beside.length === 1 ? "One other change" : c.beside.length + " other changes" }} went live at the same moment, so they share this result:</p><ul><li v-for="b in c.beside" :key="b.id"><a :href="'#progress/' + b.id">{{ b.title }}</a></li></ul></template></section>
    <section v-if="c.why"><h2>Why</h2><Rich :text="c.why" /></section><section v-if="c.does"><h2>What Hamlet does now</h2><Rich :text="c.does" /></section>`,
};

const AskPage = {
  components: { Act, Ask, Rich },
  props: ["i", "kind"],
  template: `<section><a class="back" href="#progress">‹ Progress</a><h1>{{ i.title }}</h1><div class="row"><template v-if="kind === 'needs'"><Act label="Accept" tool="settle_improvement" :args="{ improvement: i.id, state: 'accepted' }" main /><Act label="Decline" tool="settle_improvement" :args="{ improvement: i.id, state: 'declined' }" /></template><Act v-else-if="kind === 'waiting'" label="Move to top" tool="move_improvement" :args="{ improvement: i.id }" /><Ask :on="'ask-' + i.id" :title="i.title" /></div></section>
    <section><h2>Why</h2><Rich :text="i.why" /></section>`,
};

const Everything = {
  components: { Act, Change },
  props: ["p", "part"],
  template: `<section><a class="back" href="#progress">‹ Progress</a><h1>{{ part === "changes" ? "Changes to Hamlet" : "Up next" }}</h1></section>
    <section v-if="part === 'changes'"><ul class="items"><Change v-for="c in p.changes" :key="c.id" :c="c" /></ul></section>
    <template v-else><section><ul class="items"><li v-for="(i, n) in p.waiting" :key="i.id"><a :href="'#progress/ask-' + i.id"><strong>{{ i.title }}</strong></a><Act v-if="n > 0" label="Move to top" tool="move_improvement" :args="{ improvement: i.id }" /></li></ul></section>
      <section v-if="p.weighed.length"><h2>Not decided yet</h2><ul class="items"><li v-for="i in p.weighed" :key="i.id"><a :href="'#progress/ask-' + i.id"><strong>{{ i.title }}</strong></a></li></ul></section></template>`,
};

export const ProgressScreen = {
  components: { AskPage, AskPanel, ChangePage, Everything, Overview, SystemPage },
  setup() {
    const hub = inject("hub"), p = shallowRef(null), part = computed(() => hub.route.part), { about } = useAsking();
    watch(hub.state, async () => { const got = await hub.read("/api/progress"); if (got) p.value = got; }, { immediate: true });
    onMounted(() => hub.tryTo(() => ask("/api/seen", {})));
    watch(part, () => scrollTo(0, 0));
    const asked = computed(() => ["needs", "weighed", "waiting"].map((kind) => ({ kind, i: p.value?.[kind].find((x) => `ask-${x.id}` === part.value) })).find((x) => x.i));
    return { p, part, about, asked, system: computed(() => p.value?.systems.find((s) => s.key === part.value)), change: computed(() => p.value?.changes.find((c) => c.id === part.value)) };
  },
  template: `<div class="with-asking" :class="{ open: about }"><div class="progress"><p v-if="!p" class="empty">Reading…</p><SystemPage v-else-if="system" :p="p" :s="system" /><ChangePage v-else-if="change" :key="change.id" :p="p" :c="change" /><AskPage v-else-if="asked" :key="asked.i.id" :i="asked.i" :kind="asked.kind" /><Everything v-else-if="part === 'changes' || part === 'next'" :p="p" :part="part" /><Overview v-else :p="p" /></div><AskPanel v-if="about" :key="about.on" :about="about" /></div>`,
};
