// The runs of the improvement loop that use a model: what waits for the owner's yes, with its hard limits, how those go that have it, and what
// the last ones showed.
import { computed, inject, shallowRef, watch } from "/vue.js";
import { Act, clock, Fold, long, timed, when as date } from "/parts.js";

const hours = (n) => (n === 1 ? "1 hour" : `${n} hours`);
const many = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} million` : n.toLocaleString());
const some = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const upper = (text) => text[0].toUpperCase() + text.slice(1);
/** What it is for stands in the first line, and what it takes below that. */
const lines = (u) => u.what.split("\n");
/** One that Hamlet does not start itself has no `now`. */
const how = ({ now }) => (now === undefined ? "" : now.state === "going" ? "It is at work." : `${now.state === "waits" ? `It waits and goes on by itself${now.until ? ` after ${clock(now.until)}` : ""}` : "It stopped"}: ${timed(now.words)}`);

/** What came of the bugs and of the clean changes that one version read, in groups that add up to all of them. */
const groupsOf = (s, times) => [
  { of: some(s.bugs / times, "past bug"), all: s.bugs, rows: [
    { n: s.found, as: "came", word: "found", means: `The review would have sent the work back.${s.narrow > 0 ? ` ${s.narrow === s.found ? "This is" : `${s.narrow} of them ${s.narrow === 1 ? "is" : "are"}`} likely but not certain.` : ""}` },
    { n: s.slight, as: "faint", word: "seen, but called minor", means: "It would have gone live." },
    { n: s.unshown, as: "faint", word: "seen, but not shown", means: "The test that was given for it proved nothing, so it would have gone live." },
    { n: s.bugs - s.found - s.slight - s.unshown, as: "missed", word: "not seen", means: "Nobody pointed at it, so it would have gone live." },
  ] },
  { of: some(s.clean / times, "clean change"), all: s.clean, rows: [
    { n: s.clean - s.alarms, as: "came", word: "let through", means: "As it should be." },
    { n: s.alarms, as: "missed", word: "sent back", means: "A false alarm: nothing was wrong with the work." },
  ] },
].filter((g) => g.all > 0).map((g) => ({ ...g, of: `${g.of}${times > 1 ? `, read ${times} times${g.all > times ? " each" : ""}` : ""}`, rows: g.rows.filter((r) => r.n > 0) }));
/** The run in one sentence. */
const headline = ({ sides: [now, was], times, missed, alarms }) => {
  const reads = (n) => `${n}${times > 1 ? " readings" : ""}`;
  if (was === undefined) return upper(`${now.who} ${[...(now.bugs > 0 ? [`found ${times > 1 ? `the bug in ${now.found} of ${reads(now.bugs)}` : `${now.found} of ${some(now.bugs, "past bug")}`}`] : []), ...(now.clean > 0 ? [`sent back ${now.alarms} of ${times > 1 ? `${reads(now.clean)} of clean changes` : some(now.clean, "clean change")}`] : [])].join(" and ")}`);
  const bugs = { better: "found more of the bugs", worse: "found fewer of the bugs" }[missed.state], good = { better: "sent back less good work", worse: "sent back more good work" }[alarms.state];
  return upper(bugs || good ? `${now.who} ${[bugs, good].filter(Boolean).join(missed.state !== "unsure" && alarms.state !== "unsure" && missed.state !== alarms.state ? ", but " : " and ")} than ${was.who}` : `no clear difference between ${now.who} and ${was.who}`);
};
/** What an unclear comparison can't say. What neither version read needs no words. */
const unsure = ({ sides: [{ bugs, clean }], missed, alarms }) => [[missed, "Bugs found", bugs], [alarms, "Good work sent back", clean]].filter(([c, , n]) => c?.state === "unsure" && n > 0).map(([c, what]) => `${what}: ${c.least === null ? "too few came out differently to tell which is better" : `no clear difference, and one under ${Math.round(100 * c.least)} of 100 can be missed`}.`);

/** Why it doesn't count all that was asked for. */
const cut = ({ shows: { left }, calls, tokens, most, over, began }) => {
  if (left === 0) return "";
  const met = calls >= most.calls ? `its ${many(most.calls)} calls` : tokens >= most.tokens ? `its ${many(most.tokens)} tokens` : over - began >= most.hours * 3_600_000 ? `its ${hours(most.hours)}` : "", are = `${some(left, "change")} ${left === 1 ? "was" : "were"} not read to the end and ${left === 1 ? "is" : "are"} not counted here`;
  return met ? `It had used up ${met} before all was read: ${are}.` : `${are}.`;
};

/** What a run of the reviewers showed: a square for each bug and each clean change. */
const Showed = {
  props: { u: Object },
  setup(props) {
    const s = computed(() => props.u.shows);
    return { s, title: computed(() => headline(s.value)), sides: computed(() => s.value.sides.map((x) => ({ who: upper(x.who), groups: groupsOf(x, s.value.times) }))), unsure: computed(() => [cut(props.u), ...unsure(s.value)].filter(Boolean)) };
  },
  template: `<h3>{{ title }}</h3><p v-for="line in unsure" :key="line">{{ line }}</p>
    <div class="sides"><div v-for="side in sides" :key="side.who"><h4 v-if="sides.length > 1">{{ side.who }}</h4>
      <div v-for="g in side.groups" :key="g.of" class="tally"><p class="mute">{{ g.of }}</p>
        <div class="cells" :class="{ tight: g.all > 60 }" aria-hidden="true"><template v-for="r in g.rows" :key="r.word"><i v-for="k in r.n" :key="k" :class="r.as" :title="r.word"></i></template></div>
        <ul><li v-for="r in g.rows" :key="r.word"><i :class="r.as" aria-hidden="true"></i><p><strong>{{ r.n }} {{ r.word }}</strong> <span>{{ r.means }}</span></p></li></ul></div></div></div>`,
};

export const ModelUse = {
  components: { Act, Fold, Showed },
  setup() {
    const hub = inject("hub"), all = shallowRef([]), of = (state) => computed(() => all.value.filter((u) => u.state === state));
    watch(hub.state, async () => { const got = await hub.read("/api/loop/model-use"); if (got) all.value = got; }, { immediate: true });
    /** When it ended and how long it took, where that is known. */
    const when = (u) => `Run ${u.id}${u.over ? `, ${date(new Date(u.over).toISOString())}` : ""}${u.over && u.began ? `, took ${long(u.over - u.began)}` : ""}`;
    return { hours, how, lines, many, some, timed, upper, when, waits: of("asked"), going: of("yes"), ended: computed(() => all.value.filter((u) => u.shown).reverse()) };
  },
  template: `<section v-if="waits.length"><h2>May this use a model?</h2><ul class="items"><li v-for="u in waits" :key="u.id"><div><p v-for="(line, i) in lines(u)" :key="i" :class="{ mute: i > 0 }">{{ line }}</p><p class="mute">Run {{ u.id }} · at most {{ many(u.most.calls) }} calls, {{ many(u.most.tokens) }} tokens and {{ hours(u.most.hours) }}<template v-if="u.starts && !u.waits"> · it starts when you press Allow</template></p><p v-if="u.waits">If you press Allow now, it waits and then starts by itself: {{ timed(u.waits) }}</p></div><div class="row"><Act label="Allow" tool="answer_model_use" :args="{ run: u.id, yes: 'yes' }" main /><Act label="No" tool="answer_model_use" :args="{ run: u.id, yes: 'no' }" /></div></li></ul></section>
    <section v-if="going.length"><h2>May use a model now</h2><ul class="items"><li v-for="u in going" :key="u.id"><div><p>{{ lines(u)[0] }}</p><p v-if="how(u)">{{ how(u) }}</p><p class="mute">Run {{ u.id }} · used {{ many(u.calls) }} of {{ many(u.most.calls) }} calls and {{ many(u.tokens) }} of {{ many(u.most.tokens) }} tokens</p></div><div class="row"><Act v-if="u.now?.again" label="Start again" tool="go_on_model_use" :args="{ run: u.id }" /><Act label="Stop" tool="stop_model_use" :args="{ run: u.id }" undo /></div></li></ul></section>
    <section v-if="ended.length"><h2>What the last runs showed</h2><ul class="items"><li v-for="u in ended" :key="u.id" class="showed"><div><template v-if="u.shows"><Showed :u="u" /></template><template v-else><p>{{ lines(u)[0] }}</p><p v-for="(line, i) in u.note.split('\\n')" :key="i">{{ line }}</p></template><p class="mute">{{ when(u) }}</p>
      <Fold :name="'model-use.' + u.id" title="What it was asked and what it used"><p v-for="(line, i) in lines(u)" :key="i">{{ line }}</p><p>It used {{ some(u.calls, "call") }} of a model and {{ many(u.tokens) }} tokens.</p><template v-for="s in u.shows?.sides" :key="s.who"><p v-if="s.ran.length">{{ upper(s.who) }} ran on {{ s.ran.join(" and ") }}.</p></template></Fold></div></li></ul></section>`,
};
