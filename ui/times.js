// The same work by when it is live: one list down the page, and beside it what has no time yet, each with the one thing that moves it on.
import { computed, inject } from "/vue.js";
import { due } from "/areas.js";
import { step } from "/hands.js";
import { Leg, Loose, Pause } from "/landing.js";
import { Go } from "/links.js";
import { agents } from "/now.js";
import { Act, Preview, word } from "/parts.js";

export const Times = {
  components: { Act, Go, Leg, Loose, Pause, Preview },
  props: { next: Array, building: Array, landing: Object, planned: Array, shipped: Array, standsOf: Function, later: Number },
  setup(props) {
    const hub = inject("hub"), hand = (task) => agents.value?.hands.find((h) => h.task === task), today = computed(() => props.shipped.filter((x) => new Date(x.at).toDateString() === new Date().toDateString()));
    const stuck = (l) => ["yours", "stuck"].includes(props.standsOf(l));
    return { hub, hand, today, due, going: computed(() => props.building.filter((l) => !stuck(l))), stuck: computed(() => props.building.filter(stuck)), says: (l) => (hand(l.task) && step(hand(l.task))) ?? (props.standsOf(l) === "asks" ? "Waiting for another agent" : word(l.state)), keyOf: (a) => a.items.join(" ") };
  },
  template: `<div class="times"><ol class="t-line"><li class="past"><h2>Today</h2><details v-if="today.length" class="b-apart"><summary>{{ today.length }} went live</summary><ul><li v-for="x in today" :key="x.task"><Go :to="{ kind: 'task', id: x.task }" tab="about">{{ x.title }}</Go></li></ul></details><p v-else class="mute">Nothing has gone live yet.</p></li>
        <li v-for="l in landing.legs" :key="l.key" :class="{ now: l.batch }"><h2>{{ l.time.replace(/^Live b/, "B").replace(/^Live a/, "A") }}</h2><Leg :l="l" bare /></li>
        <li v-if="going.length"><h2>After that</h2><article class="board-card l-leg"><div class="b-line"><span class="mute">Building</span></div><ul><li v-for="l in going" :key="l.task"><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go> <span class="mute">{{ says(l) }}</span></li></ul><details v-if="planned.length" class="b-apart"><summary>{{ planned.length }} more to come</summary><ul><li v-for="l in planned" :key="l.task"><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go></li></ul></details></article></li>
        <li v-for="a in next" :key="keyOf(a)" class="far"><h2>{{ a.day ? a.day[0].toUpperCase() + a.day.slice(1) : "No date" }}</h2><a class="board-card t-area" :href="'#work/board/' + encodeURIComponent(keyOf(a).replace(/^part:/, ''))"><strong>{{ a.name }}</strong><span class="mute">{{ a.n === null ? "One issue" : a.n + (a.n === 1 ? " issue" : " issues") }}</span><span v-if="a.by" :class="due(a.by).late || (a.ends && a.ends > new Date(a.by + 'T23:59').getTime()) ? 'warn' : 'mute'">{{ due(a.by).text }}</span></a></li></ol>
      <aside class="t-stuck"><div class="b-top"><h2>No time yet</h2><strong>{{ stuck.length + landing.loose.length }}</strong><Pause /></div>
        <article v-for="l in stuck" :key="l.task" class="board-card b-task" :data-stands="standsOf(l)"><h3><Go :to="{ kind: 'task', id: l.task }" tab="about">{{ l.title }}</Go></h3><p class="b-state"><i></i><b>{{ standsOf(l) === "stuck" ? "Stopped, and Hamlet is on it" : hand(l.task)?.asks === "screen" ? "Needs your look" : "Needs you" }}</b></p><div class="b-do"><Preview v-if="hand(l.task)?.asks === 'screen'" :task="l.task" main /><a v-else-if="standsOf(l) === 'yours'" class="button main" href="#today">See what it needs</a><Act v-else label="Try again" tool="retry_task" :args="{ task: l.task }" /></div></article>
        <Loose v-for="c in landing.loose" :key="c.task" :c="c" acts /><p v-if="!stuck.length && !landing.loose.length" class="mute">Nothing is held up.</p><a v-if="later" class="button" href="#work/board/later">Later, {{ later.toLocaleString("en-US") }}</a></aside></div>`,
};
