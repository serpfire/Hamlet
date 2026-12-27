// The swarms: a list to keep in hand on one side, and the one picked on the other. What is finished folds away, a swarm is
// dismissed to clear the list and brought back at will, and deleting one says first what stops, what goes and what stays.
import { computed, inject, ref } from "/vue.js";
import { SwarmGraph } from "/graph.js";
import { Go } from "/links.js";
import { Act, between, short, Tag } from "/parts.js";
import { settledIn, shown, sorted, swarmWhen, tally } from "/standing.js";

const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Where a swarm stands, in a few words. */
const words = (n) => [[n.failed, "need help", "needs help"], [n.working, "being built"], [n.open, "to start"], [n.landing, "landing now"], [n.line, "still to land"], [n.live, "live"], [n.other, "built, not in line"]]
  .filter(([x]) => x > 0).map(([x, many, one]) => `${x} ${x === 1 && one ? one : many}`).join(", ") || "All its tasks were dropped";

const Bar = { props: ["n"], setup: () => ({ words }), template: `<div class="bar" role="img" :aria-label="words(n)"><i class="d" :style="{ flex: n.live }"></i><i class="b" :style="{ flex: n.landing + n.line + n.other }"></i><i class="r" :style="{ flex: n.working }"></i><i class="f" :style="{ flex: n.failed }"></i><i :style="{ flex: n.open }"></i></div>` };

const SwarmRow = {
  components: { Act, Bar },
  props: ["w", "now"],
  setup(props) {
    const s = inject("hub").state;
    return { words, soon: computed(() => { const x = swarmWhen(props.w.id, s.value); return x === null || x.early === null ? "" : `${x.count === 1 ? "1 goes live" : `${x.count} go live`} ${between(x.early, x.late)}`; }) };
  },
  template: `<li class="swarm-row" :class="{ now }"><a :href="'#swarms/' + w.id" :aria-current="now ? 'page' : null"><span class="goal">{{ w.goal }}</span><Bar v-if="w.state !== 'done'" :n="w.n" /><span class="mute">{{ words(w.n) }}</span><span v-if="soon" class="soon">{{ soon }}</span></a>
      <Act v-if="w.hidden" label="Bring back" tool="restore_swarm" :args="{ swarm: w.id }" /><Act v-else-if="w.state !== 'running'" label="Dismiss" tool="dismiss_swarm" :args="{ swarm: w.id }" /></li>`,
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
      if (done) (box.value?.close(), (location.hash = "swarms"));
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
  components: { Act, Bar, Delete, Go, SwarmGraph, Tag },
  props: ["swarm"],
  setup(props) {
    const hub = inject("hub"), s = hub.state, all = ref(true);
    const tasks = computed(() => s.value.tasks.filter((t) => t.swarm === props.swarm.id && t.state !== "dropped").map((t) => ({ ...t, show: shown(t, s.value) })));
    const ids = computed(() => new Set(tasks.value.map((t) => t.id)));
    return {
      hub, s, all, tasks, words, short, n: computed(() => tally(props.swarm, s.value)),
      nodes: computed(() => (all.value ? tasks.value : tasks.value.filter((t) => t.show !== "landed" || tasks.value.every((x) => x.show === "landed")))),
      spent: computed(() => s.value.spend.filter((x) => ids.value.has(x.task)).reduce((sum, x) => sum + x.tokens, 0)),
      soon: computed(() => { const x = swarmWhen(props.swarm.id, s.value); return x === null || x.early === null ? null : { ...x, words: between(x.early, x.late) }; }),
      moving: computed(() => tasks.value.filter((t) => ["running", "checking", "waiting", "failed"].includes(t.state))),
      ready: computed(() => tasks.value.filter((t) => t.show === "open")),
    };
  },
  template: `<section>
        <a href="#swarms" class="all-swarms">All swarms</a>
        <h1 :class="{ story: swarm.goal.length > 90 }">{{ swarm.goal }}</h1>
        <p v-if="swarm.hidden === 'deleted'" class="warn">You deleted this swarm. What went live and what you decided are kept.</p>
        <div v-else class="row"><Act v-if="s.focus === swarm.id" label="Lift the focus" tool="lift_focus" :args="{}" main /><Act v-else-if="swarm.state !== 'done'" label="Focus on this" tool="focus" :args="{ swarm: swarm.id }" /><Act v-if="swarm.state === 'running'" label="Pause" tool="pause_swarm" :args="{ swarm: swarm.id }" /><Act v-if="swarm.state === 'paused'" :label="n.all > n.open ? 'Resume' : 'Start it'" tool="resume_swarm" :args="{ swarm: swarm.id }" main />
          <Act v-if="swarm.hidden" label="Bring back" tool="restore_swarm" :args="{ swarm: swarm.id }" /><Act v-else-if="swarm.state !== 'running'" label="Dismiss" tool="dismiss_swarm" :args="{ swarm: swarm.id }" /><Delete :w="swarm" :n="n" /></div>
        <Bar :n="n" />
        <p class="mute">{{ words(n) }} · {{ short(spent) }} tokens<template v-if="swarm.state === 'paused'"> · Paused: nothing new starts</template></p><p v-if="soon" class="when"><strong>{{ soon.count === 1 ? "The one change" : "The " + soon.count + " changes" }} in line: likely live {{ soon.words }}</strong><a href="#queue">See the line</a></p><p v-if="s.crowded && n.open">New tasks wait: {{ s.crowded }}.</p><p v-if="s.focus && s.focus !== swarm.id && swarm.state !== 'done'">The focus is on another swarm, so this one waits.</p>
      </section>
      <section v-if="tasks.length > 1"><div class="head"><h2>Dependency graph</h2><label class="tick"><input type="checkbox" v-model="all" />Show landed tasks</label></div>
        <SwarmGraph :nodes="nodes" :edges="s.deps" @open="hub.openTask($event)" />
        <p class="mute">A green check means a task is built and reviewed. Arrows run from a task to the ones that need it. The thick line is the longest chain left, which decides how soon the swarm can finish.</p></section>
      <section v-else-if="tasks.length"><h2>Its one task</h2><ul class="list"><li><div class="row"><Tag :state="tasks[0].show" /><Go :to="{ kind: 'task', id: tasks[0].id }">{{ tasks[0].title }}</Go></div></li></ul></section>
      <div v-if="tasks.length > 1 && swarm.state !== 'done'" class="two">
        <section><h2>Moving now</h2><p v-if="!moving.length" class="empty">Nothing is being built.</p><ul class="list"><li v-for="t in moving" :key="t.id"><div class="row"><Tag :state="t.show" /><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go></div><span class="mute">{{ t.provider }}, attempt {{ t.attempt }}, turn {{ t.turns }}</span></li></ul></section>
        <section><h2>Ready to start</h2><p v-if="!ready.length" class="empty">Nothing is waiting for a free slot.</p><ul class="list"><li v-for="t in ready" :key="t.id"><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go></li></ul></section>
      </div>`,
};

export const Swarms = {
  components: { Act, One, SwarmRow },
  setup() {
    const hub = inject("hub"), s = hub.state, find = ref("");
    const lists = computed(() => sorted(s.value, find.value)), every = computed(() => sorted(s.value));
    const swarm = computed(() => s.value.swarms.find((w) => w.id === hub.route.part) ?? every.value.running[0] ?? every.value.paused[0] ?? every.value.finished[0]);
    return { hub, s, find, lists, swarm, live: computed(() => every.value.finished.filter((w) => settledIn(w.n)).length), any: computed(() => Object.values(lists.value).some((l) => l.length)) };
  },
  template: `<p v-if="!s.swarms.length" class="empty">No swarms yet. Tell Hamlet what you want under Chat, and it plans one.</p>
    <div v-else class="swarms" :class="{ picked: hub.route.part }"><aside aria-label="Swarms">
        <input v-model="find" type="search" aria-label="Find a swarm" placeholder="Find a swarm by its words" />
        <p v-if="!any" class="empty">{{ find ? "No swarm has these words." : "Nothing is on the list." }}</p>
        <section v-if="lists.running.length"><h2>In progress <span class="mute">{{ lists.running.length }}</span></h2><ul><SwarmRow v-for="w in lists.running" :key="w.id" :w="w" :now="w.id === swarm?.id" /></ul></section>
        <section v-if="lists.paused.length"><h2>Paused <span class="mute">{{ lists.paused.length }}</span></h2><ul><SwarmRow v-for="w in lists.paused" :key="w.id" :w="w" :now="w.id === swarm?.id" /></ul></section>
        <details v-if="lists.finished.length" :open="find !== ''"><summary>Finished <span class="mute">{{ lists.finished.length }}</span></summary>
          <div v-if="live && !find" class="row"><Act :label="'Dismiss the ' + live + ' with nothing left to land'" tool="dismiss_finished" :args="{}" /></div>
          <ul><SwarmRow v-for="w in lists.finished" :key="w.id" :w="w" :now="w.id === swarm?.id" /></ul></details>
        <details v-if="lists.dismissed.length" :open="find !== ''"><summary>Dismissed <span class="mute">{{ lists.dismissed.length }}</span></summary><ul><SwarmRow v-for="w in lists.dismissed" :key="w.id" :w="w" :now="w.id === swarm?.id" /></ul></details>
      </aside><div v-if="swarm" class="one"><One :key="swarm.id" :swarm="swarm" /></div></div>`,
};
