// How long every step takes and how often it goes wrong. Nothing here is told what happened: each step the harness takes
// is an effect, stamped when it is queued, begun and ended, so a new kind of step is measured without being added here.
import type { Row, Store } from "./store.ts";

export type Step = Readonly<{
  step: string; runs: number; failed: number;
  /** Milliseconds. Wait is queued to begun, work is begun to ended. */
  wait: number; work: number; slow: number; total: number; tokens: number;
  /** The typical work in the period before, or null when there was none to compare with. */
  before: number | null;
  /** How the typical time moved within the span: of its work, or of the wait where waiting is all there is. */
  series: Series;
}>;
export type Journey = Readonly<{ size: string; changes: number; typical: number; slow: number; before: number | null; series: Series }>;
/** A span cut into equal parts of `each` milliseconds. A part that holds nothing is null and never zero, so a line drawn of it has a gap. */
export type Series = Readonly<{ from: number; each: number; parts: readonly (Readonly<{ runs: number; failed: number; typical: number; slow: number }> | null)[] }>;

const NAMES: Readonly<Record<string, string>> = {
  turn: "Building", reply: "Answering another agent", check: "Testing a change", review: "Reviewing", prove: "Slow tests after landing", unused: "Looking for tests of unused code", red: "Testing what main fails again", chat: "Orchestrator", judge: "Second opinions", line: "Looking for clashes in the line", early: "Quick tests in the line", tell: "Telling the tracker", test: "Tests for the orchestrator",
  building: "Putting on current main", checking: "Testing a batch", blaming: "Finding what broke", pushing: "Landing", deploying: "Deploying", waiting: "Waiting for the network", reverting: "Taking a change back out",
};

/** The value a share of the list is at or under. */
export function at(list: readonly number[], share: number): number {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];
}

const nameOf = (e: Row): string => NAMES[e.kind === "land" ? JSON.parse(e.data).state : e.kind] ?? e.kind;

type Timed = Readonly<{ at: number; ms: number; failed?: boolean }>;
const DAY = 86_400_000;

/** A day by hours, a week by six hours, and longer by days. `at` puts each in its part. */
function seriesOf(seen: readonly Timed[], now: number, days: number): Series {
  const count = days <= 1 ? 24 : days <= 7 ? days * 4 : days, each = (days * DAY) / count, from = now - days * DAY;
  const parts = Map.groupBy(seen, (s) => Math.min(count - 1, Math.floor((s.at - from) / each)));
  return { from, each, parts: Array.from({ length: count }, (_, i) => {
    const part = parts.get(i), ms = part?.map((s) => s.ms);
    return part && ms ? { runs: part.length, failed: part.filter((s) => s.failed).length, typical: at(ms, 0.5), slow: at(ms, 0.9) } : null;
  }) };
}

/** Waits that are not inside any step: a task ready with no slot, an answer from the owner, a change in line to land. */
function waits(store: Store, from: number, to: number): Map<string, Timed[]> {
  const known = (rows: readonly Row[]): Timed[] => rows.flatMap((r) => (r.ms === null ? [] : [{ at: r.at, ms: r.ms }]));
  const pairs = (start: string, stop: string, key = "s.ref"): Timed[] =>
    known(store.all(`select s.at, (select min(e.at) from events e where e.type = ? and e.seq > s.seq and e.ref = ${key}) - s.at ms from events s where s.type = ? and s.at >= ? and s.at < ?`, stop, start, from, to));
  const looks = known(store.all("select e.at, (select min(x.queued) from effects x where x.key > e.ref || '#' and x.key < e.ref || '$' and x.queued > e.at) - e.at ms from events e where e.type = 'look.waits' and e.at >= ? and e.at < ?", from, to));
  return new Map([
    ["Waiting for a free slot", pairs("task.ready", "task.started")],
    // A choice on a card, or a screen that waits to be looked at until its agent goes on.
    ["Waiting for the owner", [...pairs("decision.open", "decision.answered"), ...looks]],
    ["In line to land", pairs("car.joined", "car.riding")],
  ]);
}

export function steps(store: Store, days: number): Step[] {
  const now = store.now(), span = days * 86_400_000;
  // A line that was read in another's turn had no turn of its own.
  const read = (from: number, to: number): Map<string, Row[]> => Map.groupBy(store.all("select * from effects where ended >= ? and ended < ? and began is not null and outcome is not 'joined'", from, to), nameOf);
  const [current, earlier] = [read(now - span, now + 1), read(now - 2 * span, now - span)];
  const lengths = (list: readonly Timed[]): number[] => list.map((w) => w.ms);
  const work = (rows: readonly Row[]): number[] => rows.map((r) => r.ended - r.began);
  const done = [...current].map(([step, rows]): Step => ({
    step, runs: rows.length, failed: rows.filter((r) => r.outcome !== "ok").length, tokens: rows.reduce((n, r) => n + (r.tokens ?? 0), 0),
    wait: at(rows.map((r) => r.began - r.queued), 0.5), work: at(work(rows), 0.5), slow: at(work(rows), 0.9), total: work(rows).reduce((a, b) => a + b, 0),
    before: earlier.has(step) ? at(work(earlier.get(step)!), 0.5) : null,
    series: seriesOf(rows.map((r) => ({ at: r.ended, ms: r.ended - r.began, failed: r.outcome !== "ok" })), now, days),
  }));
  const [held, heldBefore] = [waits(store, now - span, now + 1), waits(store, now - 2 * span, now - span)];
  const idle = [...held].filter(([, list]) => list.length > 0).map(([step, list]): Step => {
    const ms = lengths(list), before = lengths(heldBefore.get(step)!);
    return { step, runs: ms.length, failed: 0, tokens: 0, wait: at(ms, 0.5), work: 0, slow: at(ms, 0.9), total: ms.reduce((a, b) => a + b, 0), before: before.length > 0 ? at(before, 0.5) : null, series: seriesOf(list, now, days) };
  });
  return [...done, ...idle].sort((a, b) => b.total - a.total);
}

/** From the moment a task could start to the moment it was live, or landed where nothing is deployed. */
export function journeys(store: Store, days: number): Journey[] {
  const now = store.now(), span = days * 86_400_000;
  const read = (from: number, to: number): Row[] =>
    store.all(`select c.small, l.at, l.at - (select min(r.at) from events r where r.type = 'task.ready' and r.ref = l.ref) ms
      from events l join cars c on c.task = l.ref where l.type = 'car.live' and l.at >= ? and l.at < ? and l.seq = (select min(x.seq) from events x where x.type = 'car.live' and x.ref = l.ref)`, from, to).filter((r) => r.ms !== null);
  const [current, earlier] = [read(now - span, now + 1), read(now - 2 * span, now - span)];
  return [1, 0].flatMap((small) => {
    const mine = current.filter((r) => r.small === small), list = mine.map((r) => r.ms), old = earlier.filter((r) => r.small === small).map((r) => r.ms);
    return list.length === 0 ? [] : [{ size: small ? "Small changes" : "Larger changes", changes: list.length, typical: at(list, 0.5), slow: at(list, 0.9), before: old.length > 0 ? at(old, 0.5) : null, series: seriesOf(mine.map((r) => ({ at: r.at, ms: r.ms })), now, days) }];
  });
}

/** How many tasks were done on their first attempt, and how many of those passed their checks and review with nothing sent back. */
export function firstTries(store: Store, days: number): Readonly<{ tasks: number; first: number; clean: number }> {
  const done = store.all("select a.n, a.turns from tasks t join attempts a on a.task = t.id and a.n = t.attempt where t.state = 'done' and exists (select 1 from events e where e.type = 'task.done' and e.ref = t.id and e.at >= ?)", store.now() - days * 86_400_000);
  const first = done.filter((d) => d.n === 1);
  return { tasks: done.length, first: first.length, clean: first.filter((d) => d.turns <= 1).length };
}

/** How the change that broke a batch was found: how often, and how often the failure itself pointed at it. */
export function blames(store: Store, days: number): Readonly<{ times: number; pointed: number; together: number; runs: number }> {
  const found = store.all("select data from events where type = 'batch.blamed' and at >= ?", store.now() - days * 86_400_000).map((e) => JSON.parse(e.data));
  return { times: found.length, pointed: found.filter((f) => f.how === "record").length, together: found.filter((f) => f.how === "together").length, runs: found.reduce((n, f) => n + f.runs, 0) };
}

/** The same split by model, for the steps a model does. */
export function models(store: Store, days: number): object[] {
  const from = store.now() - days * 86_400_000;
  const groups = Map.groupBy(store.all("select * from effects where ended >= ? and model is not null", from), (e) => `${nameOf(e)}\n${e.model}`);
  return [...groups].map(([key, rows]) => {
    const [step, model] = key.split("\n");
    return { step, model, runs: rows.length, failed: rows.filter((r) => r.outcome !== "ok").length, work: at(rows.map((r) => r.ended - r.began), 0.5), tokens: Math.round(rows.reduce((n, r) => n + (r.tokens ?? 0), 0) / rows.length) };
  }).sort((a, b) => (a.step < b.step ? -1 : a.step > b.step ? 1 : b.runs - a.runs));
}
