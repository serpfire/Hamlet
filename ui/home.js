// The first screen is where the owner runs all of it: what to decide, to preview and what shipped, the talk with the orchestrator, and the queue and the plans, side by side.
import { computed, inject, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from "/vue.js";
import { Columns } from "/columns.js";
import { useWords, Walk, walkOf } from "/guide.js";
import { Go, Rich } from "/links.js";
import { Act, BATCH, between, by, Decision, ENDED, Eye, Fold, long, Plans, Preview, Resting, shownPlans, size, Tag } from "/parts.js";
import { openScreens } from "/steps.js";
import { planLine, shown, stages, stopped } from "/standing.js";
import { Composer, Lines, Said, Working } from "/write.js";

const RANGES = [["Today", 0], ["Yesterday", 1], ["7 days", 6], ["30 days", 29]];
const midnight = (back) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

/** How many of a list show before a press brings the rest. */
const FEW = 5;
/** A box that is one line until it is used, so that a card is read before its buttons are. It stays open from then on. */
const quiet = () => { const used = ref(false); return { used, use: () => (used.value = true) }; };

const Shipped = {
  components: { Go },
  setup() {
    const hub = inject("hub"), s = hub.state, pick = ref(localStorage.getItem("hamlet.shipped") ?? "Today"), most = ref(FEW), others = shallowRef([]);
    // What the tracker says others finished changes rarely and is long, so it is read on its own and not with every change.
    const read = async () => { const got = await hub.read("/api/finished"); if (got) others.value = got.items; };
    let timer;
    onMounted(() => (read(), (timer = setInterval(read, 5 * 60_000))));
    onUnmounted(() => clearInterval(timer));
    const all = computed(() => [...s.value.shipped.map((x) => ({ ...x, key: x.task })), ...others.value.map((x) => ({ ...x, key: x.item }))].sort((a, b) => b.at - a.at));
    const within = (name) => {
      const back = RANGES.find(([n]) => n === name)?.[1] ?? 0;
      return all.value.filter((x) => x.at >= midnight(back) && (name !== "Yesterday" || x.at < midnight(0)));
    };
    const choose = (name) => ((pick.value = name), (most.value = FEW), localStorage.setItem("hamlet.shipped", name));
    const rows = computed(() => within(pick.value));
    return { rows, pick, most, choose, time, chips: computed(() => RANGES.map(([n]) => [n, within(n).length])),
      days: computed(() => [...Map.groupBy(rows.value.slice(0, most.value), (x) => day(x.at))]) };
  },
  template: `<section><div class="head"><h2>Shipped</h2><div class="chips" role="group" aria-label="Shipped when"><button v-for="[n, count] in chips" :key="n" :aria-pressed="pick === n" @click="choose(n)">{{ n }} {{ count }}</button></div></div>
      <p v-if="!rows.length" class="empty">{{ pick === "Today" ? "Nothing has gone live yet today." : pick === "Yesterday" ? "Nothing went live yesterday." : "Nothing went live in the last " + pick + "." }}</p>
      <template v-for="[d, list] in days" :key="d"><h3 v-if="days.length > 1" class="mute">{{ d }}</h3>
        <ul class="shipped"><li v-for="x in list" :key="x.key"><span class="mute">{{ time(x.at) }}</span><div><Go :to="x.item ? { kind: 'item', id: x.item } : { kind: 'task', id: x.task }">{{ x.title }}</Go><p class="mute">{{ x.item ? x.id : x.swarm }}<template v-if="x.batch"> · <Go :to="{ kind: 'batch', id: String(x.batch) }">what changed</Go></template></p></div></li></ul></template>
      <button v-if="rows.length > most" @click="most += 40">Show {{ Math.min(40, rows.length - most) }} more</button></section>`,
};

/** How far each swarm is, in the order work goes: live, built, being worked on, still to start. What is stopped is said in words, and the rest is on the swarm's own page. */
const Progress = {
  components: { Fold },
  setup() {
    const s = inject("hub").state, every = ref(false);
    const swarms = computed(() => s.value.swarms.filter((w) => w.state !== "done" && !w.hidden).map((w) => {
      const all = s.value.tasks.filter((t) => t.swarm === w.id && t.state !== "dropped"), n = (f) => all.filter(f).length;
      const landed = n((t) => t.car === "landed"), built = n((t) => t.state === "done") - landed;
      const busy = n((t) => ["running", "checking", "waiting"].includes(t.state)), [yours, bad] = stopped(all, s.value.needs);
      const say = (parts) => parts.filter(([x]) => x > 0).map(([x, what]) => `${x} ${what}`).join(", ");
      const halted = [[yours, yours === 1 ? "needs you" : "need you"], [bad, "stopped (Hamlet is on it)"]];
      return { ...w, all: all.length, landed, built, busy, yours, bad: yours + bad, trouble: say(halted), words: say([[landed, "landed"], [built, "built"], [busy, "being worked on"], ...halted, [all.length - landed - built - busy - yours - bad, "to start"]]) };
    }).sort((a, b) => (b.yours > 0) - (a.yours > 0) || (b.bad > 0) - (a.bad > 0)));
    return { s, FEW, every, swarms, rows: computed(() => (every.value ? swarms.value : swarms.value.slice(0, FEW))) };
  },
  template: `<section v-if="swarms.length"><Fold name="today.progress" :count="swarms.length === 1 ? '1 goal' : swarms.length + ' goals'"><template #title><h2>Goals</h2></template>
      <ul class="lines"><li v-for="w in rows" :key="w.id" class="swarm"><a :href="'#work/swarms/' + w.id" class="goal">{{ w.goal }}</a>
        <div class="bar" role="img" :aria-label="w.words" :title="w.words"><i class="d" :style="{ flex: w.landed }"></i><i class="b" :style="{ flex: w.built }"></i><i class="r" :style="{ flex: w.busy }"></i><i class="f" :style="{ flex: w.bad }"></i><i :style="{ flex: w.all - w.landed - w.built - w.busy - w.bad }"></i></div>
        <p class="mute">{{ w.landed + w.built }} of {{ w.all }} built<template v-if="w.state === 'paused'">, paused</template><template v-if="w.trouble">, <span :class="{ warn: w.yours }">{{ w.trouble }}</span></template></p></li></ul>
      <div class="row"><button v-if="swarms.length > rows.length" @click="every = true">Show {{ swarms.length - rows.length }} more</button><a href="#work/swarms">All swarms</a></div></Fold></section>`,
};

/** One thing that needs the owner, folded to its question while another is being answered: what happened, the choices with the one to take first, what happens without one, and one box to
    answer in. A choice that needs words uses that box too: pressing it names what sending does. */
const Need = {
  components: { Act, Composer, Eye, Go, Said },
  props: ["n", "open"],
  emits: ["turn"],
  setup(props) {
    const hub = inject("hub"), text = ref(""), way = shallowRef(null), box = ref(null);
    const about = () => `> ${props.n.title.replace(/\s+/g, " ")}${props.n.task ? ` (${props.n.task})` : ""}`;
    const send = async (words, clear) => {
      const c = way.value;
      const sent = c ? await hub.act(c.tool, { ...c.args, [c.needs]: words }, c.label)
        : props.n.decision ? await hub.act("answer", { decision: props.n.decision, answer: words }, "Answer")
        : (await hub.write("chat", `${about()}\n\n${words}`, undefined, props.n.request)) && (hub.say("Sent to Hamlet. Its reply comes in the chat."), true);
      if (sent) (clear(), (way.value = null));
    };
    const press = (c) => {
      if (c.needs) return void ((way.value = c), box.value.focus());
      return c.open ? hub.open(c.open) : hub.write("chat", c.say, undefined, props.n.request);
    };
    return { text, way, box, send, press, ...quiet() };
  },
  template: `<article class="card need" :class="{ seen: n.seen }"><details :open="open" @toggle="$event.target.open !== open && $emit('turn', $event.target.open)"><summary><h2>{{ n.title }}</h2></summary><div class="in"><Said v-if="n.why" :text="n.why" :to="n.task ?? 'chat'" />
      <ul class="choices"><li v-for="c in n.choices" :key="c.label" :class="{ best: c.recommended }"><p v-if="c.recommended" class="best-word">Recommended</p>
        <Act v-if="c.tool && !c.needs" :label="c.label" :tool="c.tool" :args="c.args" :main="c.recommended" /><button v-else :class="{ main: c.recommended }" :aria-pressed="c.needs ? way === c : null" @click="press(c)">{{ c.label }}</button><p v-if="c.does" class="does">{{ c.does }}</p></li></ul>
      <Composer ref="box" v-model="text" :class="{ quiet: !used }" :label="way ? way.label : 'Answer in your own words'" :hint="way ? 'Say what to do differently' : 'Or answer in your own words'" :send="way ? way.label : 'Send'" @focusin="use" @dragenter="use" @send="send"><button v-if="way" type="button" @click="way = null">Cancel</button></Composer>
      <p class="does"><strong>If you do nothing:</strong> {{ n.otherwise }} <Go v-if="n.task" :to="{ kind: 'task', id: n.task }">Open the task</Go></p>
      <details v-if="n.more" @toggle.stop><summary>Technical details</summary><pre class="output">{{ n.more }}</pre></details></div></details><Eye v-if="n.seen" :task="n.task" :title="n.title" /></article>`,
};

/** A screen with open questions, which are asked on the screen itself. What they are, and a box whose words go to the agent that made it, are a press away. */
const Screen = {
  components: { Act, Composer, Eye, Go, Preview },
  props: ["x"],
  setup(props) {
    const hub = inject("hub"), text = ref("");
    return { text, ...quiet(), send: async (words, clear) => { if (await hub.write(props.x.task, words)) clear(); } };
  },
  template: `<article class="card screen seen"><h3><Go :to="{ kind: 'task', id: x.task }" tab="screens">{{ x.title }}</Go></h3><p v-if="x.waits" class="warn">All else on it is done. It waits for your look.</p>
        <div class="row"><Preview :task="x.task" main /></div>
        <details><summary>What it asks, and a word to its agent</summary><div class="in"><p>{{ x.tour.about }}</p><ol><li v-for="q in x.tour.items" :key="q.ask">{{ q.ask }}<span v-if="q.answer" class="mute"> You said: {{ q.answer }}</span></li></ol>
        <Composer v-model="text" :class="{ quiet: !used }" label="Tell its agent what to change" hint="Tell its agent what to change" @focusin="use" @dragenter="use" @send="send" /><div class="row"><Act label="Dismiss" tool="dismiss_screen" :args="{ task: x.task }" /></div></div></details><Eye :task="x.task" :title="x.title" /></article>`,
};

/** A newer version is out, in one line unless something has to be done by hand. What has to be done by hand stands first, and the command does the rest. */
const News = {
  components: { Act, Rich },
  props: ["n"],
  setup(props) {
    const hub = inject("hub"), line = ref(null), bullets = (lines) => lines.map((l) => `- ${l}`).join("\n");
    // What the browser does not copy is left selected, so that a key does it.
    const copy = () => navigator.clipboard.writeText(props.n.command).then(() => hub.say("Copied. Stop Hamlet before you run it"), (error) => (console.error("copy failed", error), getSelection().selectAllChildren(line.value), hub.say("It could not be copied, but it is selected. Press Cmd-C or Ctrl-C", true)));
    return { bullets, copy, line };
  },
  template: `<article class="card news" :class="{ ask: n.first.length }"><details :open="n.first.length > 0"><summary><h2>Hamlet {{ n.version }} is out{{ n.first.length ? ", and something changes for you" : "" }}</h2></summary><div class="in"><p class="mute">You have {{ n.have }}.{{ n.first.length ? "" : " There is nothing you need to do first." }}</p>
      <div v-if="n.first.length" class="first"><h3>Before you update</h3><Rich :text="bullets(n.first)" outside /></div>
      <template v-if="n.fresh.length"><h3 v-if="n.first.length">New</h3><Rich :text="bullets(n.fresh)" outside /></template><p><a :href="n.all" target="_blank" rel="noopener">{{ n.more ? "Everything that is new, " + n.more + " more" : "Read it on GitHub" }}</a></p>
      <h3>To update</h3><ol><li><p>Copy this command.</p><pre class="command" ref="line">{{ n.command }}</pre><button class="main" @click="copy">Copy the command</button></li>
        <li><p>Stop Hamlet: press Control-C in the terminal where it runs. If Claude Code started it for you, ask it to stop Hamlet, and open a new terminal.</p></li><li><p>Paste the command in the terminal and press Enter. Agents at work go on where they were.</p></li></ol>
      <div class="row"><Act :label="'Skip ' + n.version" tool="skip_version" :args="{ version: n.version }" /></div><p class="does">Skip it, and you stay on {{ n.have }} and hear of the next one. Nothing of yours is lost if the update stops with an error. <a :href="n.help" target="_blank" rel="noopener">What to do then</a></p></div></details></article>`,
};

const ForYou = {
  components: { Act, Need, News, Screen, Shipped },
  setup() {
    const hub = inject("hub"), s = hub.state, at = inject("asked");
    at.value ??= s.value.needs[0]?.id ?? null;
    // One is open at a time. When it is settled the next one opens, and a new one never shuts what is being answered. One that the owner folded stays folded.
    watch(() => s.value.needs.map((n) => n.id), (now, before) => { if (at.value === null ? before.length === 0 : !now.includes(at.value)) at.value = now[0] ?? null; });
    return {
      hub, s, at,
      turn: (id, open) => { if (open) at.value = id; else if (at.value === id) at.value = null; },
      // Only a screen with a question to answer is a card: one with nothing to do on it is on its task's own page.
      screens: computed(() => openScreens(s.value)),
    };
  },
  template: `<section><h1 :class="{ calm: !s.needs.length }">{{ !s.needs.length ? "Nothing needs you" : s.needs.length === 1 ? "One thing needs you" : s.needs.length + " things need you" }}</h1><div v-if="s.asleep" class="night"><p class="mute">You are asleep: builders settle how screens look, and nothing waits for you to look.</p><span title="Screens are shaped with you again while they are built"><Act label="I am up" tool="owner_rests" :args="{ state: 'awake' }" /></span></div><p v-if="s.workPaused" class="warn" role="status">You paused all new work. Agents already at work finish, and nothing new starts. <a href="#settings">Open Settings</a></p>
      <div v-if="s.needs.length" class="cards"><Need v-for="n in s.needs" :key="n.id" :data-need="n.id" :n="n" :open="at === n.id" @turn="turn(n.id, $event)" /></div></section>
    <section v-if="screens.length"><h2>Work to preview</h2><div class="cards"><Screen v-for="x in screens" :key="x.task" :x="x" /></div></section>
    <section v-if="s.news?.first.length"><News :n="s.news" /></section>
    <Shipped />`,
};

/** Ways to begin a talk with the orchestrator. Scoped work waits as a plan until the owner starts it, and looking into something starts nothing. */
const STARTS = [
  { name: "Scope new work", hint: "Describe the new work in a line or two", send: "Scope it", say: (words) => `Scope this, and show me the plan first. Nothing starts before I say so.\n\n${words}` },
  { name: "Research", hint: "What should it look into?", send: "Look into it", bare: "What should come next?", say: (words) => `Look into this, and start nothing. End with the next steps worth taking, and why.\n\n${words}` },
];
const NEXT = "What should come next? Look at what is planned, what got stuck and what people ask for. Give me three steps worth taking, and why. Start nothing.";
const SLOW = "What slows the queue down, and what would you do about each thing? Change nothing before I answer.";

const Chat = {
  components: { Composer, Lines, Walk, Working },
  setup() {
    const hub = inject("hub"), s = hub.state, text = ref(""), log = ref(null), inner = ref(null);
    const older = ref([]), busy = ref(false), start = ref(false);
    let low = true;
    const box = ref(null), write = () => box.value?.focus();
    useWords(s, text, () => write());
    // Older pages stay as they were read; the newest page is live, and wins, since a line gets its read mark and emoji later.
    const lines = computed(() => [...older.value.filter((o) => !s.value.chat.some((c) => c.seq === o.seq)), ...s.value.chat]);
    const down = () => { if (low && log.value) log.value.scrollTop = log.value.scrollHeight; };
    const load = async () => {
      if (busy.value || start.value || lines.value.length === 0) return;
      busy.value = true;
      const read = await hub.read(`/api/chat?before=${lines.value[0].seq}`);
      const tall = log.value.scrollHeight, at = log.value.scrollTop;
      if (read) {
        older.value = [...read.lines, ...lines.value];
        start.value = read.lines.length === 0;
      }
      busy.value = false;
      await nextTick();
      // What was being read stays where it was.
      if (!low) log.value.scrollTop = at + log.value.scrollHeight - tall;
    };
    const moved = () => {
      if (!log.value) return; // A last scroll can be told after the column has gone.
      const { scrollTop, scrollHeight, clientHeight } = log.value;
      low = scrollHeight - scrollTop - clientHeight < 60;
      if (scrollTop < 300 && clientHeight > 0) load();
    };
    // What is written goes out as it is, or as the start that was picked.
    const way = ref(null), pick = (w) => ((way.value = way.value === w ? null : w), write());
    const send = async (words, clear) => { low = true; if (await hub.write("chat", way.value ? way.value.say(words) : words)) (clear(), (way.value = null)); };
    const bare = async (words) => { low = true; if (await hub.write("chat", words)) way.value = null; };
    // Tracked work needs its entry written first, which the orchestrator does.
    const quick = async (words, clear) => { if (s.value.tracks) return send(`Make this as a quick change: ${words}`, clear); if (await hub.act("quick_change", { ask: words }, "Started")) clear(); };
    // The newest line stays in view as pictures load, the column is resized and the phone shows this tab.
    const watcher = new ResizeObserver(down);
    onMounted(() => (watcher.observe(inner.value), watcher.observe(log.value)));
    onUnmounted(() => watcher.disconnect());
    return { STARTS, NEXT, SLOW, way, pick, bare, text, send, quick, log, inner, moved, lines, busy, start, box, write, walking: computed(() => walkOf(s.value) !== null) };
  },
  template: `<div ref="log" class="log" tabindex="0" role="region" aria-label="Chat history" @scroll.passive="moved"><div ref="inner"><p v-if="!lines.length && !walking" class="empty">Say what you want built, fixed or changed. It reads the code, plans a swarm and starts it. Add "show me the plan first" to read the plan before anything runs.</p>
      <p class="mute" role="status">{{ busy ? "Loading older messages…" : start && lines.length ? "Start of the chat" : "" }}</p>
      <Lines :lines="lines" />
      <Working /></div></div>
    <Walk :text="text" @words="text = $event; write()" @write="write" />
    <div v-if="!walking" class="starts" role="group" aria-label="Start with"><button v-for="w in STARTS" :key="w.name" :aria-pressed="way === w" @click="pick(w)">{{ w.name }}</button><button @click="bare(SLOW)">Move the queue</button></div>
    <Composer ref="box" v-model="text" label="Message Hamlet" :hint="way ? way.hint : 'What do you want built or changed?'" :send="way ? way.send : 'Send'" :also="way ? undefined : 'Quick change'" @send="send" @also="quick"><button v-if="way?.bare && !text.trim()" type="button" @click="bare(NEXT)">{{ way.bare }}</button></Composer>`,
};

/** The queue in one look: five stages with how many are in each, and what is in the one picked. It opens on what goes live next. */
const Queue = {
  components: { Act, Go, Preview, Tag },
  setup() {
    const hub = inject("hub"), s = hub.state, at = ref("land"), asked = inject("asked");
    const all = computed(() => stages(s.value, openScreens(s.value))), NAMES = { claude: "Claude", codex: "Codex" };
    const session = (t) => s.value.sessions.find((p) => p.ref.startsWith(`${t.id}#`)), task = (id) => s.value.tasks.find((t) => t.id === id);
    const show = async (id) => { asked.value = id; location.hash = "#today"; await nextTick(); document.querySelector(`[data-need="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }); };
    return {
      hub, s, at, all, NAMES, session, task, show, between, long, BATCH, UP: "owner asked: Move up front, pressed on the Today page",
      live: computed(() => s.value.batches.find((b) => !["done", "split", "failed"].includes(b.state))),
      rows: computed(() => all.value[at.value].map((t) => ({ ...t, show: shown(t, s.value) })).sort((a, b) => (b.show === "waiting") - (a.show === "waiting"))),
      stages: computed(() => { const a = all.value, y = a.yours; return [["yours", "Waits for you", y.needs.length + y.screens.length], ["next", "Up next", a.next.length + a.after.length], ["build", "Being built", a.build.length], ["test", "Being tested", a.test.length], ["land", "Landing", a.landing]]; }),
    };
  },
  template: `<div class="stages" role="group" aria-label="Stages of the queue"><button v-for="[id, name, n] in stages" :key="id" :aria-pressed="at === id" :class="{ warn: id === 'yours' && n }" @click="at = id"><strong>{{ n }}</strong> {{ name }}</button></div>
      <template v-if="at === 'yours'"><p v-if="!stages[0][2]" class="empty">Nothing waits for you.</p><ul v-else class="lines">
        <li v-for="n in all.yours.needs" :key="n.id" class="with"><p>{{ n.title }}</p><button @click="show(n.id)">Show it</button></li>
        <li v-for="x in all.yours.screens" :key="x.task" class="with"><Go :to="{ kind: 'task', id: x.task }" tab="screens">{{ x.title }}</Go><Preview :task="x.task" /></li></ul></template>
      <template v-else-if="at === 'next'"><p v-if="!all.next.length && !all.after.length" class="empty">Nothing is waiting to start.</p><ol v-else class="lines">
        <li v-for="(n, i) in all.next" :key="n.task" class="with"><p><Go :to="{ kind: 'task', id: n.task }">{{ i + 1 }}. {{ hub.title(n.task) }}</Go><span v-if="n.early" class="mute">You moved it up front</span><span v-else-if="i === 0" class="mute">Starts when an agent is free</span></p><Act v-if="n.early" label="Put it back" tool="go_ahead" :args="{ task: n.task, why: 'none' }" /><Act v-else-if="s.early && i > 0" label="Move up front" tool="go_ahead" :args="{ task: n.task, why: UP }" /></li></ol>
        <details v-if="all.after.length"><summary>{{ all.after.length }} wait for other work first</summary><ul class="lines"><li v-for="t in all.after" :key="t.id"><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go></li></ul></details></template>
      <template v-else-if="at === 'land'"><p v-if="!all.landing" class="empty">Nothing is waiting to land.</p><ul v-else class="lines">
        <li v-for="(l, i) in all.land" :key="i"><p class="mute">{{ l.name }}<template v-if="l.batch !== null && live">, {{ BATCH[live.state].toLowerCase() }}</template><template v-if="l.early !== null">. Likely live {{ between(l.early, l.late) }}</template></p><Go v-for="t in l.tasks" :key="t" :to="{ kind: 'task', id: t }">{{ hub.title(t) }}</Go></li>
        <li v-for="c in all.held" :key="c.task"><Go :to="{ kind: 'task', id: c.task }">{{ c.title }}</Go><p class="mute"><Tag :state="c.show" /></p></li></ul><p><a href="#work/time">What goes live when</a></p></template>
      <template v-else><p v-if="!rows.length" class="empty">{{ at === "build" ? "Nothing is being built." : "Nothing is being tested." }}</p><ul v-else class="lines">
        <li v-for="t in rows" :key="t.id"><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go><p class="mute"><Tag :state="t.show" /><template v-if="t.state === 'failed'"> Hamlet is on it</template><template v-else> {{ NAMES[t.provider] ?? t.provider }}, <template v-if="session(t)">for {{ long(s.now - session(t).since) }}, <Go :to="{ kind: 'session', id: session(t).ref }">watch</Go></template><template v-else>turn {{ t.turns }}</template></template></p><p v-if="t.said" class="doing">{{ t.said }}</p></li></ul></template>`,
};

/** The queue and the plans, open, and a line for each thing that is seldom needed. What is wrong stands above its line, so folding hides no trouble. */
const System = {
  components: { Act, Decision, Fold, Go, News, Plans, Progress, Queue, Resting },
  setup() {
    const hub = inject("hub"), s = hub.state, speed = shallowRef(null);
    const read = async () => { const got = await hub.read("/api/numbers?days=7"); if (got) speed.value = got.journeys; };
    // The speed changes only when something goes live.
    watch(() => s.value.shipped[0]?.at, read, { immediate: true });
    const NAMES = { claude: "Claude", codex: "Codex" };
    return {
      ended: computed(() => s.value.plans.filter((p) => p.active && ENDED.test(p.note ?? ""))),
      s, speed, long, NAMES, size, memory: computed(() => s.value.sessions.reduce((n, p) => n + p.memory, 0)),
      next: computed(() => { const leg = s.value.when.legs[0]; return leg ? by(leg.early, leg.late) : null; }),
      plans: computed(() => shownPlans(s.value)), planLine,
      taken: computed(() => s.value.decisions.filter((d) => d.answer && d.by !== "owner" && d.by !== "dropped").slice(0, 12)),
      // One that is being signed in to has a code to read or to give.
      entering: computed(() => s.value.plans.some((p) => p.signing)),
      // The first step says how to sign in, so it is not said a second time beside it.
      signing: computed(() => walkOf(s.value)?.name === "sign-in"),
    };
  },
  template: `<section><p v-if="s.noGithub" class="warn">Agents cannot use GitHub: {{ s.noGithub }}</p><p v-if="s.crowded" class="warn">New tasks wait: {{ s.crowded }}.</p><p v-if="s.testsWait" class="warn">{{ s.testsWait.runs === 1 ? "1 test run waits" : s.testsWait.runs + " test runs wait" }} for room: {{ s.testsWait.why }}.</p>
      <p v-if="s.paused !== null" class="warn">Paused: {{ s.paused.split("\\n")[0] }}</p><p v-if="s.frozen !== null" class="warn">Deploys are frozen: {{ s.frozen }}</p><p v-if="s.focus" class="warn">Only {{ s.focus }} starts and lands now.</p>
      <Fold name="today.queue" :count="next ? 'next live ' + next : undefined" open><template #title><h2>Queue</h2></template><Queue /></Fold></section>
    <section v-if="!signing"><p v-for="p in ended" :key="p.provider + p.name" class="warn" role="status">{{ NAMES[p.provider] ?? p.provider }} has to be signed in to again. <a href="#settings/logins">See Logins</a></p><Resting brief />
      <Fold name="today.plans.open" :count="planLine(plans)" :forced="entering" open><template #title><h2>Plans</h2></template><Plans brief /><p><a href="#settings/logins">Read in full</a></p></Fold></section>
    <section><Fold name="today.more" :count="s.news && !s.news.first.length ? 'Hamlet ' + s.news.version + ' is out' : undefined"><template #title><h2>More</h2></template><div class="more"><Progress />
      <Fold v-if="speed?.length" name="today.speed" :count="speed.map((j) => j.size + ' ' + long(j.typical)).join(', ')"><template #title><h2>Ready to live</h2></template><div class="figures"><div v-for="j in speed" :key="j.size"><p class="big">{{ long(j.typical) }}</p><p class="mute">{{ j.size }}, typical of {{ j.changes }} in the last 7 days</p></div></div><p><a href="#numbers">All numbers</a></p></Fold>
      <details v-if="s.cleared.length"><summary>{{ s.cleared.length }} went ahead without asking you</summary><p class="mute">Each was held for what it touches. Hamlet found that it does nothing that is yours to decide, and a second reader agreed.</p>
      <div class="cards"><article v-for="c in s.cleared" :key="c.task + c.at" class="card"><h3><Go :to="{ kind: 'task', id: c.task }" tab="diff">{{ c.title }}</Go></h3><p class="said">{{ c.why }}</p><div class="row"><Act label="Send it back" tool="send_back" :args="{ task: c.task }" needs="words" /></div></article></div></details>
    <details v-if="taken.length"><summary>{{ taken.length }} decided for you</summary><p class="mute">Pick another option and the agents change course.</p><div class="cards"><Decision v-for="d in taken" :key="d.id" :d="d" /></div></details>
      <News v-if="s.news && !s.news.first.length" :n="s.news" />
      <div class="night"><p class="status">{{ s.status }}</p><span v-if="!s.asleep" title="Builders then settle how screens look, and nothing waits for you to look"><Act label="I am going to bed" tool="owner_rests" :args="{ state: 'asleep' }" /></span></div>
      <p><a href="#work/room">{{ s.sessions.length === 1 ? "1 session" : s.sessions.length + " sessions" }}, {{ size(memory) }}</a></p></div></Fold></section>`,
};

export const PARTS = [["today", "For you"], ["chat", "Chat"], ["system", "Queue"]];
const COLUMNS = [{ id: "today", label: "For you", weight: 1.05 }, { id: "chat", label: "Chat", weight: 1.25 }, { id: "system", label: "Queue and plans", weight: 1 }];
export const Home = {
  components: { Chat, Columns, ForYou, System },
  setup: () => {
    const hub = inject("hub");
    // Which question is open, for the column that asks them and for the queue, which points at them.
    provide("asked", ref(null));
    return { PARTS, COLUMNS, needs: computed(() => hub.state.value.needs.length), 
      // Where one part shows at a time, someone new starts at the one that leads them.
      part: computed(() => (hub.route.bare && walkOf(hub.state.value) ? "chat" : PARTS.some(([n]) => n === hub.route.name) ? hub.route.name : "today")) };
  },
  template: `<Columns :columns="COLUMNS" name="hamlet.columns" :only="part"><template #today><ForYou /></template><template #chat><Chat /></template><template #system><System /></template></Columns>
    <nav class="parts" aria-label="Parts of this screen"><a v-for="[n, w] in PARTS" :key="n" :href="'#' + n" :aria-current="part === n ? 'page' : null">{{ w }}<span v-if="n === 'today' && needs" class="count" :class="{ long: needs > 9 }">{{ needs }}</span></a></nav>`,
};
