// Search over everything: "/" or Cmd-K from any screen. Each place is asked by itself, so what the harness holds shows at
// once and a slower tracker fills in below. A result opens in the popup, and closing it comes back to the results.
import { computed, inject, nextTick, onMounted, reactive, ref, watch } from "/vue.js";
import { Go } from "/links.js";
import { ago, ask } from "/parts.js";

const PLACES = { files: "files on main", issue: "issues", pull: "pull requests" };
const FEW = 6;
let last = "";

export const Find = {
  components: { Go },
  emits: ["close"],
  setup(_, { emit }) {
    const hub = inject("hub"), box = ref(null), field = ref(null), text = ref(last), at = ref(0), open = ref(new Set());
    const places = reactive({});
    let turn = 0, timer = 0;
    const look = () => {
      const mine = ++turn, q = text.value.trim();
      last = text.value;
      at.value = 0;
      open.value = new Set();
      for (const place of hub.state.value.places) {
        if (q === "") { delete places[place]; continue; }
        // What was found before stays until this place answers, so the list does not blink at every key.
        places[place] = { hits: places[place]?.hits ?? [], busy: true, wrong: "" };
        ask(`/api/search?${new URLSearchParams({ place, q })}`).then(({ hits }) => mine === turn && (places[place] = { hits, busy: false, wrong: "" }), (error) => mine === turn && (places[place] = { hits: [], busy: false, wrong: error.message }));
      }
    };
    watch(text, () => (clearTimeout(timer), (timer = setTimeout(look, 160))));
    const groups = computed(() => [...Map.groupBy(Object.values(places).flatMap((p) => p.hits), (h) => h.group)].map(([name, hits]) => ({ name, all: hits.length, hits: open.value.has(name) ? hits : hits.slice(0, FEW) })));
    const shown = computed(() => groups.value.flatMap((g) => g.hits));
    const go = (hit) => hub.open({ kind: hit.kind, id: hit.id, tab: hit.part, label: hit.title });
    const key = (e) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (by) {
        e.preventDefault();
        at.value = Math.max(0, Math.min(shown.value.length - 1, at.value + by));
        nextTick(() => box.value.querySelector(".hit.on")?.scrollIntoView({ block: "nearest" }));
      } else if (e.key === "Enter" && shown.value[at.value]) (e.preventDefault(), go(shown.value[at.value]));
      // The field would spend the first Escape on clearing itself.
      else if (e.key === "Escape") (e.preventDefault(), box.value.close());
    };
    onMounted(() => (box.value.showModal(), field.value.select(), text.value && look()));
    return { box, field, text, at, places, groups, shown, go, key, ago, PLACES, more: (name) => (open.value = new Set([...open.value, name])),
      waiting: computed(() => Object.entries(places).filter(([, p]) => p.busy).map(([n]) => PLACES[n] ?? "the harness")), wrong: computed(() => Object.entries(places).filter(([, p]) => p.wrong)),
      outside: (e) => e.target === box.value && box.value.close(), shut: () => emit("close") };
  },
  template: `<dialog ref="box" class="find" aria-label="Search" @close="shut" @click="outside"><div class="asked"><input ref="field" v-model="text" type="search" aria-label="Search everything" placeholder="Search chat, tasks, choices, issues, pull requests, files and memory" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="hits" :aria-activedescendant="shown.length ? 'hit-' + at : null" @keydown="key" /><button @click="box.close()">Close</button></div>
      <div id="hits" class="hits" role="listbox" aria-label="Results"><section v-for="g in groups" :key="g.name" role="group" :aria-label="g.name"><div class="head"><h3>{{ g.name }}</h3><button v-if="g.all > g.hits.length" class="link" @click="more(g.name)">Show all {{ g.all }}</button></div>
        <div v-for="h in g.hits" :id="'hit-' + shown.indexOf(h)" :key="h.kind + h.id + h.title" class="hit" :class="{ on: shown[at] === h }" role="option" :aria-selected="shown[at] === h" @click="$event.target.closest('a') || go(h)"><Go :to="{ kind: h.kind, id: h.id, label: h.title }" :tab="h.part">{{ h.title }}</Go><span class="mute">{{ h.note }}{{ h.note && h.at ? ", " : "" }}{{ h.at ? ago(h.at) : "" }}</span><p v-if="h.text">{{ h.text }}</p></div></section>
        <p v-for="[n, p] in wrong" :key="n" class="warn">Could not search {{ PLACES[n] ?? "the harness" }}: {{ p.wrong }}</p>
        <p class="mute" role="status">{{ waiting.length ? "Still searching " + waiting.join(" and ") + "…" : text.trim() && !shown.length ? "Nothing found for “" + text.trim() + "”." : text.trim() ? "" : "Type a word, a task or issue id, or part of a file name." }}</p></div></dialog>`,
};
