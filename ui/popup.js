// The popup: almost the whole screen, over whatever was open. Each kind of link has one page in it, and a link followed
// inside the popup opens in its place, with Back to where it came from.
import { computed, inject, nextTick, onMounted, onUnmounted, provide, reactive, ref, shallowRef, watch } from "/vue.js";
import { areasNow, Due, putIn, setAreas } from "/areas.js";
import { touchedBy } from "/board.js";
import { DiffView } from "/diff.js";
import { DrawOn } from "/drawing.js";
import { stands as doingNow } from "/hands.js";
import { Go, hrefOf, Rich } from "/links.js";
import { now, useAgents } from "/now.js";
import { Act, ago, ask, BATCH, clock, FOUND, long, Preview, SessionRow, short, Tag, When } from "/parts.js";
import { SeriesPage } from "/series.js";
import { shown } from "/standing.js";
import { Timeline } from "/timeline.js";
import { Undo } from "/undo.js";
import { Lines, Said } from "/write.js";

/** The steps to live, and which of them a change is at by its state. */
const STEPS = ["Build", "Test", "Review", "Land", "Live"], AT = { open: -1, blocked: -1, checking: 1, reviewing: 2, done: 3, queued: 3, held: 3, batched: 3, ejected: 3, landed: 5 };
/** Where a change is now, what it holds up, and what it belongs to. */
const Standing = {
  components: { Go },
  props: ["task", "show"],
  setup(props) {
    const hub = inject("hub"), s = hub.state, agents = useAgents(hub), hand = computed(() => agents.value?.hands.find((h) => h.task === props.task));
    const clockOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), first = (text) => text[0].toUpperCase() + text.slice(1);
    return { hub, hand, STEPS, doingNow, long, short, ago, now, clockOf, first, touched: computed(() => touchedBy(props.task)), at: computed(() => AT[props.show] ?? 0), swarm: computed(() => s.value.swarms.find((w) => w.id === props.task.split("/")[0] && w.hidden !== "deleted")),
      holds: computed(() => s.value.deps.filter((d) => d.needs === props.task).map((d) => s.value.tasks.find((t) => t.id === d.task)).filter((t) => t && !["done", "dropped"].includes(t.state))) };
  },
  template: `<ol v-if="!['dropped', 'removed', 'reverted'].includes(show)" class="p-steps"><li v-for="(x, i) in STEPS" :key="x" :class="{ over: i < at, now: i === at }" :aria-current="i === at ? 'step' : null">{{ x }}</li></ol>
    <div v-if="hand" class="p-now"><p><strong>{{ doingNow(hand) }}</strong><template v-if="hand.since"> for {{ long(Math.max(0, now - hand.since)) }}</template><template v-if="hand.usual && ['build', 'test', 'review'].includes(hand.doing)">, usually {{ long(hand.usual) }}</template><span class="mute">. {{ hand.tokens ? short(hand.tokens) + " tokens" : "Tokens not counted yet" }}{{ hand.tries > 1 ? ", try " + hand.tries : "" }}</span></p>
      <p v-for="o in hand.odd" :key="o.kind" :class="o.kind === 'stopped' ? 'bad' : 'warn'">{{ o.text }}</p><p v-if="hand.last && hand.doing !== 'stopped'" class="mute">{{ first(ago(hand.last.at)) }}: {{ hand.last.text }}</p><p v-if="['owner', 'screen'].includes(hand.asks)"><a class="button main" href="#today" @click.prevent="hub.go('#today')">See what it needs</a></p><p v-if="hand.looks" class="mute">Hamlet looks at it again at {{ clockOf(hand.looks) }}.</p></div>
    <p v-if="holds.length"><strong>Waiting for this one:</strong> <template v-for="(t, i) in holds" :key="t.id">{{ i ? ", " : "" }}<Go :to="{ kind: 'task', id: t.id }" tab="about">{{ t.title }}</Go></template></p>
    <p v-if="swarm || touched.length"><template v-if="swarm"><strong>Part of:</strong> <a :href="'#work/swarms/' + encodeURIComponent(swarm.id)" @click.prevent="hub.go('#work/swarms/' + encodeURIComponent(swarm.id))">{{ swarm.goal }}</a></template><span v-if="touched.length" class="b-touches"><a v-for="a in touched" :key="a" :href="'#work/board/' + encodeURIComponent(a)" @click.prevent="hub.go('#work/board/' + encodeURIComponent(a))">{{ a }}</a></span></p>`,
};

const TaskPage = {
  components: { Act, DiffView, DrawOn, Go, Preview, Said, Standing, Tag, Timeline, Undo, When },
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), page = shallowRef(null), diff = shallowRef(null), wrong = ref("");
    const more = ref(false), edit = reactive({ on: false, title: "", brief: "", deps: "", files: "", checks: "", provider: "" });
    const tab = ref(props.link.tab ?? "time");
    const read = async () => {
      wrong.value = "";
      try {
        page.value = await ask(`/api/task?id=${encodeURIComponent(props.link.id)}`);
        if (tab.value === "time" && !page.value.run) tab.value = "about";
        if (tab.value === "diff") diff.value = await ask(`/api/diff?task=${encodeURIComponent(props.link.id)}`);
      } catch (error) {
        wrong.value = error.message;
      }
    };
    watch([hub.state, tab], read, { immediate: true });
    const startEdit = () => {
      const p = page.value;
      Object.assign(edit, { on: true, title: p.title, brief: p.brief, deps: p.needs.map((n) => n.split("/")[1]).join("\n") || "none", files: p.files.join("\n"), checks: p.checks.join("\n"), provider: p.provider ?? "" });
    };
    const save = async () => {
      const { on, provider, ...rest } = edit;
      if (await hub.act("edit_task", { task: props.link.id, ...rest, ...(provider ? { provider } : {}) }, "Save")) edit.on = false;
    };
    const comment = async ({ file, line, text }) => {
      const words = `About ${file} line ${line}: ${text}`;
      const { state } = page.value;
      return hub.act(state === "done" ? "send_back" : "message_task", state === "done" ? { task: props.link.id, words } : { task: props.link.id, body: words }, "Comment");
    };
    const row = computed(() => hub.state.value.tasks.find((t) => t.id === props.link.id));
    // A task that unfinished work needs cannot be dropped, so no button offers it.
    const wanted = computed(() => hub.state.value.deps.some((d) => d.needs === props.link.id && !['done', 'dropped'].includes(hub.state.value.tasks.find((t) => t.id === d.task)?.state)));
    const car = computed(() => hub.state.value.cars.find((c) => c.task === props.link.id)), testing = computed(() => car.value?.state === "batched" && ["building", "checking", "blaming"].includes(hub.state.value.batches.find((b) => b.id === car.value.batch)?.state));
    /** What is done seldom is behind More, and only there when there is some. */
    const extra = computed(() => ["open", "failed"].includes(page.value.state) || (car.value && (car.value.state !== "batched" || testing.value)));
    return { more, car, testing, extra, wanted, FOUND, Map, hub, page, diff, wrong, tab, edit, startEdit, save, comment, row, clock, show: computed(() => row.value && shown(row.value, hub.state.value)),
      // Only when the state's own word does not already say it.
      why: computed(() => (page.value.state === "done" ? (page.value.land.includes(" ") ? `In the land queue: ${page.value.land}.` : "") : page.value.why.includes("attempt") ? "" : `${page.value.why[0].toUpperCase()}${page.value.why.slice(1)}.`)), providers: computed(() => Object.keys(hub.state.value.providers)) };
  },
  template: `<p v-if="wrong" class="said mute" role="status">{{ wrong }}</p>
      <template v-if="page">
        <div class="row apart"><div class="row"><Tag v-if="show" :state="show" /><span class="mute">{{ page.id }}</span></div>
        <div class="row">
          <Preview v-if="page.looks.length" :task="page.id" main /><Act v-if="!['open', 'dropped'].includes(page.state)" label="Message the agent" tool="message_task" :args="{ task: page.id }" needs="body" />
          <Act v-if="['running', 'waiting', 'checking'].includes(page.state)" label="Stop" tool="stop_task" :args="{ task: page.id }" needs="why" />
          <Act v-if="page.state === 'failed'" label="Retry" tool="retry_task" :args="{ task: page.id }" main />
          <Act v-if="car?.state === 'held'" label="Approve and land" tool="release_change" :args="{ task: page.id }" main /><Act v-if="car?.state === 'queued'" label="Land first" tool="land_first" :args="{ task: page.id }" /><Act v-if="car?.state === 'ejected' && page.state === 'done'" label="Try as it is" tool="requeue_change" :args="{ task: page.id }" /><Act v-if="page.state === 'done' && row?.car" label="Send back" tool="send_back" :args="{ task: page.id }" needs="words" /><Undo v-if="row?.car === 'landed'" :task="page.id" />
          <button v-if="extra" :aria-expanded="more" @click="more = !more">{{ more ? "Less" : "More" }}</button>
        </div></div>
        <div v-if="more && extra" class="row p-more"><button v-if="['open', 'failed'].includes(page.state)" @click="startEdit">Change the task</button><Act v-if="['open', 'failed'].includes(page.state) && !wanted" label="Drop it" tool="drop_task" :args="{ task: page.id }" />
          <template v-if="car"><Act v-if="car.state === 'queued' || testing" label="Hold" tool="hold_change" :args="{ task: page.id }" needs="why" /><Act v-if="['queued', 'held'].includes(car.state) && !car.note.startsWith('it is up as')" label="Open as a pull request" tool="open_pull" :args="{ task: page.id }" /><Act v-if="car.state !== 'batched' || testing" label="Remove from the line" undo tool="remove_change" :args="{ task: page.id }" /></template>
          <p v-if="testing" class="mute">Hold, Send back and Remove take it out of its batch, and the others are tested again from the start.</p></div>
        <Standing v-if="show" :task="page.id" :show="show" />
        <When v-if="['queued', 'batched'].includes(row?.car)" :task="page.id" /><p v-else-if="why && !['running', 'checking', 'waiting'].includes(page.state)" class="said">{{ why }}</p>
        <form v-if="edit.on" class="card" @submit.prevent="save">
          <label>Title<input v-model="edit.title" /></label><label>Brief<textarea v-model="edit.brief"></textarea></label><label>Needs these tasks first, one a line<textarea v-model="edit.deps"></textarea></label>
          <label>Files it may change<textarea v-model="edit.files"></textarea></label><label>Checks<textarea v-model="edit.checks"></textarea></label>
          <label>Model<select v-model="edit.provider"><option value="">As the harness chooses</option><option v-for="p in providers" :key="p">{{ p }}</option></select></label>
          <div class="row"><button class="main">Save</button><button type="button" @click="edit.on = false">Cancel</button></div></form>
        <div class="tabs" role="tablist"><button v-for="[k, w] in [...(page.run ? [['time', 'Timeline']] : []), ['about', 'Brief'], ['diff', 'Diff'], ['messages', 'Messages'], ['screens', 'Screens'], ['checks', 'Checks'], ['review', 'Review']]" :key="k" role="tab" :aria-selected="tab === k" @click="tab = k">{{ w }}</button></div>
        <Timeline v-if="tab === 'time' && page.run" :run="page.run" :about="page.run.end === 'Live' ? 'from start to live' : 'since it could start'" />
        <div v-if="tab === 'about'" class="two"><Said :text="page.brief" :to="page.id" /><section><h3>Files it may change</h3><ul><li v-for="f in page.files" :key="f" class="mono"><Go v-if="!f.includes('*')" :to="{ kind: 'doc', id: f }">{{ f }}</Go><template v-else>{{ f }}</template></li></ul><h3>Checks</h3><ul><li v-for="c in page.checks" :key="c" class="mono">{{ c }}</li></ul>
          <template v-if="page.source"><h3>It finishes</h3><p><Go :to="{ kind: 'item', id: page.source }">{{ page.source.slice(page.source.indexOf(":") + 1) }}</Go></p></template>
          <template v-if="page.needs.length"><h3>Needs first</h3><ul><li v-for="n in page.needs" :key="n"><Go :to="{ kind: 'task', id: n }">{{ hub.title(n) }}</Go></li></ul></template></section></div>
        <section v-if="tab === 'messages'"><p v-if="!page.messages.length" class="empty">No messages.</p><ul class="list"><li v-for="m in page.messages" :key="m.id"><strong>{{ m.sender }} to {{ m.recipient }}</strong><span class="mute">{{ m.kind }}</span><Said :text="m.body" :to="page.id" /></li></ul></section>
        <section v-if="tab === 'checks'"><p v-if="!page.results.length" class="empty">No check has run yet.</p><details v-for="r in page.results" :key="r.command + r.at" :open="!r.ok"><summary><Tag :state="r.ok ? 'done' : 'failed'" /> <span class="mono">{{ r.command }}</span> <span class="mute">{{ (r.ms / 1000).toFixed(1) }} s, {{ clock(r.at) }}</span></summary><pre>{{ r.output }}</pre></details></section>
        <section v-if="tab === 'screens'"><p v-if="!page.looks.length" class="empty">The agent has taken no pictures.</p>
          <div v-for="[n, shots] in Map.groupBy(page.looks, (l) => l.look)" :key="n" class="list"><h3>Version {{ n }} <span class="mute" style="font-weight:400">{{ clock(shots[0].at) }}</span></h3>
            <div class="shots"><figure v-for="l in shots" :key="l.id"><Go :to="{ kind: 'look', id: String(l.id) }"><img :src="'/api/look?id=' + l.id" :alt="l.path + ' at ' + l.size" loading="lazy" /></Go><figcaption><p>{{ l.path }}, {{ l.size }}</p><DrawOn :on="'/api/look?id=' + l.id" :to="page.id" /><p v-for="p in [...l.blocks, ...l.problems]" :key="p" class="mute">{{ p }}</p></figcaption></figure></div></div></section>
        <section v-if="tab === 'review'"><p v-if="!page.findings.length" class="empty">No findings.</p><ul class="list"><li v-for="f in page.findings" :key="f.id">
          <strong>{{ FOUND[f.state] }}</strong><Go class="mono" :to="{ kind: 'doc', id: f.file + ':' + f.line }">{{ f.file }}:{{ f.line }}</Go><p class="said">{{ f.problem }}</p><p class="said mute">{{ f.harm }}</p>
          <p v-if="f.before === 'passes'" class="said">On the code from before this change its proof passed, in one run, and on the change it failed in two. Unless that was chance, the change made the difference, by a fault or because it was meant to.</p><p v-if="f.answer" class="said">The agent answered: {{ f.answer }}</p><p v-if="f.verdict" class="said">{{ f.verdict }}</p><span class="mute">{{ f.reviewer }}{{ f.shadow ? ", trial only, does not block" : "" }}</span></li></ul></section>
      </template>
      <section v-if="diff && tab === 'diff'"><p v-if="diff.live" class="mute">The agent is still working. This is its change so far.</p><DiffView :files="diff.files" can-comment :comment="comment" /></section>`,
};

/** What a popup page reads once, from an address, and shows when it has it. */
const reading = (address) => {
  const got = shallowRef(null), wrong = ref("");
  ask(address).then((x) => (got.value = x), (error) => (wrong.value = error.message));
  return { got, wrong };
};

const BatchPage = {
  components: { Act, DiffView, Go, Timeline },
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), id = props.link.id, run = shallowRef(null), diff = shallowRef(null), wrong = ref(""), tab = ref(props.link.tab ?? "time");
    const read = async () => {
      wrong.value = "";
      try {
        run.value = await ask(`/api/batch?id=${encodeURIComponent(id)}`);
        if (tab.value === "diff" && !diff.value) diff.value = await ask(`/api/diff?batch=${encodeURIComponent(id)}`);
      } catch (error) {
        wrong.value = error.message;
      }
    };
    watch([hub.state, tab], read, { immediate: true });
    return { hub, run, diff, wrong, tab, BATCH, row: computed(() => hub.state.value.batches.find((b) => String(b.id) === id)) };
  },
  template: `<p v-if="wrong" class="said mute" role="status">{{ wrong }}</p><p v-if="!run && !wrong" class="empty">Reading…</p><template v-if="run">
      <div class="row apart"><div class="tabs" role="tablist"><button v-for="[k, w] in [['time', 'Timeline'], ['changes', 'Changes'], ['diff', 'Diff']]" :key="k" role="tab" :aria-selected="tab === k" @click="tab = k">{{ w }}</button></div><div class="row"><Act v-if="row && !['done', 'split', 'failed'].includes(row.state)" label="Stop this run" tool="stop_run" :args="{ batch: row.id }" /><Act v-if="row?.state === 'failed' && row.head && row.note.startsWith('deploying')" label="Skip the deploy" tool="skip_deploy" :args="{ batch: row.id }" /><Act v-if="row?.state === 'done' && row.head && run.live" label="Roll back" undo tool="roll_back" :args="{ batch: row.id }" needs="why" /></div></div>
      <p v-if="row"><strong>{{ BATCH[row.state] }}</strong></p><p v-if="row?.note" class="said">{{ row.note }}</p>
      <Timeline v-if="tab === 'time'" :run="run" :about="run.end ? run.live + ' of ' + run.of + (run.of === 1 ? ' change live' : ' changes live') : run.of + (run.of === 1 ? ' change' : ' changes')" :names="{ check: 'Testing' }" />
      <ul v-if="tab === 'changes'" class="lines"><li v-for="c in run.changes" :key="c.task"><Go :to="{ kind: 'task', id: c.task }">{{ c.title }}</Go><span v-if="c.back" class="mute"> Sent back</span></li></ul>
      <DiffView v-if="tab === 'diff' && diff" :files="diff.files" /></template>`,
};

const DocPage = {
  components: { Rich },
  props: ["link"],
  setup(props) {
    const [, path, line] = /^(.*?)(?::(\d+))?$/.exec(props.link.id);
    const read = reading(`/api/doc?path=${encodeURIComponent(path)}`), box = ref(null);
    watch(read.got, () => nextTick(() => box.value?.querySelector(".here")?.scrollIntoView({ block: "center" })));
    return { ...read, box, line: Number(line), isText: /\.md$/i.test(path), lines: computed(() => read.got.value.text.replace(/\n$/, "").split("\n")) };
  },
  template: `<p v-if="wrong" class="said">{{ wrong }}</p><p v-else-if="!got" class="empty">Reading…</p><div v-else ref="box"><Rich v-if="isText" :text="got.text" class="page" /><div v-else class="file"><table class="diff"><colgroup><col class="num" /><col /></colgroup><tbody><tr v-for="(l, i) in lines" :key="i" :class="{ here: i + 1 === line }"><td class="n">{{ i + 1 }}</td><td>{{ l }}</td></tr></tbody></table></div></div>`,
};

/** Where the work on an open item stands, in words. */
const STANDS = { ready: "It can start now.", waits: "It waits for other work.", aside: "It is put off for later.", begun: "Somebody started it outside Hamlet.", going: "Hamlet is building it.", stuck: "It needs help, and Hamlet is on it.", built: "It is built, and on its way to go live." };
/** Why it is in its part of the app. */
const BY = { owner: "You put it there.", epic: "It is there because its epic is.", words: "That is a guess from its title.", text: "That is a guess from its text." };
const called = (at) => at.split("/").join(", ");

/** Something in the tracker, such as an issue: what it asks for, as with a task, and beside that where it stands, what it belongs to and what can be done with it. */
const ItemPage = {
  components: { DiffView, Due, Go, Rich },
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), named = inject("named"), [source, ...rest] = props.link.id.split(":"), id = rest.join(":"), tab = ref("about"), at = shallowRef(null), to = ref(""), busy = ref(false);
    const { got, wrong } = reading(`/api/item?${new URLSearchParams({ source, id })}`);
    watch(got, () => (named.value = got.value.title));
    // What the board knows of it comes after its words, since the whole tracker may have to be read for that. Of a pull request it knows nothing.
    const where = () => ask(`/api/map/item?${new URLSearchParams({ id })}`).then((x) => (at.value = x), (error) => console.error("where it stands:", error));
    if (source !== "pull") where();
    watch(to, async (part) => {
      if (!part) return;
      busy.value = true;
      if (await hub.act("place_items", { items: [at.value.id], ...(part === " " ? {} : { part }) })) hub.say(part === " " ? "It is sorted by what it says again" : `It is in ${called(part)} now`), (hub.sorted.value += 1), await where();
      [to.value, busy.value] = ["", false];
    });
    const areas = computed(() => areasNow(hub)), own = computed(() => areas.value?.findIndex((a) => a.items.join(" ") === at.value?.id) ?? -1);
    const acts = ref(null);
    const put = async (place) => {
      // It may be in a part or an epic that is up next too.
      const back = async () => (await where(), areas.value[at.value.next] ? `It has no place of its own now, but “${areas.value[at.value.next].name}” in Up next still holds it` : "It is back in Later");
      // The button that was pressed may be there no more.
      const goOn = async () => (await nextTick(), acts.value?.contains(document.activeElement) || acts.value?.querySelector("button:last-child")?.focus());
      const done = setAreas(hub, putIn(areas.value, at.value.id, place, at.value.title), place === 0 ? "It is first in Up next" : place < 0 ? back : "It is in Up next");
      await goOn();
      if ((await done) && place >= 0) await where();
      await goOn();
    };
    /** Something that is open and has parts has no standing itself. All of it can be put in order like an issue. */
    const whole = computed(() => at.value !== null && at.value.stands === null && !["closed", "deferred"].includes(at.value.status));
    const stands = computed(() => (at.value.stands === "stuck" && hub.state.value.needs.some((n) => n.task === at.value.task) ? "It needs you. Today says what for." : at.value.stands ? STANDS[at.value.stands] : at.value.status === "closed" ? "It is finished." : at.value.status === "deferred" ? STANDS.aside : "It is open. What is left to do is in its parts."));
    return { hub, got, wrong, tab, at, to, busy, areas, own, put, acts, stands, BY, called, source, tabs: computed(() => [["about", "Brief"], ...(got.value?.files ? [["diff", "Diff"]] : [])]), orders: computed(() => areas.value !== null && (whole.value || ["ready", "waits"].includes(at.value?.stands))), on: (id) => ({ kind: "item", id: `${source}:${id}` }) };
  },
  template: `<p v-if="wrong" class="said">{{ wrong }}</p><p v-else-if="!got" class="empty">Reading…</p><template v-else>
      <div class="row apart"><p class="mute">{{ got.id }}, {{ got.note }}<template v-if="got.url"> · <a :href="got.url" target="_blank" rel="noopener">Open it on GitHub</a></template></p>
        <div v-if="orders" ref="acts" class="row"><button v-if="own !== 0" @click="put(0)">Do first</button><button v-if="own < 0 && at.next === null" @click="put(Infinity)">Add to Up next</button><button v-if="own >= 0" @click="put(-1)">Back to Later</button></div></div>
      <div class="tabs" role="tablist"><button v-for="[k, w] in tabs" :key="k" role="tab" :aria-selected="tab === k" @click="tab = k">{{ w }}</button></div>
      <DiffView v-if="tab === 'diff'" :files="got.files" />
      <div v-else :class="{ two: at }"><Rich v-if="got.body" :text="got.body" class="page" /><p v-else class="empty">Nothing is written in it.</p>
        <section v-if="at"><h3>Where it stands</h3><p>{{ stands }}{{ !orders ? "" : own >= 0 ? " It is number " + (own + 1) + " in Up next." : areas[at.next] ? " It is in “" + areas[at.next].name + "”, number " + (at.next + 1) + " in Up next." : "" }}</p><Due v-if="own >= 0" :id="at.id" /><p v-if="at.task">In Hamlet: <Go :to="{ kind: 'task', id: at.task }">{{ hub.title(at.task) }}</Go></p>
          <template v-if="at.waits.length"><h3>Needs first</h3><ul><li v-for="w in at.waits" :key="w.id"><Go :to="on(w.id)">{{ w.title }}</Go></li></ul></template>
          <template v-if="at.epic"><h3>Epic</h3><p><Go :to="on(at.epic.id)">{{ at.epic.title }}</Go></p></template>
          <template v-if="at.parts.length"><h3>Part of the app</h3><p>{{ at.at ? called(at.at) + "." : "It is not sorted yet." }} {{ at.at ? BY[at.by] ?? "" : "" }}</p><p v-if="at.also.length" class="mute">It also touches {{ at.also.slice(0, 3).map((a) => a.split("/").at(-1)).join(", ") }}.</p>
            <label class="put"><span class="mute">Put it in another part</span><select v-model="to" :disabled="busy"><option value="" disabled>{{ busy ? "Moving…" : "Choose a part" }}</option><optgroup v-for="p in at.parts" :key="p.at" :label="p.name"><option :value="p.at">{{ p.parts.length ? p.name + " in general" : p.name }}</option><option v-for="s in p.parts" :key="s.at" :value="s.at">{{ s.name }}</option></optgroup><option v-if="at.by === 'owner'" value=" ">Where its own words put it</option></select></label></template></section></div></template>`,
};

/** A picture, or an attached file. A file that is no picture opens in a frame of its own, where it can run nothing. */
const FilePage = {
  components: { DrawOn },
  props: ["link"],
  setup(props) {
    const look = props.link.kind === "look", src = `/api/${look ? "look" : "file"}?id=${encodeURIComponent(props.link.id)}`, picture = ref(look ? true : null);
    if (!look) fetch(src, { method: "GET" }).then((r) => (picture.value = r.headers.get("content-type").startsWith("image/")), () => (picture.value = false));
    return { src, picture };
  },
  template: `<template v-if="picture"><div class="row"><DrawOn :on="src" to="chat" /></div><img class="full" :src="src" alt="" /></template><iframe v-else-if="picture === false" class="full" :src="src" title="The file"></iframe>`,
};

/** The chat as it was around one line. */
const LinePage = {
  components: { Lines },
  props: ["link"],
  setup(props) {
    const read = reading(`/api/chat?around=${encodeURIComponent(props.link.id)}`), box = ref(null);
    watch(read.got, () => nextTick(() => box.value?.querySelector(".here")?.scrollIntoView({ block: "center" })));
    return { ...read, box, here: Number(props.link.id) };
  },
  template: `<p v-if="wrong" class="said">{{ wrong }}</p><p v-else-if="!got" class="empty">Reading…</p><div v-else ref="box" class="talk"><Lines :lines="got.lines" :here="here" /></div>`,
};

/** What a headless session is saying and doing, as it happens. */
const SessionPage = {
  components: { Go, Rich, SessionRow },
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), got = shallowRef(null), wrong = ref(""), end = ref(null);
    const task = props.link.id.split("#")[0];
    let low = true;
    const read = () => ask(`/api/session?ref=${encodeURIComponent(props.link.id)}`).then((x) => {
      const box = end.value?.closest("dialog");
      low = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
      got.value = x;
      if (low) nextTick(() => end.value?.scrollIntoView({ block: "end" }));
    }, (error) => (wrong.value = error.message));
    watch(hub.state, read, { immediate: true });
    const WORDS = { "handoff.made": "Handed over to a fresh session", "session.closed": "Closed" };
    return { hub, got, wrong, end, task, known: computed(() => hub.state.value.tasks.some((t) => t.id === task)), clock, WORDS };
  },
  template: `<p v-if="wrong" class="said">{{ wrong }}</p><template v-if="got"><p v-if="known">Task: <Go :to="{ kind: 'task', id: task }">{{ hub.title(task) }}</Go></p>
      <ul v-if="got.live.length" class="lines"><SessionRow v-for="p in got.live" :key="p.pid" :p="p" /></ul><p v-else class="mute">This session has ended.</p>
      <p v-if="!got.lines.length" class="empty">It has said nothing yet. Tests and dev servers show what they print under their task's Checks.</p>
      <ul class="feed"><li v-for="l in got.lines" :key="l.seq"><span class="mute">{{ clock(l.at) }}</span><Rich v-if="l.type === 'worker.said'" :text="l.text" /><code v-else-if="l.type === 'worker.used'">{{ l.text }}</code><strong v-else>{{ WORDS[l.type] }}</strong></li></ul><span ref="end"></span></template>`,
};

const PAGES = { session: SessionPage, line: LinePage,  task: TaskPage, batch: BatchPage, doc: DocPage, item: ItemPage, file: FilePage, look: FilePage, series: SeriesPage };
export const canOpen = (kind) => Object.hasOwn(PAGES, kind);

export const Popup = {
  // `side`: on a wide Work screen it stands on that side and what is under the other can be pressed still, such as the next change to read.
  props: ["links", "side"],
  setup(props) {
    const outer = inject("hub"), box = ref(null), named = ref("");
    // A link in here leads on from here, with a way back. One beside it opens in its place.
    const hub = { ...outer, open: outer.follow, openTask: (id, tab) => outer.follow({ kind: "task", id, tab }), openBatch: (id, tab) => outer.follow({ kind: "batch", id: String(id), tab }) };
    provide("hub", hub);
    const link = computed(() => props.links.at(-1));
    // What something in the tracker is called is known once it was read.
    watch(() => link.value.kind + link.value.id, () => (named.value = ""), { flush: "sync" }), provide("named", named);
    const title = computed(() => {
      const { kind, id, label } = link.value;
      return { task: () => hub.title(id), batch: () => `Batch ${id}`, look: () => "Picture", line: () => "Chat", session: () => `Session: ${id}`, file: () => label ?? "Attached file", item: () => named.value || id.slice(id.indexOf(":") + 1) }[kind]?.() ?? id;
    });
    // The browser closes only what is over the whole page by itself. What is open over this one goes first, and a card in the hand is let go.
    const key = (e) => { if (e.key === "Escape" && props.side && !e.defaultPrevented && !document.querySelector("dialog:modal, .b-ghost")) box.value.close(); };
    onMounted(() => (props.side ? box.value.show() : box.value.showModal(), addEventListener("keydown", key))), onUnmounted(() => removeEventListener("keydown", key));
    watch(link, async () => { box.value.scrollTo(0, 0); await nextTick(); if (props.side) box.value.querySelector("#popup-title")?.focus({ preventScroll: true }); });
    return { hub, box, link, title, hrefOf, page: computed(() => PAGES[link.value.kind]), outside: (e) => !props.side && e.target === box.value && box.value.close() };
  },
  template: `<dialog ref="box" class="popup" :class="side && ['beside', side]" @close="hub.shut()" @click="outside" aria-labelledby="popup-title"><div class="inside" :data-reply="link.kind === 'task' ? link.id : 'chat'">
      <div class="head"><h2 id="popup-title" tabindex="-1" autofocus>{{ title }}</h2><div class="row"><button v-if="links.length > 1" @click="hub.back()">Back</button><a class="button" :href="hrefOf(link)" target="_blank" rel="noopener">Open in a tab</a><button @click="box.close()">Close</button></div></div>
      <component :is="page" :key="link.kind + link.id" :link="link" /></div></dialog>`,
};
