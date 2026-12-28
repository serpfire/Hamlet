// The Work page: what comes first, where every open pull request stands, and what is ready to be built.
import { computed, inject, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from "/vue.js";
import { Areas } from "/areas.js";
import { Go, Rich } from "/links.js";
import { ago, ask } from "/parts.js";

/** Links to the parts of the page under it, which are its headings marked data-part. Only what is drawn now has one. They are
    buttons, since an address such as #epics would open Today. */
const OnPage = {
  setup() {
    const bar = ref(null), parts = shallowRef([]), now = ref(0);
    let heads = [], pressed = false, watcher;
    const place = () => {
      if (pressed) return;
      const line = bar.value.getBoundingClientRect().bottom + 40;
      now.value = scrollY < 1 ? 0 : Math.max(0, heads.findLastIndex((h) => h.getBoundingClientRect().top <= line));
    };
    const look = () => {
      heads = [...bar.value.parentElement.querySelectorAll("[data-part]")].filter((h) => h.getClientRects().length > 0);
      const next = heads.map((h) => ({ name: h.dataset.part || h.textContent.trim(), count: h.dataset.count ?? null }));
      // The bar is inside what is watched, so it is drawn again only when something in it is new.
      if (JSON.stringify(next) !== JSON.stringify(parts.value)) parts.value = next;
      place();
    };
    const go = (i) => {
      const head = heads[i], aside = head.closest("aside");
      [pressed, now.value] = [true, i];
      head.focus({ preventScroll: true });
      // The list of areas stays in view beside the open one, so its own place says nothing of where it begins.
      if (aside) aside.scrollTop = 0;
      (aside?.parentElement ?? head).scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    };
    // What was pressed stays marked until the page is moved by hand, also when the page is too short to bring it to the top.
    const free = () => (pressed = false), HAND = ["wheel", "touchmove", "keydown", "pointerdown"];
    // Only the row moves, as with the screens above it.
    watch([now, parts], () => nextTick(() => {
      const on = bar.value?.querySelector("[aria-current]");
      if (on) bar.value.scrollLeft = on.offsetLeft - (bar.value.clientWidth - on.offsetWidth) / 2;
    }));
    onMounted(() => {
      look();
      watcher = new MutationObserver(look);
      watcher.observe(bar.value.parentElement, { childList: true, subtree: true, characterData: true, attributeFilter: ["data-count"] });
      addEventListener("scroll", place, { passive: true });
      addEventListener("resize", look);
      HAND.forEach((e) => addEventListener(e, free, { passive: true }));
    });
    onUnmounted(() => {
      watcher.disconnect();
      removeEventListener("scroll", place);
      removeEventListener("resize", look);
      HAND.forEach((e) => removeEventListener(e, free));
    });
    return { bar, parts, now, go };
  },
  template: `<nav ref="bar" class="on-page" aria-label="On this page"><span class="mute" aria-hidden="true">On this page</span><div class="chips"><button v-for="(p, i) in parts" :key="i" :aria-current="i === now ? 'location' : null" @click="go(i)"><span>{{ p.name }}</span><span v-if="p.count !== null">{{ " " + p.count }}</span></button></div></nav>`,
};

const WORDS = { none: "Not started.", planned: "Planned.", building: "Being built.", checking: "Being checked.", queued: "In line to land.", landing: "Landing now.", waiting: "Waiting.", parked: "Parked.", failed: "Needs help.", landed: "Landed.", unknown: "Not known." };
const word = (i) => (i.state === "none" && i.empty ? "Empty." : i.state === "landed" && i.changed ? "Landed with changes." : WORDS[i.state] ?? "Not known.");
/** Which part of the page a pull request is in. One whose state this page does not know is never offered. */
const groupOf = (i) => (i.state === "none" ? (i.bot ? "packages" : "fresh") : i.state === "landed" ? "main" : i.state in WORDS && i.state !== "unknown" ? "going" : "unknown");
const time = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const upper = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);
const list = (numbers) => (numbers.length < 2 ? numbers.join("") : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`);

/** One pull request: its title, then in a word where it stands. What can be done with it is given by the part it is in. */
const Pull = {
  components: { Go, Rich },
  props: ["i"],
  setup: () => ({ word, time, upper }),
  template: `<li class="pull"><div class="pull-says"><slot name="pick"><Go :to="{ kind: 'item', id: 'pull:' + i.url }"><strong>{{ i.title }}</strong></Go></slot>
      <p class="mute"><strong>{{ word(i) }}</strong> {{ i.id }}, <template v-if="i.state === 'landed'">{{ i.at ? time(i.at) : "time not known" }}<template v-if="i.commits.length">, as {{ i.commits.map((c) => c.slice(0, 9)).join(" and ") }}</template></template><template v-else>{{ i.note }}</template></p>
      <Rich v-if="i.detail" class="why" :text="upper(i.detail)" /><p v-if="i.state !== 'landed' && i.tasks.length" class="mute">Its work: <template v-for="(t, n) in i.tasks" :key="t"><template v-if="n">, </template><Go :to="{ kind: 'task', id: t }">{{ t }}</Go></template></p></div>
      <div class="acts"><slot /></div><details v-if="i.body"><summary>Read it</summary><Rich :text="i.body" /></details></li>`,
};

/** How often the lists are read again while the page is looked at. */
const AGAIN_MS = 120_000;
const FIRST = 10;

/** What was pressed and is not done yet, the first of it being done now, how that went so far, and what it did to those that a list
    may still show as before, by number. It is kept outside the page, so that going to another page and back does not lose it. */
const jobs = shallowRef([]), run = shallowRef([]), began = ref(0), since = shallowRef(new Map());
/** After this long a press says why it takes so long. */
const SLOW_MS = 30_000;

/** Does what was pressed, one after another: each take copies the whole project, and GitHub takes some seconds for each close. */
async function work() {
  while (jobs.value.length > 0) {
    const [{ tool, number }] = jobs.value;
    let bad = null, stop = false;
    began.value = Date.now();
    try {
      const { result: [r] } = await ask("/api/do", { tool, args: { numbers: [number] } });
      if (r.ok) since.value = new Map([...since.value, [number, tool]]);
      else bad = `Not done. ${number}: ${r.said}`;
    } catch (error) {
      // Hamlet itself did not answer, so what became of this one is not known and the others would fare no better.
      const left = jobs.value.slice(1).map((j) => j.number);
      [bad, stop] = [`Stopped at ${number}: ${error.message}. Press Read again to see where it stands.${left.length ? ` Not tried: ${list(left)}.` : ""}`, true];
    }
    run.value = run.value.map((d) => (d.number === number && d.tool === tool ? { ...d, over: true, bad } : d));
    jobs.value = stop ? [] : jobs.value.slice(1);
  }
}
/** Adds these to what is to be done. One that is there already is not done twice, and one that is tried again is told of once. */
function press(tool, numbers) {
  const idle = jobs.value.length === 0, more = numbers.filter((n) => !jobs.value.some((j) => j.number === n)).map((number) => ({ tool, number }));
  run.value = [...(idle ? [] : run.value.filter((d) => !more.some((m) => m.number === d.number && m.tool === d.tool))), ...more];
  jobs.value = [...jobs.value, ...more];
  if (idle) work();
}

export const Work = {
  components: { Areas, Go, OnPage, Pull, Rich },
  setup() {
    const hub = inject("hub"), lists = shallowRef(null), find = ref(""), reading = ref(false), sure = ref(false), tick = ref(0);
    const picked = ref([]), packs = ref([]), folds = reactive({ main: false, packages: false }), all = reactive({ single: false, epic: false });
    let late = false;
    const read = async (quiet = false) => {
      if (reading.value) return;
      reading.value = true;
      const before = since.value;
      // By itself it says nothing when it fails: the time on the page tells how old the lists are.
      const got = quiet ? await ask("/api/sources").catch((error) => (console.error("the lists:", error), null)) : await hub.read("/api/sources");
      reading.value = false;
      // A press that ended meanwhile may not be in what this read gave.
      if (late) (late = false, read(true));
      if (!got) return;
      lists.value = got;
      // This read began after these were closed, so it is right about them, also when one was opened again.
      if (!got.some((l) => l.name === "pull" && l.why)) since.value = new Map([...since.value].filter(([id]) => !before.has(id)));
      // What has gone from a list, or was taken meanwhile, can no longer be picked. A list that could not be read says nothing of that.
      if (got.some((l) => l.why)) return;
      const free = new Set(got.flatMap((l) => l.items.map((i) => [`${l.name}:${i.id}`, i])).filter(([, i]) => !i.taken).map(([id]) => id));
      picked.value = picked.value.filter((id) => free.has(`issue:${id}`));
      packs.value = packs.value.filter((id) => free.has(`pull:${id}`));
    };
    let again, clock;
    const back = () => { if (!document.hidden && Date.now() - (pulls.value?.at ?? issues.value?.at ?? 0) > AGAIN_MS) read(true); };
    // The tracker takes seconds to answer, so what it said last stands here until it does.
    onMounted(async () => {
      again = setInterval(() => document.hidden || read(true), AGAIN_MS);
      clock = setInterval(() => (tick.value += 1), 5_000);
      document.addEventListener("visibilitychange", back);
      const fresh = read(), kept = await hub.read("/api/sources?last");
      if (kept?.last && !lists.value) lists.value = kept.last;
      await fresh;
    });
    onUnmounted(() => (clearInterval(again), clearInterval(clock), document.removeEventListener("visibilitychange", back)));

    const listOf = (name) => computed(() => lists.value?.find((l) => l.name === name) ?? null);
    const issues = listOf("issue"), pulls = listOf("pull"), open = computed(() => (pulls.value?.items ?? []).flatMap((i) => ({ close_pulls: [], take_pulls: [{ ...i, state: "planned" }] })[since.value.get(i.id)] ?? [i])), finding = computed(() => find.value.trim() !== "");
    const fits = (i) => `${i.id} ${i.title}`.toLowerCase().includes(find.value.trim().toLowerCase());
    const groups = computed(() => Object.groupBy(open.value.filter(fits), groupOf));
    const of = (name) => groups.value[name] ?? [];
    const kinds = computed(() => [["single", "Single pieces of work", (i) => !i.epic], ["epic", "Epics", (i) => i.epic]].map(([key, name, is]) => {
      const items = (issues.value?.items ?? []).filter(is).filter(fits);
      // What is searched for must not stay folded away.
      return { key, name, items, shown: finding.value || all[key] ? items : items.slice(0, FIRST) };
    }));
    const build = async () => {
      if (await hub.tryTo(() => ask("/api/build", { source: "issue", ids: picked.value }))) (hub.say("The orchestrator is planning them"), (picked.value = []), (location.hash = "chat"));
    };
    // Also when the press was made before the page was left and opened again.
    watch(jobs, (now, [was]) => {
      packs.value = packs.value.filter((n) => !since.value.has(n));
      if (typeof sure.value === "number" && !now.some((j) => j.tool === "close_pulls")) sure.value = false;
      // One that failed may stand in the lists as being taken in, so they are read again at once and not only after the last one.
      const failed = was && now[0] !== was && run.value.some((d) => d.bad && d.number === was.number && d.tool === was.tool);
      if (now.length > 0 && !failed) return;
      reading.value ? (late = true) : read(true);
    });
    const take = (numbers) => press("take_pulls", numbers), close = (numbers) => press("close_pulls", numbers);
    /** Where a pull request is in what was pressed: "now", "waits", or null when it is not in it. */
    const at = (id) => (jobs.value[0]?.number === id ? "now" : jobs.value.some((j) => j.number === id) ? "waits" : null);
    const says = (id, now, free) => ({ now, waits: "Waiting its turn" })[at(id)] ?? free;
    const step = computed(() => {
      const [job] = jobs.value;
      if (!job) return "";
      const same = run.value.filter((d) => d.tool === job.tool), n = `${same.filter((d) => d.over).length + 1} of ${same.length}`;
      return job.tool === "take_pulls" ? `Taking in ${n}…` : `Closing ${n} on GitHub…`;
    });
    /** What the button that closes them all says. A close that failed stays in the list, so the list does not tell how far it is. */
    const closing = computed(() => (jobs.value[0]?.tool === "close_pulls" ? step.value : "Waiting its turn"));
    /** The packages that were picked and not pressed yet, and what their button says. */
    const fresh = computed(() => packs.value.filter((n) => !at(n)));
    const packSays = computed(() => (fresh.value.length ? `Take ${fresh.value.length} through the queue` : !packs.value.length ? "Pick some to take" : packs.value.some((n) => at(n) === "now") ? "Taking them in…" : "Waiting its turn"));
    const slow = computed(() => {
      const [job, ...rest] = jobs.value;
      if (tick.value < 0 || !job || Date.now() - began.value < SLOW_MS) return "";
      const why = job.tool === "take_pulls" ? "Each one copies the whole project, which takes minutes on a busy machine." : "GitHub is slow to answer.";
      return `${why} No need to press again. If you close the page, this one goes on${rest.length > 0 ? " and the others do not" : ""}.`;
    });
    const said = computed(() => {
      const over = run.value.filter((d) => d.over), ok = (tool) => over.filter((d) => d.tool === tool && !d.bad).map((d) => d.number), [took, closed] = [ok("take_pulls"), ok("close_pulls")], are = (n) => (n.length === 1 ? "is" : "are");
      const bad = over.filter((d) => d.bad).map((d) => ({ text: d.bad, bad: true }));
      // Its button can be pressed again at once, so why it failed is told at once too, and not after the last one.
      return step.value ? bad : [
        ...(took.length ? [{ text: `${list(took)} ${are(took)} taken in, and now under Being worked on.` }] : []),
        ...(closed.length ? [{ text: `${list(closed)} ${are(closed)} closed on GitHub, with a comment that names what landed.` }] : []),
        ...bad,
      ];
    });
    // Only a fold that the owner moves is kept: a search opens them all for as long as it lasts.
    const fold = (name, e) => { if (!finding.value) folds[name] = e.target.open; };
    return {
      hub, lists, issues, pulls, find, finding, reading, read, of, kinds, all, picked, packs, folds, fold, build, take, close, at, says, step, closing, fresh, packSays, slow, said, hide: () => (run.value = []), sure,
      count: computed(() => open.value.filter(fits).length), beadCount: computed(() => (issues.value?.items ?? []).filter(fits).length),
      age: computed(() => (tick.value, ago((pulls.value ?? issues.value)?.at ?? Date.now()))), many: (n) => n.toLocaleString(),
    };
  },
  template: `<div class="work"><OnPage /><section class="title"><div class="head"><h1>Work</h1><input v-if="lists?.length" v-model="find" type="search" aria-label="Find by number or words" placeholder="Find by number or words" /></div>
      <div class="row"><p v-if="lists?.length" class="mute">Read from {{ pulls ? "GitHub" : "the tracker" }} {{ age }}</p><button :disabled="reading" @click="read()">{{ reading ? (lists ? "Updating…" : "Reading…") : "Read again" }}</button></div>
      <p v-if="!lists && !reading" class="empty">The list could not be read.</p><p v-else-if="lists && !lists.length" class="empty">No tracker or pull requests are set up for this project. Add "issue" or "pull" to sources in its harness.json.</p></section>
    <Areas v-if="hub.state.value.areas" />
    <section v-if="pulls" class="pulls"><h2 data-part tabindex="-1" :data-count="pulls.why ? null : count">Pull requests</h2>
      <p v-if="pulls.why" class="said">These could not be read: {{ pulls.why }}</p>
      <template v-if="!pulls.why">
        <section v-if="of('unknown').length"><h3 data-part tabindex="-1" :data-count="of('unknown').length">Not known</h3><p class="warn">Where these stand could not be read, so nothing is offered for them until it can.</p>
          <ul class="list"><Pull v-for="i in of('unknown')" :key="i.id" :i="i" /></ul></section>
        <section><h3 data-part tabindex="-1" :data-count="of('fresh').length">Not started</h3><p v-if="hub.state.value.workPaused" class="warn">You paused all new work, so none can be taken in now.</p><p v-if="of('fresh').length" class="mute">Nobody has begun these. Take in what you want. One you do not want can be closed on GitHub.</p><p v-else class="mute">None.</p>
          <ul class="list"><Pull v-for="i in of('fresh')" :key="i.id" :i="i"><button v-if="!i.empty" class="main" :disabled="!!at(i.id) || hub.state.value.workPaused" @click="take([i.id])">{{ says(i.id, "Taking it in…", "Take it through the queue") }}</button></Pull></ul></section>
        <section><h3 data-part tabindex="-1" :data-count="of('going').length">Being worked on</h3><p class="mute">{{ of('going').length ? "Hamlet has these. Each says if it waits for someone." : "None." }}</p>
          <ul class="list"><Pull v-for="i in of('going')" :key="i.id" :i="i" /></ul></section>
        <section><h3 data-part tabindex="-1" :data-count="of('main').length">Already on main</h3><p v-if="!of('main').length" class="mute">None.</p><template v-else>
          <p class="mute">Their work is live or on its way there. Only GitHub still shows them as open.</p>
          <div v-if="sure" class="card"><p>This closes {{ (typeof sure === 'number' ? sure : of('main').length) === 1 ? "1 pull request" : (typeof sure === 'number' ? sure : of('main').length) + " pull requests" }} on GitHub, each with a comment that names the commit it landed as. Nothing on main changes.</p><div class="row"><button class="main" :disabled="typeof sure === 'number'" @click="sure = of('main').length, close(of('main').map((i) => i.id))">{{ typeof sure === 'number' ? closing : "Yes, close " + of('main').length }}</button><button :disabled="typeof sure === 'number'" @click="sure = false">Keep them open</button></div></div>
          <div v-else class="row"><button :disabled="of('main').every((i) => at(i.id))" @click="sure = true">Close all {{ of('main').length }} on GitHub</button></div>
          <details :open="folds.main || finding" @toggle="fold('main', $event)"><summary>Show {{ of('main').length === 1 ? "it" : "all " + of('main').length }}</summary><ul class="list"><Pull v-for="i in of('main')" :key="i.id" :i="i"><button :disabled="!!at(i.id)" :aria-label="says(i.id, 'Closing ' + i.id, 'Close ' + i.id + ' on GitHub')" @click="close([i.id])">{{ says(i.id, "Closing it…", "Close on GitHub") }}</button></Pull></ul></details></template></section>
        <section><h3 data-part tabindex="-1" :data-count="of('packages').length">Package updates</h3><p class="mute">{{ of('packages').length ? "Dependabot asks for newer versions of what the app is built with. Nobody has begun these." : "None." }}</p>
          <details v-if="of('packages').length" :open="folds.packages || finding" @toggle="fold('packages', $event)"><summary>Show {{ of('packages').length === 1 ? "it" : "all " + of('packages').length }}</summary>
            <div class="row"><button class="main" :disabled="!fresh.length || hub.state.value.workPaused" @click="take(fresh)">{{ packSays }}</button></div>
            <ul class="list"><Pull v-for="i in of('packages')" :key="i.id" :i="i"><template #pick><label class="pick"><input type="checkbox" v-model="packs" :value="i.id" :disabled="!!at(i.id) || i.empty" /><span>{{ i.title }}</span></label></template></Pull></ul></details></section>
      </template>
      <div role="status" class="told"><div v-if="step || said.length"><p v-if="step">{{ step }}</p><p v-if="slow" class="mute">{{ slow }}</p><p v-for="b in said" :key="b.text" :class="{ warn: b.bad }">{{ b.text }}</p></div><button v-if="!step && said.length" @click="hide">Hide this</button></div></section>
    <section v-if="issues"><div class="head"><h2 data-part tabindex="-1" :data-count="issues.why ? null : beadCount">Ready to build</h2><button class="main" :disabled="!picked.length" @click="build">{{ picked.length ? "Build " + picked.length + " as a swarm" : "Pick some to build" }}</button></div>
      <p v-if="issues.why" class="said">These could not be read: {{ issues.why }}</p><p v-else-if="!issues.items.length" class="empty">None now.</p><template v-else>
        <p class="mute">{{ issues.total > issues.items.length ? many(issues.total) + " are ready. These are the first " + issues.items.length + (finding ? ", and the search looks only in them." : ".") : many(issues.total) + (issues.total === 1 ? " is ready." : " are ready.") }}</p>
        <p v-if="issues.lacks" class="warn">This could not be read: {{ issues.lacks }}</p>
        <section v-for="k in kinds" :key="k.key"><h3>{{ k.name }}, {{ k.items.length }}</h3>
          <ul class="list"><li v-for="i in k.shown" :key="i.id"><label class="pick"><input type="checkbox" v-model="picked" :value="i.id" :disabled="i.taken" /><span>{{ i.title }}</span></label>
            <p class="mute"><strong v-if="i.taken">Already in Hamlet. </strong><strong v-else-if="i.begun">Begun: {{ i.begun }} {{ i.begun === 1 ? "part is" : "parts are" }} in progress. </strong>{{ i.id }}, {{ i.note }}</p>
            <details v-if="i.body"><summary>Read it</summary><Rich :text="i.body" /></details></li></ul>
          <div v-if="k.shown.length < k.items.length" class="row"><button @click="all[k.key] = true">Show {{ k.items.length - k.shown.length }} more</button></div></section></template></section></div>`,
};
