// What Hamlet works on first: the owner's areas in their order, how it is changed and sent, and what the tracker says of each. The board shows them as Up next.
import { computed, inject, nextTick, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { Go } from "/links.js";
import { ask } from "/parts.js";

export const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const left = (n) => n.built + n.going + n.stuck + n.ready + n.waits;
const date = (by) => new Date(`${by}T12:00`);
/** The date an area is due, with the days until then. */
export const due = (by) => {
  const days = Math.round((date(by) - new Date().setHours(12, 0, 0, 0)) / 86_400_000), on = date(by).toLocaleDateString([], { month: "short", day: "numeric" });
  return { late: days < 0, text: days < 0 ? `was due ${on}` : `due ${on}, ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}` };
};
/** The owner's list with one thing in this place, at the end with Infinity, or taken out with -1. An issue is in the list once, so one that several are an area with leaves the others there. */
export const putIn = (was, id, to, name) => {
  const mine = was.find((a) => a.items.join(" ") === id) ?? { name, items: [id], by: null }, rest = was.filter((a) => a !== mine).map((a) => (a.items.includes(id) ? { ...a, items: a.items.filter((x) => x !== id) } : a)).filter((a) => a.items.length > 0), at = Math.min(to, rest.length);
  return to < 0 ? rest : [...rest.slice(0, at), mine, ...rest.slice(at)];
};
/** The newest list that was set on any page and is on its way to Hamlet. Whatever is changed meanwhile is a change of that one. */
const sent = shallowRef(null);
export const areasNow = (hub) => sent.value ?? hub.state.value.areas;
let going = null, after = null;
const sameAs = (a, b) => JSON.stringify(a?.map(({ name, items, by }) => [name, items, by ?? null])) === JSON.stringify(b?.map(({ name, items, by }) => [name, items, by ?? null]));
/** Has Hamlet hold this list, and says what is changed by it, in words or with what finds them. One is sent at a time, as an older one that took longer would else come out on top, and of those that
    wait only the newest. With `was`, what the list was before, it can be undone for as long as the words stand there. */
export const setAreas = (hub, list, said, was) => {
  const undo = async () => {
    if (!sameAs(areasNow(hub), list)) return hub.say("Up next was changed again since, so nothing was undone", true);
    await setAreas(hub, was, "Up next is as it was before"), await nextTick();
    // The button that was pressed is gone with the words.
    if (document.activeElement === document.body) document.querySelector('[data-col="next"] h2')?.focus({ preventScroll: true });
  };
  const send = async () => {
    const ok = await hub.act("set_areas", { areas: list.map(({ name, items, by }) => ({ name, items, ...(by ? { by } : {}) })) });
    if (ok && after === null) hub.say(typeof said === "function" ? await said() : said, false, was && undo);
    return ok;
  };
  sent.value = list;
  if (going !== null) return new Promise((done) => (after?.done(true), (after = { send, done })));
  const run = (one) => (going = one().finally(() => { const next = after; (going = null), (after = null); if (next) run(next.send).then(next.done, () => next.done(false)); else sent.value = null; }));
  return run(send);
};

/** What the tracker says of each area, read once for all that shows it. It takes seconds to answer, so what it said last stands here until it does. */
const seen = shallowRef(null), wrong = ref("");
let turn = 0, shows = 0, timer, readFor = null;
async function read() {
  const mine = (turn += 1);
  // An answer about the order before this one must not come out on top.
  try { const got = await ask("/api/areas"); if (mine === turn) [seen.value, wrong.value] = [got, ""]; } catch (error) { if (mine === turn) wrong.value = error.message; }
}
const useSeen = (hub) => {
  if (!seen.value) ask("/api/areas?last").then(({ last }) => (seen.value ??= last ?? null), (error) => console.error("the last counts:", error));
  if ((shows += 1) === 1) timer = setInterval(read, 60_000);
  onUnmounted(() => { if ((shows -= 1) === 0) clearInterval(timer); });
  // Only what was not read for this order yet, as several cards can be open.
  watch(() => JSON.stringify(hub.state.value.areas), (now) => { if (now !== readFor || shows === 1) (readFor = now), read(); }, { immediate: true });
  return seen;
};

/** When something that is up next has to be done. */
export const Due = {
  props: ["id"],
  setup(props) {
    const hub = inject("hub"), at = computed(() => areasNow(hub)?.findIndex((a) => a.items.join(" ") === props.id) ?? -1);
    const set = (by) => { const was = areasNow(hub), a = was[at.value]; return setAreas(hub, was.map((x) => (x === a ? { ...x, by } : x)), `“${a.name}” ${by ? `${due(by).late ? "" : "is "}${due(by).text.split(",")[0]}` : "has no due date now"}`, was); };
    return { hub, areasNow, at, set };
  },
  template: `<label v-if="at >= 0" class="due">Due<input type="date" :value="areasNow(hub)[at].by" @change="set($event.target.value || null)" /></label>`,
};

/** What an opened card of Up next says of its area, once somebody asks: how far it is, and what Hamlet takes from it next. It is read only then, so nothing moves by itself when the tracker answers. */
const Far = {
  components: { Go },
  props: ["id"],
  setup(props) {
    const all = useSeen(inject("hub"));
    return { view: computed(() => all.value?.areas.find((v) => v.items.join(" ") === props.id)), wrong, some };
  },
  template: `<p v-if="wrong" class="said">The tracker could not be read: {{ wrong }}</p><p v-else-if="!view" class="mute">Reading…</p><template v-else><p>{{ view.done }} done, {{ view.lately || "none" }} of them in the last 24 hours.</p><p v-if="view.outside" class="mute">{{ some(view.outside, "issue", "issues") }} from elsewhere {{ view.outside === 1 ? "is" : "are" }} counted too, since it waits for {{ view.outside === 1 ? "it" : "them" }}.</p>
      <template v-if="view.next.length"><p class="mute">Starts next:</p><ol class="next"><li v-for="n in view.next" :key="n.id"><Go :to="{ kind: 'item', id: 'issue:' + n.id }">{{ n.title }}</Go></li></ol></template></template>`,
};
export const Goes = {
  components: { Due, Far },
  props: ["id"],
  setup: () => ({ open: ref(false) }),
  template: `<Due :id="id" /><details class="b-apart" @toggle="open = $event.target.open"><summary>How far it is</summary><Far v-if="open" :id="id" /></details>`,
};

/** Puts a whole epic on the list of what is up next. */
export const AddEpic = {
  setup() {
    const hub = inject("hub"), all = useSeen(hub), find = ref("");
    const add = (e) => { const was = areasNow(hub); setAreas(hub, [...was, { name: e.title, items: [e.id], by: null }], `“${e.title}” is number ${was.length + 1} in Up next`, was); };
    const held = computed(() => new Set((areasNow(hub) ?? []).flatMap((a) => a.items)));
    return { all, find, add, wrong, others: computed(() => (all.value?.others ?? []).filter((o) => !held.value.has(o.id) && o.title.toLowerCase().includes(find.value.trim().toLowerCase()))) };
  },
  template: `<section v-if="all || wrong"><details class="add-epic"><summary>Put an epic up next <span v-if="all" class="mute">{{ all.others.length }}</span></summary><p v-if="wrong" class="said">The tracker could not be read: {{ wrong }}</p><input v-model="find" type="search" aria-label="Find an epic" placeholder="Find an epic by its words" />
      <p v-if="all && !others.length" class="empty">{{ find ? "No epic has these words." : "Every open epic is up next." }}</p>
      <ul class="list"><li v-for="o in others" :key="o.id"><div class="row apart"><span><strong>{{ o.title }}</strong> <span class="mute">{{ o.left }} left<template v-if="o.aside">, set aside for now</template></span></span><button v-if="!o.aside" @click="add(o)">Add</button></div></li></ul></details></section>`,
};
