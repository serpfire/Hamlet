// The land queue: a state machine saved at every move. One bad change is taken out and sent back; the rest carry on.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inCore, said, type Flag } from "./asks.ts";
import { Blame, isTest, meant, namedIn, recorder, type Rider, type Tests, type Verdict } from "./blame.ts";
import { NoVerdict, tail, type Checked, type Checks } from "./checks.ts";
import { inFocus, Refused, type Attention, type Engine } from "./engine.ts";
import { run } from "./exec.ts";
import { atFault, cleared, faultOf, mayGoAgain } from "./fault.ts";
import { aloneCommand, countedOf, failedFiles, failedSteps, MOST, namedFailed, tellsOfTests, wrappersOf } from "./flaky.ts";
import { LIVE, Line, needsOf } from "./line.ts";
import { searchMany } from "./many.ts";
import { countPass, isOver, lift, mayPass, pauseBy, pauseOf, STOPS, stopped } from "./pause.ts";
import { powerOn, type Power } from "./powers.ts";
import { isNever, NEVER_LANDS, neverKey, pathsOverlap } from "./plan.ts";
import { commandWords, type LandCheck, type Project } from "./project.ts";
import { testCommand } from "./proofs.ts";
import { Red, redOnMain } from "./red.ts";
import { LISTS_MARK, type Repo } from "./repo.ts";
import type { Row, Store } from "./store.ts";
import { asSwitched } from "./switches.ts";
import { slowWords } from "./times.ts";
import { Turn } from "./turns.ts";
import { Unused } from "./unused.ts";
import { lastOf, stoppedBy, stopper, type How } from "./stuck.ts";
import { workPaused } from "./tuning.ts";
import { clock } from "./wakes.ts";
import { named, ownersWord } from "./who.ts";
import { fill, forecast, type Forecast, type Needs } from "./when.ts";

/** A batch fails for a list that could not be written, and for no change in it. */
class Unlisted extends Error {}
const TRIES = 3;
const EJECTS = 3;
/** How many of the changes' own checks are run at once, beside the suites. */
const OWN = 3;
/** The states of a batch that is still being tested: nothing of it has left this machine. */
const TESTED = "('building','checking','blaming')";
const list = (json: string): string[] => JSON.parse(json);

/** A finished task with no change of its own. `on` is the work it gave way to that was not live yet, and `sha` the change it had before. */
type Nothing = Readonly<{ on: readonly string[]; sha: string | null; paths: string }>;

/** A change in one of these is finished with, unless somebody begins on it anew. */
const OVER: readonly string[] = ["landed", "removed", "reverted"];

/** One change to come out of the live app, with those built on it in `out`, the newest first. `after` is what becomes of it, and `by` who
    wants it: the owner where an older version kept no name. */
/** `powers` are those the orchestrator does it on, when it does it by itself. */
type Undo = Readonly<{ task: string; out: readonly string[]; why: string; after: "fix" | "leave"; by?: string; powers?: readonly Power[] }>;
export type UndoLook = Readonly<{ also: string[]; fits: boolean; database: boolean; later: string[] }>;

export class Queue {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly repo: Repo;
  private readonly checks: Checks;
  private readonly project: Project;
  private readonly blames: Blame;
  private readonly turn: Turn;
  /** Warns of tests whose code nothing uses. */
  readonly unused: Unused;
  /** What main itself fails. */
  readonly red: Red;
  /** What is looked at while changes wait. */
  readonly line: Line;
  /** How often a remote that does not answer is asked again. */
  pollMs = 30_000;

  constructor(engine: Engine, repo: Repo, checks: Checks) {
    this.engine = engine;
    this.store = engine.store;
    this.repo = repo;
    this.checks = checks;
    this.project = repo.project;
    this.blames = new Blame(repo, checks);
    this.unused = new Unused(engine, repo, checks);
    this.red = new Red(engine, repo, checks);
    this.turn = new Turn(repo.project.turn ?? null);
    this.line = new Line(engine, repo, checks, { waiting: (aboard) => this.ready(aboard, true), narrowed: (red, files) => this.narrowed(red, files), eject: (task, why, main) => this.eject(task, why, main) });
  }

  // ---- What joins, and what goes next. Always inside a transaction. ----

  /** What a finished change does that is the owner's and that nobody has settled for this very change: the owner on its card, in words
     or by saying beforehand that it may land whole (see takeCommit), or the orchestrator with a second reader (see
     rulings.ts). It is asked of the change itself each time, so nothing done to its place in line can lose the answer. A
     change that was never read for what it does, or a project with no way to, is held for each guarded path. */
  flags(task: string): Flag[] {
    const commit = this.store.one("select sha, paths, asks, print, core from commits where task = ?", task), car = this.store.one("select approved, sha from cars where task = ?", task);
    if (commit === undefined || (car?.approved && car.sha === commit.sha) || this.store.setting(`said.${task}`) === commit.sha) return [];
    const { paths } = this.engine.rules.oneWay;
    const all: Flag[] = commit.asks === null ? list(commit.paths).filter((f) => paths.some((p) => pathsOverlap(f, p))).map((path) => ({ part: "guarded", path, why: "it is a file you asked to approve changes to", clear: false })) : JSON.parse(commit.asks);
    const print = commit.print ?? commit.sha, settled = this.store.all("select part, path, print from yeses where task = ? and (print = ? or core = ?)", task, print, commit.core);
    return all.filter((f) => !settled.some((s) => s.part === f.part && s.path === f.path && (s.print === print || inCore(f))));
  }

  needsOwner(task: string): boolean {
    return this.flags(task).length > 0;
  }

  /** Keeps who settled what a change does, for exactly this change. Call inside a transaction. */
  settleFlags(task: string, by: string, words: string): void {
    const { print, core } = this.store.one("select coalesce(print, sha) print, core from commits where task = ?", task)!;
    this.flags(task).forEach((f) => this.store.run("insert or replace into yeses (task, part, path, print, by, words, at, core) values (?, ?, ?, ?, ?, ?, ?, ?)", task, f.part, f.path, print, by, words, this.store.now(), core));
  }

  /** Called when a change is held for what it does. Set by the service, which has the orchestrator settle it or put it to the owner. */
  onHeld: (task: string) => void = () => {};

  /** A finished task's commit joins the queue. One that does something only the owner decides is held until that is settled. */
  join(task: string, nothing = false): void {
    cleared(this.store, task);
    if (nothing) return this.giveWay(task);
    this.store.set(`nothing.${task}`, null);
    const commit = this.store.one("select * from commits where task = ?", task);
    if (!commit) return;
    const never = this.store.setting(neverKey(task));
    if (never !== null) {
      this.store.run("insert into cars (task, sha, state, note, small) values (?, ?, 'removed', ?, ?) on conflict do update set small = excluded.small, sha = excluded.sha, state = 'removed', note = excluded.note, batch = null, approved = 0", task, commit.sha, neverNote(never), commit.small);
      this.store.event("car.never", task, { sha: commit.sha, why: never });
      return this.next();
    }
    const oneWay = this.needsOwner(task);
    this.store.run(`insert into cars (task, sha, state, note, small) values (?, ?, ?, ?, ?)
      on conflict do update set small = excluded.small, sha = excluded.sha, state = excluded.state, note = excluded.note, batch = null, approved = 0`,
      task, commit.sha, oneWay ? "held" : "queued", oneWay ? said(this.flags(task)) : "", commit.small);
    this.store.event("car.joined", task, { sha: commit.sha, held: oneWay });
    // Kept, since nobody is asked: a yes to an earlier version lets this one go, and all that differs is in test files.
    if (!oneWay && this.store.one("select 1 from yeses y where task = ?1 and core = ?2 and print != ?3 and not exists (select 1 from yeses e where e.task = ?1 and e.print = ?3)", task, commit.core, commit.print ?? commit.sha)) this.store.event("yes.kept", task, { sha: commit.sha });
    if (oneWay) this.onHeld(task);
    this.next();
  }

  /** A task that ended with nothing to land has no place in line. The change it had before is taken away, or that would go back in
      line, clash again and be sent back for ever. One that was live already still is. */
  private giveWay(task: string): void {
    const was = this.store.setting(`was.${task}`);
    if (was !== null) {
      const { batch, landed } = JSON.parse(was);
      this.store.run("update cars set state = 'landed', batch = ?, landed = ?, note = '' where task = ?", batch, landed, task);
      this.store.event("car.live", task, { batch: null, nothing: true });
      return this.next();
    }
    const old = this.store.one("select sha, paths from commits where task = ?", task);
    const on = this.store.all("with recursive up(n) as (select needs from deps where task = ? union select needs from deps join up on task = n) select n from up order by n", task).map((r) => r.n as string).filter((n) => this.fate(n) !== "live");
    this.store.run("delete from commits where task = ?", task);
    this.store.run("update cars set state = 'removed', batch = null, note = ? where task = ?", `it has nothing of its own left to land${on.length > 0 ? `: its work is in ${on.join(" and ")}` : ""}`, task);
    this.store.set(`nothing.${task}`, JSON.stringify({ on, sha: old?.sha ?? null, paths: old?.paths ?? "[]" } satisfies Nothing));
    this.next();
  }

  /** What becomes of work that another task gave way to: it is live, it may still land, or it will not unless someone acts. */
  private fate(task: string): "live" | "waits" | "gone" {
    if (this.store.one("select 1 from tasks where id = ? and state = 'dropped'", task)) return "gone";
    if (this.store.setting(`nothing.${task}`) !== null) return "waits";
    const car = this.store.one("select c.state, c.batch, b.state moving from cars c left join batches b on b.id = c.batch where c.task = ?", task);
    if (car?.state === "landed") return car.batch === null || (car.moving === "done" && !this.waiting.includes(car.batch)) ? "live" : "waits";
    if (car?.state === "reverted") return "gone";
    if (car !== undefined && car.state !== "removed") return "waits";
    // With no change kept for it, it ended with nothing as well, and what that waited for is live.
    if (this.store.one("select 1 from commits where task = ?", task)) return car === undefined ? "waits" : "gone";
    return this.store.one("select 1 from tasks where id = ? and state = 'done'", task) ? "live" : "waits";
  }

  private gaveWay(): Readonly<{ task: string; on: readonly string[] }>[] {
    return this.store.all("select s.key, s.value from settings s join tasks t on t.id = substr(s.key, 9) where s.key >= 'nothing.' and s.key < 'nothing/' and t.state = 'done' order by s.key").map((s) => ({ task: s.key.slice(8), on: (JSON.parse(s.value) as Nothing).on }));
  }

  /** Tells that a task with no change of its own is live, once all it gave way to is. One such may wait for another. */
  private tellLive(): void {
    for (let more = true; more; ) {
      const now = this.gaveWay().filter((g) => g.on.every((n) => this.fate(n) === "live"));
      now.forEach(({ task }) => (this.store.set(`nothing.${task}`, null), this.store.event("car.live", task, { batch: null, nothing: true })));
      more = now.length > 0;
    }
  }

  get paused(): string | null {
    return this.store.setting("queue.paused");
  }

  /** The queued cars that may ride now: each only once what it builds on has landed or rides ahead of it. Small ones
      go first and ride only with each other, so none ever waits behind a large change's checks. `aboard` ride already. With `all`,
      every one that could ride after those, however many batches that takes. */
  private ready(aboard: readonly Row[] = [], all = false): Row[] {
    const { cars, needs, landed } = this.inLine();
    const ride = aboard.length > 0 ? this.store.one("select small from batches where id = ?", aboard[0].batch)?.small : undefined;
    return fill(cars, needs, landed, all ? Infinity : this.project.batch, aboard.map((c) => c.task), all ? null : ride);
  }

  /** The queued cars in the order they go, small ones first, with what each builds on, and apart from them those the focus holds back. */
  private inLine(): Readonly<{ cars: Row[]; far: Row[]; needs: Needs; landed: ReadonlySet<string> }> {
    // Alone is quicker only for a change that waits for no long check. The rest gain nothing by it, and hold up all behind them.
    const long = this.project.landChecks.filter((c) => c.long && !c.slow);
    const quick = (car: Row): number => (car.small === 1 && !list(this.store.one("select paths from commits where task = ?", car.task)?.paths ?? "[]").some((f) => long.some((c) => c.paths.some((p) => pathsOverlap(p, f)))) ? 1 : 0);
    const queued = this.store.all("select * from cars where state = 'queued' order by rank desc, rowid").map((c) => ({ ...c, small: quick(c) }) as Row).sort((a, b) => b.small - a.small);
    const { focus } = this.engine, near = (c: Row): boolean => focus === null || inFocus(c.task, focus);
    return { cars: queued.filter(near), far: queued.filter((c) => !near(c)), needs: new Map(queued.map((c) => [c.task as string, needsOf(this.store, c.task)])), landed: new Set(this.store.all("select task from cars where state = 'landed'").map((c) => c.task as string)) };
  }

  /** Which batch every change in line goes in, and roughly when that is live. No times while the queue or the deploys stand still. */
  forecast(): Forecast {
    return forecast(this.store, this.project.batch, this.inLine(), this.paused !== null || this.frozen !== null);
  }

  next(): void {
    this.tellLive();
    this.giveKept();
    this.start();
    this.line.wake();
  }

  private start(): void {
    if (this.store.one(`select 1 from batches where state in ${LIVE}`)) return;
    // What the owner wants out goes before anything else, also while the queue is paused.
    const [undo, ...later] = this.undos;
    if (undo) {
      this.store.set("undos", later.length > 0 ? JSON.stringify(later) : null);
      const cars = this.liveOn(undo.task), out = cars.map((c) => c.task as string);
      if (!out.includes(undo.task)) return this.start();
      const no = undo.by === "orchestrator" ? this.notAlone(undo.task, undo.powers ?? ["undo-live"]) : null;
      if (no !== null) return (this.dropUndo(undo.task, no), this.start());
      if (this.altersDatabase(cars)) return (this.askUndo(undo.task, undo.why, true, out, undo.by), this.start());
      const id = this.store.one("insert into batches (cars, state, out) values ('[]', 'reverting', ?) returning id", JSON.stringify(out))!.id;
      this.store.set(`undo.${id}`, JSON.stringify({ ...undo, out }));
      return this.step(id, "reverting", undo.why);
    }
    if (this.paused !== null) return;
    const bad = this.store.one("select * from batches where bad is not null and state = 'done' and head is not null order by id desc limit 1");
    if (bad) {
      this.store.run("update batches set bad = null where id = ?", bad.id);
      return this.step(bad.id, "reverting", bad.bad);
    }
    const cars = this.ready();
    if (cars.length === 0) return;
    const id = this.store.one("insert into batches (cars, small, state) values (?, ?, 'building') returning id", JSON.stringify(cars.map((c) => c.task)), cars[0].small)!.id;
    this.seat(id, cars);
    this.store.event("batch.started", String(id), { cars: cars.map((c) => c.task) });
    this.step(id, "building");
  }

  private seat(batch: number, cars: readonly Row[]): void {
    cars.forEach((c) => {
      this.store.run("update cars set state = 'batched', batch = ? where task = ?", batch, c.task);
      this.store.run("insert or ignore into riding (batch, task) values (?, ?)", String(batch), c.task);
      this.store.event("car.riding", c.task, { batch });
    });
  }

  /** Cars that joined the line while this batch waited for its turn ride with it, not an hour later in one of their own. */
  private board(batch: number): void {
    this.store.tx(() => {
      if (this.store.one("select state from batches where id = ?", batch)?.state !== "building") return;
      const more = this.ready(this.store.all("select * from cars where batch = ? and state = 'batched' order by rowid", batch));
      if (more.length === 0) return;
      this.seat(batch, more);
      this.store.run("update batches set cars = ? where id = ?", JSON.stringify(this.riders(batch)), batch);
      this.store.event("batch.boarded", String(batch), { cars: more.map((c) => c.task) });
    });
  }

  private step(batch: number, state: string, note = ""): void {
    const n = this.store.one("select count(*) n from effects where kind = 'land' and ref = ?", String(batch))!.n + 1;
    this.store.run("update batches set state = ?, note = ? where id = ?", state, note, batch);
    this.store.event("batch.moved", String(batch), { state, note });
    this.engine.effect(`batch:${batch}:${n}:${state}`, "land", String(batch), { state });
    if (state === "checking") this.line.wake();
  }

  /** A batch that landed while deploys are frozen is live only once what it owes has gone out. */
  private end(batch: number, state: string, note = "", waits = false): void {
    this.turn.give();
    this.store.run("update batches set state = ?, note = ? where id = ?", state, note, batch);
    this.store.event("batch.ended", String(batch), { state, note });
    if (waits) this.store.set("deploy.waiting", JSON.stringify([...this.waiting, batch]));
    else if (state === "done") {
      const out = this.frozen === null ? [...this.waiting, batch] : [batch];
      if (this.frozen === null) this.store.set("deploy.waiting", null);
      out.forEach((id) => this.store.all("select task from cars where batch = ? and state = 'landed'", id).forEach((c) => this.store.event("car.live", c.task, { batch: id })));
    }
    this.next();
  }

  private riders(batch: number): string[] {
    return this.store.all("select task from cars where batch = ? and state = 'batched' order by rowid", batch).map((c) => c.task);
  }

  /** Takes a car out and sends its work back with the evidence. After too many times it waits for someone. */
  /** `main` is the main it was found at fault on. With null it goes back in line only once it was changed. */
  private eject(task: string, why: string, main: string | null, rolledBack = false): void {
    atFault(this.store, task, main, why);
    const n = this.store.one("update cars set state = 'ejected', batch = null, ejects = ejects + 1, note = ? where task = ? returning ejects", why.slice(0, 4000), task)!.ejects;
    // An empty base has the worker's tree remade on current main, with its change on top, before its next turn.
    this.store.run("update commits set base = '' where task = ?", task);
    this.store.event("car.ejected", task, { why: why.slice(0, 500), times: n });
    if (n <= EJECTS) this.engine.sendBack(task, why, rolledBack ? "a rollback" : null);
  }

  // ---- Carrying out a move. Each may run twice after a crash, and must end the same. ----

  /** Records a move's result once, with what it leads to, in one step. */
  private done(effect: Row, apply: (batch: Row) => void, outcome: string): void {
    this.engine.finish(effect.key, () => apply(this.store.one("select * from batches where id = ?", Number(effect.ref))!), outcome);
  }

  async carry(effect: Row, signal: AbortSignal): Promise<void> {
    const batch = this.store.one("select * from batches where id = ?", Number(effect.ref))!;
    const { state } = JSON.parse(effect.data);
    const moves: Record<string, () => Promise<(b: Row) => void>> = {
      building: () => this.build(batch, signal), checking: () => this.check(batch, signal), blaming: () => this.blame(batch, signal), pushing: () => this.push(batch),
      deploying: () => this.deploy(batch, signal), waiting: () => this.wait(batch, signal), reverting: () => this.revert(batch, signal),
    };
    let apply: (b: Row) => void;
    let outcome = "ok";
    try {
      // Once pushed, a batch goes on without waiting for a turn: what is live must not hang on another queue.
      if (["building", "checking", "blaming"].includes(state) && !this.turn.ours) {
        this.store.run("update batches set note = 'waiting for its turn to land' where id = ? and note = ''", batch.id);
        await this.turn.take(signal);
        this.store.run("update batches set note = '' where id = ? and note = 'waiting for its turn to land'", batch.id);
        if (state === "building") this.board(batch.id);
      }
      apply = await moves[state]();
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      outcome = "failed";
      // A remote that does not answer is nobody's fault and needs nobody: the batch waits for it and goes on.
      apply = (await this.repo.reachable()) ? (b) => this.trouble(b, state, why, error instanceof NoVerdict && error.passes) : (b) => this.step(b.id, "waiting", state);
    }
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.done(effect, apply, outcome);
  }

  /** The machine or the network failed, not the code: no car is blamed. Tried again, then the queue pauses with the reason. */
  private trouble(batch: Row, state: string, why: string, cut = false): void {
    const tries = this.store.one("update batches set tries = tries + 1 where id = ? returning tries", batch.id)!.tries;
    this.store.event("batch.trouble", String(batch.id), { state, why: why.slice(0, 500), tries });
    if (tries < TRIES) return this.step(batch.id, state, `trying again after: ${tail(why, 3)}`);
    stopped(this.store, state, `${state} batch ${batch.id}: ${tail(why, 10)}`, why, cut);
    this.store.event("queue.paused", "queue", { why: why.slice(0, 500) });
    // Before the push nothing has left this machine, so the cars go back in line. After it, resume picks the move up again.
    if (!["building", "checking", "blaming", "pushing"].includes(state)) {
      this.turn.give();
      this.store.run("update batches set state = 'failed', note = ? where id = ?", `${state}: ${tail(why, 10)}`, batch.id);
      return;
    }
    this.riders(batch.id).forEach((t) => this.backInLine(t));
    this.end(batch.id, "failed", `${state}: ${tail(why, 10)}`);
  }

  private async wait(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    while (!signal.aborted && !(await this.repo.reachable())) await new Promise((r) => setTimeout(r, this.pollMs));
    return (b) => (signal.aborted ? this.step(b.id, "waiting", b.note) : this.step(b.id, b.note, "the remote answers again"));
  }

  private async build(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    const cars = this.asRiders(this.riders(batch.id)).map(({ task, needs }) => ({ task, needs, sha: this.store.one("select sha from cars where task = ?", task)!.sha as string }));
    const built = await this.repo.build(batch.id, cars), landed = Object.keys(built.landed);
    const wrote = landed.length === 0 ? { head: null, files: [], failed: [] } : await this.checks.lists.commit(this.repo.batchTree(batch.id), this.changedBy(landed), `The lists that are made from the code, written for batch ${batch.id}\n\n${LISTS_MARK}: batch ${batch.id}`, signal);
    if (wrote.head !== null) await this.repo.headOf(batch.id, wrote.head);
    return (b) => {
      this.wrote(b.id, wrote.files);
      this.store.set(`unlisted.${b.id}`, wrote.failed.length === 0 ? null : wrote.failed.join("\n"));
      built.conflicts.forEach((c) => this.eject(c.task, `It no longer fits on main: these files conflict: ${c.files.join(", ")}. Your worktree is now on current main with your change on top, and the conflicts are marked in those files. Settle each one, keeping what both sides meant.`, built.base));
      // What builds on one of those keeps its place and rides once that has landed.
      built.waits.forEach((t) => this.store.run("update cars set state = 'queued', batch = null where task = ?", t));
      Object.entries(built.landed).forEach(([task, sha]) => this.store.run("update cars set landed = ? where task = ? and state = 'batched'", sha, task));
      this.store.run("update batches set base = ?, head = ? where id = ?", built.base, wrote.head ?? built.head, b.id);
      if (this.riders(b.id).length === 0) this.end(b.id, "done", "every change in it conflicted");
      else this.step(b.id, "checking");
    };
  }

  private commands(batch: Row): string[] {
    const own = this.riders(batch.id).flatMap((t) => list(this.store.one("select checks from tasks where id = ?", t)!.checks));
    return [...new Set([...this.landChecks(batch).filter((c) => !(batch.small && c.slow)).map((c) => c.run), ...own])];
  }

  private changed(batch: Row): string[] {
    // What the harness wrote for it counts too: a table of the API's routes that a page reads has to be deployed with that page.
    return [...this.changedBy([...list(batch.cars), ...(isUndo(batch) ? list(batch.out) : [])]), ...list(this.store.setting(`lists.${batch.id}`) ?? "[]")];
  }

  private changedBy(tasks: readonly string[]): string[] {
    return tasks.flatMap((t) => list(this.store.one("select paths from commits where task = ?", t)?.paths ?? "[]"));
  }

  /** Writes the lists for what is left once something comes back out of main. That never waits for a list: what is live is bad, and an old
      list is told of at once. Those of the next batch that touches it are written anew. */
  private async relist(batch: number, path: string, changed: readonly string[], signal: AbortSignal): Promise<readonly string[]> {
    const { files, failed } = await this.checks.lists.write(path, changed, signal, true);
    if (failed.length > 0) this.store.event("lists.old", String(batch), { why: failed.join("\n") });
    return files;
  }

  /** The lists that a commit on main changed, read from the commit: after a restart nothing else knows. */
  private async listsIn(sha: string): Promise<string[]> {
    const lists = this.checks.lists.files;
    return lists.length === 0 ? [] : (await this.repo.diff(`${sha}^`, sha)).map((f) => f.path).filter((f) => lists.includes(f));
  }

  /** The files the harness wrote for a batch, kept beside it. */
  private wrote(batch: number, files: readonly string[]): void {
    this.store.set(`lists.${batch}`, files.length === 0 ? null : JSON.stringify(files));
    if (files.length > 0) this.store.event("lists.written", String(batch), { files });
  }

  /** The project's checks that this batch's changed paths call for. */
  private landChecks(batch: Row): readonly LandCheck[] {
    const changed = this.changed(batch);
    return this.project.landChecks.filter((c) => c.paths.some((p) => changed.some((f) => pathsOverlap(p, f)))).map((c) => asSwitched(this.store, c));
  }

  /** The slow checks a small batch landed ahead of, run on what is in main now. Red ones it brought in take it back out. */
  async prove(effect: Row, signal: AbortSignal): Promise<void> {
    const batch = this.store.one("select * from batches where id = ?", Number(effect.ref))!;
    // Nothing was tested before an undo went live, so all of its checks run now.
    const undo = isUndo(batch), due = this.landChecks(batch).filter((c) => undo || c.slow), slow = due.map((c) => c.run);
    // Two halves of one suite go side by side here too, or the proof of an undo would take longer than with one run.
    const halves = undo ? due.filter((c) => c.long).map((c) => c.run) : [];
    let bad: string | null = null;
    let verdict: Verdict | null = null;
    let trouble: string | null = null;
    let broke: string | null = null;
    const cars = this.store.all("select task from cars where batch = ? and state = 'landed' order by rowid", batch.id).map((c) => c.task as string);
    const path = await this.repo.at(`prove-${batch.id}`, batch.head);
    try {
      // What still waits to land goes first. An undo went live untested, so it gives way to none.
      const first = await this.checks.beside(path, batch.head, halves, Infinity, signal);
      const red = [...first, ...(await this.checks.all(path, batch.head, slow.filter((c) => !halves.includes(c)), signal, false, undefined, undo ? true : "landed"))].filter((r) => r.state !== "ok");
      unfinished(red);
      if (red.length === 0) await this.checks.tooSlow(path, batch.head, slow, [], signal, "landed");
      const found = red.length === 0 || cars.length === 0 ? null : await this.pinpoint(batch, path, red, cars, signal);
      verdict = found?.verdict ?? null;
      if (undo && red.length > 0) broke = red.map((r) => `$ ${r.command}\n${tail(r.output)}`).join("\n\n");
      if (verdict !== null) bad = `it breaks a check that ran after it landed:\n${verdict.guilty.length > 0 ? verdict.guilty.map((g) => `${g.beside.length > 0 ? `It fails together with ${g.beside.join(" and ")}.\n` : ""}${g.why}`).join("\n\n") : found!.mine.map((r) => `$ ${r.command}\n${tail(r.output)}`).join("\n\n")}`;
    } catch (error) {
      trouble = error instanceof Error ? error.message : String(error);
    } finally {
      await this.repo.drop(path);
    }
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(effect.key, () => {
      const n = this.store.one("select count(*) n from effects where kind = 'prove' and ref = ?", effect.ref)!.n;
      this.store.event("batch.proved", effect.ref, { ok: bad === null && broke === null && trouble === null, why: (bad ?? broke)?.slice(0, 500) ?? trouble });
      if (trouble !== null && n < TRIES) return this.engine.effect(`prove:${batch.id}:${n + 1}`, "prove", effect.ref);
      // An undo went live untested, so tests that never finished are told too, and not taken for a pass.
      if (undo) {
        broke ??= trouble === null ? null : `they never finished: ${tail(trouble, 10)}`;
        if (broke !== null) this.store.event("undo.red", effect.ref, { why: broke.slice(0, 3000) });
        return void this.store.run("update batches set note = ? where id = ?", broke === null ? "its tests passed after the undo went live" : `tests fail since the undo:\n${broke}`, batch.id);
      }
      if (verdict !== null) this.blamed(batch.id, cars.length, verdict);
      // Only what broke it comes back out, with what builds on it. When nobody can be shown to have, all of it does.
      const guilty = verdict?.guilty.map((g) => g.task) ?? [];
      const out = this.asRiders(cars).filter((r) => guilty.includes(r.task) || r.needs.some((n) => guilty.includes(n))).map((r) => r.task);
      this.store.run("update batches set out = ? where id = ?", out.length > 0 && out.length < cars.length ? JSON.stringify(out) : null, batch.id);
      this.store.run("update batches set note = ?, bad = ? where id = ?", bad !== null ? "a slow check failed after it landed" : trouble !== null ? `its slow checks never finished: ${tail(trouble, 3)}` : "its slow checks passed after it landed", bad, batch.id);
      this.next();
    }, trouble !== null ? "failed" : bad !== null ? "found problems" : "ok");
  }

  private async check(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    // The long checks go side by side, each once there is room, the other suites one after another beside them, and so do the changes' own checks, a
    // few at once: they are short, and one after another they held a full batch up for minutes. Every one of them still has to pass.
    const suites = this.landChecks(batch), all = this.commands(batch), path = this.repo.batchTree(batch.id);
    const lane = (long: boolean): string[] => all.filter((run) => suites.some((c) => c.run === run && Boolean(c.long) === long));
    const own = all.filter((run) => !suites.some((c) => c.run === run));
    const results = (await Promise.all([this.checks.beside(path, batch.head, lane(true), Infinity, signal), this.checks.all(path, batch.head, lane(false), signal), this.checks.beside(path, batch.head, own, OWN, signal)])).flat();
    unfinished(results);
    const red = results.filter((r) => r.state === "red");
    if (red.length > 0) return (b) => this.step(b.id, "blaming", `red: ${red.map(redWords).join(", ")}`);
    const riders = this.asRiders(this.riders(batch.id)), slow = await this.checks.tooSlow(path, batch.head, all, riders.flatMap((r) => r.paths), signal, true);
    const guilty = riders.map((r) => ({ task: r.task, mine: slow.filter((s) => r.paths.includes(s.file)) })).filter((g) => g.mine.length > 0);
    return (b) => (guilty.length === 0 ? this.step(b.id, "pushing") : this.withoutThem(b, guilty.map((g) => ({ task: g.task, why: `A test file of yours takes too long, and it would in every run from now on:\n${slowWords(g.mine)}` })), "had a test file that takes too long"));
  }

  /** The batch's changes as the blame step reads them, in the order they were put on. */
  private asRiders(tasks: readonly string[]): Rider[] {
    return tasks.map((task) => ({
      task, commit: this.store.one("select landed from cars where task = ?", task)!.landed, paths: list(this.store.one("select paths from commits where task = ?", task)?.paths ?? "[]"),
      needs: this.store.all("with recursive up(n) as (select needs from deps where task = ? union select needs from deps join up on task = n) select n from up", task).map((r) => r.n as string).filter((n) => tasks.includes(n)),
    }));
  }

  /** The same check on the failed test files alone, for a project that says how to run a few or one. */
  private narrowed(red: Pick<Checked, "command" | "output">, files: readonly string[]): Readonly<{ command: string; test: string | null }>[] {
    const only = this.project.landChecks.find((c) => c.run === red.command || c.off?.run === red.command)?.only;
    const tests = [...namedIn(red.output, files)].filter(([, file]) => isTest(file)).map(([printed]) => printed);
    if (only && tests.length > 0 && tests.every((t) => /^[\w@.+/-]+$/.test(t))) return [{ command: only.replaceAll("FILES", tests.join(" ")), test: null }];
    const { scripts, rest } = failedSteps(red.output, red.command, this.project.reruns), steps = scripts.map((s) => ({ command: `node ${s}`, test: s }));
    if (steps.length > 0 && !tellsOfTests(rest)) return steps;
    const failed = failedFiles(rest, wrappersOf(red.command, this.project.reruns), countedOf(red.command, this.project.reruns)) ?? [];
    const each = failed.map((f) => ({ command: aloneCommand(red.command, f, this.project.reruns), test: meant(f, files) }));
    const known = each.flatMap(({ command, test }) => (command !== null && test !== null ? [{ command, test }] : []));
    return failed.length > 0 && failed.length <= MOST && known.length === failed.length ? [...steps, ...known] : [{ command: red.command, test: null }];
  }

  /** Every test file the red checks name, by the command that runs it alone, for a project that says how. */
  private pointed(red: readonly Checked[], files: readonly string[]): Tests {
    const tests = [...new Set(red.flatMap((r) => namedFailed(r.output)).flatMap((f) => meant(f, files) ?? []))];
    // A quick step of a suite that failed is looked for as well, or it would hold the batch up once more after the search.
    const steps = red.flatMap((r) => failedSteps(r.output, r.command, this.project.reruns).scripts).map((s): [string, string] => [`node ${s}`, s]);
    return new Map([...steps, ...tests.flatMap((file): [string, string][] => { const command = testCommand(this.project, file); return command === null ? [] : [[command, file]]; })]);
  }

  /** What really fails and which change did it. A red check is run again, then on main without the batch, so a flaky
      check or a failure main already has blames nobody. Then the change is found (blame.ts). */
  private async pinpoint(batch: Row, path: string, red: readonly Checked[], tasks: readonly string[], signal: AbortSignal): Promise<Readonly<{ mine: Checked[]; already: string[]; verdict: Verdict | null }>> {
    // With a list that could not be written, one change is no culprit by being alone: it is tried where the lists are written, as many are.
    const files = await this.repo.list(batch.head), notWritten = this.store.setting(`unlisted.${batch.id}`), unlisted = Boolean(notWritten);
    const few = red.map((r) => this.narrowed(r, files));
    // Where a whole check would be run again, or many files one after another, the failed files alone are asked first.
    const named = this.pointed(red, files);
    if (named.size > 0 && (few.flat().length > MOST || few.some((f, i) => f.some((x) => x.command === red[i].command)))) {
      const found = await searchMany({ repo: this.repo, checks: this.checks, blame: this.blames }, batch.id, { base: batch.base, head: batch.head, path, riders: this.asRiders(tasks), tests: named, unlisted }, signal);
      if (found !== null) return found;
    }
    const seen = recorder(path);
    const tests = new Map(few.flat().flatMap(({ command, test }): [string, string][] => (test === null ? [] : [[command, test]])));
    const quick = await this.checks.all(path, batch.head, few.flat().map((f) => f.command), signal, true, seen.folder);
    // A test that fails only beside the others is not caught by running it alone, so the whole check has the last word.
    const whole = red.filter((r, i) => few[i].every((f) => f.command !== r.command && quick.find((q) => q.command === f.command)?.state === "ok")).map((r) => r.command);
    const again = [...quick, ...(whole.length === 0 ? [] : await this.checks.all(path, batch.head, whole, signal, true, seen.folder))];
    const ran = seen.loaded();
    unfinished(again);
    const still = again.filter((r) => r.state === "red");
    const main = still.length === 0 ? [] : await this.onMain(batch, still.map((r) => r.command), signal, tests);
    unfinished(main);
    const already = main.filter((r) => r.state === "red").map((r) => r.command);
    const mine = still.filter((r) => !already.includes(r.command));
    const verdict = mine.length === 0 ? null : tasks.length === 1 && !unlisted
      ? { guilty: [{ task: tasks[0], why: mine.map((r) => `$ ${r.command}\n${tail(r.output)}`).join("\n\n"), beside: [] }], suspects: [...tasks], how: "record" as const, runs: 0 }
      : await this.blames.find(batch.id, { base: batch.base, head: batch.head, riders: this.asRiders(tasks), red: mine, ran, tests }, path, signal);
    if (!verdict?.passed) return { mine, already, verdict };
    // The trees that were tried wrote the lists anew. A batch that holds an old one fails for that, and is not to land as if it had passed.
    if (unlisted) throw new Unlisted(`${mine.map((r) => r.command).join(", ")} fails only where a list was not written: ${notWritten}`);
    // It did not come back, so it is nobody's. Where only the failed files were run again, the whole check has the last word here too.
    const left = red.filter((r, i) => !mine.some((m) => m.command === r.command) && !whole.includes(r.command) && !few[i].some((f) => already.includes(f.command))).map((r) => r.command);
    const last = await this.checks.all(path, batch.head, left, signal, true);
    unfinished(last);
    const back = last.filter((r) => r.state === "red").map((r) => r.command);
    if (back.length > 0) throw new Error(`${mine.map((r) => r.command).join(", ")} failed and then passed on the same code, and still ${back.join(", ")} fails`);
    return { mine: [], already, verdict: null };
  }

  /** Keeps how a change was found, so how often the failure pointed at the right one can be measured. */
  private blamed(batch: number, of: number, verdict: Verdict): void {
    if (of > 1) this.store.event("batch.blamed", String(batch), { how: verdict.how, guilty: verdict.guilty.map((g) => g.task), beside: verdict.guilty.flatMap((g) => g.beside), suspects: verdict.suspects, of, runs: verdict.runs, ...(verdict.files === undefined ? {} : { files: verdict.files }) });
  }

  private async blame(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    const path = this.repo.batchTree(batch.id);
    // A check without a result here was not kept as red, or was switched since (switches.ts). One that does not finish now is no pass.
    const results = await this.checks.all(path, batch.head, this.commands(batch), signal);
    unfinished(results);
    const red = results.filter((r) => r.state === "red");
    const cars = this.riders(batch.id);
    const found = await this.pinpoint(batch, path, red, cars, signal).catch((error: Error) => {
      if (error instanceof Unlisted) return error;
      throw error;
    });
    // Laid together anew, the lists are written anew. A few times at most, as for any trouble that is no change's fault.
    if (found instanceof Unlisted) return (b) => this.trouble(b, "building", found.message);
    const { mine, already, verdict } = found;
    if (verdict?.guilty.length === 0) throw new Error(`no change could be shown to break ${mine.map((r) => r.command).join(", ")}`);
    return (b) => {
      this.red.found(String(b.base), already);
      if (verdict === null) return this.step(b.id, "pushing", already.length > 0 ? `main already fails: ${already.join(", ")}` : "the failure was flaky");
      this.blamed(b.id, cars.length, verdict);
      const unlisted = this.store.setting(`unlisted.${b.id}`), old = unlisted ? `\n\nThe harness could not write a list for this batch, which may be why:\n${unlisted}` : "";
      this.withoutThem(b, verdict.guilty.map((g) => ({ task: g.task, why: `${g.beside.length > 0 ? `It passes alone but fails together with ${g.beside.join(" and ")}, which is landing first` : "Its checks passed alone but fail on current main"}:\n${g.why}${old}` })), "broke it");
    };
  }

  /** Sends these changes of a batch back. The rest go on without them. */
  private withoutThem(b: Row, guilty: readonly Readonly<{ task: string; why: string }>[], did: string): void {
    const cars = this.riders(b.id), out = guilty.map((g) => g.task);
    guilty.forEach((g) => this.eject(g.task, g.why, b.base));
    // What builds on it keeps its place and rides once that has landed.
    this.asRiders(cars).filter((r) => r.needs.some((n) => out.includes(n)) && !out.includes(r.task)).forEach((r) => this.store.run("update cars set state = 'queued', batch = null where task = ?", r.task));
    const names = `${out.join(" and ")} ${did} and ${out.length === 1 ? "was" : "were"} sent back`;
    if (this.riders(b.id).length === 0) this.end(b.id, "done", names);
    else this.step(b.id, "building", `${names}; the rest go on`);
  }

  /** A test file that main does not have cannot fail there: it came with the batch. */
  private async onMain(batch: Row, commands: readonly string[], signal: AbortSignal, tests: Tests): Promise<Checked[]> {
    const path = await this.repo.at(`base-${batch.id}`, batch.base);
    try {
      return await this.checks.all(path, batch.base, commands.filter((c) => !tests.has(c) || existsSync(join(path, tests.get(c)!))), signal);
    } finally {
      await this.repo.drop(path);
    }
  }

  /** Lays a batch together anew after a push that did not happen, without what waits on the owner by now and what builds on that. */
  private rebuild(b: Row, note: string): void {
    const cars = this.asRiders(this.riders(b.id)), out = cars.filter((c) => this.needsOwner(c.task)).map((c) => c.task);
    cars.filter((c) => out.includes(c.task) || c.needs.some((n) => out.includes(n))).forEach((c) => this.backInLine(c.task));
    if (this.riders(b.id).length === 0) this.end(b.id, "done", "what was in it is held again");
    else this.step(b.id, "building", note);
  }

  private async push(batch: Row): Promise<(b: Row) => void> {
    const pushed = await this.repo.push(batch.head, () => !this.riders(batch.id).some((t) => this.needsOwner(t)));
    if (pushed !== "pushed") return (b) => this.rebuild(b, pushed === "moved" ? "main moved, so it is rebuilt on the new main" : "a yes was taken back, so it is rebuilt without that change");
    await this.repo.drop(this.repo.batchTree(batch.id));
    return (b) => {
      this.riders(b.id).forEach((t) => {
        this.store.run("update cars set state = 'landed', note = '' where task = ?", t);
        this.store.event("car.landed", t, { batch: b.id });
        this.engine.landed(t);
      });
      this.store.run("update batches set tries = 0 where id = ?", b.id);
      if (b.small && this.landChecks(b).some((c) => c.slow)) this.engine.effect(`prove:${b.id}:1`, "prove", String(b.id));
      if (this.unused.wants(this.changed(b))) this.engine.effect(`unused:${b.id}`, "unused", String(b.id));
      this.red.look();
      this.goLive(b.id, this.surfaces(b));
    };
  }

  /** Looks, after a batch has landed, whether it left tests of code that nothing uses. */
  async warn(effect: Row, signal: AbortSignal): Promise<void> {
    const { id, base, head } = this.store.one("select id, base, head from batches where id = ?", Number(effect.ref))!;
    const riders = this.store.all("select t.task, t.paths from cars c join commits t on t.task = c.task where c.batch = ? order by c.rowid", id).map((c) => ({ task: c.task as string, paths: list(c.paths) }));
    await this.unused.carry(effect.key, { id, base, head, riders }, signal);
  }

  private surfaces(batch: Row, more: readonly string[] = []): string[] {
    const changed = [...this.changed(batch), ...more];
    return this.project.deploys.filter((d) => d.paths.some((p) => changed.some((f) => pathsOverlap(p, f)))).map((d) => d.name);
  }

  get frozen(): string | null {
    return this.store.setting("deploy.frozen");
  }

  get owed(): string[] {
    return list(this.store.setting("deploy.owed") ?? "[]");
  }

  /** The batches that landed during a freeze and are not live yet. */
  private get waiting(): number[] {
    return JSON.parse(this.store.setting("deploy.waiting") ?? "[]");
  }

  /** Sends a batch's surfaces out in the project's order, or notes them as owed while deploys are frozen. */
  private goLive(batch: number, names: readonly string[]): void {
    const order = this.project.deploys.map((d) => d.name).filter((n) => names.includes(n));
    if (order.length > 0 && this.frozen !== null) {
      this.store.set("deploy.owed", JSON.stringify(this.project.deploys.map((d) => d.name).filter((n) => order.includes(n) || this.owed.includes(n))));
      return this.end(batch, "done", `landed; its deploy waits: ${this.frozen}`, true);
    }
    this.store.run("update batches set surfaces = ? where id = ?", JSON.stringify(order), batch);
    if (order.length > 0) this.step(batch, "deploying", order.join(", then "));
    else this.end(batch, "done");
  }

  private async command(batch: Row, command: string, signal: AbortSignal): Promise<Readonly<{ ok: boolean; out: string }>> {
    const path = await this.repo.at(`deploy-${batch.id}`, batch.head);
    try {
      const [program, ...args] = commandWords(command);
      const ran = await run(program, args, { cwd: path, signal, env: { ...(process.env as Record<string, string>), HARNESS_COMMIT: batch.head }, about: { what: `Deploy: ${command}`, ref: `batch-${batch.id}` } });
      return { ok: ran.code === 0, out: ran.out };
    } finally {
      await this.repo.drop(path);
    }
  }

  /** One surface at a time, so a restart goes on from the one it was at. */
  private async deploy(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    const [name, ...rest] = list(batch.surfaces);
    const surface = this.project.deploys.find((d) => d.name === name);
    if (!surface) throw new Error(`there is no deploy called ${name}`);
    const ran = await this.command(batch, surface.run, signal);
    if (!ran.ok) throw new Error(`the ${name} deploy failed: ${tail(ran.out)}`);
    const live = surface.verify ? await this.command(batch, surface.verify, signal) : { ok: true, out: "" };
    if (live.ok) {
      return (b) => {
        this.store.event("deploy.live", name, { batch: b.id, head: b.head });
        this.store.run("update batches set surfaces = ? where id = ?", JSON.stringify(rest), b.id);
        if (rest.length > 0) this.step(b.id, "deploying", rest.join(", then "));
        else this.end(b.id, "done");
      };
    }
    // What was live before comes back at once; taking the code out of main takes longer.
    const undone = surface.undo ? await this.command(batch, surface.undo, signal) : null;
    const undo = undone === null ? "" : undone.ok ? "\nWhat was live before is back." : `\nPutting back what was live also failed: ${tail(undone.out, 10)}`;
    if (batch.cars === "[]") throw new Error(`the ${name} live check fails with no new change in it: ${tail(live.out)}${undo}`);
    return (b) => this.step(b.id, "reverting", `the live check failed: ${name}: ${tail(live.out)}${undo}`);
  }

  /** A batch with no cars: what is in main already, going live. */
  private bare(base: string, head: string): number {
    return this.store.one("insert into batches (cars, state, base, head) values ('[]', 'deploying', ?, ?) returning id", base, head)!.id;
  }

  private pathsOf(task: string): string[] {
    return list(this.store.one("select paths from commits where task = ?", task)?.paths ?? "[]");
  }

  /** The live changes built on this one, near or far, and itself: the newest first, which is the order they can come out in. */
  private liveOn(task: string): Row[] {
    const up = this.store.all("with recursive up(t) as (select ? union select d.task from deps d join up on d.needs = up.t) select t from up", task).map((r) => r.t as string);
    const place = (c: Row): number => list(this.store.one("select cars from batches where id = ?", c.batch)?.cars ?? "[]").indexOf(c.task);
    return this.store.all("select * from cars where state = 'landed' and landed is not null").filter((c) => up.includes(c.task)).sort((a, b) => b.batch - a.batch || place(b) - place(a));
  }

  private altersDatabase(cars: readonly Row[]): boolean {
    return cars.some((c) => this.pathsOf(c.task).some((f) => (this.project.asks?.migrations ?? []).some((m) => pathsOverlap(m, f))));
  }

  private askUndo(task: string, why: string, database: boolean, out: readonly string[], by = "owner"): void {
    this.store.event("undo.asked", task, { why, by, database, also: out.filter((t) => t !== task) });
  }

  private get undos(): Undo[] {
    return JSON.parse(this.store.setting("undos") ?? "[]");
  }

  /** What taking one live change out would mean: the live changes built on it, which come out too, newest first, and whether later work or a change to the database stands in the way. */
  async undoLook(task: string): Promise<UndoLook> {
    if (this.needCar(task, ["landed"]).landed === null) throw new Refused([`${task} reached main another way, so there is no commit of it here to take out`]);
    const cars = this.liveOn(task), out = cars.map((c) => c.task as string), database = this.altersDatabase(cars);
    const left = await this.repo.without(await this.repo.upstreamNow(), cars.map((c) => c.landed)), files = "files" in left ? left.files : [];
    const later = files.length === 0 ? [] : this.store.all("select * from cars where state = 'landed' and landed is not null order by batch desc, rowid desc").filter((c) => c.batch >= cars.at(-1)!.batch && !out.includes(c.task) && this.pathsOf(c.task).some((f) => files.includes(f))).map((c) => c.task as string);
    return { also: out.filter((t) => t !== task), fits: files.length === 0 && !database, database, later };
  }

  /** Whether a change is on its way out of the live app, or waits for that. */
  get undoing(): boolean {
    return this.undos.length > 0 || (this.unfinished !== undefined && isUndo(this.unfinished)) || this.store.one(`select 1 from batches where cars = '[]' and out is not null and state in ${LIVE}`) !== undefined;
  }

  /** The orchestrator takes one live change out by itself, by the same way and with the same looks as the owner's button. Only one that comes out
      alone and whole, one at a time, and not while the owner holds landing or deploys still. */
  async undoAlone(task: string, why: string, after: "fix" | "leave", powers: readonly Power[], allowed: () => void, did: () => void): Promise<string> {
    if (why.trim().length < 15) throw new Refused(["why says what is wrong with it and how you know, for the owner to read"]);
    this.fitsAlone(await this.undoLook(task));
    return this.undo(task, why, after, "orchestrator", (look) => {
      allowed();
      // Looked at anew just now, and what stood in the way of none before may do so by this time.
      this.fitsAlone(look);
      if (this.undoing) throw new Refused(["another change is on its way out now. One at a time"]);
      if (this.store.one("select 1 from events where ref = ? and type = 'car.live' limit 1", task) === undefined) throw new Refused([`${task} is not live yet`]);
      const no = this.notAlone(task, powers);
      if (no !== null) throw new Refused([no]);
      did();
    }, powers);
  }

  private fitsAlone(look: UndoLook): void {
    const problems = [
      ...(look.also.length > 0 ? [`live changes are built on it and would come out too: ${look.also.join(", ")}`] : []),
      ...(look.database ? ["it changed the database, which taking code out does not undo"] : []),
      ...(look.later.length > 0 || (!look.fits && !look.database) ? [`later work stands in the way${look.later.length > 0 ? `: ${look.later.slice(0, 5).join(", ")}` : ""}`] : []),
    ];
    if (problems.length > 0) throw new Refused([...problems, "so it cannot be taken out by you. Repair it with a quick_change, freeze_deploys if more harm would go out, or put it to the owner with ask_owner"]);
  }

  /** Why the orchestrator may not take this out by itself as things stand now, or null. Asked as it starts it, and again when its turn comes. */
  private notAlone(task: string, powers: readonly Power[]): string | null {
    const off = powers.find((p) => !powerOn(this.store, p)), paused = pauseOf(this.store);
    if (off !== undefined) return `The owner has switched this off (${off})`;
    if (paused !== null && (ownersWord(paused.by) || ownersWord(paused.over ?? ""))) return "The owner paused landing, so nothing moves until the owner lifts that. Put it to the owner with ask_owner";
    if (this.frozen !== null) return `deploys are frozen (${this.frozen}), so taking it out would not reach the live app`;
    const live = this.liveOn(task).length;
    if (live === 0) return `${task} is not in the live app any more`;
    if (live > 1) return `something built on ${task} went live meanwhile, and would come out too`;
    const riding = this.store.one("with recursive up(t) as (select task from deps where needs = ? union select d.task from deps d join up on d.needs = up.t) select c.task from cars c join up on up.t = c.task where c.state = 'batched' limit 1", task)?.task;
    return riding === undefined ? null : `${riding} is built on it and is landing now`;
  }

  /** Ends an undo of the orchestrator's that landing stopped on, once the owner has the same change taken out. Left as it was, it would be begun
      again when landing is resumed, and take out what was mended since. */
  private closeStopped(out: readonly string[]): void {
    const stuck = this.unfinished;
    if (stuck === undefined || !isUndo(stuck) || !list(stuck.out).some((t) => out.includes(t))) return;
    if (JSON.parse(this.store.setting(`undo.${stuck.id}`) ?? "null")?.by !== "orchestrator") return;
    this.store.set(`undo.${stuck.id}`, null);
    this.store.run("update batches set out = null, note = 'The owner asked for it instead' where id = ?", stuck.id);
  }

  /** One the orchestrator had asked for is not done after all. The owner was told that it would be, so the owner hears this too. */
  private dropUndo(task: string, why: string, tell = true): void {
    this.store.event("undo.dropped", task, { why, by: "harness" });
    this.store.event("chat.note", "orchestrator", { text: `${task} stays in the live app. The orchestrator was about to take it out, and then: ${why}.`, head: "Not taken out after all", rows: [] });
    if (tell) this.engine.toLead({ by: "harness", text: `[harness] ${task} was not taken out of the live app: ${why}. It is still live. Look at it anew, and put it to the owner with ask_owner if it does harm.` });
  }

  /** Takes one live change out, with what is built on it. A batch that is still being tested starts over afterwards, as main has moved under it.
   *  When it cannot simply come out, the orchestrator is asked to have the undo built. */
  async undo(task: string, why: string, after: "fix" | "leave", by = "owner", first: (look: UndoLook) => void = () => {}, powers?: readonly Power[]): Promise<string> {
    if (why.trim() === "") throw new Refused(["say what is wrong with it"]);
    const look = await this.undoLook(task), out = [...look.also, task];
    let said = "";
    this.tool("undo", task, () => {
      first(look);
      out.forEach((t) => this.needCar(t, ["landed"]));
      // The owner's own press takes the place of one the orchestrator had waiting, which could still be dropped.
      if (by !== "orchestrator") this.store.set("undos", JSON.stringify(this.undos.filter((u) => u.by !== "orchestrator" || !u.out.some((t) => out.includes(t)))));
      if (by !== "orchestrator") this.closeStopped(out);
      if (this.undos.some((u) => u.out.some((t) => out.includes(t)))) throw new Refused([`${task} is on its way out already`]);
      if (!look.fits) return void ((said = "Hamlet has the undo built"), this.askUndo(task, why, look.database, out, by));
      this.store.set("undos", JSON.stringify([...this.undos, { task, out, why, after, by, ...(powers ? { powers } : {}) }]));
      this.interrupt("stopped to take a live change out; its changes went back in line", "stopped for an undo");
      said =this.frozen === null ? "It is being taken out" : `It is taken out of the code now, and out of the live app once deploys are no longer frozen: ${this.frozen}`;
    });
    return said;
  }

  /** Puts a rider back in line. One whose yes was taken back while it was past its tests is held instead: its batch got no further, so it is
      not too late after all. */
  private backInLine(task: string): void {
    const waits = this.needsOwner(task);
    this.store.run("update cars set state = ?, batch = null, note = ? where task = ?", waits ? "held" : "queued", waits ? said(this.flags(task)) : "", task);
    if (waits) this.onHeld(task);
  }

  /** Ends the batch that is being tested, and nobody is blamed: its changes keep their places. One that is being pushed or deployed goes on. */
  private interrupt(note: string, told: string): void {
    const batch = this.store.one(`select * from batches where state in ${TESTED}`);
    if (!batch) return;
    const live = this.store.all("select key from effects where kind = 'land' and ref = ? and state != 'done'", String(batch.id)).map((e) => e.key as string);
    live.forEach((key) => this.store.run("update effects set state = 'done', ended = ?, outcome = 'stopped' where key = ?", this.store.now(), key));
    this.riders(batch.id).forEach((t) => this.backInLine(t));
    this.turn.give();
    this.store.run("update batches set state = 'failed', note = ? where id = ?", note, batch.id);
    this.store.event("batch.ended", String(batch.id), { state: "failed", note: told });
    queueMicrotask(() => live.forEach((key) => this.engine.onStop(key)));
  }

  /** Whether a change rides in a batch that is still being tested, so that it can leave it. */
  private tested(task: string): boolean {
    return this.store.one(`select 1 from cars c join batches b on b.id = c.batch where c.task = ? and c.state = 'batched' and b.state in ${TESTED}`, task) !== undefined;
  }

  /** Has a riding change leave its batch, for whoever holds it, removes it or sends it back. Nobody is blamed: the others go back in
      line and are tested again at once without it, and what builds on it waits. From its push on, a batch can lose nobody. */
  private leave(task: string): void {
    if (this.store.one("select 1 from cars where task = ? and state = 'batched'", task) === undefined) return;
    if (!this.tested(task)) throw new Refused([`${task} is past its tests and on its way to going live, so it cannot leave its batch. Once it is live, send it back or have it undone`]);
    this.interrupt(`stopped to take ${task} out; the others are tested again without it`, `${task} was taken out`);
  }

  private async takeOut(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    const { task, out, why, after, by = "owner" } = JSON.parse(this.store.setting(`undo.${batch.id}`)!) as Undo;
    const cars = out.map((t) => this.store.one("select * from cars where task = ?", t)!);
    const notes = [...Map.groupBy(cars, (c) => c.batch as number)].map(([id, some]) => ({ id, some, head: this.store.one("select head from batches where id = ?", id)?.head })).filter((n) => n.head).map((n) => `Harness-Revert: batch ${n.id} ${n.head} ${n.some.map((c) => c.landed.slice(0, 12)).join(" ")}`);
    // A figure may be kept by the digest of the code that made it, so a digest that stays behind would pass the old code's figures off as the new one's.
    const more = async (made: string): Promise<string> => {
      const path = await this.repo.at(`undo-${batch.id}`, made);
      try {
        return (await this.relist(batch.id, path, this.changedBy(out), signal)).length === 0 ? made : await this.repo.amend(path);
      } finally {
        await this.repo.drop(path);
      }
    };
    const base = await this.repo.fetchMain(), sha = await this.repo.takeOut(`Harness-Undo: batch ${batch.id} ${task}`, cars.map((c) => c.landed), why, notes, more), wrote = sha === null ? [] : await this.listsIn(sha);
    return (b) => {
      this.store.set(`undo.${b.id}`, null);
      this.wrote(b.id, wrote);
      if (sha !== null) out.forEach((t) => this.store.set(`was.${t}`, null));
      if (sha === null) {
        this.askUndo(task, why, false, out, by);
        if (by === "orchestrator") this.dropUndo(task, "a change that landed meanwhile stands in the way, so the undo is built as a change of its own", false);
        this.store.run("update batches set out = null where id = ?", b.id);
        return this.end(b.id, "failed", "a change that landed meanwhile stands in the way, so the undo is built instead");
      }
      // One that the owner sent back meanwhile is with its agent already.
      const still = out.filter((t) => this.store.one("select 1 from cars where task = ? and state = 'landed'", t));
      if (after === "fix") {
        // It comes back changed, or on the owner's own button, however far main moves.
        still.forEach((t) => this.eject(t, t === task ? `It was taken out of the live app by ${named(by)}: ${why}` : `It came out of the live app because it is built on ${task}, which was taken out by ${named(by)}: ${why}. Once that is fixed, see that this still works on it`, null, true));
      } else {
        still.forEach((t) => this.store.run("update cars set state = 'reverted', batch = null, note = ? where task = ?", `taken out of the live app: ${why}`, t));
        this.store.all("select task from cars where state = 'queued'").filter((c) => needsOf(this.store, c.task).some((n) => out.includes(n))).forEach((c) => {
          this.store.run("update cars set state = 'held', note = ? where task = ?", `it is built on ${task}, which was taken out for good by ${named(by)}`, c.task);
          this.store.event("queue.hold", c.task, { by });
        });
      }
      this.store.run("update batches set base = ?, head = ? where id = ?", base, sha, b.id);
      this.store.event("change.undone", task, { why, by, after, also: out.filter((t) => t !== task) });
      if (this.landChecks(b).length > 0) this.engine.effect(`prove:${b.id}:1`, "prove", String(b.id));
      this.red.look();
      this.goLive(b.id, this.surfaces({ ...b, head: sha }));
    };
  }

  private async revert(batch: Row, signal: AbortSignal): Promise<(b: Row) => void> {
    if (isUndo(batch)) return this.takeOut(batch, signal);
    const why: string = batch.note;
    const some: string[] | null = batch.out === null ? null : list(batch.out);
    // All of it is read from git. A car's own state does not say what is in main: one sent back as its batch landed is no longer "landed".
    const sha = await this.repo.revert(batch.id, batch.base, batch.head, why, some === null ? undefined : this.asRiders(some).map((r) => r.commit), (path) => this.relist(batch.id, path, this.changed(batch), signal)), wrote = await this.listsIn(sha);
    return (b) => {
      const cars = this.store.all("select task from cars where batch = ? and state = 'landed' order by rowid", b.id).map((c) => c.task as string).filter((t) => some === null || some.includes(t));
      cars.forEach((t) => this.eject(t, `It landed and was taken back out of main: ${why}`, sha, true));
      this.store.all("select key, value from settings where key >= 'was.' and key < 'was/'").filter((s) => JSON.parse(s.value).batch === b.id && (some === null || some.includes(s.key.slice(4)))).forEach((s) => this.store.set(s.key, null));
      // One sent back earlier may have a tree made while its change was in main, so that tree is made again too.
      if (some === null) this.store.run("update commits set base = '' where task in (select ref from events where type = 'car.landed' and json_extract(data, '$.batch') = ?) and task in (select task from cars where state = 'ejected')", b.id);
      // A batch with some of its changes still in main keeps its head, so the rest of it can be read and rolled back.
      this.store.run("update batches set head = case when ? then null else head end, state = 'done', out = null, note = ? where id = ?", some === null ? 1 : 0, `${some === null ? "reverted" : `${some.join(" and ")} came back out`}: ${why}`, b.id);
      this.store.event("batch.ended", String(b.id), { state: "done", note: "reverted" });
      this.red.look();
      // What is live now is the bad code, so the reverted main goes out next, as a batch of its own with no cars.
      const names = this.surfaces(b, wrote);
      if (names.length === 0) return this.next();
      this.goLive(this.bare(b.head, sha), names);
    };
  }

  // ---- Tools, the same for the owner and the orchestrator ----

  private needCar(task: string, states: readonly string[]): Row {
    const car = this.store.one("select * from cars where task = ?", task);
    if (!car) throw new Refused([`${task} is not in the queue`]);
    if (!states.includes(car.state)) throw new Refused([`${task} is ${car.state}; this works only when it is ${states.join(" or ")}`]);
    return car;
  }

  private needWork(task: string): void {
    if (this.store.one("select 1 from tasks where id = ? and state = 'dropped'", task)) throw new Refused([`${task} was dropped, so it cannot go on`]);
  }

  private tool(name: string, ref: string, act: () => void, data?: object): void {
    this.store.tx(() => {
      act();
      this.store.event(`queue.${name}`, ref, data);
      this.next();
      this.engine.schedule();
    });
  }

  /** Looks again at what may ride, after something outside the queue changed it. */
  wake(): void {
    this.store.tx(() => this.next());
  }

  /** A change that reached main another way, such as a merged pull request. Call inside a transaction. */
  landedElsewhere(task: string): void {
    this.store.run("update cars set state = 'landed', note = '' where task = ?", task);
    this.store.event("car.landed", task, { batch: null });
    this.engine.landed(task);
    this.store.event("car.live", task, { batch: null });
    this.red.look();
    this.next();
  }

  hold(task: string, why: string, by = "owner"): void {
    this.tool("hold", task, () => (this.needCar(task, ["queued", "batched"]), this.leave(task), this.store.run("update cars set state = 'held', note = ? where task = ?", why || "held by hand", task)), { why, by });
  }

  /** Lets a held change go on. When the owner does it, that settles all this change does, and it holds for this change alone. */
  release(task: string, by: string): void {
    this.tool("release", task, () => {
      this.needCar(task, ["held"]);
      if (by !== "owner" && this.needsOwner(task)) throw new Refused([`${task} needs the owner's own approval: ${said(this.flags(task))}. Use release_on_yes when the owner has said yes to it, clear_change when it does none of what is the owner's, or ask_owner`]);
      if (by === "owner") this.settleFlags(task, "owner", "approved on its card");
      this.store.event("change.released", task, { by });
      this.store.run("update cars set state = 'queued', approved = ?, note = '' where task = ?", by === "owner" ? 1 : 0, task);
    });
  }

  /** `by` said no to what an earlier yes had let go: any yes when the owner says it, and else one that was passed on. `whose` names other ones. It
      is held again, unless it is live or on its way there, which is said. Call inside a transaction. */
  takeYesBack(task: string, by: string, whose = by === "owner" ? "*" : "relay:*"): "held" | "too late" | "nothing" {
    // An approval on the card itself, or one the owner gave beforehand, holds beside those rows and has to go with them.
    const own = whose !== "*" ? 0 : this.store.run("update cars set approved = 0 where task = ? and approved = 1", task) + this.store.run("delete from settings where key = ?", `said.${task}`);
    const gone = own + this.store.run("delete from yeses where task = ? and by glob ?", task, whose), car = this.store.one("select state from cars where task = ?", task)?.state;
    if (gone === 0 || !this.needsOwner(task)) return "nothing";
    if (car === "landed" || (car === "batched" && !this.tested(task))) return "too late";
    if (!["queued", "batched"].includes(car)) return "nothing";
    this.leave(task);
    this.store.run("update cars set state = 'held', note = ? where task = ?", said(this.flags(task)), task);
    this.store.event("queue.hold", task, { by, why: "it was answered otherwise than before" });
    this.next();
    return "held";
  }

  first(task: string): void {
    this.tool("first", task, () => (this.needCar(task, ["queued", "held"]), this.store.run("update cars set rank = (select max(rank) + 1 from cars) where task = ?", task)));
  }

  /** Takes a change out of the line. Its reason stands on the change from then on, wherever it is shown. */
  remove(task: string, why = "", by = "owner"): void {
    const said = why.trim();
    this.tool("remove", task, () => {
      this.needCar(task, ["queued", "held", "batched", "ejected"]);
      this.leave(task);
      const { state, note } = this.store.one("select state, note from cars where task = ?", task)!;
      // Out of the line it no longer shows that it was sent back, so that is kept: it may not go in again unchanged by this way round.
      if (state === "ejected" && faultOf(this.store, task) === null) atFault(this.store, task, null, note || "it was sent back to be changed");
      this.store.run("update cars set state = 'removed', batch = null, note = case when ? = '' then note else ? end where task = ?", said, `taken out by ${named(by)}: ${said}`, task);
    }, { why: said, by });
  }

  /** Says that a task's work never lands, also when it waits or is being tested already. With null it may land after all: what is
      finished goes in line once it is put back there. */
  never(task: string, why: string | null): void {
    if (why !== null && !isNever(why)) throw new Refused([`why is ${NEVER_LANDS}`]);
    this.tool("never", task, () => {
      if (!this.store.one("select 1 from tasks where id = ?", task)) throw new Refused([`no task ${task}`]);
      const state = this.store.one("select state from cars where task = ?", task)?.state;
      if (why !== null && state === "landed") throw new Refused([`${task} has landed already. To take it out of the live app, have it undone`]);
      if (why !== null && ["queued", "held", "batched"].includes(state)) {
        this.leave(task);
        this.store.run("update cars set state = 'removed', batch = null, note = ? where task = ?", neverNote(why), task);
      }
      this.store.set(neverKey(task), why);
      this.store.event("task.never", task, { why });
    });
  }

  /** The orchestrator puts a change back in line as it is, which is of use only when it can land this time. Says what it was sent back for. */
  async requeueUnlessAtFault(task: string): Promise<string> {
    const main = await this.repo.upstreamNow();
    let told = "";
    this.requeue(task, () => {
      const was = this.store.one("select state, note from cars where task = ?", task)!;
      told = `${mayGoAgain(this.store, task, main)}${was.state === "removed" && was.note !== "" ? ` Before that: ${was.note}` : ""}`;
    });
    return this.store.one("select state from cars where task = ?", task)?.state === "held" ? `${told} It is held, since what it does is the owner's to approve.` : told;
  }

  requeue(task: string, allowed?: () => void): void {
    this.tool("requeue", task, () => {
      if (this.store.setting(neverKey(task)) !== null) throw new Refused([`${task} is marked as work that never lands. Take the mark away first with never_lands and the word none`]);
      this.needCar(task, ["removed", "ejected"]);
      this.needWork(task);
      if (!this.store.one("select 1 from commits where task = ?", task)) throw new Refused([`${task} has nothing of its own to land. If it does need a change, send it back`]);
      // The owner takes it as it is, so that it was once sent back to be changed is settled. What landing found on a main still stands.
      if (allowed) allowed();
      else if (faultOf(this.store, task)?.main === null) cleared(this.store, task);
      const held = this.needsOwner(task);
      this.store.run("update cars set state = ?, note = ? where task = ?", held ? "held" : "queued", held ? said(this.flags(task)) : "", task);
    });
  }

  /** Sends a finished change back to its agent, with the owner's or the orchestrator's words. One that is being tested with others leaves
   *  them at once. With `ride`, for a remark that is no reason to stop it, and from the push of its batch on, it stays, and its agent
   *  gets the words once the batch is over. They are kept as those of `by`, and what stands in for no words is the harness's. Says which it was. */
  sendBack(task: string, words: string, ride = false, by = "harness"): string {
    let said = "It is back with its agent";
    const from = words.trim() === "" ? "harness" : by;
    this.tool("send-back", task, () => {
      const car = this.needCar(task, ["queued", "held", "batched", "ejected", "removed", "landed", "reverted"]);
      this.needWork(task);
      // Work that was over begins anew with this, so it waits like all new work. What is on its way to being live goes on.
      if (OVER.includes(car.state) && workPaused(this.store)) {
        said = "The owner paused all new work, so its agent gets these words once that is lifted";
        return this.engine.keepFor(task, words || car.note || "It was sent back to be looked at again", from);
      }
      if (car.state !== "batched") return this.reopen(task, words || car.note, from);
      if (words.trim() === "") throw new Refused([`${task} is being tested with others to go live. Say what to change, and its agent starts on it`]);
      if (ride || !this.tested(task)) {
        said = "It still rides in its batch, and its agent gets these words once that is over";
        return this.engine.keepFor(task, words, from);
      }
      this.leave(task);
      said = "It is out of its batch and back with its agent, and the others are tested again without it";
      this.reopen(task, words, from);
    });
    return said;
  }

  private reopen(task: string, words: string, from = "harness"): void {
    const kept = this.store.setting(`nothing.${task}`), had = kept === null ? null : (JSON.parse(kept) as Nothing);
    this.store.set(`nothing.${task}`, null);
    if (had !== null && had.sha !== null) this.store.run("insert or ignore into commits (task, base, sha, paths) values (?, '', ?, ?)", task, had.sha, had.paths);
    const car = this.store.one("select state, batch, landed from cars where task = ?", task);
    if (car?.state === "landed") this.store.set(`was.${task}`, JSON.stringify({ batch: car.batch, landed: car.landed }));
    // Its worktree is made again on current main, with its own change there already when it has landed.
    this.store.run("update commits set base = '' where task = ?", task);
    this.store.run("update cars set state = 'ejected', ejects = 0, batch = null where task = ?", task);
    atFault(this.store, task, null, words || "it was sent back to be changed");
    this.engine.sendBack(task, words, null, from);
  }

  /** Gives agents the words that were kept while their change was in a batch, once it is live or back in line. */
  private giveKept(): void {
    this.store.all(`select distinct t.id from messages m join tasks t on t.id = m.recipient join cars c on c.task = t.id left join batches b on b.id = c.batch
      where m.kind = 'later' and m.turn is null and t.state = 'done' and c.state != 'batched' and (c.state != 'landed' or b.id is null or b.state = 'done')${workPaused(this.store) ? ` and c.state not in (${OVER.map((s) => `'${s}'`).join()})` : ""}`).forEach((t) => this.reopen(t.id, ""));
  }

  /** Ends the run a batch is on now, such as a hung check. No change is blamed, and the batch tries that step again. */
  stopRun(batch: number): void {
    const live = this.store.one("select key from effects where kind = 'land' and ref = ? and state = 'started'", String(batch));
    if (!live) throw new Refused([`batch ${batch} is not running anything`]);
    this.store.tx(() => this.store.event("queue.stop-run", String(batch)));
    this.engine.onStop(live.key);
  }

  /** With minutes it ends by itself, by `endPause`. */
  pause(why: string, by = "owner", minutes: number | null = null): string {
    let told = "";
    this.tool("pause", "queue", () => void (told = pauseBy(this.store, why, by, minutes, this.unfinished !== undefined)), { by, minutes });
    return told;
  }

  /** Lifts a pause whose time is over. The time is kept with that one pause, so nothing that took its place is ever lifted here. */
  endPause(): boolean {
    if (!isOver(this.store)) return false;
    this.tool("pause-over", "queue", () => lift(this.store));
    return true;
  }

  /** The last batch that stopped after its push, which goes on only when someone resumes the queue. */
  private get unfinished(): Row | undefined {
    return this.store.one("select * from batches where state = 'failed' and (head is not null or (cars = '[]' and out is not null)) and (note like 'deploying:%' or note like 'reverting:%') order by id desc limit 1");
  }

  /** Opens the queue again. A batch that stopped after its push goes on from the step it stopped at. */
  resume(by = "owner"): void {
    this.tool("resume", "queue", () => {
      const stuck = this.unfinished, undo: Undo | null = stuck && isUndo(stuck) ? JSON.parse(this.store.setting(`undo.${stuck.id}`) ?? "null") : null;
      // It may be half done, so it is not dropped here: it goes on by the owner's word or once nothing stands against it.
      const no = undo?.by === "orchestrator" && !ownersWord(by) ? this.notAlone(undo.task, undo.powers ?? ["undo-live"]) : null;
      if (no !== null) throw new Refused([`landing stopped while you took ${undo!.task} out, and that may not go on by your word now: ${no}. Ask the owner to resume it`]);
      lift(this.store);
      if (!stuck) return;
      this.store.run("update batches set tries = 0 where id = ?", stuck.id);
      this.step(stuck.id, stuck.note.split(":")[0]);
    });
  }

  /** Whether landing stopped on something that passes by itself, and why it may not go on unasked. */
  get passes(): ReturnType<typeof mayPass> {
    return mayPass(this.store, this.unfinished !== undefined);
  }

  /** Opens the queue again after a fault that is known to pass by itself, once for each cause until something lands or six hours pass. */
  resumeIfPassing(): string {
    const { cause, say, no } = this.passes;
    if (cause === null || no !== null) throw new Refused([no!]);
    this.tool("resume-if-passing", "queue", () => (countPass(this.store, cause), lift(this.store)), { cause });
    return `Landing goes on: ${say}. If it stops on this again before anything lands, read why first.`;
  }

  /** Landing goes on; nothing goes live until it is lifted, and what is owed then goes out once, in order. */
  freeze(why: string, by = "owner"): void {
    this.tool("freeze", "deploys", () => {
      const was = stoppedBy(this.store, "queue.freeze", "deploys");
      // Without the owner's word a freeze takes the place of none but one's own, as with a pause: it would be lifted with it.
      if (this.frozen !== null && !ownersWord(by) && was !== by) throw new Refused([`deploys are frozen already, by ${named(was)}: ${this.frozen}. That stays as it is`]);
      this.store.set("deploy.frozen", why || "frozen by hand");
    }, { why, by });
  }

  async unfreeze(): Promise<void> {
    if (this.frozen === null) throw new Refused(["deploys are not frozen"]);
    const head = await this.repo.fetchMain();
    this.tool("unfreeze", "deploys", () => {
      const { owed } = this;
      if (this.store.one(`select 1 from batches where state in ${LIVE}`)) throw new Refused(["a batch is moving: try again when it has finished"]);
      this.store.set("deploy.frozen", null);
      this.store.set("deploy.owed", null);
      if (owed.length > 0) this.goLive(this.bare(head, head), owed);
    });
  }

  /** Skips a deploy that will not go through, leaving the code landed. */
  skipDeploy(batch: number): void {
    this.tool("skip-deploy", String(batch), () => {
      if (this.store.run("update batches set state = 'done', note = 'its deploy was skipped' where id = ? and state = 'failed' and note like 'deploying:%'", batch) === 0) throw new Refused([`batch ${batch} is not stopped at its deploy`]);
      lift(this.store);
    });
  }

  rollBack(batch: number, why: string): void {
    this.tool("roll-back", String(batch), () => {
      if (this.store.one(`select 1 from batches where state in ${LIVE}`)) throw new Refused(["another batch is moving: pause the queue and wait for it"]);
      const row = this.store.one("select * from batches where id = ? and state in ('done','failed') and head is not null", batch);
      if (!row) throw new Refused([`batch ${batch} has not landed`]);
      if (isUndo(row)) throw new Refused([`batch ${batch} is an undo, so there is no change in it to roll back: to have ${list(row.out).at(-1)} live again, send it back or land it again`]);
      this.step(batch, "reverting", why || "rolled back by hand");
    });
  }

  /** Why landing stopped by itself, or null when it goes on or someone paused it on purpose. */
  get stop(): Readonly<{ batch: number; state: string; why: string; landed: boolean; tries: number; more: string }> | null {
    const fault = pauseOf(this.store)?.fault ?? null;
    return fault && { ...fault, why: STOPS[fault.state], landed: ["deploying", "reverting"].includes(fault.state), tries: TRIES };
  }

  /** The project's guards that cannot run, each with why. What they look for goes unread until they are mended. */
  get broken(): string[] {
    return [...new Set([...this.project.landChecks.map((c) => asSwitched(this.store, c).run), ...this.project.buildChecks].flatMap((run) => list(this.store.setting(`broken.${run}`) ?? "[]")))];
  }

  /** Changes that landing has sent back more often than an agent should need. */
  stuck(): Row[] {
    return this.store.all("select c.*, t.title from cars c join tasks t on t.id = c.task where c.state = 'ejected' and c.ejects > ? order by c.rowid", EJECTS);
  }

  /** What to do about a queue that stands still, by who stopped it. */
  private standstill(): How {
    const now = pauseOf(this.store)!, { cause, no } = this.passes;
    if (now.until !== null) return { class: "wait", next: `nothing: it ends by itself ${clock(now.until)}` };
    if (ownersWord(now.by) || ownersWord(now.over ?? "")) return { class: "wait", on: "The owner", next: "nothing: the owner paused it, and only the owner's word lifts it" };
    if (now.fault === null) return { class: "look", next: `resume_queue, once the reason ${stopper(now.by)} paused it for is over` };
    if (cause !== null && no === null) return { class: "run", next: "resume_if_passing" };
    return { class: "look", next: "explain for a change in line, then mend the cause, then resume_queue" };
  }

  /** What is the owner's to approve waits for the owner, and is never put forward as something to let go. */
  private heldBy(task: string): How {
    if (this.needsOwner(task)) return { class: "wait", on: "The owner", next: "nothing lets it go but the owner's approval. If no question about it is open yet, ask_owner" };
    const pull = this.store.setting(`pull.${task}`);
    if (pull !== null) return { class: "wait", on: "The owner", next: `nothing: it lands when its pull request ${pull} is merged on GitHub` };
    const by = stoppedBy(this.store, "queue.hold", task);
    if (ownersWord(by)) return { class: "wait", on: "The owner", next: "nothing: the owner holds it back, and only the owner's word lets it go" };
    return { class: "look", next: `release_change, once the reason ${stopper(by)} held it for is over` };
  }

  /** Work that gave way to a change that will not land. That one goes back in line only from where it was taken out. */
  private gaveWayTo(task: string, gone: string): How {
    const back = this.store.one("select 1 from cars c join tasks t on t.id = c.task where c.task = ? and c.state = 'removed' and t.state != 'dropped'", gone) !== undefined;
    return { class: "look", next: back ? `requeue_change for ${gone}, or send_back for ${task} to have it built there` : `send_back for ${task}, to have it built there` };
  }

  attention(): Attention[] {
    const paused = this.paused;
    const red = redOnMain(this.store), froze = stoppedBy(this.store, "queue.freeze", "deploys");
    return [
      ...(this.frozen === null ? [] : [{ ref: "queue", what: `Deploys are frozen: ${this.frozen}${this.owed.length > 0 ? `. Waiting to go out: ${this.owed.join(", then ")}` : ""}`, action: "unfreeze", last: lastOf(this.store, "deploys", ["queue.freeze"]),
        how: !ownersWord(froze) ? { class: "look" as const, next: `unfreeze_deploys, once the reason ${stopper(froze)} froze them for is over` } : { class: "wait" as const, on: "The owner" as const, next: "nothing: the owner froze them, and only the owner's word lifts it" } }]),
      ...(paused === null ? [] : [{ ref: "queue", what: `The queue is paused: ${paused}`, action: "resume, or skip the deploy", last: lastOf(this.store, "queue", ["queue.pause", "queue.paused"]), how: this.standstill() }]),
      ...(red.length === 0 ? [] : [{ ref: "main", what: `Main already fails: ${red.join(", ")}`, action: "start a repair task", how: { class: "look" as const, next: "quick_change to repair it, unless one is at work" } }]),
      ...this.broken.map((b) => ({ ref: "main", what: `A guard cannot run, so what it looks for goes unread: ${b}`, action: "start a repair task", how: { class: "look" as const, next: "quick_change to repair it, unless one is at work" } })),
      ...this.store.all("select id, note from batches where note like 'its slow checks never finished%' order by id desc limit 3").map((b) => ({ ref: "main", what: `Batch ${b.id} landed, but ${b.note}`, action: "run them again", how: { class: "look" as const, next: "run_test for what never finished" } })),
      ...this.gaveWay().map(({ task, on }) => ({ task, gone: on.filter((n) => this.fate(n) === "gone") })).filter((g) => g.gone.length > 0).map((g) => ({ ref: g.task, what: `It has no change of its own, because its work is in ${g.gone.join(" and ")}, which is not going to land`, action: `put ${g.gone.join(" and ")} back in line, or send this one back to have it built`, how: this.gaveWayTo(g.task, g.gone[0]) })),
      ...this.store.all("select * from cars where state = 'held' order by rowid").map((c) => ({ ref: c.task, what: c.note, action: "release or remove", how: this.heldBy(c.task) })),
      ...this.store.all("select * from cars where state = 'ejected' and ejects > ? order by rowid", EJECTS).map((c) => ({ ref: c.task, what: `sent back ${c.ejects} times: ${tail(c.note, 3)}`, action: "send back with advice, or remove", how: { class: "look" as const, next: "evidence, then send_back with advice, or remove_change with the reason" } })),
    ];
  }

  explain(task: string): string {
    const car = this.store.one("select * from cars where task = ?", task);
    if (!car) return "not in the queue";
    if (car.state === "batched") {
      const { state, note } = this.store.one("select state, note from batches where id = ?", car.batch)!;
      return `riding in batch ${car.batch}, which is ${state}${note ? ` (${tail(note, 3)})` : ""}`;
    }
    if (car.state !== "queued") return car.note === "" ? car.state : `${car.state}: ${car.note}`;
    if (this.paused !== null) return `the queue is paused: ${this.paused}`;
    if (this.engine.focus !== null && !inFocus(task, this.engine.focus)) return `the focus is on ${this.engine.focus}; it goes on when that is lifted`;
    const waits = needsOf(this.store, task).filter((n) => this.store.one("select state from cars where task = ?", n)?.state !== "landed");
    return waits.length > 0 ? `waiting for ${waits.join(", ")} to land` : "waiting for the batch ahead of it";
  }
}

/** A red check with the tests that failed in it, so that whoever asks why a batch is red need not look for its output. */
const redWords = (r: Checked): string => {
  const files = namedFailed(r.output);
  return `${r.command}${files.length === 0 ? "" : ` (${files.slice(0, MOST).join(", ")}${files.length > MOST ? ` and ${files.length - MOST} more` : ""})`}`;
};

const neverNote = (why: string): string => `it never lands: ${why}`;

/** An undo is a batch with no changes of its own that names what it takes out. */
const isUndo = (batch: Row): boolean => batch.cars === "[]" && batch.out !== null;

function unfinished(results: readonly Checked[]): void {
  const bad = results.find((r) => r.state === "unfinished");
  if (bad) throw new NoVerdict(bad);
}
