// What Hamlet learns from a bug that got past it. A repair is traced to the change that brought the bug, by the lines it replaced, and its builder
// names the smallest test that would have proved that change wrong on its own day, and the question that leads to such a test. Code runs that
// test on the change, where it must fail, and on the repair, where it must pass. What keeps coming back shows in `learned`.
// When one question has led to several, the orchestrator may have a fixed check built for it, which lands only on the owner's own yes.
// No repair waits for this: it is asked once, sent back once at most, and then goes on with what is known.
import { isApp } from "./audit/history.ts";
import { FAULT, LEAST, SEEN, SHARE } from "./audit/rules/quality.ts";
import { bareOf, ofTests } from "./bites.ts";
import type { Flag } from "./asks.ts";
import type { Checks } from "./checks.ts";
import { Refused, type Engine } from "./engine.ts";
import { failedLines, passedAlone, starved } from "./flaky.ts";
import { leftOut } from "./part-test.ts";
import { ruleOn } from "./planning.ts";
import type { Project } from "./project.ts";
import { idle, testCommand } from "./proofs.ts";
import type { FileDiff, Repo } from "./repo.ts";
import { BY_TYPE, type Reader, type Store } from "./store.ts";

const DAY = 86_400_000, LONG = 600, EXAMPLES = 5;
/** So many proven bugs behind one question, over so many days, are a pattern. */
const PATTERN = 5, WITHIN = 30;
/** The longest that both runs may take together, waiting for room included, and the longest that one may run. */
const ALL_MS = 10 * 60_000, RUN_MS = 3 * 60_000;

/** The questions that led to past bugs, drawn from real ones that were worked backwards. */
export const LEADS_TO = {
  "another-way": "ask for the same thing another way: in reverse order, twice, after coming back, saved with nothing touched. Does the answer move?",
  "fail-late": "let all go well up to one step, then let that one fail or never answer. What does the person see, and does it match what is stored?",
  "join-halves": "run the two sides together, and not each against a stand-in. Do they fit?",
  "who-else": "find who else works out the same thing, and give all of them the same data. Do they agree?",
  "stored-already": "put in what is stored already and no test holds: old values, half-finished forms, a record that is missing. Does it hold up?",
  "one-of-many": "try one of many, and not only none and all. Do the words on the screen still fit?",
  other: "none of these: say in `question` which one does",
} as const;
export type Question = keyof typeof LEADS_TO;

/** What a builder wrote down. `file` is null when no test can show it, and `why` then says why. */
type Told = Readonly<{ file: string | null; why: string; claim: string; passed: string; kind: Question; question: string }>;
/** The change that brought a bug, and how many of the replaced lines it had written. */
type Culprit = Readonly<{ sha: string; task: string; title: string; lines: number; of: number }>;
type Work = Readonly<{ task: string; attempt: string; base: string; sha: string; changed: readonly Pick<FileDiff, "path">[] }>;
type Run = "passes" | "fails" | Readonly<{ unclear: string }>;

/** A test that could not even begin on the old code says nothing about the bug. */
const UNLOADED = /Failed to resolve import|Cannot find (?:module|package)|does not provide an export named|ERR_MODULE_NOT_FOUND|^\s*Tests\s+no tests|is not (?:a function|defined|a constructor)/im;
const PLAIN = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];

const last = (store: Reader, type: string, task: string): any => { const e = store.one("select data from events where type = ? and ref = ? order by seq desc limit 1", type, task); return e && JSON.parse(e.data); };

/** The one change that wrote most of the app's lines this work replaces, when Hamlet landed it. Null when none stands out, as for a repair that only adds lines. */
export async function broughtBy(repo: Repo, app: string, { task, base, sha }: Pick<Work, "task" | "base" | "sha">): Promise<Culprit | null> {
  const wrote = new Map<string, number>();
  let of = 0;
  for (const patch of (await repo.git(app, "diff", ...PLAIN, "-M", "-U0", base, sha)).split(/^(?=diff --git )/m)) {
    const [head, ...hunks] = patch.split(/^(?=@@ -)/m), name = /^--- a\/(.*?)\t?$/m.exec(head)?.[1];
    if (name === undefined || !isApp(name)) continue;
    // A line that only moved, or is empty, was not replaced.
    const gone = hunks.flatMap((h) => {
      const at = Number(/^@@ -(\d+)/.exec(h)![1]), lines = h.split("\n").slice(1), stays = new Set(lines.filter((l) => l[0] === "+").map((l) => l.slice(1).trim()));
      return lines.filter((l) => l[0] === "-").flatMap((l, i) => { const text = l.slice(1).trim(); return text === "" || stays.has(text) ? [] : [at + i]; });
    });
    if (gone.length === 0) continue;
    of += gone.length;
    for (const l of (await repo.git(app, "blame", "-w", "--line-porcelain", ...gone.map((n) => `-L${n},${n}`), base, "--", name)).split("\n")) {
      const by = /^([0-9a-f]{40}) \d+ \d+/.exec(l)?.[1];
      if (by !== undefined) wrote.set(by, (wrote.get(by) ?? 0) + 1);
    }
  }
  const [most] = [...wrote].sort((a, b) => b[1] - a[1]);
  if (most === undefined || most[1] < LEAST || most[1] < SHARE * of) return null;
  const words = (await repo.commitOf(most[0])).words, by = /^Task: (\S+)$/m.exec(words)?.[1];
  return by === undefined || by === task ? null : { sha: most[0], task: by, title: words.split("\n")[0], lines: most[1], of };
}

export class Missed {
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

  /** What a builder is asked once its repair stands, or null. Before its checks run, so that they run once over all of it. */
  async ask(work: Work): Promise<string | null> {
    const { store } = this.engine, { task } = work, most = this.project.planning?.missed ?? 0;
    if (!ruleOn(this.project, store, "missed") || last(store, "missed.asked", task) !== undefined) return null;
    const row = store.one("select title, brief, exists (select 1 from findings f where f.taken = t.id) listed from tasks t where id = ?", task)!, words = `${row.title}\n${row.brief}`;
    // What a review had found already did not get past.
    if (row.listed || !FAULT.test(words.slice(0, 900)) || SEEN.test(words.slice(0, 1500))) return null;
    if (store.one(`select count(*) n from events where ${BY_TYPE} and type = 'missed.asked' and at > ?`, store.now() - DAY)!.n >= most) return null;
    let by: Culprit | null;
    try {
      by = await broughtBy(this.repo, this.project.repo, work);
    } catch (error) {
      store.event("missed.untraced", task, { why: (error instanceof Error ? error.message : String(error)).slice(0, 500) });
      return null;
    }
    if (by === null || leftOut(store, "missed", task)) return null;
    store.event("missed.asked", task, { attempt: work.attempt, by: by.sha, from: by.task, title: by.title, lines: by.lines, of: by.of });
    return asking(by);
  }

  /** Runs the test that was named on both sides, once the work's own checks have passed. What to tell its builder, or null when the work goes on. */
  async prove(work: Work, signal: AbortSignal): Promise<string | null> {
    const { store } = this.engine, { task } = work, asked = last(store, "missed.asked", task);
    if (asked === undefined || last(store, "missed.ended", task) !== undefined || !ruleOn(this.project, store, "missed")) return null;
    const told: Told | undefined = last(store, "missed.told", task), began = store.now();
    const end = (verdict: string, why = ""): null => (store.event("missed.ended", task, { verdict, by: asked.by, from: asked.from, ...(told ?? {}), ...(why === "" ? {} : { because: why }), ms: store.now() - began }), null);
    if (told === undefined) return end("silent");
    if (told.file === null) return end("none");
    const clock = this.engine.clocks.get(work.attempt), goOn = clock?.hold();
    let wrong: string;
    try {
      const both = AbortSignal.any([signal, AbortSignal.timeout(ALL_MS)]), then = await this.run(work, told.file, asked.by, both);
      const now = then === "fails" ? await this.run(work, told.file, work.sha, both) : null;
      if (now === "passes") return (store.tx(() => (end("proven"), this.pattern(told.kind))), null);
      wrong = then === "passes" ? "it passes on the change that brought the bug, so it would not have shown it" : then !== "fails" ? `on the change that brought the bug, ${then.unclear}` : now === "fails" ? "it fails on your repair too" : `on your repair, ${now!.unclear}`;
    } catch (error) {
      if (signal.aborted) throw error;
      return end("unproven", (error instanceof Error ? error.message : String(error)).slice(0, 500));
    } finally {
      goOn?.();
    }
    if (last(store, "missed.back", task) !== undefined) return end("unproven", wrong);
    store.event("missed.back", task, { attempt: work.attempt, file: told.file, why: wrong, ms: store.now() - began });
    return `The test you named with the missed tool does not show the bug yet: ${told.file}: ${wrong}.
It runs on commit ${String(asked.by).slice(0, 12)} with the test files of your work, so it may use only what the code had then. Mend it and name it again with the missed tool, or say there why no test can show it. This is asked once: after that your repair goes on.`;
  }

  /** Tells the orchestrator once enough bugs of a kind are proven, and again only after as many new ones. */
  private pattern(kind: Question): void {
    const { store } = this.engine, bugs = newOf(store, kind);
    if (kind === "other" || bugs.length < PATTERN) return;
    store.event("missed.pattern", kind, { bugs: bugs.map((b) => b.task) });
    this.engine.toLead({ by: "harness", text: `[harness] One kind of bug keeps getting past, ${kind}: ${bugs.length} proven in the last ${WITHIN} days, and one question leads to all of them: ${LEADS_TO[kind]}

${bugLines(bugs)}

See whether one fixed check, which knows nothing of these bugs, would have stopped several of them without stopping good work. If so, have it built with build_check. It is tried on past changes and lands only when the owner says yes to it on a card. If not, say why in a line and leave it. This is yours to settle: the owner hears of it once the check has figures to show.` });
  }

  /** One test file on one commit, with all that belongs to tests as the work has it. */
  private async run({ attempt, sha, changed }: Work, file: string, at: string, signal: AbortSignal): Promise<Run> {
    const command = testCommand(this.project, file);
    if (command === null) return { unclear: "the project does not say how to run this file by itself" };
    if (!(await this.repo.list(sha)).includes(file)) return { unclear: "the file is not in your work" };
    const path = await this.repo.at(bareOf(attempt), at);
    try {
      const head = at === sha ? sha : await this.repo.bring(path, sha, [...new Set([file, ...changed.map((f) => f.path).filter(ofTests)])]);
      const { passed, out } = await this.checks.once(path, command, signal, { sha: head, files: [] }, false, undefined, RUN_MS);
      if (passed === null || starved(out)) return { unclear: "it did not finish" };
      if (passed) { const none = idle(out) ?? (passedAlone(out) ? null : "it showed no test that passed"); return none === null ? "passes" : { unclear: none }; }
      if (UNLOADED.test(out)) return { unclear: "it stops on something that is not there, and not on the bug" };
      return failedLines(out).length > 0 ? "fails" : { unclear: "it failed and named no test" };
    } finally {
      await this.repo.drop(path).catch((error: Error) => this.engine.store.event("missed.folder-left", attempt, { why: error.message.slice(0, 500) }));
    }
  }
}

const asking = (by: Culprit): string => `Your repair replaces ${by.lines} lines that came with "${by.title}" (commit ${by.sha.slice(0, 12)}, task ${by.task}). That change passed every test and review, so this bug got past. Before you stop, work it backwards, so that the next one is caught:
1. Read that change with git show ${by.sha.slice(0, 12)}. What did it claim that was not so, and why did its tests pass all the same?
2. Name the smallest test that would have proved it wrong on that day. The test of your repair will often do. If it does not, add one. It must fail on that commit because of the bug, so it may use only what the code had then, and it must pass on your repair. Both are run.
3. Write it down with the missed tool, with the question that leads to this test for someone who does not know the bug.
If that change did not bring this bug, or no test can show it, say so with the tool and leave file out. Change nothing else for this, and keep it short: your repair does not wait for a better answer.`;

const flat = (text: unknown): string => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LONG);
/** Writes down what a builder says of the bug it repaired. */
export function tell(store: Store, task: string, args: any): string {
  if (last(store, "missed.asked", task) === undefined) throw new Refused(["nobody asked this of your task"]);
  if (last(store, "missed.ended", task) !== undefined) throw new Refused(["this is settled for your task, and nothing more is needed"]);
  const file = flat(args.file).replace(/^\.\//, "") || null, told: Told = { file, why: flat(args.why), claim: flat(args.claim), passed: flat(args.passed), kind: args.kind, question: flat(args.question) };
  if (!Object.hasOwn(LEADS_TO, String(told.kind))) throw new Refused([`kind is one of ${Object.keys(LEADS_TO).join(", ")}`]);
  if (file === null && told.why === "") throw new Refused(["name the test in file, or say in why that no test can show it"]);
  if (file !== null && [told.claim, told.passed, told.question].includes("")) throw new Refused(["say in claim what was not so, in passed why the tests passed all the same, and in question what leads to this test"]);
  store.event("missed.told", task, told);
  return file === null ? "Written down. Your repair goes on." : "Written down. When you stop, the test is run on that change and on your repair.";
}

/** What came of it over some days: how each case ended, and the proven ones by the question that leads to them, the most common first. */
export function learned(store: Reader, days: number): Readonly<{ asked: number; proven: number; not_proven: number; no_test_can_show_it: number; not_answered: number; /** Of the turns that came of asking, and of sending a test back. */ cost: Readonly<{ turns: number; tokens: number; new_tokens: number; builder_minutes: number; test_minutes: number }>; questions: readonly object[] }> {
  const since = store.now() - days * DAY, of = (type: string): any[] => store.all(`select ref, data from events where ${BY_TYPE} and type = ? and at >= ? order by seq desc`, type, since).map((e) => ({ task: e.ref, ...JSON.parse(e.data) }));
  const ended = of("missed.ended"), count = (verdict: string): number => ended.filter((e) => e.verdict === verdict).length;
  const turns = store.all(`select (select w.data from events w where w.type = 'worker.turn' and w.ref = json_extract(e.data, '$.attempt') and w.seq > e.seq order by w.seq limit 1) turn from events e where e.${BY_TYPE} and e.type in ('missed.asked', 'missed.back') and e.at >= ?`, since).flatMap((e) => (e.turn === null ? [] : [JSON.parse(e.turn)]));
  const sum = (some: readonly any[], what: string): number => some.reduce((n, d) => n + (d[what] ?? 0), 0), minutes = (ms: number): number => Math.round(ms / 6000) / 10;
  const questions = [...Map.groupBy(ended.filter((e) => e.verdict === "proven"), (e) => e.kind as Question)].sort(([, a], [, b]) => b.length - a.length)
    .map(([kind, some]) => ({ kind, asks: LEADS_TO[kind], times: some.length, bugs: some.slice(0, EXAMPLES).map((e) => ({ repair: e.task, brought_by: e.from, test: e.file, claim: e.claim, passed_because: e.passed, question: e.question })) }));
  return { asked: of("missed.asked").length, proven: count("proven"), not_proven: count("unproven"), no_test_can_show_it: count("none"), not_answered: count("silent"), cost: { turns: turns.length, tokens: sum(turns, "tokens"), new_tokens: sum(turns, "fresh"), builder_minutes: minutes(sum(turns, "ms")), test_minutes: minutes(sum([...ended, ...of("missed.back")], "ms")) }, questions };
}

/** The proven bugs of a kind since the orchestrator was last told of it, the newest first. */
function newOf(store: Reader, kind: Question): any[] {
  const told = store.one("select max(seq) seq from events where type = 'missed.pattern' and ref = ?", kind)!.seq ?? 0;
  return store.all(`select ref, data from events where ${BY_TYPE} and type = 'missed.ended' and seq > ? and at >= ? and json_extract(data, '$.verdict') = 'proven' and json_extract(data, '$.kind') = ? order by seq desc`, told, store.now() - WITHIN * DAY, kind).map((e) => ({ task: e.ref, ...JSON.parse(e.data) }));
}
const bugLines = (bugs: readonly any[]): string => bugs.map((b) => `- ${b.from} (commit ${String(b.by).slice(0, 12)}) claimed: ${b.claim} Its tests passed because: ${b.passed} Repaired by ${b.task}, test ${b.file}.`).join("\n");

/** What the builder of a fixed check is given: the orchestrator's words, the bugs of the kind it is for, and how it is to be tried. */
export function checkBrief(store: Reader, kind: string, ask: string): string {
  const pattern = last(store, "missed.pattern", kind);
  if (pattern === undefined) throw new Refused(["no kind of bug with that name has come back often enough. You are told when one has"]);
  if (ask.trim() === "") throw new Refused(["say in ask what the check does and where it belongs"]);
  const bugs = (pattern.bugs as string[]).map((task) => ({ task, ...last(store, "missed.ended", task) }));
  return `${ask.trim()}

This is a check of every change from now on, against a kind of bug that keeps getting past. The question behind it: ${LEADS_TO[kind as Question]}

${bugLines(bugs)}

Build it so that it knows nothing of these bugs by name. Then try it on past work, in folders of its own outside the repo's files: on each commit above, where the bug is there, on the repair of each, and on the last 20 changes on main that none of this is about. End with these figures in plain words, for someone who does not read code: how many of the ${bugs.length} bugs it stops, how many of the repairs and of the 20 it stops, which of those stops were wrong and why, and how long it takes. Report what you ran and nothing you expect. It lands only on the owner's yes, who decides by these figures.`;
}
/** Marks a task as one that builds such a check. */
export const markCheck = (store: Store, task: string, kind: string): void => store.event("missed.check", task, { kind });
/** What holds such a task's change until the owner has said yes to it, whatever else it does. No second reader can clear it. */
export const checkFlags = (store: Reader, task: string): Flag[] =>
  (last(store, "missed.check", task) === undefined ? [] : [{ part: "scope", path: "", why: "adds a check that every later change must pass", clear: false }]);
