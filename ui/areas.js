// What Hamlet works on first: the owner's areas in their order, to drag or move, and how far each epic in one is.
import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { Go } from "/links.js";

const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const left = (n) => n.built + n.going + n.stuck + n.ready + n.waits;
const words = (n) => [[n.built, "built and landing"], [n.going, "being built"], [n.stuck, "held up"], [n.ready, "can start now"], [n.waits, "waiting for other work", "waiting for other work"]].filter(([x]) => x > 0).map(([x, what]) => `${x} ${what}`).join(", ");
const date = (by) => new Date(`${by}T12:00`);
/** The date an area is due, with the days until then. */
const due = (by) => {
  const days = Math.round((date(by) - new Date().setHours(12, 0, 0, 0)) / 86_400_000), on = date(by).toLocaleDateString([], { month: "short", day: "numeric" });
  return { late: days < 0, text: days < 0 ? `was due ${on}` : `due ${on}, ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}` };
};
/** The list with one thing moved to another place. */
export const moved = (list, from, to) => { const rest = list.filter((_, i) => i !== from); return [...rest.slice(0, to), list[from], ...rest.slice(to)]; };

const Bar = { props: ["n"], setup: () => ({ left, words }), template: `<div class="bar" role="img" :aria-label="n.done + ' done, ' + (words(n) || 'nothing left')"><i class="d" :style="{ flex: n.done }"></i><i class="b" :style="{ flex: n.built }"></i><i class="r" :style="{ flex: n.going }"></i><i class="f" :style="{ flex: n.stuck }"></i><i :style="{ flex: n.ready + n.waits }"></i></div>` };

const One = {
  components: { Bar, Go },
  props: ["area", "view", "place", "count"],
  emits: ["move", "first", "off", "due"],
  setup(props) {
    const all = ref(false), open = computed(() => props.view.epics.filter((e) => left(e) > 0));
    return { all, left, words, some, due, open, finished: computed(() => props.view.epics.filter((e) => left(e) === 0)), rows: computed(() => (all.value ? open.value : open.value.slice(0, 10))) };
  },
  template: `<section><a href="#work" class="all-swarms">All areas</a><h2 :class="{ story: area.name.length > 60 }">{{ area.name }}</h2>
      <div class="row"><button v-if="place > 0" @click="$emit('move', place - 1)">Move up</button><button v-if="place < count - 1" @click="$emit('move', place + 1)">Move down</button><label class="due">Due<input type="date" :value="area.by" @change="$emit('due', $event.target.value || null)" /></label><button class="undo" @click="$emit('off')">Take off the list</button></div>
      <template v-if="view"><Bar :n="view" /><p><strong>{{ left(view) }} left</strong>, {{ view.done }} done. {{ view.lately || "None" }} finished in the last 24 hours.</p><p v-if="left(view)" class="mute">{{ words(view) }}</p></template><p v-else class="empty">Reading the tracker…</p></section>
    <template v-if="view"><section v-if="view.next.length"><h3>Starts next</h3><ol class="next"><li v-for="n in view.next" :key="n.id"><Go :to="{ kind: 'item', id: 'issue:' + n.id }">{{ n.title }}</Go></li></ol></section>
      <section><h3>Epics</h3><p v-if="!left(view)" class="empty">{{ view.done ? "Everything in it is done." : "All its work is counted in an area above it. Move this one up to have it done first." }}</p>
        <ul class="epics"><li v-for="e in rows" :key="e.id"><div><Go :to="{ kind: 'item', id: 'issue:' + e.id }">{{ e.title }}</Go><p class="mute">{{ words(e) }}</p></div><div class="far"><span>{{ e.done }} of {{ e.done + left(e) }}</span><Bar :n="e" /></div><button @click="$emit('first', e)">Do first</button></li>
          <li v-if="view.singles && left(view.singles) && (all || open.length <= 10)"><div><span>Single changes in no epic</span><p class="mute">{{ words(view.singles) }}</p></div><div class="far"><span>{{ view.singles.done }} of {{ view.singles.done + left(view.singles) }}</span><Bar :n="view.singles" /></div></li></ul>
        <div v-if="open.length > 10 && !all" class="row"><button @click="all = true">Show all {{ open.length }}</button></div>
        <p v-if="view.outside" class="mute">{{ some(view.outside, "change", "changes") }} from outside this area {{ view.outside === 1 ? "is" : "are" }} counted too, because work in it waits for {{ view.outside === 1 ? "it" : "them" }}.</p>
        <details v-if="finished.length"><summary>{{ some(finished.length, "epic is", "epics are") }} finished</summary><ul class="epics"><li v-for="e in finished" :key="e.id"><Go :to="{ kind: 'item', id: 'issue:' + e.id }">{{ e.title }}</Go><div class="far"><span>{{ e.done }} of {{ e.done }}</span></div></li></ul></details></section></template>`,
};

export const Areas = {
  components: { Bar, One },
  setup() {
    const hub = inject("hub"), s = hub.state, seen = shallowRef(null), wrong = ref(""), dragged = ref(null), draft = shallowRef(null), list = ref(null), find = ref("");
    let turn = 0;
    const read = async () => {
      const mine = (turn += 1);
      try {
        const reply = await fetch("/api/areas"), got = await reply.json();
        if (!reply.ok) throw new Error(got.error);
        // An answer about the order before this one must not come out on top.
        if (mine === turn) [seen.value, wrong.value] = [got, ""];
      } catch (error) {
        if (mine === turn) wrong.value = error.message;
      }
    };
    // The tracker takes seconds to answer, so the counts it gave last stand here until it does.
    const recall = async () => {
      const reply = await fetch("/api/areas?last"), { last } = await reply.json();
      if (last && !seen.value) seen.value = last;
    };
    let timer;
    onMounted(() => (recall().catch((error) => console.error("the last counts:", error)), (timer = setInterval(read, 60_000))));
    onUnmounted(() => clearInterval(timer));
    // The order is the one the harness holds now, also when it was changed in the chat. Only the counts are read apart from it.
    watch(() => JSON.stringify(s.value.areas), read, { immediate: true });
    const areas = computed(() => draft.value ?? s.value.areas), viewOf = (a) => seen.value?.areas.find((v) => v.items.join() === a.items.join());
    const save = async (next, said) => {
      draft.value = next;
      await hub.act("set_areas", { areas: next.map(({ name, items, by }) => ({ name, items, ...(by ? { by } : {}) })) }, said);
      draft.value = null;
    };
    const move = (from, to) => save(moved(areas.value, from, to), `“${areas.value[from].name}” is now number ${to + 1}`);
    const grab = (e, i) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      [dragged.value, draft.value] = [i, areas.value];
    };
    const drag = (e) => {
      if (dragged.value === null) return;
      const rows = [...list.value.children].map((r) => r.getBoundingClientRect()), at = dragged.value;
      const to = rows.findIndex((r, i) => (i < at ? e.clientY < r.top + r.height / 2 : i > at && e.clientY > r.top + r.height / 2));
      if (to >= 0) [draft.value, dragged.value] = [moved(draft.value, at, to), to];
    };
    const drop = (keep) => {
      if (dragged.value === null) return;
      const at = dragged.value, next = draft.value, changed = next.some((a, i) => a !== s.value.areas[i]);
      dragged.value = null;
      if (keep && changed) save(next, `“${next[at].name}” is now number ${at + 1}`);
      else draft.value = null;
    };
    const picked = computed(() => { const i = areas.value.findIndex((a) => a.items[0] === hub.route.part); return i < 0 ? 0 : i; });
    const add = (e, first) => save(first ? [{ name: e.title, items: [e.id], by: null }, ...areas.value] : [...areas.value, { name: e.title, items: [e.id], by: null }], first ? "Put first" : "Added to the list");
    return {
      hub, s, wrong, areas, viewOf, dragged, list, find, grab, drag, drop, move, picked, left, due, add, some,
      off: (i) => save(areas.value.filter((_, x) => x !== i), "Taken off the list"),
      setDue: (i, by) => save(areas.value.map((a, x) => (x === i ? { ...a, by } : a)), "Due date"),
      others: computed(() => (seen.value?.others ?? []).filter((o) => o.title.toLowerCase().includes(find.value.trim().toLowerCase()))),
      key: (e, i) => { const to = i + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0); if (to !== i && to >= 0 && to < areas.value.length) (e.preventDefault(), move(i, to)); },
    };
  },
  template: `<div class="swarms areas" :class="{ picked: hub.route.part }"><aside aria-label="Areas, the first one first">
      <div><h2 data-part tabindex="-1">What comes first</h2><p class="mute">Hamlet starts new work from the top. When an area has nothing ready, it takes from the next. Work it has already started carries on.</p></div>
      <p v-if="wrong" class="said">The tracker could not be read: {{ wrong }}</p>
      <p v-if="!areas.length && s.waitsForChoice" class="mute">The list is empty, so Hamlet starts no issue by itself. Add an epic here, or pick issues under Ready to build and press Build.</p>
      <p v-else-if="!areas.length" class="warn">The list is empty, so Hamlet takes from all the work there is.</p>
      <ol ref="list"><li v-for="(a, i) in areas" :key="a.items[0]" class="swarm-row area-row" :class="{ now: i === picked, held: i === dragged }">
          <button class="grip" :aria-label="'Move ' + a.name + ', number ' + (i + 1) + '. Use the up and down arrow keys'" @pointerdown="grab($event, i)" @pointermove="drag" @pointerup="drop(true)" @pointercancel="drop(false)" @keydown="key($event, i)"><svg viewBox="0 0 12 20" aria-hidden="true"><path d="M3 3h.01M9 3h.01M3 10h.01M9 10h.01M3 17h.01M9 17h.01" /></svg></button><span class="place">{{ i + 1 }}</span>
          <a :href="'#work/' + a.items[0]" :aria-current="i === picked ? 'page' : null"><span class="goal">{{ a.name }}</span><Bar v-if="viewOf(a)" :n="viewOf(a)" /><span class="mute"><template v-if="viewOf(a)">{{ left(viewOf(a)) }} left</template><template v-if="viewOf(a) && a.by">, </template><span v-if="a.by" :class="{ warn: due(a.by).late }">{{ due(a.by).text }}</span></span></a></li></ol>
      <details><summary>Add an epic to the list</summary><input v-model="find" type="search" aria-label="Find an epic" placeholder="Find an epic by its words" />
        <p v-if="!others.length" class="empty">{{ find ? "No epic has these words." : "Every open epic is on the list." }}</p>
        <ul><li v-for="o in others" :key="o.id" class="swarm-row other"><div><span class="goal">{{ o.title }}</span><span class="mute">{{ o.left }} left<template v-if="o.aside">, set aside for now</template></span></div><button v-if="!o.aside" @click="add(o)">Add</button></li></ul></details>
    </aside><div v-if="areas[picked]" class="one"><One :key="areas[picked].items[0]" :area="areas[picked]" :view="viewOf(areas[picked])" :place="picked" :count="areas.length" @move="move(picked, $event)" @first="add($event, true)" @off="off(picked)" @due="setDue(picked, $event)" /></div></div>`,
};
