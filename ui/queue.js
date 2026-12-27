// The land queue: every change on its way to being live, in the batches it goes in, each with a rough time. What has no place
// yet stands apart, with what it waits for.
import { computed, inject, ref } from "/vue.js";
import { Go } from "/links.js";
import { Act, BATCH, between, Tag, When } from "/parts.js";
import { onTheWay, turnName } from "/standing.js";

const FEW = 6;
const changes = (n) => `${n} ${n === 1 ? "change" : "changes"}`;

/** One change in line. What can be done with it is folded, so a long line can be read down. */
const Row = {
  components: { Act, Go, Tag, When },
  // `testing` is a change in a batch that has not left this machine yet, so it can still come out.
  props: { c: Object, loose: Boolean, testing: Boolean },
  setup: () => ({ hub: inject("hub"), more: ref(false) }),
  template: `<li class="rider"><div class="row"><Go :to="{ kind: 'task', id: c.task }">{{ c.title }}</Go><Act v-if="c.state === 'queued' && !loose" label="Land first" tool="land_first" :args="{ task: c.task }" /><button :aria-expanded="more" @click="more = !more">{{ more ? "Less" : "More" }}</button></div>
      <template v-if="loose"><When v-if="c.state === 'queued'" :task="c.task" /><p v-else class="mute"><Tag :state="c.show" /></p><p v-if="c.note" class="mute said">{{ c.note.split("\\n").slice(0, 3).join("\\n") }}</p></template>
      <div v-if="more" class="row"><button @click="hub.openTask(c.task, 'diff')">Read the diff</button><Act v-if="c.state === 'queued' || testing" label="Hold" tool="hold_change" :args="{ task: c.task }" needs="why" /><template v-if="c.state !== 'batched'">
        <Act v-if="c.state === 'held'" label="Release" tool="release_change" :args="{ task: c.task }" main /><Act v-if="c.state === 'ejected'" label="Try as it is" tool="requeue_change" :args="{ task: c.task }" />
        <Act v-if="['queued', 'held'].includes(c.state) && !c.note.startsWith('it is up as')" label="Open as a pull request" tool="open_pull" :args="{ task: c.task }" /></template><Act label="Send back" tool="send_back" :args="{ task: c.task }" needs="words" /><Act v-if="c.state !== 'batched' || testing" label="Remove" undo tool="remove_change" :args="{ task: c.task }" /></div>
      <p v-if="more && testing" class="mute">Hold, Send back and Remove take it out of this batch, and the others are tested again from the start.</p></li>`,
};

/** One batch: when it is likely live, and what is in it. */
const Leg = {
  components: { Act, Row },
  props: ["leg", "at"],
  setup(props) {
    const hub = inject("hub"), s = hub.state, all = ref(false), told = ref(false);
    const cars = computed(() => new Map(s.value.cars.map((c) => [c.task, c])));
    const rows = computed(() => props.leg.tasks.map((t) => cars.value.get(t)).filter(Boolean));
    const batch = computed(() => s.value.batches.find((b) => b.id === props.leg.batch));
    return { hub, s, all, told, rows, batch, BATCH, FEW, changes, name: computed(() => turnName(props.at, s.value)),
      time: computed(() => between(props.leg.early, props.leg.late) ?? (s.value.paused !== null || s.value.frozen !== null ? "No time while it stands still" : "Longer than any of the last batches")) };
  },
  template: `<li class="leg" :class="{ now: batch }"><div class="leg-head"><h2>{{ name }}</h2><p class="leg-time">{{ time[0].toUpperCase() + time.slice(1) }}</p><p class="mute">{{ changes(rows.length) }}<template v-if="batch">. {{ BATCH[batch.state] }}</template></p>        <div v-if="batch" class="row"><button @click="hub.openBatch(batch.id)">See its timeline</button><Act label="Stop this run" tool="stop_run" :args="{ batch: batch.id }" /></div></div>
      <div><div v-if="batch?.note" class="batch-note"><p class="said" :class="{ cut: !told }">{{ batch.note }}</p><button v-if="batch.note.length > 240" class="link" @click="told = !told">{{ told ? "Show less" : "Show all of it" }}</button></div><ul class="riders"><Row v-for="c in (all ? rows : rows.slice(0, FEW))" :key="c.task" :c="c" :testing="c.state === 'batched' && ['building', 'checking', 'blaming'].includes(batch?.state)" /></ul><button v-if="rows.length > FEW" class="link" @click="all = !all">{{ all ? "Show fewer" : "Show all " + rows.length }}</button></div></li>`,
};

export const Queue = {
  components: { Act, Go, Leg, Row },
  setup() {
    const hub = inject("hub"), s = hub.state;
    const placed = computed(() => new Set(s.value.when.legs.flatMap((l) => l.tasks)));
    const loose = computed(() => onTheWay(s.value).filter((c) => !placed.value.has(c.task)));
    const ids = computed(() => new Set(s.value.when.legs.map((l) => l.batch)));
    return { hub, s, BATCH, JSON, changes, placed,
      groups: computed(() => [["No batch yet", loose.value.filter((c) => c.state === "queued")], ["Held", loose.value.filter((c) => c.state === "held")], ["Sent back", loose.value.filter((c) => c.state === "ejected")]].filter(([, l]) => l.length > 0)),
      over: computed(() => s.value.batches.filter((b) => !ids.value.has(b.id))) };
  },
  template: `<section>
      <div class="head"><h1>{{ s.paused !== null ? "The land queue is paused" : placed.size ? changes(placed.size) + " on the way to live" : "Nothing is in line" }}</h1>
        <Act v-if="s.paused !== null" label="Resume the queue" tool="resume_queue" :args="{}" main /><div v-else class="row"><Act v-if="s.frozen !== null" label="Unfreeze deploys" tool="unfreeze_deploys" :args="{}" main /><Act v-else label="Freeze deploys" tool="freeze_deploys" :args="{}" needs="why" /><Act label="Pause the queue" tool="pause_queue" :args="{}" needs="why" /></div></div>
      <p v-if="s.paused !== null" class="said">{{ s.paused }}</p><p v-if="s.frozen !== null" class="said">Deploys are frozen: {{ s.frozen }}. {{ s.owed.length ? "Waiting to go out: " + s.owed.join(", then ") + "." : "Nothing is owed yet." }}</p><p v-if="s.focus">Only {{ s.focus }} and quick changes land now.</p>
      <p v-if="placed.size && s.paused === null && s.frozen === null" class="mute leg-note">The first time is if every batch passes its tests. The second leaves room for finding a fault, which takes much longer. A change that fails goes back to its builder and gets a new place.</p>
    </section>
    <ol v-if="s.when.legs.length" class="legs"><Leg v-for="(l, i) in s.when.legs" :key="l.batch ?? 'line' + i" :leg="l" :at="i" /></ol>
    <section v-for="[name, list] in groups" :key="name"><h2>{{ name }} <span class="mute">{{ list.length }}</span></h2><ul class="riders"><Row v-for="c in list" :key="c.task" :c="c" loose /></ul></section>
    <section><h2>Batches that are over</h2><p v-if="!over.length" class="empty">Nothing has landed yet.</p><ul class="list"><li v-for="b in over" :key="b.id">
        <div class="row"><Go :to="{ kind: 'batch', id: String(b.id) }"><strong>Batch {{ b.id }}</strong></Go><span>{{ BATCH[b.state] }}</span></div>
        <p class="said">{{ JSON.parse(b.cars).map(hub.title).join(", ") || "No changes" }}</p><p v-if="b.note" class="mute said">{{ b.note.split("\\n").slice(0, 4).join("\\n") }}</p>
        <div v-if="b.head" class="row"><button @click="hub.openBatch(b.id, 'diff')">Read the diff</button><Act v-if="b.state === 'done' && b.cars !== '[]'" label="Roll back" undo tool="roll_back" :args="{ batch: b.id }" needs="why" /><Act v-if="b.state === 'failed' && b.note.startsWith('deploying')" label="Skip the deploy" tool="skip_deploy" :args="{ batch: b.id }" /></div></li></ul></section>`,
};
