// Whether Hamlet gets better: its systems and how each one's numbers move, the changes made to it with what each one did, and
// what comes next. The sums are made by code from the log. A change is written down by the session that switches it on.
import { Builds, shownStage } from "./builds.ts";
import { Refused } from "./engine.ts";
import { groupOf, GROUPS } from "./groups.ts";
import { BACK, EVERY, type Learning, MEASURES, NEXT, TIMES } from "./learn.ts";
import type { Figures } from "./lesson-test.ts";
import { LOOKS, verdict, type Verdict } from "./luck.ts";
import { BY_TYPE, type Row, type Store } from "./store.ts";

type System = Readonly<{ key: string; name: string; /** What is counted for it as a whole, and what that is called. */ main: readonly string[]; what: string; lines: readonly (readonly [measure: string, name: string])[] }>;
const SYSTEMS: readonly System[] = [
  { key: "building", name: "Building", main: ["failed-attempts"], what: "failed tries", lines: [["failed-attempts", "Failed tries"], ["red-checks", "Failed checks"], ["plan-gaps", "Questions to the planner and helper calls"], ["agent-minutes", "Builder time"]] },
  { key: "reviewing", name: "Reviewing", main: ["review-problems"], what: "serious problems found", lines: [["review-problems", "Serious problems found"], ["review-returns", "Builds sent back"], ["false-alarms", "False alarms"], ["review-minutes", "Review time"]] },
  { key: "testing", name: "Testing", main: ["test-minutes"], what: "minutes of test runs", lines: [["test-minutes", "Test time"], ["flaky-checks", "Tests that pass and fail on the same code"]] },
  { key: "landing", name: "Landing", main: ["sent-back"], what: "changes sent back", lines: [["sent-back", "Changes sent back"], ["queue-trouble", "Steps tried again"], ["land-minutes", "Landing time, without tests"]] },
  { key: "questions", name: "Questions to you", main: ["questions-to-owner", "held-changes", "screen-questions"], what: "questions and held changes", lines: [["questions-to-owner", "Choices for you"], ["screen-questions", "Questions about a screen"], ["held-changes", "Changes held for an OK"]] },
];
/** What a measure is called after two numbers, such as "27 to 5 failed checks". */
const CALLED: Readonly<Record<string, string>> = { "failed-attempts": "failed tries", "red-checks": "failed checks", "sent-back": "changes sent back", "review-problems": "serious problems", "false-alarms": "false alarms", "review-returns": "builds sent back", "plan-gaps": "questions and helper calls", "questions-to-owner": "choices for you", "held-changes": "held changes", "screen-questions": "screen questions", "flaky-checks": "flaky tests", "queue-trouble": "steps tried again", "agent-minutes": "builder minutes", "test-minutes": "test minutes", "review-minutes": "review minutes", "land-minutes": "landing minutes" };
/** Why tries stop, by the words they stop with. */
const PROBLEMS: readonly (readonly [key: string, words: RegExp, name: string])[] = [
  ["fixes", /still open after the fix/i, "Fixes that don't settle what the review found"], ["turns", /all \d+ turns/i, "Builders that run out of turns"], ["time", /ran out of time/i, "Builders that run out of time"],
  ["clashes", /no longer fits/i, "Work that clashes with newer changes"], ["reviews", /review did not finish/i, "Reviews that don't finish"], ["impossible", /cannot be done/i, "Tasks that can't be done as written"],
];
const ROUNDS = (2 * BACK) / EVERY, PROBLEM_DAYS = 3;
/** Two visits closer than this are one, so that opening a change and coming back leaves the marks. */
const VISIT = 30 * 60_000;
/** Changes that went live this close together cannot be told apart by what came after. */
const TOGETHER = 5 * 60_000;

const total = (list: readonly number[]): number => list.reduce((n, x) => n + x, 0);
/** Counts are for a hundred tasks and times for one task, since a third of a failure means nothing to a reader. */
const times = (measure: string): number => (TIMES.includes(measure) ? 1 : BACK);
const per = (measure: string): string => (TIMES.includes(measure) ? "a task" : `in ${BACK} tasks`);
/** What a cost is called: a small one keeps a decimal, or two that differ could read the same. */
const shown = (n: number): number => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
const plain = (title: string): string => title.replace(/^(BUILD FIRST|Build with \d+)[^:]*:\s*/i, "").replace(/^./, (c) => c.toUpperCase());

type Result = Readonly<{ state: Verdict | "flat" | "early" | "none" | "test" | "undoing" | "undone"; before?: number; after?: number; what?: string; unit?: string; tasks?: number; has?: number; not?: number; /** Other changes that went live among the tasks it is judged on. */ others?: number }>;

export class Progress {
  private readonly store: Store;
  private readonly learning: Learning;
  readonly builds: Builds;
  /** A comparison that has all its tasks never changes, so it is made once. */
  private readonly done = new Map<string, Result>();
  /** The systems move only when a task finishes. */
  private moved: Readonly<{ at: number; list: object[] }> | null = null;

  constructor(store: Store, learning: Learning) {
    this.store = store;
    this.learning = learning;
    this.builds = new Builds(store);
  }

  // ---- What is written down ----

  /** Writes down a change that was switched on. Told again for the same suggestion, it corrects what was there. */
  record(c: Readonly<{ title: string; why?: string; does?: string; system?: string; measure?: string; problem?: string; trial?: string; proof?: string; live?: string; improvement?: number }>): number {
    const { store } = this, at = c.live ? Date.parse(c.live) : store.now();
    const wrong = [
      ...(c.title.trim() === "" ? ["say what changed, in plain words"] : []),
      ...(Number.isNaN(at) ? ["live is a time such as 2026-01-24T11:01:00Z"] : at > store.now() + 60_000 ? ["live is a time that has been"] : []),
      ...(c.system && !SYSTEMS.some((s) => s.key === c.system) ? [`system is one of ${SYSTEMS.map((s) => s.key).join(", ")}`] : []),
      ...(c.measure && !MEASURES.includes(c.measure) ? [`measure is one of ${MEASURES.join(", ")}`] : []),
      ...(c.problem && !PROBLEMS.some(([k]) => k === c.problem) ? [`problem is one of ${PROBLEMS.map(([k]) => k).join(", ")}`] : []),
      ...(c.improvement !== undefined && !store.one("select 1 from improvements where id = ?", c.improvement) ? [`there is no improvement ${c.improvement}`] : []),
    ];
    if (wrong.length > 0) throw new Refused(wrong);
    return store.tx(() => {
      const { id } = store.one(`insert into changes (title, why, does, system, measure, problem, trial, proof, at, improvement) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict (improvement) do update set title = excluded.title, why = excluded.why, does = excluded.does, system = excluded.system, measure = excluded.measure, problem = excluded.problem, trial = excluded.trial, proof = excluded.proof, at = excluded.at returning id`,
        c.title.trim(), c.why?.trim() ?? "", c.does?.trim() ?? "", c.system ?? null, c.measure ?? null, c.problem ?? null, c.trial ?? null, c.proof ?? null, at, c.improvement ?? null)!;
      this.done.delete(`change-${id}`);
      store.event("change.recorded", `change-${id}`, { title: c.title });
      return id;
    });
  }

  /** What the owner asks for is accepted as it is said, and is built next. */
  ask(words: string, by = "owner"): number {
    const text = words.trim(), first = text.split("\n")[0];
    if (text === "") throw new Refused(["say what should be better"]);
    return this.first(first.length > 140 ? `${first.slice(0, 139).trimEnd()}…` : first, text, by);
  }

  private first(title: string, why: string, by = "owner"): number {
    const id = this.learning.suggest(title, why);
    this.learning.settle(id, "accepted", by, "asked for it");
    this.top(id);
    return id;
  }

  /** Puts an accepted change ahead of all others that wait to be built. */
  top(id: number): void {
    this.store.tx(() => {
      if (this.store.run("update improvements set rank = (select max(rank) + 1 from improvements) where id = ? and state = 'accepted' and built is null", id) === 0) throw new Refused([`improvement ${id} is not waiting to be built`]);
      this.store.event("improvement.first", String(id));
    });
  }

  /** Asks for a live change to be taken back. Hamlet does not hold its own code, so this goes to the top of what is built next, and is marked built once it is out. */
  undo(id: string, why: string): number {
    const change = this.changes().find((c) => c.id === id);
    if (!change) throw new Refused([`there is no change ${id}`]);
    if (change.undo !== null) throw new Refused(["taking it back was asked for already"]);
    if (why.trim() === "") throw new Refused(["say what is wrong with it"]);
    const row = id.startsWith("change-") ? Number(id.slice(7)) : this.record({ title: change.title, why: change.why, improvement: Number(id.slice(5)), live: new Date(change.at).toISOString() });
    const asked = this.first(`Take back: ${change.title}`, `The owner wants this change to Hamlet undone: ${why.trim()}${change.proof ? `\nWhere it is: ${change.proof}` : ""}`);
    this.store.run("update changes set undo = ? where id = ?", asked, row);
    return asked;
  }

  /** The owner opened the page. What went live after the visit before this one is new. */
  seen(): void {
    const { at, before } = this.visits(), now = this.store.now();
    this.store.set("progress.seen", JSON.stringify({ at: now, before: now - at > VISIT ? at : before }));
  }

  private visits(): Readonly<{ at: number; before: number }> {
    return JSON.parse(this.store.setting("progress.seen") ?? '{"at":0,"before":0}');
  }

  // ---- What is read ----

  /** Every change that is live: the ones written down, and built suggestions that nobody wrote down, which only have the time they were marked. */
  private changes(): Row[] {
    const undone = "(select i.built is not null from improvements i where i.id = c.undo) undone";
    return [
      ...this.store.all(`select 'change-' || c.id id, c.title, c.why, c.does, c.system, c.measure, c.problem, c.trial, c.proof, c.at, c.undo, c.improvement, ${undone} from changes c`),
      ...this.store.all("select 'idea-' || i.id id, i.title, i.why, '' does, null system, null measure, null problem, null trial, i.built proof, (select max(e.at) from events e where e.type = 'improvement.built' and e.ref = cast(i.id as text)) at, null undo, i.id improvement, null undone from improvements i where i.built is not null and i.id not in (select improvement from changes where improvement is not null) and i.id not in (select undo from changes where undo is not null)"),
    ].filter((c) => c.at !== null).sort((a, b) => b.at - a.at);
  }

  /** What a change did: its measure over the tasks before it went live, against as many after. Tasks cannot be split for a change to Hamlet itself, so what else went live among them is counted beside it. */
  private result(c: Row, all: readonly Row[]): Result {
    const { store } = this;
    if (c.undo !== null) return { state: c.undone ? "undone" : "undoing" };
    if (c.trial) {
      const sides = store.one("select coalesce(sum(json_extract(data, '$.has') = 1), 0) has, coalesce(sum(json_extract(data, '$.has') = 0), 0) nots from events where type = 'trial.entered' and json_extract(data, '$.trial') = ?", c.trial)!;
      return { state: "test", has: sides.has, not: sides.nots };
    }
    if (!c.measure) return { state: "none" };
    const kept = this.done.get(c.id);
    if (kept) return kept;
    const at = store.one("select coalesce(max(seq), 0) s from events where at < ?", c.at)!.s, count = (where: string): number => store.one(`select count(*) n from events where ${BY_TYPE} and type = 'task.done' and seq ${where} ?`, at)!.n;
    const before = count("<="), after = count(">");
    if (before < LOOKS[0]) return { state: "none" };
    if (after < LOOKS[0]) return { state: "early", tasks: after };
    // Looked at once at each size, as a lesson is: only what could not be told at the first is looked at again.
    let result: Result = { state: "unsure" }, final = false;
    for (const each of LOOKS.filter((n) => n <= after && n <= before)) {
      const { was, now } = this.learning.around([c.measure], at, each)!, n = times(c.measure) / each, state = verdict(was, now);
      // One with fewer tasks before it than the next look takes will never have more.
      final = state !== "unsure" || before < (LOOKS.find((n) => n > each) ?? Infinity);
      result = { state: final && state === "unsure" ? "flat" : state, before: shown(total(was) * n), after: shown(total(now) * n), what: CALLED[c.measure], unit: per(c.measure), tasks: each, others: this.others(c, all, at, each) };
      if (final) break;
    }
    if (final) this.done.set(c.id, result);
    return result;
  }

  private others(c: Row, all: readonly Row[], seq: number, each: number): number {
    const edge = (where: string, order: string): number | undefined => this.store.one(`select at from events where ${BY_TYPE} and type = 'task.done' and seq ${where} ? order by seq ${order} limit 1 offset ?`, seq, each - 1)?.at;
    const from = edge("<=", "desc") ?? 0, to = edge(">", "asc") ?? this.store.now();
    return all.filter((x) => x.id !== c.id && x.at >= from && x.at <= to).length;
  }

  private systems(): object[] {
    const last = this.store.one(`select coalesce(max(seq), 0) s from events where ${BY_TYPE} and type = 'task.done'`)!.s;
    if (this.moved?.at === last) return this.moved.list;
    const rounds = this.store.all(`select data from events where ${BY_TYPE} and type = 'learn.looked' order by seq desc limit ?`, ROUNDS).reverse().map((e) => JSON.parse(e.data));
    const middle = this.store.one(`select seq from events where ${BY_TYPE} and type = 'task.done' order by seq desc limit 1 offset ?`, BACK)?.seq;
    const line = (name: string, measures: readonly string[], what: string): object => {
      const values = rounds.map((r) => measures.reduce((n, m) => n + (r[m] ?? 0) * times(m), 0));
      const base = { name, what, unit: `${what === "" && TIMES.includes(measures[0]) ? "minutes " : ""}${per(measures[0])}`, values: values.map((v) => Math.round(v * 10) / 10), half: Math.max(0, values.length - ROUNDS / 2) };
      const got = middle === undefined ? null : this.learning.around(measures, middle, BACK);
      if (got === null) return { ...base, state: "early" };
      const n = times(measures[0]) / BACK;
      return { ...base, before: shown(total(got.was) * n), after: shown(total(got.now) * n), state: verdict(got.was, got.now) };
    };
    const list = SYSTEMS.map((s) => ({ key: s.key, ...line(s.name, s.main, s.what), lines: s.lines.map(([m, name]) => line(name, [m], "")) }));
    this.moved = { at: last, list };
    return list;
  }

  /** What stops the most tries, and the newest change that is meant to help. */
  private problem(): object | null {
    const stops = this.store.all(`select json_extract(data, '$.why') why from events where ${BY_TYPE} and type = 'attempt.failed' and at >= ?`, this.store.now() - PROBLEM_DAYS * 86_400_000).map((e) => String(e.why ?? ""));
    const [top] = PROBLEMS.map(([key, words, name]) => ({ key, name, times: stops.filter((w) => words.test(w)).length })).sort((a, b) => b.times - a.times);
    if (top.times === 0) return null;
    const trying = this.changes().find((c) => c.problem === top.key && c.undo === null);
    return { ...top, of: stops.length, days: PROBLEM_DAYS, trying: trying ? { id: trying.id, title: trying.title } : null };
  }

  private lessons(): object[] {
    const { tests } = this.learning;
    return this.store.all("select * from memory where kind = 'lesson' and measure is not null order by id desc").map((m) => {
      const system = SYSTEMS.find((s) => s.lines.some(([x]) => x === m.measure))?.key ?? null, n = times(m.measure), f: Figures | null = m.figures === null ? null : JSON.parse(m.figures);
      const base = { id: m.id, text: m.text, system, ...(f === null ? {} : { before: shown(f.without * n), after: shown(f.with * n), what: CALLED[m.measure], unit: per(m.measure), tasks: f.each }) };
      if (m.state === "active" && m.tested === "on") {
        const sides = tests.finished(m.id);
        return { ...base, state: f === null ? "test" : "unsure", has: sides.told.length, not: sides.not.length, aim: LOOKS.find((n) => n > (f?.each ?? 0)) ?? LOOKS.at(-1) };
      }
      const active = m.state === "active";
      // Never tested, since no split of tasks can show it, or taken away by hand before its test was over.
      if (f === null || m.tested === "on") return { ...base, state: active ? "none" : "dropped" };
      // One that a test retired can be brought back, and still did not help.
      return { ...base, state: f.state === "unsure" ? "flat" : !active ? "dropped" : f.state === "better" ? "kept" : "worse" };
    });
  }

  /** What the owner asks about on this screen, by the id it has there: what it is called, and what the page shows of it, which the orchestrator cannot see. Null when it is not on the page, or not any more. */
  about(on: string): Readonly<{ title: string; shows: string }> | null {
    const page = this.page() as Row, said = (name: string, x: unknown): string => `${name}: ${JSON.stringify(x)}`;
    const gives = (title: string, ...shows: string[]) => ({ title: title.replace(/\s+/g, " ").trim(), shows: shows.join("\n") });
    const idea = [...page.needs, ...page.weighed, ...page.waiting].find((i: Row) => `ask-${i.id}` === on), system = page.systems.find((s: Row) => s.key === on), change = page.changes.find((c: Row) => c.id === on);
    if (idea) return gives(`#${idea.id} ${idea.title}`, `Suggested improvement ${idea.id}, not built yet. Why: ${idea.why}`);
    if (system) return gives(system.name, said("The system, by its last checks", system), said("Changes made to it", page.changes.filter((c: Row) => c.system === on).slice(0, 10).map((c: Row) => ({ title: c.title, result: c.result }))));
    if (change) return gives(change.title, said("A change to Hamlet, with its result", { why: change.why, does: change.does, result: change.result, beside: change.beside }));
    if (page.problem && on === `problem-${page.problem.key}`) return gives(page.problem.name, said("The biggest problem", page.problem), said("The newest tries it stopped", this.stopped(page.problem.key)));
    if (on === "progress") return gives("Progress as a whole", said("The biggest problem", page.problem), said("The systems", page.systems.map(({ name, before, after, what, unit, state }: Row) => ({ name, before, after, what, unit, state }))), said("Next to be built", page.waiting.slice(0, 5).map((i: Row) => `${i.id} ${i.title}`)));
    return null;
  }

  /** The newest tries that one kind of problem stopped, so that they can be looked up. */
  private stopped(key: string): object[] {
    const words = PROBLEMS.find(([k]) => k === key)![1];
    return this.store.all(`select ref, json_extract(data, '$.why') why from events where ${BY_TYPE} and type = 'attempt.failed' and at >= ? order by seq desc`, this.store.now() - PROBLEM_DAYS * 86_400_000).filter((e) => words.test(String(e.why ?? ""))).slice(0, 8).map((e) => ({ attempt: e.ref, why: String(e.why).slice(0, 200) }));
  }

  page(): object {
    const { store } = this, { before } = this.visits(), all = this.changes(), stages = this.builds.stages();
    const since = store.one(`select count(*) n from events where ${BY_TYPE} and type = 'task.done' and seq > ?`, Number(store.setting("learn.since") ?? 0))!.n;
    const idea = (i: Row): object => ({ id: i.id, title: plain(i.title), why: i.why, part: groupOf(i.title, i.part) });
    return {
      needs: store.all("select id, title, why, part from improvements where state = 'open' and owner = 1 order by id").map(idea), weighed: store.all("select id, title, why, part from improvements where state = 'open' and owner = 0 order by id").map(idea),
      problem: this.problem(), systems: this.systems(), nextIn: Math.max(0, EVERY - since), enough: LOOKS[0], lessons: this.lessons(),
      changes: all.map((c) => ({ id: c.id, improvement: c.improvement ?? undefined, title: plain(c.title), why: c.why, does: c.does, system: c.system, proof: c.proof, at: c.at, marked: c.id.startsWith("idea-"), fresh: before > 0 && c.at > before, result: this.result(c, all),
        beside: c.measure ? all.filter((x) => x.id !== c.id && x.id.startsWith("change-") && Math.abs(x.at - c.at) < TOGETHER).map((x) => ({ id: x.id, title: plain(x.title) })) : [] })),
      waiting: store.all(`select id, title, why, part from improvements where state = 'accepted' and built is null order by ${NEXT}`).map((i) => ({ ...idea(i), ...shownStage(stages.get(i.id)) })), builder: this.builds.builder(), parts: GROUPS,
    };
  }
}
