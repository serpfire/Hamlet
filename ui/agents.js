// The agents: what each change in hand is doing, what is odd about it, what fills this computer, and what it all costs.
import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { grouped, headline, held, some, stands } from "/hands.js";
import { Go } from "/links.js";
import { Act, ago, long, planName, Preview, SessionRow, short, size } from "/parts.js";
import { Said } from "/write.js";

const hour = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const HandRow = {
  components: { Act, Go, Preview },
  props: { h: Object, now: Number, grouped: Boolean },
  setup(props) {
    const hub = inject("hub"), open = ref(false);
    return { hub, open, stands, ago, long, short, hour, time: computed(() => (props.h.since === null ? null : long(Math.max(0, props.now - props.h.since)))) };
  },
  template: `<li class="hand"><div class="hand-main"><Go :to="{ kind: 'task', id: h.task }" class="goal">{{ hub.title(h.task) }}</Go>
      <p v-for="o in h.odd" :key="o.kind" :class="o.kind === 'stopped' ? 'bad' : 'warn'">{{ o.text }}</p>
      <p v-if="h.last && h.doing !== 'stopped'" class="mute">{{ ago(h.last.at)[0].toUpperCase() + ago(h.last.at).slice(1) }}: {{ h.last.text }}</p><p v-if="h.looks" class="mute">Hamlet looks at it again at {{ hour(h.looks) }}.</p></div>
    <div class="hand-step"><strong v-if="!grouped || (h.doing === 'review' && h.reviewers.length)">{{ stands(h) }}</strong><span class="mute">{{ time ? "For " + time : "" }}<template v-if="h.usual && ['build', 'test', 'review'].includes(h.doing)">, usually {{ long(h.usual) }}</template></span><span class="mute">{{ h.tokens ? short(h.tokens) + " tokens" : "Tokens not counted yet" }}<template v-if="h.tries > 1">, try {{ h.tries }}</template></span></div>
    <div class="hand-do"><Preview v-if="h.asks === 'screen'" :task="h.task" main /><Act label="Message" tool="message_task" :args="{ task: h.task }" needs="body" />
      <Act v-if="h.doing === 'stopped'" label="Try again" tool="retry_task" :args="{ task: h.task }" /><button v-else-if="!open" @click="open = true">Stop</button></div>
    <div v-if="open" class="hand-stop"><p>Its agent stops now, and its work so far is kept. It stays stopped until you or Hamlet starts it again. Say why, so Hamlet knows what to do with it.</p><Act label="Stop this agent" tool="stop_task" :args="{ task: h.task }" needs="why" /><button @click="open = false">Leave it running</button></div></li>`,
};

export const Agents = {
  components: { Act, Go, HandRow, Said, SessionRow },
  setup() {
    const hub = inject("hub"), s = hub.state, got = shallowRef(null), now = ref(Date.now());
    let busy = false;
    const read = async () => {
      if (busy) return;
      busy = true;
      const fresh = await hub.read("/api/agents");
      busy = false;
      if (fresh) [got.value, now.value] = [fresh, Date.now()];
    };
    let timer;
    onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 10_000)));
    onUnmounted(() => clearInterval(timer));
    watch(s, read, { immediate: true });
    const plan = computed(() => s.value.plans.find((p) => p.active && p.provider === s.value.main)), week = computed(() => plan.value?.levels.find((l) => /^Week \(all|^Current week/.test(l.name)));
    const day = computed(() => { const all = got.value.day, sum = all.reduce((n, d) => n + d.tokens, 0); return { sum, parts: all.map((d) => ({ ...d, share: sum === 0 ? 0 : d.tokens / sum })) }; });
    return {
      starts: computed(() => week.value?.resets.replace(/ \(.+\)$/, "")), hub, s, got, now, short, size, long, some, planName, plan, week, day, headline, held: computed(() => held(s.value)), groups: computed(() => grouped(got.value.hands)),
      places: computed(() => got.value.hands.filter((h) => !["answer", "stopped"].includes(h.doing)).length), memory: computed(() => s.value.sessions.reduce((n, p) => n + p.memory, 0)),
      costly: computed(() => [...got.value.hands].sort((a, b) => b.tokens - a.tokens).slice(0, 6)), letters: computed(() => s.value.messages.slice(0, 20)),
      WHO: { builders: "Building", reviewers: "Reviewing", hamlet: "Hamlet itself" }, uses: (u) => (u.task ? hub.title(u.task) : u.what.startsWith("Test") ? "Tests of the next batch" : u.what),
      name: (id) => (s.value.tasks.some((t) => t.id === id) ? hub.title(id) : { owner: "You", harness: "Harness", reviewer: "Reviewer", orchestrator: "Hamlet" }[id] ?? id),
    };
  },
  template: `<section v-if="!got"><h1>Agents</h1><p class="empty">Reading…</p></section><template v-else>
    <section><h1>{{ some(got.hands.length, "change", "changes") }} in progress</h1><p>{{ headline(got.hands) }}</p></section>
    <div class="gauges">
      <section><h2>This computer</h2><p class="big" :class="{ warn: s.crowded || got.room.waiting }">{{ s.crowded ? "No room for new work" : got.room.waiting ? "No room for more tests" : "Has room" }}</p><p v-if="got.room.waiting" class="mute">{{ some(got.room.waiting, "test run waits", "test runs wait") }} for room, the longest for {{ long(now - got.room.longest) }}.</p><p v-if="held" class="mute">{{ held }}</p>
        <ul v-if="got.users.length" class="uses"><li v-for="u in got.users.slice(0, 3)" :key="u.what"><span>{{ uses(u) }}</span><span class="mute">{{ (u.cpu / 100).toFixed(1) }} cores, {{ size(u.memory) }}</span></li></ul></section>
      <section><h2>Room for new work</h2><p class="big">{{ places >= s.slots ? "All " + s.slots + " places taken" : some(s.slots - places, "place free", "places free") }}</p><p class="mute">{{ got.next.length ? some(got.next.length, "change is", "changes are") + " ready to start" : "Nothing is ready to start" }}, and {{ some(got.held, "waits", "wait") }} for other work.</p></section>
      <section><h2>What it costs</h2><p class="big">{{ week ? week.used + "%" : short(day.sum) }}</p><p v-if="week" class="mute">of this week is used on {{ planName(plan) }}. It starts over {{ starts }}.</p><p class="mute">{{ short(day.sum) }} tokens in the last 24 hours:</p>
        <div class="bar" role="img" :aria-label="day.parts.map((d) => WHO[d.who] + ' ' + Math.round(d.share * 100) + '%').join(', ')"><i v-for="d in day.parts" :key="d.who" :class="d.who" :style="{ flex: d.tokens }"></i></div><ul class="legend"><li v-for="d in day.parts" :key="d.who" :class="d.who">{{ WHO[d.who] }} {{ Math.round(d.share * 100) }}%</li></ul></section></div>
    <section v-if="groups.yours.length"><h2>Needs you</h2><ul class="hands"><HandRow v-for="h in groups.yours" :key="h.task" :h="h" :now="now" /></ul></section>
    <section v-if="groups.odd.length"><h2>Worth a look</h2><ul class="hands"><HandRow v-for="h in groups.odd" :key="h.task" :h="h" :now="now" /></ul></section>
    <section v-for="g in groups.rest" :key="g.doing"><h2>{{ g.name }} <span class="mute">{{ g.hands.length }}</span></h2><ul class="hands"><HandRow v-for="h in g.hands" :key="h.task" :h="h" :now="now" grouped /></ul></section>
    <section v-if="got.next.length"><h2>Ready to start</h2><p class="mute">{{ held ?? "The next free place goes to one of these." }}</p><ul class="lines"><li v-for="id in got.next" :key="id"><Go :to="{ kind: 'task', id }">{{ hub.title(id) }}</Go></li></ul></section>
    <section class="more"><details><summary>Most tokens, of the changes in progress</summary><ul class="list"><li v-for="h in costly" :key="h.task"><Go :to="{ kind: 'task', id: h.task }">{{ hub.title(h.task) }}</Go><span class="mute">{{ short(h.tokens) }} tokens<template v-if="got.typical">, a typical change takes {{ short(got.typical) }}</template></span></li></ul></details>
      <details><summary>Programs on this computer <span class="mute">{{ s.sessions.length }}, {{ size(memory) }}</span></summary><p class="mute">Open one to watch it live. Closing an agent stops its change until it is started again. A test or a reviewer that is closed runs again.</p><ul class="lines"><SessionRow v-for="p in s.sessions" :key="p.pid" :p="p" /></ul></details>
      <details><summary>Messages between agents <span class="mute">the last {{ letters.length }}</span></summary><ul class="lines"><li v-for="m in letters" :key="m.id"><details><summary>{{ name(m.sender) }} to {{ name(m.recipient) }} <span class="mute">{{ m.kind }}</span></summary><Said :text="m.body" :to="m.sender.includes('/') ? m.sender : m.recipient" /></details></li></ul></details></section></template>`,
};
