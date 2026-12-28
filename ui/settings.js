// The Settings page: pausing new work, what Hamlet may do, the logins and the last changes. All else is under one fold.
import { inject, nextTick, onUnmounted, provide, ref, shallowRef, watch } from "/vue.js";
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

const WHO = { owner: "you", orchestrator: "Hamlet" }, FEW = 3;
export const Settings = {
  components: { Act, Agents, OnOff, Plans, Theme },
  setup() {
    const hub = inject("hub"), s = hub.state, x = shallowRef(null), all = ref(false);
    let asked = 0, shown = 0;
    // Several reads may be under way. One that was asked for before what stands here is older than it.
    const read = async () => { const n = (asked += 1), got = await hub.read("/api/settings"); if (got && n > shown) [shown, x.value] = [n, got]; };
    provide("again", read);
    watch(s, read, { immediate: true });
    // A link may name a part, such as the logins. It is gone to once the page is drawn, and again when another link is followed.
    watch([() => hub.route.part, () => x.value !== null], ([part, drawn]) => { if (part && drawn) nextTick(() => document.getElementById(`settings-${part}`)?.scrollIntoView({ block: "start" })); }, { immediate: true });
    return { s, x, all, clock, WHO, FEW, power: (p) => (state) => ({ power: p, state }), named: (w) => (state) => ({ [w.argument]: state }) };
  },
  template: `<div class="settings"><h1>Settings</h1>
    <section class="card" :class="{ ask: s.workPaused }"><div class="head"><h2>{{ s.workPaused ? "All new work is paused" : "New work starts by itself" }}</h2>
      <Act v-if="s.workPaused" key="on" label="Start new work again" tool="set_setting" :args="{ setting: 'new-work', value: 'on' }" main /><Act v-else key="off" label="Pause all new work" tool="set_setting" :args="{ setting: 'new-work', value: 'off' }" /></div>
      <p class="mute">{{ s.workPaused ? "Nothing new starts." : "While paused, nothing new starts." }} Agents at work finish. Reviews, checks, landing and the chat go on.</p></section>
    <p v-if="!x" class="empty">Loading…</p><template v-else>
    <div v-for="i in x.ignored" :key="i.key" class="row"><p class="warn">{{ i.label }}: the stored value “{{ i.value }}” is not used, since {{ i.why }}. The usual one holds: {{ i.usual }}.</p><Act label="Clear it" tool="set_setting" :args="{ setting: i.key }" /></div>
    <section v-if="x.powers"><h2>What Hamlet may do by itself</h2><ul class="set"><OnOff v-for="p in x.powers" :key="p.power" :label="p.label" :on="p.on" tool="switch_power" :args="power(p.power)" /></ul></section>
    <section id="settings-logins"><div class="head"><h2>Logins</h2><Act label="Read the levels again" tool="refresh_plans" :args="{}" /></div><p class="mute">Hamlet uses the sign-in each command already has on this machine. Stop ends what that provider is doing now.</p><Plans /></section>
    <Theme />
    <section><h2>Last changes</h2><p v-if="!x.history.length" class="mute">None yet. Logins are not listed here.</p>
      <ul v-else class="set"><li v-for="h in (all ? x.history : x.history.slice(0, FEW))" :key="h.seq" class="setting"><div><h3>{{ h.label }}: {{ h.was }} to {{ h.now }}</h3><p class="mute">{{ clock(h.at) }}{{ WHO[h.by] ? ", by " + WHO[h.by] : "" }}</p></div><Act v-if="h.undo" label="Undo" :aria-label="'Undo: ' + h.label" :tool="h.power ? 'switch_power' : 'undo_setting'" :args="h.power ? { power: h.power, state: h.was } : { change: h.seq }" /></li></ul>
      <div v-if="x.history.length > FEW" class="row"><button class="link" :aria-expanded="all" @click="all = !all">{{ all ? "Show fewer" : "Show all " + x.history.length }}</button></div></section>
    <details><summary>More</summary><ul class="set"><Agents :x="x.agents" /><OnOff v-for="w in x.switches" :key="w.id" :label="w.label" :about="w.about" :on="w.on" :tool="w.tool" :args="named(w)" /></ul></details></template></div>`,
};
