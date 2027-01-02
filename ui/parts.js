// What every screen shares: the words for each state, times and sizes, and the few pieces drawn in more than one place.
import { computed, inject, ref } from "/vue.js";
import { Go } from "/links.js";
import { placed, turnName } from "/standing.js";
import { Composer, Said } from "/write.js";

const WORDS = { open: "Not started", blocked: "Waiting on another task", running: "Being built", waiting: "Waiting for an answer", checking: "Being checked", reviewing: "Being reviewed", done: "Done", landed: "Landed", failed: "Needs help", dropped: "Dropped",
  queued: "In line", held: "Held", batched: "Landing now", ejected: "Sent back", fixing: "Sent back, being fixed", removed: "Removed", reverted: "Rolled back" };
export const FOUND = { proven: "Shown by a failing proof", unproven: "Serious, not proven", false: "False alarm: its proof passed", minor: "Minor", fixed: "Fixed", answered: "Answered" };
export const BATCH = { building: "Putting on current main", checking: "Running checks", blaming: "Finding what broke", pushing: "Landing", deploying: "Deploying", waiting: "Waiting for the network", reverting: "Taking it back out", done: "Finished", split: "Split in two", failed: "Stopped" };
export const word = (state) => WORDS[state] ?? state;
export const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  return s < 3600 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
export const clock = (ms) => new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
export const short = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? 0));
export const when = (text) => (/^\d{4}-\d\d-\d\dT/.test(text) ? new Date(text).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : text);
/** Words of the service for a page: a time in them is told in the reader's own. */
export const timed = (text) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, when);
export const long = (ms) => (ms < 1000 ? "under 1 s" : ms < 90_000 ? `${Math.round(ms / 1000)} s` : ms < 5_400_000 ? `${(ms / 60_000).toFixed(ms < 600_000 ? 1 : 0)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

const FIVE = 300_000;
const hour = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "\u00a0");
const later = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? hour(ms) : clock(ms));
/** A rough time from two: the earliest, and by when it is live four times in five. To five minutes, since it is no closer than that. */
export const between = (early, late) => {
  if (early === null) return null;
  const first = Math.floor(early / FIVE) * FIVE, from = later(first), by = late === null ? null : later(Math.ceil(late / FIVE) * FIVE);
  // What may be live any minute has no first time to name: it would lie in the past.
  if (first <= Date.now()) return by === null ? "soon" : `by ${by}`;
  return by === null ? `after ${from}` : `between ${from} and ${by}`;
};

/** The same in the fewest words, for a card: only by when. Null when there is no time to tell. */
export const by = (early, late) => (early === null ? null : late === null ? `after ${later(Math.floor(early / FIVE) * FIVE)}` : `by ${later(Math.ceil(late / FIVE) * FIVE)}`);

export async function ask(path, body) {
  return answer(await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-Harness": "1" }, body: JSON.stringify(body) }));
}
/** The same for a question that much else waits for. It is given up when nothing at all came for so long, and not when a long answer is on its way over a slow line. */
export async function askFor(path, quiet) {
  const stop = new AbortController(), parts = [];
  let timer = 0, late = false;
  const wait = () => (clearTimeout(timer), (timer = setTimeout(() => ((late = true), stop.abort()), quiet)));
  try {
    wait();
    const reply = await fetch(path, { signal: stop.signal }), from = reply.body.getReader();
    for (let part = await from.read(); !part.done; part = await from.read()) parts.push(part.value), wait();
    return await answer(new Response(new Blob(parts), { status: reply.status }));
  } catch (error) {
    // Browsers name this fault each in their own way.
    throw late ? new DOMException("Hamlet does not answer", "TimeoutError") : error;
  } finally {
    clearTimeout(timer);
  }
}
async function answer(reply) {
  const value = await reply.json();
  if (!reply.ok) throw new Error(value.error ?? `the harness answered ${reply.status}`);
  return value;
}

export const Tag = { props: ["state"], setup: () => ({ word }), template: `<span class="tag" :class="state">{{ word(state) }}</span>` };

/** When one change will be live, in a sentence: its batch, what goes ahead of it, and a rough time. */
export const When = {
  components: { Go },
  props: ["task"],
  setup(props) {
    const hub = inject("hub"), s = hub.state, p = computed(() => placed(props.task, s.value));
    const still = computed(() => (s.value.paused !== null ? "The land queue is paused, so there is no time yet." : s.value.frozen !== null ? "Deploys are frozen, so there is no time yet." : "This batch takes longer than any of the last ones, so there is no time to give."));
    return { hub, p, still, between, name: computed(() => turnName(p.value.turn, s.value)) };
  },
  template: `<p v-if="p?.why" class="mute"><template v-if="p.why === 'focus'">It waits: only the swarm in focus lands now.</template><template v-else>It waits for <template v-for="(n, i) in p.needs" :key="n"><template v-if="i">, </template><Go :to="{ kind: 'task', id: n }">{{ hub.title(n) }}</Go></template> to land first.</template></p>
      <p v-else-if="p" class="when"><strong>{{ p.early === null ? name : "Likely live " + between(p.early, p.late) }}</strong><span class="mute">{{ p.early === null ? still : name + (p.ahead ? ", with " + p.ahead + (p.ahead === 1 ? " change" : " changes") + " ahead of it" : "") }}</span></p>`,
};

/** A button that opens a small form for the words an action needs. */
export const Act = {
  components: { Composer },
  props: { label: String, tool: String, args: Object, needs: String, main: Boolean, undo: Boolean, start: String },
  setup(props) {
    const hub = inject("hub");
    const open = ref(false), text = ref(props.start ?? ""), busy = ref(false);
    const go = async (words, clear) => {
      if (props.needs && !open.value) return void (open.value = true);
      busy.value = true;
      const done = await hub.act(props.tool, props.needs ? { ...props.args, [props.needs]: words } : props.args, props.label);
      busy.value = false;
      if (done && props.needs) (clear(), (open.value = false));
    };
    return { open, text, busy, go };
  },
  template: `<Composer v-if="open" v-model="text" :label="label" :send="label" :busy="busy" focus style="flex:1 1 100%" @send="go"><button type="button" @click="open = false">Cancel</button></Composer><button v-else :class="{ main, undo }" :disabled="busy" @click="go()">{{ label }}</button>`,
};

/** A list that the owner opens or shuts, and that stays so on this device. `forced` opens it for as long as a search lasts, which is not kept. */
export const Fold = {
  props: { name: String, title: String, count: [Number, String], open: Boolean, forced: Boolean },
  setup(props) {
    const key = `hamlet.open.${props.name}`, kept = localStorage.getItem(key), on = ref(kept === null ? props.open : kept === "1");
    const moved = (e) => {
      if (props.forced || e.target.open === on.value) return;
      on.value = e.target.open;
      localStorage.setItem(key, on.value ? "1" : "0");
    };
    return { on, moved };
  },
  template: `<details class="fold" :open="forced || on" @toggle="moved"><summary><slot name="title">{{ title }}</slot><span v-if="count !== undefined" class="mute">{{ count }}</span></summary><slot /></details>`,
};

export const Decision = {
  components: { Composer, Go, Said },
  props: ["d"],
  setup(props) {
    const hub = inject("hub");
    const other = ref("");
    const options = computed(() => {
      const all = JSON.parse(props.d.options);
      return [props.d.recommended, ...all.filter((o) => o !== props.d.recommended)];
    });
    const held = computed(() => hub.state.value.deps.filter((x) => x.needs === props.d.task).length);
    return { hub, other, options, held };
  },
  template: `<article class="card" :class="{ ask: d.answer === null && d.stage === 'owner' }">
      <Said :text="d.question" :to="d.task" class="question" />
      <p class="mute"><Go :to="{ kind: 'task', id: d.task }">{{ d.title }}</Go><template v-if="held"> · {{ held }} {{ held === 1 ? "task waits" : "tasks wait" }} on it</template></p>
      <p v-if="d.why" class="mute">Why: {{ d.why }}</p>
      <p v-if="/^(relay|session):/.test(d.by || '')" class="mute">Chosen by {{ d.who }}</p>
      <div class="options">
        <button v-for="o in options" :key="o" :class="{ main: d.answer === null && o === d.recommended }" :disabled="d.by === 'owner' || o === d.answer" @click="hub.act('answer', { decision: d.id, answer: o }, 'Answer')">
          {{ o }}<template v-if="o === d.answer"> (taken)</template><template v-else-if="d.answer === null && o === d.recommended"> (recommended)</template>
        </button>
      </div>
      <Composer v-if="d.answer === null" v-model="other" label="Answer in your own words" hint="Or answer in your own words" @send="(words, clear) => hub.act('answer', { decision: d.id, answer: words }, 'Answer').then((ok) => ok && clear())" />
    </article>`,
};

/** The eye at the top of a card: one tap opens the task's screen. Only for a card whose task has one to open. */
export const Eye = {
  props: ["task", "title"],
  template: `<a class="eye" :href="'/preview/' + task" target="_blank" rel="noopener" title="Open the screen" :aria-label="'Open the screen: ' + title"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M3 24C8 14.5 15.5 10 24 10s16 4.5 21 14c-5 9.5-12.5 14-21 14S8 33.5 3 24Z" /><circle cx="24" cy="24" r="7.5" /></svg></a>`,
};

/** Opens a task's screen in its own tab, where its questions are asked beside the things they are about. */
export const Preview = {
  props: ["task", "main"],
  setup(props) {
    const s = inject("hub").state;
    const left = computed(() => s.value.screens.find((x) => x.task === props.task)?.tour?.items.filter((q) => q.answer === undefined).length ?? 0);
    // A project may name other ways to open a preview, such as signed out, as someone new.
    const also = computed(() => (s.value.also[props.task] ?? []).map((a) => ({ label: a.label, href: `/preview/${props.task}?to=${encodeURIComponent(a.to)}` })));
    return { also, words: computed(() => (left.value === 0 ? "Open the screen" : left.value === 1 ? "See it and answer" : `See it and answer ${left.value}`)) };
  },
  template: `<a class="button" :class="{ main }" :href="'/preview/' + task" target="_blank" rel="noopener">{{ words }}</a><a v-for="a in also" :key="a.href" class="button" :href="a.href" target="_blank" rel="noopener">{{ a.label }}</a>`,
};

export const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

/** One headless session: what it is, how long it has gone on, what it uses, and the way to watch or close it. */
export const SessionRow = {
  components: { Act, Go },
  props: ["p"],
  setup(props) {
    const quiet = computed(() => Date.now() - props.p.heard);
    return { long, short, size, quiet, age: computed(() => long(Date.now() - props.p.since)) };
  },
  template: `<li class="session"><Go :to="{ kind: 'session', id: p.ref }">{{ p.what }}</Go>
      <p class="mute">{{ p.ref }}<template v-if="p.model">, {{ p.model }}</template>, {{ age }}, {{ size(p.memory) }}, {{ Math.round(p.cpu) }}% processor<template v-if="p.context">, {{ short(p.context) }} tokens held</template><span v-if="quiet > 300000" class="warn">, quiet for {{ long(quiet) }}</span></p>
      <Act label="Close it" tool="close_session" :args="{ session: p.pid }" /></li>`,
};

const PROVIDER = { claude: "Claude", codex: "Codex" };
/** A note that says a sign-in has ended. Today says so in its own words, and the note stands in full under Logins. */
export const ENDED = /(sign|log) in again|revoked/i;
const TIER = { max_20x: "Max 20x", max_5x: "Max 5x", max: "Max", pro: "Pro" };
export const planName = (p) => p.email ?? (p.key ? `${PROVIDER[p.provider]}, by API key` : PROVIDER[p.provider]);
/** Every sign-in, by provider. */
export const byEmail = (plans) => [...plans].sort((a, b) => a.provider.localeCompare(b.provider));
const window_ = (name) => name.replace(/^Week \((.+)\)$/, (_, of) => (of === "all models" ? "Week" : `Week, ${of}`)).replace(/^Current week$/, "Week").replace(/^Current /, "");

/** One sign-in: whose it is, what is left in each window, and the line to run when it is missing. */
export const PlanRow = {
  components: { Act },
  props: ["p", "brief"],
  setup(props) {
    const left = (l) => Math.min(100, Math.max(0, Math.round(100 - l.used)));
    const ends = computed(() => (props.p.until && new Date(props.p.until) - Date.now() < 7 * 86400000 ? when(props.p.until) : null));
    return { left, ends, when, planName, window_, ENDED, PROVIDER, TIER };
  },
  template: `<li class="plan"><div class="who"><p><strong>{{ planName(p) }}</strong><span v-if="p.email && p.tier" class="mute"> {{ PROVIDER[p.provider] }} {{ TIER[p.tier] ?? p.tier }}</span> <span v-if="p.active" class="using">In use</span></p>
      <Act v-if="p.active" label="Stop" tool="stop_plan" :args="{ provider: p.provider }" /><Act v-else label="Start" tool="use_plan" :args="{ provider: p.provider, name: p.name }" /></div>
      <div v-if="p.levels.length" class="windows"><div v-for="l in p.levels" :key="l.name" :title="l.resets ? 'Resets ' + when(l.resets) : null"><span>{{ window_(l.name) }}</span><div class="bar"><i :class="l.used >= 90 ? 'f' : l.used >= 75 ? 'w' : 'd'" :style="{ flex: left(l) }"></i><i :style="{ flex: 100 - left(l) }"></i></div><strong>{{ left(l) }}% left</strong></div></div>
      <p v-if="p.levels[0]?.resets" class="mute">Resets {{ when(p.levels[0].resets) }}</p>
      <template v-if="p.signedIn === false"><p class="warn">{{ p.key ? "No key is kept." : "Nobody is signed in." }} Run this in a terminal, read the levels again, then press Start:</p><p><code>{{ p.signIn }}</code></p></template>
      <p v-else-if="ends" class="warn">Its sign-in ends {{ ends }}. To renew it, run <code>{{ p.signIn }}</code> in a terminal.</p>
      <p v-if="p.note && !(brief && p.active && ENDED.test(p.note))" class="mute">{{ p.note.replace(/\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z/, when) }}</p></li>`,
};

/** The providers that are left out: on the practice site one that nobody signed in to, once another one works, since most people have only one. */
const unusedOf = (s) => new Set(s.guide?.first && s.plans.some((p) => p.active) ? s.plans.map((p) => p.provider).filter((name) => s.plans.every((p) => p.provider !== name || (p.signedIn === false && !p.active))) : []);
export const shownPlans = (s) => s.plans.filter((p) => !unusedOf(s).has(p.provider));

/** Why a provider does nothing for now. The first screen says it also while its plans are folded away. */
export const Resting = {
  props: { brief: Boolean },
  setup(props) {
    const s = inject("hub").state;
    return { when, PROVIDER, resting: computed(() => Object.entries(s.value.resting).filter(([name]) => !props.brief || !unusedOf(s.value).has(name))) };
  },
  template: `<p v-for="[name, why] in resting" :key="name" class="warn" role="status">{{ PROVIDER[name] ?? name }}: {{ why.replace(/\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z/, when) }}.</p>`,
};

export const Plans = {
  components: { Act, PlanRow, Resting },
  props: { brief: Boolean },
  setup(props) {
    const s = inject("hub").state;
    return { s, plans: computed(() => byEmail(props.brief ? shownPlans(s.value) : s.value.plans)), missing: computed(() => s.value.plans.filter((p) => p.signedIn === false).length) };
  },
  template: `<Resting v-if="!brief" /><ul :class="brief ? 'plans-brief' : 'plan-list'"><PlanRow v-for="p in plans" :key="p.provider + p.name" :p="p" :brief="brief" /></ul>`,
};
