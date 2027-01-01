// What the audit's rules are told, read once from Hamlet's records and never written. A rule sees only this, so it can be tried on a
// few made-up facts, and none of them can look at the clock.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { BY_TYPE, type Reader, type Row } from "../store.ts";
import { runOf, type Span } from "../timeline.ts";
import { causeOf, type Cause } from "./causes.ts";
import type { Commit } from "./history.ts";

export type Setback = Readonly<{ at: number; /** Until the work was handed in again, or a question had its answer. */ ms: number; cause: Cause; /** The work itself came back. A question or a review that broke off is none of that. */ back: boolean; why: string }>;
/** What a moment went to. "start" is work that was let go and had no agent yet: no place was free, the machine was full, or it was paused. "answer" is waiting for another agent's answer, for help after its tries failed, or for its builder. */
export type Part = "others" | "landing" | "building" | "review" | "you" | "start" | "answer";
export const NO_TIME: Spent = Object.fromEntries((["others", "landing", "building", "review", "you", "start", "answer"] as const).map((p) => [p, { wait: 0, work: 0 }])) as Spent;
export type Spent = Readonly<Record<Part, Readonly<{ wait: number; work: number }>>>;
/** One finished task: it went live, and `live` is the first time it did. */
export type Task = Readonly<{ id: string; title: string; made: number; live: number; /** Lines changed on main, or null when its commit was not found. */ lines: number | null; /** It took one builder, with one turn. */ once: boolean; tokens: number; setbacks: readonly Setback[]; time: Spent }>;
/** One change as it stands on main. */
export type Landing = Commit & Readonly<{ task: string; made: number; words: string; /** It mends small findings that a review had listed already. */ listed: boolean }>;
export type Tokens = Readonly<{ building: number; reviewing: number; orchestrator: number; other: number; /** Where Hamlet wrote down which were stored, new and written. */ told: Readonly<{ cached: number; fresh: number; written: number }> }>;
/** What an audit says of what it takes from the app's history, when that could not be read. */
export const UNREAD = "The history of the app could not be read.";
export type Facts = Readonly<{ from: number; to: number; /** Went live from `from` up to `to`. */ finished: readonly Task[]; /** Went live from as far back as the records were read. */ all: readonly Task[]; /** Null when the app's repository could not be read. */ landings: readonly Landing[] | null; tokens: Tokens }>;

/** Opens the records so that nothing can be written, all of it as it was at one moment. `to` is the only time it knows. */
export function openRecords(path: string, to: number): Reader & Readonly<{ close: () => void }> {
  // Where Hamlet is not running nothing changes the file, and only when told so does SQLite put no helper files beside it.
  const url = pathToFileURL(path);
  if (existsSync(path) && !existsSync(`${path}-wal`)) url.searchParams.set("immutable", "1");
  const db = new DatabaseSync(url, { readOnly: true });
  db.exec("pragma busy_timeout = 5000; begin");
  return {
    all: (sql, ...args) => db.prepare(sql).all(...args) as Row[],
    one: (sql, ...args) => db.prepare(sql).get(...args) as Row | undefined,
    now: () => to,
    close: () => db.close(),
  };
}

const taskOf = (ref: string): string => ref.split(/[#?]/)[0];
const KINDS = ["swarm.created", "tasks.added", "task.ready", "task.done", "task.sent-back", "attempt.failed", "checks.ended", "review.ended", "turn.ended", "car.live"];

/** The first sentence, which is all a page needs. A command that failed is told as that. */
const told = (why: string): string => { const line = why.split("\n")[0]; return line.startsWith("$ ") ? "A check failed." : (/^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line).slice(0, 200); };

function partOf(s: Span): readonly [Part, "wait" | "work"] {
  if (s.kind === "build") return ["building", "work"];
  if (s.kind === "land" || s.kind === "find") return ["landing", "work"];
  if (s.kind === "check") return ["review", "work"];
  if (s.kind === "you") return ["you", "wait"];
  return [s.what === "In line to land" || s.what.startsWith("On hold") ? "landing" : s.what === "Waited to start" ? "start" : "answer", "wait"];
}

function timeOf(store: Reader, id: string, before: number, needs: boolean): Spent {
  const time = structuredClone(NO_TIME) as Record<Part, { wait: number; work: number }>;
  // Before it could start it waited for the tasks it builds on, or, where it has none, for its plan to be let go.
  time[needs ? "others" : "start"].wait += before;
  for (const s of runOf(store, id, true)?.spans ?? []) if (s.kind !== "live") { const [part, how] = partOf(s); time[part][how] += s.ms; }
  return time;
}

/** What sent it back or held it up, up to its first time live, each until it was handed in again or the next one came. */
function setbacksOf(events: readonly Row[], turns: readonly number[], live: number): Setback[] {
  const found = events.flatMap((e): (Omit<Setback, "ms"> & { kind: string })[] => {
    const d = JSON.parse(e.data), put = (why: string, back = true): (Omit<Setback, "ms"> & { kind: string })[] => [{ at: e.at, kind: e.type, cause: causeOf(e.type, why), back, why: told(why) }];
    if (e.at >= live) return [];
    if (e.type === "checks.ended") return d.ok ? [] : put((d.failures ?? []).join("\n\n"));
    // One whose fix did not hold is told again as a try that failed.
    if (e.type === "review.ended") return typeof d.send === "string" ? put(d.send) : typeof d.why === "string" ? put(d.why, false) : [];
    if (e.type === "turn.ended") return d.outcome === "waiting" && e.ref.includes(":turn:") ? put("", false) : [];
    return e.type === "attempt.failed" || e.type === "task.sent-back" ? put(d.why ?? "") : [];
  });
  // What ends the try is written twice at that moment, and the end of the try has the last word.
  const once = found.filter((s, i) => !(found[i + 1]?.kind === "attempt.failed" && found[i + 1].at - s.at < 1000 && s.kind !== "attempt.failed"));
  return once.map(({ kind, ...s }, i) => {
    const next = kind === "turn.ended" ? turns.find((t) => t > s.at) : undefined;
    const ends = [live, next, once[i + 1]?.at, events.find((e) => e.type === "task.done" && e.at > s.at)?.at].filter((t) => t !== undefined);
    return { ...s, ms: Math.max(0, Math.min(...ends) - s.at) };
  });
}

export function gather(store: Reader, commits: readonly Commit[] | null, from: number, to: number, back = from): Facts {
  const events = store.all(`select seq, at, type, ref, data from events where ${BY_TYPE} and type in (${KINDS.map((k) => `'${k}'`).join()}) and at < ? order by seq`, to);
  const made = new Map<string, number>(), tasks = new Map<string, Row[]>();
  for (const e of events) {
    if (e.type !== "swarm.created" && e.type !== "tasks.added") tasks.set(taskOf(e.ref), [...(tasks.get(taskOf(e.ref)) ?? []), e]);
    else for (const key of JSON.parse(e.data).tasks ?? []) if (!made.has(`${e.ref}/${key}`)) made.set(`${e.ref}/${key}`, e.at);
  }
  const rows = new Map(store.all("select t.id, t.title, t.brief, exists (select 1 from findings f where f.taken = t.id) listed, exists (select 1 from deps d where d.task = t.id) needs from tasks t").map((r) => [r.id as string, r]));
  const steps = Map.groupBy(store.all("select ref, kind, began, tokens from effects where kind in ('turn', 'reply', 'check', 'review', 'judge') and began is not null and began < ? order by began", to), (e) => taskOf(e.ref));
  const lines = new Map<string, number>();
  for (const c of commits ?? []) if (c.task !== null) lines.set(c.task, (lines.get(c.task) ?? 0) + c.lines);

  const all = [...tasks].flatMap(([id, own]): Task[] => {
    const live = own.find((e) => e.type === "car.live")?.at, row = rows.get(id), begun = made.get(id);
    if (live === undefined || live < back || row === undefined || begun === undefined) return [];
    const mine = steps.get(id) ?? [], ready = own.find((e) => e.type === "task.ready")?.at ?? begun, turns = mine.filter((s) => s.kind === "turn" && s.began < live);
    return [{ id, title: row.title, made: begun, live, lines: lines.get(id) ?? null, once: turns.length === 1, tokens: mine.filter((s) => s.began < live).reduce((n, s) => n + (s.tokens ?? 0), 0),
      setbacks: setbacksOf(own, turns.map((t) => t.began), live), time: live >= from ? timeOf(store, id, Math.max(0, ready - begun), row.needs === 1) : NO_TIME }];
  }).sort((a, b) => a.live - b.live || (a.id < b.id ? -1 : 1));

  const landings = commits?.flatMap((c): Landing[] => {
    const row = c.task === null ? undefined : rows.get(c.task);
    return row === undefined ? [] : [{ ...c, task: row.id, made: made.get(row.id) ?? c.at, words: `${row.title}\n${row.brief}`, listed: row.listed === 1 }];
  }) ?? null;
  const spent = store.all("select kind, sum(tokens) n from effects where tokens > 0 and ended >= ? and ended < ? group by kind order by kind", from, to), sum = (...kinds: string[]): number => spent.filter((s) => kinds.includes(s.kind)).reduce((n, s) => n + s.n, 0);
  const told = store.one(`select coalesce(sum(json_extract(data, '$.tokens') - json_extract(data, '$.fresh')), 0) cached, coalesce(sum(json_extract(data, '$.fresh') - json_extract(data, '$.said')), 0) fresh, coalesce(sum(json_extract(data, '$.said')), 0) written from events where ${BY_TYPE} and type = 'worker.turn' and at >= ? and at < ? and json_extract(data, '$.fresh') is not null`, from, to)!;
  // Reading a plan is no step of a task, and neither is saying how two items differ (points.ts), so their tokens stand with what was read.
  const plans = store.one(`select coalesce(sum(json_extract(data, '$.tokens')), 0) n from events where ${BY_TYPE} and type in ('planning.read', 'item.advised') and at >= ? and at < ?`, from, to)!.n;
  const building = sum("turn", "reply", "check"), reviewing = sum("review", "judge", "close") + plans, orchestrator = sum("chat");
  return { from, to, all, finished: all.filter((t) => t.live >= from), landings, tokens: { building, reviewing, orchestrator, other: sum(...spent.map((s) => s.kind)) + plans - building - reviewing - orchestrator, told: { cached: told.cached, fresh: told.fresh, written: told.written } } };
}
