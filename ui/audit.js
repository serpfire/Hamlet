// The audit of Hamlet on top of Numbers: what matters most, four numbers, where the time goes, what to fix first and what past fixes
// did. It only draws what `node src/audit/audit.ts` prints, and works nothing out by itself but how a number is written.
import { computed, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { Go } from "/links.js";
import { ask, long, short } from "/parts.js";

const AGAIN = 4000, LATER = 600_000;
const STATES = { early: ["Too early to tell", ""], kept: ["As promised", "better"], partly: ["Less than promised", ""], missed: ["Not seen", "worse"], unjudged: ["Shown, not judged", ""] };
const percent = (n) => `${Math.round(100 * n)}%`;
const written = (value, unit) => (value === null ? "Not measured" : unit === "ms" ? long(value) : unit === "share" ? percent(value) : unit === "tokens" ? short(Math.round(value)) : value.toFixed(1));
const told = (f) => (f.value === null || f.unit !== "per 100" ? written(f.value, f.unit) : `At least ${written(f.value, f.unit)} in 100`);
const UNITS = { quality: "bugs that got past Hamlet", speed: "typical time from made to live", cost: "tokens for each finished task", rework: "went through with nothing sent back" };
/** Whole hours from ten on, since a part of one says nothing more there. */
const spent = (ms) => (ms < 36_000_000 ? long(ms) : `${Math.round(ms / 3_600_000).toLocaleString("en-US")} h`);
const day = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });

export const Audit = {
  components: { Go },
  props: ["days"],
  setup(props) {
    const said = shallowRef(null), wrong = ref("");
    let timer = null, turn = 0;
    const read = async () => {
      const mine = ++turn;
      clearTimeout(timer);
      try {
        const got = await ask(`/api/audit?days=${props.days}`);
        if (mine !== turn) return;
        [said.value, wrong.value] = [got, got.wrong ?? ""];
        if (got.busy || got.wrong) timer = setTimeout(read, got.busy ? AGAIN : LATER);
      } catch (error) {
        if (mine !== turn) return;
        wrong.value = `The audit could not be read, and is asked for again: ${error.message}`;
        timer = setTimeout(read, 4 * AGAIN);
      }
    };
    watch(() => props.days, () => { [said.value, wrong.value] = [null, ""]; read(); }, { immediate: true });
    onUnmounted(() => { turn += 1; clearTimeout(timer); });
    const a = computed(() => said.value?.answer ?? null), all = computed(() => a.value.bars.reduce((n, b) => n + b.wait + b.work, 0) || 1), most = computed(() => Math.max(1, ...a.value.bars.map((b) => b.wait + b.work)));
    return { said, wrong, a, all, most, spent, percent, written, told, day, STATES, UNITS };
  },
  template: `<section class="audit"><p v-if="wrong" class="warn" role="alert">{{ wrong }}</p><p v-else-if="!a" class="empty" role="status">Working out what matters most. This takes up to a minute.</p>
    <template v-if="a"><div><h2 class="most">{{ a.most }}</h2><p class="mute">{{ day(a.from) }} to {{ day(a.to) }}, {{ a.finished }} finished tasks. {{ a.mostBy }}</p></div>
      <dl class="four"><div v-for="f in a.figures" :key="f.key"><dt>{{ f.name }}</dt><dd class="big" :class="{ none: f.value === null }">{{ told(f) }}</dd><dd>{{ UNITS[f.key] }}</dd><dd class="mute">{{ f.note }}<strong v-if="f.few && f.value !== null"> Too few to go by.</strong></dd></div></dl>
      <details v-if="a.bugs?.length"><summary>{{ a.bugs.length === 1 ? "The bug" : "The " + a.bugs.length + " bugs" }} that got past</summary><ul class="proof"><li v-for="b in a.bugs" :key="b.fix"><Go :to="{ kind: 'task', id: b.fix }">{{ b.title }}</Go><span class="mute">mends <Go :to="{ kind: 'task', id: b.from }">{{ b.of }}</Go></span></li></ul></details>
      <div v-if="a.finished"><h3>Where the time goes</h3><p class="mute keys"><span><i class="work"></i>Working</span><span><i class="wait"></i>Waiting</span></p>
        <ul class="time"><li v-for="b in a.bars" :key="b.name"><span>{{ b.name }}</span><strong>{{ percent((b.wait + b.work) / all) }}</strong><span class="bar" aria-hidden="true"><i v-if="b.work" class="work" :style="{ width: (100 * b.work) / most + '%' }"></i><i v-if="b.wait" class="wait" :style="{ width: (100 * b.wait) / most + '%' }"></i></span><span class="mute">{{ [b.work ? spent(b.work) + " working" : "", b.wait ? spent(b.wait) + " waiting" : ""].filter(Boolean).join(", ") || "none" }}</span></li></ul></div>
      <div v-if="a.first.length"><h3>Fix these first</h3><p class="mute">{{ a.firstBy }}</p><ol class="first"><li v-for="l in a.first" :key="l.name"><p><strong>{{ l.name }}</strong></p><p>{{ spent(l.ms) }} over {{ l.count }} {{ l.count === 1 ? "task" : "tasks" }}, half of it in {{ l.half }}</p><p class="mute">To check a fix: {{ l.check }}</p>
        <details><summary>{{ l.count > l.tasks.length ? "The " + l.tasks.length + " tasks it cost most" : "The tasks that show it" }}</summary><ul class="proof"><li v-for="t in l.tasks" :key="t.id"><Go :to="{ kind: 'task', id: t.id }">{{ t.title }}</Go><span>{{ spent(t.ms) }}</span><span v-if="t.why" class="mute">{{ t.why }}</span></li></ul></details></li></ol></div>
      <div v-if="a.fixes.length"><h3>Past fixes</h3><ul class="lines"><li v-for="f in a.fixes" :key="f.name"><p><strong>{{ f.name }}</strong></p><p>Promised: {{ f.said }}</p><p><span class="verdict" :class="STATES[f.state][1]">{{ STATES[f.state][0] }}</span><template v-if="f.state === 'early'">. {{ f.done }} of the {{ f.needs }} finished tasks it needs</template><template v-else>. {{ f.measure }}: from {{ written(f.was, f.unit) }} to {{ written(f.now, f.unit) }}, tasks of similar size</template></p><p v-if="f.why" class="mute">{{ f.why }}</p></li></ul></div>
      <details><summary>What each number means, and why work was held up</summary><div class="means"><dl><template v-for="(words, name) in a.definitions" :key="name"><dt>{{ name }}</dt><dd>{{ words }}</dd></template></dl>
        <div class="scroll"><table class="numbers"><thead><tr><th>Why work was held up</th><th>Times</th></tr></thead><tbody><tr v-for="c in a.causes" :key="c.cause"><th scope="row">{{ c.name }}<p class="mute">{{ c.means }}</p></th><td>{{ c.times }}</td></tr></tbody></table></div>
        <p v-if="a.tokens.kinds" class="mute">Which tokens were stored, new or written is known for {{ percent(a.tokens.kinds.known) }} of them, the builders'. Of those, {{ percent(a.tokens.kinds.cached) }} were stored, {{ percent(a.tokens.kinds.fresh) }} new and {{ percent(a.tokens.kinds.written) }} written.</p></div></details></template></section>`,
};
