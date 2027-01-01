// Room: what fills this computer, whether new work can start, what it all costs, and what runs on it now. The Work screen opens it from the one line that sums it up.
import { computed, inject } from "/vue.js";
import { held, some } from "/hands.js";
import { Go } from "/links.js";
import { agents, now } from "/now.js";
import { long, planName, SessionRow, short, size } from "/parts.js";
import { Said } from "/write.js";

/** The plan that builds, its week, and how many places are free. */
export function useRoom(hub) {
  const s = hub.state, plan = computed(() => s.value.plans.find((p) => p.active && p.provider === s.value.main)), week = computed(() => plan.value?.levels.find((l) => /^Week \(all|^Current week/.test(l.name)));
  const taken = computed(() => agents.value?.hands.filter((h) => !["answer", "stopped"].includes(h.doing)).length ?? null), free = computed(() => (taken.value === null ? null : Math.max(0, s.value.slots - taken.value)));
  const stops = computed(() => held(s.value)), says = computed(() => [stops.value ? "No room for new work" : free.value === null ? "Room" : free.value === 0 ? "All places taken" : some(free.value, "place free", "places free"), ...(week.value ? [`${week.value.used}% of the week used`] : [])].join(", "));
  return { plan, week, free, stops, says };
}

export const Room = {
  components: { Go, Said, SessionRow },
  setup() {
    const hub = inject("hub"), s = hub.state, room = useRoom(hub);
    const day = computed(() => { const all = agents.value.day, sum = all.reduce((n, d) => n + d.tokens, 0); return { sum, parts: all.map((d) => ({ ...d, share: sum === 0 ? 0 : d.tokens / sum })) }; });
    return {
      ...room, hub, s, got: agents, now, short, size, long, some, planName, day, starts: computed(() => room.week.value?.resets.replace(/ \(.+\)$/, "")), memory: computed(() => s.value.sessions.reduce((n, p) => n + p.memory, 0)),
      costly: computed(() => [...agents.value.hands].sort((a, b) => b.tokens - a.tokens).slice(0, 6)), letters: computed(() => s.value.messages.slice(0, 20)),
      WHO: { builders: "Building", reviewers: "Reviewing", hamlet: "Hamlet itself" }, uses: (u) => (u.task ? hub.title(u.task) : u.what.startsWith("Test") ? "Tests of the next batch" : u.what),
      name: (id) => (s.value.tasks.some((t) => t.id === id) ? hub.title(id) : { owner: "You", harness: "Harness", reviewer: "Reviewer", orchestrator: "Hamlet" }[id] ?? id),
    };
  },
  template: `<p v-if="!got" class="empty">Reading…</p><template v-else>
    <div class="gauges">
      <section><h2>Places</h2><p class="big" :class="{ warn: stops }">{{ stops ? "No room for new work" : free === 0 ? "All " + s.slots + " taken" : free + " of " + s.slots + " free" }}</p><p v-if="stops" class="mute">{{ stops }}</p><p v-if="got.next.length || got.held" class="mute">{{ got.next.length }} ready to start, {{ some(got.held, "waits", "wait") }} for other work.</p></section>
      <section><h2>This computer</h2><p class="big" :class="{ warn: s.crowded || got.room.waiting }">{{ s.crowded || got.room.waiting ? "Full" : "Has room" }}</p><p v-if="got.room.waiting" class="mute">{{ some(got.room.waiting, "test run waits", "test runs wait") }} for room, the longest for {{ long(now - got.room.longest) }}.</p>
        <ul v-if="got.users.length" class="uses"><li v-for="u in got.users.slice(0, 3)" :key="u.what"><span>{{ uses(u) }}</span><span class="mute">{{ (u.cpu / 100).toFixed(1) }} cores, {{ size(u.memory) }}</span></li></ul></section>
      <section><h2>{{ week ? "This week" : "Last 24 hours" }}</h2><p class="big">{{ week ? week.used + "% used" : short(day.sum) + " tokens" }}</p><p v-if="week" class="mute">{{ planName(plan) }} starts over {{ starts }}.</p>
        <div class="bar" role="img" :aria-label="day.parts.map((d) => WHO[d.who] + ' ' + Math.round(d.share * 100) + '%').join(', ')"><i v-for="d in day.parts" :key="d.who" :class="d.who" :style="{ flex: d.tokens }"></i></div><ul class="legend"><li v-for="d in day.parts" :key="d.who" :class="d.who">{{ WHO[d.who] }} {{ Math.round(d.share * 100) }}%</li></ul><p v-if="week" class="mute">{{ short(day.sum) }} tokens in the last 24 hours</p></section></div>
    <section class="more"><details v-if="got.next.length"><summary>Ready to start <span class="mute">{{ got.next.length }}</span></summary><ul class="lines"><li v-for="id in got.next" :key="id"><Go :to="{ kind: 'task', id }">{{ hub.title(id) }}</Go></li></ul></details>
      <details><summary>Most tokens, of what is being built</summary><ul class="list"><li v-for="h in costly" :key="h.task"><Go :to="{ kind: 'task', id: h.task }">{{ hub.title(h.task) }}</Go><span class="mute">{{ short(h.tokens) }} tokens<template v-if="got.typical">, a typical change takes {{ short(got.typical) }}</template></span></li></ul></details>
      <details><summary>Programs on this computer <span class="mute">{{ s.sessions.length }}, {{ size(memory) }}</span></summary><p class="mute">Open one to watch it live. Closing an agent stops its change until it is started again. A test or a reviewer that is closed runs again.</p><ul class="lines"><SessionRow v-for="p in s.sessions" :key="p.pid" :p="p" /></ul></details>
      <details><summary>Messages between agents <span class="mute">{{ letters.length }}</span></summary><ul class="lines"><li v-for="m in letters" :key="m.id"><details><summary>{{ name(m.sender) }} to {{ name(m.recipient) }} <span class="mute">{{ m.kind }}</span></summary><Said :text="m.body" :to="m.sender.includes('/') ? m.sender : m.recipient" /></details></li></ul></details></section></template>`,
};
