// Keeps the owner in the loop while work runs. The words are made from the harness's own records, so an update costs no tokens and
// says nothing that did not happen. One is posted when something changed, and one now and then while a long stretch goes on.
import { ON_YES } from "./powers.ts";
import { type Engine, shortened } from "./engine.ts";
import type { Need } from "./needs.ts";
import type { Queue } from "./queue.ts";
import { LEFT, type Row, type Store } from "./store.ts";
import { workPaused } from "./tuning.ts";
import { clock } from "./wakes.ts";

/** Things that happen together are told together. */
const GATHER_MS = 20_000;
/** While work goes on and nothing changes, this long passes between two updates. */
const STILL_MS = 5 * 60_000;
const MOST = 3;
/** A title in an update is a reminder, and its link has the whole of it. */
const TITLE = 60;
const STEPS: Readonly<Record<string, string>> = {
  building: "being put on current main", checking: "being tested before landing", blaming: "being searched for the one that failed", pushing: "landing now", deploying: "going live now", waiting: "waiting for the network", reverting: "being taken back out",
};

const minutes = (ms: number): string => (ms < 90_000 ? "1 min" : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

/** What each tool is to the owner. One that is not here is told by its own name. */
const DID: Readonly<Record<string, string>> = {
  Bash: "Looked through the code", Read: "Read a file", Grep: "Searched the code", Glob: "Searched the code",
  ctx_execute: "Looked through the code", ctx_batch_execute: "Looked through the code", ctx_execute_file: "Read a file", ctx_search: "Searched what it had read", ctx_index: "Kept something to search in", ctx_fetch_and_index: "Read a web page", WebSearch: "Searched the web", WebFetch: "Read a web page",
  explain: "Read how something was built", evidence: "Read a task's evidence", status: "Checked where the work is", attention: "Checked what needs you", whats_stuck: "Checked what is stuck", minor_findings: "Read what was left unmended", withdraw_question: "Took back a question", request_step: "Asked you to do something", close_request: "Closed a request to you", grant_edit: "Allowed one edit to a protected file", choose_model: "Chose a model", task_usage: "Checked what tasks use", release_on_card: "Checked an answer of yours against a change", undo_live: "Took a live change out", live_errors: "Read the live app's errors", next_part: "Read on", pause_queue: "Paused landing", resume_queue: "Resumed landing", resume_if_passing: "Resumed landing", requeue_change: "Put a change back in line", remove_change: "Took a change out of the line", recall: "Looked in its memory", remember: "Kept something in its memory",
  create_swarm: "Started a swarm", quick_change: "Started a quick change", add_tasks: "Added tasks", edit_task: "Changed a task", message_task: "Wrote to an agent", retry_task: "Tried a task again", wake_me: "Set itself a time to look again", suggest_improvement: "Noted an improvement", run_test: "Started a test",
};
const STEPS_SHOWN = 4;

export type Step = Readonly<{ seq: number; words: string; did: readonly string[] }>;
export type Answering = Readonly<{ since: number; turn: boolean; earlier: number; steps: readonly Step[] }>;

/** What the orchestrator is doing about the owner's oldest unanswered line, as steps, since its answer can take minutes. A step is named by
 *  what it said, and holds what it did until it spoke again. All of it is read from the log, so it costs no model a word. Its words to
 *  an agent or another session come in turns of their own, and are not told here. */
export function answering(store: Store): Answering | null {
  const line = store.one(`select began, state from effects where kind = 'chat' and ${LEFT} and json_extract(data, '$.by') = 'owner' order by state = 'started' desc, rowid limit 1`);
  if (!line) return null;
  if (line.state !== "started") return { since: 0, turn: false, earlier: 0, steps: [] };
  const all: { seq: number; words: string; tools: string[] }[] = [];
  for (const e of store.all("select seq, type, data from events where type in ('worker.said', 'worker.used') and ref = 'orchestrator' and at >= ? order by seq", line.began)) {
    const text = String(JSON.parse(e.data).text).trim();
    if (e.type === "worker.said") all.push({ seq: e.seq, words: shortened(text.split("\n")[0].replace(/[*`#]/g, "").trim(), 110), tools: [] });
    else if (!text.startsWith("mcp__harness__react")) {
      if (all.length === 0) all.push({ seq: e.seq, words: "Reading your message and the code", tools: [] });
      const tool = text.split(" ")[0].replace(/^mcp__(?:harness|context-mode(?:-web)?)__/, "");
      all.at(-1)!.tools.push(DID[tool] ?? tool.replaceAll("_", " "));
    }
  }
  const steps = all.slice(-STEPS_SHOWN).map(({ seq, words, tools }) => ({ seq, words, did: [...Map.groupBy(tools, (t) => t)].map(([t, times]) => (times.length === 1 ? t : `${t}, ${times.length} times`)) }));
  return { since: line.began, turn: true, earlier: all.length - steps.length, steps };
}

const busyTasks = (store: Store) => store.all("select t.id, t.title, t.state from tasks t join swarms s on s.id = t.swarm where t.state in ('running','checking','waiting') order by t.rowid");
const liveBatch = (store: Store) => store.one("select * from batches where state not in ('done','split','failed') order by id desc limit 1");

/** One line on how it is all going. */
export function status(engine: Engine, queue: Queue): string {
  const { store } = engine, busy = busyTasks(store), batch = liveBatch(store);
  const checked = busy.filter((t) => t.state === "checking").length, built = busy.length - checked;
  const parts = [
    ...(built > 0 ? [`${built} being built`] : []), ...(checked > 0 ? [`${checked} being checked`] : []),
    ...(batch ? [`${JSON.parse(batch.cars).length} ${STEPS[batch.state] ?? batch.state}`] : []),
  ];
  const resting = [...engine.resting()], crowded = engine.crowded();
  const how = queue.stop !== null ? "Landing has stopped" : resting.length > 0 ? `${resting[0][0] === "claude" ? "Claude" : "Codex"} is waiting for a plan` : queue.paused !== null ? "Landing is paused" : workPaused(store) ? "New work is paused" : engine.cannotSave !== null ? "Work waits until this computer can save it" : parts.length === 0 ? "Idle" : crowded !== null ? "Working, and holding new tasks until this computer is less busy" : "Working normally";
  return `${how}${parts.length > 0 ? `: ${parts.join(", ")}` : how === "Idle" ? ": nothing is being worked on" : ""}.`;
}

type Item = Readonly<{ title: string; task?: string }>;
/** One row of an update. Every update has its rows in the same order, and a row with nothing in it is left out. */
export type RowOf = Readonly<{ kind: "needs" | "good" | "bad" | "now" | "next"; label: string; items: readonly Item[]; more: number }>;
export type Update = Readonly<{ head: string; rows: readonly RowOf[] }>;

/** An update as plain text, for the orchestrator. */
export const words = ({ head, rows }: Update): string => [head, ...rows.map((r) => `${r.label}: ${r.items.map((i) => i.title).join("; ")}${r.more > 0 ? `; and ${r.more} more` : ""}`)].join("\n");

/** What to post now, or null. `seen` is the last event an update has told of, and `last` is when that was. */
export function update(engine: Engine, queue: Queue, needs: readonly Need[], seen: number, last: number): (Update & Readonly<{ seen: number; quiet: boolean }>) | null {
  const { store } = engine, now = store.now();
  const events = store.all(`select seq, at, type, ref, data from events where seq > ? and type in ('swarm.created','swarm.done','task.done','task.failed','car.landed','car.live','car.ejected','decision.asked','queue.paused','main.red','power.used') order by seq`, seen)
    // A choice the harness took by its own rule is no news, and neither is a pause someone made.
    .filter((e) => (e.type !== "decision.asked" || JSON.parse(e.data).oneWay) && (e.type !== "queue.paused" || queue.stop !== null));
  const busy = busyTasks(store), batch = liveBatch(store);
  if (events.length === 0 ? (busy.length === 0 && !batch) || now - last < STILL_MS : now - events[0].at < GATHER_MS && !events.some((e) => e.type === 'power.used')) return null;

  const of = (type: string): string[] => [...new Set(events.filter((e) => e.type === type).map((e) => e.ref as string))];
  const task = (id: string): Item => ({ title: shortened(store.one("select title from tasks where id = ?", id)?.title ?? id, TITLE), task: id });
  const goal = (id: string): Item => ({ title: shortened(store.one("select goal from swarms where id = ?", id)?.goal ?? id, TITLE) });
  const live = of("car.live"), landed = of("car.landed").filter((t) => !live.includes(t)), built = of("task.done").filter((t) => !live.includes(t) && !landed.includes(t));
  const row = (kind: RowOf["kind"], label: string, items: readonly Item[], most = MOST): RowOf => ({ kind, label, items: items.slice(0, most), more: Math.max(0, items.length - most) });
  const began = batch && store.one("select max(at) at from events where type = 'batch.moved' and ref = ?", String(batch.id))?.at;
  // One that was sent out of the batch is still in its list.
  const riding = batch ? (JSON.parse(batch.cars) as string[]).filter((c) => !store.one("select 1 from cars where task = ? and (state in ('ejected','removed') or batch is not ?)", c, batch.id)).length : 0;
  const count = store.one("select count(*) n, coalesce(sum(t.state = 'done'), 0) done from swarms s join tasks t on t.swarm = s.id where s.state != 'done' and t.state != 'dropped'")!;
  // With no news, what is said of a task is how far it is and for how long, so two updates are not the same.
  const going = (t: Row): string => {
    const from = store.one("select max(at) at from events where type = 'task.started' and ref = ?", t.id)?.at;
    return `${t.state === "checking" ? "being checked" : t.state === "waiting" ? "waiting for an answer" : "being built"}${from ? `, ${minutes(now - from)} so far` : ""}`;
  };
  const rows = [
    row("needs", "Needs you", needs.map((n) => ({ title: n.title, ...(n.task ? { task: n.task } : {}) }))),
    row("bad", "Stopped", queue.stop === null ? [] : [{ title: shortened(`Landing: ${queue.stop.why.split("\n")[0]}`, 140) }]),
    row("bad", "Failed", of("task.failed").map(task)),
    row("bad", "Sent back", of("car.ejected").map(task)),
    // What the orchestrator did on a power of its own is told at once, each use of it, and with why.
    row("now", "Did by itself", events.filter((e) => e.type === "power.used" && ![...ON_YES, "close-done"].includes(JSON.parse(e.data).power)).map((e) => ({ title: shortened(JSON.parse(e.data).words, 240), task: e.ref })), Infinity),
    // One that was run on the owner's yes is none of its own. How it ends is told by the orchestrator.
    row("now", "On your yes", events.filter((e) => e.type === "power.used" && ON_YES.includes(JSON.parse(e.data).power)).map((e) => ({ title: shortened(JSON.parse(e.data).words, 240) })), Infinity),
    row("good", "Closed as done", events.filter((e) => e.type === "power.used" && JSON.parse(e.data).power === "close-done").map((e) => ({ title: shortened(JSON.parse(e.data).words, 240) })), Infinity),
    row("good", "Finished", of("swarm.done").map(goal)),
    row("good", "Live", live.map(task)),
    row("good", "Landed", landed.map(task)),
    row("good", "Built", built.map(task)),
    row("now", "Started", of("swarm.created").filter((s) => !s.startsWith("quick-")).map(goal)),
    row("now", "Working on", busy.map((t) => ({ title: events.length > 0 ? shortened(t.title, TITLE) : `${shortened(t.title, TITLE)}, ${going(t)}`, task: t.id }))),
    row("now", "Landing", batch ? [{ title: `${riding === 1 ? "1 change" : `${riding} changes`} ${STEPS[batch.state] ?? batch.state}${began ? `, ${minutes(now - began)} so far` : ""}` }] : []),
    // Only what has stopped: a wake about work that is going on is the orchestrator's own business.
    row("next", "Waiting for a time", events.length === 0 ? [] : store.all("select w.at, w.task, t.title from wakes w join tasks t on t.id = w.task where t.state in ('failed','open','blocked') order by w.at").map((w) => ({ title: `${shortened(w.title, TITLE)}, until ${clock(w.at)}`, task: w.task }))),
  ].filter((r) => r.items.length > 0);
  const head = [...(count.n > 0 ? [`${count.done} of ${count.n} built`] : []), needs.length === 0 ? "nothing needs you" : needs.length === 1 ? "1 thing needs you" : `${needs.length} things need you`].filter((p) => p !== "").join(" · ");
  return { seen: events.at(-1)?.seq ?? store.one("select coalesce(max(seq), 0) seq from events")!.seq, quiet: events.length === 0, head: head[0].toUpperCase() + head.slice(1), rows };
}
