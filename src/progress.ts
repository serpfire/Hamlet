// Whether Hamlet gets better: its systems and how each one's numbers move, the changes made to it with what each one did, and
// what comes next. The sums are made by code from the log. A change is written down by the session that switches it on.
import { WATCHED } from "./audit/rules/quality.ts";
import type { Escaped } from "./audit/run.ts";
import { Counts, FAR, judge, type Judged } from "./before-after.ts";
import { Builds, shownStage } from "./builds.ts";
import { Refused } from "./engine.ts";
import { groupOf, GROUPS } from "./groups.ts";
import { BACK, EVERY, type Learning, MEASURES, NEXT, TIMES } from "./learn.ts";
import type { Figures } from "./lesson-test.ts";
import { LOOKS, verdict, type Verdict } from "./luck.ts";
import { switches } from "./setups.ts";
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
const NAMES: Readonly<Record<string, string>> = Object.fromEntries(SYSTEMS.flatMap((s) => s.lines));
/** What no change may make worse, whatever it was meant to lower: a saving that costs one of these is none. */
const GUARDS: readonly string[] = ["failed-attempts", "sent-back", "agent-minutes"];
/** What a review counts. It is low when the work is good, and just as low when the review sees less, so by itself it says neither. */
const FOUND: readonly string[] = ["review-problems", "review-returns", "false-alarms"];
/** Why tries stop, by the words they stop with. */
const PROBLEMS: readonly (readonly [key: string, words: RegExp, name: string])[] = [
  ["fixes", /still open after the fix/i, "Fixes that don't settle what the review found"], ["turns", /all \d+ turns/i, "Builders that run out of turns"], ["time", /ran out of time/i, "Builders that run out of time"],
  ["clashes", /no longer fits/i, "Work that clashes with newer changes"], ["reviews", /review did not finish/i, "Reviews that don't finish"], ["impossible", /cannot be done/i, "Tasks that can't be done as written"],
];
const ROUNDS = (2 * BACK) / EVERY, PROBLEM_DAYS = 3;
/** Two visits closer than this are one, so that opening a change and coming back leaves the marks. */
const VISIT = 30 * 60_000;
/** A mend that was asked for in time can take this long to land, and only then shows the bug. */
const MEND = 24 * 3_600_000;
/** Changes that went live this close together cannot be told apart by what came after. */
const TOGETHER = 5 * 60_000;

const total = (list: readonly number[]): number => list.reduce((n, x) => n + x, 0);
/** Counts are for a hundred tasks and times for one task, since a third of a failure means nothing to a reader. */
const times = (measure: string): number => (TIMES.includes(measure) ? 1 : BACK);
const per = (measure: string): string => (TIMES.includes(measure) ? "a task" : `in ${BACK} tasks`);
/** What a cost is called: a small one keeps a decimal, or two that differ could read the same. */
const shown = (n: number): number => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
const plain = (title: string): string => title.replace(/^(BUILD FIRST|Build with \d+)[^:]*:\s*/i, "").replace(/^./, (c) => c.toUpperCase());

type Result = Readonly<{ state: Verdict | "flat" | "early" | "none" | "test" | "undoing" | "undone" | /** Lower, and something else got worse. */ "mixed" | /** A review found less or more, and nobody knows yet whether that is good. */ "fewer" | "more";
  before?: number; after?: number; what?: string; unit?: string; tasks?: number; has?: number; not?: number; /** Other changes that went live among the tasks it is judged on. */ others?: number;
  /** The smallest fall that would most likely have been seen, in percent. */ least?: number; /** How much lower it was to get, in percent, said before it went live. */ promised?: number;
  guards?: readonly Readonly<{ name: string; before: number; after: number; unit: string; worse: boolean }>[]; /** Why the bugs that got past review are not among the guards. */ bugs?: "later" | "unknown" }>;
type Compared = Readonly<{ main: Judged; guards: readonly (Judged & Readonly<{ measure: string }>)[]; each: number; final: boolean; newest: number }>;
type Past = Readonly<{ before: number; after: number; state: Verdict }>;

export class Progress {
  private readonly store: Store;
  private readonly learning: Learning;
  readonly builds: Builds;
  private readonly counts: Counts;
  /** A comparison that has all its tasks never changes, so it is made once, and any other once for each task that finishes. */
  private readonly done = new Map<string, Compared>();
  /** The bugs that were found among the tasks of a change, read from the log once. */
  private bugs: Map<string, Past> | null = null;
  private switched: Readonly<{ at: number; list: readonly Row[] }> | null = null;
  /** The bugs that got past review, by the newest audit, or null when there is none. Set by the service, since the audit reads the app's history beside it. */
  escaped: () => Escaped | null = () => null;
  /** The systems move only when a task finishes. */
  private moved: Readonly<{ at: number; list: object[] }> | null = null;

  constructor(store: Store, learning: Learning) {
    this.store = store;
    this.learning = learning;
    this.counts = new Counts(store);
    this.builds = new Builds(store);
  }

  // ---- What is written down ----

  /** Writes down a change that was switched on. Told again for the same suggestion, it corrects what was there. */
  record(c: Readonly<{ title: string; why?: string; does?: string; system?: string; measure?: string; problem?: string; trial?: string; proof?: string; live?: string; improvement?: number; promise?: number }>): number {
    const { store } = this, at = c.live ? Date.parse(c.live) : store.now();
    const wrong = [
      ...(c.title.trim() === "" ? ["say what changed, in plain words"] : []),
      ...(Number.isNaN(at) ? ["live is a time such as 2026-01-24T11:01:00Z"] : at > store.now() + 60_000 ? ["live is a time that has been"] : []),
      ...(c.system && !SYSTEMS.some((s) => s.key === c.system) ? [`system is one of ${SYSTEMS.map((s) => s.key).join(", ")}`] : []),
      ...(c.measure && !MEASURES.includes(c.measure) ? [`measure is one of ${MEASURES.join(", ")}`] : []),
      ...(c.problem && !PROBLEMS.some(([k]) => k === c.problem) ? [`problem is one of ${PROBLEMS.map(([k]) => k).join(", ")}`] : []),
      ...(c.promise !== undefined && !(Number.isInteger(c.promise) && c.promise > 0 && c.promise <= 100) ? ["promise is how much lower it should get, in percent, from 1 to 100"] : []),
      ...(c.promise !== undefined && !c.measure ? ["a promise needs the measure it is about"] : []),
      ...(c.improvement !== undefined && !store.one("select 1 from improvements where id = ?", c.improvement) ? [`there is no improvement ${c.improvement}`] : []),
    ];
    if (wrong.length > 0) throw new Refused(wrong);
    return store.tx(() => {
      const { id } = store.one(`insert into changes (title, why, does, system, measure, problem, trial, proof, at, improvement, promised) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict (improvement) do update set title = excluded.title, why = excluded.why, does = excluded.does, system = excluded.system, measure = excluded.measure, problem = excluded.problem, trial = excluded.trial, proof = excluded.proof, at = excluded.at, promised = excluded.promised returning id`,
        c.title.trim(), c.why?.trim() ?? "", c.does?.trim() ?? "", c.system ?? null, c.measure ?? null, c.problem ?? null, c.trial ?? null, c.proof ?? null, at, c.improvement ?? null, c.promise ?? null)!;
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
    if (id.startsWith("switch-")) throw new Refused(["Hamlet found this in its log and did not make it, so it is changed back where it was made"]);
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

  private switches(): readonly Row[] {
    const at = this.counts.newest();
    if (this.switched?.at !== at) this.switched = { at, list: switches(this.store) };
    return this.switched.list;
  }

  /** Every change that is live: the ones written down, built suggestions that nobody wrote down, which only have the time they were marked, and switches of a model, a version or a limit. */
  private changes(): Row[] {
    const undone = "(select i.built is not null from improvements i where i.id = c.undo) undone";
    return [
      ...this.store.all(`select 'change-' || c.id id, c.title, c.why, c.does, c.system, c.measure, c.problem, c.trial, c.proof, c.at, c.undo, c.improvement, c.promised, ${undone} from changes c`),
      ...this.store.all("select 'idea-' || i.id id, i.title, i.why, '' does, null system, null measure, null problem, null trial, i.built proof, (select max(e.at) from events e where e.type = 'improvement.built' and e.ref = cast(i.id as text)) at, null undo, i.id improvement, null promised, null undone from improvements i where i.built is not null and i.id not in (select improvement from changes where improvement is not null) and i.id not in (select undo from changes where undo is not null)"),
      ...this.switches(),
    ].filter((c) => c.at !== null).sort((a, b) => b.at - a.at);
  }

  /** What a change did: its measure over the tasks before it went live, against as many after. Tasks cannot be split for a change to Hamlet itself, so what else went live among them is counted beside it. */
  private result(c: Row, all: readonly Row[]): Result {
    const { store } = this, promised = c.promised === null ? {} : { promised: c.promised as number };
    if (c.undo !== null) return { state: c.undone ? "undone" : "undoing" };
    if (c.trial) {
      const sides = store.one("select coalesce(sum(json_extract(data, '$.has') = 1), 0) has, coalesce(sum(json_extract(data, '$.has') = 0), 0) nots from events where type = 'trial.entered' and json_extract(data, '$.trial') = ?", c.trial)!;
      return { state: "test", has: sides.has, not: sides.nots };
    }
    if (!c.measure) return { state: "none" };
    const at = this.counts.finished(c.at), near = this.counts.tasks(at, LOOKS.at(-1)!, LOOKS.at(-1)!);
    if (near.was.length < LOOKS[0]) return { state: "none" };
    if (near.now.length < LOOKS[0]) return { state: "early", tasks: near.now.length, ...promised };
    const { main, guards, each, final } = this.compared(c.id, c.measure, at, near.was.length, near.now.length), past = this.past(c.id, near, each), many = (measure: string): number => times(measure) / each, noted = typeof past === "object" ? past : null;
    const from = near.was.at(-each)!.at, to = near.now[each - 1].at, cost = guards.some((g) => g.state === "worse"), found = FOUND.includes(c.measure);
    // A review that finds less is only better when no more bugs got past it. For any other measure those are one more thing it must not have made worse.
    const state = main.state === "better" ? (cost || (found ? noted !== null && noted.after > noted.before : noted?.state === "worse") ? "mixed" : found && noted === null ? "fewer" : "better")
      : main.state === "worse" ? (found ? "more" : "worse") : final ? "flat" : "unsure";
    return {
      state, before: shown(main.before * many(c.measure)), after: shown(main.after * many(c.measure)), what: CALLED[c.measure], unit: per(c.measure), tasks: each, others: all.filter((x) => x.id !== c.id && x.at >= from && x.at <= to).length, ...promised,
      ...(main.state === "unsure" ? { least: Math.round(100 * main.least) } : {}),
      guards: [...guards.map((g) => ({ name: NAMES[g.measure], before: shown(g.before * many(g.measure)), after: shown(g.after * many(g.measure)), unit: per(g.measure), worse: g.state === "worse" })),
        ...(noted === null ? [] : [{ name: "Bugs that got past review", before: shown((noted.before * BACK) / each), after: shown((noted.after * BACK) / each), unit: per("bugs"), worse: found ? noted.after > noted.before : noted.state === "worse" }])],
      ...(noted === null ? { bugs: past as "later" | "unknown" } : {}),
    };
  }

  /** A change's measure and its guards, before and after. Looked at once at each size, as a lesson is: only what could not be told at the first is looked at again. */
  private compared(id: string, measure: string, at: number, before: number, after: number): Compared {
    const kept = this.done.get(id);
    if (kept && (kept.final || kept.newest === this.counts.newest())) return kept;
    const around = (m: string) => this.counts.around([m], at, FAR, LOOKS.at(-1)!), own = around(measure);
    let each = LOOKS[0], main = judge(own.was, own.now, each), final = false;
    for (const next of LOOKS.slice(1)) {
      // One with fewer tasks before it than the next look takes will never have more.
      final = main.state !== "unsure" || before < next;
      if (final || after < next) break;
      each = next;
      main = judge(own.was, own.now, each);
      final = next === LOOKS.at(-1);
    }
    const found: Compared = { main, each, final, newest: this.counts.newest(), guards: GUARDS.filter((g) => g !== measure).map((g) => { const { was, now } = around(g); return { measure: g, ...judge(was, now, each) }; }) };
    this.done.set(id, found);
    return found;
  }

  /** The bugs that got past review, by the tasks that brought them. They show once a change is live, so it waits for them longer than for its own measure. What was found is written down, since an audit reaches back a month and a verdict must not change after it. */
  private past(id: string, { was, now }: ReturnType<Counts["tasks"]>, each: number): Past | "later" | "unknown" {
    const key = `${id} ${now[0].seq} ${each}`;
    if (this.bugs === null) this.bugs = new Map(this.store.all(`select ref, data from events where ${BY_TYPE} and type = 'change.watched'`).map(({ ref, data }) => { const { cut, tasks, ...past } = JSON.parse(data); return [`${ref} ${cut} ${tasks}`, past]; }));
    const kept = this.bugs.get(key), got = this.escaped();
    if (kept) return kept;
    if (got === null || was.at(-each)!.at < got.from) return "unknown";
    const before = was.slice(-each), after = now.slice(0, each), over = got.to - WATCHED - MEND;
    if (after.at(-1)!.at > over || !this.landed([...before, ...after], over)) return "later";
    // A task that finished twice brought its bugs once.
    const of = (tasks: typeof was): number[] => { const seen = new Set<string>(); return tasks.map(({ ref }) => (seen.has(ref) ? 0 : (seen.add(ref), got.bugs.filter((b) => b === ref).length))); };
    const a = of(before), b = of(after), found: Past = { before: total(a), after: total(b), state: verdict(a, b) };
    // A page that is only read still shows when nothing can be written, and the next reading tries again.
    try { this.store.event("change.watched", id, { cut: now[0].seq, tasks: each, ...found }), this.bugs.set(key, found); } catch (error) { console.error("the bugs of a change could not be written down:", error); }
    return found;
  }

  /** Whether all of these went live before a time, or reached main where that is all there is yet. One that was dropped or taken out of the line never will, and brings no bug. */
  private landed(tasks: ReturnType<Counts["tasks"]>["now"], by: number): boolean {
    const when = (type: string, ref: string, seq: number): number | null => this.store.one("select min(at) at from events where ref = ? and type = ? and seq > ?", ref, type, seq)!.at;
    return tasks.every(({ ref, seq }) => {
      const at = when("car.live", ref, seq) ?? when("car.landed", ref, seq);
      return at === null ? this.store.one("select 1 from cars c join tasks t on t.id = c.task where c.task = ? and t.state <> 'dropped' and c.state in ('queued', 'held', 'batched', 'ejected')", ref) === undefined : at <= by;
    });
  }

  private systems(): object[] {
    const last = this.store.one(`select coalesce(max(seq), 0) s from events where ${BY_TYPE} and type = 'task.done'`)!.s;
    if (this.moved?.at === last) return this.moved.list;
    const rounds = this.store.all(`select data from events where ${BY_TYPE} and type = 'learn.looked' order by seq desc limit ?`, ROUNDS).reverse().map((e) => JSON.parse(e.data));
    const middle = this.counts.finished() - BACK;
    const line = (name: string, measures: readonly string[], what: string): object => {
      const values = rounds.map((r) => measures.reduce((n, m) => n + (r[m] ?? 0) * times(m), 0));
      const base = { name, what, unit: `${what === "" && TIMES.includes(measures[0]) ? "minutes " : ""}${per(measures[0])}`, values: values.map((v) => Math.round(v * 10) / 10), half: Math.max(0, values.length - ROUNDS / 2) };
      if (middle < BACK) return { ...base, state: "early" };
      const got = this.counts.around(measures, middle, BACK, BACK), n = times(measures[0]) / BACK, state = verdict(got.was, got.now);
      return { ...base, before: shown(total(got.was) * n), after: shown(total(got.now) * n), state: state === "unsure" || !FOUND.includes(measures[0]) ? state : state === "better" ? "fewer" : "more" };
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
      const base = { id: m.id, text: m.text, system, ...(f === null ? {} : { before: shown(f.without * n), after: shown(f.with * n), what: CALLED[m.measure], unit: per(m.measure), tasks: f.each, ...(f.state === "unsure" && f.least !== undefined ? { least: Math.round(100 * f.least) } : {}) }) };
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
    const { store } = this, { before } = this.visits(), all = this.changes(), stages = this.builds.stages(), kept = new Set(store.all(`select ref from events where ${BY_TYPE} and type = 'change.kept'`).map((e) => e.ref));
    const since = store.one(`select count(*) n from events where ${BY_TYPE} and type = 'task.done' and seq > ?`, Number(store.setting("learn.since") ?? 0))!.n;
    const idea = (i: Row): object => ({ id: i.id, title: plain(i.title), why: i.why, part: groupOf(i.title, i.part) });
    return {
      needs: store.all("select id, title, why, part from improvements where state = 'open' and owner = 1 order by id").map(idea), weighed: store.all("select id, title, why, part from improvements where state = 'open' and owner = 0 order by id").map(idea),
      problem: this.problem(), systems: this.systems(), nextIn: Math.max(0, EVERY - since), enough: LOOKS[0], lessons: this.lessons(),
      changes: all.map((c) => ({ id: c.id, improvement: c.improvement ?? undefined, title: plain(c.title), why: c.why, does: c.does, system: c.system, proof: c.proof, at: c.at, marked: c.id.startsWith("idea-"), found: c.id.startsWith("switch-"), fresh: before > 0 && c.at > before, ...(kept.has(c.id) && c.undo === null ? { kept: true } : {}), result: this.result(c, all),
        beside: c.measure ? all.filter((x) => x.id !== c.id && x.id.startsWith("change-") && Math.abs(x.at - c.at) < TOGETHER).map((x) => ({ id: x.id, title: plain(x.title) })) : [] })),
      waiting: store.all(`select id, title, why, part from improvements where state = 'accepted' and built is null order by ${NEXT}`).map((i) => ({ ...idea(i), ...shownStage(stages.get(i.id)) })), builder: this.builds.builder(), parts: GROUPS,
    };
  }
}
