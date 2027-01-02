// The Settings page: pausing new work, what Hamlet may do, the logins and the last changes. All else is under one fold.
import { computed, inject, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from "/vue.js";
import { Act, clock, Plans } from "/parts.js";

/** Something that is on or off, with a button for each. `args` gives what each of them sends. */
const OnOff = {
  props: ["label", "about", "on", "tool", "args"],
  setup(props) {
    const hub = inject("hub"), again = inject("again"), busy = ref(false);
    const press = async (on) => {
      if (on === props.on || busy.value) return;
      busy.value = true;
      if (await hub.act(props.tool, props.args(on ? "on" : "off"), `${props.label}, ${on ? "on" : "off"}`)) await again();
      busy.value = false;
    };
    return { press };
  },
  template: `<li class="setting"><div><h3>{{ label }}</h3><p v-if="about" class="mute">{{ about }}</p></div><div class="chips" role="group" :aria-label="label"><button :aria-pressed="on" @click="press(true)">On</button><button :aria-pressed="!on" @click="press(false)">Off</button></div></li>`,
};

const Agents = {
  props: ["x"],
  setup(props) {
    const hub = inject("hub"), again = inject("again"), busy = ref(false), chosen = ref("");
    const change = async (e) => {
      // It is not switched off meanwhile, or the keyboard would lose its place.
      if (!busy.value) {
        [chosen.value, busy.value] = [e.target.value, true];
        if (await hub.act("set_setting", { setting: "agents", value: e.target.value }, "Agents at once")) await again();
        busy.value = false;
      }
      // What was refused must not go on standing there as if it held.
      e.target.value = props.x.now;
    };
    return { busy, chosen, change };
  },
  template: `<li class="setting"><label for="set-agents">Agents at once</label><select id="set-agents" :value="busy ? chosen : x.now" :aria-busy="busy" @change="change"><option v-for="n in x.most" :key="n" :value="String(n)">{{ n }}{{ String(n) === x.usual ? " (usual)" : "" }}</option></select></li>`,
};

/** The colours, kept in this browser alone. */
const Theme = {
  setup() {
    const names = ref(window.themes.all()), now = ref(window.themes.chosen()), wear = window.themes.wear;
    const read = () => ((names.value = window.themes.all()), (now.value = window.themes.chosen()));
    // Another tab may change it too.
    addEventListener("theme", read), onUnmounted(() => removeEventListener("theme", read));
    const say = (name) => name[0].toUpperCase() + name.slice(1).replaceAll("-", " ");
    return { names, now, wear, say };
  },
  template: `<section id="settings-theme"><h2>Theme</h2><div class="themes" role="group" aria-label="Theme"><button v-for="n in names" :key="n" :aria-pressed="now === n" @click="wear(n)">{{ say(n) }}</button><button :aria-pressed="now === 'system'" @click="wear('system')">Match this computer</button></div><p class="mute">For this browser. Match this computer changes between Navy and Daylight with its light and dark setting.</p></section>`,
};

/** Connectors that help with building software, each with its page in Claude's own directory, where it is added. */
const MORE = [
  ["Linear", "Issues and projects", "https://mcp.linear.app/", "fa50c30c-9f62-4f94-b851-217868185db6"],
  ["Atlassian", "Jira and Confluence", "https://mcp.atlassian.com/", "11ba10d9-477b-4988-bd1c-90a7fa680dc1"],
  ["ClickUp", "Tasks and projects", "https://mcp.clickup.com/", "aa5a2bca-4004-49ea-bc2b-978162587a3a"],
  ["Notion", "Pages and databases", "https://mcp.notion.com/", "69f3a300-cc60-48c4-b237-dfac56530dbf"],
  ["Google Drive", "Documents and files", null, "b89f7865-a755-4f86-8062-c3bd651740ce"],
  ["Slack", "What was said in a channel", "https://mcp.slack.com/", "597f662f-36de-437e-836e-5a81013cbfbe"],
  ["Figma", "Designs and their measures", "https://mcp.figma.com/", "c758d038-d8eb-4421-b426-9dd68dc7f84a"],
  ["Sentry", "Errors in your live app", "https://mcp.sentry.dev/", "46d6322a-5f75-4822-b739-f49261805e9c"],
].map(([name, about, at, id]) => ({ name, about, at, to: `https://claude.ai/directory/${id}` }));

/** How long after a link to Claude's page was pressed coming back still looks for what was added. */
const ADDING_MS = 10 * 60_000;

/** What Hamlet reaches outside: GitHub through its own command, and the connectors of the Claude account. */
const Connections = {
  components: { Act, OnOff },
  props: ["c"],
  setup(props) {
    const hub = inject("hub"), again = inject("again");
    // The first time there is nothing to show, so it is read without being asked.
    onMounted(async () => { if (props.c.github.state === null || !props.c.claude.read) if (await hub.act("read_connections", {}, "")) await again(); });
    const usable = computed(() => props.c.claude.list.filter((k) => k.state === "ready" && k.reads)), allOn = computed(() => usable.value.every((k) => k.on));
    const more = computed(() => MORE.filter((m) => !props.c.claude.list.some((k) => k.name === m.name || (m.at && k.url.startsWith(m.at)))));
    // Adding one happens on Claude's page. Whoever comes back from there finds it here without looking again by hand.
    const before = shallowRef(null), looking = ref(false), tried = ref(false);
    const said = computed(() => {
      if (looking.value) return "Looking for what you added…";
      const was = (k) => before.value.find((b) => b.url === k.url), list = before.value ? props.c.claude.list : [], ready = usable.value.filter((k) => list.includes(k) && was(k)?.state !== "ready");
      // One that was there before and stopped answering was not added now.
      const off = ready.filter((k) => !k.on), on = ready.filter((k) => k.on), not = list.filter((k) => !was(k) && !ready.includes(k)), names = (some) => some.map((k) => k.name).join(" and ");
      const found = [off.length && `${names(off)} can be used now. Switch ${off.length > 1 ? "them" : "it"} on below.`, on.length && `${names(on)} can be used now.`, not.length && `${names(not)} cannot be used yet. See why below.`].filter(Boolean);
      if (found.length) return found.join(" ");
      // What went wrong with the list is said above it.
      return tried.value && !props.c.claude.lacks ? "Nothing new yet. If you have added one, press Look again." : "";
    });
    let since = 0, away = false, returned = false;
    const leave = () => ([before.value, tried.value, since] = [props.c.claude.list, false, Date.now()]), left = () => (away = true);
    const back = async () => {
      if (document.hidden) return left();
      // One return may be told of twice, and a look takes seconds: who left and came back during one gets another after it.
      if (!away || !since) return;
      away = false;
      // More may be added from the page that is open there, so finding one does not end it.
      if (Date.now() - since > ADDING_MS) return void ([since, tried.value] = [0, false]);
      returned = true;
      if (looking.value) return;
      looking.value = true;
      while (returned) {
        returned = false;
        if (await hub.act("read_connections", {}, "")) await again(), (tried.value = true);
      }
      looking.value = false;
    };
    onMounted(() => (document.addEventListener("visibilitychange", back), addEventListener("focus", back), addEventListener("blur", left)));
    onUnmounted(() => (document.removeEventListener("visibilitychange", back), removeEventListener("focus", back), removeEventListener("blur", left)));
    return { usable, allOn, more, said, out: { click: leave, auxclick: leave }, show: (state) => ({ state }), to: (url) => (state) => ({ connector: url, state }), PAGE: "https://claude.ai/customize/connectors", ALL: "https://claude.ai/directory" };
  },
  template: `<section id="settings-connections"><div class="head"><h2>Connections</h2><Act label="Look again" tool="read_connections" :args="{}" /></div>
    <ul class="set">
      <OnOff v-if="c.github.state === 'ready'" label="GitHub" :about="'Shows your open issues and pull requests on the Work page. Signed in as ' + c.github.who + '.'" :on="c.github.on" tool="show_github" :args="show" />
      <li v-else class="setting"><div><h3>GitHub</h3>
        <p v-if="c.github.signing">Open <a :href="c.github.signing.url" target="_blank" rel="noopener">GitHub's sign-in page</a> and enter this code: <strong class="mono">{{ c.github.signing.code }}</strong></p>
        <p v-else-if="c.github.state === null" class="mute">Looking…</p>
        <p v-else-if="c.github.state === 'elsewhere'" class="mute">This project is not on GitHub.</p>
        <p v-else-if="c.github.state === 'no-gh'" class="mute">Install <a href="https://cli.github.com" target="_blank" rel="noopener">GitHub's command line tool</a> first, then look again.</p>
        <p v-else-if="c.github.state === 'failed'" class="warn">GitHub could not be asked: {{ c.github.why }}</p>
        <p v-else class="mute">Shows your open issues and pull requests on the Work page.</p></div>
        <Act v-if="c.github.state === 'sign-in' || c.github.signing" :label="c.github.signing ? 'New code' : 'Connect'" tool="connect_github" :args="{}" :main="!c.github.signing" /></li>
    </ul>
    <div class="head"><h3>From your Claude account</h3><Act v-if="usable.length > 1" :key="String(allOn)" :label="allOn ? 'Turn all off' : 'Turn all on'" tool="switch_connector" :args="{ connector: 'all', state: allOn ? 'off' : 'on' }" /></div>
    <p class="mute">Each is off until you switch it on, since some hold private things, such as your mail. Hamlet can then look things up there, and cannot change anything.</p>
    <p v-if="c.claude.lacks === 'key'" class="mute">Hamlet pays by API key, and Claude gives connectors only to a Claude plan.</p>
    <p v-else-if="c.claude.lacks === 'sign-in'" class="warn">Claude is not signed in to with a plan on this computer. <a href="#settings/logins">See Logins</a></p>
    <p v-else-if="c.claude.lacks === 'failed'" class="warn">The list could not be read: {{ c.claude.why }}</p>
    <p v-else-if="!c.claude.read" class="mute" role="status">Looking…</p>
    <p role="status">{{ said }}</p>
    <ul v-if="c.claude.list.length" class="set"><template v-for="k in c.claude.list" :key="k.url">
      <OnOff v-if="k.state === 'ready' && k.reads" :label="k.name" :on="k.on" tool="switch_connector" :args="to(k.url)" />
      <li v-else class="setting"><div><h3>{{ k.name }}</h3><p class="mute">{{ k.state === 'sign-in' ? "Needs a new sign-in on Claude's page." : k.state === 'ready' ? "Has nothing that only reads." : "Did not answer." }}</p></div><a v-if="k.state === 'sign-in'" class="button" :href="PAGE" target="_blank" rel="noopener" v-on="out">Sign in</a></li></template></ul>
    <template v-if="c.claude.read && !c.claude.lacks"><h3>Add another</h3><p class="mute">Each opens on Claude's page. Add it there, then come back here.</p>
      <ul class="addable"><li v-for="m in more" :key="m.name"><a :href="m.to" target="_blank" rel="noopener" v-on="out"><strong>{{ m.name }}</strong><span class="mute">{{ m.about }}</span></a></li></ul>
      <p><a :href="ALL" target="_blank" rel="noopener" v-on="out">See all of Claude's connectors</a></p></template></section>`,
};

/** The links that stay at the top, one for each part of the page that is there. The one being read is marked. */
const Parts = {
  props: ["parts"],
  setup(props) {
    const hub = inject("hub"), nav = ref(null), now = ref(props.parts[0][0]), at = (id) => document.getElementById(`settings-${id}`);
    // The last parts can be too short to reach the top, so at the end of the page the one that was asked for is marked, and else the last.
    let wanted = "";
    const mark = () => {
      const line = nav.value.getBoundingClientRect().bottom + 30, ids = props.parts.map(([id]) => id), page = document.documentElement;
      const end = scrollY > 0 && scrollY + innerHeight >= page.scrollHeight - 2;
      if (!end) wanted = "";
      now.value = end ? (ids.includes(wanted) ? wanted : ids.at(-1)) : (ids.findLast((id) => at(id).getBoundingClientRect().top <= line) ?? ids[0]);
    };
    const go = (id) => {
      const part = at(id);
      if (!part) return;
      if (part.localName === "details") part.open = true;
      part.scrollIntoView({ block: "start" });
      // The keyboard goes on from there, and not from the links.
      part.tabIndex = -1, part.focus({ preventScroll: true });
      wanted = id, mark();
    };
    // An address may name a part, such as the logins. It is gone to once the page is drawn, and again when another link is followed.
    watch(() => hub.route.part, (part) => part && go(part), { flush: "post" });
    // On a phone the row is wider than the page, so the marked one is brought into view. Only the row moves.
    watch(now, () => { const row = nav.value, link = row.querySelector("[aria-current]"); row.scrollLeft = link.offsetLeft - row.offsetLeft - (row.clientWidth - link.offsetWidth) / 2; }, { flush: "post" });
    // What is folded out or comes in later moves the parts without a scroll.
    const grown = new ResizeObserver(mark);
    onMounted(() => (addEventListener("scroll", mark, { passive: true }), grown.observe(document.body), hub.route.part && nextTick(() => go(hub.route.part))));
    onUnmounted(() => (removeEventListener("scroll", mark), grown.disconnect()));
    // The link of the address that the page has already changes no address, so it is followed by hand.
    const again = (to) => location.hash === to && hub.go(to);
    return { nav, now, again };
  },
  template: `<nav ref="nav" class="jumps" aria-label="Parts of Settings"><a v-for="[id, name] in parts" :key="id" :href="'#settings/' + id" :aria-current="now === id ? 'true' : null" @click="again('#settings/' + id)">{{ name }}</a></nav>`,
};

const WHO = { owner: "you", orchestrator: "Hamlet" }, FEW = 3;
export const Settings = {
  components: { Act, Agents, Connections, OnOff, Parts, Plans, Theme },
  setup() {
    const hub = inject("hub"), s = hub.state, x = shallowRef(null), all = ref(false);
    let asked = 0, shown = 0;
    // Several reads may be under way. One that was asked for before what stands here is older than it.
    const read = async () => { const n = (asked += 1), got = await hub.read("/api/settings"); if (got && n > shown) [shown, x.value] = [n, got]; };
    provide("again", read);
    watch(s, read, { immediate: true });
    const parts = computed(() => [["new-work", "New work"], x.value.powers && ["powers", "Permissions"], ["logins", "Logins"], x.value.connections && ["connections", "Connections"], ["theme", "Theme"], ["changes", "Last changes"], ["more", "More"]].filter(Boolean));
    return { s, x, all, parts, clock, WHO, FEW, power: (p) => (state) => ({ power: p, state }), named: (w) => (state) => ({ [w.argument]: state }) };
  },
  template: `<div class="settings"><h1>Settings</h1><Parts v-if="x" :parts="parts" />
    <section id="settings-new-work" class="card" :class="{ ask: s.workPaused }"><div class="head"><h2>{{ s.workPaused ? "All new work is paused" : "New work starts by itself" }}</h2>
      <Act v-if="s.workPaused" key="on" label="Start new work again" tool="set_setting" :args="{ setting: 'new-work', value: 'on' }" main /><Act v-else key="off" label="Pause all new work" tool="set_setting" :args="{ setting: 'new-work', value: 'off' }" /></div>
      <p class="mute">{{ s.workPaused ? "Nothing new starts." : "While paused, nothing new starts." }} Agents at work finish. Reviews, checks, landing and the chat go on.</p></section>
    <p v-if="!x" class="empty">Loading…</p><template v-else>
    <div v-for="i in x.ignored" :key="i.key" class="row"><p class="warn">{{ i.label }}: the stored value “{{ i.value }}” is not used, since {{ i.why }}. The usual one holds: {{ i.usual }}.</p><Act label="Clear it" tool="set_setting" :args="{ setting: i.key }" /></div>
    <section v-if="x.powers" id="settings-powers"><h2>What Hamlet may do by itself</h2><ul class="set"><OnOff v-for="p in x.powers" :key="p.power" :label="p.label" :on="p.on" tool="switch_power" :args="power(p.power)" /></ul></section>
    <section id="settings-logins"><div class="head"><h2>Logins</h2><Act label="Read the levels again" tool="refresh_plans" :args="{}" /></div><p class="mute">Hamlet uses the sign-in each command already has on this machine. Stop ends what that provider is doing now.</p><Plans /></section>
    <Connections v-if="x.connections" :c="x.connections" />
    <Theme />
    <section id="settings-changes"><h2>Last changes</h2><p v-if="!x.history.length" class="mute">None yet. Logins are not listed here.</p>
      <ul v-else class="set"><li v-for="h in (all ? x.history : x.history.slice(0, FEW))" :key="h.seq" class="setting"><div><h3>{{ h.label }}: {{ h.was }} to {{ h.now }}</h3><p class="mute">{{ clock(h.at) }}{{ WHO[h.by] ? ", by " + WHO[h.by] : "" }}</p></div><Act v-if="h.undo" label="Undo" :aria-label="'Undo: ' + h.label" :tool="h.power ? 'switch_power' : 'undo_setting'" :args="h.power ? { power: h.power, state: h.was } : { change: h.seq }" /></li></ul>
      <div v-if="x.history.length > FEW" class="row"><button class="link" :aria-expanded="all" @click="all = !all">{{ all ? "Show fewer" : "Show all " + x.history.length }}</button></div></section>
    <details id="settings-more"><summary>More</summary><ul class="set"><Agents :x="x.agents" /><OnOff v-for="w in x.switches" :key="w.id" :label="w.label" :about="w.about" :on="w.on" :tool="w.tool" :args="named(w)" /></ul></details></template></div>`,
};
