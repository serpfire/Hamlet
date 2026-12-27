// The line: what is looked at while changes wait to land. One that would clash with what goes ahead of it, or that breaks a quick
// test, goes back to its agent now and not an hour later. Nothing here lets anything land: a batch still runs all of its own checks.
import type { Checks } from "./checks.ts";
import { tail } from "./checks.ts";
import type { Engine } from "./engine.ts";
import { atFault } from "./fault.ts";
import { pathsOverlap } from "./plan.ts";
import type { Repo } from "./repo.ts";
import type { Row, Store } from "./store.ts";

/** The states of a batch that is not over. */
export const LIVE = "('building','checking','blaming','pushing','deploying','waiting','reverting')";
/** A failure that cannot be pinned to a few files is run again only when it takes less than this. */
const QUICK_MS = 60_000;
const list = (json: string): string[] => JSON.parse(json);
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Finished work a task builds on that is not in main yet, in the order it was made. `more` is work it is about to build on too. */
export function unlanded(store: Store, task: string, more: readonly string[] = []): Readonly<{ task: string; sha: string }>[] {
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    const needs = store.all("select needs from deps where task = ?", id).map((d) => d.needs as string);
    [...new Set([...needs, ...(id === task ? more : [])])].sort().forEach(visit);
    seen.add(id);
  };
  visit(task);
  return [...seen].filter((id) => id !== task).flatMap((id) => {
    const row = store.one("select c.sha, r.state from commits c left join cars r on r.task = c.task where c.task = ?", id);
    return row === undefined || row.state === "landed" ? [] : [{ task: id, sha: row.sha as string }];
  });
}

/** The changes a task waits for: what it builds on that has a change to land. Through one that has none, what that one builds on. */
export function needsOf(store: Store, task: string): string[] {
  return store.all(`with recursive up(n) as (select needs from deps where task = ? union select d.needs from up join deps d on d.task = up.n where not exists (select 1 from commits c where c.task = up.n))
    select n from up join commits c on c.task = n order by n`, task).map((r) => r.n as string);
}

type Clash = Readonly<{ task: string; sha: string; files: readonly string[]; beside: readonly string[] }>;
/** Those that wait, put on what goes ahead of them. `on` is what they were put on, and `head` that with all that fit. */
type Seen = Readonly<{ main: string; on: string; head: string; fits: readonly Readonly<{ task: string; sha: string }>[]; clashes: readonly Clash[] }>;
type Queue = Readonly<{
  waiting(aboard: readonly Row[]): Row[];
  narrowed(red: Readonly<{ command: string; output: string }>, files: readonly string[]): Readonly<{ command: string; test: string | null }>[];
  eject(task: string, why: string, main: string): void;
}>;

export class Line {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly repo: Repo;
  private readonly checks: Checks;
  private readonly queue: Queue;

  constructor(engine: Engine, repo: Repo, checks: Checks, queue: Queue) {
    this.engine = engine;
    this.store = engine.store;
    this.repo = repo;
    this.checks = checks;
    this.queue = queue;
  }

  /** What the line stands behind: the batch that is being tested, or main. Null while that is not settled, as when a batch is being
      put together, searched for who broke it, or taken back out. The queue wakes this again once it is. */
  private ahead(): Readonly<{ head: string | null; aboard: Row[]; mark: string }> | null {
    const batch = this.store.one(`select * from batches where state in ${LIVE}`);
    if (!batch || batch.state === "deploying") return { head: null, aboard: [], mark: String(this.store.one("select max(seq) seq from events where type = 'car.landed'")?.seq ?? "") };
    if (!["checking", "pushing"].includes(batch.state) || batch.head === null) return null;
    return { head: batch.head, aboard: this.store.all("select * from cars where batch = ? and state = 'batched' order by rowid", batch.id), mark: batch.head };
  }

  /** Looks again when the line, or what it stands behind, is not what was last looked at. Call inside a transaction. */
  wake(): void {
    // One it was only made to follow here, and that will not land after all, is waited for no more. A plan's own order stands.
    this.store.run(`delete from deps where exists (select 1 from events e, json_each(e.data, '$.beside') b where e.ref = deps.task and e.type = 'line.clashed' and b.value = deps.needs)
      and (exists (select 1 from tasks t where t.id = deps.needs and t.state = 'dropped') or exists (select 1 from cars c where c.task = deps.needs and c.state = 'removed'))`);
    const ahead = this.ahead();
    if (ahead === null) return;
    const cars = this.queue.waiting(ahead.aboard);
    if (cars.length === 0) return;
    const now = JSON.stringify([ahead.mark, ...cars.map((c) => c.sha)]);
    if (this.store.setting("line.seen") === now) return;
    this.store.set("line.seen", now);
    if (!this.store.one("select 1 from effects where kind = 'line' and state = 'pending'")) this.add("line");
  }

  private add(kind: "line" | "early"): void {
    const n = this.store.one("select count(*) n from effects where kind = ?", kind)!.n + 1;
    this.engine.effect(`${kind}:${n}`, kind, "queue");
  }

  private async look(): Promise<Seen | null> {
    const ahead = this.ahead();
    if (ahead === null) return null;
    const main = await this.repo.upstreamNow(), on = ahead.head ?? main;
    const cars = this.queue.waiting(ahead.aboard);
    let head = on;
    const fits: Row[] = [], clashes: Clash[] = [], out = new Set<string>();
    for (const car of cars) {
      if (needsOf(this.store, car.task).some((n) => out.has(n))) {
        out.add(car.task);
        continue;
      }
      const put = await this.repo.onto(head, car.sha);
      if ("head" in put) {
        head = put.head;
        fits.push(car);
        continue;
      }
      out.add(car.task);
      const clash = await this.clash(main, car, put.files, [...ahead.aboard, ...fits]);
      if (clash) clashes.push(clash);
      else this.store.event("line.left", car.task, { files: put.files });
    }
    return { main, on, head, fits: fits.map((c) => ({ task: c.task, sha: c.sha })), clashes };
  }

  /** Whom a change clashes with, when its worktree can be made with those in it. Null leaves it to the batch, which finds it as before. */
  private async clash(main: string, car: Row, files: readonly string[], before: readonly Row[]): Promise<Clash | null> {
    const paths = (task: string): string[] => list(this.store.one("select paths from commits where task = ?", task)?.paths ?? "[]");
    const own = unlanded(this.store, car.task).map((n) => n.task);
    // Never one that builds on this very change: each would wait for the other for ever.
    const beside = before.map((c) => c.task as string).filter((t) => !own.includes(t) && !this.buildsOn(t, car.task) && paths(t).some((p) => files.some((f) => pathsOverlap(p, f))));
    let on = main;
    for (const need of unlanded(this.store, car.task, beside)) {
      const put = await this.repo.onto(on, need.sha);
      if (!("head" in put)) return null;
      on = put.head;
    }
    const mine = await this.repo.onto(on, car.sha);
    return "files" in mine ? { task: car.task, sha: car.sha, files: mine.files, beside } : null;
  }

  private buildsOn(task: string, other: string): boolean {
    return this.store.one("with recursive up(n) as (select needs from deps where task = ? union select needs from deps join up on task = n) select 1 from up where n = ?", task, other) !== undefined;
  }

  private still(task: string, sha: string): boolean {
    return this.store.one("select 1 from cars where task = ? and sha = ? and state = 'queued'", task, sha) !== undefined;
  }

  /** Puts the waiting changes on what goes ahead of them, and sends back each that clashes, with what it clashes with in its worktree. */
  async fit(effect: Row, signal: AbortSignal): Promise<void> {
    let seen: Seen | null = null, trouble: string | null = null;
    try {
      seen = await this.look();
    } catch (error) {
      trouble = words(error);
    }
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(effect.key, () => {
      if (trouble !== null) this.store.event("line.trouble", "queue", { why: trouble.slice(0, 500) });
      seen?.clashes.forEach((c) => this.sendBack(c, seen!.main));
      this.wakeEarly();
    }, trouble === null ? "ok" : "failed");
  }

  /** It is no fault of its work, so it is not counted against it. */
  private sendBack({ task, sha, files, beside }: Clash, main: string): void {
    // Any of this may have moved while git looked.
    if (!this.still(task, sha) || beside.some((b) => this.buildsOn(b, task) || !this.store.one("select 1 from cars where task = ? and state in ('queued','batched','landed')", b))) return;
    beside.forEach((b) => this.store.run("insert or ignore into deps (task, needs) values (?, ?)", task, b));
    const why = `${beside.length > 0 ? `It clashes with ${beside.join(" and ")}, which ${beside.length === 1 ? "lands" : "land"} before it` : "It no longer fits on main"}: these files conflict: ${files.join(", ")}. Your worktree is now on current main${beside.length > 0 ? " with that work in it" : ""} and your change on top, and the conflicts are marked in those files. Settle each one, keeping what both sides meant.`;
    atFault(this.store, task, main, why);
    this.store.run("update cars set state = 'ejected', batch = null, note = ? where task = ?", why.slice(0, 4000), task);
    this.store.run("update commits set base = '' where task = ?", task);
    this.store.event("line.clashed", task, { files, beside });
    this.engine.sendBack(task, why, "a clash in the line");
  }

  // ---- Quick tests on a second machine ----

  private untested(cars: readonly Readonly<{ task: string; sha: string }>[]): Readonly<{ task: string; sha: string }>[] {
    return cars.filter((c) => this.store.setting(`early.${c.task}`) !== c.sha);
  }

  /** One round at a time, for all that wait: a round costs the same for one change as for twenty. */
  private wakeEarly(): void {
    if (this.repo.project.early.length === 0 || this.store.one("select 1 from effects where kind = 'early' and state in ('pending','started')")) return;
    const ahead = this.ahead();
    if (ahead !== null && this.untested(this.queue.waiting(ahead.aboard) as { task: string; sha: string }[]).length > 0) this.add("early");
  }

  async early(effect: Row, signal: AbortSignal): Promise<void> {
    let tested: Readonly<{ task: string; sha: string }>[] = [], guilty: Readonly<{ task: string; sha: string; why: string }>[] = [], trouble: string | null = null, seenMain = "";
    try {
      const seen = await this.look();
      seenMain = seen?.main ?? "";
      const fresh = seen === null ? [] : this.untested(seen.fits);
      const found = seen === null || fresh.length === 0 ? null : await this.round(seen, fresh, signal);
      if (found) (tested = fresh, guilty = found);
    } catch (error) {
      trouble = words(error);
    }
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(effect.key, () => {
      if (trouble !== null) this.store.event("line.trouble", "queue", { why: trouble.slice(0, 500) });
      tested.forEach((c) => this.store.set(`early.${c.task}`, c.sha));
      if (tested.length > 0) this.store.event("line.tested", "queue", { cars: tested.map((c) => c.task), guilty: guilty.map((g) => g.task) });
      // One that rides already is left there: its batch finds the same.
      guilty.filter((g) => this.still(g.task, g.sha)).forEach((g) => this.queue.eject(g.task, `A quick test of it on what lands before it is red:\n${g.why}`, seenMain));
      // With no answer it waits for the line to change, or it would ask a machine that is away for ever.
      if (tested.length > 0) this.wakeEarly();
    }, trouble === null ? "ok" : "failed");
  }

  /** The quick checks on all that wait at once. A red one is run again, then on what they stand behind, then on each new change by
      itself, so a flaky test, one that was red already and two that fail only together send nobody back. Null when it could not be run. */
  private async round(seen: Seen, fresh: readonly Readonly<{ task: string; sha: string }>[], signal: AbortSignal): Promise<Readonly<{ task: string; sha: string; why: string }>[] | null> {
    const { store, repo, checks } = this;
    const changed = fresh.flatMap((c) => list(store.one("select paths from commits where task = ?", c.task)?.paths ?? "[]"));
    const guilty = new Map<string, Readonly<{ task: string; sha: string; why: string }>>();
    for (const { run, width } of repo.project.early.filter((c) => c.paths.some((p) => changed.some((f) => pathsOverlap(p, f))))) {
      const whole = await checks.away(seen.head, run, signal, width);
      if (whole === null) return null;
      if (whole.ok) continue;
      const files = await repo.list(seen.head), before = await repo.list(seen.on);
      const few = this.queue.narrowed(whole, files);
      if (few.some((f) => f.command === run) && whole.ms > QUICK_MS) {
        store.event("line.unclear", run, { output: tail(whole.output, 20).slice(0, 2000) });
        continue;
      }
      for (const { command, test } of few) {
        const its = command === run ? width : undefined, again = await checks.away(seen.head, command, signal, its);
        if (again === null) return null;
        if (again.ok) continue;
        // A test file that is not there yet cannot be red there.
        const was = test !== null && !before.includes(test) ? null : await checks.away(seen.on, command, signal, its);
        if (was !== null && !was.ok) continue;
        for (const car of fresh) {
          const needs = unlanded(store, car.task).filter((n) => seen.fits.some((f) => f.task === n.task));
          if (guilty.has(car.task) || needs.some((n) => guilty.has(n.task))) continue;
          const head = await this.alone(seen.on, [...needs, car]);
          if (head === null || (test !== null && !(await repo.list(head)).includes(test))) continue;
          const mine = await checks.away(head, command, signal, its);
          if (mine === null) return null;
          if (!mine.ok) guilty.set(car.task, { ...car, why: `$ ${command}\n${tail(mine.output)}` });
        }
      }
    }
    return [...guilty.values()];
  }

  private async alone(on: string, cars: readonly Readonly<{ sha: string }>[]): Promise<string | null> {
    let head = on;
    for (const { sha } of cars) {
      const put = await this.repo.onto(head, sha);
      if (!("head" in put)) return null;
      head = put.head;
    }
    return head;
  }
}
