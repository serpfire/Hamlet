// One change that Hamlet built to itself: what was asked, what it changes, what its reader found, and the button that puts it in.
import { computed, inject, ref, shallowRef, watch } from "/vue.js";
import { DiffView } from "/diff.js";
import { Rich } from "/links.js";
import { Act } from "/parts.js";

export const BuildPage = {
  components: { Act, DiffView, Rich },
  props: ["id", "p"],
  setup(props) {
    const hub = inject("hub"), b = shallowRef(null), sure = ref(false);
    const i = computed(() => props.p.waiting.find((x) => x.id === props.id)), live = computed(() => props.p.changes.find((c) => c.improvement === props.id));
    watch(() => props.p, async () => { const got = await hub.read(`/api/loop/self-build?build=${props.id}`); if (got) b.value = got.build ?? {}; }, { immediate: true });
    const held = computed(() => Object.entries(Object.groupBy(b.value?.holds ?? [], (h) => h.does)).map(([does, some]) => `${does[0].toUpperCase()}${does.slice(1)}: ${some.map((h) => h.file).join(", ")}`));
    // The first line says why. What the tests printed comes after it.
    const refused = computed(() => { const [why, ...rest] = (b.value?.refused ?? "").split("\n"); return [why, rest.join("\n")]; });
    return { b, sure, i, live, held, refused, guarded: computed(() => held.value.length > 0 || Boolean(b.value?.loosens)) };
  },
  template: `<section><a class="back" href="#progress">‹ Progress</a><p class="mute">Improvement {{ id }}</p><p v-if="!b" class="empty">Reading…</p><template v-else><h1>{{ b.title }}</h1>
      <p v-if="live">It is live. <a :href="'#progress/' + live.id">See what it did</a></p><p v-else-if="i?.stage === 'in'">It is put in, and live once {{ b.again ? "Hamlet has started again" : "you have started Hamlet again: until then the version from before goes on" }}.</p><p v-else-if="!b.commit" class="mute">Nothing is built here that waits for you.</p></template></section>
    <template v-if="b?.commit"><section v-if="guarded"><h2>This changes what keeps agents in bounds or measures results</h2><p v-if="b.loosens">{{ b.loosens }}</p><ul v-if="held.length"><li v-for="h in held" :key="h">{{ h }}</li></ul></section>
    <section v-if="i?.stage === 'ready'"><template v-if="b.refused"><p>The last time it was not put in: {{ refused[0] }}</p><details v-if="refused[1]"><summary>What the tests printed</summary><pre>{{ refused[1] }}</pre></details></template>
      <div class="row"><Act v-if="!guarded" label="Put it in" tool="put_in_build" :args="{ improvement: id }" main /><button v-else-if="!sure" @click="sure = true">Put it in</button><Act v-else label="This changes what keeps agents in bounds. Put it in all the same" tool="put_in_build" :args="{ improvement: id, guards: 'yes' }" undo /><Act v-if="b.refused" label="Build again" tool="build_here" :args="{ improvement: id }" /></div>
      <p class="mute">Hamlet runs what tests are left, which can take some minutes{{ b.again ? ", and then starts again" : ". After that you start Hamlet again by hand, since nothing here does" }}.</p></section>
    <section v-if="b.back"><h2>The way back</h2><p>Stop Hamlet, run this in a terminal, and start Hamlet again:</p><p><code>{{ b.back }}</code></p><p v-if="b.after">{{ b.after === 1 ? "One later change is" : b.after + " later changes are" }} installed on top of it, and this takes {{ b.after === 1 ? "that" : "those" }} back too.</p></section>
    <section><h2>What Hamlet does with it</h2><Rich :text="b.said" /></section>
    <section><h2>What its reader found</h2><p v-if="!b.findings.length">Nothing.</p><ul v-else><li v-for="(f, n) in b.findings" :key="n">{{ f.problem }} {{ f.harm }} <span class="mute">{{ f.file }}, line {{ f.line }}</span></li></ul></section>
    <section><h2>Tests</h2><p v-if="!b.notHere.length">All tests passed.</p><template v-else><p>These could not run in full while it was built, with or without the change, because agents' code is fenced in. They run when you put it in. All others passed.</p><ul><li v-for="t in b.notHere" :key="t">{{ t }}</li></ul></template></section>
    <section><h2>The change</h2><DiffView v-if="b.files" :files="b.files" /><p v-else>It can't be shown: the copy it was built in is gone.</p></section></template>
    <section v-if="b?.why"><h2>Why</h2><Rich :text="b.why" /></section>`,
};
