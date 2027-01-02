import { computed, createApp, inject, nextTick, onMounted, onUnmounted, provide, reactive, ref, shallowRef, watch } from "/vue.js";
import { Audit } from "/audit.js";
import { Board } from "/drawing.js";
import { Guide } from "/guide.js";
import { Home, PARTS } from "/home.js";
import { Go, linkFrom, Rich } from "/links.js";
import { Act, ago, ask, askFor, long, short, size } from "/parts.js";
import { ProgressScreen } from "/progress.js";
import { Settings } from "/settings.js";
import { Over, SPANS } from "/series.js";
import { Runs } from "/timeline.js";
import { canOpen, Popup } from "/popup.js";
import { Find } from "/find.js";
import { VIEWS, Work, workAt } from "/work.js";
import { Selection } from "/write.js";

/** For how long nothing may come of what the page shows before it is asked for again. */
const QUIET = 40_000;

const Numbers = {
  components: { Audit, Over, Runs },
  setup() {
    const hub = inject("hub"), days = ref(7), n = shallowRef(null);
    const read = async () => { const got = await hub.read(`/api/numbers?days=${days.value}`); if (got) n.value = got; };
    watch([days, hub.state], read, { immediate: true });
    /** Against the period before: a change under a tenth is noise and is not called one. */
    const trend = (now, before) => (before === null ? "" : before === 0 || Math.abs(now / before - 1) < 0.1 ? "about the same" : now < before ? `${Math.round((1 - now / before) * 100)}% faster` : `${Math.round((now / before - 1) * 100)}% slower`);
    return { hub, n, days, long, short, trend, SPANS, compared: computed(() => n.value.steps.some((x) => x.before !== null)), size: computed(() => ({ small: "Small changes", larger: "Larger changes" })[hub.route.part]), most: computed(() => Math.max(1, ...n.value.steps.map((x) => x.total))) };
  },
  template: `<section><a v-if="size" class="back" href="#numbers">‹ Numbers</a><div class="head"><h1>{{ size ? size + ", from ready to live" : "How Hamlet is doing" }}</h1><label style="grid-auto-flow:column;align-items:center">Over the last<select v-model.number="days"><option v-for="[d, name] in SPANS" :key="d" :value="d">{{ name }}</option></select></label></div>
      <p v-if="!size && n && !n.steps.length" class="empty">Nothing has been measured in this time.</p></section>
    <Runs v-if="size" :size="hub.route.part" :days="days" /><template v-else-if="n && n.steps.length"><Audit :days="days" /><section v-if="n.journeys.length"><h2>From ready to live</h2><div class="plans"><div v-for="j in n.journeys" :key="j.size" class="card"><h3><a :href="'#numbers/' + (j.size === 'Small changes' ? 'small' : 'larger')">{{ j.size }}</a></h3><div class="with"><p class="big">{{ long(j.typical) }}</p><Over :name="j.size" :series="j.series" :days="days" /></div><p>Typical of {{ j.changes }}. The slowest tenth took {{ long(j.slow) }} or more.</p><p v-if="j.before !== null" class="mute">{{ trend(j.typical, j.before) }} than the time before</p></div></div></section>
      <section v-if="n.zone.machine.minutes"><h2>What this machine can carry</h2><p class="mute">Load is counted for each core. New work waits below the line of {{ n.zone.line.toFixed(1) }}, and what is landing goes first. The line moves by one step a day at most, by what these runs show.</p>
        <div class="figures"><div><p class="big">{{ n.zone.machine.load.toFixed(2) }}</p><p class="mute">load, on average</p></div><div><p class="big">{{ n.zone.machine.most.toFixed(2) }}</p><p class="mute">the highest</p></div><div><p class="big">{{ Math.round(100 * n.zone.machine.waited) }}%</p><p class="mute">of the time a test run waited for room</p></div></div>
        <p v-if="!n.zone.bands.length" class="mute">No test run has been measured yet.</p><div v-else class="scroll"><table class="numbers"><thead><tr><th>Load</th><th>Test runs</th><th>Time, against a calm machine</th><th>Spoiled by the machine</th></tr></thead><tbody><tr v-for="b in n.zone.bands" :key="b.from"><th scope="row">{{ b.to === null ? b.from + " or more" : b.from + " to " + b.to }}</th><td>{{ b.runs }}</td><td>{{ b.slower === null ? "not known yet" : b.slower.toFixed(2) + " times" }}</td><td>{{ Math.round(100 * b.spoiled) }}%</td></tr></tbody></table></div>
        <ul v-if="n.zone.moves.length" class="lines"><li v-for="m in n.zone.moves" :key="m.at">{{ new Date(m.at).toLocaleDateString([], { month: "short", day: "numeric" }) }}: the line went from {{ m.from }} to {{ m.to }}. {{ m.runs }} runs near it took {{ m.slower }} times as long as on a calm machine, and {{ Math.round(100 * m.spoiled) }}% were spoiled.</li></ul></section>
      <section v-if="n.tries.tasks"><h2>Done on the first try</h2><div class="figures"><div><p class="big">{{ Math.round(100 * n.tries.first / n.tries.tasks) }}%</p><p class="mute">of {{ n.tries.tasks }} finished tasks needed one builder</p></div><div><p class="big">{{ Math.round(100 * n.tries.clean / n.tries.tasks) }}%</p><p class="mute">were done in one go, with no question and nothing sent back</p></div></div></section>
      <section><h2>Where the time goes</h2><p class="mute">Most time first. Steps that run side by side are added up.</p><div class="scroll"><table class="numbers"><thead><tr><th>Step</th><th>Over time</th><th>All its time</th><th>Runs</th><th>Typical wait</th><th>Typical work</th><th>Slowest tenth</th><th>Did not go through</th><th>Tokens</th><th v-if="compared">Against the time before</th></tr></thead>
        <tbody><tr v-for="x in n.steps" :key="x.step"><th scope="row">{{ x.step }}<span class="share"><i :style="{ width: (100 * x.total) / most + '%' }"></i></span></th><td><Over :name="x.step" :series="x.series" :days="days" /></td><td>{{ long(x.total) }}</td><td>{{ x.runs }}</td><td>{{ long(x.wait) }}</td><td>{{ x.work ? long(x.work) : "" }}</td><td>{{ long(x.slow) }}</td><td>{{ x.failed || "" }}</td><td>{{ x.tokens ? short(x.tokens) : "" }}</td><td v-if="compared">{{ trend(x.work || x.wait, x.before) }}</td></tr></tbody></table></div></section>
      <section v-if="n.blames.times"><h2>When a batch failed</h2><div class="figures"><div><p class="big">{{ n.blames.times }}</p><p class="mute">times a change was found and pulled out</p></div><div><p class="big">{{ Math.round(100 * n.blames.pointed / n.blames.times) }}%</p><p class="mute">the failure pointed at the right one</p></div><div><p class="big">{{ (n.blames.runs / n.blames.times).toFixed(1) }}</p><p class="mute">runs each took</p></div><div v-if="n.blames.together"><p class="big">{{ n.blames.together }}</p><p class="mute">failed only together with another</p></div></div></section>
      <section v-if="n.handoffs.times"><h2>Handoffs to a fresh session</h2><div class="figures"><div><p class="big">{{ n.handoffs.times }}</p><p class="mute">sessions handed over</p></div><div><p class="big">{{ short(n.handoffs.typical) }}</p><p class="mute">tokens held, typically</p></div></div></section>
      <section v-if="n.models.length"><h2>By model</h2><div class="scroll"><table class="numbers"><thead><tr><th>Step</th><th>Model</th><th>Runs</th><th>Typical work</th><th>Did not go through</th><th>Tokens each</th></tr></thead><tbody><tr v-for="m in n.models" :key="m.step + m.model"><th scope="row">{{ m.step }}</th><td>{{ m.model }}</td><td>{{ m.runs }}</td><td>{{ long(m.work) }}</td><td>{{ m.failed || "" }}</td><td>{{ short(m.tokens) }}</td></tr></tbody></table></div></section>
      <section v-if="n.checks.length"><h2>By test</h2><div class="scroll"><table class="numbers"><thead><tr><th>Command</th><th>Runs</th><th>Red</th><th>Average</th><th>Longest</th></tr></thead><tbody><tr v-for="c in n.checks" :key="c.command"><th scope="row" class="mono">{{ c.command }}</th><td>{{ c.runs }}</td><td>{{ c.red || "" }}</td><td>{{ long(c.ms) }}</td><td>{{ long(c.most) }}</td></tr></tbody></table></div></section></template>`,
};

const Memory = {
  components: { Act },
  setup() {
    const hub = inject("hub"), s = hub.state, text = ref("");
    const room = computed(() => s.value.memoryRoom), over = computed(() => text.value.trim().length - room.value.longest);
    const textOf = (id) => s.value.memory.find((m) => m.id === id);
    const add = async () => { if (await hub.act("remember", { kind: "preference", text: text.value }, "Saved")) text.value = ""; };
    return { s, text, add, ago, room, over, textOf, GROUPS: [["preference", "How you want things done"], ["fact", "How this project works"], ["lesson", "Lessons from its own mistakes"]],
      active: (kind) => s.value.memory.filter((m) => m.kind === kind && m.state === "active"), retired: computed(() => s.value.memory.filter((m) => m.state === "retired")),
      effect: (m) => {
        const f = m.figures ? JSON.parse(m.figures) : null, was = f && `${m.measure} was ${f.with.toFixed(2)} a task with it and ${f.without.toFixed(2)} without, over ${f.each} tasks each`;
        if (m.measure === null) return "";
        if (m.state === "active" && m.tested === "on") return f ? `Can't tell yet: ${was}` : `In a test: ${m.measure}`;
        return f ? `${f.state === "better" ? "It helps" : f.state === "worse" ? "It made things worse" : "No clear difference"}: ${was}` : m.helped === null ? `Not measured: ${m.measure}` : `Judged on 20 tasks, too few to tell: ${m.measure} went from ${m.before.toFixed(2)} to ${m.after.toFixed(2)} a task`;
      } };
  },
  template: `<section><div class="head"><h1>What every agent knows</h1><Act label="Look back now" tool="look_back" :args="{}" /></div>
      <form class="card" @submit.prevent="add"><label>Tell every agent how you want something done<textarea v-model="text"></textarea></label><p v-if="over > 0" class="warn">{{ over }} characters too long. An agent gets every word you save here, so keep it to {{ room.longest }}, or save it as two.</p><div><button class="main" :disabled="!text.trim() || over > 0">Remember it</button></div></form></section>
    <section v-for="[kind, name] in GROUPS" :key="kind"><h2>{{ name }}</h2><p v-if="!active(kind).length" class="empty">Nothing yet.</p><p v-else-if="kind === 'preference'" :class="room.used > room.most ? 'warn' : 'mute'">All {{ active(kind).length }} go to every builder.{{ room.used > room.most ? " Together they are longer than works well, " + room.used.toLocaleString() + " characters against " + room.most.toLocaleString() + ". None is left out, but merge or forget some." : "" }}</p>
      <ul class="list"><li v-for="m in active(kind)" :key="m.id"><p class="said">{{ m.text }}</p><span class="mute">From {{ m.source === "owner" ? "you" : m.source }}, {{ ago(m.at) }}{{ effect(m) ? ". " + effect(m) : "" }}</span><div><Act label="Forget" tool="forget" :args="{ memory: m.id }" needs="why" /></div></li></ul></section>
    <section v-if="retired.length"><details><summary>{{ retired.length }} replaced or forgotten</summary><ul class="list" style="margin-top:16px"><li v-for="m in retired" :key="m.id"><p class="said">{{ m.text }}</p><span class="mute">{{ m.why === "replaced by owner" ? "replaced by you" : m.why }}<template v-if="textOf(m.replaced_by)">. Now: {{ textOf(m.replaced_by).text }}</template></span><div><Act label="Bring back" tool="bring_back" :args="{ memory: m.id }" /></div></li></ul></details></section>`,
};

const SCREENS = [["today", "Today", Home], ["work", "Work", Work], ["numbers", "Numbers", Numbers], ["progress", "Progress", ProgressScreen], ["memory", "Memory", Memory], ["settings", "Settings", Settings], ["guide", "Guide", Guide]];

const App = {
  components: { Board, Find, Home, Popup, Selection },
  setup() {
    const state = shallowRef(null), online = ref(true), note = ref(null), links = shallowRef([]), board = shallowRef(null), finding = ref(false), wrong = ref("");
    const route = reactive({ name: "today", view: "", part: "", bare: true }), side = ref("");
    const follow = () => {
      const [name, ...rest] = location.hash.slice(1).split("/");
      if (name === "open" && canOpen(rest[0])) return void (links.value = [linkFrom(rest[0], decodeURIComponent(rest.slice(1).join("/")))]);
      // The plans had a screen of their own, and links to it are still about.
      if (name === "plans") return void Object.assign(route, { name: "settings", part: "logins" });
      const work = workAt(name, rest);
      // What stood beside the work belongs to the view it was opened from.
      if (side.value && (work?.view !== route.view || name === "today")) links.value = [], side.value = "";
      if (work) return void Object.assign(route, { ...work, bare: false });
      Object.assign(route, { view: "", name: [...SCREENS, ...PARTS].some(([n]) => n === name) ? name : "today", part: decodeURIComponent(rest.join("/")), bare: location.hash === "" });
    };
    // On a phone the row of screens is wider than the page, so the one you are on is brought into view.
    watch([() => route.name, () => state.value !== null], () => {
      const tab = document.querySelector(".top nav [aria-current]"), row = tab?.parentElement;
      // Only the row moves. The page stays where it was being read.
      if (row) row.scrollLeft = tab.offsetLeft - row.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
    }, { flush: "post" });
    /** Where the last press was. What opens beside the work stands on the other side, so that nothing that was pressed is under it. */
    let pressedAt = 0;
    const pressed = (e) => { const box = e.target.getBoundingClientRect?.(); pressedAt = e.detail > 0 || !box ? e.clientX : box.left + box.width / 2; };
    const besides = () => route.name === "work" && VIEWS.some(([n]) => n === route.view) && matchMedia("(min-width: 1100px)").matches;
    let timer = 0;
    /** Words at the foot of the page for a moment. `undo` takes back what they tell of, and then they stay a little longer. */
    const say = (text, bad = false, undo = null) => {
      clearTimeout(timer);
      note.value = { text, bad, undo: undo && (() => ((note.value = null), undo())) };
      timer = setTimeout(() => (note.value = null), undo ? 12_000 : bad ? 9000 : 3000);
    };
    const look = async () => {
      try {
        // All that asks meanwhile waits for this one, so an answer that is lost on its way may not hold up the page for good.
        state.value = await askFor("/api/state", QUIET);
        online.value = true;
      } catch (error) {
        online.value = false;
        wrong.value = error.message;
        if (error.name === "TimeoutError") setTimeout(read);
      }
    };
    let now = null, next = null;
    /** One at a time, however often Hamlet says that something changed. Whoever asks meanwhile gets one that begins after they asked. */
    const read = () => (now ? (next ??= now.then(() => ((next = null), read()))) : (now = look().finally(() => (now = null))));
    const tryTo = async (work) => {
      try {
        await work();
        await read();
        return true;
      } catch (error) {
        say(error.message, true);
        return false;
      }
    };
    const hub = {
      state, route, tryTo, say,
      /** Counts what was put into another part of the app, which no state tells of, so that the board reads itself again. */
      sorted: ref(0),
      act: async (tool, args, label) => (await tryTo(() => ask("/api/do", { tool, args }))) && (label && say(`${label}: done`), true),
      title: (id) => state.value.tasks.find((t) => t.id === id)?.title ?? id,
      open: (link) => {
        if (links.value.length === 0) side.value = besides() ? (pressedAt > innerWidth / 2 ? "left" : "right") : "";
        return side.value && link.kind !== "page" ? void (links.value = [link]) : hub.follow(link);
      },
      /** Opens it from the popup, which then has a way back. */
      follow: (link) => (link.kind === "page" ? ((finding.value = false), (links.value = []), (location.hash = link.id)) : void (links.value = [...links.value, link])),
      /** Goes to another place of the app and closes what is open, also when it is the address that the page has already. */
      go: (hash) => { (links.value = []), (side.value = ""); if (location.hash !== hash) return void (location.hash = hash); route.part = "", nextTick(follow); },
      find: () => (finding.value = true),
      back: () => (links.value = links.value.slice(0, -1)),
      shut: () => ((links.value = []), (side.value = ""), location.hash.startsWith("#open/") && history.replaceState(null, "", "#today")),
      openTask: (task, tab) => hub.open({ kind: "task", id: task, tab }),
      openBatch: (batch, tab) => hub.open({ kind: "batch", id: String(batch), tab }),
      /** Opens the drawing board. Gives the drawing as a file, or null. */
      draw: (ask) => new Promise((done) => (board.value = { ...ask, done: (file) => ((board.value = null), done(file)) })),
      write: (to, text, on, request) => (to === "chat" ? tryTo(() => ask("/api/chat", { text, on, request })) : hub.act("message_task", { task: to, body: text }, "Sent")),
      attach: async (file) => {
        try {
          const reply = await fetch(`/api/file?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "X-Harness": "1" }, body: file });
          const value = await reply.json();
          if (!reply.ok) throw new Error(value.error);
          return value.mark;
        } catch (error) {
          say(error.message, true);
          return null;
        }
      },
      read: async (path) => ask(path).catch((error) => (say(error.message, true), null)),
    };
    provide("hub", hub);
    let feed;
    const typing = (e) => e.target.closest?.("input, textarea, select, [contenteditable]");
    const key = (e) => {
      const asked = (e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e));
      if (asked && !board.value && links.value.length === 0) (e.preventDefault(), (finding.value = true));
    };
    onMounted(() => {
      addEventListener("keydown", key), addEventListener("click", pressed, true);
      follow();
      addEventListener("hashchange", follow);
      read();
      feed = new EventSource("/api/events");
      feed.onmessage = read;
      feed.onerror = () => (online.value = false);
    });
    onUnmounted(() => feed.close());
    const needs = computed(() => (state.value ? state.value.needs.length : 0));
    watch(needs, (n) => (document.title = n ? `(${n}) Hamlet` : "Hamlet"));
    return { side, state, online, note, links, board, finding, wrong, route, needs, screens: computed(() => SCREENS.filter(([n]) => n !== "guide" || state.value?.guide)), home: computed(() => PARTS.some(([n]) => n === route.name) || (route.name === "guide" && !state.value?.guide)), screen: computed(() => SCREENS.find(([n]) => n === route.name)?.[2]) };
  },
  template: `<div class="frame" :class="{ home, guided: state?.guide }"><header class="top"><div class="side"><a href="#today" class="mark"><img src="/hamlet.svg" alt="" />Hamlet</a><span class="mute">{{ state?.project }}</span></div>
      <nav aria-label="Screens"><a v-for="[n, w] in screens" :key="n" :href="'#' + n" :aria-current="(n === 'today' ? home : route.name === n) ? 'page' : null">{{ w }}<span v-if="n === 'today' && needs" class="count" :class="{ long: needs > 9 }">{{ needs }}</span></a></nav>
      <div class="side"><button class="search" aria-keyshortcuts="/ Meta+K Control+K" @click="finding = true"><span>Search</span><kbd>/</kbd></button><span class="live" :class="{ off: !online }" role="status">{{ online ? "Live" : "Not connected. Showing the last thing it said." }}</span></div></header>
    <main v-if="!state"><p class="empty">{{ wrong || "Loading…" }}</p></main><Home v-else-if="home" /><main v-else><component :is="screen" /></main></div>
    <Selection /><Find v-if="finding && state" @close="finding = false" /><Popup v-if="links.length && state" :links="links" :side="side" /><Board v-if="board" :ask="board" /><p v-if="note" :key="note.text" class="toast" :class="{ bad: note.bad }" role="status" popover="manual" v-over>{{ note.text }}<button v-if="note.undo && (!links.length || side)" type="button" @click="$event.detail > 1 || note.undo()">Undo</button></p>`,
};

const app = createApp(App);
app.directive("autofocus", { mounted: (el) => el.focus() });
// A popover is drawn over everything, an open popup included.
app.directive("over", { mounted: (el) => el.showPopover() });
app.mount("#app");
