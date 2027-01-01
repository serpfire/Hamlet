// Past work done again: two versions of Hamlet do the same accepted tasks once more, each from the code as it was then, and the accepted tests
// say which solved what. One of the two can be Claude Code alone, which is the yardstick. How a case is made and run is in src/replay/.
//   node src/replays.ts <harness.json> make
//   node src/replays.ts <harness.json> ask --was <commit> --now <commit> [--plain] --cases 5 --times 1 [--hidden] [--calls n] [--tokens n] [--hours n] [--hamlet <clone of Hamlet>]
//   node src/replays.ts <harness.json> run --ask <number> --sign-in <folder> [--pairs 2] [--hamlet <clone of Hamlet, unless one was named before>]
//   node src/replays.ts <harness.json> show
// What shows how the work ended is shut to the agents by itself, as USAGE says below. What lies anywhere else has to be named in HARNESS_SHUT.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setPriority } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { askUse, untilStopped } from "./door.ts";
import { examFolder, hiddenFree, hiddenOnce, holdRooms, NotNow, room, roomsFree, signedInApart, signIn, type Compared, type Exam, type Guess, type Side, type Trial, type Version } from "./exam.ts";
import { scratch } from "./exec.ts";
import { openMeter, printOf, Spent, useFile, uses, type Meter, type Most } from "./model-use.ts";
import { paired, type Paired } from "./paired.ts";
import { processes } from "./processes.ts";
import { readProject, type Project } from "./project.ts";
import { addLine, casesOf, drop, linesOf, make, runsToday, type Case } from "./replay/cases.ts";
import { writeGate } from "./replay/claude-gate.ts";
import { once, type Did } from "./replay/once.ts";
import { elsewhereIn, tryVersion, unpack, Unsafe } from "./replay/version.ts";
import { Store } from "./store.ts";

/** One run of one case. `version` is the print of all that the version is, and `n` its number among those of the same version and case. */
type Result = Did & Readonly<{ version: string; task: string; n: number; at: number }>;
/** A run that shows nothing is made once more at once. After that something is broken, and it waits until all is started again. */
const TRIES = 2;
/** What fewer hidden cases than this took, or what the log says of them, would point at one. */
const FEWEST = 5;
const tooFew = (name: string, able: number): string | null => (able < FEWEST ? `hidden cases need to be ${FEWEST} or more, since what fewer took would point at one. ${name} has ${able} for this` : null);
type Name = "was" | "now";
const BOTH: readonly Name[] = ["was", "now"];
/** Where the runs are done, two for each pair. */
const ITS_ROOMS = [3, 4, 5, 6] as const;

/** All that a version is, without its name: the same one has the same results under any name, and may not ask the hidden cases again under a new
    one. Claude Code alone has no code of Hamlet's in it. */
const whole = ({ commit, settings, adds, plain }: Version): object => ({ ...(plain ? {} : { commit }), ...(Object.keys(settings ?? {}).length > 0 ? { settings } : {}), ...(Object.keys(adds ?? {}).length > 0 ? { adds } : {}), ...(plain ? { plain } : {}) });
const keyOf = (version: Version): string => printOf(whole(version));
const sidesOf = (trial: Trial<Version>) => [whole(trial.was), whole(trial.now)] as const;
/** Runs that are left out count as asked, or those after them would be a second try. */
const much = ({ cases, times, after = 0 }: Trial<Version>) => ({ cases, times: after + times });
const isSelf = (trial: Trial<Version>): boolean => keyOf(trial.was) === keyOf(trial.now);
/** The numbers of the runs that belong to a side, from the first that is not left out. A version against itself needs other runs on each side, or it would be compared with the very same ones. */
const numbers = (trial: Trial<Version>, side: Name): number[] => Array.from({ length: trial.times }, (_, i) => (trial.after ?? 0) + i + 1 + (side === "now" && isSelf(trial) ? trial.times : 0));

export type Options = Readonly<{ /** A clone of Hamlet, for the code of each version. Left out, the one that was named last. */ hamlet?: string; /** How many pairs are done side by side: 1 or 2. */ pairs?: number; say?: (line: string) => void; /** The longest one run may take, and how often it is looked at, in a test. */ mostMs?: number; everyMs?: number }>;
/** The exam, with what its command has to know besides. */
export type Replays = Exam<Version, Compared> & Readonly<{ /** How many runs are still to be done. */ left: (trial: Trial<Version>) => number; /** How many of its cases can still be done, and how many no more, by today's settings. */ cases: (trial: Trial<Version>) => Readonly<{ able: number; lost: number }>; /** Whether it may ask the hidden cases, if it does. */ free: (trial: Trial<Version>) => boolean }>;

/** The set of past tasks of this project, or null when it has no cases yet. */
export function replays(project: Project, { hamlet, pairs = 1, say = () => {}, ...how }: Options = {}): Replays | null {
  const { name } = project;
  if (casesOf(name, false).length + casesOf(name, true).length === 0) return null;
  const at = (file: string): string => join(examFolder(name, "replay"), file), results = (): Result[] => linesOf<Result>(at("results.jsonl"));
  const has = (all: readonly Result[], trial: Trial<Version>, side: Name, task: string): Result[] => { const version = keyOf(trial[side]), ns = numbers(trial, side); return all.filter((r) => r.version === version && r.task === task && ns.includes(r.n)); };
  /** A case whose check is not allowed any more is refused by each Hamlet, so it would never have a result. A version may bring its own list. */
  const able = (trial: Trial<Version>) => (c: Case): boolean => [project, trial.was.settings, trial.now.settings].every((s) => s?.allowChecks === undefined || runsToday(c, s.allowChecks as readonly string[]));
  type Job = Readonly<{ c: Case; i: number; sides: readonly Name[] }>;
  const missing = (trial: Trial<Version>): Job[] => {
    const all = results();
    return casesOf(name, trial.hidden, trial.cases).filter(able(trial)).flatMap((c) => Array.from({ length: trial.times }, (_, i) => ({ c, i, sides: BOTH.filter((side) => !has(all, trial, side, c.task).some((r) => r.n === numbers(trial, side)[i])) })).filter((x) => x.sides.length > 0));
  };

  const left = (trial: Trial<Version>): number => missing(trial).reduce((n, j) => n + j.sides.length, 0);
  const cases = (trial: Trial<Version>): Readonly<{ able: number; lost: number }> => { const all = casesOf(name, trial.hidden, trial.cases), n = all.filter(able(trial)).length; return { able: n, lost: all.length - n }; };
  const free = (trial: Trial<Version>): boolean => !trial.hidden || hiddenFree(name, "replay", sidesOf(trial), much(trial));

  /** A case that not one run solves says nothing of any version. The first time that a version meets itself in it says so, and then it leaves for good. */
  const settle = (trial: Trial<Version>, task: string): void => {
    const all = results(), here = BOTH.flatMap((side) => has(all, trial, side, task)), stays = at("stays.jsonl");
    if (!isSelf(trial) || here.length < 2 * trial.times || linesOf<{ task: string }>(stays).some((l) => l.task === task)) return;
    if (here.some((r) => r.solved)) addLine(stays, { task }); else drop(name, task, "no run solved it when a version first met itself in it");
  };

  const cannot = (trial: Trial<Version>): string | null => {
    const other = BOTH.filter((side) => !trial[side].plain).flatMap((side) => { const { reviewers = project.reviewers, rules } = (trial[side].settings ?? {}) as Partial<Project>; return elsewhereIn({ reviewers, rules: { ...project.rules, ...rules } }); });
    if (other.length > 0) return `${name} gives work to ${[...new Set(other)].join(" and ")}, and here only Claude can be counted. Take its reviewers and routes out of harness.json while this runs`;
    const n = cases(trial).able;
    return n === 0 ? `${name} has no ${trial.hidden ? "hidden" : "open"} cases yet that can be done. First make them: node src/replays.ts <harness.json> make` : trial.hidden ? tooFew(name, n) : null;
  };

  const run = async (trial: Trial<Version>, meter: Meter, signal: AbortSignal): Promise<void> => {
    if (trial.hidden) signedInApart();
    const no = cannot(trial);
    if (no !== null) throw new NotNow(no);
    const from = hamlet ?? (existsSync(at("hamlet")) ? readFileSync(at("hamlet"), "utf8") : null), letGo = holdRooms(...ITS_ROOMS);
    try {
      // A program that was killed may have left a version at work, which would go on asking its model. What is started is written down here.
      writeFileSync(at("started.db"), "", { mode: 0o600, flag: "a" });
      const started = new Store(at("started.db"), Date.now);
      processes.keepIn(started), await processes.leftovers(started);
      // One that cannot be what was asked for is refused before a model is used or a hidden case is asked.
      try {
        for (const side of isSelf(trial) ? (["was"] as const) : BOTH) await tryVersion(project, trial[side], from, room(3)).catch((error: Error) => { throw side === "was" ? new NotNow(error.message, { cause: error }) : error; });
      } finally {
        room(3);
      }
      if (trial.hidden) hiddenOnce(name, "replay", sidesOf(trial), much(trial));
      // One that ended just as everything was stopped was not looked at then.
      casesOf(name, trial.hidden, trial.cases).forEach((c) => settle(trial, c.task));
      const { lost } = cases(trial);
      if (lost > 0) say(lostWords(lost));
      const gate = writeGate(name, meter), jobs = missing(trial), all = left(trial), stop = new AbortController(), both = AbortSignal.any([signal, stop.signal]);
      let done = 0, broken: { error: unknown } | null = null;
      const one = async ({ c, i }: (typeof jobs)[number], side: Name, room: number): Promise<void> => {
        for (let tries = 1; tries <= TRIES; tries += 1) {
          both.throwIfAborted();
          const got = await once(c, trial[side], room, meter, both, { project, hamlet: from, gate, ...how });
          if (typeof got !== "string") {
            addLine(at("results.jsonl"), { version: keyOf(trial[side]), task: c.task, n: numbers(trial, side)[i], at: Date.now(), ...got } satisfies Result);
            return say(`${(done += 1)} of ${all} runs done`);
          }
          // What it says could name a hidden case.
          say(`a run showed nothing${trial.hidden ? "" : `: ${got}`}`);
        }
      };
      const lane = async (rooms: readonly [number, number]): Promise<void> => {
        for (let job = jobs.shift(); job !== undefined && broken === null; job = jobs.shift()) {
          const { c, sides } = job;
          // What stops one side stops all of them, and each clears its room before this goes on.
          await Promise.all(sides.map((side) => one(job, side, rooms[BOTH.indexOf(side)]).catch((error: unknown) => { broken ??= { error }; stop.abort(error); })));
          settle(trial, c.task);
        }
      };
      await Promise.all([lane([3, 4]), ...(pairs > 1 ? [lane([5, 6])] : [])]);
      const { error } = (broken ?? {}) as { error?: unknown };
      if (error === undefined) return;
      signal.throwIfAborted();
      throw error instanceof Spent || error instanceof Unsafe || !trial.hidden ? error : new Error("a hidden case could not be run. What it said is not shown, since that would name it: try the open ones first");
    } finally {
      letGo();
    }
  };

  const compared = (trial: Trial<Version>): Compared | null => {
    const all = results(), seen = casesOf(name, trial.hidden, trial.cases).map((c) => ({ c, sides: BOTH.map((side) => has(all, trial, side, c.task)) })), ended = ({ sides }: (typeof seen)[number]): boolean => sides.every((rs) => rs.length > 0), both = seen.filter(ended).map((x) => x.sides);
    if (both.length === 0) return null;
    const total = (rs: readonly Result[], f: (r: Result) => number): number => rs.reduce((n, r) => n + f(r), 0), mean = (f: (r: Result) => number) => (rs: readonly Result[]): number => total(rs, f) / rs.length;
    const side = (i: number): Side => { const rs = both.flatMap((b) => b[i]); return { runs: rs.length, solved: rs.filter((r) => r.solved).length, tokens: total(rs, (r) => r.tokens), minutes: total(rs, (r) => r.minutes), ran: [...new Set(rs.flatMap((r) => r.ran))].sort() }; };
    const beside = (f: (r: Result) => number): Paired => paired(both.map((b) => mean(f)(b[0])), both.map((b) => mean(f)(b[1])));
    return { was: side(0), now: side(1), unsolved: beside((r) => (r.solved ? 0 : 1)), tokens: beside((r) => Math.log(Math.max(r.tokens, 1))), minutes: beside((r) => Math.log(Math.max(r.minutes, 0.01))), left: seen.filter((x) => !ended(x) && able(trial)(x.c)).length };
  };

  /** Of hidden cases it is always about all of them, and one figure is given: what the log says of a few would point at them there. */
  const guess = (trial: Trial<Version>): Guess | null => {
    const some = casesOf(name, trial.hidden, trial.cases).filter(able(trial)), known = some.filter((c) => c.used.tokens > 0), usual = (f: (c: Case) => number): number => known.reduce((n, c) => n + f(c), 0) / known.length;
    if (known.length === 0 || (trial.hidden && some.length < FEWEST)) return null;
    const jobs = trial.hidden ? some.flatMap((c) => Array.from({ length: trial.times }, (_, i): Job => ({ c, i, sides: BOTH }))) : missing(trial), rough = (n: number): number => (trial.hidden ? Number(n.toPrecision(1)) : n);
    const of = (c: Case, f: (c: Case) => number): number => (c.used.tokens > 0 ? f(c) : usual(f)), sum = (f: (c: Case) => number, times: (j: Job) => number): number => jobs.reduce((n, j) => n + times(j) * of(j.c, f), 0);
    return { calls: rough(Math.ceil(sum((c) => c.used.calls, (j) => j.sides.length))), tokens: rough(Math.ceil(sum((c) => c.used.tokens, (j) => j.sides.length))), hours: rough(Math.ceil(sum((c) => c.used.minutes, () => 1) / 6) / 10), from: `what the same tasks used the first time, by the log, without what the orchestrator used for them${trial.hidden ? ", in round numbers and with those that are done" : ""}` };
  };
  return { guess, run, compared, cannot, left, cases, free };
}

const many = (n: number): string => Math.round(n).toLocaleString("en-US");
const share = (n: number): string => `${Math.round(100 * n)}%`;
const lostWords = (n: number): string => `${n} ${n === 1 ? "case" : "cases"} cannot be read any more: a check of ${n === 1 ? "it" : "them"} is not allowed today (allowChecks)`;
/** Totals in plain words. It never names a case. */
function told(c: Compared, trial: Trial<Version>, lost: number): string[] {
  const side = (who: Name): string => `  ${trial[who].name}: ${c[who].solved} of ${c[who].runs} runs solved, ${many(c[who].tokens)} tokens, ${many(c[who].minutes)} minutes, on ${c[who].ran.join(" and ") || "a model it did not name"}`;
  const times = (p: Paired): string => `${p.state}, ${Math.exp(p.now - p.was).toFixed(2)} times as much${p.least === null ? "" : `, and a change by ${share(Math.exp(p.least) - 1)} would most likely have been seen`}`;
  return [...BOTH.map(side), `  Not solved: ${c.unsolved.state}, ${share(c.unsolved.was)} and now ${share(c.unsolved.now)}${c.unsolved.least === null ? "" : `, and a change by ${Math.round(100 * c.unsolved.least)} points would most likely have been seen`}`, `  Tokens: ${times(c.tokens)}`, `  Minutes: ${times(c.minutes)}`,
    ...(c.left > 0 ? [`  ${c.left} cases have no result on one side yet`] : []), ...(lost > 0 ? [`  ${lostWords(lost)}`] : [])];
}
const titled = (count: number, { was, now, hidden, times, after = 0 }: Trial<Version>): string => `${count} ${hidden ? "hidden" : "open"} cases, ${times === 1 ? "once" : `${times} times`} each${after > 0 ? ` after the first ${after}` : ""}, ${was.name} against ${now.name}`;

const USAGE = `node src/replays.ts <harness.json> make | ask --was <commit> --now <commit> [--plain] --cases 5 --times 1 [--hidden] [--calls n --tokens n --hours n] | run --ask <number> --sign-in <folder> [--pairs 2] | show
Name with --hamlet a clone of Hamlet that holds both commits, at ask or at run. It is kept for the next time.
The sign-in is one of its own, in a folder in Hamlet's own folder. Shut to the agents by itself is what shows how the work ended: the project with its worktrees, the checkouts it follows, clones beside its harness.json, Hamlet's log and its backups there or one folder up, the answers and what agents said. A run is refused when another clone there can still be read. What lies anywhere else has to be named in HARNESS_SHUT, by full path, with a colon between two.`;
const text = { type: "string" } as const, yes = { type: "boolean" } as const;

const cloneFile = (name: string): string => join(examFolder(name, "replay"), "hamlet");
/** Where the code of each version comes from: the clone of Hamlet that is named now, or the one that was named last. It is tried with each of these commits, and only one that can give them is kept for the next time. */
export async function cloneOf(name: string, commits: readonly string[], given?: string): Promise<string> {
  const file = cloneFile(name);
  if (given === undefined && !existsSync(file)) throw new Error("say with --hamlet where a clone of Hamlet stands, since the code of each version comes from there");
  const clone = given === undefined ? readFileSync(file, "utf8") : resolve(given);
  for (const commit of new Set(commits)) {
    const temp = scratch();
    try {
      await unpack({ name: `Hamlet ${commit.slice(0, 9)}`, commit }, clone, join(temp.path, "hamlet"));
    } finally {
      temp.drop();
    }
  }
  if (given !== undefined && commits.length > 0) writeFileSync(file, clone, { mode: 0o600 });
  return clone;
}
/** Before a run is put before the owner: whether it could start, as far as a clone is known by then. */
export const couldStart = async (name: string, commits: readonly string[], given?: string): Promise<unknown> => (given === undefined && !existsSync(cloneFile(name)) ? null : cloneOf(name, commits, given));
/** Before the hours of a run begin: nobody is at work in its rooms, and its clone can give what it needs. */
export const canStart = (name: string, commits: readonly string[], given?: string): Promise<string> => (roomsFree(...ITS_ROOMS), cloneOf(name, commits, given));

/** The command, with what it is given. `say` prints a line, and `how` is for a test that does not want to wait. */
export async function command(args: readonly string[], say: (line: string) => void, signal: AbortSignal, how: Pick<Options, "everyMs"> = {}): Promise<void> {
  const { positionals: [file, verb], values: v } = parseArgs({ args: [...args], allowPositionals: true, options: { was: text, now: text, plain: yes, cases: text, times: text, hidden: yes, calls: text, tokens: text, hours: text, ask: text, hamlet: text, "sign-in": text, pairs: text } });
  if (file === undefined || !["make", "ask", "run", "show"].includes(verb ?? "")) throw new Error(USAGE);
  const project = readProject(file), { name } = project;
  const number = (key: "cases" | "times" | "calls" | "tokens" | "hours" | "ask" | "pairs", other?: number): number => { const n = v[key] === undefined ? other : Number(v[key]); if (n === undefined || !(n > 0) || (key !== "hours" && !Number.isInteger(n))) throw new Error(`--${key} needs a number above 0. ${USAGE}`); return n; };
  if (verb === "make") return make(project, signal, say);

  const exam = (options: Options = {}): NonNullable<ReturnType<typeof replays>> => { const found = replays(project, options); if (found === null) throw new Error(`${name} has no cases yet. First make them: node src/replays.ts ${file} make`); return found; };
  if (verb === "show") {
    say(`${casesOf(name, false).length} open and ${casesOf(name, true).length} hidden cases.`);
    const it = replays(project);
    for (const u of uses(useFile(name)).filter((x) => x.kind === "replay")) {
      const trial = u.run as Trial<Version>, c = it?.compared(trial) ?? null, { able, lost } = it?.cases(trial) ?? { able: 0, lost: 0 };
      say(`Run ${u.id}: ${titled(able + lost, trial)}. ${u.state}, ${many(u.calls)} calls and ${many(u.tokens)} tokens so far.`);
      (c === null ? ["  No case has ended on both sides yet"] : told(c, trial, lost)).forEach(say);
    }
    return;
  }

  if (verb === "ask") {
    const commit = (key: Name): string => { const c = v[key] ?? ""; if (!/^[0-9a-f]{40}$/.test(c)) throw new Error(`--${key} needs one commit of Hamlet by its full id. ${USAGE}`); return c; };
    const as = (key: Name): Version => ({ name: `Hamlet ${commit(key).slice(0, 9)}`, commit: commit(key) }), now = as("now");
    const trial: Trial<Version> = { was: v.plain ? { name: "Claude Code alone", commit: now.commit, plain: true } : as("was"), now, hidden: v.hidden === true, cases: number("cases", 5), times: number("times", 1) }, it = exam(), { able } = it.cases(trial), guess = it.guess(trial);
    const no = it.cannot!(trial);
    if (no !== null) throw new Error(no);
    await couldStart(name, BOTH.map((side) => trial[side].commit), v.hamlet);
    if (!it.free(trial)) throw new Error("the hidden cases were asked about these two versions already. What that run left can only be ended by one with as many cases and times");
    // Hamlet's own way costs more than its tasks alone: the orchestrator, and tries that go wrong.
    const most: Most = { calls: number("calls", guess ? Math.max(20, guess.calls * 3) : undefined), tokens: number("tokens", guess ? Math.max(1, guess.tokens * 3) : undefined), hours: number("hours", guess ? Math.max(3, Math.ceil(guess.hours * 3)) : undefined) };
    const likely = guess ? ` It most likely takes ${many(guess.calls)} calls of a model, ${many(guess.tokens)} tokens and ${guess.hours} hours. That is ${guess.from}.` : " What it takes is not known yet.";
    const id = await askUse(name, { kind: "replay", what: `Does past work again to compare two versions: ${titled(able, trial)}. Nothing of it goes live.${likely} It ends at ${many(most.calls)} calls, ${many(most.tokens)} tokens or ${most.hours} hours.`, run: trial, most });
    return say(`Run ${id} waits for the owner's yes on the Progress page. After that: node src/replays.ts ${file} run --ask ${id} --sign-in <folder>${existsSync(cloneFile(name)) ? "" : " --hamlet <clone of Hamlet>"}`);
  }

  if (!v["sign-in"]) throw new Error(USAGE);
  const pairs = number("pairs", 1);
  if (pairs > 2) throw new Error("there is room for 2 pairs at most");
  signIn(resolve(v["sign-in"]));
  const ask = number("ask"), plan = uses(useFile(name)).find((u) => u.id === ask && u.kind === "replay")?.run as Trial<Version> | undefined, hamlet = await canStart(name, plan ? BOTH.map((side) => plan[side].commit) : [], v.hamlet);
  try {
    const it = exam({ ...how, hamlet, pairs, say }), meter = openMeter(useFile(name), ask, "replay"), trial = meter.plan.run as Trial<Version>;
    await it.run(trial, meter, signal);
    const c = it.compared(trial), left = it.left(trial);
    if (c !== null) told(c, trial, it.cases(trial).lost).forEach(say);
    if (left > 0) return say(`${left} runs showed nothing. Start the same command again to have them done.`);
    meter.end("all of it is done");
  } catch (error) {
    if (!(error instanceof Spent)) throw error;
    say(`It stopped: ${error.message}. What is done stays, and the same command goes on from there while the run has its yes. When that is over, ask for the same once more: with a new yes, only what is missing is done.`);
  }
}

if (import.meta.main) {
  // The daily work of this machine goes first.
  setPriority(15);
  await command(process.argv.slice(2), (line) => console.log(line), untilStopped()).catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
}
