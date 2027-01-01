// Clean up, on the Work page: all that looks like the same work on one screen. Each group asks one thing, whether it is the
// same work, and once that is answered each item says what becomes of it. One press then does all of it, one group after
// another. There the owner also picks what comes along when they become one, with what a model recommends ticked. What was not
// looked at there comes along whole. Each can be undone. What code alone cannot tell stands apart with no answer, since a
// press that is made without a look must not close what is not the same.
import { computed, nextTick, onUnmounted, reactive, ref, shallowRef, watch } from "/vue.js";
import { Compare, stands } from "/compare.js";
import { Go } from "/links.js";
import { ask } from "/parts.js";

export { stands };
const upper = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);
/** What names a group: the items in it, whichever of them stands first. */
const keyOf = (g) => g.items.map((i) => i.id).sort().join(" ");
/** Which of a group stays open: the one that was chosen here, or the one that Hamlet names now, but never one that was left out here as different work. */
const homeOf = (stays, without, g) => {
  const key = keyOf(g), left = g.items.filter((i) => !without[`${key} ${i.id}`]);
  return g.items.some((i) => i.id === stays[key]) ? stays[key] : ((left.find((i) => i.id === g.keep) ?? left[0])?.id ?? g.keep);
};
/** How many are taken into one item with one call (combine.ts). */
const MOST = 30;
/** How often it is asked how the items differ while that is not all there, and for how many groups after the one that is looked at, so that the next is there at once. */
const SOON_MS = 1500, AHEAD = 2;
/** Within this time a second press in the same place belongs to the first. */
const TWICE_MS = 500;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Like the steps below it is kept outside the page, so that going to another page and back does not lose it: a group that
   was answered would be back at what Hamlet says of it, and the press would close what the owner had kept. */
const list = shallowRef([]), stays = reactive({}), without = reactive({}), chosen = reactive({});
/** Which of a group stood beside the one that stays, by the group, the one that stays and its id: 1 when what differs was to be seen there, and 2 when what is recommended was too. */
const seen = reactive({});
const shares = shallowRef({}), picks = reactive({}), taken = reactive({});
/** All that was pressed at once, each with whether it is over and what went wrong. */
const steps = shallowRef([]);
export const running = computed(() => steps.value.some((s) => !s.over));

/** Does them one after another, since they all write to the same tracker. What one is refused for says nothing of the next. */
async function work() {
  for (let at = 0, stop = null; at < steps.value.length; at += 1) {
    let bad = stop && "Not tried";
    if (!stop) try {
      await ask("/api/do", { tool: steps.value[at].tool, args: steps.value[at].args });
    } catch (error) {
      bad = error.message;
      // Hamlet itself did not answer, so what became of this one is not known and the others would fare no better.
      if (error instanceof TypeError || error instanceof SyntaxError) (stop = true), (bad = `Hamlet did not answer, so it is not known whether this was done: ${bad}`);
      // Nor when the tracker takes no more for now.
      if (/rate limit/i.test(bad)) stop = true;
    }
    steps.value = steps.value.map((s, i) => (i === at ? { ...s, over: true, bad } : s));
  }
}

export const CleanUp = {
  components: { Compare, Go },
  props: ["got", "wrong", "busy", "again"],
  setup(props) {
    const box = ref(null);
    /** Whether a group is the same work, and if not, whether it is different work, was skipped, or has no answer. */
    const choice = (g) => chosen[keyOf(g)] ?? { on: props.got.combines && g.sure && !g.cannot, other: false }, home = (g) => homeOf(stays, without, g);
    // What is in the way was looked for with all of them in it and the first to stay. For any other choice the press says it.
    const blocked = (g) => !!g.cannot && home(g) === g.keep && meant(g).length === g.items.length, on = (g) => choice(g).on && !blocked(g) && meant(g).length > 1;
    const say = (g, what) => (chosen[keyOf(g)] = { on: what === "same", other: what === "other", skip: what === "skip" }), inAgain = (g, id) => delete without[`${keyOf(g)} ${id}`];
    /** An answer speaks of all of them, and only who says that they are the same work can leave one out. Given again it changes nothing. */
    const answer = (g, what) => {
      if (what === "same" ? says(g) === "same" : (g.items.forEach((i) => inAgain(g, i.id)), false)) return;
      delete taken[keyOf(g)], say(g, what), what === "same" && touched(g) && hold(g);
    };
    /** Whether the owner looked at what differs there, or picked some of it. */
    const touched = (g) => [seen, picks].some((all) => Object.keys(all).some((k) => k.startsWith(`${keyOf(g)} `)));
    /** An answer in the list. Yes to one that only partly asks for the same is no answer before it was looked at, and where something was picked what differs has to be there, or the picks would count for nothing. */
    const press = (g, what) => (what === "same" && says(g) !== "same" && (g.part || (touched(g) && !share(g)?.print && !many(g))) ? show(g) : answer(g, what));
    /** Which one stays and which is left out changes what there is to pick, so what was answered before is asked again. */
    const anew = (g) => (delete taken[keyOf(g)], choice(g).on && say(g, "")), stay = (g, id) => ((moved = performance.now()), inAgain(g, id), (stays[keyOf(g)] = id), anew(g)), leave = (g, id, out) => (out ? (without[`${keyOf(g)} ${id}`] = true) : inAgain(g, id), anew(g));
    const isOut = (g, i) => i.id !== home(g) && !!without[`${keyOf(g)} ${i.id}`], meant = (g) => g.items.filter((i) => !isOut(g, i));
    /** What is shown as the answer, and what becomes of an item by it. With all but one left out it is none of the three, and each item says that it stays. */
    const says = (g) => (on(g) ? "same" : choice(g).other ? "other" : choice(g).skip ? "skip" : ""), settled = (g) => choice(g).other || (choice(g).on && !blocked(g));
    const fate = (g, i) => (!settled(g) ? "" : isOut(g, i) ? "Stays open, different work" : choice(g).other || i.id === home(g) ? "Stays open" : "Will be closed");
    /** With every other one left out nothing is there to be combined. */
    const alone = (g) => meant(g).length < 2;
    /** The items that are compared: the one that stays, and then those that go into it. */
    const asks = (g) => [home(g), ...meant(g).map((i) => i.id).filter((id) => id !== home(g))], share = (g) => shares.value[asks(g).join(" ")];
    /** What is recommended counts only where the owner can have seen it, so all of an item that never stood beside the one that
       stays comes along. */
    const ticked = (g, p) => picks[`${keyOf(g)} ${p.key}`] ?? !(p.come === false && near(g, p).some((id) => stood(g, id) > 1)), stood = (g, id) => seen[`${keyOf(g)} ${home(g)} ${id}`] ?? 0;
    /** Beside which ones a thing was to be seen: any, for one of the item that stays, and else each that says the very same. */
    const near = (g, p) => (p.item === home(g) ? g.items.map((i) => i.id) : share(g).points.filter((o) => (o.as ?? o.id) === (p.as ?? p.id)).map((o) => o.item));
    /** It stands beside the one that stays now. Where that shows something unticked, a yes that said nothing of it is no answer yet, and nor is one to other words than those that stand there now. */
    const saw = (g, id, all) => {
      seen[`${keyOf(g)} ${home(g)} ${id}`] = Math.max(stood(g, id), all ? 2 : 1);
      if (on(g) && !held(g) && (taken[keyOf(g)]?.left > 0 || share(g)?.points.some((p) => p.twin === null && !ticked(g, p)))) delete taken[keyOf(g)], say(g, "");
    };
    /** A recommendation that comes later changes nothing of it. */
    const held = (g) => { const was = taken[keyOf(g)]; return was && was.print === share(g)?.print ? was : null; };
    /** Whether a thing comes along. */
    const comes = (g, p) => held(g)?.take.includes(p.as ?? p.id) ?? ticked(g, p);
    const keep = (g, print, points, take) => (taken[keyOf(g)] = { print, take: take.map((p) => p.id), left: points.length - take.length });
    /** Keeps what is ticked now with the answer. */
    const hold = (g) => { const { print, points } = share(g) ?? {}, open = (points ?? []).filter((p) => p.twin === null); if (print) keep(g, print, open, open.filter((p) => ticked(g, p))); };
    const pick = (g, p, yes) => {
      const was = held(g), open = share(g).points.filter((o) => o.twin === null), now = open.filter((o) => (o.id === (p.as ?? p.id) ? yes : was ? was.take.includes(o.id) : ticked(g, o)));
      (picks[`${keyOf(g)} ${p.key}`] = yes), (was || on(g)) && keep(g, share(g).print, open, now);
    };
    /** More than one call takes are not held beside each other. */
    const many = (g) => asks(g).length > MOST + 1;
    /** Which group is looked at, by its key, or null for the list. */
    const at = ref(null), inOrder = computed(() => parts.value.flatMap((p) => p.groups)), place = computed(() => inOrder.value.findIndex((g) => keyOf(g) === at.value)), looked = computed(() => inOrder.value[place.value] ?? null);
    /** The second press of a double click was not meant for what stands there by then, and is not to mark words there either. `moved` is when that changed. */
    let moved = -Infinity;
    const guard = (e) => { if (e.detail > 1 && e.timeStamp - moved < TWICE_MS) e.preventDefault(), e.stopPropagation(); };
    const show = (g) => ((moved = performance.now()), (at.value = g ? keyOf(g) : null), nextTick(() => (box.value?.scrollTo(0, 0), box.value?.querySelector("#clean-title")?.focus())));
    const unsaid = (g) => !says(g) && !g.cannot, begin = () => show(inOrder.value.find(unsaid) ?? inOrder.value[0]), step = (n) => (show(inOrder.value[place.value + n]), (moved = -Infinity));
    /** Takes the answer and goes on to the next that has none, or back to the list when that was the last. */
    const reply = (what) => { const g = looked.value, next = [...inOrder.value.slice(place.value + 1), ...inOrder.value.slice(0, place.value)].find(unsaid); answer(g, what), what === "same" && !held(g) && hold(g), show(next ?? null); };
    const unread = computed(() => (steps.value.length > 0 || !looked.value ? [] : inOrder.value.slice(place.value, place.value + 1 + AHEAD).map(asks).filter((ids) => { const s = shares.value[ids.join(" ")]; return ids.length > 1 && ids.length <= MOST + 1 && (!s || s.still); })));
    let soon, looking = false;
    /** Asks how they differ, again and again until all of it is there. */
    const compare = async () => {
      clearTimeout(soon);
      if (looking || !box.value?.open || unread.value.length === 0) return;
      looking = true;
      const some = unread.value, got = await ask("/api/points", { groups: some }).then((all) => all.groups, (error) => some.map(() => ({ print: null, points: [], beside: [], gist: {}, outsiders: [], still: null, wrong: error.message })));
      (shares.value = { ...shares.value, ...Object.fromEntries(some.map((ids, i) => [ids.join(" "), got[i]])) }), (looking = false), (soon = setTimeout(compare, SOON_MS));
    };
    const again = (g) => { const { [asks(g).join(" ")]: _, ...rest } = shares.value; (shares.value = rest), compare(); };
    /** Forgets what was chosen for these items as a group. */
    const drop = (key) => { delete chosen[key], delete stays[key], delete taken[key]; for (const all of [without, seen]) for (const k of Object.keys(all)) if (k.startsWith(`${key} `)) delete all[k]; };
    /** Shows these, and moves none that is there already. One that only lost items stays as the owner left it, with no answer where the owner had left out some things, whoever had said yes, since those were picked with the
        other items there. What was ticked stays ticked. One that gained any, or was made of several, has no answer once the owner had chosen something for it, since the owner has not seen it like this. Two that were both left out
        come back as new: each differs from the one that stayed, which says nothing of the two. */
    const take = (groups) => {
      const there = new Set(list.value.map(keyOf)), has = (o, id) => o.items.some((i) => i.id === id);
      for (const g of groups) {
        const key = keyOf(g), before = there.has(key) ? [] : list.value.filter((o) => { const both = o.items.filter((i) => has(g, i.id)); return both.length > 1 && both.some((i) => !isOut(o, i)); }).map((o) => ({ whole: g.items.every((i) => has(o, i.id)), key: keyOf(o), picked: taken[keyOf(o)]?.left > 0, pick: chosen[keyOf(o)], stay: stays[keyOf(o)], out: g.items.filter((i) => without[`${keyOf(o)} ${i.id}`]) }));
        for (const o of before) for (const [k, yes] of Object.entries(picks)) if (k.startsWith(`${o.key} `)) picks[`${key}${k.slice(o.key.length)}`] = yes;
        const said = before.filter((o) => o.pick), whole = said.filter((o) => o.whole), stay = before.find((o) => o.stay && has(g, o.stay))?.stay;
        if (said.length === 0 && !stay && before.every((o) => o.out.length === 0 && !o.picked)) continue;
        drop(key);
        if (!before.some((o) => o.whole) || before.some((o) => o.picked)) chosen[key] = { on: false, other: false };
        else if (whole.length > 0) chosen[key] = { ...(whole.find((o) => !o.pick.on) ?? whole[0]).pick };
        if (stay) stays[key] = stay;
        for (const i of before.flatMap((o) => o.out)) without[`${key} ${i.id}`] = true;
      }
      const at = new Map(list.value.map((g, i) => [keyOf(g), i]));
      list.value = groups.toSorted((a, b) => (at.get(keyOf(a)) ?? Infinity) - (at.get(keyOf(b)) ?? Infinity) || 0);
    };
    const open = () => ((moved = performance.now()), steps.value.length === 0 && ((shares.value = {}), take(props.got.groups)), box.value.showModal(), compare());
    const more = computed(() => props.got.groups.filter((g) => !list.value.some((o) => keyOf(o) === keyOf(g))).length);
    const parts = computed(() => [
      { name: "Most likely the same", text: props.got.combines ? "Hamlet marked these as the same work. Change any that is not." : "", groups: list.value.filter((g) => g.sure && !g.cannot) },
      { name: "Please check", text: "Hamlet cannot tell whether these are the same. Compare them first: about 4 in 10 like these are different work.", groups: list.value.filter((g) => !g.sure && !g.part && !g.cannot) },
      { name: "Partly the same", text: "Each of these asks for some things that the other asks for too. Made into one item, those are done once, and you pick what else comes along.", groups: list.value.filter((g) => g.part && !g.cannot) },
      { name: "Cannot be combined yet", text: "You can leave these. They stay open.", groups: list.value.filter((g) => g.cannot) },
    ].filter((p) => p.groups.length > 0));
    watch(() => unread.value.map((ids) => ids.join(" ")).join(), compare), onUnmounted(() => clearTimeout(soon));
    const picked = computed(() => list.value.filter(on)), closes = computed(() => picked.value.reduce((n, g) => n + meant(g).length - 1, 0));
    /** What is kept as different work: a whole group, or one item from the one that stays of its group. */
    const apart = computed(() => list.value.flatMap((g) => (choice(g).on && !blocked(g) ? g.items.filter((i) => isOut(g, i)).map((i) => [g.items.find((x) => x.id === home(g)), i]) : choice(g).other ? [g.items] : [])));
    const idle = computed(() => list.value.filter((g) => !settled(g)).length);
    const go = () => {
      // Where nothing was left out all of it comes along, whatever was written since.
      const why = "The owner said so in the clean-up on the Work page", group = (items) => keyOf(list.value.find((g) => items.every((i) => g.items.includes(i))));
      // What is kept apart goes first: it changes nothing in the tracker, so nothing has to be read again for it.
      steps.value = [
        ...apart.value.map((items) => ({ tool: "keep_apart", args: { items: items.map((i) => i.id), why }, items, key: group(items) })),
        ...picked.value.flatMap((g) => { const keep = g.items.find((i) => i.id === home(g)), rest = meant(g).filter((i) => i !== keep); return Array.from({ length: Math.ceil(rest.length / MOST) }, (_, n) => rest.slice(n * MOST, (n + 1) * MOST)).map((some) => ({ tool: "combine_items", args: { keep: keep.id, items: some.map((i) => i.id), ...(taken[keyOf(g)]?.left > 0 ? { take: taken[keyOf(g)].take, print: taken[keyOf(g)].print } : {}) }, items: [keep, ...some], closes: some.length, key: keyOf(g) })); }),
      ];
      (moved = performance.now()), (at.value = null), box.value.scrollTo(0, 0);
      work();
    };
    // What stands here was read before the last of it was done, so what is left is shown once it is read again.
    const reading = ref(false), look = async () => ((reading.value = true), await props.again(), (reading.value = false));
    watch(running, (now) => now || look());
    // It may have ended while another page was open.
    if (steps.value.length > 0 && !running.value) look();
    const well = (tool) => steps.value.filter((s) => s.tool === tool && s.over && !s.bad), bad = computed(() => steps.value.filter((s) => s.bad)), over = computed(() => steps.value.filter((s) => s.over).length);
    const lacks = (g) => (on(g) ? taken[keyOf(g)]?.left ?? 0 : 0), outs = computed(() => picked.value.reduce((n, g) => n + lacks(g), 0));
    const foot = computed(() => [picked.value.length > 0 ? `${count(closes.value, "item", "items")} will be closed.` : "", outs.value > 0 ? `${count(outs.value, "thing", "things")} will be left out.` : "", apart.value.length > 0 ? `${apart.value.length} marked as different work.` : "", idle.value > 0 ? `${count(idle.value, "group stays as it is", "groups stay as they are")}.` : ""].filter(Boolean).join(" "));
    const said = computed(() => {
      if (running.value) return `${over.value + 1} of ${steps.value.length}…`;
      const did = well("combine_items"), groups = new Set(did.map((s) => s.key)).size, kept = well("keep_apart").length, closed = did.reduce((n, s) => n + s.closes, 0);
      return [groups > 0 ? `${count(groups, "group is", "groups are")} combined, and ${count(closed, "item is", "items are")} closed.` : "", kept > 0 ? `${kept} marked as different work.` : "", bad.value.length > 0 ? `${count(bad.value.length, "was", "were")} not done, see below.` : ""].filter(Boolean).join(" ");
    });
    /** What was not done comes first once all is over, or it would be lost in a long list. */
    const told = computed(() => steps.value.map((s, i) => [s, i]).toSorted(([a], [b]) => (running.value ? 0 : Number(!!b.bad) - Number(!!a.bad))));
    const word = (s, i) => (s.bad ? (/^(Not tried|Hamlet did not answer)/.test(s.bad) ? s.bad : `Not done: ${s.bad}`) : s.over ? (s.tool === "keep_apart" ? "Marked as different work." : "Combined.") : i === over.value ? "Now…" : "Waiting its turn.");
    /** Where an item is after a step. Of one that failed nothing is said but why. */
    const now = (s, i) => (s.bad ? "" : s.tool === "keep_apart" || i.id === s.args.keep ? "Stays open" : s.over ? "Closed" : "Will be closed");
    /** What was done is over: should the owner have one of these looked at again, it comes back as new. A group of which a part was not done stays as the owner left it. */
    const rest = () => {
      const left = new Set(bad.value.map((s) => s.key));
      for (const { key } of steps.value) {
        // What was picked there holds only for the words as they were, so it is asked again.
        if (left.has(key)) { if (taken[key]?.left > 0) delete taken[key], (chosen[key] = { on: false, other: false }); continue; }
        drop(key);
        for (const k of Object.keys(picks)) if (k.startsWith(`${key} `)) delete picks[k];
      }
      (steps.value = []), (shares.value = {}), take(props.got.groups);
    };
    return { alone, share, comes, pick, many, saw, seen: (g) => Object.fromEntries(g.items.map((i) => [i.id, stood(g, i.id)])), lacks, press, guard, again, looked, place, inOrder, show, begin, step, reply, unsaid, without, keyed: (g) => g.items.filter((i) => isOut(g, i)).map((i) => i.id), box, list, home, blocked, stay, leave, says, fate, take, open, more, parts, picked, apart, foot, go, steps, running, said, reading, look, told, word, now, rest, keyOf, stands, upper, count, outside: (e) => e.target === box.value && box.value.close() };
  },
  template: `<button v-if="got.groups.length || steps.length" class="main" :disabled="busy && !running" @click="open">{{ running ? "Cleaning up, " + said : steps.length ? "See what was done" : got.combines ? "Clean up" : "Look at them" }}</button>
    <dialog ref="box" class="popup clean" :class="{ wide: looked && !steps.length }" @mousedown.capture="guard" @click.capture="guard" @click="outside" aria-label="Clean up duplicates"><div class="inside"><div class="head"><h2 id="clean-title" tabindex="-1" autofocus>{{ !looked || steps.length ? "Clean up duplicates" : looked.part ? "These ask for some of the same. Make them one?" : looked.items.length === 2 ? "Are these two the same work?" : "Are these the same work?" }}</h2>
        <div class="row"><template v-if="looked && !steps.length"><span class="mute place">{{ place + 1 }} of {{ inOrder.length }}</span><button :disabled="place === 0" @click="step(-1)">Back</button><button :disabled="place === inOrder.length - 1" @click="step(1)">Next</button><button @click="show(null)">All groups</button></template><button @click="box.close()">Close</button></div></div>
      <template v-if="steps.length"><p role="status">{{ running ? "Cleaning up, " + said : said }}</p><p v-if="running" class="mute">You can go back to the Work page, but keep this browser tab open until it is done.</p>
        <div v-else class="row"><p v-if="wrong && !reading" class="warn">What is left could not be read: {{ wrong }}</p><button class="main" :disabled="reading" @click="wrong ? look() : rest()">{{ reading ? "Reading what is left…" : wrong ? "Read it again" : got.groups.length ? "Show what is left" : "Done" }}</button></div>
        <p v-if="!running && steps.some((s) => !s.bad)" class="mute">To undo any of it, close this and look under Combined lately or Marked as different work.</p>
        <ul class="list"><li v-for="[s, i] in told" :key="i"><ul><li v-for="x in s.items" :key="x.id"><div class="one"><p><strong>{{ x.title }}</strong> <span class="mute">{{ x.id }}</span></p><span v-if="now(s, x)" class="fate" :class="{ goes: now(s, x) !== 'Stays open' }">{{ now(s, x) }}</span></div></li></ul><p :class="s.bad ? 'warn' : 'mute'">{{ word(s, i) }}</p></li></ul></template>
      <Compare v-else-if="looked" :g="looked" :share="share(looked)" :home="home(looked)" :left="keyed(looked)" :comes="(p) => comes(looked, p)" :seen="seen(looked)" :many="many(looked)" :says="says(looked)" :kept="lacks(looked) > 0" :cannot="blocked(looked) ? upper(looked.cannot) + '.' : ''" :combines="got.combines"
        @answer="reply" @stay="stay(looked, $event)" @leave="(id, out) => leave(looked, id, out)" @pick="(p, yes) => pick(looked, p, yes)" @saw="(id, all) => saw(looked, id, all)" @retry="again(looked)" />
      <template v-else><p>{{ !list.length ? "Nothing looks like the same work now." : got.combines ? "Is each group the same work? If so, one item stays open and asks for each thing once, and the others are closed. If not, all stay open and Hamlet does not ask again. Nothing is deleted, and you can undo it later." : "Is each group the same work? Your tracker cannot combine items from here, so close there what is there twice." }}</p>
        <div v-if="list.length" class="row"><button class="main" @click="begin">{{ inOrder.some(unsaid) ? "Compare them one by one" : "Look at them one by one" }}</button></div>
        <p v-if="got.left && !got.trouble" class="mute">Jev is still asked about {{ count(got.left, "pair", "pairs") }}, so more may come.</p>
        <div v-if="more" class="row"><p>{{ count(more, "group", "groups") }} changed or came since you opened this.</p><button @click="take(got.groups)">Show {{ more === 1 ? "it" : "them" }}</button></div>
        <section v-for="p in parts" :key="p.name"><h3>{{ p.name }}, {{ p.groups.length }}</h3><p v-if="p.text" class="mute">{{ p.text }}</p>
          <ul class="list"><li v-for="g in p.groups" :key="keyOf(g)">
            <ul><li v-for="i in g.items" :key="i.id"><div class="one"><p><Go :to="{ kind: 'item', id: 'issue:' + i.id }"><strong>{{ i.title }}</strong></Go> <span class="mute">{{ stands(i) }}</span></p><span v-if="fate(g, i)" class="fate" :class="{ goes: fate(g, i) === 'Will be closed' }">{{ fate(g, i) }}</span></div></li></ul>
            <p v-if="blocked(g)" class="warn">{{ upper(g.cannot) }}.</p><p v-else-if="g.sure && got.combines && !says(g)" class="mute">This one needs your answer, since something in it changed or something would be left out.</p><p v-for="s in g.said" :key="s" class="warn">{{ s }}</p><p v-if="lacks(g)" class="mute">{{ count(lacks(g), "thing is", "things are") }} left out, as you picked.</p>
            <div class="row apart"><div class="chips" role="group" :aria-label="(g.part ? 'Make one item of these: ' : 'Is this the same work: ') + g.items.map((i) => i.title).join(' and ')"><button v-if="got.combines" :aria-pressed="says(g) === 'same'" :disabled="blocked(g) || alone(g)" @click="press(g, 'same')">{{ g.part ? "Make them one" : "Same work" }}</button><button :aria-pressed="says(g) === 'other'" @click="press(g, 'other')">{{ g.part ? "Keep both" : "Different work" }}</button><button class="skip" :aria-pressed="says(g) === 'skip'" @click="press(g, 'skip')">Skip</button></div>
              <button @click="show(g)">Compare</button></div></li></ul></section>
        <div v-if="list.length" class="foot"><p role="status">{{ foot }}</p><button class="main" :disabled="busy || (!picked.length && !apart.length)" @click="go">{{ picked.length ? "Combine " + count(picked.length, "group", "groups") : apart.length || !got.combines ? "Save" : "Combine" }}</button></div></template></div></dialog>`,
};
