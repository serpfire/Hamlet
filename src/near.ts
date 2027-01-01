// What a change breaks that its own checks do not name: tests that read the whole source tree, and tests that import what it
// changed. The project's own program picks and runs them (`near` under `planning` in harness.json), on the work as it would
// land, on top of current main, before anyone reviews it. Work goes back only for a test file that fails again by itself, and
// that passes, or is not there, without the change. Whatever cannot be told lets the work go on, since every suite still runs
// in full before it lands. Nothing from here is kept as a result.
import { bareOf } from "./bites.ts";
import { meant } from "./blame.ts";
import { tail, type Checks } from "./checks.ts";
import type { Engine } from "./engine.ts";
import { namedFailed, starved } from "./flaky.ts";
import { unlanded } from "./line.ts";
import { ruleOn } from "./planning.ts";
import type { Project } from "./project.ts";
import { idle, testCommand } from "./proofs.ts";
import type { Repo } from "./repo.ts";

/** The most failed test files that are looked at one by one. */
const MOST = 6;
/** The longest that all of it may take, waiting for room included, and the longest that one run may. */
const ALL_MS = 25 * 60_000, RUN_MS = 10 * 60_000;

/** `small` work may land before every suite has run (queue.ts). */
type Work = Readonly<{ task: string; attempt: string; base: string; sha: string; /** What it holds. */ tree: string; small: boolean }>;
/** `moved` when the code it failed on holds more of main than the worktree of its builder does. */
export type Broken = Readonly<{ why: string; moved: boolean }>;

export class Near {
  private readonly engine: Engine;
  private readonly project: Project;
  private readonly repo: Repo;
  private readonly checks: Checks;

  constructor(engine: Engine, project: Project, repo: Repo, checks: Checks) {
    this.engine = engine;
    this.project = project;
    this.repo = repo;
    this.checks = checks;
  }

  /** What this work breaks, or null when it goes on. */
  async broken(work: Work, signal: AbortSignal): Promise<Broken | null> {
    const { store } = this.engine, run = this.project.planning?.near;
    if (!run || !ruleOn(this.project, store, "near", work.task)) return null;
    // Unchanged since they passed in this try, it goes on: every suite still runs before it lands, on the main of then. Not so for small work.
    const last = store.one("select data from events where type = 'near.ended' and ref = ? order by seq desc limit 1", work.task), was = last && JSON.parse(last.data);
    if (!work.small && was?.attempt === work.attempt && was.verdict === "passes" && was.tree === work.tree) return null;
    const began = store.now(), note = (verdict: string, more: object = {}): null => (store.event("near.ended", work.task, { attempt: work.attempt, tree: work.tree, verdict, ms: store.now() - began, ...more }), null);
    // The task's own checks have passed by now, so none of this takes of their time. It has a limit of its own.
    const goOn = this.engine.clocks.get(work.attempt)?.hold(), limited = AbortSignal.any([signal, AbortSignal.timeout(ALL_MS)]);
    try {
      const on = await this.repo.stacked(await this.repo.fetchMain(), unlanded(store, work.task).map((n) => n.sha)), head = on === null ? null : await this.repo.stacked(on, [work.sha]);
      // The line and the land queue find who it clashes with.
      if (on === null || head === null) return note("unproven", { why: "it does not fit on current main" });
      const path = await this.repo.at(bareOf(work.attempt), head), changed = await this.repo.changed(work.sha);
      try {
        await this.checks.lists.write(path, changed, limited);
        const whole = await this.checks.once(path, run, limited, undefined, false, undefined, RUN_MS);
        if (whole.passed === true) return note("passes");
        if (whole.passed === null) return note("unproven", { why: `it did not finish: ${tail(whole.out, 3)}` });
        const there = await this.repo.list(head), named = starved(whole.out) ? [] : [...new Set(namedFailed(whole.out).flatMap((f) => meant(f, there) ?? []))];
        if (named.length === 0) return note("unproven", { why: `it failed, and named no test: ${tail(whole.out, 5).slice(0, 1000)}` });
        const guilty = await this.own(named.slice(0, MOST), work.attempt, path, on, changed, limited);
        if (guilty.length === 0) return note("not-its-own", { files: named });
        const moved = (await this.repo.treeOf(on)) !== (await this.repo.treeOf(work.base));
        note("back", { files: guilty.map((g) => g.file), named, moved });
        return { why: words(guilty, moved), moved };
      } finally {
        // A folder that stays behind changes nothing about what was found. The next start clears it away.
        await this.repo.drop(path).catch((error: Error) => store.event("near.folder-left", work.attempt, { why: error.message.slice(0, 500) }));
      }
    } catch (error) {
      if (signal.aborted) throw error;
      return note("unproven", { why: (error instanceof Error ? error.message : String(error)).slice(0, 1000) });
    } finally {
      goOn?.();
    }
  }

  /** Those of the failed files that fail again by themselves, and do not fail so without the change. */
  private async own(files: readonly string[], attempt: string, path: string, on: string, changed: readonly string[], signal: AbortSignal): Promise<Readonly<{ file: string; command: string; out: string }>[]> {
    const again: Readonly<{ file: string; command: string; out: string }>[] = [];
    for (const file of files) {
      const command = testCommand(this.project, file), ran = command === null ? null : await this.checks.once(path, command, signal, undefined, false, undefined, RUN_MS);
      if (ran?.passed === false && idle(ran.out) === null && !starved(ran.out)) again.push({ file, command: command!, out: ran.out });
    }
    if (again.length === 0) return [];
    const before = new Set(await this.repo.list(on)), mine: typeof again = [];
    await this.repo.at(bareOf(attempt), on);
    await this.checks.lists.write(path, changed, signal);
    for (const g of again) if (!before.has(g.file) || (await this.checks.once(path, g.command, signal, undefined, false, undefined, RUN_MS)).passed === true) mine.push(g);
    return mine;
  }
}

const words = (guilty: readonly Readonly<{ command: string; out: string }>[], moved: boolean): string => `Your own checks pass, but your change breaks ${guilty.length === 1 ? "a test" : `${guilty.length} test files`} that they do not name. ${guilty.length === 1 ? "It passes" : "They pass"} on current main without your change, and would stop it from landing.${moved ? " Main has moved since you began, so your worktree is made again on current main with your change on top." : ""} Mend the code. Change such a test only when what it guards is meant to change with your task.

${guilty.map((g) => `$ ${g.command}\n${tail(g.out)}`).join("\n\n")}`;
