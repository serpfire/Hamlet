// The popup: almost the whole screen, over whatever was open. Each kind of link has one page in it, and a link followed
// inside the popup opens in its place, with Back to where it came from.
import { computed, inject, nextTick, onMounted, reactive, ref, shallowRef, watch } from "/vue.js";
import { DiffView } from "/diff.js";
import { DrawOn } from "/drawing.js";
import { Go, hrefOf, Rich } from "/links.js";
import { Act, ask, clock, FOUND, long, Preview, SessionRow, short, Tag, When } from "/parts.js";
import { SeriesPage } from "/series.js";
import { shown } from "/standing.js";
import { Timeline } from "/timeline.js";
import { Undo } from "/undo.js";
import { Lines, Said } from "/write.js";

const TaskPage = {
  components: { Act, DiffView, DrawOn, Go, Preview, Said, Tag, Timeline, Undo, When },
  props: ["link"],
  setup(props) {
    const hub = inject("hub"), page = shallowRef(null), diff = shallowRef(null), wrong = ref("");
    const edit = reactive({ on: false, title: "", brief: "", deps: "", files: "", checks: "", provider: "" });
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
    return { wanted, FOUND, Map, hub, page, diff, wrong, tab, edit, startEdit, save, comment, row, clock, show: computed(() => row.value && shown(row.value, hub.state.value)),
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
          <button v-if="['open', 'failed'].includes(page.state)" @click="startEdit">Change the task</button><Act v-if="['open', 'failed'].includes(page.state) && !wanted" label="Drop it" tool="drop_task" :args="{ task: page.id }" />
          <Act v-if="row?.car === 'held'" label="Approve and land" tool="release_change" :args="{ task: page.id }" main /><Act v-if="page.state === 'done' && row?.car" label="Send back" tool="send_back" :args="{ task: page.id }" needs="words" /><Undo v-if="row?.car === 'landed'" :task="page.id" />
        </div></div>
        <When v-if="['queued', 'batched'].includes(row?.car)" :task="page.id" /><p v-else-if="why" class="said">{{ why }}</p>
        <form v-if="edit.on" class="card" @submit.prevent="save">
          <label>Title<input v-model="edit.title" /></label><label>Brief<textarea v-model="edit.brief"></textarea></label><label>Needs these tasks first, one a line<textarea v-model="edit.deps"></textarea></label>
          <label>Files it may change<textarea v-model="edit.files"></textarea></label><label>Checks<textarea v-model="edit.checks"></textarea></label>
          <label>Model<select v-model="edit.provider"><option value="">As the harness chooses</option><option v-for="p in providers" :key="p">{{ p }}</option></select></label>
          <div class="row"><button class="main">Save</button><button type="button" @click="edit.on = false">Cancel</button></div></form>
        <div class="tabs" role="tablist"><button v-for="[k, w] in [...(page.run ? [['time', 'Timeline']] : []), ['about', 'Brief'], ['diff', 'Diff'], ['messages', 'Messages'], ['screens', 'Screens'], ['checks', 'Checks'], ['review', 'Review']]" :key="k" role="tab" :aria-selected="tab === k" @click="tab = k">{{ w }}</button></div>
        <Timeline v-if="tab === 'time' && page.run" :run="page.run" :about="page.run.end === 'Live' ? 'from start to live' : 'since it could start'" />
        <div v-if="tab === 'about'" class="two"><Said :text="page.brief" :to="page.id" /><section><h3>Files it may change</h3><ul><li v-for="f in page.files" :key="f" class="mono"><Go v-if="!f.includes('*')" :to="{ kind: 'doc', id: f }">{{ f }}</Go><template v-else>{{ f }}</template></li></ul><h3>Checks</h3><ul><li v-for="c in page.checks" :key="c" class="mono">{{ c }}</li></ul>
          <template v-if="page.needs.length"><h3>Needs first</h3><ul><li v-for="n in page.needs" :key="n"><Go :to="{ kind: 'task', id: n }">{{ hub.title(n) }}</Go></li></ul></template></section></div>
        <section v-if="tab === 'messages'"><p v-if="!page.messages.length" class="empty">No messages.</p><ul class="list"><li v-for="m in page.messages" :key="m.id"><strong>{{ m.sender }} to {{ m.recipient }}</strong><span class="mute">{{ m.kind }}</span><Said :text="m.body" :to="page.id" /></li></ul></section>
        <section v-if="tab === 'checks'"><p v-if="!page.results.length" class="empty">No check has run yet.</p><details v-for="r in page.results" :key="r.command + r.at" :open="!r.ok"><summary><Tag :state="r.ok ? 'done' : 'failed'" /> <span class="mono">{{ r.command }}</span> <span class="mute">{{ (r.ms / 1000).toFixed(1) }} s, {{ clock(r.at) }}</span></summary><pre>{{ r.output }}</pre></details></section>
        <section v-if="tab === 'screens'"><p v-if="!page.looks.length" class="empty">The agent has taken no pictures.</p>
          <div v-for="[n, shots] in Map.groupBy(page.looks, (l) => l.look)" :key="n" class="list"><h3>Version {{ n }} <span class="mute" style="font-weight:400">{{ clock(shots[0].at) }}</span></h3>
            <div class="shots"><figure v-for="l in shots" :key="l.id"><Go :to="{ kind: 'look', id: String(l.id) }"><img :src="'/api/look?id=' + l.id" :alt="l.path + ' at ' + l.size" loading="lazy" /></Go><figcaption><p>{{ l.path }}, {{ l.size }}</p><DrawOn :on="'/api/look?id=' + l.id" :to="page.id" /><p v-for="p in [...l.blocks, ...l.problems]" :key="p" class="mute">{{ p }}</p></figcaption></figure></div></div></section>
        <section v-if="tab === 'review'"><p v-if="!page.findings.length" class="empty">No findings.</p><ul class="list"><li v-for="f in page.findings" :key="f.id">
          <strong>{{ FOUND[f.state] }}</strong><Go class="mono" :to="{ kind: 'doc', id: f.file + ':' + f.line }">{{ f.file }}:{{ f.line }}</Go><p class="said">{{ f.problem }}</p><p class="said mute">{{ f.harm }}</p>
          <p v-if="f.answer" class="said">The agent answered: {{ f.answer }}</p><p v-if="f.verdict" class="said">{{ f.verdict }}</p><span class="mute">{{ f.reviewer }}{{ f.shadow ? ", trial only, does not block" : "" }}</span></li></ul></section>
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
    return { hub, run, diff, wrong, tab, row: computed(() => hub.state.value.batches.find((b) => String(b.id) === id)) };
  },
  template: `<p v-if="wrong" class="said mute" role="status">{{ wrong }}</p><p v-if="!run && !wrong" class="empty">Reading…</p><template v-if="run">
      <div class="row apart"><div class="tabs" role="tablist"><button v-for="[k, w] in [['time', 'Timeline'], ['changes', 'Changes'], ['diff', 'Diff']]" :key="k" role="tab" :aria-selected="tab === k" @click="tab = k">{{ w }}</button></div><Act v-if="row?.state === 'done' && row.head && run.live" label="Roll back" undo tool="roll_back" :args="{ batch: row.id }" needs="why" /></div>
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

const ItemPage = {
  components: { DiffView, Rich },
  props: ["link"],
  setup(props) {
    const [source, ...id] = props.link.id.split(":");
    return reading(`/api/item?${new URLSearchParams({ source, id: id.join(":") })}`);
  },
  template: `<p v-if="wrong" class="said">{{ wrong }}</p><p v-else-if="!got" class="empty">Reading…</p><template v-else><p class="mute">{{ got.id }}, {{ got.note }}<template v-if="got.url"> · <a :href="got.url" target="_blank" rel="noopener">Open it on GitHub</a></template></p><h1>{{ got.title }}</h1><Rich v-if="got.body" :text="got.body" class="page" /><section v-if="got.files"><h2>What it changes</h2><DiffView :files="got.files" /></section></template>`,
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
  props: ["links"],
  setup(props) {
    const hub = inject("hub"), box = ref(null);
    const link = computed(() => props.links.at(-1));
    const title = computed(() => {
      const { kind, id, label } = link.value;
      return { task: () => hub.title(id), batch: () => `Batch ${id}`, look: () => "Picture", line: () => "Chat", session: () => `Session: ${id}`, file: () => label ?? "Attached file", item: () => id.slice(id.indexOf(":") + 1) }[kind]?.() ?? id;
    });
    onMounted(() => box.value.showModal());
    watch(link, () => box.value.scrollTo(0, 0));
    return { hub, box, link, title, hrefOf, page: computed(() => PAGES[link.value.kind]), outside: (e) => e.target === box.value && box.value.close() };
  },
  template: `<dialog ref="box" class="popup" @close="hub.shut()" @click="outside" aria-labelledby="popup-title"><div class="inside" :data-reply="link.kind === 'task' ? link.id : 'chat'">
      <div class="head"><h2 id="popup-title" tabindex="-1" autofocus>{{ title }}</h2><div class="row"><button v-if="links.length > 1" @click="hub.back()">Back</button><a class="button" :href="hrefOf(link)" target="_blank" rel="noopener">Open in a tab</a><button @click="box.close()">Close</button></div></div>
      <component :is="page" :key="link.kind + link.id" :link="link" /></div></dialog>`,
};
