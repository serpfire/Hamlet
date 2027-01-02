// The board of the Work screen: all work on the app, by where it stands. Up next is the list of the owner's areas, so a card that
// is put there is what Hamlet takes first, and Later is opened beside it with a button. A square is one issue, so that a pile
// shows how much there is. The Time view is made of the same data, so it is drawn here too.
import { computed, inject, nextTick, onBeforeUnmount, onMounted, onUnmounted, provide, reactive, ref, shallowReactive, shallowRef, watch } from "/vue.js";
import { areasNow, due, Goes, putIn, setAreas, some } from "/areas.js";
import { step as doingNow } from "/hands.js";
import { Leg, landingOf, Loose, Pause } from "/landing.js";
import { Go } from "/links.js";
import { agents, now as clock } from "/now.js";
import { ago, ask, BATCH, word } from "/parts.js";
import { Times } from "/times.js";
import { Composer } from "/write.js";

/** How often it is read again while the page is looked at. What Hamlet itself does with a task is told by the page's own state, and read at once. */
const AGAIN_MS = 120_000;
/** As in order.ts: how an area names a part of the app, and what leaves the smaller parts of it out. */
const PART = "part:", ALONE = "/-", EPIC = "epic:", BEFORE = "before:";
const partOf = (id) => (id.startsWith(PART) ? id.slice(PART.length) : null), base = (at) => (at.endsWith(ALONE) ? at.slice(0, -ALONE.length) : at);
const holds = (part, at) => (part.endsWith(ALONE) ? at === base(part) : at === part || at.startsWith(`${part}/`));
const calledPart = (at) => (at === "" ? "Not sorted" : at.endsWith(ALONE) ? `${base(at)} in general` : at.split("/").at(-1));
const keyOf = (area) => area.items.join(" "), many = (n) => n.toLocaleString("en-US");
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const MOVES = { duration: 260, easing: "cubic-bezier(.3, .7, .2, 1)" };

/** Where the work on a task stands, what the owner has to look at first. Every state has one dot and its words. */
const ORDER = ["yours", "stuck", "asks", "going", "built"];
const SAYS = { stuck: "Stopped, and Hamlet is on it", asks: "Waiting for another agent" };
/** How long a press on a button, or one more on a card that has just opened, still belongs to the one before it, whatever has come under it. And how long it goes on with the card that an arrow moved. */
const SETTLES_MS = 400, SAME_MS = 1500;
/** What the page shows, what was open in it and how far down it was, for whoever goes to another page and comes back. */
const kept = { view: shallowRef(null), near: shallowReactive({}), opened: reactive(new Set()), needs: new Map(), y: 0, later: ref(false), swarm: ref(""), stage: ref("next"), by: ref(localStorage.getItem("hamlet.work.by") === "epic" ? "epic" : "part") };
/** Whether the board can show its work by epic: no tracker, no epics, and one swarm alone is not split up. */
const hasEpics = computed(() => Boolean(kept.view.value?.epics?.length));
/** What the cards of the board stand for. */
export const GroupBy = {
  setup() {
    const s = inject("hub").state, pick = (by) => { kept.by.value = by, localStorage.setItem("hamlet.work.by", by); };
    return { by: kept.by, pick, WAYS: [["part", "Part of the app"], ["epic", "Epic"]], shows: computed(() => hasEpics.value && !s.value.swarms.some((w) => w.id === kept.swarm.value && !w.hidden && w.state !== "done")) };
  },
  template: `<div v-if="shows" class="w-by"><span id="w-by">Group by</span><div class="w-views" role="group" aria-labelledby="w-by"><button v-for="[k, name] in WAYS" :key="k" type="button" :aria-pressed="by === k" @click="pick(k)">{{ name }}</button></div></div>`,
};
/** The parts of the app that a piece of work in hand touches, by what the board read last. */
export const touchedBy = (task) => [...new Set(kept.view.value?.live.find((l) => l.task === task)?.touches.map((a) => a.split("/")[0]) ?? [])];

/** As many squares as there are issues, or of very many one for every ten, so that no pile runs off the page. Those that wait for other work are empty. */
const ROW = 25, STEP = 12;
const Squares = {
  props: { n: Number, waits: { type: Number, default: 0 }, look: String, per: Number },
  setup(props) {
    const board = inject("board");
    return { drawn: computed(() => {
      const of = props.per ?? board.unit.value, all = Math.max(1, Math.round(props.n / of)), empty = Math.min(all, Math.round(props.waits / of)), at = (i) => [(i % ROW) * STEP, Math.floor(i / ROW) * STEP];
      return { box: `0 0 ${ROW * STEP - 3} ${Math.ceil(all / ROW) * STEP - 3}`, full: Array.from({ length: all - empty }, (_, i) => `M${at(i).join(" ")}h9v9h-9z`).join(""), empty: Array.from({ length: empty }, (_, i) => { const [x, y] = at(all - empty + i); return `M${x + 1} ${y + 1}h7v7h-7z`; }).join("") };
    }) };
  },
  template: `<svg class="b-squares" :class="look" :viewBox="drawn.box" aria-hidden="true"><path :d="drawn.full" /><path v-if="drawn.empty" class="b-waits" :d="drawn.empty" /></svg>`,
};

/** The first of a long list, and the rest when somebody asks for it. */
const Some = {
  props: { all: Array, most: Number, by: Function },
  setup(props) {
    const open = ref(false);
    // Whoever reads on from here begins with the first of those that came.
    const turn = async (e) => { const last = e.currentTarget.previousElementSibling; open.value = !open.value; await nextTick(); if (open.value) last?.nextElementSibling?.querySelector("button, a")?.focus({ preventScroll: true }); };
    return { open, turn, shown: computed(() => (open.value ? props.all : props.all.slice(0, props.most))) };
  },
  template: `<slot v-for="x in shown" :key="by(x)" :x="x" /><button v-if="all.length > most" class="b-more" :aria-expanded="open" @click.stop="turn">{{ open ? "Show fewer" : "Show all " + all.length }}</button>`,
};

/** A card that opens where it stands. `id` is what it is called in the list of what is up next, for one that can be put there. With `issue` it is one issue, and opens its popup. */
const Card = {
  components: { Squares },
  props: { k: String, name: String, id: String, n: Number, waits: Number, look: String, place: Number, need: String, issue: Object, per: Number },
  setup(props) {
    const board = inject("board"), box = ref(null), level = inject("level", 3);
    provide("level", Math.min(level + 1, 6));
    // The second press of two does not close what the first has opened, and does not fall on the button that has come under it.
    return { board, box, many, level, open: computed(() => board.opened.has(props.k)), turn: (e) => e.detail > 1 || (props.issue ? board.pop(props.issue) : (board.settle(e), board.toggle(props.k, box.value, props.need))) };
  },
  template: `<article ref="box" class="board-card" :class="{ 'b-opened': open, 'b-away': id && board.held.value === id, 'b-lit': board.lit.value === k }" :data-k="k" :data-id="id" @pointerdown="id && board.grab($event, id, name)">
      <div class="b-head-of" @click="turn"><div class="b-line"><span v-if="place" class="b-place">{{ place }}</span><component :is="'h' + level" class="b-name"><button type="button" :aria-expanded="issue ? null : open" :aria-haspopup="issue ? 'dialog' : null" @click.stop="turn">{{ name }}</button></component><strong v-if="n !== undefined">{{ many(n) }}</strong><span v-if="n !== undefined" class="unseen">{{ n === 1 ? "issue" : "issues" }}{{ waits ? ", " + waits + (waits === 1 ? " waits" : " wait") + " for other work" : "" }}</span><span v-if="!issue" class="b-go" aria-hidden="true">›</span></div>
        <slot name="about" /><Squares v-if="n && !open" :n="n" :waits="waits" :look="look" :per="per" /><slot name="time" /></div>
      <div v-if="$slots.do" class="b-do"><slot name="do" /></div><p v-if="board.reading.value === k" class="mute">Reading…</p><div v-if="open" class="b-inside"><slot /></div></article>`,
};

/** One issue as a line. A press opens its popup, as everywhere else, on what it asks for. */
const Issue = {
  components: { Go },
  props: { i: Object },
  setup: () => ({ board: inject("board"), ago }),
  template: `<article class="board-issue" :class="{ 'b-away': board.held.value === i.id }" :data-id="i.id" @pointerdown="board.orders.value && (i.stands === 'ready' || i.stands === 'waits') && board.grab($event, i.id, i.title)">
      <div class="b-line"><i class="b-sq" :class="i.closed ? 'b-good' : 'b-' + i.stands"></i><p class="b-name"><Go :to="board.to(i)" tab="about">{{ i.title }}</Go></p><span v-if="i.stands === 'waits'" class="unseen">It waits for other work.</span></div><p v-if="i.closed" class="mute">{{ ago(i.closed) }}</p></article>`,
};

/** What is in a part or an epic, as far as its column counts it: its smaller parts as cards, and at the last its issues. */
const Inside = {
  name: "Inside",
  components: { Issue, Card, Some },
  props: { k: String, c: Object, col: Object },
  setup(props) {
    const board = inject("board"), need = computed(() => needIn(props.c, props.col)), got = computed(() => (need.value === null ? null : board.near[need.value]));
    const kids = computed(() => (!props.c.parts?.length ? got.value?.parts ?? [] : need.value === null ? [...props.c.parts, alone(props.c)] : []).map((c) => { const [ready, waits] = props.col.count(c); return { c, n: ready + waits, waits }; }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n));
    // What a card needs may become another while it is open, when Hamlet changes the list of parts.
    watch(need, (n) => n !== null && board.want(props.k, n), { immediate: true });
    return { board, got, kids, needOf, issues: computed(() => (got.value?.open ? props.col.issues(got.value) : [])), SHOWN: 12 };
  },
  template: `<Card v-for="x in kids" :key="x.c.at" :k="k + '|' + x.c.at" :name="x.c.name" :n="x.n" :waits="x.waits" :look="col.look" :need="needOf(x.c)" :id="(col.adds || col.next) && board.orders.value ? board.idOf(x.c) : undefined">
        <template v-if="col.adds && board.orders.value" #do><button type="button" :aria-label="'Add to Up next: ' + x.c.name" @click="board.put(board.idOf(x.c), Infinity, x.c.name, $event)">Add to Up next</button></template><template v-else-if="col.next && board.orders.value && board.idOf(x.c)" #do><button type="button" :aria-label="'Do first: ' + x.c.name" @click="board.put(board.idOf(x.c), 0, x.c.name, $event)">Do first</button></template><Inside :k="k + '|' + x.c.at" :c="x.c" :col="col" /></Card>
      <p v-if="got?.wrong" class="said">It could not be read: {{ got.wrong }}</p>
      <Some v-slot="{ x }" :all="issues" :most="SHOWN" :by="(i) => i.id"><Issue :i="x" /></Some>`,
};
/** What has to be read before a card can be opened, or null when the page has it. What is in no part is asked for with no name. */
const needOf = (c) => (c.parts?.length ? null : c.at.startsWith(BEFORE) ? c.at : base(c.at));
/** The same for what a column counts of it. When that is all about the part as a whole, its issues stand in it at once, and not one card further in. */
const needIn = (c, col) => (c.parts?.every((p) => col.count(p).every((n) => n === 0)) ? base(c.at) : needOf(c));
/** What is about a part as a whole, and in none of its smaller ones. */
const alone = (p) => {
  const rest = { at: `${p.at}${ALONE}`, name: calledPart(`${p.at}${ALONE}`) }, up = new Map(p.up.map(([n, r, w]) => [n, [n, r, w]]));
  for (const x of ["ready", "waits", "aside", "lately"]) rest[x] = p.parts.reduce((n, s) => n - s[x], p[x]);
  for (const s of p.parts) for (const [n, r, w] of s.up) (up.get(n)[1] -= r), (up.get(n)[2] -= w);
  return { ...rest, up: [...up.values()] };
};

/** One that is up next: a part of the app, an epic, several issues or one. */
const Up = {
  components: { Issue, Card, Goes, Inside },
  props: { a: Object, i: Number, last: Boolean },
  setup(props) {
    const board = inject("board"), col = board.upIn(() => props.i), c = computed(() => (props.a.part === null ? { at: `${EPIC}${props.a.items.join("+")}`, name: props.a.name } : board.countOf(props.a.part)));
    const about = computed(() => (props.a.gone ? "There is no such part any more." : props.a.part?.includes("/") && !props.a.part.endsWith(ALONE) ? `Part of ${props.a.part.split("/")[0]}` : { several: some(props.a.items.length, "issue", "issues"), item: props.a.first[0] + props.a.first[1] > 0 ? `One issue, and ${props.a.first[0] + props.a.first[1]} to be done first` : "One issue" }[props.a.kind] ?? ""));
    /** One issue, unless something has to be done before it: then the card opens, and shows that and the issue. */
    const one = computed(() => (props.a.kind === "item" ? { id: props.a.items[0], title: props.a.name, stands: props.a.waits ? "waits" : "ready" } : null));
    /** An epic looked like a part of the app here, as nothing said what it is. */
    const far = computed(() => (props.a.kind === "epic" ? ["Epic", props.a.items.length === 1 && board.farOf(props.a.items[0])].filter(Boolean).join(", ") : ""));
    return { board, far, col, c, one, about, due, many, needIn, BEFORE, id: computed(() => keyOf(props.a)), late: computed(() => props.a.by && props.a.ends && props.a.ends > new Date(`${props.a.by}T23:59`).getTime()) };
  },
  template: `<Card :k="'next|' + id" :id="id" :name="a.name" :place="i + 1" :n="(a.kind === 'item' && a.n < 2) || a.n === null ? undefined : a.n" :waits="a.waits" :need="a.gone || one || !c ? null : needIn(c, col)" :issue="one && a.first[0] + a.first[1] === 0 ? one : null">
      <template #about><p v-if="about || far" class="mute">{{ about || far }}</p></template>
      <template #time><p v-if="a.n === 0 && a.above" class="mute">{{ a.kind === "item" ? "It is taken with what comes before it." : (a.above === 1 ? "Its issue is" : "Its " + many(a.above) + " issues are") + " taken with what comes before it." }}</p><p v-else-if="a.n === 0 && a.above === 0" class="mute">Nothing is left to start.</p><p v-else-if="a.day">Done by {{ a.day }}</p><p v-if="a.hand && (a.n === 0 || a.kind === 'item')" class="mute">{{ a.kind === "item" ? "It is being built." : many(a.hand) + (a.hand === 1 ? " is" : " are") + " being built." }}</p><p v-if="a.by" :class="late || due(a.by).late ? 'warn' : 'mute'">{{ due(a.by).text }}</p></template>
      <template #do><button type="button" :disabled="i === 0" :aria-label="'Move ' + a.name + ' up'" @click="board.step($event, id, -1)">↑</button><button type="button" :disabled="last" :aria-label="'Move ' + a.name + ' down'" @click="board.step($event, id, 1)">↓</button><button type="button" :aria-label="(a.gone ? 'Take it off: ' : 'Back to Later: ') + a.name" @click="board.put(id, -1, a.name, $event)">{{ a.gone ? "Take it off" : "Back to Later" }}</button></template>
      <Goes v-if="!a.gone" :id="id" /><Card v-if="a.first[0] + a.first[1]" :k="'next|' + id + '|first'" name="Has to be done first" :n="a.first[0] + a.first[1]" :waits="a.first[1]" :need="BEFORE + id"><template #about><p class="mute">{{ a.part === null ? "It waits for this." : "It is in other parts, and this one waits for it." }}</p></template><Inside :k="'next|' + id + '|first'" :c="{ at: BEFORE + id }" :col="col" /></Card>
      <Issue v-if="one" :i="one" /><Inside v-else-if="c" :k="'next|' + id" :c="c" :col="col" /></Card>`,
};

/** A task that Hamlet has in hand: one line on where it stands, and how far its step is against the usual time. */
const Task = {
  components: { Go },
  props: { l: Object },
  setup(props) {
    const board = inject("board"), stands = computed(() => board.standsOf(props.l)), hand = computed(() => agents.value?.hands.find((h) => h.task === props.l.task));
    const far = computed(() => (stands.value === "going" && hand.value?.since && hand.value.usual > 60_000 ? { took: Math.max(0, clock.value - hand.value.since), usual: hand.value.usual } : null));
    return { stands, far, minutes: (ms) => Math.round(ms / 60_000), yours: computed(() => (hand.value?.asks === "screen" ? "Needs your look" : "Needs you")), odd: computed(() => hand.value?.odd.find((o) => !["tokens", "tries", "stopped"].includes(o.kind))), says: computed(() => SAYS[stands.value] ?? (hand.value && doingNow(hand.value)) ?? word(props.l.state)) };
  },
  template: `<article class="board-card b-task" :data-stands="stands"><h3><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go></h3><p class="b-state"><i></i><b><a v-if="stands === 'yours'" href="#today">{{ yours }}</a><template v-else>{{ says }}</template></b><span v-if="far" class="mute">{{ minutes(far.took) }} of {{ minutes(far.usual) }} min</span></p><div v-if="far" class="b-far" aria-hidden="true"><i :style="{ width: Math.min(100, 100 * far.took / far.usual) + '%' }"></i></div><p v-if="odd" class="warn">{{ odd.text }}</p></article>`,
};
/** What one epic has in hand, on its way in or live, as one card that holds its changes. What needs somebody is said on it while it is closed. */
const Group = {
  components: { Card, Go, Loose, Task },
  props: { g: Object, col: String, look: String },
  setup: () => ({ board: inject("board"), hub: inject("hub"), SAYS, some }),
  template: `<Card :k="col + '|epic:' + (g.epic ?? '')" :name="g.name" :n="g.rows.length" :look="look" :per="1"><template #about><p v-if="board.farOf(g.epic)" class="mute">{{ board.farOf(g.epic) }}</p></template>
      <template #time><p v-if="g.yours" class="warn">{{ some(g.yours, "change needs", "changes need") }} you</p><p v-if="g.stuck" class="bad">{{ some(g.stuck, "change", "changes") }} stopped, and Hamlet is on it</p><p v-if="g.time">{{ g.time }}</p></template>
      <template v-for="r in g.rows" :key="r.task"><Task v-if="col === 'now'" :l="r" /><Loose v-else-if="r.says" :c="r" /><article v-else class="board-card b-task"><h3><Go :to="{ kind: 'task', id: r.task }" tab="about">{{ r.title }}</Go></h3><p v-if="r.leg">{{ r.leg.time }}. <button v-if="r.leg.batch" class="link" :aria-label="r.leg.name + ': see batch ' + r.leg.batch.id" @click="hub.openBatch(r.leg.batch.id)">{{ r.leg.name }}</button><span v-else class="mute">{{ r.leg.name }}</span></p><p v-else class="mute">{{ r.when }}</p></article></template></Card>`,
};
/** What is up next, in its order. */
const UpNext = {
  components: { Up },
  props: { next: Array, gap: String, waits: Boolean, later: Number, open: Boolean },
  emits: ["later"],
  setup: () => ({ many, keyOf }),
  template: `<section data-col="next" :class="{ 'b-over': gap !== null }"><div class="b-top"><h2 tabindex="-1">Up next</h2><strong>{{ many(next.reduce((n, a) => n + (a.n ?? 1), 0)) }}</strong><span class="unseen">issues</span></div><p v-if="!next.length" class="mute">{{ waits ? "Nothing is here, so Hamlet starts no issue by itself." : "Nothing is here, so Hamlet takes from all the work there is." }}</p>
      <template v-for="(a, i) in next" :key="keyOf(a)"><div v-if="gap === keyOf(a)" class="b-gap"></div><Up :a="a" :i="i" :last="i === next.length - 1" /></template><div v-if="gap === ''" class="b-gap"></div><p v-else-if="open || !next.length" class="b-drop">Drag a card here</p><button v-if="later !== null" type="button" class="b-later" :aria-expanded="open" @click="$emit('later')">{{ open ? "Close Later" : "Later, " + many(later) }}</button></section>`,
};

/** Who names the parts, and how to have it changed. */
const Names = {
  components: { Composer },
  props: ["view"],
  emits: ["changed"],
  setup(_, { emit }) {
    const hub = inject("hub"), text = ref(""), writing = ref(false), busy = ref(false), asked = ref(false);
    const send = async (words) => {
      busy.value = true;
      const done = await hub.write("chat", words);
      busy.value = false;
      if (done) ((asked.value = true), (writing.value = false), hub.say("Sent to Hamlet. It answers in the chat"));
      return done;
    };
    const back = async () => {
      busy.value = true;
      if (await hub.act("set_parts", {})) (hub.say("The project's own list counts again"), emit("changed"));
      busy.value = false;
    };
    return { text, writing, busy, asked, back, name: () => send("Read the app and name its parts for the board, the way they are seen on the screen. Tell me when the list is there, and what you were not sure of."), change: async (words, clear) => (await send(`Change the list of the app's parts on the board: ${words}`)) && clear() };
  },
  template: `<section v-if="view.named === 'folders'" class="card"><h3>{{ view.parts.length ? "These names are the folders of your code" : "Your app has no parts yet" }}</h3><p>{{ view.parts.length ? "Hamlet can read your app and name its parts the way you see them on the screen." : "Your code has no folders to go by. Hamlet can read your app and name its parts the way you see them on the screen." }}</p><p v-if="asked" class="mute" role="status">Hamlet has been asked. It tells you in the chat when the names are there.</p><div v-else class="row"><button class="main" :disabled="busy" @click="name">{{ busy ? "Asking…" : "Have Hamlet name the parts" }}</button></div></section>
    <section v-else><div v-if="view.file && view.named === 'hamlet'" class="row"><p>Your project has its own list of parts, but the list that Hamlet wrote counts.</p><button :disabled="busy" @click="back">Use the project's list</button></div><Composer v-if="writing" v-model="text" label="What should be different in the list of parts" hint="Such as: put Search under Shop, or call Basics General" send="Ask Hamlet" :busy="busy" focus @send="change"><button type="button" @click="writing = false">Cancel</button></Composer><div v-else class="row"><button @click="writing = true">Change the list of parts</button><p v-if="asked" class="mute" role="status">Hamlet has been asked. It answers in the chat.</p></div></section>`,
};

/** The column at this place. Below its last card a column goes on, as the empty ground there belongs to none else. */
const columnAt = (x, y) => {
  const at = [...document.querySelectorAll("[data-col]")].map((c) => [c.dataset.col, c.getBoundingClientRect()]).filter(([, b]) => x >= b.left && x <= b.right);
  return (at.find(([, b]) => y >= b.top && y <= b.bottom) ?? at.filter(([, b]) => y > b.bottom).sort((a, b) => b[1].bottom - a[1].bottom)[0])?.[0];
};
/** Dragging a card with a mouse, a pen, or a finger that rests on it for a moment. The buttons of a card do the same. */
function dragging(put, areas, say) {
  const held = ref(null), gap = ref(null), back = ref(false);
  let ghost = null, stop = null, by = null;
  // Safari heeds this only when it was there before the finger came down.
  const still = (ev) => ghost && ev.preventDefault();
  // A finger that rests on a link opens a menu on some phones, and that takes the card out of the hand.
  onMounted(() => (addEventListener("touchmove", still, { passive: false }), addEventListener("contextmenu", still))), onUnmounted(() => (removeEventListener("touchmove", still), removeEventListener("contextmenu", still), stop?.()));
  /** The press that ends a drag opens nothing. */
  const eat = (c) => (c.stopPropagation(), c.preventDefault()), eatNext = () => (addEventListener("click", eat, { capture: true, once: true }), () => removeEventListener("click", eat, { capture: true }));
  const grab = (e, id, name) => {
    // With Control held a Mac opens its menu, and that takes the end of the press.
    if (e.button !== 0 || e.ctrlKey) return;
    e.stopPropagation();
    // One hand carries one card. Of the same one a new press means that the page never heard how the last ended.
    if (stop !== null && by !== e.pointerId) return;
    stop?.(), (by = e.pointerId);
    if (e.target.closest(".b-do, .b-more")) return;
    const card = e.currentTarget, box = card.getBoundingClientRect(), from = { x: e.clientX, y: e.clientY, dx: e.clientX - box.left, dy: Math.min(e.clientY - box.top, 60) }, of = card.closest("[data-col]").dataset.col, own = areas.value.some((a) => keyOf(a) === id);
    let to = null, col = null, hold, frame, at = from;
    /** Where it would go from here. */
    const look = () => {
      col = columnAt(at.x, at.y), ([to, gap.value, back.value] = [null, null, false]);
      if (col === "later" && own) [to, back.value] = [-1, true];
      if (col !== "next") return;
      const cards = [...document.querySelectorAll('[data-col="next"] > .board-card')].filter((c) => c.dataset.id !== id), n = cards.findIndex((c) => { const b = c.getBoundingClientRect(); return at.y < b.top + b.height / 2; });
      to = n < 0 ? cards.length : n, (gap.value = n < 0 ? "" : cards[n].dataset.id);
    };
    /** Near the edge the page goes on by itself for as long as the card is held there. */
    const roll = () => {
      const by = at.y < 90 ? -Math.ceil((90 - at.y) / 6) : at.y > innerHeight - 70 ? Math.ceil((at.y - innerHeight + 70) / 5) : 0;
      if (by !== 0) scrollBy({ top: Math.max(-18, Math.min(18, by)), behavior: "instant" }), look();
      frame = requestAnimationFrame(roll);
    };
    const lift = () => { ghost = card.cloneNode(true), ghost.classList.add("b-ghost"), (ghost.style.width = `${box.width}px`), place(), document.body.append(ghost), (held.value = id), roll(); };
    const place = () => Object.assign(ghost.style, { left: `${at.x - from.dx}px`, top: `${at.y - from.dy}px` });
    const esc = (ev) => { if (ev.key !== "Escape" || !ghost) return; const over = eatNext(); ev.preventDefault(), end(), addEventListener("pointerup", () => setTimeout(over), { once: true }); };
    const end = (stop = () => { clearTimeout(hold), cancelAnimationFrame(frame), removeEventListener("pointermove", move), removeEventListener("pointerup", up), removeEventListener("pointercancel", lost), removeEventListener("keydown", esc), ghost?.remove(), ([ghost, held.value, gap.value, back.value, stop] = [null, null, null, false, null]); });
    const lost = (ev) => ev.pointerId === e.pointerId && end();
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      // The press may have ended where the page did not hear of it.
      if (ev.pointerType !== "touch" && ev.buttons === 0) return end();
      at = { x: ev.clientX, y: ev.clientY };
      if (!ghost) {
        const far = Math.hypot(at.x - from.x, at.y - from.y);
        // A finger that moves at once scrolls the page.
        if (ev.pointerType === "touch") return void (far > 10 && end());
        if (far < 7) return;
        lift();
      }
      place(), look();
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const had = ghost?.getBoundingClientRect(), where = to, on = col;
      end();
      if (!had) return;
      const over = eatNext();
      setTimeout(() => {
        over();
        if (where !== null) put(id, where, name, null, had);
        else if (["now", "landing", "done"].includes(on)) say(on !== "done" ? "Hamlet puts work here itself, once it has begun with it. To have it done sooner, drag it to Up next" : "Hamlet puts work here itself, once it is live");
        else if (on === "later" && of === "next") say(`“${name}” is part of what is up next. Move all of that back to Later, and then add what you want of it`);
      });
    };
    addEventListener("pointermove", move), addEventListener("pointerup", up), addEventListener("pointercancel", lost), addEventListener("keydown", esc);
    if (e.pointerType === "touch") hold = setTimeout(lift, 280);
  };
  return { held, gap, back, grab };
}

/** Has the board show one swarm, until somebody asks for all work again. */
export const showOnly = (id) => { kept.swarm.value = id, location.hash = "work/board"; };
/** The stages as a row of buttons, for a phone: it shows one of them at a time. */
const STAGES = [["next", "Up next"], ["now", "Building"], ["landing", "Landing"], ["done", "Live"]];
const WEEK = 7 * 86_400_000;

export const WorkBoard = {
  components: { Card, Go, Group, Inside, Leg, Loose, Names, Pause, Some, Task, Times, UpNext },
  props: { look: { type: String, default: "board" } },
  setup(props) {
    const hub = inject("hub"), s = hub.state, { view, near, opened, needs, later: laterOpen, swarm, stage, by } = kept, wrong = ref(""), reading = ref(""), lit = ref(""), root = ref(null), narrow = matchMedia("(max-width: 660px)"), phone = ref(narrow.matches);
    let here = true, turn = 0, timer, soon, from = null, last = null, settled = null, lands = null;
    const load = async (need) => {
      const of = view.value.at;
      try { near[need] = { ...(await ask(`/api/map/part?at=${encodeURIComponent(need)}`)), of }; } catch (error) { near[need] = { wrong: error.message, of }; }
    };
    const read = async () => {
      const mine = (turn += 1);
      try {
        const got = await ask("/api/map");
        if (mine !== turn) return;
        [view.value, wrong.value] = [got, ""];
        // What is open is read again with it, and what was closed when somebody opens it.
        const shown = new Set(needs.values());
        for (const need of Object.keys(near)) if (!shown.has(need)) delete near[need];
        await Promise.all([...shown].map(load));
      } catch (error) {
        if (mine === turn) wrong.value = error.message;
      }
    };
    // What it was the last time stands here until the tracker has answered.
    const recall = async () => { const { last } = await ask("/api/map?last"); if (last && !view.value) view.value = last; };
    const again = () => { if (!document.hidden && Date.now() - (view.value?.at ?? 0) > AGAIN_MS) read(); };
    const fits = () => (phone.value = narrow.matches);
    /** When a popup closes and what opened it has gone from the list, whoever goes on by the keyboard goes on from the card it was in. */
    const closed = () => setTimeout(() => { if (document.activeElement !== document.body || from === null) return; const card = from.isConnected ? from : root.value?.querySelector(`[data-col="${from.dataset.of}"]`); card?.querySelector("button, h2")?.focus({ preventScroll: true }); });
    onMounted(() => {
      timer = setInterval(() => document.hidden || read(), AGAIN_MS), document.addEventListener("visibilitychange", again), narrow.addEventListener("change", fits), document.addEventListener("close", closed, true);
      // Whoever comes back finds the cards open and the page where it was, and what is new once the tracker has answered.
      if (view.value) hub.route.part || nextTick(() => scrollTo({ top: kept.y, behavior: "instant" }));
      else recall().catch((error) => console.error("the last board:", error));
      read();
    });
    onBeforeUnmount(() => (kept.y = scrollY));
    onUnmounted(() => ((here = false), (turn = -1), clearInterval(timer), clearTimeout(soon), document.removeEventListener("visibilitychange", again), narrow.removeEventListener("change", fits), document.removeEventListener("close", closed, true)));
    watch(() => s.value.tasks.map((t) => `${t.id} ${t.state} ${t.car ?? ""}`).join(), () => (clearTimeout(soon), (soon = setTimeout(read, 1500))));
    watch(hub.sorted, read);
    watch(() => JSON.stringify(s.value.areas), () => view.value && read());

    // The order is the one that Hamlet holds now, also when it was changed in the chat or from a popup. The counts are of when the tracker was read, so what was moved since is put right here.
    const areas = computed(() => areasNow(hub) ?? []), parts = computed(() => view.value.parts), byAt = computed(() => new Map([...parts.value, ...parts.value.flatMap((p) => p.parts)].map((c) => [c.at, c])));
    const where = computed(() => new Map(areas.value.map((a, i) => [keyOf(a), i]))), known = computed(() => view.value.next.map((a) => where.value.get(keyOf(a)) ?? null)), fresh = computed(() => areas.value.flatMap((a, i) => (view.value.next.some((n) => keyOf(n) === keyOf(a)) ? [] : a.items.flatMap((x) => { const part = partOf(x); return part === null ? [] : [[i, part]]; }))));
    const orders = computed(() => s.value.areas !== null);
    const countOf = (part) => { const c = byAt.value.get(base(part)); return c && part.endsWith(ALONE) ? alone(c) : c ?? null; };
    /** What of a part is not in order yet, and what of it each area holds. */
    const split = (c) => {
      const up = new Map(), later = [c.ready, c.waits];
      const take = (i, [r, w]) => { const had = up.get(i) ?? [0, 0]; up.set(i, [had[0] + r, had[1] + w]), (later[0] -= r), (later[1] -= w); };
      for (const [n, r, w] of c.up) if (known.value[n] !== null) take(known.value[n], [r, w]);
      if (c.at.startsWith(EPIC)) { const i = where.value.get(c.at.slice(EPIC.length)); if (i !== undefined && !known.value.includes(i)) take(i, [...later]); }
      else for (const [i, part] of fresh.value) {
        if (holds(part, base(c.at)) && (!part.endsWith(ALONE) || c.at === part || !c.parts?.length)) take(i, [...later]);
        else if (holds(c.at, base(part))) { const inner = countOf(part); if (inner) take(i, split(inner).up.get(i) ?? [0, 0]); }
      }
      return { later, up };
    };
    const nextOf = (i) => { const own = areas.value.findIndex((a) => a.items.some((x) => x === i.id || (partOf(x) !== null && i.at !== null && holds(partOf(x), i.at)))), was = i.next === null ? -1 : known.value[i.next] ?? -1; return own < 0 ? was : was < 0 ? own : Math.min(own, was); };
    const starts = (i) => i.stands === "ready" || i.stands === "waits";
    const LATER = { adds: true, count: (c) => split(c).later, issues: (got) => got.open.filter((i) => starts(i) && nextOf(i) < 0) }, ASIDE = { look: "b-aside", count: (c) => [c.aside, 0], issues: (got) => got.open.filter((i) => i.stands === "aside") }, DONE = { look: "b-good", count: (c) => [c.lately, 0], issues: (got) => got.done };
    const upIn = (n) => ({ next: true, count: (c) => split(c).up.get(n()) ?? [0, 0], issues: (got) => got.open.filter((i) => starts(i) && nextOf(i) === n()) });

    const all = computed(() => [...parts.value, view.value.loose]), total = (of) => all.value.reduce((n, c) => n + of(c), 0), lately = computed(() => total((c) => c.lately)), pace = computed(() => (lately.value >= view.value.days / 2 ? lately.value / view.value.days : 0));
    const unit = computed(() => { const most = Math.max(...all.value.flatMap((c) => [c.ready + c.waits, c.lately]), 0); return [1, 10, 100].find((u) => most / u <= 700) ?? 1000; });
    /** How long so much work takes at the pace of the last days, for as long as there is one to go by. */
    const takes = (n) => { const d = n / pace.value; return pace.value === 0 || n === 0 ? null : d < 0.3 ? "A few hours" : d < 0.75 ? "About half a day" : d < 1.5 ? "About a day" : d < 60 ? `About ${Math.round(d)} days` : `About ${Math.round(d / 30)} months`; };
    const dayOf = (at) => { const on = new Date(at); return on.toDateString() === new Date().toDateString() ? "today" : on.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); };
    /** The cards of Later and Live: the parts of the app, or the epics and what is in none. */
    const byEpic = computed(() => by.value === "epic" && hasEpics.value && picked.value === null), piles = computed(() => (byEpic.value ? [...view.value.epics, view.value.apart] : all.value)), loose = (c) => c.at === "" || c.at === EPIC;
    const sorted = (col) => piles.value.map((c) => { const [r, w] = col.count(c); return { c, name: c.name, n: r + w, waits: w }; }).filter((x) => x.n > 0).sort((a, b) => loose(a.c) - loose(b.c) || b.n - a.n);
    const later = computed(() => sorted(LATER)), done = computed(() => sorted(DONE)), aside = computed(() => sorted(ASIDE)), sum = (list) => list.reduce((n, x) => n + x.n, 0);
    const next = computed(() => {
      let before = 0;
      return areas.value.map((a, i) => {
        const had = view.value.next.find((n) => keyOf(n) === keyOf(a)), part = partOf(a.items[0]), c = part === null ? null : countOf(part), [r, w] = had ? [had.ready, had.waits] : c ? split(c).up.get(i) ?? [0, 0] : [null, 0], n = r === null ? null : r + w;
        before += n ?? 1;
        const ends = pace.value && n !== 0 ? Date.now() + (before / pace.value) * 86_400_000 : null;
        return { ...a, part, gone: had ? had.gone : false, first: had?.before ?? [0, 0], kind: had?.kind ?? (part !== null ? "part" : a.items.length > 1 ? "several" : "item"), hand: had?.hand ?? 0, above: had?.above ?? null, n, waits: w, takes: takes(n ?? 1), ends, day: ends && dayOf(ends) };
      });
    });
    /** Where a task stands for the owner: whether there is a card on Today for it says whom it waits for. */
    const standsOf = (l) => (s.value.needs.some((n) => n.task === l.task) ? "yours" : l.state === "waiting" ? "asks" : l.stands);
    const live = computed(() => view.value.live.filter((l) => l.stands !== "planned").sort((a, b) => ORDER.indexOf(standsOf(a)) - ORDER.indexOf(standsOf(b)))), planned = computed(() => view.value.live.filter((l) => l.stands === "planned" && mine(l.task)));
    /** With a swarm picked the board shows that one alone. One that is gone from the list is picked no more. */
    const swarms = computed(() => s.value.swarms.filter((w) => !w.hidden && w.state !== "done")), picked = computed(() => swarms.value.find((w) => w.id === swarm.value) ?? null), mine = (task) => picked.value === null || task.startsWith(`${picked.value.id}/`);
    const landing = computed(() => landingOf(s.value, view.value.live.filter((l) => l.stands === "built"), mine));
    // What is built and held back is under Landing, so it is not under Building as well.
    const building = computed(() => { const there = new Set(landing.value.loose.map((c) => c.task)); return live.value.filter((l) => l.stands !== "built" && mine(l.task) && !there.has(l.task)); });
    const shipped = computed(() => s.value.shipped.filter((x) => mine(x.task))), week = computed(() => shipped.value.filter((x) => x.at > Date.now() - WEEK).length), over = computed(() => s.value.batches.filter((b) => ["done", "split", "failed"].includes(b.state)));
    /** The newest batch that is over, when it stopped and somebody may have to do something about it. */
    const broke = computed(() => (over.value[0]?.state === "failed" && picked.value === null ? over.value[0] : null));
    const timeOf = (at) => (new Date(at).toDateString() === new Date().toDateString() ? new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" }));
    /** How much of an epic is live, of all that is in it. */
    const epicAt = computed(() => new Map((view.value?.epics ?? []).map((c) => [c.at.slice(EPIC.length), c]))), farOf = (id) => { const c = epicAt.value.get(id); return c ? `${many(c.done)} of ${many(["done", "going", "stuck", "built", "begun", "ready", "waits", "aside"].reduce((n, x) => n + c[x], 0))} live` : ""; };
    /** These changes by their epic, in the order of the first of each, and last what is in none. */
    const grouped = (rows, more = () => ({})) => [...Map.groupBy(rows, (r) => r.epic ?? null)].sort(([a], [b]) => (a === null) - (b === null)).map(([epic, its]) => ({ epic, name: epicAt.value.get(epic)?.name ?? "In no epic", rows: its, ...more(its) }));
    const groups = computed(() => {
      if (!byEpic.value) return null;
      const of = new Map(view.value.live.map((l) => [l.task, l.epic])), called = (r) => ({ ...r, epic: of.get(r.task) ?? view.value.landed[r.task] ?? null }), count = (its, x) => its.filter((l) => standsOf(l) === x).length;
      return {
        now: grouped(building.value, (its) => ({ yours: count(its, "yours"), stuck: count(its, "stuck") })),
        landing: grouped([...landing.value.legs.flatMap((l) => l.rows.map((r) => ({ ...r, leg: l }))), ...landing.value.loose].map(called), (its) => ({ time: its[0].leg?.time ?? its[0].says })),
        done: grouped(shipped.value.filter((x) => x.at > Date.now() - WEEK).map((x) => ({ ...called(x), when: timeOf(x.at) })), (its) => ({ time: `Latest ${its[0].when}` })),
      };
    });
    const counts = computed(() => ({ next: picked.value ? planned.value.length : next.value.reduce((n, a) => n + (a.n ?? 1), 0), now: building.value.length, landing: landing.value.count, done: week.value }));

    /** Opens or closes a card where it stands. What it holds is read first, so that it opens once and to its full height. */
    const want = (k, need) => (needs.set(k, need), near[need] ?? load(need));
    const toggle = async (k, box, need = null) => {
      const opens = !opened.has(k);
      if (opens && need !== null) {
        needs.set(k, need);
        if (near[need]?.of !== view.value.at || near[need].wrong) {
          const slow = setTimeout(() => (reading.value = k), 250);
          await load(need);
          clearTimeout(slow), (reading.value = "");
          if (!box.isConnected) return;
        }
      }
      const was = box.offsetHeight;
      opens ? opened.add(k) : (opened.delete(k), needs.delete(k));
      await nextTick();
      if (calm()) return;
      box.animate([{ height: `${was}px`, overflow: "clip" }, { height: `${box.offsetHeight}px`, overflow: "clip" }], MOVES);
      box.querySelector(":scope > .b-inside")?.animate([{ opacity: 0 }, { opacity: 1 }], MOVES);
    };
    /** Whatever changes the order, also in the chat or with Undo, the cards glide to their new places. They can be pressed all the while. */
    watch(() => areas.value.map(keyOf).join("\n"), async () => {
      if (!view.value || calm() || document.hidden) return;
      const cards = () => [...document.querySelectorAll(':is([data-col="later"], [data-col="next"]) .board-card[data-id]')], was = new Map(cards().reverse().map((c) => [c.dataset.id, c.getBoundingClientRect()]));
      // One that was dragged goes on from where it was let go.
      if (lands) was.set(...lands), (lands = null);
      await nextTick();
      for (const c of cards()) {
        // What is in another card moves with that.
        if (c.parentElement.closest(".board-card")) continue;
        const a = was.get(c.dataset.id), b = c.getBoundingClientRect();
        if (!a) c.animate([{ opacity: 0 }, { opacity: 1 }], MOVES);
        else if (a.left !== b.left || a.top !== b.top) c.animate([{ translate: `${a.left - b.left}px ${a.top - b.top}px`, zIndex: a.left === b.left ? 2 : 3 }, { translate: "0 0", zIndex: a.left === b.left ? 2 : 3 }], MOVES);
      }
    });
    /** A change can take away or move the card that the keyboard is on, also soon after a popup closed. Whoever was there goes on in the same place, or in the nearest card around it that is still there. */
    watch([view, () => Object.values(near), areas], async () => {
      const at = document.activeElement;
      if (!root.value?.contains(at)) return;
      const around = [];
      for (let c = at.closest(".board-card, [data-col]"); c; c = c.parentElement.closest(".board-card, [data-col]")) around.push(c);
      await nextTick();
      if (document.activeElement === document.body) (at.isConnected ? at : around.find((c) => c.isConnected)?.querySelector("button, h2"))?.focus({ preventScroll: true });
    });
    /** What is said of something that was taken off the list. A part may be in another that is up next too, and of an epic some issues may be. */
    const offSaid = (id, kind, name, list) => {
      const part = partOf(id), still = part === null ? undefined : list.find((a) => a.items.some((x) => partOf(x) !== null && holds(partOf(x), base(part))));
      if (still) return `“${name}” has no place of its own now, but “${still.name}” in Up next still holds it`;
      return part !== null || list.length === 0 ? `“${name}” is back in Later` : kind === "item" ? async () => { const { next } = await ask(`/api/map/item?${new URLSearchParams({ id })}`).catch(() => ({ next: null })); return list[next] ? `“${name}” has no place of its own now, but “${list[next].name}” in Up next still holds it` : `“${name}” is back in Later`; } : `“${name}” is off the list. Its issues are under Later, or in what else is up next that holds them`;
    };
    /** Puts something in this place of what is up next, at the end with Infinity, or with -1 back to Later. `box` is where it was let go. `e` is the press of the button that did it: whoever uses the
        keyboard goes on from there, with the same button of the card that was moved up or down, or else of the card that comes next. */
    const put = async (id, to, name, e, box) => {
      const was = areas.value, list = putIn(was, id, to, name);
      if (list.map(keyOf).join() === was.map(keyOf).join()) return;
      const at = list.findIndex((a) => keyOf(a) === id), called = (list[at] ?? was.find((a) => keyOf(a) === id)).name, button = e?.currentTarget ?? null, card = button?.closest(".board-card"), nth = button && [...button.parentElement.children].indexOf(button), step = nth < 2 && button?.parentElement.children.length > 2;
      const beside = card && [card.nextElementSibling, card.previousElementSibling].find((c) => c?.matches(".board-card")), col = card?.closest("[data-col]")?.dataset.col, had = view.value.next.find((n) => keyOf(n) === id);
      const goOn = () => {
        const row = (step ? document.querySelector(`[data-k="${CSS.escape(`next|${id}`)}"]`) : beside?.isConnected ? beside : null)?.querySelector(":scope > .b-do"), all = row ? [...row.children] : [];
        ((step ? [all[nth], all[1 - nth]].find((b) => b && !b.disabled) : all.at(-1)) ?? document.querySelector(`[data-col="${col}"] h2`))?.focus({ preventScroll: true });
      };
      // What was let go stays under the hand. The browser would else hold on to another card while the place in Later closes, and move this one by as much.
      if (box) (lands = [id, box]), (root.value.style.overflowAnchor = "none"), setTimeout(() => root.value?.style.removeProperty("overflow-anchor"), 100);
      if (button && !step) settle(e);
      // A part that is there no more is not taken back.
      const done = setAreas(hub, list, at < 0 ? offSaid(id, had?.kind, called, list) : `“${called}” is number ${at + 1} in Up next`, at < 0 && had?.gone ? undefined : was);
      await nextTick();
      if (button) goOn();
      if ((await done) || !button) return;
      await nextTick(), (document.activeElement === document.body || document.activeElement.disabled) && goOn();
    };
    /** Moves a card one place up or down. */
    const step = (e, id, by) => {
      const to = areas.value.findIndex((a) => keyOf(a) === id) + by;
      if (to < 0 || to >= areas.value.length) return;
      last = e.detail > 0 ? { id, by, box: last?.again ? last.box : e.currentTarget.getBoundingClientRect(), at: performance.now() } : null;
      put(id, to, areas.value[to - by].name, e);
    };
    /** What is under this press has changed by it, so one more in the same place soon after is the second of a double press. */
    const settle = (e) => (settled = e.detail > 0 ? { box: (e.currentTarget ?? e.target).getBoundingClientRect(), at: performance.now() } : null);
    /** Every press on the board comes by here first. */
    const pressed = (e) => {
      const within = (p, ms) => p !== null && e.detail > 0 && performance.now() - p.at < ms && e.clientX >= p.box.left && e.clientX <= p.box.right && e.clientY >= p.box.top && e.clientY <= p.box.bottom;
      if (within(settled, SETTLES_MS)) return e.stopPropagation(), e.preventDefault();
      // One more where an arrow was moves the same card on, as by then another has come under the pointer.
      if (within(last, SAME_MS) && areas.value.some((a) => keyOf(a) === last.id)) return e.stopPropagation(), e.preventDefault(), (last.again = true), step({ detail: 1 }, last.id, last.by);
      from = e.target.closest(".board-issue")?.parentElement.closest(".board-card") ?? e.target.closest(".board-card");
      if (from) from.dataset.of = from.closest("[data-col]").dataset.col;
    };
    /** Once the page is scrolled something else is meant to be under the pointer. */
    const scrolled = () => ((last = null), (settled = null));
    /** Shows a part where it stands on the board, opened as far as its address says. */
    const show = async (at) => {
      if (!at || !view.value || props.look !== "board") return;
      swarm.value = "";
      // An address names a part of the app, or something that is up next, which stands there either way.
      if (at !== "later" && !where.value.has(at)) by.value = "part";
      if (at === "later") return void ((laterOpen.value = true), (stage.value = "next"), await nextTick(), document.querySelector('[data-col="later"]')?.scrollIntoView({ block: "start" }));
      // Something that is up next and no part of the app, such as an epic.
      if (where.value.has(at)) { stage.value = "next", await nextTick(); const card = document.querySelector(`[data-k="${CSS.escape(`next|${at}`)}"]`); card?.scrollIntoView({ block: "start" }), card?.querySelector("button")?.focus({ preventScroll: true }), (lit.value = `next|${at}`); return; }
      const meant = () => here && hub.route.part === at, [top] = at.split("/"), find = (k) => document.querySelector(`[data-k="${CSS.escape(k)}"]`), up = [at, top].find((a) => where.value.has(`${PART}${a}`)), first = up ? `next|${PART}${up}` : `later|${top}`, keys = at === (up ?? top) ? [first] : [first, `${first}|${at}`];
      stage.value = "next";
      if (!up && orders.value) laterOpen.value = true;
      await nextTick();
      const more = document.querySelector('[data-col="later"] > .b-more[aria-expanded="false"]');
      if (!find(first) && !up && more && later.value.some((x) => x.c.at === top)) more.click(), await nextTick(), await nextTick();
      const card = countOf(up ?? top), inner = up ? upIn(() => where.value.get(`${PART}${up}`)) : LATER;
      for (const [n, k] of keys.entries()) if (meant() && !opened.has(k) && find(k)) await toggle(k, find(k), n > 0 ? base(at) : card && needIn(card, inner));
      if (!meant()) return;
      const k = [...keys.reverse(), `done|${top}`].find(find);
      if (k?.startsWith("done|")) (stage.value = "done"), (find(k).closest("details").open = true), await nextTick();
      if (!k) return void (byAt.value.has(base(at)) && hub.say(`Nothing waits in ${calledPart(at)}`));
      find(k).scrollIntoView({ block: "start", behavior: calm() ? "instant" : "smooth" });
      find(k).querySelector("button")?.focus({ preventScroll: true });
      lit.value = "", await nextTick(), (lit.value = k);
    };
    watch([() => hub.route.part, () => view.value !== null], () => nextTick(() => show(hub.route.part)), { immediate: true });
    /** Where an issue is shown: with what Hamlet does for it, when it has it in hand or finished it. */
    const to = ({ id, task = view.value.live.find((l) => l.item === id)?.task }) => (task ? { kind: "task", id: task } : { kind: "item", id: `${view.value.tracker}:${id}` });
    const drag = dragging(put, areas, hub.say);
    provide("board", { farOf, at: computed(() => hub.route.part), view, areas, orders, opened, near, want, settle, standsOf, reading, lit, unit, toggle, put, step, show, to, pop: (i) => hub.open({ ...to(i), tab: "about" }), nextOf, countOf, upIn, idOf: (c) => (c.at === "" ? undefined : c.at.startsWith(EPIC) ? c.at.slice(EPIC.length) : `${PART}${c.at}`), ...drag });
    return { byEpic, groups, farOf, epicOf: (c) => c.at.slice(EPIC.length), standsOf, laterOpen, swarm, picked, stage, STAGES, counts, building, landing, shipped, week, over, broke, timeOf, BATCH, hub, s, view, wrong, root, phone, pressed, scrolled, read, later, done, aside, next, live, planned, sum, takes, lately, pace, unit, many, some, orders, needIn, LATER, ASIDE, DONE, PART, ...drag, to, grabs: (c) => (!orders.value || loose(c) ? undefined : c.at.startsWith(EPIC) ? c.at.slice(EPIC.length) : `${PART}${c.at}`), put };
  },
  template: `<div ref="root" class="work-board" @click.capture="pressed" @wheel.passive="scrolled" @touchmove.passive="scrolled" @dragstart.prevent><p v-if="wrong" class="said" role="status">The tracker could not be read: {{ wrong }}</p><p v-if="!view" class="empty">{{ wrong ? "" : "Sorting the work into the parts of the app…" }}</p>
      <p v-if="view && picked" class="b-only"><span>Only <strong>{{ picked.goal }}</strong></span><a :href="'#work/swarms/' + encodeURIComponent(picked.id)">See its map</a><button type="button" @click="swarm = ''">Show all work</button></p>
      <Times v-if="view && look === 'time'" :next="next" :building="building" :landing="landing" :planned="planned" :shipped="shipped" :stands-of="standsOf" :later="orders ? sum(later) : null" />
      <template v-else-if="view"><Names v-if="view.named === 'folders' && !byEpic" :view="view" @changed="read" />
        <div v-if="phone" class="b-stages" role="group" aria-label="Show one stage"><button v-for="[k, w] in STAGES" :key="k" type="button" :aria-pressed="stage === k" @click="stage = k"><strong>{{ many(counts[k]) }}</strong>{{ k === 'next' && picked ? "To start" : w }}</button></div>
        <div class="b-columns" :class="{ 'b-five': laterOpen && orders && !picked && view.tracker, 'b-three': !picked && !view.tracker }" :data-stage="stage">
          <section v-if="view.tracker && !picked && (laterOpen || !orders)" data-col="later" :class="{ 'b-over': back }"><div class="b-top"><h2 tabindex="-1">Later</h2><strong>{{ many(sum(later)) }}</strong><span class="unseen">issues</span></div><p class="b-key mute"><span><i class="b-sq"></i>{{ unit === 1 ? "One issue" : unit + " issues" }}</span><span><i class="b-sq b-waits"></i>Waits for other work</span></p>
            <Some v-slot="{ x }" :all="later" :most="8" :by="(x) => x.c.at"><Card :k="'later|' + x.c.at" :id="grabs(x.c)" :name="x.name" :n="x.n" :waits="x.waits" :need="needIn(x.c, LATER)"><template v-if="byEpic && farOf(epicOf(x.c))" #about><p class="mute">{{ farOf(epicOf(x.c)) }}</p></template><template #time><p v-if="takes(x.n)" class="mute">{{ takes(x.n) }} of work</p></template><template v-if="grabs(x.c)" #do><button type="button" :aria-label="'Add to Up next: ' + x.name" @click="put(grabs(x.c), Infinity, x.name, $event)">Add to Up next</button></template><Inside :k="'later|' + x.c.at" :c="x.c" :col="LATER" /></Card></Some><p v-if="!later.length" class="mute">Nothing is left here.</p>
            <details v-if="aside.length" class="b-apart"><summary>{{ many(sum(aside)) }} put off</summary><Card v-for="x in aside" :key="x.c.at" :k="'aside|' + x.c.at" :name="x.name" :n="x.n" look="b-aside" :need="needIn(x.c, ASIDE)"><Inside :k="'aside|' + x.c.at" :c="x.c" :col="ASIDE" /></Card></details>
            <Names v-if="view.named !== 'folders' && !byEpic" :view="view" @changed="read" /></section>
          <section v-if="picked" data-col="next"><div class="b-top"><h2 tabindex="-1">To start</h2><strong>{{ planned.length }}</strong></div><article v-for="l in planned" :key="l.task" class="board-card b-task"><h3><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go></h3></article><p v-if="!planned.length" class="mute">Everything in it has begun.</p></section>
          <UpNext v-else-if="orders" :next="next" :gap="gap" :waits="s.waitsForChoice" :later="view.tracker ? sum(later) : null" :open="laterOpen" @later="laterOpen = !laterOpen" />
          <section data-col="now"><div class="b-top"><h2 tabindex="-1">Building</h2><strong>{{ building.length }}</strong></div>
            <template v-if="groups"><Group v-for="g in groups.now" :key="g.epic" :g="g" col="now" look="b-now" /></template><Task v-for="l in groups ? [] : building" :key="l.task" :l="l" /><p v-if="!building.length" class="mute">Nothing is being built.</p>
            <details v-if="planned.length && !picked" class="b-apart"><summary>{{ planned.length }} more to come</summary><ul><li v-for="l in planned" :key="l.task"><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go></li></ul></details>
            <details v-if="view.begun.length && !picked" class="b-apart"><summary>{{ view.begun.length }} started outside Hamlet</summary><ul><li v-for="b in view.begun" :key="b.id"><Go :to="to(b)" tab="about">{{ b.title }}</Go></li></ul></details></section>
          <section data-col="landing"><div class="b-top"><h2 tabindex="-1">Landing</h2><strong>{{ landing.count }}</strong><Pause /></div>
            <template v-if="groups"><Group v-for="g in groups.landing" :key="g.epic" :g="g" col="landing" look="b-lands" /></template><template v-else><Leg v-for="l in landing.legs" :key="l.key" :l="l" /><Loose v-for="c in landing.loose" :key="c.task" :c="c" /></template><p v-if="!landing.count" class="mute">Nothing is in line.</p></section>
          <section data-col="done"><div class="b-top"><h2 tabindex="-1">Live</h2><strong>{{ week }}</strong><span class="mute">this week</span></div>
            <article v-if="broke" class="board-card b-task" data-stands="stuck"><h3><Go :to="{ kind: 'batch', id: String(broke.id) }">Batch {{ broke.id }} stopped</Go></h3><p class="mute">{{ broke.note.split("\\n")[0] }}</p></article>
            <template v-if="groups?.done.length"><Some v-slot="{ x }" :all="groups.done" :most="8" :by="(g) => g.epic"><Group :g="x" col="live" look="b-good" /></Some></template><div v-else-if="shipped.length" class="b-live"><Some v-slot="{ x }" :all="shipped" :most="6" :by="(x) => x.task"><p><Go :to="{ kind: 'task', id: x.task }" tab="about">{{ x.title }}</Go><span class="mute">{{ timeOf(x.at) }}</span></p></Some></div><p v-else class="mute">Nothing has gone live yet.</p>
            <details v-if="done.length && !picked" class="b-apart b-finished"><summary>{{ byEpic ? "By epic" : "By part of the app" }}, {{ view.days }} days</summary><Card v-for="x in done" :key="x.c.at" :k="'done|' + x.c.at" :name="x.name" :n="x.n" look="b-good" :need="needIn(x.c, DONE)"><Inside :k="'done|' + x.c.at" :c="x.c" :col="DONE" /></Card></details>
            <details v-if="over.length && !picked" class="b-apart"><summary>Batches</summary><ul><li v-for="b in over" :key="b.id"><Go :to="{ kind: 'batch', id: String(b.id) }">Batch {{ b.id }}</Go> <span class="mute">{{ BATCH[b.state] }}</span></li></ul></details></section></div></template></div>`,
};
