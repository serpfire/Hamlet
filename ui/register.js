// The parts of Hamlet, what each costs and catches, and the tests that leave one out or add one. A tap here is what starts a test and what keeps its result.
import { computed, inject, shallowRef, watch } from "/vue.js";
import { Act, ago, Fold, short } from "/parts.js";

const WORDS = { better: "Better", mixed: "At a cost", worse: "Worse", "better, but less than promised": "Better, but less than promised", unsure: "Can't tell", "no harm seen": "No harm seen", stopped: "Stopped" };
const isIdea = (part) => part.startsWith("idea:");
/** What a test that left a part out says is about doing without it. */
const verdict = (part, state) => (state === "worse" && !isIdea(part) ? "Worse without it" : WORDS[state]);
const times = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const did = (r, days) => `In ${days} days: ${r.times === 0 ? "nothing of it in the log" : [
  `acted ${times(r.times, "time", "times")}`, r.cost === null ? "what it costs isn't in the log" : `used ${short(r.cost.tokens)} tokens and ${times(Math.round(r.cost.minutes), "minute", "minutes")}`,
  r.catches === null ? "what it catches isn't in the log" : `caught ${r.catches}${r.lastCatch === null ? "" : `, the last ${ago(r.lastCatch)}`}`,
].join(" · ")}`;
/** A part is proven only by a test that ended worse without it. */
const proven = (p) => (p === null ? "none yet" : `${p.model ?? "a model the log doesn't name"}, with more ${p.worse.join(" and ")} without it`);
const tested = (r) => `Last test: ${r.last === null ? "none yet" : `${verdict(r.key, r.last.state).toLowerCase()}, ${ago(r.last.at)}${r.last.kept ? ", and kept so" : ""}`} · Proven on: ${proven(r.proven)}`;

export const Register = {
  components: { Act, Fold },
  setup() {
    const hub = inject("hub"), r = shallowRef(null);
    watch(hub.state, async () => { const got = await hub.read("/api/loop/register"); if (got?.rows) r.value = got; }, { immediate: true });
    return { r, ago, did, isIdea, tested, verdict, full: computed(() => r.value.running.length >= r.value.most) };
  },
  template: `<section v-if="r"><Fold name="progress.tests" title="In a test" :count="r.running.length">
      <p class="mute">Every second task goes without the part, or has it when it is a new idea. The rest go on as before. A test looks at 100 and at 200 tasks a side.</p>
      <p class="mute">Each result says the smallest rise that would most likely have been seen. With six tests, a lucky win is likely enough that a winner should be looked at again on hidden cases.</p>
      <ul v-if="r.running.length || r.untried.length || r.ended.length" class="items">
        <li v-for="t in r.running" :key="t.part"><div><strong>{{ t.title }}</strong><p class="mute">{{ isIdea(t.part) ? "New idea" : "Left out" }} for every second task, begun {{ ago(t.began) }}: {{ t.has }} of {{ t.aim }} finished tasks with it, {{ t.not }} of {{ t.aim }} without</p><p v-for="w in t.told" :key="w" class="mute">{{ w }}</p></div><Act label="Stop" tool="end_part_test" :args="{ part: t.part }" undo /></li>
        <li v-for="t in r.untried" :key="t.part"><div><strong>{{ t.title }}</strong><p class="mute">Built, and off for every task until it is tested</p><p v-for="w in t.told" :key="w" class="mute">{{ w }}</p></div><Act v-if="!full" label="Test it" tool="test_part" :args="{ part: t.part }" /></li>
        <li v-for="t in r.ended" :key="t.part"><div><strong>{{ t.title }}</strong> <span class="verdict" :class="t.state.replace(/\\W+/g, '-')">{{ verdict(t.part, t.state) }}</span><p class="mute">Ended {{ ago(t.at) }}{{ t.kept ? (isIdea(t.part) ? ". Kept: on for every task" : ". Kept: left out for every task") : ". All is as it was before the test" }}</p><p v-for="w in t.told" :key="w" class="mute">{{ w }}</p></div>
          <Act v-if="t.kept" label="Take back" tool="end_part_test" :args="{ part: t.part }" undo /><Act v-else-if="t.may" :label="isIdea(t.part) ? 'Keep it on' : 'Keep it out'" tool="keep_part" :args="{ part: t.part }" /></li>
      </ul></Fold></section>
    <section v-if="r"><Fold name="progress.register" title="Parts of Hamlet" :count="r.rows.length"><ul class="items">
        <li v-for="x in r.rows" :key="x.key"><div><strong>{{ x.name }}</strong><p>{{ x.prevents }}</p><p class="mute">{{ x.where }}{{ x.on ? "" : " · off" }}</p><p class="mute">{{ did(x, r.days) }}</p><p class="mute">{{ x.testing ? "In a test now" : tested(x) }}</p><p v-if="x.unsplit" class="mute">No test can leave it out: {{ x.unsplit }}</p></div>
          <Act v-if="x.on && !x.testing && !x.unsplit && !full" label="Test without it" tool="test_part" :args="{ part: x.key }" /></li>
      </ul></Fold></section>`,
};
