// The Swarms view of the Work screen: a row for each swarm with a square for each of its changes, by where they stand, and when all of it is live. One that is opened shows its whole map and what can be
// done with it. What is finished folds away, a swarm is dismissed to clear the list and brought back at will, and deleting one says first what stops, what goes and what stays.
import { computed, inject, ref } from "/vue.js";
import { showOnly } from "/board.js";
import { SwarmGraph } from "/graph.js";
import { Go } from "/links.js";
import { agents } from "/now.js";
import { Act, by, short, Tag } from "/parts.js";
import { settledIn, shown, sorted, stopped, swarmWhen, tally } from "/standing.js";

const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** The four places a change can be in, as columns. */
const STAGES = [["Waiting", "s-wait", (n) => n.open], ["Building", "s-go", (n) => n.working + n.failed], ["Landing", "s-land", (n) => n.landing + n.line + n.other], ["Live", "s-live", (n) => n.live]];
const MOST = 24;
/** One square for each change, or their number when they are too many to look at. */
const Squares = { props: ["n", "look", "name"], setup: () => ({ MOST }), template: `<div class="s-stage"><span class="s-name">{{ name }}</span><span v-if="n && n <= MOST" class="s-squares" :class="look" aria-hidden="true"><i v-for="x in n" :key="x"></i></span><strong v-else-if="n" aria-hidden="true">{{ n }}</strong><span class="unseen">{{ n || "none" }}</span></div>` };

const SwarmRow = {
  components: { Squares },
  props: ["w", "open"],
  emits: ["turn"],
  setup(props) {
    const s = inject("hub").state, mine = computed(() => s.value.tasks.filter((t) => t.swarm === props.w.id));
    return { s, STAGES,
      look: computed(() => agents.value?.hands.filter((h) => h.asks === "screen" && mine.value.some((t) => t.id === h.task)).length ?? 0), stops: computed(() => stopped(mine.value, s.value.needs)), held: computed(() => s.value.cars.filter((c) => c.state === "held" && c.task.startsWith(`${props.w.id}/`)).length),
      // Only when nothing is left that has no place in line is there a time for all of it.
      ends: computed(() => { const n = props.w.n, x = swarmWhen(props.w.id, s.value); return n.live === n.all && n.all > 0 ? "All live" : x?.late && x.count === n.all - n.live ? `All live ${by(x.early, x.late)}` : props.w.state === "paused" ? "Paused" : "No date yet"; }) };
  },
  template: `<li class="s-row" :class="{ open }"><div class="s-head" @click="$emit('turn')"><h3><button type="button" :aria-expanded="open" @click.stop="$emit('turn')">{{ w.goal }}</button></h3><Squares v-for="[name, look, of] in STAGES" :key="name" :name="name" :look="look" :n="of(w.n)" /><p class="s-ends">{{ ends }}</p>
        <p v-if="look || stops[0] || stops[1] || held || s.focus === w.id" class="s-says"><strong v-if="s.focus === w.id">Goes first</strong><span v-if="look" class="warn">{{ look }} {{ look === 1 ? "needs" : "need" }} your look</span><span v-if="stops[0]" class="bad">{{ stops[0] }} stopped, and {{ stops[0] === 1 ? "needs" : "need" }} you</span><span v-if="stops[1]" class="bad">{{ stops[1] }} stopped, and Hamlet is on it</span><span v-if="held">{{ held }} held</span></p></div>
      <slot v-if="open" /></li>`,
};

/** Asks once before a swarm is deleted, in the numbers of that swarm. */
const Delete = {
  props: ["w", "n"],
  setup(props) {
    const hub = inject("hub"), box = ref(null), busy = ref(false);
    const goes = computed(() => [
      [props.n.working, `${some(props.n.working, "task being built stops", "tasks being built stop")} now, and that work is thrown away.`],
      [props.n.line + props.n.other, `${some(props.n.line + props.n.other, "finished change", "finished changes")} will not go live.`],
      [props.n.open + props.n.failed, `${some(props.n.open + props.n.failed, "unfinished task is", "unfinished tasks are")} dropped.`],
    ].filter(([x]) => x > 0).map(([, text]) => text));
    const stays = computed(() => [
      ...(props.n.live > 0 ? [`${some(props.n.live, "change that is live stays", "changes that are live stay")} live, and on the Shipped list.`] : []),
      "Every question you were asked, and every answer given, stays in the decision log.",
    ]);
    const go = async () => {
      busy.value = true;
      const done = await hub.act("delete_swarm", { swarm: props.w.id }, "Delete");
      busy.value = false;
      if (done) (box.value?.close(), (location.hash = "work/swarms"));
    };
    return { box, busy, goes, stays, go, some, outside: (e) => e.target === box.value && box.value.close() };
  },
  template: `<button class="undo" @click="box.showModal()">Delete</button>
    <dialog ref="box" class="sure" aria-labelledby="sure-title" @click="outside"><div class="inside"><h2 id="sure-title">Delete this swarm?</h2><p class="goal">{{ w.goal }}</p>
      <template v-if="n.landing"><p>{{ some(n.landing, "change of it is", "changes of it are") }} going live right now, tested together with others. You can delete the swarm when that is over.</p><div class="row"><button autofocus @click="box.close()">Close</button></div></template>
      <template v-else><div v-if="goes.length"><h3>What goes</h3><ul><li v-for="x in goes" :key="x">{{ x }}</li></ul></div><div><h3>What stays</h3><ul><li v-for="x in stays" :key="x">{{ x }}</li></ul></div>
        <p>{{ goes.length ? "Hamlet does not start this work again unless you ask. This cannot be undone." : "It leaves every list for good. This cannot be undone." }}</p>
        <div class="row"><button autofocus @click="box.close()">Keep it</button><button class="danger" :disabled="busy" @click="go">Delete it</button></div></template></div></dialog>`,
};

const One = {
  components: { Act, Delete, Go, SwarmGraph, Tag },
  props: ["swarm"],
  setup(props) {
    const hub = inject("hub"), s = hub.state, all = ref(true);
    const tasks = computed(() => s.value.tasks.filter((t) => t.swarm === props.swarm.id && t.state !== "dropped").map((t) => ({ ...t, show: shown(t, s.value) })));
    const ids = computed(() => new Set(tasks.value.map((t) => t.id)));
    return {
      hub, s, all, tasks, short, showOnly, n: computed(() => tally(props.swarm, s.value)),
      nodes: computed(() => (all.value ? tasks.value : tasks.value.filter((t) => t.show !== "landed" || tasks.value.every((x) => x.show === "landed")))),
      spent: computed(() => s.value.spend.filter((x) => ids.value.has(x.task)).reduce((sum, x) => sum + x.tokens, 0)),
    };
  },
  template: `<div class="s-one"><p v-if="swarm.hidden === 'deleted'" class="warn">You deleted this swarm. What went live and what you decided are kept.</p>
        <div v-else class="row"><Act v-if="s.focus === swarm.id" label="Stop doing this first" tool="lift_focus" :args="{}" main /><Act v-else-if="swarm.state !== 'done'" label="Do this first" tool="focus" :args="{ swarm: swarm.id }" /><Act v-if="swarm.state === 'running'" label="Pause" tool="pause_swarm" :args="{ swarm: swarm.id }" /><Act v-if="swarm.state === 'paused'" :label="n.all > n.open ? 'Resume' : 'Start it'" tool="resume_swarm" :args="{ swarm: swarm.id }" main />
          <button v-if="!swarm.hidden && swarm.state !== 'done'" type="button" @click="showOnly(swarm.id)">Show on the board</button><Act v-if="swarm.hidden" label="Bring back" tool="restore_swarm" :args="{ swarm: swarm.id }" /><Act v-else-if="swarm.state !== 'running'" label="Dismiss" tool="dismiss_swarm" :args="{ swarm: swarm.id }" /><Delete :w="swarm" :n="n" /><label v-if="tasks.length > 1 && n.live && n.live < n.all" class="tick"><input type="checkbox" v-model="all" />Show what is live</label><span class="mute s-spent">{{ short(spent) }} tokens</span></div>
        <p v-if="s.crowded && n.open">New changes wait: {{ s.crowded }}.</p><p v-if="s.focus && s.focus !== swarm.id && swarm.state !== 'done'">Another swarm goes first, so this one waits.</p>
        <template v-if="tasks.length > 1"><SwarmGraph :nodes="nodes" :edges="s.deps" @open="hub.openTask($event, 'about')" /><p v-if="swarm.state !== 'done'" class="mute">The thick line is the longest way left. It decides how soon the swarm is done.</p></template>
        <p v-else-if="tasks.length"><Tag :state="tasks[0].show" /> <Go :to="{ kind: 'task', id: tasks[0].id }" tab="about">{{ tasks[0].title }}</Go></p><p v-else class="mute">All its changes were dropped.</p></div>`,
};

/** Which one is open when the address names none: the first, until somebody closes it. */
const closed = ref(false);
const Rows = {
  components: { One, SwarmRow },
  props: ["list", "now"],
  setup: () => ({ turn: (w, open) => { closed.value = open; location.hash = open ? "work/swarms" : `work/swarms/${encodeURIComponent(w.id)}`; } }),
  template: `<ul class="s-rows"><SwarmRow v-for="w in list" :key="w.id" :w="w" :open="w.id === now" @turn="turn(w, w.id === now)"><One :swarm="w" /></SwarmRow></ul>`,
};

export const Swarms = {
  components: { Act, Rows },
  setup() {
    const hub = inject("hub"), s = hub.state, find = ref("");
    const lists = computed(() => sorted(s.value, find.value)), every = computed(() => sorted(s.value));
    const now = computed(() => hub.route.part || (closed.value ? null : (every.value.running[0] ?? every.value.paused[0])?.id ?? null));
    // One that was deleted is on no list, and links to it are still about.
    const gone = computed(() => s.value.swarms.filter((w) => w.id === hub.route.part && w.hidden === "deleted").map((w) => ({ ...w, n: tally(w, s.value) })));
    return { hub, s, find, lists, now, gone, live: computed(() => every.value.finished.filter((w) => settledIn(w.n)).length), any: computed(() => Object.values(lists.value).some((l) => l.length)), has: (list) => list.some((w) => w.id === hub.route.part) };
  },
  template: `<p v-if="!s.swarms.length" class="empty">No swarms yet. Tell Hamlet what you want in the chat, and it plans one.</p>
    <div v-else class="s-all"><input v-if="s.swarms.length > 5" v-model="find" type="search" aria-label="Find a swarm" placeholder="Find a swarm by its words" />
      <p v-if="!any" class="empty">{{ find ? "No swarm has these words." : "Nothing is on the list." }}</p>
      <Rows v-if="gone.length" :list="gone" :now="now" />
      <section v-if="lists.running.length"><h2>In progress</h2><Rows :list="lists.running" :now="now" /></section>
      <section v-if="lists.paused.length"><h2>Paused</h2><Rows :list="lists.paused" :now="now" /></section>
      <details v-if="lists.finished.length" :open="find !== '' || has(lists.finished)"><summary>Finished <span class="mute">{{ lists.finished.length }}</span></summary>
        <div v-if="live && !find" class="row"><Act :label="'Dismiss the ' + live + ' with nothing left to land'" tool="dismiss_finished" :args="{}" /></div><Rows :list="lists.finished" :now="now" /></details>
      <details v-if="lists.dismissed.length" :open="find !== '' || has(lists.dismissed)"><summary>Dismissed <span class="mute">{{ lists.dismissed.length }}</span></summary><Rows :list="lists.dismissed" :now="now" /></details></div>`,
};
