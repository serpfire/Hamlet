// Progress: whether Hamlet gets better. What needs the owner stands first, then the biggest problem, the systems, the changes made
// to Hamlet and what is built next. A system and a change each open as a page of their own, by the address.
import { computed, inject, onMounted, ref, shallowRef, watch } from "/vue.js";
import { Ask, AskPanel, useAsking } from "/asking.js";
import { Rich } from "/links.js";
import { ModelDay } from "/model-day.js";
import { ModelUse } from "/model-use.js";
import { Act, ask, Fold, timed } from "/parts.js";
import { Register } from "/register.js";
import { BuildPage } from "/self-build.js";

const WORDS = { better: "Better", worse: "Worse", mixed: "Better, at a cost", fewer: "Fewer", more: "More", unsure: "Can't tell yet", flat: "No clear difference", early: "Too early", none: "Not measured", test: "In a test", undoing: "Being taken back", undone: "Taken back", kept: "Kept", dropped: "Dropped" };
const FEW = 5;
const day = (ms) => new Date(ms).toDateString();
/** One that nobody wrote down has only the time it was marked as built, and a switch the time of the first turn on the new one. */
const live = ({ at, marked, found }) => {
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const on = day(at) === day(Date.now()) ? "today" : day(at) === day(Date.now() - 86_400_000) ? "yesterday" : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
  return `${marked ? "Marked as built" : found ? "Since" : "Live"} ${on}, ${time}`;
};
const numbers = (r) => `${r.before} to ${r.after} ${r.what}`;
/** How much a change had to do to be seen, so that "No clear difference" is not read as none. */
const seen = (least) => (least >= 100 ? "These tasks could not have shown a fall: it happens too seldom, or it goes up and down too much by itself." : `Only a fall of about ${least}% or more would most likely have been seen, so a smaller one can be there.`);
/** What the word beside a result means, where it says less than it seems to. */
const meant = (r) => [
  r.state === "mixed" ? "Its own number fell, and something it must not make worse went up." : "",
  r.state === "fewer" ? "A review also finds less when it sees less, so this is only called better once it is known that no more bugs got past it." : "",
  r.state === "more" ? "A review finds more when it sees more, and when there is more to find. This alone doesn't say which." : "",
  r.least === undefined ? "" : seen(r.least),
  r.bugs === "later" ? "Bugs that got past review are not in yet: they show about three days after the last of these tasks landed." : r.bugs === "unknown" ? "How many bugs got past review isn't known for these tasks." : "",
].filter(Boolean);
/** What was promised before it went live, beside what came. */
const kept = (r) => {
  if (r.promised === undefined) return "";
  const fell = r.before > 0 ? Math.round((100 * (r.before - r.after)) / r.before) : null;
  return `Promised: ${r.promised}% lower.${fell === null || Number.isNaN(fell) ? "" : ` It is ${fell === 0 ? "the same" : fell > 0 ? `${fell}% lower` : `${-fell}% higher`}.`}`;
};
/** What a lesson's test has shown so far. */
const tested = (l) => [
  !l.what ? "" : `${l.after} ${l.what} ${l.unit} with it, ${l.before} without`,
  l.least === undefined ? "" : seen(l.least),
  l.has === undefined ? "" : `${Math.min(l.has, l.aim)} of ${l.aim} tasks with it, ${Math.min(l.not, l.aim)} of ${l.aim} without`,
].filter(Boolean);

const clock = (ms) => new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
/** Whether a verdict is in that nothing moves any more, and says less than clearly better. That one is kept by code (keep.ts), and for this one the owner says it. */
const final = (r) => ["worse", "mixed", "flat", "more"].includes(r.state) || (r.state === "fewer" && r.bugs !== "later");
/** What one build may use where Hamlet builds itself. The tap on its button is the yes to it. */
const most = ({ calls, tokens, hours }) => `At most ${calls} model calls, ${tokens / 1e6} million tokens and ${hours} hours`;
/** Where an improvement stands once it was handed out. One is built at a time, on the computer that builds or where Hamlet itself is installed, so what waits says for what. */
const stands = (i, p) => {
  const busy = p.waiting.find((x) => ["building", "asks"].includes(x.stage));
  if (i.stage === "in") return `Put in ${clock(i.since)}, live once Hamlet has started again`;
  if (p.here && i.stage === "handed") return `Handed out ${clock(i.since)}. ${busy ? `Starts after #${busy.id}` : p.here.waits ? `Waits: ${timed(p.here.waits)}` : "Starts within a minute or two"}`;
  if (p.here && i.stage === "building") return `Hamlet builds it here since ${clock(i.since)}`;
  if (i.stage === "handed") return `Handed out ${clock(i.since)}. ${!p.builder?.awake ? "Starts when your computer is awake" : busy ? `Starts after #${busy.id}` : "Starts within a minute or two"}`;
  if (i.stage === "building") return `Being built on your computer since ${clock(i.since)}`;
  if (i.stage === "asks") return `Needs an answer from you on your computer since ${clock(i.since)}${i.note ? `. ${i.note}` : ""}`;
  return i.stage === "ready" ? `Built ${clock(i.since)}, not live yet` : `Stopped ${clock(i.since)}${i.note ? `. ${i.note}` : ""}`;
};
const Stage = {
  props: ["i", "p"],
  setup: () => ({ stands }),
  template: `<span class="mute" :class="i.stage">{{ stands(i, p) }}<template v-if="i.stage === 'ready' || i.stage === 'in'"> · <a v-if="/^[0-9a-f]{40}$/.test(i.note)" :href="'#progress/build-' + i.id">See the change</a><a v-else :href="i.note" target="_blank" rel="noopener">See the change</a></template></span>`,
};

/** Hands it out, or takes it back. Without a job that takes builds there is no button, since a tap would start nothing. */
const Build = {
  components: { Act },
  props: { i: Object, p: Object, main: Boolean },
  setup: () => ({ most }),
  template: `<template v-if="p.builder && (!i.stage || i.stage === 'stopped')"><Act :label="i.stage ? 'Build again' : 'Build this'" :tool="p.here ? 'build_here' : 'build_improvement'" :args="{ improvement: i.id }" :main="main" /><span v-if="p.here" class="mute">{{ most(p.here.most) }}</span></template><Act v-else-if="['handed', 'building', 'asks'].includes(i.stage)" :label="i.stage === 'handed' ? 'Take back' : 'Stop'" tool="stop_build" :args="{ improvement: i.id }" undo />`,
};

/** An improvement's own number, the one Hamlet and every session call it by. */
const Num = { props: ["n"], template: `<span class="num"><span class="unseen">Improvement </span>#{{ n }}</span>` };

/** One improvement in a list: its number, what it is and what can be done with it. */
const Idea = {
  components: { Act, Ask, Build, Num, Stage },
  props: { i: Object, p: Object, first: Boolean, kind: String, asks: Boolean },
  template: `<li class="idea"><Num :n="i.id" /><div><a :href="'#progress/ask-' + i.id"><strong>{{ i.title }}</strong></a><Stage v-if="i.stage" :i="i" :p="p" /></div>
      <span v-if="kind !== 'weighed'" class="row"><template v-if="kind === 'needs'"><Act label="Accept" tool="settle_improvement" :args="{ improvement: i.id, state: 'accepted' }" main /><Act label="Decline" tool="settle_improvement" :args="{ improvement: i.id, state: 'declined' }" /></template><template v-else><Build :i="i" :p="p" /><Act v-if="!i.stage && !first" label="Move to top" tool="move_improvement" :args="{ improvement: i.id }" /></template><Ask v-if="asks" :on="'ask-' + i.id" :title="'#' + i.id + ' ' + i.title" /></span></li>`,
};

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
  components: { Num },
  props: ["c"],
  setup: () => ({ WORDS, live, numbers }),
  template: `<li><a :href="'#progress/' + c.id"><Num v-if="c.improvement" :n="c.improvement" /><strong>{{ c.title }}</strong><span v-if="c.fresh" class="fresh">New</span><span class="mute">{{ c.result.state === "test" ? c.result.has + " tasks with it, " + c.result.not + " without" : live(c) + (c.result.what ? ", " + numbers(c.result) : "") }}</span></a>
      <span class="verdict" :class="c.result.state">{{ WORDS[c.result.state] }}</span></li>`,
};

/** Everything that waits to be built, under the part of Hamlet it is about. A search looks through titles, reasons and numbers, and finds what is live too. */
const Improvements = {
  components: { Change, Fold, Idea },
  props: ["p"],
  setup(props) {
    const find = ref(""), words = computed(() => find.value.toLowerCase().split(/\s+/).filter(Boolean));
    const fits = (i, id) => words.value.every((w) => (/^#?\d+$/.test(w) ? id === Number(w.replace("#", "")) || (w[0] !== "#" && i.title.includes(w)) : `${i.title} ${i.why}`.toLowerCase().includes(w)));
    const open = computed(() => props.p.waiting.filter((i) => !i.stage)), first = computed(() => open.value[0]?.id);
    const groups = computed(() => Object.entries(props.p.parts).map(([key, name]) => ({ key, name, list: open.value.filter((i) => i.part === key && fits(i, i.id)) })).filter((g) => g.list.length > 0));
    const weighed = computed(() => props.p.weighed.filter((i) => fits(i, i.id))), live = computed(() => (words.value.length === 0 ? [] : props.p.changes.filter((c) => fits(c, c.improvement))));
    const found = computed(() => groups.value.reduce((n, g) => n + g.list.length, 0) + weighed.value.length + live.value.length);
    return { find, finding: computed(() => words.value.length > 0), open, first, groups, weighed, live, found };
  },
  template: `<section class="improvements"><div class="head"><h2>Waiting to be built <span class="mute">{{ open.length }}</span></h2><input v-model="find" type="search" aria-label="Find an improvement by number or words" placeholder="Find by number or words" /></div>
      <p v-if="finding" class="mute" role="status">{{ found === 0 ? "No improvement has this." : found === 1 ? "1 found" : found + " found" }}</p>
      <Fold v-for="g in groups" :key="g.key" :name="'progress.' + g.key" :title="g.name" :count="g.list.length" :forced="finding"><ul class="items"><Idea v-for="i in g.list" :key="i.id" :i="i" :p="p" :first="i.id === first" asks /></ul></Fold>
      <Fold v-if="weighed.length" name="progress.weighed" title="Not decided yet" :count="weighed.length" :forced="finding"><ul class="items"><Idea v-for="i in weighed" :key="i.id" :i="i" :p="p" kind="weighed" /></ul></Fold>
      <Fold v-if="live.length" name="progress.found-live" title="Live already" :count="live.length" forced><ul class="items"><Change v-for="c in live" :key="c.id" :c="c" /></ul></Fold></section>`,
};

const Overview = {
  components: { Act, Ask, Change, Fold, Idea, Improvements, Line, ModelDay, ModelUse, Register },
  props: ["p"],
  setup: (props) => ({ FEW, going: computed(() => props.p.waiting.filter((i) => i.stage)) }),
  template: `<section><div class="head"><h1>Progress</h1><div class="row"><Ask on="progress" title="Progress as a whole" label="Ask Hamlet" /><Act label="Ask for an improvement" tool="ask_improvement" :args="{}" needs="words" /></div></div></section>
    <ModelUse /><ModelDay />
    <section v-if="p.needs.length"><h2>Needs you</h2><ul class="items"><Idea v-for="i in p.needs" :key="i.id" :i="i" :p="p" kind="needs" asks /></ul></section>
    <section v-if="going.length"><h2>Being built</h2><ul class="items"><Idea v-for="i in going" :key="i.id" :i="i" :p="p" asks /></ul></section>
    <Improvements :p="p" />
    <Register />
    <section v-if="p.problem"><h2>Biggest problem</h2><div class="trouble"><p class="lead">{{ p.problem.name }}</p><p class="mute">{{ p.problem.times }} of {{ p.problem.of }} stopped tries in {{ p.problem.days }} days</p><p v-if="p.problem.trying" class="try"><span>Being tried</span> <a :href="'#progress/' + p.problem.trying.id">{{ p.problem.trying.title }}</a></p><Ask :on="'problem-' + p.problem.key" :title="p.problem.name" /></div></section>
    <section><Fold name="progress.systems" title="Systems" open><p class="mute">Next check in {{ p.nextIn }} {{ p.nextIn === 1 ? "task" : "tasks" }}</p><ul class="items"><Line v-for="s in p.systems" :key="s.key" :line="s" :to="'#progress/' + s.key" /></ul></Fold></section>
    <section v-if="p.changes.length"><Fold name="progress.changes" title="Changes to Hamlet" :count="p.changes.length" open><ul class="items"><Change v-for="c in p.changes.slice(0, FEW)" :key="c.id" :c="c" /></ul><p v-if="p.changes.length > FEW"><a href="#progress/changes">See all {{ p.changes.length }}</a></p></Fold></section>`,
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
    return { WORDS, final, kept, live, meant, system };
  },
  template: `<section><a class="back" :href="system ? '#progress/' + system.key : '#progress'">‹ {{ system ? system.name : "Progress" }}</a><h1>{{ c.title }}</h1><div class="head"><p class="mute"><template v-if="c.improvement">Improvement {{ c.improvement }} · </template>{{ live(c) }}</p><div class="row"><Ask :on="c.id" :title="c.title" /><Act v-if="!c.found && !['undoing', 'undone'].includes(c.result.state)" label="Undo this change" undo tool="take_back_change" :args="{ change: c.id }" needs="why" /><Act v-if="!c.kept && final(c.result)" label="Keep it" tool="keep_change" :args="{ change: c.id }" /><span v-if="c.kept" class="mute">Kept</span></div></div></section>
    <section><h2>Result</h2><div v-if="c.result.what" class="effect"><div><span class="huge">{{ c.result.before }}</span><span class="mute">{{ c.result.what }} {{ c.result.unit }} before</span></div><span class="arrow" aria-hidden="true">→</span><div><span class="huge" :class="c.result.state">{{ c.result.after }}</span><span class="mute">after, by the {{ c.result.tasks }} tasks on each side</span></div></div><p v-if="c.result.what"><strong class="verdict" :class="c.result.state">{{ WORDS[c.result.state] }}</strong><template v-if="c.result.others">. {{ c.result.others === 1 ? "One other change" : c.result.others + " other changes" }} went live among these tasks, so the difference may not be from this one.</template></p><p v-for="m in meant(c.result)" :key="m">{{ m }}</p><p v-if="kept(c.result)">{{ kept(c.result) }}</p>
      <template v-if="c.result.guards"><h3>What it must not make worse</h3><ul class="guards"><li v-for="g in c.result.guards" :key="g.name"><span>{{ g.name }}</span><span class="mute">{{ g.before }} to {{ g.after }} {{ g.unit }}</span><strong v-if="g.worse" class="verdict worse">Worse</strong></li></ul></template>
      <p v-if="!c.result.what">{{ c.result.state === "early" ? "Too early. " + c.result.tasks + " of " + p.enough + " tasks have finished since." : c.result.state === "test" ? "In a test: " + c.result.has + " tasks with it, " + c.result.not + " without." : c.result.state === "undoing" ? "You asked for this to be taken back. It is at the top of what is built next." : WORDS[c.result.state] + "." }}</p>
      <template v-if="c.beside.length"><p>{{ c.beside.length === 1 ? "One other change" : c.beside.length + " other changes" }} went live at the same moment, so they share this result:</p><ul><li v-for="b in c.beside" :key="b.id"><a :href="'#progress/' + b.id">{{ b.title }}</a></li></ul></template></section>
    <section v-if="c.why"><h2>Why</h2><Rich :text="c.why" /></section><section v-if="c.does"><h2>{{ c.found ? "What this is" : "What Hamlet does now" }}</h2><Rich :text="c.does" /></section>`,
};

const AskPage = {
  components: { Act, Ask, Build, Rich, Stage },
  props: ["i", "kind", "p"],
  template: `<section><a class="back" href="#progress">‹ Progress</a><p class="mute">Improvement {{ i.id }}</p><h1>{{ i.title }}</h1><Stage v-if="i.stage" :i="i" :p="p" /><div class="row"><template v-if="kind === 'needs'"><Act label="Accept" tool="settle_improvement" :args="{ improvement: i.id, state: 'accepted' }" main /><Act label="Decline" tool="settle_improvement" :args="{ improvement: i.id, state: 'declined' }" /></template><template v-else-if="kind === 'waiting'"><Build :i="i" :p="p" main /><Act v-if="!i.stage" label="Move to top" tool="move_improvement" :args="{ improvement: i.id }" /></template><Ask :on="'ask-' + i.id" :title="'#' + i.id + ' ' + i.title" /></div></section>
    <section><h2>Why</h2><Rich :text="i.why" /></section>`,
};

const Changes = {
  components: { Change },
  props: ["p"],
  template: `<section><a class="back" href="#progress">‹ Progress</a><h1>Changes to Hamlet</h1></section><section><ul class="items"><Change v-for="c in p.changes" :key="c.id" :c="c" /></ul></section>`,
};

export const ProgressScreen = {
  components: { AskPage, AskPanel, BuildPage, ChangePage, Changes, Overview, SystemPage },
  setup() {
    const hub = inject("hub"), p = shallowRef(null), part = computed(() => hub.route.part), { about } = useAsking();
    watch(hub.state, async () => {
      const [got, self] = await Promise.all([hub.read("/api/progress"), hub.read("/api/loop/self-build")]);
      // Where Hamlet builds itself it needs no job elsewhere, and nobody has to be awake.
      if (got) p.value = self?.here ? { ...got, here: self, builder: { awake: true } } : got;
    }, { immediate: true });
    onMounted(() => hub.tryTo(() => ask("/api/seen", {})));
    watch(part, () => scrollTo(0, 0));
    const asked = computed(() => ["needs", "weighed", "waiting"].map((kind) => ({ kind, i: p.value?.[kind].find((x) => `ask-${x.id}` === part.value) })).find((x) => x.i));
    return { p, part, about, asked, build: computed(() => /^build-(\d+)$/.exec(part.value ?? "")?.[1]), system: computed(() => p.value?.systems.find((s) => s.key === part.value)), change: computed(() => p.value?.changes.find((c) => c.id === part.value)) };
  },
  template: `<div class="with-asking" :class="{ open: about }"><div class="progress"><p v-if="!p" class="empty">Reading…</p><BuildPage v-else-if="build" :key="build" :id="Number(build)" :p="p" /><SystemPage v-else-if="system" :p="p" :s="system" /><ChangePage v-else-if="change" :key="change.id" :p="p" :c="change" /><AskPage v-else-if="asked" :key="asked.i.id" :i="asked.i" :kind="asked.kind" :p="p" /><Changes v-else-if="part === 'changes'" :p="p" /><Overview v-else :p="p" /></div><AskPanel v-if="about" :key="about.on" :about="about" /></div>`,
};
