// Items that may be the same work, side by side: what each is about in plain words, what only one of them asks for, and what
// both do, with each thing in a row with what is most like it in the other. One group is shown at a time, with one question
// under it, and with the answer the next one comes. Which things belong in a row and what is the same is said by the server
// (points.ts), and nothing here compares anything but the words of two that stand in one row, to mark those that the other
// lacks. This only shows and asks. What becomes of the answers is the business of cleanup.js.
import { computed, ref, watch } from "/vue.js";
import { Go, Rich } from "/links.js";

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Where an item stands, in a word. That it is open goes without saying. */
export const stands = (i) => [i.id, i.task ? `${i.status} by ${i.task}` : i.status === "open" ? "" : i.status.replace("_", " "), i.area].filter(Boolean).join(", ");
/** How much of one thing is shown until somebody asks for all of it. */
const LONG = 320;

const word = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
/** A text in pieces, each with whether the other lacks it. Two that share less than half of their words are two things, and nothing in them is marked. */
function marked(text, other) {
  const words = text.split(/(\s+)/), there = new Set((other ?? "").split(/\s+/).map(word)), mine = words.map(word).filter(Boolean), out = [];
  const near = other !== undefined && mine.filter((w) => there.has(w)).length * 2 >= Math.min(mine.length, there.size);
  for (const w of words) {
    const lacks = near && word(w) !== "" && !there.has(word(w)), last = out.at(-1);
    if (w.trim() === "") out.push({ text: w, lacks: false });
    // Two in a row are marked as one, with the space between them.
    else if (lacks && out.at(-2)?.lacks) out.at(-2).text += last.text + w, out.pop();
    else out.push({ text: w, lacks });
  }
  return out;
}

/** One thing in plain words, or in its own with what the other lacks marked, and the rest of a long one behind a press. */
const Words = {
  props: ["point", "beside", "exact"],
  setup(props) {
    const all = ref(false), easy = computed(() => (props.exact ? undefined : props.point.easy)), long = computed(() => !easy.value && props.point.text.length > LONG + 80), shown = computed(() => (long.value && !all.value ? `${props.point.text.slice(0, LONG).replace(/\s+\S*$/, "")}…` : props.point.text));
    return { all, long, easy, pieces: computed(() => marked(shown.value, props.beside?.text)) };
  },
  template: `<span class="words"><template v-if="easy">{{ easy }}</template><template v-else><span v-if="point.under || point.title" class="mute">{{ point.title ? "Its title" : point.under }}: </span><template v-for="(p, i) in pieces" :key="i"><mark v-if="p.lacks">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template> <button v-if="long" type="button" class="link" @click.prevent="all = !all">{{ all ? "Show less" : "Show all" }}</button></template></span>`,
};

/** One thing that one of the two asks for, with its tick where it can be picked. `which` says whose it is, for a narrow screen, where nothing stands beside anything. */
const Thing = {
  components: { Words },
  props: ["point", "beside", "exact", "which", "pickable", "comes", "note"],
  emits: ["pick"],
  setup: (props) => ({ why: computed(() => { const p = props.point; return p.come === false ? `Better left out${p.why ? `: ${p.why}` : ""}` : p.why ?? ""; }) }),
  template: `<div class="cell" :class="{ off: pickable && !comes }"><span class="which">{{ which }}</span><label v-if="pickable" class="pick"><input type="checkbox" :checked="comes" @change="$emit('pick', point, $event.target.checked)" /><Words :point="point" :beside="beside" :exact="exact" /></label><Words v-else :point="point" :beside="beside" :exact="exact" /><p v-if="pickable ? why : note" class="why" :class="{ warn: pickable && point.come === false }">{{ pickable ? why : note }}</p></div>`,
};

export const Compare = {
  components: { Go, Rich, Thing, Words },
  /** `share` is what the server says of them, with the one that stays (`home`) first. `left` are the ids of those that were left out as different work, `seen` tells of each whether it stood
      beside it already, and with 2 that what is recommended stood there too. `many` tells that they are too many to be held beside each other, `comes` says whether a thing comes along, and `kept` that something
      was left out with the answer that was given. */
  props: ["g", "share", "home", "left", "seen", "many", "comes", "says", "kept", "cannot", "combines"],
  emits: ["answer", "stay", "leave", "pick", "saw", "retry"],
  setup(props, { emit }) {
    const keep = computed(() => props.g.items.find((i) => i.id === props.home)), others = computed(() => props.g.items.filter((i) => i.id !== props.home)), at = ref(null), full = ref(false), exact = ref(false);
    const other = computed(() => others.value.find((i) => i.id === at.value) ?? others.value[0]), isOut = computed(() => props.left.includes(other.value.id)), ready = computed(() => !!props.share?.print);
    watch(() => props.g, () => { (at.value = null), (full.value = false); });
    const by = computed(() => new Map((props.share?.points ?? []).map((p) => [p.id, p]))), beside = computed(() => props.share?.beside.find((b) => b.item === other.value.id));
    const rows = (all) => (all ?? []).map(([k, o]) => ({ key: `${k} ${o}`, both: [by.value.get(k), by.value.get(o)] })), differ = computed(() => rows(beside.value?.differ)), same = computed(() => rows(beside.value?.same));
    /** What differs: two that are about the same thing, and what has nothing like it in the other, of the first one and of the second. */
    const close = computed(() => differ.value.filter((r) => r.both[0] && r.both[1])), alone = computed(() => [0, 1].map((n) => differ.value.filter((r) => !r.both[1 - n]).map((r) => r.both[n])));
    const easy = computed(() => (props.share?.points ?? []).some((p) => p.easy)), plain = computed(() => easy.value && !exact.value);
    /** What can be picked: what no other asks for, and the very same of another that goes, which are one. */
    const open = (p) => p.twin === null || p.as !== undefined, picks = computed(() => (props.share?.points ?? []).filter((p) => p.twin === null)), out = computed(() => picks.value.filter((p) => !props.comes(p)));
    /** Whether one that goes says something that the one that stays was to say, and the thing there that says it was left out. Then it is looked at again what becomes of it (points.ts). */
    const instead = (k, o) => props.combines && !!k && !!o && k.item === props.home && o.twin === props.home && open(k) && !props.comes(k);
    /** What a thing that cannot be picked is there for. */
    const note = (p, beside) => (open(p) ? "" : instead(beside, p) ? "You left out what says this too, so it comes along, unless something else there says it." : p.item !== props.home || p.twin === other.value.id ? "The other one asks for this too." : `${p.twin} asks for this too, so it stays.`);
    /** Nobody can say yes to what is still being compared, since what was unticked would count for nothing. */
    const waits = computed(() => !ready.value && !props.many && !allOut.value && (!props.share || props.share.still === "comparing")), allOut = computed(() => props.left.length === others.value.length);
    /** Those that were not looked at yet, and those that something was recommended for since. It counts only once it was seen. */
    const away = (is) => others.value.flatMap((i, n) => (i.id === other.value.id || props.left.includes(i.id) || !is(i.id) ? [] : [n + 2])).join(", "), unseen = computed(() => away((id) => !props.seen[id]));
    const since = computed(() => away((id) => props.seen[id] === 1 && props.share.still === null && picks.value.some((p) => p.item === id && p.come === false && props.comes(p))));
    watch(() => (ready.value && !isOut.value ? [props.home, other.value.id, props.share.still === null].join("\n") : ""), (now) => now && emit("saw", other.value.id, props.share.still === null), { immediate: true });
    /** What a yes would do with what differs. What becomes of the items stands over each of them. */
    const then = computed(() => {
      const added = picks.value.filter((p) => p.item !== props.home && props.comes(p)).length, lost = out.value.length, swapped = (props.share?.beside ?? []).flatMap((b) => b.differ).filter(([k, o]) => instead(by.value.get(k), by.value.get(o))).length;
      return ready.value ? [added > 0 ? `${count(added, "thing", "things")} will be added to the one that stays.` : picks.value.length > 0 && swapped === 0 ? "Nothing will be added to the one that stays." : "", lost > 0 ? `${count(lost, "thing is", "things are")} left out.` : "", swapped > 0 ? `${count(swapped, "thing", "things")} may come along instead.` : "",
        unseen.value ? `You have not looked at number ${unseen.value} yet, so all of ${unseen.value.includes(",") ? "them" : "it"} would come along.` : "", since.value ? `There is a recommendation for number ${since.value} now. It counts once you have looked there again.` : ""].filter(Boolean).join(" ") : "";
    });
    /** What both say, as one text to read: the plain words of either, or their own where those are the same. Else both stand there. */
    const once = ({ both: [a, b] }) => { const own = (p) => `${p.under} ${p.text}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), easy = plain.value && [a, b].find((p) => p?.easy); return easy || (a && b && own(a) === own(b) ? a : null); };
    const marks = computed(() => close.value.some(({ both: [a, b] }) => marked(a.text, b.text).some((p) => p.lacks) || marked(b.text, a.text).some((p) => p.lacks)));
    return { keep, others, other, at, full, exact, easy, plain, isOut, ready, waits, allOut, differ, close, alone, same, open, note, then, once, marks, stands, recommended: computed(() => picks.value.some((p) => p.come !== undefined)) };
  },
  template: `<div class="compare">
    <p v-if="share?.differ" class="gap"><strong>In short:</strong> {{ share.differ }} <span class="mute">Claude wrote this.</span></p>
    <p v-else-if="share?.still === 'asking'" class="gap mute">Claude is reading them, to say in plain words how they differ…</p>
    <p v-for="s in g.said" :key="s" class="warn">{{ s }}</p><p v-if="cannot" class="warn">{{ cannot }}</p>
    <div v-if="others.length > 1" class="row"><span>Beside the first one:</span><div class="chips" role="group" aria-label="Which one stands beside the first"><button v-for="(i, n) in others" :key="i.id" :aria-pressed="i.id === other.id" @click="at = i.id">{{ n + 2 }}. {{ i.title.length > 34 ? i.title.slice(0, 32) + "…" : i.title }}</button></div></div>
    <div class="two tops"><article v-for="(i, n) in [keep, other]" :key="i.id" :aria-label="n === 0 ? 'The first one' : 'The second one'">
        <div class="row apart"><p class="fate" :class="{ goes: n === 1 && !isOut }"><span class="which">{{ n === 0 ? "First: " : "Second: " }}</span>{{ !combines ? "Is open" : n === 0 ? "Stays open" : isOut ? "Stays open, different work" : "Would be closed" }}</p><button v-if="n === 1 && combines" class="link" @click="$emit('stay', i.id)">Keep this one instead</button></div>
        <p class="title"><Go :to="{ kind: 'item', id: 'issue:' + i.id }"><strong>{{ i.title }}</strong></Go> <span class="mute">{{ stands(i) }}</span></p>
        <p v-if="share?.gist[i.id]">{{ share.gist[i.id] }}</p>
        <label v-if="n === 1 && combines && (others.length > 1 || isOut)" class="pick"><input type="checkbox" :checked="isOut" @change="$emit('leave', i.id, $event.target.checked)" /><span>Leave this one out, it is different work</span></label></article></div>
    <p v-if="isOut" class="mute">You left this one out, so it stays open as it is.</p>
    <p v-else-if="many" class="mute">These are too many to hold beside each other, so all that they ask for comes along.</p>
    <p v-else-if="!share || share.still === 'comparing'" role="status" class="mute">Comparing them…</p>
    <div v-else-if="!ready" class="row"><p class="warn">They could not be compared: {{ share.wrong }}{{ !combines ? "" : kept ? ". What you picked before still counts" : ". If you combine them now, all that they ask for comes along" }}</p><button @click="$emit('retry')">Try again</button></div>
    <template v-else>
      <div v-if="differ.length || easy" class="row apart"><p class="mute"><template v-if="!differ.length">{{ others.length > 1 ? "These two ask for the same." : "They ask for the same, so nothing has to be added." }}</template><template v-else-if="combines">What is ticked comes along. {{ share.still === "asking" ? "A recommendation is on its way." : recommended ? "Claude recommended the ticks, and you can change them." : "All of it is ticked, since there is no recommendation now." }}</template></p>
        <div v-if="easy" class="chips" role="group" aria-label="How it is written here"><button :aria-pressed="!exact" @click="exact = false">Plain words</button><button :aria-pressed="exact" @click="exact = true">Exact words</button></div></div>
      <p v-else>{{ others.length > 1 ? "These two ask for the same." : "They ask for the same, so nothing has to be added." }}</p>
      <section v-if="close.length"><h3>Alike, but not the same</h3>
        <ul class="pairs"><li v-for="r in close" :key="r.key" class="two"><Thing v-for="(p, n) in r.both" :key="p.id" :point="p" :beside="r.both[1 - n]" :exact="exact" :which="n === 0 ? 'First' : 'Second'" :pickable="combines && open(p)" :comes="comes(p)" :note="note(p, r.both[1 - n])" @pick="(...a) => $emit('pick', ...a)" /></li></ul>
        <p v-if="!plain && marks" class="mute">Words that only one of the two has are <mark>marked</mark>.</p></section>
      <section v-if="alone[0].length || alone[1].length"><h3>Only in one of them</h3>
        <div class="two"><div v-for="(all, n) in alone" :key="n" class="pairs" :class="{ bare: !all.length }"><p v-if="!all.length" class="mute">Nothing that the {{ n === 0 ? "second" : "first" }} one lacks.</p><Thing v-for="p in all" :key="p.id" :point="p" :exact="exact" :which="n === 0 ? 'First' : 'Second'" :pickable="combines && open(p)" :comes="comes(p)" :note="note(p)" @pick="(...a) => $emit('pick', ...a)" /></div></div></section>
      <section v-if="same.length"><h3>The same in both</h3>
        <ul class="pairs"><li v-for="r in same" :key="r.key"><div v-if="once(r)" class="cell"><Words :point="once(r)" :exact="exact" /></div><div v-else class="two"><template v-for="(p, n) in r.both" :key="n"><Thing v-if="p" :point="p" :exact="true" :which="n === 0 ? 'First' : 'Second'" /><p v-else class="cell none mute">Says this in other words</p></template></div></li></ul></section>
      <p v-if="plain || share.plain" class="mute">{{ plain ? "Claude put these things into plain words. The item that stays gets their exact words." : "" }} {{ share.plain ? "Only words were compared, since Jev did not answer, so some of this may say the same in other words." : "" }}</p>
      <p v-if="share.outsiders.includes(other.id)" class="mute">Comments by people who cannot push here are not carried over. They stay under {{ other.id }}.</p></template>
    <div><button :aria-expanded="full" @click="full = !full">{{ full ? "Hide the full text" : "Read both in full" }}</button>
      <div v-if="full" class="two texts"><article v-for="i in [keep, other]" :key="i.id"><p><strong>{{ i.title }}</strong></p><Rich :text="i.text || 'It has no more words than its title.'" /></article></div><p v-if="full" class="mute">Why Hamlet put them together: {{ g.why }}.</p></div>
    <div class="foot"><p role="status">{{ combines ? then : "Your tracker cannot combine items from here, so close there what is there twice." }}</p><div class="row answers" role="group" aria-label="Your answer"><button v-if="combines" :aria-pressed="says === 'same'" :disabled="!!cannot || allOut || waits" @click="$emit('answer', 'same')">{{ g.part ? "Make them one" : "Same work" }}</button><button :aria-pressed="says === 'other'" @click="$emit('answer', 'other')">{{ g.part ? "Keep both" : "Different work" }}</button><button :aria-pressed="says === 'skip'" class="skip" @click="$emit('answer', 'skip')">Skip</button></div></div></div>`,
};
