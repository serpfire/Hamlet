// On the Work page: how many items of the tracker look like the same work, with the one way to settle them (cleanup.js) and
// what was settled, and beside what is picked to be built, what goes well with it.
import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { CleanUp, running, stands } from "/cleanup.js";
import { Go } from "/links.js";
import { ago, ask } from "/parts.js";

/** How often it is read again, and how often while Jev is still being asked or the items are still being read. */
const AGAIN_MS = 120_000, SOON_MS = 10_000;
/** How long after the last press on a box what goes with the picked ones is looked for. */
const PAUSE_MS = 400;
const pairs = (n) => (n === 1 ? "1 pair" : `${n} pairs`);

export const Alike = {
  components: { CleanUp, Go },
  emits: ["changed"],
  setup(_, { emit }) {
    const hub = inject("hub"), got = shallowRef(null), wrong = ref(""), busy = ref(false);
    let again, asked = 0;
    const read = async () => {
      clearTimeout(again);
      const mine = (asked += 1), found = await ask("/api/alike").then((all) => ({ all }), (error) => ({ error }));
      // What was asked for before says nothing of what was done since.
      if (mine !== asked) return;
      wrong.value = found.error?.message ?? "";
      if (found.all) got.value = found.all;
      again = setTimeout(() => (document.hidden ? plan() : read()), (got.value?.left > 0 && !got.value.trouble) || got.value?.words_only ? SOON_MS : AGAIN_MS);
    };
    const plan = () => { clearTimeout(again), (again = setTimeout(() => (document.hidden ? plan() : read()), SOON_MS)); };
    onMounted(read), onUnmounted(() => clearTimeout(again));
    const undo = async (tool, args) => {
      busy.value = true;
      await hub.tryTo(async () => hub.say((await ask("/api/do", { tool, args })).result));
      // One that failed may have done some of it, and the lists below name what is closed or open again.
      emit("changed"), await read(), (busy.value = false);
    };
    const cleaned = async () => (emit("changed"), await read());
    // While a clean-up writes to the tracker nothing else is pressed beside it.
    const found = computed(() => {
      const part = got.value.groups.filter((g) => g.part).length, same = got.value.groups.length - part, of = (n) => (n === 1 ? "1 group of open items" : `${n} groups of open items`);
      if (part + same === 0) return "None now.";
      return `${same === 0 ? `${of(part)} ${part === 1 ? "asks" : "ask"} for some of the same work.` : `${of(same)} ${same === 1 ? "looks" : "look"} like the same work${part === 0 ? "." : `, and ${part} more ${part === 1 ? "shares" : "share"} some of it.`}`} Nothing changes until you say so.`;
    });
    return { got, wrong, busy, found, held: computed(() => busy.value || running.value), cleaned, undo, pairs, ago };
  },
  template: `<section v-if="wrong || got?.works" class="alike"><div class="head"><h2>Possible duplicates <span v-if="got" class="mute">{{ got.groups.length }}</span></h2><CleanUp v-if="got" :got="got" :wrong="wrong" :busy="busy" :again="cleaned" /></div>
      <p v-if="wrong" class="said">These could not be read: {{ wrong }}</p><template v-if="got">
        <p :class="{ mute: !got.groups.length }">{{ found }}</p>
        <p v-if="got.words_only" class="mute">{{ got.words_only }}</p>
        <p v-if="got.trouble && got.left && !got.keyless" class="warn">Jev could not be asked about {{ pairs(got.left) }} that code alone cannot tell, so those go by their words alone. {{ got.trouble }}</p><p v-else-if="got.left && !got.keyless" class="mute">Jev is still asked about {{ pairs(got.left) }}.</p>
        <details v-if="got.keyless && got.left"><summary>Optional: have fewer to check yourself</summary><p class="mute">Hamlet works without it. With an OpenRouter key, a small model called Jev reads the pairs that Hamlet is not sure of, {{ pairs(got.left) }} now. Their text goes to OpenRouter for that, with the comments under those you compare and under the next two groups. {{ got.trouble }}</p></details>
        <details v-if="got.combined.length"><summary>Combined lately, {{ got.combined.length }}</summary><ul class="list"><li v-for="c in got.combined" :key="c.id"><p><strong>{{ c.title }}</strong></p><p class="mute">{{ c.id }} went {{ c.half ? "only half " : "" }}into {{ c.into }} {{ ago(c.at) }}{{ c.half ? ", since that stopped. Undo it, or combine them again" : "" }}</p><div class="row"><button :disabled="held" @click="undo('split_item', { item: c.id, why: 'The owner took it out again on the Work page' })">Undo</button></div></li></ul></details>
        <details v-if="got.kept.length"><summary>Marked as different work, {{ got.kept.length }}</summary><ul class="list"><li v-for="k in got.kept" :key="k.items.map((i) => i.id).join(' ')"><p v-for="i in k.items" :key="i.id"><Go :to="{ kind: 'item', id: 'issue:' + i.id }">{{ i.title }}</Go></p><p class="mute">{{ ago(k.at) }}</p><div class="row"><button :disabled="held" @click="undo('not_apart', { items: k.items.map((i) => i.id) })">Undo</button></div></li></ul></details>
      </template></section>`,
};

/** What goes well with the picked items, by what Hamlet found. One that can be picked too has a box. */
export const Beside = {
  components: { Go },
  props: ["picked", "free"],
  emits: ["update:picked"],
  setup(props, { emit }) {
    const near = shallowRef(null), looking = ref(false);
    let wait, asked = 0;
    // What was taken in from here stays in the list with its box, so that it can be taken out again.
    const from = shallowRef([]), added = new Set();
    watch(() => props.picked.join(" "), () => {
      const base = props.picked.filter((id) => !added.has(id));
      [...added].filter((id) => !props.picked.includes(id)).forEach((id) => added.delete(id));
      if (base.length === 0) return (clearTimeout(wait), (near.value = null), (from.value = []), added.clear(), (asked += 1), (looking.value = false));
      if (base.join(" ") === from.value.join(" ")) return;
      clearTimeout(wait);
      from.value = base, looking.value = true;
      wait = setTimeout(async () => {
        const mine = (asked += 1), found = await ask(`/api/alike?${base.map((id) => `id=${encodeURIComponent(id)}`).join("&")}`).catch((error) => (console.error("what goes with these:", error), null));
        if (mine === asked) (near.value = found), (looking.value = false);
      }, PAUSE_MS);
    }, { immediate: true });
    onUnmounted(() => (clearTimeout(wait), (asked += 1)));
    const rows = computed(() => (near.value?.works ? [...near.value.look_the_same.map((i) => ({ ...i, same: true })), ...near.value.belong_with_it] : []).filter((i) => added.has(i.id) || !from.value.includes(i.id)));
    const pick = (id, on) => (on ? added.add(id) : added.delete(id), emit("update:picked", on ? [...props.picked, id] : props.picked.filter((p) => p !== id)));
    return { rows, looking, pick, stands };
  },
  template: `<section v-if="looking || rows.length" class="beside" role="status"><h3>Goes well with what you picked</h3><p class="mute">{{ looking ? "Looking…" : "They are about the same thing or name the same files, so they cost least when they are built together." }}</p>
      <ul v-if="rows.length" class="list"><li v-for="i in rows" :key="i.id"><label v-if="free.includes(i.id)" class="pick"><input type="checkbox" :checked="picked.includes(i.id)" @change="pick(i.id, $event.target.checked)" /><span>{{ i.title }}</span></label><Go v-else :to="{ kind: 'item', id: 'issue:' + i.id }">{{ i.title }}</Go>
        <p class="mute"><strong v-if="i.same">Looks like the same work. </strong>{{ stands(i) }}{{ i.free ? "" : ", cannot start now" }}. {{ i.why.slice(0, 1).toUpperCase() + i.why.slice(1) }}.</p></li></ul></section>`,
};
