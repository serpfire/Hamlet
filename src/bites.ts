// Whether a builder's new tests prove anything. A test that passes without the change too would not notice if the change were
// gone. So the test files a task added or edited are run once on the code it began from, one file after another, up to the
// first that fails. Work goes back to its builder only when every one of them ran there and passed. It never holds work up:
// what cannot be told goes on, and so does work that was sent back for this twice. Nothing from here is kept as a result.
import { type Checks } from "./checks.ts";
import type { Engine } from "./engine.ts";
import { failedLines, passedAlone, starved } from "./flaky.ts";
import { marked, NO_TEST, SAME } from "./marks.ts";
import { at } from "./measure.ts";
import { ruleOn, WORDS } from "./planning.ts";
import type { Project } from "./project.ts";
import { idle, testCommand } from "./proofs.ts";
import type { FileDiff, Repo } from "./repo.ts";
import type { Store } from "./store.ts";

/** The most test files that are run. */
const MOST = 8;
/** How often one task is sent back for this. */
const BACK = 2;
/** The longest that all of it may take, waiting for room included, and the longest that all its runs together may. */
const ALL_MS = 15 * 60_000, RUN_MS = 5 * 60_000;
const DAY = 86_400_000;
const NO_NEW = "it has no new or changed test";

const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** What belongs to the tests and comes with them: the files themselves, what they read, and the settings of the test runner. */
export const ofTests = (path: string): boolean => /(?:^|\/)(?:tests?|__tests__|(?:__)?(?:fixtures|snapshots|mocks)(?:__)?)\/|\.(?:test|spec)\.\w+(?:\.snap)?$|(?:^|\/)vitest[\w.-]*\.config\.\w+$/.test(path);

/** Another kind of test, which has no command here: a script such as x.test.sh, or one that stands right in a folder of tests. */
const OTHER = /\.(?:test|spec)\.\w+$|(?:^|\/)(?:tests?|__tests__)\/[^/]+\.(?:[cm]?[jt]s|sh|py)$/;
/** A test that only ran out of time says as much about a busy machine as about the code. */
export const LATE = /\btimed out (?:in|after) \d+ ?ms/gi;

/** The folder an attempt's tests run in without its change. The dot keeps it apart from the folder of any task. */
export const BARE = "bare.";
export const bareOf = (attempt: string): string => `${BARE}${attempt.replace("/", "--").replace("#", "-")}`;

type Work = Readonly<{ task: string; attempt: string; base: string; sha: string; changed: readonly Pick<FileDiff, "path" | "added" | "removed">[] }>;
/** `fails`: one of them fails without the change, as it should. `passes`: all of them pass there. `unproven`: it cannot be told. */
type Said = Readonly<{ found: "fails" | "passes" | "unproven"; why: string; runs: number; ran: number }>;

export class Bites {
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

  /** What to tell the builder when its new tests prove nothing, or null when the work goes on. */
  async objection(work: Work, signal: AbortSignal): Promise<string | null> {
    const { store } = this.engine;
    if (!ruleOn(this.project, store, "bites", work.task)) return null;
    const note = (data: object): void => store.event("bites.ended", work.task, { attempt: work.attempt, ...data });
    const began = store.now();
    // The task's own checks have passed by now, so none of this takes of their time. It has a limit of its own.
    const clock = this.engine.clocks.get(work.attempt), goOn = clock?.hold(), limit = AbortSignal.timeout(ALL_MS);
    try {
      // A test that only lost lines still passes on the old code, and rightly so.
      const there = new Set(await this.repo.list(work.sha)), tests = work.changed.filter((f) => TEST.test(f.path) && f.added > 0 && there.has(f.path));
      const free = this.exempt(work, tests.map((f) => f.path), there);
      if (free !== null) return (free === NO_NEW && this.back(work) > 0 ? this.letThrough(work, [], free, () => note({ verdict: "exempt", why: free })) : note({ verdict: "exempt", why: free }), null);
      // The same tests as before say the same again, also when the code has moved since. That they pass is said of one base alone.
      const key = await this.repo.drawn(work.task, work.sha, ofTests), files = tests.map((f) => f.path);
      const kept = store.all("select data from events where type = 'bites.ended' and ref = ? order by seq desc", work.task).map((e) => JSON.parse(e.data)).find((d) => d.key === key && (d.verdict === "fails" || (["back", "let-through"].includes(d.verdict) && d.base === work.base)));
      if (kept?.verdict === "fails" || kept?.verdict === "let-through") return null;
      const said: Said = kept ? { found: "passes", why: kept.why, runs: 0, ran: 0 }
        // A clock that has stood still for as long as it may would let these runs take the time of a finished check.
        : clock?.spent ? { found: "unproven", why: "its checks waited too long for room already", runs: 0, ran: 0 } : await this.without(work, tests, AbortSignal.any([signal, limit]));
      const about = { key, base: work.base, files, why: said.why, runs: said.runs, ran: said.ran, ms: store.now() - began };
      const back = this.back(work);
      if (said.found === "unproven" && back > 0) return (this.letThrough(work, files, said.why, () => note({ verdict: "unproven", ...about })), null);
      if (said.found !== "passes") return (note({ verdict: said.found, ...about }), null);
      if (back >= BACK) return (this.letThrough(work, files, said.why, () => note({ verdict: "let-through", ...about })), null);
      note({ verdict: "back", ...about });
      return words(files);
    } catch (error) {
      if (signal.aborted) throw error;
      note({ verdict: "unproven", why: (error instanceof Error ? error.message : String(error)).slice(0, 1000), ms: store.now() - began });
      return null;
    } finally {
      goOn?.();
    }
  }

  /** Why nothing is run for this work, or null. Only its plan and the files it changed say so, never its builder. */
  private exempt({ task, changed }: Work, tests: readonly string[], there: ReadonlySet<string>): string | null {
    const { store } = this.engine;
    const code = changed.filter((f) => !ofTests(f.path) && !WORDS.test(f.path));
    if (code.length === 0) return "it changes no code";
    // Its tests only stop asking for what is gone. That it is gone, nothing but its absence shows. No line of code may be new, nor a file that has no lines, such as a picture or a program: Git counts none in those.
    const gone = (f: Work["changed"][number]): boolean => !there.has(f.path);
    if (code.some(gone) && code.every((f) => gone(f) || (f.added === 0 && f.removed > 0))) return "it only takes code away";
    const { brief, kind } = store.one("select brief, kind from tasks where id = ?", task)!;
    if (kind === "pull" || store.setting(`taken.${task}`) !== null) return "it takes over work that was finished elsewhere";
    if (marked(brief, SAME)) return "its plan says that it is meant to change nothing";
    // Another task's builder may have proposed this one, and a builder's word counts for nothing here, unless the orchestrator said it since.
    const proposed = store.one("select 1 from events where type = 'planning.made' and ref = ? and json_extract(data, '$.by') is not null", task) !== undefined;
    const since = store.one("select 1 from events where type = 'planning.untested' and ref = ?", task) !== undefined;
    if (marked(brief, NO_TEST) && (!proposed || since)) return "its plan says that no test can show it";
    return tests.length === 0 ? NO_NEW : null;
  }

  /** Runs the tests on the task's base, with all that belongs to tests as the change has it. */
  private async without({ attempt, base, sha, changed }: Work, tests: Work["changed"], signal: AbortSignal): Promise<Said> {
    // A new file fails most likely and soonest, since what it is about is not there yet. After those come the ones that grew most.
    const before = new Set(await this.repo.list(base)), all = [...tests].sort((a, b) => Number(before.has(a.path)) - Number(before.has(b.path)) || b.added - a.added);
    const able = all.filter((f) => testCommand(this.project, f.path) !== null), order = able.slice(0, MOST);
    // With a test left out it can never be said that all of them pass there. The others still show whether one fails, for the figures.
    const left = [...all.filter((f) => !order.includes(f)), ...changed.filter((f) => f.added > 0 && !TEST.test(f.path) && OTHER.test(f.path))];
    if (order.length === 0) return { found: "unproven", why: `the project does not say how to run ${all[0].path} by itself`, runs: 0, ran: 0 };
    const path = await this.repo.at(bareOf(attempt), base);
    let runs = 0, ran = 0;
    try {
      const head = await this.repo.bring(path, sha, changed.map((f) => f.path).filter(ofTests));
      for (const { path: file } of order) {
        const most = RUN_MS - ran;
        if (most <= 0) return { found: "unproven", why: "its tests take too long to run them all", runs, ran };
        const { passed, out, ms = 0 } = await this.checks.once(path, testCommand(this.project, file)!, signal, { sha: head, files: [] }, false, undefined, most);
        signal.throwIfAborted();
        runs += 1, ran += ms;
        // A file that cannot load there, because what it imports is new, is named as failed too. A run that names no failed test is a broken setup.
        const failed = passed === false && !starved(out) ? failedLines(out) : [], late = out.match(LATE)?.length ?? 0;
        if (failed.length > late) return { found: "fails", why: failed[0], runs, ran };
        const none = passed === null ? "it did not finish" : !passed ? (failed.length > 0 ? "it only ran out of time" : "it failed, and named no test") : idle(out) ?? (passedAlone(out) ? null : "it showed no test that passed");
        if (none !== null) return { found: "unproven", why: `${file}: ${none}`, runs, ran };
      }
      if (left.length > 0) return { found: "unproven", why: `${runs} pass without the change, and ${left.length} more were not run, such as ${left[0].path}`, runs, ran };
      return { found: "passes", why: "every one of them passes without the change", runs, ran };
    } finally {
      // A folder that stays behind changes nothing about what was found. The next start clears it away.
      await this.repo.drop(path).catch((error: Error) => this.engine.store.event("bites.folder-left", attempt, { why: error.message.slice(0, 500) }));
    }
  }

  /** How often this task was sent back for this. */
  private back({ task }: Work): number {
    return this.engine.store.one("select count(*) n from events where type = 'bites.ended' and ref = ? and json_extract(data, '$.verdict') = 'back'", task)!.n;
  }

  /** It was sent back for this and goes on without a test that proves it. The orchestrator hears of it once, and the owner does not. */
  private letThrough(work: Work, files: readonly string[], why: string, note: () => void): void {
    const { store } = this.engine, { task } = work, times = this.back(work), told = store.one("select 1 from events where type = 'bites.told' and ref = ?", task) !== undefined;
    store.tx(() => {
      note();
      if (told) return;
      store.event("bites.told", task, { why });
      this.engine.toLead({ by: "harness", text: `[harness] No new test of ${task} is known to fail without its change, so none shows that it works. It was sent back for that ${times === 1 ? "once" : `${times} times`} and goes on now, to its review and the full tests. What was found last: ${why}.${files.length === 0 ? "" : `\n\n${list(files)}`}

If that matters here, send it back with what a test should prove. If the work is meant to change nothing that anyone could notice, there is nothing to do. This is yours to settle and not the owner's.` });
    });
  }
}

const list = (files: readonly string[]): string => files.map((f) => `- ${f}`).join("\n");
const words = (files: readonly string[]): string => `Your tests prove nothing yet: every test file you added or changed also passes on the code without your change.
${list(files)}
Add or sharpen a test so that it fails without your change, and for the reason your task is about. Do not make one fail there for another reason, such as an import of a name that only your change has. If no test can show it, or your task is meant to change nothing that anyone could notice, ask the orchestrator with ask_lead: only the plan can say so.`;

/** What it did over some days, for whoever decides whether it stays on. */
export function bitten(store: Store, days: number): object {
  const all = store.all("select ref, data from events where type = 'bites.ended' and at >= ?", store.now() - days * DAY).map((e) => ({ task: e.ref as string, ...JSON.parse(e.data) }));
  const of = (verdict: string): any[] => all.filter((e) => e.verdict === verdict), tasks = (some: readonly any[]): number => new Set(some.map((e) => e.task)).size;
  const tried = all.filter((e) => e.verdict !== "exempt"), added = [...Map.groupBy(tried, (e) => e.task).values()].map((es) => es.reduce((n, e) => n + (e.ms ?? 0), 0));
  const seconds = (ms: number): number => Math.round(ms / 100) / 10;
  return { tasks_tried: tasks(tried), tasks_sent_back: tasks(of("back")), times_sent_back: of("back").length, let_through: tasks(of("let-through")), could_not_be_told: tasks(of("unproven")), exempt: tasks(of("exempt")),
    middle_seconds_added_to_a_task: added.length === 0 ? null : seconds(at(added, 0.5)), slowest_tenth_seconds_added: added.length === 0 ? null : seconds(at(added, 0.9)),
    test_runs: tried.reduce((n, e) => n + (e.runs ?? 0), 0), minutes_of_tests: Math.round(tried.reduce((n, e) => n + (e.ran ?? 0), 0) / 6000) / 10 };
}
