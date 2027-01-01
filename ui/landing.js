// What is on its way to being live: the batches in their order, each with a rough time, and apart from them what has no place yet. The board has it as a column and the Time view in its list.
import { computed, inject } from "/vue.js";
import { Go } from "/links.js";
import { Act, by, word } from "/parts.js";
import { onTheWay, placed, turnName } from "/standing.js";

/** Everything between built and live, for the whole app or one swarm. What is being built again after it was sent back is left to those who show that. */
export function landingOf(state, built, mine = () => true) {
  const cars = new Map(state.cars.map((c) => [c.task, c])), placedIn = new Set(state.when.legs.flatMap((l) => l.tasks)), way = onTheWay(state), still = state.paused !== null || state.frozen !== null;
  const row = (task, c) => ({ task, title: c?.title ?? state.tasks.find((t) => t.id === task)?.title ?? task });
  const legs = state.when.legs.map((l, at) => {
    const batch = state.batches.find((b) => b.id === l.batch) ?? null, name = turnName(at, state), time = by(l.early, l.late);
    return { key: l.batch ?? `line${at}`, batch, name: name.replace(" now", ""), time: time ? `Live ${time}` : still ? "No time yet" : "Takes longer than usual", early: l.early, rows: l.tasks.filter((t) => cars.has(t) && mine(t)).map((t) => row(t, cars.get(t))) };
  }).filter((l) => l.rows.length > 0);
  // One that was sent back and is in hand again stands with what is being built, and one that has to start again with what is to come.
  const loose = way.filter((c) => !placedIn.has(c.task) && mine(c.task) && (c.state !== "ejected" || ["done", "ejected"].includes(c.show))).map((c) => ({ ...row(c.task, c), state: c.state, says: c.state === "queued" ? waits(c.task, state) : word(c.state), note: c.note.split("\n")[0] }));
  const known = new Set([...placedIn, ...way.map((c) => c.task)]);
  const apart = built.filter((l) => !known.has(l.task) && mine(l.task)).map((l) => ({ task: l.task, title: l.title, state: "built", says: "Built, and not in line", note: "" }));
  const all = [...loose, ...apart];
  return { legs, loose: all, count: legs.reduce((n, l) => n + l.rows.length, 0) + all.length };
}
const waits = (task, state) => { const p = placed(task, state); return p?.why === "focus" ? "Waits for the swarm that goes first" : p?.needs?.length ? `Waits for “${state.tasks.find((t) => t.id === p.needs[0])?.title ?? p.needs[0]}”` : "In no batch yet"; };

/** Stops and starts what goes live. When it stands still, that is said, with why. */
export const Pause = {
  components: { Act },
  setup: () => ({ s: inject("hub").state }),
  template: `<div v-if="s.paused !== null" class="l-still"><p class="said"><strong>Landing is paused.</strong> {{ s.paused }}</p><Act label="Resume landing" tool="resume_queue" :args="{}" main /></div>
    <div v-if="s.frozen !== null" class="l-still"><p class="said"><strong>Deploys are frozen.</strong> {{ s.frozen }}<template v-if="s.owed.length"> Waiting to go out: {{ s.owed.join(", then ") }}.</template></p><Act label="Unfreeze deploys" tool="unfreeze_deploys" :args="{}" main /></div>
    <p v-if="s.focus" class="mute">Only {{ s.swarms.find((w) => w.id === s.focus)?.goal ?? s.focus }} and quick changes land now.</p>
    <details v-if="s.paused === null || s.frozen === null" class="l-pause"><summary>Pause</summary><div class="row"><Act v-if="s.paused === null" label="Pause landing" tool="pause_queue" :args="{}" needs="why" /><Act v-if="s.frozen === null" label="Freeze deploys" tool="freeze_deploys" :args="{}" needs="why" /></div></details>`,
};

/** One batch with its changes. A batch that has begun opens its own page, with its timeline and the button that stops it. */
export const Leg = {
  components: { Go },
  // `bare`: the time stands beside it already.
  props: { l: Object, bare: Boolean },
  setup: () => ({ hub: inject("hub") }),
  template: `<article class="board-card l-leg" :class="{ now: l.batch }"><div class="b-line"><h3 v-if="!bare">{{ l.time }}</h3><button v-if="l.batch" class="link" :aria-label="l.name + ': see batch ' + l.batch.id" @click="hub.openBatch(l.batch.id)">{{ l.name }}</button><span v-else class="mute">{{ l.name }}</span></div>
      <ul><li v-for="c in l.rows" :key="c.task"><Go :to="{ kind: 'task', id: c.task }" tab="about">{{ c.title }}</Go></li></ul></article>`,
};

/** A change that has no time yet, with why. */
export const Loose = {
  components: { Act, Go },
  props: { c: Object, acts: Boolean },
  template: `<article class="board-card b-task" :data-stands="c.state"><h3><Go :to="{ kind: 'task', id: c.task }" tab="about">{{ c.title }}</Go></h3><p class="b-state"><i></i><b>{{ c.says }}</b></p><p v-if="c.note && c.state !== 'queued'" class="mute">{{ c.note }}</p><Act v-if="acts && c.state === 'held'" label="Approve and land" tool="release_change" :args="{ task: c.task }" /></article>`,
};
