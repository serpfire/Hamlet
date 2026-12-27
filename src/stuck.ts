// What is stuck, in one list, from a task that could start to a change that is live. What code already knows to be wrong comes from
// `attention`, with what to do about it said there and nowhere else. Added here is only work that has stood at a step too long.
import { PAUSED, shortened, type Attention, type Engine } from "./engine.ts";
import { LIVE, needsOf } from "./line.ts";
import type { Queue } from "./queue.ts";
import type { Row, Store } from "./store.ts";
import { AGAIN, clock, STEP } from "./wakes.ts";
import { isSession, named, ownersWord } from "./who.ts";

/** `run` is safe to use at once. `agent` is for the task's own agent. `look` is to be read first. `wait` needs nothing of the orchestrator. */
export type Class = "run" | "agent" | "look" | "wait";
/** What to do about a finding. `next` begins with the tool's own name when one is to be used. */
export type How = Readonly<{ class: Class; next: string; on?: "The owner" }>;
export type Stuck = Readonly<{ ref: string; class: Class; what: string; next: string; on?: "The owner"; waited: string; last_step: string | null; last_step_at: string | null }>;

const MINUTE = 60_000;
/** How long work may stand at each step before it is worth a look. A run on a full machine takes longer than its tests do. */
export const BOUNDS = { start: 120, check: 90, answer: 30, line: 90, batch: 90, move: 45 } as const;
const ORDER: readonly Class[] = ["run", "agent", "look", "wait"];

export type Last = Readonly<{ type: string; at: number }>;
/** The last of these things that happened to `ref`. */
export const lastOf = (store: Store, ref: string, types: readonly string[]): Last | null => (store.one(`select type, at from events where ref = ? and type in (${types.map(() => "?").join()}) order by seq desc limit 1`, ref, ...types) as Last | undefined) ?? null;
/** Who stopped it last. One that kept no name was stopped before names were kept, and is taken for the owner's. */
export const stoppedBy = (store: Store, type: string, ref: string): string => store.one("select json_extract(data, '$.by') by from events where ref = ? and type = ? order by seq desc limit 1", ref, type)?.by ?? "owner";
/** That one, as the orchestrator is told. */
export const stopper = (by: string): string => (isSession(by) ? named(by) : "you");
/** The last step of a task with its tries and their turns, or of a batch or the queue. */
function lastStep(store: Store, ref: string): Last | null {
  const own = store.one(`select type, at, seq from events where ref = ? and ${STEP} order by seq desc limit 1`, ref);
  const tries = ref.includes("/") ? store.one(`select type, at, seq from events where ref > ? and ref < ? and ${STEP} order by seq desc limit 1`, `${ref}#`, `${ref}$`) : undefined;
  const last = [own, tries].filter((e) => e !== undefined).sort((a, b) => b.seq - a.seq)[0];
  return last === undefined ? null : { type: last.type, at: last.at };
}

const span = (ms: number): string => (ms < 90 * MINUTE ? `${Math.max(0, Math.round(ms / MINUTE))} min` : `${(ms / (60 * MINUTE)).toFixed(1)} h`);
type Found = Readonly<{ ref: string; what: string; how: How; since?: number; last?: Last | null }>;

/** The step `task` stands at now has lasted this long. */
const tooLong = (store: Store, ref: string, minutes: number): boolean => {
  const last = lastStep(store, ref);
  return last !== null && store.now() - last.at > minutes * MINUTE;
};

/** Tasks that code has nothing to say about, but that have not moved for long. */
function tasks(engine: Engine): Found[] {
  const { store } = engine;
  const rows = store.all("select t.id, t.state, s.state swarm from tasks t join swarms s on s.id = t.swarm where t.state in ('open','running','checking','waiting') order by t.rowid");
  return rows.flatMap(({ id, state, swarm }): Found[] => {
    const why = engine.explain(id);
    if (state === "open") {
      const ahead = store.all("select n.id from deps d join tasks n on n.id = d.needs where d.task = ? and n.state in ('failed','dropped') order by n.id", id).map((n) => n.id as string);
      if (ahead.length > 0) return [{ ref: id, what: `It cannot start: it needs ${ahead.join(" and ")}, which failed or was dropped`, how: { class: "look", next: `evidence for ${ahead[0]}, then retry_task on it, or edit_task here` } }];
      if (store.one("select 1 from deps d join tasks n on n.id = d.needs where d.task = ? and n.state != 'done'", id)) return [];
      // Nothing has happened yet to a task of a draft, so it has waited since its swarm was made.
      const group = id.split("/")[0], last = lastStep(store, id) ?? lastStep(store, group);
      if (last === null || store.now() - last.at <= BOUNDS.start * MINUTE) return [];
      const by = stoppedBy(store, "swarm.paused", group);
      if (swarm === "paused" && ownersWord(by)) return [{ ref: id, what: `It has not started: ${why}`, last, how: { class: "wait", on: "The owner", next: "nothing: its swarm is a draft for the owner to read, or was paused by the owner, and only the owner's word starts it" } }];
      if (swarm === "paused") return [{ ref: id, what: `It has not started: ${why}`, last, how: { class: "look", next: `resume_swarm, once the reason ${stopper(by)} paused it for is over` } }];
      if (why === PAUSED) return [{ ref: id, what: `It has not started: ${why}`, how: { class: "wait", on: "The owner", next: "nothing: only the owner lifts it, on the Settings page" } }];
      return [{ ref: id, what: `It could start, but has not: ${why}`, how: { class: "wait", next: "nothing: it starts by itself when there is a place and room for it" } }];
    }
    if (state === "running") return /usage ran out|plan/.test(why) ? [{ ref: id, what: why, how: { class: "wait", next: "nothing: it goes on by itself" } }] : [];
    if (state === "checking") return tooLong(store, id, BOUNDS.check) ? [{ ref: id, what: "Its checks or its review have gone on for long", how: { class: "look", next: "evidence, to see whether they wait for room on the machine or hang" } }] : [];
    if (engine.looking(id)) return [{ ref: id, what: why, how: { class: "wait", on: "The owner", next: "nothing: only the owner's look lets it go on" } }];
    if (store.one("select 1 from decisions where task = ? and answer is null", id) || !tooLong(store, id, BOUNDS.answer)) return [];
    const asked = store.one("select id, recipient from messages m where sender = ? and kind = 'question' and not exists (select 1 from messages a where a.reply_to = m.id) order by id desc limit 1", id);
    if (asked?.recipient === "orchestrator") return [{ ref: id, what: "Its agent waits for your answer", how: { class: "agent", next: "message_task with the answer to its question" } }];
    return [{ ref: id, what: asked ? `Its agent waits for an answer from ${asked.recipient}` : why, how: { class: "agent", next: `message_task to ${asked ? asked.recipient : id}` } }];
  });
}

/** Changes in line and the batch that moves. What is held, paused or sent back too often is in `attention`. */
function landing(engine: Engine, queue: Queue): Found[] {
  const { store } = engine;
  const batch = store.one(`select * from batches where state in ${LIVE} order by id desc limit 1`);
  const cars = queue.paused !== null ? [] : store.all("select task from cars where state = 'queued' order by rowid").flatMap(({ task }): Found[] => {
    if (!tooLong(store, task, BOUNDS.line)) return [];
    const gone = needsOf(store, task).filter((n) => ["removed", "held", "ejected", "reverted"].includes(store.one("select state from cars where task = ?", n)?.state));
    return [gone.length > 0 ? { ref: task, what: `It cannot land before ${gone.join(" and ")}, which is not in line`, how: { class: "look", next: `explain for ${gone[0]}, and settle that one` } }
      : { ref: task, what: `It is in line: ${queue.explain(task)}`, how: { class: "wait", next: "nothing: it goes with a coming batch" } }];
  });
  return [...cars, ...(batch === undefined ? [] : moving(store, batch))];
}

function moving(store: Store, batch: Row): Found[] {
  const ref = String(batch.id), last = lastStep(store, ref);
  if (batch.state === "waiting") return [{ ref, what: `Batch ${ref} waits until GitHub answers`, how: { class: "wait", next: "nothing: it goes on by itself" } }];
  const most = ["checking", "blaming"].includes(batch.state) ? BOUNDS.batch : BOUNDS.move;
  if (last === null || store.now() - last.at <= most * MINUTE) return [];
  return [{ ref, what: `Batch ${ref} has been ${batch.state} for long`, how: { class: "look", next: `stop_run with batch ${ref}, but only when its step hangs and does not wait for room. No change is blamed` } }];
}

/** Failed tasks that wait for a set time say nothing in `attention`. A reminder that keeps coming back with nothing changed is itself a
    sign that something is stuck. */
const waits = (store: Store): Found[] => store.all("select w.at, w.why, w.task, w.again, t.state from wakes w left join tasks t on t.id = w.task where t.state = 'failed' or w.again >= ? order by w.at", AGAIN).map((w): Found => {
  const vain = w.again >= AGAIN, why = shortened(w.why, 200), what = vain ? `You have set a reminder for this ${w.again + 1} times and nothing has changed. The next is ${clock(w.at)}: ${why}` : `It failed, and waits until ${clock(w.at)}: ${why}`;
  return { ref: w.task ?? "reminder", what, how: vain ? { class: "look", next: w.task === null ? "wake_me with on, for what you wait for, or settle it another way" : `evidence for ${w.task}, then settle what it waits for, or wake_me with on` } : { class: "wait", next: `nothing: you are woken ${clock(w.at)}` } };
});

/** With `more`, what other parts have to say in the same form. */
export function whatsStuck(engine: Engine, queue: Queue, more: readonly Attention[] = []): Stuck[] {
  const { store } = engine, now = store.now();
  const known = [...engine.attention(), ...queue.attention(), ...more].map((a): Found => ({ ref: a.ref, what: a.what, since: a.since, last: a.last, how: a.how ?? { class: "look", next: a.action } }));
  const told = new Set(known.map((k) => k.ref));
  const found = [...known, ...[...tasks(engine), ...waits(store), ...landing(engine, queue)].filter((f) => !told.has(f.ref))].map((f) => {
    const last = f.last === undefined ? lastStep(store, f.ref) : f.last, since = f.since ?? last?.at ?? null;
    return { ms: since === null ? 0 : now - since, row: { ref: f.ref, class: f.how.class, what: shortened(f.what, 400), next: f.how.next, ...(f.how.on ? { on: f.how.on } : {}),
      waited: since === null ? "unknown" : span(now - since), last_step: last?.type ?? null, last_step_at: last === null ? null : clock(last.at) } };
  });
  return found.sort((a, b) => ORDER.indexOf(a.row.class) - ORDER.indexOf(b.row.class) || b.ms - a.ms).map((f) => f.row);
}
