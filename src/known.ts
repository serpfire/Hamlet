// A named check that fails only in test files its task did not touch may have failed before the task began. It is run once on the code
// the task began from. Where the same tests fail there too, the builder is not sent back for them, and the orchestrator is told.
// Only a task's own checks while it is built are judged so. What lands is tested in full as ever, and nothing from here is kept as a result.
import { type Checked, type Checks } from "./checks.ts";
import type { Engine } from "./engine.ts";
import { failedFiles, failedLines, wrappersOf } from "./flaky.ts";
import { ruleOn } from "./planning.ts";
import type { Project } from "./project.ts";
import type { Repo } from "./repo.ts";

const DAY = 86_400_000;
/** More failed tests than this are no old failure but something broken, and the end of so long a list may be cut off. */
const MOST = 100;

/** Whether each of these failures is among the others, as many times. */
const within = (some: readonly string[], all: readonly string[]): boolean => some.every((l) => some.filter((x) => x === l).length <= all.filter((x) => x === l).length);

type Work =Readonly<{ task: string; attempt: string; base: string; sha: string; touched: readonly string[] }>;

export class Known {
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

  /** Those of a task's failed checks that are its own to mend: all but the ones that fail in the same tests without its change. */
  async own(red: readonly Checked[], named: readonly string[], work: Work, signal: AbortSignal): Promise<Checked[]> {
    if (!ruleOn(this.project, this.engine.store, "base")) return [...red];
    const mine: Checked[] = [];
    for (const r of red) if (!named.includes(r.command) || r.state !== "red" || !(await this.before(r, work, signal))) mine.push(r);
    return mine;
  }

  /** Whether this failure was there before the change. Anything that cannot be read or run leaves it with the builder, as without this. */
  private async before(red: Checked, work: Work, signal: AbortSignal): Promise<boolean> {
    const { store } = this.engine, files = failedFiles(red.output, wrappersOf(red.command, this.project.reruns)), failed = failedLines(red.output);
    if (files === null || files.length === 0 || failed.length === 0 || failed.length > MOST) return false;
    try {
      const all = await this.repo.list(work.sha);
      // A name that fits two files may mean either, so neither may be touched.
      const places = files.map((f) => all.filter((p) => p === f || p.endsWith(`/${f}`)));
      if (places.some((p) => p.length === 0 || p.some((f) => work.touched.includes(f))) || !ruleOn(this.project, store, "base", work.task)) return false;
      const there = await this.onBase(red.command, work, signal);
      if (there === null || !within(failed, there)) return false;
      const told = store.all("select data from events where type = 'check.known' and at >= ?", store.now() - DAY).map((e) => JSON.parse(e.data)).some((d) => d.tells && within(failed, d.failed));
      store.tx(() => {
        store.event("check.known", work.task, { command: red.command, base: work.base, failed, tells: !told });
        if (!told) this.engine.toLead({ by: "harness", text: `[harness] A check of ${work.task} fails, and it fails in the same tests on the code the task began from, without its change. Its change touched none of these files, so it was not sent back for them and goes on. The full tests before landing run as ever.

$ ${red.command}
${failed.slice(0, 10).join("\n")}${failed.length > 10 ? `\nand ${failed.length - 10} more` : ""}

If main still fails there and no work mends it yet, start some. This is yours to settle and not the owner's. You are told of the same failure once a day.` });
      });
      return true;
    } catch (error) {
      if (!signal.aborted) store.event("check.base-failed", work.task, { command: red.command, why: (error instanceof Error ? error.message : String(error)).slice(0, 1000) });
      return false;
    }
  }

  /** The tests that fail on a task's base in this check, from the one run made of it there, or null when it did not finish. It runs on
      this machine, since what fails on another may fail for that machine alone. */
  private async onBase(command: string, { base, attempt }: Work, signal: AbortSignal): Promise<readonly string[] | null> {
    const { store } = this.engine;
    const kept = store.all("select data from events where ref = ? and type = 'check.on-base'", base).map((e) => JSON.parse(e.data)).find((d) => d.command === command);
    if (kept) return kept.failed;
    const path = await this.repo.at(`before-${attempt.replace(/[^\w]+/g, "-")}`, base);
    try {
      const { passed, out } = await this.checks.once(path, command, signal);
      if (passed === null) return null;
      const failed = passed ? [] : failedLines(out);
      store.event("check.on-base", base, { command, failed });
      return failed;
    } finally {
      await this.repo.drop(path);
    }
  }
}
