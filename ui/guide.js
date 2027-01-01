// For someone new: one real change on the practice site, a step at a time above the box they write in, and a page with everything else
// Hamlet can do. Neither is there when harness.json has `guide` false, and the first change only when it says what to ask for.
import { computed, inject, nextTick, onUnmounted, shallowRef, watch } from "/vue.js";
import { ask, when } from "/parts.js";
import { beginAt, seenAt, stepOf } from "/steps.js";

const KEY = "hamlet.walk", CHECK_MS = 70_000;
/** null before it begins. Then the tasks from before it (`past`), what stood there when they looked at what landed first (steps.js), and `off`
    once it is skipped or finished. A version before this one wrote "off" alone. */
const parsed = (text) => {
  try {
    const value = JSON.parse(text);
    if (value === "off") return { off: true };
    return value?.off === true || Array.isArray(value?.past) || (value?.task && Array.isArray(value.swarms)) ? value : null;
  } catch (error) {
    console.error("the walkthrough's place could not be read, so it starts from what Hamlet holds:", error);
    return null;
  }
};
const mark = shallowRef(parsed(localStorage.getItem(KEY)));
const note = (value) => ((mark.value = value), localStorage.setItem(KEY, JSON.stringify(value)));
// Another tab may skip it or take it up.
addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) mark.value = parsed(e.newValue); });
/** What the Guide page asks of the chat's box: to be ready to write in, with `before` put in front of what stands there. */
const wanted = shallowRef(null);

/** It begins by itself only where nothing has landed yet. Someone who has used Hamlet before finds it on the Guide page. */
export const walkOf = (s) => (s.guide?.first && (mark.value ? !mark.value.off : s.shipped.length === 0) ? stepOf(s, mark.value) : null);
const wordsOf = (s, name) => ({ ask: s.guide?.first, larger: s.guide?.then })[name] ?? "";

const STEPS = {
  "sign-in": { title: "First, sign Claude in", say: "Run this in a terminal." },
  stopped: { title: "Claude is stopped", say: "Start it, and it can work for you." },
  ask: { title: "Ask for a change", say: "The words are in the box. Change them if you like, then press Send.", own: "Write what you want changed, then press Send.", plan: true },
  begins: { title: "It is getting ready", say: "It reads what you asked for, and then starts." },
  crowded: { title: "It waits for room", say: "This computer is busy, or cannot save work now. It starts by itself when that is over." },
  paused: { title: "New work is paused", say: "Start it again on Settings, and this goes on.", to: "#settings", press: "Open Settings" },
  held: { title: "This is paused", say: "Press Resume there, and it goes on.", press: "Open it" },
  limit: { title: "Claude has to wait", say: "" },
  wait: { title: "It is being built", say: "This takes a few minutes. You can look at it as soon as there is something to see." },
  look: { title: "Look at it while it is built", say: "Answer its questions. For anything else you want different, press Comment there and click it. It lands once you have had your say.", plan: true },
  answer: { title: "It needs you", say: "Something is yours to decide. It stands under For you.", plan: true },
  trouble: { title: "It ran into trouble", say: "Hamlet looks at what went wrong first. When it needs you, it stands under For you." },
  stands: { title: "Landing is paused", say: "What is built waits. Work says why, and starts it again.", to: "#work/time", press: "Open Work" },
  frozen: { title: "It landed, and is not live yet", say: "Deploys are frozen. Work says why, and starts them again.", to: "#work/time", press: "Open Work" },
  kept: { title: "It is held back", say: "Hamlet looks at whether it may land. When it needs you, it stands under For you." },
  landing: { title: "It is on its way in", say: "It is tested once more, and then it lands." },
  landed: { title: "It is on your main branch", say: "Read what changed. To take it back, press Undo this change there." },
  larger: { title: "Now something larger", say: "The words are in the box. You see how it will be built first, and nothing starts until you press Start it.", own: "Write something larger, and end with: Show me the plan first.", plan: true },
  planning: { title: "It is thinking it through", say: "Nothing is built until you have read how, and pressed Start it." },
  plan: { title: "Read how it will be built", say: "See what is built side by side and what waits. Then press Start it.", plan: true },
  done: { title: "You have seen the whole round", say: "When something needs you, it stands on Today. From here on, ask for what you like." },
};
/** Steps with nothing to press but a way to look around meanwhile. */
const MEANWHILE = ["begins", "crowded", "limit", "wait", "trouble", "kept", "landing", "planning"];

/** Fills the box with the words of a step when the step begins and the box is empty, and does what the Guide page asked. `focus` puts the
    person in the box. */
export function useWords(s, text, focus) {
  watch(() => walkOf(s.value)?.name, (name) => {
    if (name && !mark.value) note({ past: [] });
    // The words are for the practice site as it came. Where something was built before, they wait behind a button.
    if (text.value.trim() === "" && !mark.value?.past?.length) text.value = wordsOf(s.value, name);
  }, { immediate: true });
  watch(wanted, async (want) => {
    if (!want) return;
    if (want.before && !text.value.startsWith(want.before)) text.value = want.before + text.value;
    wanted.value = null;
    await nextTick();
    focus();
  }, { immediate: true });
}

export const Walk = {
  props: ["text"],
  emits: ["words", "write"],
  setup(props, { emit }) {
    const hub = inject("hub"), s = hub.state, during = shallowRef(null);
    let here = true;
    onUnmounted(() => (here = false));
    // While a sign-in is taken up the card stays as it was, or it would say for a moment that Claude is stopped.
    const at = computed(() => walkOf(s.value) && (during.value ?? walkOf(s.value))), busy = computed(() => during.value !== null), step = computed(() => at.value && STEPS[at.value.name]);
    const words = computed(() => (at.value ? wordsOf(s.value, at.value.name) : ""));
    const planNow = (name) => s.value.plans.find((p) => p.provider === "claude" && p.name === name);
    /** Reading a sign-in takes a while and answers later, so the new reading is waited for: the one before it says that nobody is signed in. */
    const checked = async (name) => {
      const before = planNow(name)?.at, end = Date.now() + CHECK_MS;
      if (!(await hub.tryTo(() => ask("/api/do", { tool: "refresh_plans", args: {} })))) return false;
      while (here && planNow(name)?.at === before && Date.now() < end) (await new Promise((r) => setTimeout(r, 500)), await hub.tryTo(async () => {}));
      const now = planNow(name);
      if (now?.at !== before && now?.signedIn !== false) return true;
      hub.say(now?.at === before ? "The sign-in could not be read. Try again." : now.key ? "There is no key yet." : "Claude is not signed in yet.", true);
      return false;
    };
    const start = async () => {
      const { plan, name } = at.value;
      during.value = at.value;
      if ((name === "stopped" || (await checked(plan))) && !planNow(plan)?.active) await hub.tryTo(() => ask("/api/do", { tool: "use_plan", args: { provider: "claude", name: plan } }));
      during.value = null;
      if (planNow(plan)?.active) emit("write");
    };
    const answer = async () => {
      location.hash = "today";
      await new Promise((r) => setTimeout(r, 50));
      const card = document.querySelector(".card.need");
      card?.scrollIntoView({ block: "center" });
      card?.querySelector("button, a, textarea")?.focus({ preventScroll: true });
    };
    return { at, step, words, busy, start, answer, MEANWHILE, off: () => (note({ ...mark.value, off: true, ...(at.value.name === "landed" ? { led: at.value.task } : {}) }), emit("write")),
      say: computed(() => (at.value.why ? `${at.value.why[0].toUpperCase()}${at.value.why.slice(1).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, when)}.` : (!words.value || !props.text.includes(words.value)) && step.value.own ? step.value.own : step.value.say)),
      read: () => (hub.openTask(at.value.task, "diff"), note({ ...seenAt(s.value, at.value.task), past: mark.value?.past ?? [] })),
      copy: async () => { try { await navigator.clipboard.writeText(at.value.command); hub.say("Copied"); } catch (error) { console.error("copy failed", error); hub.say("Not copied. Select the line and copy it.", true); } } };
  },
  template: `<section v-if="at" class="walk" aria-label="Your first change"><div role="status"><div class="head"><h2>{{ step.title }}</h2><span v-if="at.n" class="mute">{{ at.n }} of 4</span></div>
      <p>{{ at.key ? "No API key is kept. " : "" }}{{ say }}</p></div>
      <p v-if="at.command" class="code"><code>{{ at.command }}</code><button class="link" @click="copy">Copy</button></p>
      <div class="row"><button v-if="at.name === 'sign-in' || at.name === 'stopped'" class="main" :disabled="busy" @click="start">{{ busy ? "Checking…" : at.name === "stopped" ? "Start Claude" : at.key ? "I have added it" : "I have signed in" }}</button>
        <button v-else-if="words && !text.trim()" @click="$emit('words', words)">Put an example in the box</button>
        <a v-else-if="at.name === 'look'" class="button main" :href="'/preview/' + at.task" target="_blank" rel="noopener">See it and answer</a>
        <button v-else-if="at.name === 'answer'" class="main" @click="answer">Answer it</button>
        <button v-else-if="at.name === 'landed'" class="main" @click="read">What changed</button>
        <a v-else-if="at.swarm" class="button main" :href="'#work/swarms/' + at.swarm">{{ step.press ?? "Read it" }}</a>
        <a v-else-if="step.to" class="button main" :href="step.to">{{ step.press }}</a>
        <a v-else-if="at.name === 'done'" class="button main" href="#guide" @click="off">What else it can do</a>
        <a v-else-if="MEANWHILE.includes(at.name)" class="button" href="#guide">What else it can do</a>
        <span v-if="step.plan" class="mute">Uses your Claude plan</span><button class="link skip" :aria-label="at.name === 'done' ? 'Close the walkthrough' : 'Skip the walkthrough'" @click="off">{{ at.name === "done" ? "Close" : "Skip" }}</button></div></section>`,
};

const DOCS = "https://github.com/serpfire/Hamlet/blob/main/docs/";
/** What it can do, by what someone wants. `to` is a page here, or one of the guide's for what has no page of its own; `plan` marks what uses their plan. */
export const JOBS = [
  ["Ask", [
    { job: "Read the plan before anything is built", before: "Show me the plan first. ", plan: true },
    { job: "Send a picture, or draw what you mean", write: true, plan: true },
    { job: "Fix one small thing right away", write: true, plan: true },
    { job: "Build your GitHub issues", to: "2-everyday-use.md#work-from-github-issues", plan: true },
    { job: "Combine issues that ask for the same thing", to: "2-everyday-use.md#issues-that-look-alike" }]],
  ["Shape", [
    { job: "Comment on a screen while it is built", to: "2-everyday-use.md#look-at-screens-while-they-are-built", plan: true },
    { job: "Draw on a screen", to: "2-everyday-use.md#look-at-screens-while-they-are-built", plan: true },
    { job: "Write to an agent at work", to: "#work/board", plan: true },
    { job: "Answer what only you can decide", to: "2-everyday-use.md#answer-the-cards", plan: true }]],
  ["Follow", [
    { job: "Watch an agent work", to: "#work/board" },
    { job: "See what waits for what", to: "#work/swarms" },
    { job: "See what is about to land", to: "#work/time" },
    { job: "See where the time goes", to: "#numbers" },
    { job: "Find anything", find: true }]],
  ["Take back", [
    { job: "Undo a change that landed", to: "2-everyday-use.md#take-something-back" },
    { job: "Stop one task", to: "2-everyday-use.md#take-something-back" },
    { job: "Pause all new work", to: "#settings" }]],
  ["Make it yours", [
    { job: "Tell every agent how you want things done", to: "#memory" },
    { job: "Let it carry on while you sleep", to: "#today", plan: true },
    { job: "Choose how many agents work at once", to: "#settings" },
    { job: "Change the colors", to: "#settings" }]],
  ["Your own project", [
    { job: "Set it up", to: "3-your-project.md" },
    { job: "Choose what must pass before it lands", to: "3-your-project.md#decide-what-must-pass" }]],
];

export const Guide = {
  setup() {
    const hub = inject("hub"), s = hub.state;
    const write = (before) => ((wanted.value = { before }), (location.hash = "chat"));
    const on = () => (mark.value && !mark.value.off ? mark.value : beginAt(s.value, mark.value));
    const go = (j) => (j.find ? hub.find() : write(j.before));
    return { s, go, JOBS, href: (to) => (to.startsWith("#") ? to : DOCS + to), away: (to) => !to.startsWith("#"),
      begun: computed(() => s.value.guide.first && !["sign-in", "stopped", "ask"].includes(stepOf(s.value, on()).name)), begin: () => (note(on()), write()), again: computed(() => s.value.guide.first && on().past?.length > 0) };
  },
  template: `<div class="guide"><header class="head"><h1>What Hamlet can do</h1><p class="mute"><i class="spends" aria-hidden="true"></i> uses your Claude plan</p></header>
      <section v-if="s.guide.first" class="card first"><div><h2>{{ again ? "One change, step by step" : "Your first change" }}</h2><p class="mute">One real change on the practice site, in four steps.</p></div><button class="main" @click="begin">{{ begun ? "Carry on" : "Start" }}</button></section>
      <div class="jobs"><section v-for="[name, jobs] in JOBS" :key="name"><h2>{{ name }}</h2><ul><li v-for="j in jobs" :key="j.job"><a v-if="j.to" :href="href(j.to)" :target="away(j.to) ? '_blank' : null" :rel="away(j.to) ? 'noopener' : null">{{ j.job }}<span v-if="away(j.to)" class="mute" role="img" aria-label=", opens the guide on GitHub"> ↗</span></a><button v-else class="link" @click="go(j)">{{ j.job }}</button><i v-if="j.plan" class="spends" role="img" aria-label="Uses your Claude plan"></i></li></ul></section></div></div>`,
};
