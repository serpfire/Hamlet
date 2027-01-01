// The test of a lesson: every second task that begins is told it and the others are not, until enough of both have finished. Both
// groups run at the same time, so whatever else changes in Hamlet changes for both. Several lessons are tested at once, each with a
// split of its own. The split is even within the tasks that a trial of rules (trial.ts) gave its rules, within those it did not,
// and within those outside it, so that neither test shows up in the other's result.
import { createHash } from "node:crypto";
import { LOOKS, needed, verdict, type Verdict } from "./luck.ts";
import { BY_TYPE, type Reader, type Row, type Store } from "./store.ts";

/** Measures whose events name the task they belong to. The others belong to the land queue or to the planner, and no split of tasks can show them, so a lesson for one is not tested. */
export const PER_TASK: readonly string[] = ["failed-attempts", "red-checks", "sent-back", "review-problems", "review-returns", "false-alarms", "questions-to-owner", "held-changes", "screen-questions", "agent-minutes", "review-minutes"];
const OFF = "learn.off.split";
const taskOf = (ref: string): string => ref.split(/[#?]/)[0];
const average = (list: readonly number[]): number => list.reduce((n, x) => n + x, 0) / Math.max(1, list.length);

export type Joins = Readonly<{ task: string; attempt: string; first: boolean; resumed: boolean }>;
/** What a look at a test found: tasks on each side, and what one of them cost. */
export type Figures = Readonly<{ state: Verdict; each: number; with: number; without: number; /** The smallest fall that would most likely have been seen, as a share. Older ones have none. */ least?: number }>;
/** What each task cost since an event, by its id (learn.ts). */
export type PerTask = (measure: string, since: number) => ReadonlyMap<string, number>;

/** The tasks within which a split is even: those that a trial of rules gave its rules, those it did not and those outside it, and of each the quick ones apart. */
export function groupFor(store: Reader, task: string): string {
  const trial = store.one("select json_extract(data, '$.has') has from events where ref = ? and type = 'trial.entered' order by seq desc limit 1", task);
  return `${trial ? (trial.has === 1 ? "rules" : "no rules") : "no trial"}, ${store.one("select kind from tasks where id = ?", task)?.kind === "quick" ? "quick" : "planned"}`;
}

/** Whether the next task of a group gets what is tested. Of each two one does, and a coin of the test's own says which. With one coin for all, tests that began together would always go together, and could not be told apart. */
export const coin = (test: number | string, task: string, has: number, not: number): boolean => (has === not ? createHash("sha256").update(`${test}:${task}`).digest()[0] % 2 === 0 : has < not);

export class LessonTests {
  private readonly store: Store;
  private readonly perTask: PerTask;

  constructor(store: Store, perTask: PerTask) {
    this.store = store;
    this.perTask = perTask;
  }

  get on(): boolean {
    return this.store.setting(OFF) === null;
  }

  /** Off, every lesson in a test is told to every builder, as before there were tests, and none is judged. On again, each test starts over: tasks that were not to be told a lesson may have been told it meanwhile. */
  switch(on: boolean, by: string): void {
    if (on === this.on) return;
    this.store.tx(() => {
      this.store.set(OFF, on ? null : by);
      this.store.event("lesson.tests", "harness", { on, by });
      if (on) this.running().forEach((m) => this.begin(m));
    });
  }

  /** Whether tasks can be split for it. One for the planner is read by one session that plans them all. */
  splits(m: Row): boolean {
    return m.planner !== 1 && PER_TASK.includes(m.measure);
  }

  /** Starts a lesson's test. One that no split can show stays untested, and is told to whoever it is for. */
  begin(m: Row): void {
    if (!this.splits(m)) return;
    this.store.run("update memory set tested = 'on', figures = null where id = ?", m.id);
    this.store.event("lesson.testing", String(m.id));
  }

  /** At each start: lessons that were never tested, because they were judged on 20 tasks or an older Hamlet saved them, are tested now. */
  again(): void {
    this.store.tx(() => {
      this.store.run("update memory set planner = 1 where kind = 'lesson' and measure = 'plan-gaps' and planner = 0");
      this.store.all("select * from memory where state = 'active' and kind = 'lesson' and measure is not null and tested is null").forEach((m) => this.begin(m));
    });
  }

  running(): Row[] {
    return this.store.all("select * from memory where state = 'active' and tested = 'on' order by id");
  }

  /** The lessons in a test that a task is told, and those that are kept from it. A task keeps its side for good, and one that had begun before a test is not in it. */
  sides(joins: Joins | null): Readonly<{ told: readonly Row[]; kept: readonly number[] }> {
    const all = this.running();
    if (!this.on) return { told: all, kept: [] };
    if (joins === null) return { told: [], kept: all.map((m) => m.id) };
    const mine = this.store.one("select data from events where ref = ? and type = 'lesson.split'", joins.task);
    const split = mine ? JSON.parse(mine.data) : joins.first && !joins.resumed && joins.attempt.endsWith("#1") ? this.join(joins.task, all) : { with: [] };
    const told = all.filter((m) => split.with.includes(m.id));
    return { told, kept: all.filter((m) => !told.includes(m)).map((m) => m.id) };
  }

  private join(task: string, lessons: readonly Row[]): Readonly<{ with: number[]; without: number[] }> {
    const { store } = this;
    if (lessons.length === 0) return { with: [], without: [] };
    const group = groupFor(store, task);
    const before = store.all(`select data from events where ${BY_TYPE} and type = 'lesson.split' and json_extract(data, '$.group') = ?`, group).map((e) => JSON.parse(e.data));
    const has = lessons.filter(({ id }) => {
      const told = before.filter((b) => b.with.includes(id)).length, not = before.filter((b) => b.without.includes(id)).length;
      return coin(id, task, told, not);
    }).map((m) => m.id as number);
    const split = { with: has, without: lessons.map((m) => m.id as number).filter((id) => !has.includes(id)) };
    store.event("lesson.split", task, { group, ...split });
    return split;
  }

  /** What the finished tasks of a lesson cost on each side, in the order they finished. */
  private counts(m: Row, each: number): Readonly<{ was: number[]; now: number[] }> | null {
    const { told, not } = this.finished(m.id);
    if (told.length < each || not.length < each) return null;
    const cost = this.perTask(m.measure, this.since(m.id)), of = (tasks: readonly string[]): number[] => tasks.slice(0, each).map((t) => cost.get(t) ?? 0);
    return { was: of(not), now: of(told) };
  }

  private since(id: number): number {
    return this.store.one("select max(seq) s from events where ref = ? and type = 'lesson.testing'", String(id))!.s ?? 0;
  }

  /** The tasks of a test that have finished. */
  finished(id: number): Readonly<{ told: readonly string[]; not: readonly string[] }> {
    const since = this.since(id);
    const rows = this.store.all(`select s.ref, s.data, min(d.seq) done from events s join events d on d.ref = s.ref and d.type = 'task.done' and d.seq > s.seq where s.${BY_TYPE} and s.type = 'lesson.split' and s.seq > ? group by s.seq order by done`, since).map((r) => ({ task: r.ref as string, ...JSON.parse(r.data) }));
    return { told: rows.filter((r) => r.with.includes(id)).map((r) => r.task), not: rows.filter((r) => r.without.includes(id)).map((r) => r.task) };
  }

  /** Looks at every test that has its tasks, once at each size, and says what came of it. Only a clear difference keeps a lesson. */
  judge(): string[] {
    if (!this.on) return [];
    return this.running().flatMap((m) => {
      const last: Figures | null = m.figures === null ? null : JSON.parse(m.figures), each = LOOKS.find((n) => n > (last?.each ?? 0));
      const got = each === undefined ? null : this.counts(m, each);
      if (each === undefined || got === null) return [];
      const f: Figures = { state: verdict(got.was, got.now), each, with: average(got.now), without: average(got.was), least: needed(got.was, got.now) };
      const final = f.state !== "unsure" || each === LOOKS.at(-1), kept = f.state === "better";
      const numbers = `${m.measure}: ${f.with.toFixed(2)} a task in ${each} with it, ${f.without.toFixed(2)} in ${each} without`;
      const words = kept ? "Kept, it helps" : f.state === "worse" ? "Made it worse, so it is retired" : final ? `No difference that luck would not explain, so it is retired. ${f.least! > 0.99 ? "These tasks could not have shown any fall, since it happens too seldom" : `Only a fall of about ${Math.round(100 * f.least!)}% or more would most likely have been seen`}` : `Can't tell yet, so the test goes on to ${LOOKS.at(-1)} tasks a side`;
      this.store.tx(() => {
        this.store.run("update memory set figures = ?, tested = ? where id = ?", JSON.stringify(f), final ? f.state : "on", m.id);
        if (final) this.store.run("update memory set helped = ?, before = ?, after = ? where id = ?", kept ? 1 : 0, f.without, f.with, m.id);
        if (final && !kept) this.store.run("update memory set state = 'retired', why = ? where id = ?", `${f.state === "worse" ? "it made things worse" : "no clear difference"}: ${numbers}`, m.id);
        this.store.event("lesson.judged", String(m.id), f);
      });
      return [`- ${words}: "${m.text}" (${numbers})`];
    });
  }
}

export { taskOf };
