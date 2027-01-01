// The first screen: what needs the owner and what shipped, the chat, and what the harness is doing, side by side.
import { computed, inject, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { Columns } from "/columns.js";
import { useWords, Walk, walkOf } from "/guide.js";
import { Go, Rich } from "/links.js";
import { Act, BATCH, between, Decision, ENDED, Eye, long, Plans, Preview, size, Tag } from "/parts.js";
import { openScreens } from "/steps.js";
import { counted, onTheWay, shown, stopped, turnName } from "/standing.js";
import { Composer, Lines, Said, Working } from "/write.js";

const RANGES = [["Today", 0], ["Yesterday", 1], ["7 days", 6], ["30 days", 29]];
const midnight = (back) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

const Shipped = {
  components: { Go },
  setup() {
    const hub = inject("hub"), s = hub.state, pick = ref(localStorage.getItem("hamlet.shipped") ?? "Today"), most = ref(20), others = shallowRef([]);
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
    const choose = (name) => ((pick.value = name), (most.value = 20), localStorage.setItem("hamlet.shipped", name));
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

/** How far each swarm is, in the order work goes: live, built, being worked on, still to start. */
const Progress = {
  setup() {
    const s = inject("hub").state;
    const live = computed(() => s.value.batches.find((b) => !["done", "split", "failed"].includes(b.state)));
    return { s, swarms: computed(() => s.value.swarms.filter((w) => w.state !== "done" && !w.hidden).map((w) => {
      const all = s.value.tasks.filter((t) => t.swarm === w.id && t.state !== "dropped"), n = (f) => all.filter(f).length;
      const landed = n((t) => t.car === "landed"), landing = n((t) => t.car === "batched"), built = n((t) => t.state === "done") - landed;
      const busy = n((t) => ["running", "checking", "waiting"].includes(t.state)), [yours, bad] = stopped(all, s.value.needs);
      const words = [[landed, "landed"], [built, "built"], [busy, "being worked on"], [yours, yours === 1 ? "needs you" : "need you"], [bad, "stopped (Hamlet is on it)"], [all.length - landed - built - busy - yours - bad, "to start"]].filter(([x]) => x > 0).map(([x, what]) => `${x} ${what}`).join(", ");
      return { ...w, all: all.length, landed, built, busy, bad: yours + bad, words, step: landing > 0 && live.value ? `${landing} of them ${landing === 1 ? "is" : "are"} on the way in: ${(BATCH[live.value.state] ?? live.value.state).toLowerCase()}.` : "" };
    })) };
  },
  template: `<section v-if="swarms.length"><h2><a href="#work/swarms">In progress</a></h2><p v-if="s.focus" class="warn">Only {{ s.focus }} starts and lands now.</p>
      <article v-for="w in swarms" :key="w.id" class="card swarm"><a :href="'#work/swarms/' + w.id" class="goal">{{ w.goal }}</a>
        <div class="bar" role="img" :aria-label="w.words"><i class="d" :style="{ flex: w.landed }"></i><i class="b" :style="{ flex: w.built }"></i><i class="r" :style="{ flex: w.busy }"></i><i class="f" :style="{ flex: w.bad }"></i><i :style="{ flex: w.all - w.landed - w.built - w.busy - w.bad }"></i></div>
        <p><strong>{{ w.landed + w.built }} of {{ w.all }}</strong> built<template v-if="w.state === 'paused'">, paused</template></p><p class="mute">{{ w.words }}. {{ w.step }}</p></article></section>`,
};

/** One thing that needs the owner: what happened, the choices with the one to take first, what happens without one, and one box to
    answer in. A choice that needs words uses that box too: pressing it names what sending does. */
const Need = {
  components: { Act, Composer, Eye, Go, Said },
  props: ["n"],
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
      if (c.needs) return void ((way.value = c), box.value.$el.querySelector("textarea").focus());
      return c.open ? hub.open(c.open) : hub.write("chat", c.say, undefined, props.n.request);
    };
    return { text, way, box, send, press };
  },
  template: `<article class="card need"><Eye v-if="n.seen" :task="n.task" :title="n.title" /><h2>{{ n.title }}</h2><Said v-if="n.why" :text="n.why" :to="n.task ?? 'chat'" />
      <ul class="choices"><li v-for="c in n.choices" :key="c.label" :class="{ best: c.recommended }"><p v-if="c.recommended" class="best-word">Recommended</p>
        <Act v-if="c.tool && !c.needs" :label="c.label" :tool="c.tool" :args="c.args" :main="c.recommended" /><button v-else :class="{ main: c.recommended }" :aria-pressed="c.needs ? way === c : null" @click="press(c)">{{ c.label }}</button><p v-if="c.does" class="does">{{ c.does }}</p></li></ul>
      <Composer ref="box" v-model="text" :label="way ? way.label : 'Answer in your own words'" :hint="way ? 'Say what to do differently' : 'Or answer in your own words'" :send="way ? way.label : 'Send'" @send="send"><button v-if="way" type="button" @click="way = null">Cancel</button></Composer>
      <p class="does"><strong>If you do nothing:</strong> {{ n.otherwise }}</p>
      <details v-if="n.more"><summary>Technical details</summary><pre class="output">{{ n.more }}</pre></details>
      <p v-if="n.task" class="mute"><Go :to="{ kind: 'task', id: n.task }">Open the task</Go></p></article>`,
};

/** A screen with open questions, and a box whose words go to the agent that made it. */
const Screen = {
  components: { Act, Composer, Eye, Go, Preview },
  props: ["x"],
  setup(props) {
    const hub = inject("hub"), text = ref("");
    return { text, send: async (words, clear) => { if (await hub.write(props.x.task, words)) clear(); } };
  },
  template: `<article class="card screen"><Eye :task="x.task" :title="x.title" /><h3><Go :to="{ kind: 'task', id: x.task }" tab="screens">{{ x.title }}</Go></h3>
        <p>{{ x.tour.about }}</p><p v-if="x.waits" class="warn">All else on it is done. It waits for your look.</p><ol><li v-for="q in x.tour.items" :key="q.ask">{{ q.ask }}<span v-if="q.answer" class="mute"> You said: {{ q.answer }}</span></li></ol>
        <div class="row"><Preview :task="x.task" main /><Act label="Dismiss" tool="dismiss_screen" :args="{ task: x.task }" /></div>
        <Composer v-model="text" label="Tell its agent what to change" hint="Or tell its agent what to change" @send="send" /></article>`,
};

/** A newer version is out. What has to be done by hand stands first, and the command does the rest. */
const News = {
  components: { Act, Rich },
  props: ["n"],
  setup(props) {
    const hub = inject("hub"), line = ref(null), bullets = (lines) => lines.map((l) => `- ${l}`).join("\n");
    // What the browser does not copy is left selected, so that a key does it.
    const copy = () => navigator.clipboard.writeText(props.n.command).then(() => hub.say("Copied. Stop Hamlet before you run it"), (error) => (console.error("copy failed", error), getSelection().selectAllChildren(line.value), hub.say("It could not be copied, but it is selected. Press Cmd-C or Ctrl-C", true)));
    return { bullets, copy, line };
  },
  template: `<article class="card news" :class="{ ask: n.first.length }"><h2>Hamlet {{ n.version }} is out{{ n.first.length ? ", and something changes for you" : "" }}</h2><p class="mute">You have {{ n.have }}.{{ n.first.length ? "" : " There is nothing you need to do first." }}</p>
      <div v-if="n.first.length" class="first"><h3>Before you update</h3><Rich :text="bullets(n.first)" outside /></div>
      <template v-if="n.fresh.length"><h3 v-if="n.first.length">New</h3><Rich :text="bullets(n.fresh)" outside /></template><p><a :href="n.all" target="_blank" rel="noopener">{{ n.more ? "Everything that is new, " + n.more + " more" : "Read it on GitHub" }}</a></p>
      <h3>To update</h3><ol><li><p>Copy this command.</p><pre class="command" ref="line">{{ n.command }}</pre><button class="main" @click="copy">Copy the command</button></li>
        <li><p>Stop Hamlet: press Control-C in the terminal where it runs. If Claude Code started it for you, ask it to stop Hamlet, and open a new terminal.</p></li><li><p>Paste the command in the terminal and press Enter. Agents at work go on where they were.</p></li></ol>
      <div class="row"><Act :label="'Skip ' + n.version" tool="skip_version" :args="{ version: n.version }" /></div><p class="does">Skip it, and you stay on {{ n.have }} and hear of the next one. Nothing of yours is lost if the update stops with an error. <a :href="n.help" target="_blank" rel="noopener">What to do then</a></p></article>`,
};

const ForYou = {
  components: { Act, Decision, Go, Need, News, Progress, Screen, Shipped },
  setup() {
    const hub = inject("hub"), s = hub.state;
    return {
      hub, s,
      taken: computed(() => s.value.decisions.filter((d) => d.answer && d.by !== "owner" && d.by !== "dropped").slice(0, 12)),
      // Only a screen with a question to answer is a card: one with nothing to do on it is on its task's own page.
      screens: computed(() => openScreens(s.value)),
    };
  },
  template: `<section><h1 :class="{ calm: !s.needs.length }">{{ !s.needs.length ? "Nothing needs you" : s.needs.length === 1 ? "One thing needs you" : s.needs.length + " things need you" }}</h1><p class="status">{{ s.status }}</p><p v-if="s.workPaused" class="warn" role="status">You paused all new work. Agents already at work finish, and nothing new starts. <a href="#settings">Open Settings</a></p>
      <div class="row"><p class="mute">{{ s.asleep ? "You are asleep: builders settle how screens look, and nothing waits for you to look." : "You are up: screens are shaped with you while they are built." }}</p><Act :label="s.asleep ? 'I am up' : 'I am going to bed'" tool="owner_rests" :args="{ state: s.asleep ? 'awake' : 'asleep' }" /></div>
      <div v-if="s.needs.length" class="cards"><Need v-for="n in s.needs" :key="n.id" :n="n" /></div></section>
    <section v-if="s.news"><News :n="s.news" /></section>
    <section v-if="screens.length"><h2>Screens to look at</h2><p class="mute">They are being built now, and what you say goes to the builder at once.</p>
      <Screen v-for="x in screens" :key="x.task" :x="x" /></section>
    <Progress /><Shipped />
    <details v-if="s.cleared.length"><summary>{{ s.cleared.length }} went ahead without asking you</summary><p class="mute">Each was held for what it touches. Hamlet found that it does nothing that is yours to decide, and a second reader agreed.</p>
      <div class="cards"><article v-for="c in s.cleared" :key="c.task + c.at" class="card"><h3><Go :to="{ kind: 'task', id: c.task }" tab="diff">{{ c.title }}</Go></h3><p class="said">{{ c.why }}</p><div class="row"><Act label="Send it back" tool="send_back" :args="{ task: c.task }" needs="words" /></div></article></div></details>
    <details v-if="taken.length"><summary>{{ taken.length }} decided for you</summary><p class="mute">Pick another option and the agents change course.</p><div class="cards"><Decision v-for="d in taken" :key="d.id" :d="d" /></div></details>`,
};

const Chat = {
  components: { Composer, Lines, Walk, Working },
  setup() {
    const hub = inject("hub"), s = hub.state, text = ref(""), log = ref(null), inner = ref(null);
    const older = ref([]), busy = ref(false), start = ref(false);
    let low = true;
    const box = ref(null), write = () => box.value?.$el.querySelector("textarea").focus();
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
    const send = async (words, clear) => { low = true; if (await hub.write("chat", words)) clear(); };
    // Tracked work needs its entry written first, which the orchestrator does.
    const quick = async (words, clear) => { if (s.value.tracks) return send(`Make this as a quick change: ${words}`, clear); if (await hub.act("quick_change", { ask: words }, "Started")) clear(); };
    // The newest line stays in view as pictures load, the column is resized and the phone shows this tab.
    const watcher = new ResizeObserver(down);
    onMounted(() => (watcher.observe(inner.value), watcher.observe(log.value)));
    onUnmounted(() => watcher.disconnect());
    return { text, send, quick, log, inner, moved, lines, busy, start, box, write, walking: computed(() => walkOf(s.value) !== null) };
  },
  template: `<div ref="log" class="log" tabindex="0" role="region" aria-label="Chat history" @scroll.passive="moved"><div ref="inner"><p v-if="!lines.length && !walking" class="empty">Say what you want built, fixed or changed. It reads the code, plans a swarm and starts it. Add "show me the plan first" to read the plan before anything runs.</p>
      <p class="mute" role="status">{{ busy ? "Loading older messages…" : start && lines.length ? "Start of the chat" : "" }}</p>
      <Lines :lines="lines" />
      <Working /></div></div>
    <Walk :text="text" @words="text = $event; write()" @write="write" />
    <Composer ref="box" v-model="text" label="Message Hamlet" hint="What do you want built or changed?" enter also="Quick change" @send="send" @also="quick" />`,
};

const System = {
  components: { Go, Plans, Tag },
  setup() {
    const hub = inject("hub"), s = hub.state, speed = shallowRef(null);
    const read = async () => { const got = await hub.read("/api/numbers?days=7"); if (got) speed.value = got.journeys; };
    // The speed changes only when something goes live.
    watch(() => s.value.shipped[0]?.at, read, { immediate: true });
    const NAMES = { claude: "Claude", codex: "Codex" };
    const live = computed(() => s.value.batches.find((b) => !["done", "split", "failed"].includes(b.state)));
    const moving = (t) => ["running", "checking", "waiting"].includes(t.state);
    return {
      ended: computed(() => s.value.plans.filter((p) => p.active && ENDED.test(p.note ?? ""))),
      hub, s, between, counted, turnName, speed, long, NAMES, live, size, BATCH, memory: computed(() => s.value.sessions.reduce((n, p) => n + p.memory, 0)),
      session: (t) => s.value.sessions.find((p) => p.ref.startsWith(`${t.id}#`)),
      // One that waits for an answer comes first: it is the one that can be helped.
      busy: computed(() => s.value.tasks.filter(moving).map((t) => ({ ...t, show: shown(t, s.value) })).sort((a, b) => (b.show === "waiting") - (a.show === "waiting"))),
      asks: (t) => s.value.decisions.some((d) => d.task === t.id && d.answer === null && d.stage === "owner"),
      line: computed(() => onTheWay(s.value)),
      // The first step says how to sign in, so it is not said a second time beside it.
      signing: computed(() => walkOf(s.value)?.name === "sign-in"),
    };
  },
  template: `<section><div class="head"><h2>Working now</h2><a href="#work/room">{{ s.sessions.length === 1 ? "1 session" : s.sessions.length + " sessions" }}, {{ size(memory) }}</a></div>
      <p v-if="s.noGithub" class="warn">Agents cannot use GitHub: {{ s.noGithub }}</p><p v-if="s.crowded" class="warn">New tasks wait: {{ s.crowded }}.</p><p v-if="s.testsWait" class="warn">{{ s.testsWait.runs === 1 ? "1 test run waits" : s.testsWait.runs + " test runs wait" }} for room: {{ s.testsWait.why }}.</p>
      <p v-if="!busy.length" class="empty">No agent is working.</p><ul v-else class="lines"><li v-for="t in busy" :key="t.id"><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go><p class="mute"><Tag :state="t.show" /> {{ NAMES[t.provider] ?? t.provider }}, <template v-if="session(t)">for {{ long(s.now - session(t).since) }}</template><template v-else>turn {{ t.turns }}</template><template v-if="asks(t)">, <a href="#today">answer it</a></template><template v-else-if="session(t)">, <Go :to="{ kind: 'session', id: session(t).ref }">watch</Go></template></p><p v-if="t.said" class="doing">{{ t.said }}</p></li></ul></section>
    <section><div class="head"><h2><a href="#work/time">Landing</a></h2><span class="mute">{{ counted(line) }}</span></div>
      <p v-if="s.paused !== null" class="warn">Paused: {{ s.paused.split("\\n")[0] }}</p><p v-if="s.frozen !== null" class="warn">Deploys are frozen: {{ s.frozen }}</p>
      <p v-if="!live && !line.length" class="empty">Nothing is waiting to land.</p><ul v-else class="lines">
        <li v-for="(l, i) in s.when.legs" :key="i"><a href="#work/time">{{ turnName(i, s) }}: {{ l.tasks.length }} {{ l.tasks.length === 1 ? "change" : "changes" }}</a><p v-if="i === 0 && live" class="going">{{ BATCH[live.state] }}</p><p v-if="l.early !== null" class="mute">Likely live {{ between(l.early, l.late) }}</p></li></ul></section>
    <section v-if="!signing"><div class="head"><h2><a href="#settings/logins">Plans</a></h2><a href="#settings/logins" class="mute">Read in full</a></div><p v-for="p in ended" :key="p.provider + p.name" class="warn" role="status">{{ NAMES[p.provider] ?? p.provider }} has to be signed in to again. <a href="#settings/logins">See Logins</a></p><Plans brief /></section>
    <section v-if="speed?.length"><h2><a href="#numbers">Ready to live, last 7 days</a></h2><div class="figures"><div v-for="j in speed" :key="j.size"><p class="big">{{ long(j.typical) }}</p><p class="mute">{{ j.size }}, typical of {{ j.changes }}</p></div></div></section>`,
};

export const PARTS = [["today", "For you"], ["chat", "Chat"], ["system", "System"]];
const COLUMNS = [{ id: "today", label: "For you", weight: 1.05 }, { id: "chat", label: "Chat", weight: 1.3 }, { id: "system", label: "System", weight: 0.95 }];
export const Home = {
  components: { Chat, Columns, ForYou, System },
  setup: () => {
    const hub = inject("hub");
    return { PARTS, COLUMNS, needs: computed(() => hub.state.value.needs.length), 
      // Where one part shows at a time, someone new starts at the one that leads them.
      part: computed(() => (hub.route.bare && walkOf(hub.state.value) ? "chat" : PARTS.some(([n]) => n === hub.route.name) ? hub.route.name : "today")) };
  },
  template: `<Columns :columns="COLUMNS" name="hamlet.columns" :only="part"><template #today><ForYou /></template><template #chat><Chat /></template><template #system><System /></template></Columns>
    <nav class="parts" aria-label="Parts of this screen"><a v-for="[n, w] in PARTS" :key="n" :href="'#' + n" :aria-current="part === n ? 'page' : null">{{ w }}<span v-if="n === 'today' && needs" class="count" :class="{ long: needs > 9 }">{{ needs }}</span></a></nav>`,
};
