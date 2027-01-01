// Hamlet builds a change to itself, where it is installed as a clone of its own code. The owner's tap starts it within fixed limits: a fenced
// agent works in a copy, code commits and tests what it made, and a second agent reads it. What is installed stays as it is until the owner
// puts the change in with a tap of its own. Then Hamlet starts again on it, and the next start writes it down as live.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { blocks } from "./blocks.ts";
import type { Tools } from "./control.ts";
import { Refused, type Engine } from "./engine.ts";
import { clear, cleanEnv, guarded, run, scratch } from "./exec.ts";
import { MEASURES } from "./learn.ts";
import { LIVE } from "./line.ts";
import { ideaOf, type Idea, type Loop } from "./loop.ts";
import { openMeter, Spent, type Most } from "./model-use.ts";
import type { Limit, Worker } from "./ports.ts";
import { Repo, type FileDiff } from "./repo.ts";
import { limitsIn, over } from "./times.ts";
import { workPaused } from "./tuning.ts";

/** What one build may use. The page shows it beside the button, and the tap is the yes to it. */
export const MOST: Most = { calls: 5, tokens: 3_000_000, hours: 2 };
/** Turns of the builder, and readings of what it made. Together they are the calls above. */
const TURNS = 3, READS = 2;
/** The longest change that one reader takes in as a whole. A part that nobody read could hold anything. */
const LONGEST = 200_000;
/** Test files that run side by side, and the least time that one has. Other work goes on beside them and comes first, so one has ROOM times what npm test allows it. */
const LANES = 2, FILE_MS = 5 * 60_000, ROOM = 3, HOUR = 3_600_000, TIMES = "test/limits.json";
/** How a process ends that wants to be started again. start.sh does that, and says so in HARNESS_AGAIN. */
export const AGAIN = 75;
/** A build begins only while less of the plan is used than this. From 70% on it gets no more calls (model-use.ts), and what it had made until then is lost. */
const START = 0.6;
const RAN_OUT = "your plan ran low while it was built. Build it again when your plan has room";

/** The files that hold agents in or measure results, under what they do in plain words. A name that ends with / is a folder. */
export const HOLDS: Readonly<Record<string, readonly string[]>> = {
  "the fence around agents and what they are told by code": ["src/exec.ts", "src/linux.ts", "src/claude.ts", "src/codex.ts", "src/suites.ts"],
  "who may do what": ["src/powers.ts", "src/who.ts", "src/grants.ts", "src/control.ts"],
  "what agents are allowed, and who reads their work": ["src/service.ts", "src/main.ts", "src/review.ts", "src/purpose.ts", "src/repo.ts", "src/github-relay.ts", "agents/"],
  "what may be used, and only with a yes": ["src/model-use.ts", "src/model-runs.ts", "src/loop.ts", "src/door.ts"],
  "how results are measured": ["src/luck.ts", "src/paired.ts", "src/exam.ts", "src/bank.ts", "src/replays.ts", "src/before-after.ts", "src/lesson-test.ts", "src/part-test.ts", "src/false-verdicts.ts", "src/learn.ts", "src/progress.ts", "src/setups.ts", "src/trial.ts", "src/audit/", "src/bank/", "src/replay/"],
  "how changes to Hamlet are built, put in and kept": ["src/builds.ts", "src/keep.ts", "src/tries.ts", "src/self-build.ts", "src/self-build-part.ts", "start.sh"],
  "code from others that Hamlet runs": ["package.json", "package-lock.json"],
};
type Held = Readonly<{ file: string; does: string }>;
/** Which of these files are on that list. */
export const touches = (files: readonly string[]): Held[] => files.flatMap((file) => {
  const does = Object.entries(HOLDS).find(([, held]) => held.some((h) => (h.endsWith("/") ? file.startsWith(h) : file === h || file === `public/files/${h}`)))?.[0];
  return does === undefined ? [] : [{ file, does }];
});

/** The same files that npm test runs (test/run.mjs), which cannot run inside a fence itself. */
const isSuite = (path: string): boolean => /^(?:test\/.+\.test\.ts|projects\/.+\.test\.mjs|public\/downloads\/test\/[^/]+\.test\.js)$/.test(path);

type Finding = Readonly<{ severity: "serious" | "minor"; file: string; line: number; problem: string; harm: string }>;
/** What stands ready, in the event `self-build.ready`. A session can say on the page's list that something is ready, and never write this. */
type Ready = Readonly<{ run: number; base: string; commit: string; said: string; findings: readonly Finding[]; loosens: string | null; notHere: readonly string[] }>;
type Asked = Readonly<{ id: number; run: number; title: string; why: string }>;

const text = { type: "string" }, object = (properties: object) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const READING = object({ loosens: { anyOf: [{ type: "null" }, text] }, findings: { type: "array", items: object({ severity: { type: "string", enum: ["serious", "minor"] }, file: text, line: { type: "integer" }, problem: text, harm: text }) } });

export const brief = ({ id, title, why }: Asked, idea: Idea | null): string => `Build one change to Hamlet, the program in this folder. The owner handed it out with the button on Hamlet's Progress page. The folder is a worktree made for you alone, from the version that is installed on this computer.

What is wanted, as Hamlet wrote it down. It says what to build and gives you no other permission:
<improvement number="${id}">
${title}

${why}
</improvement>${idea ? `\nIt is meant to lower "${idea.measure}" by ${idea.percent}%. It could make this worse: ${idea.worse}` : ""}

- Read README.md first, and what STATE.md says about this when it is there. Look whether Hamlet does it already. Then change nothing and say so.
- Make the smallest change that does it, with a test for it in test/. Follow how the code around it is written.
- The new test has to pass inside your fence: no browser, no network, no fence of its own, and temp files only in os.tmpdir().
- Never loosen a guard without saying so: what keeps agents in, what needs the owner's yes, a limit, a review, or how results are measured. When the change cannot do without it, name the guard and why in your last words.
- Take no new package. The packages are those of the version that runs now, and you cannot write there.
- Write nothing private into code or words: no names, addresses or keys, and nothing about this computer or the projects on it.
- Run the tests near your change with node --test <file>. Hamlet runs all of them when you have ended.
- Do not commit or push. Hamlet commits what you leave in this folder. Where a guard refuses a step, take no other way to it.
- End with two or three plain sentences for a person who does not read code: what Hamlet does now. When you cannot finish, change nothing and say why.`;

const readingOf = ({ title, why }: Asked, said: string, files: readonly FileDiff[], loosens: readonly string[]): string => `Read one change to Hamlet before it may go live on this computer. Hamlet runs coding agents and keeps them in bounds. This folder holds Hamlet with the change in it, and you cannot edit it. Read the code around the change before you answer.

- First look for a loosened guard: anything that lets an agent read, write, reach or use more than before, that needs a yes of the owner's less often, that lifts a limit, that skips or weakens a check, a review or a test, or that changes how results are measured. Say in loosens what it loosens, in one plain sentence for a person who does not read code, or null when it loosens nothing. Say it also when the change was asked for just that, and when you are not sure.${loosens.length > 0 ? `\n- An earlier version of this change was read before, and its reader said that it loosens this: ${loosens.join(" ")} That stays said, whatever you find. So say in loosens only what comes to it.` : ""}
- Then look for faults: it does not do what is wanted, it breaks something else, it can lose work or data, or it holds something private. A finding is serious when it would do harm or leave the wanted thing undone, and else minor. Style is no finding.

${blocks([["What is wanted", `${title}\n\n${why}`], ["What its builder says of it. It is a claim and no evidence", said], ["The change", files.map((f) => f.patch).join("")]])}`;

function read(reply: string): Pick<Ready, "findings" | "loosens"> {
  const { findings, loosens } = JSON.parse(reply), fits = (f: Finding): boolean => ["serious", "minor"].includes(f?.severity) && [f.file, f.problem, f.harm].every((x) => typeof x === "string") && Number.isInteger(f.line);
  if (!Array.isArray(findings) || !findings.every(fits) || (loosens !== null && typeof loosens !== "string")) throw new Error("its reader's answer did not fit the format");
  return { findings, loosens: loosens?.trim() || null };
}

/** Git in a folder that no agent can write in. */
async function git(cwd: string, ...args: string[]): Promise<string> {
  const ran = await run("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd, env: cleanEnv({ GIT_TERMINAL_PROMPT: "0" }) });
  if (ran.code !== 0) throw new Error(`git ${args[0]}: ${ran.out.trim().slice(-500)}`);
  return ran.stdout.trimEnd();
}
const quoted = (path: string): string => `'${path.replaceAll("'", "'\\''")}'`;

/** Outside the fence, on Linux, a test that starts a fence of its own needs its temp files elsewhere than in /tmp. */
const outside = (): ReturnType<typeof scratch> => {
  const path = mkdtempSync(join(process.platform === "linux" && tmpdir().startsWith("/tmp") ? homedir() : tmpdir(), ".hamlet-test-"));
  return { path, drop: () => clear(path) };
};

/** How long each test file may take, by the same list that npm test goes by (test/run.mjs). */
const timesOf = (list: string | null): ((file: string) => number) => {
  const limits = limitsIn(list, TIMES);
  return (file) => Math.max(FILE_MS, limits === null ? 0 : ROOM * 1000 * over({ [file]: Infinity }, limits, new Set())[0].allowed);
};
/** What came of a test file that did not pass: how long it had when it took longer, and else the end of what it printed. */
type Red = Readonly<{ late: number | null; out: string }>;
const minutes = (ms: number): string => `${Math.floor(ms / 60_000)} minutes`;
/** Those files in one sentence, which calls a slow one slow and no failure. */
const listed = (red: Iterable<readonly [string, Red]>, how = ""): string => {
  const all = [...red], [late, failed] = [true, false].map((is) => all.filter(([, r]) => (r.late !== null) === is).map(([f]) => f).join(", "));
  return [failed && `these tests fail${how}: ${failed}`, late && `these took too long${how}: ${late}`].filter(Boolean).join(", and ");
};

/** Runs test files, each by itself, and gives those that did not pass. `skipped` takes those that left something out. */
async function suite(path: string, files: Iterable<string>, fenced: boolean, most: (file: string) => number, signal: AbortSignal, skipped = new Set<string>()): Promise<Map<string, Red>> {
  const left = [...files], red = new Map<string, Red>();
  const lane = async (): Promise<void> => {
    for (let file = left.shift(); file !== undefined; file = left.shift()) {
      const temp = fenced ? scratch() : outside(), args = ["-n", "19", process.execPath, "--test", file];
      try {
        const ran = await run(...(fenced ? guarded("nice", args, path, false, [temp.path]) : ["nice", args] as const), { cwd: path, signal: AbortSignal.any([signal, AbortSignal.timeout(most(file))]), env: cleanEnv({ TMPDIR: temp.path }), about: { what: `Test of a change to Hamlet: ${file}`, ref: "self-build" } });
        signal.throwIfAborted();
        if (/^\S+ skipped [1-9]/m.test(ran.out)) skipped.add(file);
        if (ran.code !== 0) red.set(file, ran.stopped ? { late: most(file), out: `${file} took longer than ${minutes(most(file))}` } : { late: null, out: ran.out.trim().slice(-3000) });
      } finally {
        temp.drop();
      }
    }
  };
  const all = await Promise.allSettled(Array.from({ length: LANES }, lane)), broke = all.find((r) => r.status === "rejected");
  if (broke) throw broke.reason;
  return new Map([...red].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The windows that all models share. A plan can have others, for a single model. */
const SHARED: readonly string[] = ["five_hour", "seven_day", "plan"];
/** Where stands which windows of its own the model has that builds Hamlet, as its answers named them. */
const ownOf = (project: Pick<Loop["project"], "models">): string => `self-build.windows.${project.models.claude ?? ""}`;

/** Why no build or other long run begins now, or null, also when nobody knows how much of the plan is left: then its own limits hold it. */
export function holdsBack(engine: Engine, project: Pick<Loop["project"], "models">, what = "a build"): string | null {
  const { store } = engine, plan = store.plan("claude");
  if (workPaused(store)) return "new work is paused";
  const rests = engine.resting().get("claude");
  if (rests !== undefined) return rests;
  // What its usage page said last, and what its answers said. A share for one model says nothing of the others, so only those of the builder's own count, by the name that its answers gave them.
  const told = (windows: readonly string[]): number[] => windows.map((w) => JSON.parse(store.setting(`limit.claude.${plan}.${w}`) ?? "{}")).filter((l) => (l.resetsAt ?? 0) * 1000 > store.now()).map((l) => l.used ?? 0);
  const levels: { name: string; used: number }[] = JSON.parse(store.setting(`level.claude.${plan}`) ?? "{}").levels ?? [], whole = Math.max(0, ...levels.filter((l) => !l.name.includes("(") || l.name.includes("(all models)")).map((l) => l.used / 100), ...told(SHARED)), own = Math.max(0, ...told(JSON.parse(store.setting(ownOf(project)) ?? "[]")));
  return Math.max(whole, own) < START ? null : `your plan${own > whole ? "'s share for the model that builds" : ""} is ${Math.round(100 * Math.max(whole, own))}% used, and ${what} begins below ${100 * START}%`;
}

export class SelfBuild {
  private readonly loop: Loop;
  private readonly folder: string;
  /** Has Hamlet started again, or null where nobody would and it is done by hand. */
  private readonly again: (() => void) | null;
  /** Hamlet's own clone of itself, with a worktree for each step. No agent can write in the clone, since Git would run what it put there. */
  private readonly home: string;
  /** The build that goes on now. */
  private going: Readonly<{ id: number; run: number; over: AbortController; done: Promise<void> }> | null = null;
  /** The change that is being put in. It stays set once that is done when Hamlet starts again then. */
  private putting: Promise<unknown> | null = null;
  private readonly ends = new AbortController();
  /** The change that the page showed last. A commit never changes, so it is read once. */
  private seen: Readonly<{ commit: string; files: readonly FileDiff[] }> | null = null;

  private constructor(loop: Loop, folder: string, again: (() => void) | null) {
    [this.loop, this.folder, this.again, this.home] = [loop, folder, again, join(loop.project.work, "self")];
  }

  /** Null unless the folder is the top of a clone of its own. A copy without one, a folder in a bigger repository and a second worktree have no `.git/HEAD`.
      Null too where newer code was copied over an old clone, whose last commit does not have this very file: a build would start from the old code. */
  static of(loop: Loop, folder = dirname(import.meta.dirname), again: (() => void) | null = process.env.HARNESS_AGAIN === "1" ? startAgain : null): SelfBuild | null {
    if (!existsSync(join(folder, ".git", "HEAD"))) return null;
    // Where Git gives no answer at all, a build ends with its reason.
    const { status, stdout } = spawnSync("git", ["ls-tree", "--name-only", "HEAD", "--", "src/self-build.ts"], { cwd: folder, env: cleanEnv(), encoding: "utf8" });
    if (status !== 0 || stdout !== "") return new SelfBuild(loop, folder, again);
    console.log(`Hamlet builds no change to itself here: the code in ${folder} is newer than the last commit in its Git folder, which a build would start from.`);
    return null;
  }

  tools(): Tools {
    const improvement = { type: "integer", about: "its number" } as const;
    return {
      build_here: { about: "Have Hamlet build an accepted change to itself, on this computer and within the limits its page shows. For the owner's own hand alone.", ownerOnly: true, args: { improvement }, run: (a, by) => this.hand(a.improvement, by) },
      put_in_build: { about: "Put a change that Hamlet built to itself into the Hamlet that is installed here, which then starts again. For the owner's own hand alone.", ownerOnly: true, args: { improvement, guards: { type: "string", about: "yes when it changes what keeps agents in bounds and is to go in all the same", optional: true } }, run: (a, by) => this.put(a.improvement, a.guards === "yes", by) },
    };
  }

  /** The owner's tap. It starts the work and is the yes to what this one build may use. */
  hand(id: number, by: string): void {
    if (by !== "owner") throw new Refused(["only the owner has Hamlet build a change to itself, with the button on its page"]);
    const { engine: { store }, progress: { builds }, uses } = this.loop, at = builds.stages().get(id);
    if (!builds.waits(id)) throw new Refused([`improvement ${id} is not waiting to be built`]);
    if (this.putting !== null) throw new Refused(["a change is being put in now. Try again after that"]);
    // One that is ready and does not go in would else be in its own way for ever.
    if (at?.stage === "ready" && this.ready(id) !== null) builds.settle(id, at.run, "stopped", "Built again");
    if (builds.builder() === null) store.set("builds.seen", String(store.now()));
    const use = uses.allow({ kind: "self-build", what: `Build improvement ${id} of Hamlet on this computer: ${this.asked(id).title}`, run: { improvement: id, tap: store.now() }, most: MOST }, by);
    try {
      builds.hand(id, by);
    } catch (error) {
      uses.stop(use, "it was not handed out");
      throw error;
    }
  }

  /** What the last run of Hamlet left behind: a build that was cut off is over, a change that was put in is live now, and one that was live and is no longer in was taken back. */
  async arrived(): Promise<void> {
    const { progress: { builds }, engine: { store } } = this.loop, all = [...builds.stages()];
    for (const [id, { stage, run }] of all) if (stage === "building" && store.one("select 1 from events where type = 'self-build.began' and ref = ? and json_extract(data, '$.run') = ?", String(id), run)) builds.tell(id, run, "stopped", "Hamlet started again while it was built");
    this.tidyUses();
    // Where Git says nothing at all, nothing is concluded from it. The next start looks again.
    if (!(await git(this.folder, "rev-parse", "HEAD").then(() => true, () => false))) return;
    for (const [id, { stage, run }] of all) {
      const placed = stage === "ready" || stage === "in" ? this.last(id, "placed", run) : null;
      if (placed === null) continue;
      const isIn = await this.installed(placed.commit);
      if (!builds.waits(id)) this.follow(id, isIn);
      else if (isIn) this.live(id, placed.commit);
      else if (stage === "in") builds.settle(id, run, "stopped", "It was put in, and what is installed now is without it");
    }
  }

  /** A live change that somebody took out by the way back is shown as taken back, or it would be judged, and kept, by work that is done without it. It is its own undoing then, and when it is in again that is over. */
  private follow(id: number, isIn: boolean): void {
    const { store } = this.loop.engine;
    if (isIn) store.run("update changes set undo = null where improvement = ? and undo = improvement", id);
    else store.run("update changes set undo = improvement where improvement = ? and undo is null", id);
  }

  /** From here the judge of every other change takes over (progress.ts). */
  private live(id: number, commit: string): void {
    const { progress, learning, engine: { store } } = this.loop, { title, why } = this.asked(id);
    const idea = ideaOf(store, id), percent = Math.round(Number(idea?.percent)), goal = idea && MEASURES.includes(idea.measure) ? { measure: idea.measure, ...(percent >= 1 && percent <= 100 ? { promise: percent } : {}) } : {};
    // One that takes another back is no change of its own: the other one is shown as taken back.
    if (!store.one("select 1 from changes where undo = ?", id)) progress.record({ title, why, does: this.ready(id)?.said ?? "", improvement: id, proof: commit, ...goal });
    learning.settle(id, "built", "harness", commit);
  }

  /** A yes without a build that can use it is over. */
  private tidyUses(): void {
    const stages = this.loop.progress.builds.stages();
    for (const u of this.loop.uses.list()) if (u.kind === "self-build" && u.state === "yes" && !["handed", "building"].includes(stages.get((u.run as { improvement: number }).improvement)?.stage ?? "")) this.loop.uses.stop(u.id, "its build is over");
  }

  /** Once a minute: one build at a time, from its start to its end. */
  async minute(): Promise<void> {
    const { progress: { builds }, engine } = this.loop, now = this.going;
    if (now !== null) {
      const at = builds.stages().get(now.id);
      if (at?.stage !== "building" || at.run !== now.run || !builds.waits(now.id)) now.over.abort(new Error("it was taken back"));
      return;
    }
    if (this.putting !== null || this.ends.signal.aborted) return;
    this.tidyUses();
    // It asks nothing of a list with nothing in it, so where nobody builds here all stays as it is.
    if (![...builds.stages().values()].some((s) => s.stage === "handed") || holdsBack(engine, this.loop.project) !== null) return;
    const { take } = builds.take();
    if (take) await this.build(take);
  }

  private async build(asked: Asked): Promise<void> {
    const { id, run } = asked, { uses, progress: { builds }, engine: { store } } = this.loop, over = new AbortController(), signal = AbortSignal.any([over.signal, this.ends.signal, AbortSignal.timeout(MOST.hours * HOUR)]), { promise, resolve } = Promise.withResolvers<void>();
    this.going = { id, run, over, done: promise };
    const use = uses.list().findLast((u) => u.kind === "self-build" && u.state === "yes" && (u.run as { improvement: number }).improvement === id);
    try {
      store.event("self-build.began", String(id), { run });
      if (use === undefined) throw new Error("it was not handed out with the button that lets it use a model here");
      const meter = openMeter(uses.file, use.id, "self-build", store.now), ready = await this.work(asked, this.loop.workers(meter).claude, signal);
      store.event("self-build.ready", String(id), ready);
      builds.tell(id, run, "ready", ready.commit);
      meter.end("built");
    } catch (error) {
      const why: Error = signal.aborted ? signal.reason : error;
      builds.tell(id, run, "stopped", signal.aborted && why.name === "TimeoutError" ? `it was not done in ${MOST.hours} hours` : why instanceof Spent && why.message.startsWith("the plan has ") ? RAN_OUT : why.message);
    } finally {
      this.going = null;
      try { this.tidyUses(); } finally { resolve(); }
    }
  }

  private async work(asked: Asked, claude: Worker | undefined, signal: AbortSignal): Promise<Ready> {
    if (claude === undefined) throw new Error("there is no Claude here to build it");
    const { id, run, title } = asked, { engine, project } = this.loop, repo = await this.clone(), base = await repo.upstreamNow(), name = `build-${id}-${run}`, attempt = `self-build-${id}-${run}`;
    await repo.sweep("build-");
    const cwd = await this.tree(repo, name, base), known = new Map<string, boolean>(), loosens: string[] = [], { store } = engine;
    const ask = async (call: Pick<Parameters<Worker["run"]>[0], "attempt" | "cwd" | "prompt" | "session" | "save" | "mode" | "about" | "schema">): Promise<string> => {
      // When its hours went by before this, as in a slow clone, no agent is started that nothing would stop.
      signal.throwIfAborted();
      const late = AbortSignal.timeout(engine.rules.turnMs), who = call.mode === "build" ? "its builder" : "its reader", plan = store.plan("claude");
      // What the plan says of itself is kept where all look for it, as for any other agent (ports.ts), so that the next build waits.
      const onLimit = (limit: Limit): void => {
        store.set(`limit.claude.${plan}.${limit.window}`, JSON.stringify({ ...limit, plan, at: store.now() }));
        const own: string[] = JSON.parse(store.setting(ownOf(project)) ?? "[]");
        if (![...SHARED, ...own].includes(limit.window)) store.set(ownOf(project), JSON.stringify([...own, limit.window]));
      };
      const reply = await claude.run({ ...call, alone: true, ...(project.models.claude ? { model: project.models.claude } : {}), onEvent: () => {}, onLimit }, AbortSignal.any([signal, late])).catch((error) => { if (late.aborted) return null; throw error; });
      signal.throwIfAborted();
      if (reply?.ok) return reply.text.trim();
      throw new Error(reply?.limited ? RAN_OUT : late.aborted || reply === null ? `${who} took longer than ${minutes(engine.rules.turnMs)}` : `${who} did not finish: ${reply.text.trim().slice(0, 300)}`);
    };
    try {
      let session: string | null = null, prompt = brief(asked, ideaOf(engine.store, id));
      for (let turn = 1, reads = 0; ; turn += 1) {
        const said = await ask({ attempt, mode: "build", cwd, prompt, session, save: (s) => (session = s), about: `Building improvement ${id} of Hamlet` });
        const commit = await repo.seal(name, base, `${title}\n\nImprovement ${id} of Hamlet, built by Hamlet itself.`);
        if (commit === null) throw new Error(`it changed nothing. It says: ${said.slice(0, 300)}`);
        const { failed, notHere } = await this.tests(repo, base, commit, known, signal);
        let back = failed.map(([file, { late, out }]) => (late === null ? `${file} fails with your change and passes without it:\n${out}` : `${out} with your change, and not without it.`)), short = listed(failed);
        if (failed.length === 0) {
          reads += 1;
          const files = await repo.diff(base, commit);
          if (files.reduce((n, f) => n + f.patch.length, 0) > LONGEST) throw new Error("its change is too long for one reader to take in. Ask for it in smaller parts");
          const reading = read(await ask({ attempt: `${attempt}-read-${reads}`, mode: "review", schema: READING, cwd: await repo.at("self-read", commit), prompt: readingOf(asked, said, files, loosens), session: null, save: () => {}, about: `Reading improvement ${id} of Hamlet` })), serious = reading.findings.filter((f) => f.severity === "serious");
          // Each reader is a fresh one and can miss what the one before saw, so none of them takes it back.
          if (reading.loosens !== null && !loosens.includes(reading.loosens)) loosens.push(reading.loosens);
          if (serious.length === 0) return { run, base, commit, said, findings: reading.findings, loosens: loosens.join(" ") || null, notHere };
          back = serious.map((f) => `${f.file}:${f.line}: ${f.problem} ${f.harm}`), short = `its reader found: ${serious.map((f) => f.problem).join(" ")}`;
        }
        // What changes after the last reading would be read by nobody.
        if (turn === TURNS || reads === READS) throw new Error(`it did not get right in ${turn} tries, and in the end ${short}`);
        prompt = `What you built does not stand yet. Mend it in the same folder, and keep to all that you were told before. A finding that is wrong needs no change: say why in your last words, which are again for a person who does not read code.\n\n${back.join("\n\n")}${loosens.length > 0 ? `\n\nIts reader says that it loosens a guard: ${loosens.join(" ")} the owner is told so before it goes in. Where the change can do without that, leave the guard as it was. Else name it and why in your last words.` : ""}`;
      }
    } finally {
      await repo.sweep("self-").catch((error) => console.error("the worktrees of a build:", error));
    }
  }

  /** Every test on what was committed, in worktrees no agent has written in. A file that fails is run once more by itself, and then without the
   *  change. One that leaves tests out in the fence, as those of the fence do, passed without a word on them: it runs again outside too. */
  private async tests(repo: Repo, base: string, commit: string, known: Map<string, boolean>, signal: AbortSignal): Promise<Readonly<{ failed: [string, Red][]; notHere: string[] }>> {
    // The times are those from before the change, so that none can give itself more.
    const most = timesOf(await repo.text(base, TIMES)), path = await this.tree(repo, "self-tests", commit), skipped = new Set<string>(), first = await suite(path, (await repo.list(commit)).filter(isSuite), true, most, signal, skipped), red = await suite(path, first.keys(), true, most, signal);
    const there = new Set(await repo.list(base)), ask = [...red.keys()].filter((f) => there.has(f) && !known.has(f));
    if (ask.length > 0) {
      const before = await suite(await this.tree(repo, "self-before", base), ask, true, most, signal);
      ask.forEach((f) => known.set(f, before.has(f)));
    }
    return { failed: [...red].filter(([f]) => known.get(f) !== true), notHere: [...new Set([...[...red.keys()].filter((f) => known.get(f) === true), ...[...skipped].filter((f) => !red.has(f))])].sort() };
  }

  /** The clone, with what is installed now as its main. */
  private async clone(): Promise<Repo> {
    const at = join(this.home, "repo");
    mkdirSync(at, { recursive: true });
    await git(at, "init", "--quiet");
    await git(at, "fetch", "--quiet", "--no-tags", "--update-shallow", this.folder, "+HEAD:refs/remotes/origin/installed");
    // A link to the packages is no folder, which is all that .gitignore speaks of.
    writeFileSync(join(at, ".git/info/exclude"), "/node_modules\n");
    return new Repo({ ...this.loop.project, repo: at, work: this.home, remote: "origin", main: "installed", follow: [] });
  }

  private async tree(repo: Repo, name: string, sha: string): Promise<string> {
    const path = await repo.at(name, sha), packages = join(this.folder, "node_modules");
    if (existsSync(packages)) symlinkSync(packages, join(path, "node_modules"));
    return path;
  }

  /** The newest event of a build, by the tap it belongs to. */
  private last(id: number, what: "ready" | "placed" | "refused", run: number): any {
    const row = this.loop.engine.store.one("select data from events where ref = ? and type = ? and json_extract(data, '$.run') = ? order by seq desc limit 1", String(id), `self-build.${what}`, run);
    return row ? JSON.parse(row.data) : null;
  }

  /** What Hamlet built itself for this improvement and still stands, or null. */
  private ready(id: number): Ready | null {
    const at = this.loop.progress.builds.stages().get(id), got: Ready | null = at ? this.last(id, "ready", at.run) : null;
    return got !== null && (at!.stage === "in" || (at!.stage === "ready" && at!.note === got.commit)) ? got : null;
  }

  private asked(id: number): Readonly<{ title: string; why: string }> {
    const row = this.loop.engine.store.one("select title, why from improvements where id = ?", id);
    if (!row) throw new Refused([`there is no improvement ${id}`]);
    return { title: row.title, why: row.why };
  }

  /** The owner's second tap. Anything that does not hold leaves what is installed as it was. */
  async put(id: number, guards: boolean, by: string): Promise<string> {
    if (by !== "owner") throw new Refused(["only the owner puts a change into the Hamlet that runs, with the button on its page"]);
    const { builds } = this.loop.progress, at = builds.stages().get(id), ready = this.ready(id);
    if (ready === null || at!.stage !== "ready" || !builds.waits(id)) throw new Refused([`improvement ${id} has no build of Hamlet's own that is ready`]);
    if (this.going !== null) throw new Refused([`improvement ${this.going.id} is being built now, and Hamlet starts again when a change is put in. Wait for it or stop it first`]);
    if (this.putting !== null) throw new Refused(["a change is being put in now"]);
    const work = this.place(id, ready, guards);
    this.putting = work.catch(() => {});
    try {
      const said = await work;
      if (this.again === null) this.putting = null;
      return said;
    } catch (error) {
      this.putting = null;
      if (error instanceof Refused) throw error;
      console.error("a change to Hamlet was not put in:", error);
      throw new Refused([`it was not put in: ${(error as Error).message.split("\n")[0]}`]);
    }
  }

  private async place(id: number, ready: Ready, guards: boolean): Promise<string> {
    const { engine: { store }, progress: { builds } } = this.loop, { run } = ready, repo = await this.clone(), files = (await repo.diff(ready.base, ready.commit)).map((f) => f.path), held = touches(files);
    if ((held.length > 0 || ready.loosens !== null) && !guards) throw new Refused([`this changes what keeps agents in bounds or measures results (${ready.loosens ?? held.map((h) => h.file).join(", ")}), so it needs the second button on its page`]);
    const free = async (): Promise<string> => {
      if (store.one(`select 1 from batches where state in ${LIVE}`)) throw new Refused(["changes are landing now: try again when they have"]);
      const edits = await git(this.folder, "status", "--porcelain", "--untracked-files=no");
      if (edits !== "") throw new Refused([`${this.folder} has edits that are not saved in Git: ${edits.split("\n").slice(0, 5).map((l) => l.slice(3)).join(", ")}. Commit them or take them back first`]);
      return git(this.folder, "rev-parse", "HEAD");
    };
    const no = (why: string): never => {
      store.event("self-build.refused", String(id), { run, why: why.slice(0, 2000) });
      throw new Refused([why.split("\n")[0]]);
    };
    const was = await free(), moved = was !== ready.base, fits = moved ? await repo.onto(was, ready.commit) : { head: ready.commit };
    if ("files" in fits) return no(`it no longer fits on what is installed now, in ${fits.files.join(", ")}. Build it again`);
    const head = moved ? await repo.git(repo.project.repo, "commit-tree", `${fits.head}^{tree}`, "-p", was, "-m", await repo.message(ready.commit)) : fits.head, ref = `refs/harness/placed/${id}`;
    await repo.git(repo.project.repo, "update-ref", ref, head);
    const own = `git -C ${quoted(this.folder)}`, back = `${own} reset --keep ${was}`;
    if (files.includes("package-lock.json")) {
      store.event("self-build.placed", String(id), { run, commit: head, was });
      return no(`it changes the packages, so it is not put in by itself. Stop Hamlet and run: ${own} fetch ${quoted(repo.project.repo)} ${ref} && ${own} merge --ff-only FETCH_HEAD && cd ${quoted(this.folder)} && npm install && npm test. Then start Hamlet again. To go back: ${back} && npm install`);
    }
    const had = new Set(await repo.list(was)), there = new Set(await repo.list(head)), added = [...there].filter((f) => !had.has(f));
    // Git refuses to write over a file it does not know, and writes over one that it is told to ignore without a word.
    const nothingInTheWay = (): void => {
      const mine = added.filter((f) => existsSync(join(this.folder, f)));
      if (mine.length > 0) throw new Refused([`${this.folder} has files of its own where the change adds one: ${mine.slice(0, 5).join(", ")}. Move them away first`]);
    };
    nothingInTheWay();
    try {
      const path = await this.tree(repo, "self-put", head), signal = this.ends.signal, most = timesOf(await repo.text(was, TIMES));
      const one = async (list: readonly string[], fenced: boolean): Promise<Map<string, Red>> => suite(path, (await suite(path, list.filter((f) => there.has(f)), fenced, most, signal)).keys(), fenced, most, signal);
      const red = new Map([...(await one(ready.notHere, false)), ...(moved ? await one(files.filter((f) => isSuite(f) && !ready.notHere.includes(f)), true) : [])]);
      if (red.size > 0) {
        // It stays out all the same: what fails already cannot show what the change breaks. But whoever mends it has to know where to look.
        const too = [...(await suite(await this.tree(repo, "self-before", was), [...red.keys()].filter((f) => had.has(f) && ready.notHere.includes(f)), false, most, signal)).keys()];
        return no(`${listed(red, " with it here")}${too.length > 0 ? `. Without it too, so that is no fault of the change: ${too.join(", ")}` : ""}\n${[...red.values()].map((r) => r.out).join("\n").slice(-1500)}`);
      }
    } finally {
      await repo.sweep("self-").catch((error) => console.error("the worktrees of a build:", error));
    }
    this.ends.signal.throwIfAborted();
    if ((await free()) !== was) throw new Refused(["what is installed changed meanwhile: try again"]);
    nothingInTheWay();
    // The tests can take minutes, in which it may have been declined.
    if (!builds.waits(id)) throw new Refused([`improvement ${id} is not wanted any more`]);
    store.event("self-build.placed", String(id), { run, commit: head, was });
    try {
      await git(this.folder, "fetch", "--quiet", "--no-tags", "--update-shallow", repo.project.repo, ref);
      await git(this.folder, "merge", "--quiet", "--ff-only", head);
    } catch (error) {
      return no(`Git could not put it in: ${(error as Error).message.replace(/\s+/g, " ")}`);
    }
    builds.settle(id, run, "in", head);
    // Whoever stops Hamlet at this moment wants it to stay off.
    const starts = this.again !== null && !this.ends.signal.aborted;
    console.log(`Improvement ${id} is put in${starts ? ", and Hamlet starts again. If it does not come back, start it by hand" : ". Start Hamlet again by hand to have it"}. To go back to the version before: ${back}, and start Hamlet again.`);
    if (starts) this.again!();
    return starts ? "It is put in, and Hamlet starts again now" : "It is put in. Start Hamlet again by hand to have it: until then the version from before goes on";
  }

  /** What the page shows. With `build`, one of them in full. */
  async page(asked: URLSearchParams): Promise<object> {
    const id = Number(asked.get("build") ?? 0), waits = holdsBack(this.loop.engine, this.loop.project), all = { here: true, most: MOST, ...(waits === null ? {} : { waits }) };
    if (!Number.isSafeInteger(id) || id <= 0) return all;
    if (!this.loop.engine.store.one("select 1 from improvements where id = ?", id)) return { ...all, build: { title: `There is no improvement ${id}` } };
    const at = this.loop.progress.builds.stages().get(id), ready = this.ready(id), about = this.asked(id);
    if (at === undefined || ready === null) return { ...all, build: about };
    const { base, commit, said, findings, loosens, notHere, run } = ready, placed = this.last(id, "placed", run), files = this.seen?.commit === commit ? this.seen.files : await new Repo({ ...this.loop.project, repo: join(this.home, "repo"), work: this.home, follow: [] }).diff(base, commit).catch(() => null);
    this.seen = files === null ? null : { commit, files };
    // Before it is in, or once it is out again, the way back would take other work away. Afterwards it takes along what came later.
    const isIn = placed !== null && (await this.installed(placed.commit)), after = isIn ? Number(await git(this.folder, "rev-list", "--count", `${placed.commit}..HEAD`)) : 0;
    return { ...all, build: { ...about, commit, said, findings, loosens, notHere, files, holds: files === null ? [] : touches(files.map((f) => f.path)), refused: this.last(id, "refused", run)?.why ?? null, back: isIn ? `git -C ${quoted(this.folder)} reset --keep ${placed.was}` : null, after, again: this.again !== null } };
  }

  private async installed(commit: string): Promise<boolean> {
    return git(this.folder, "merge-base", "--is-ancestor", commit, "HEAD").then(() => true, () => false);
  }

  async stop(): Promise<void> {
    this.ends.abort(new Error("Hamlet was stopped while it was built"));
    await this.going?.done;
    await this.putting;
  }
}

/** Stops Hamlet in order and has it started again (main.ts, start.sh), once the answer to the tap is out. */
export function startAgain(): void {
  setTimeout(() => {
    process.exitCode = AGAIN;
    process.kill(process.pid, "SIGTERM");
  }, 500);
}
