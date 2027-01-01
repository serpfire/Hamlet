// The reviewers' bank: past changes with a known bug, and clean ones, read again by the reviewers, to see whether other reviewers find more.
// Only `run` uses a model, and only once the owner has said yes to that very run on the Progress page.
import { setPriority } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openRecords } from "./audit/facts.ts";
import { cases, inUse, pick, wanted, type Group } from "./bank/cases.ts";
import { frozen, projectFor, sound } from "./bank/panel.ts";
import { chosen, exam, type How } from "./bank/rounds.ts";
import { askUse, untilStopped } from "./door.ts";
import { holdRooms, isHidden, NotNow, roomsFree, signIn, type Exam, type Guess, type Panel, type PanelsCompared, type PanelSide, type Trial } from "./exam.ts";
import { Later, LATER, openMeter, recount, showed, Spent, useFile, uses, type Most } from "./model-use.ts";
import type { Paired } from "./paired.ts";
import { readProject, type Project } from "./project.ts";

/** The bank of this project, or null when it has no cases yet. */
export const bank = (project: Project, how?: Partial<How>): Exam<Panel, PanelsCompared> | null => (cases(project.name).length === 0 ? null : exam(project, how));

const USAGE = `usage: node src/bank.ts <harness.json> pick [--bugs 30], for so many changes with a bug and as many clean ones
       node src/bank.ts <harness.json> show
       node src/bank.ts <harness.json> score --now <version> [--was now] [--cases 20] [--times 2] [--hidden]
       node src/bank.ts <harness.json> score --ask <number>, to count a run that ended anew (the Progress page shows the last three)
       node src/bank.ts <harness.json> ask, with the same, and [--calls <n>] [--tokens <n>] [--hours <n>] for other limits
       node src/bank.ts <harness.json> ask --try
       node src/bank.ts <harness.json> run --ask <number> [--sign-in <folder>]
--cases is how many changes at most, those with a bug first. With --hidden it is all of them unless you say so.
A version of the reviewers is now, weak, or one of your own: '{"name":"quick","model":"...","effort":"low","folder":"<a folder with reviewer.md>"}'`;
const FLAGS = { bugs: { type: "string" }, was: { type: "string" }, now: { type: "string" }, cases: { type: "string" }, times: { type: "string" }, hidden: { type: "boolean" }, calls: { type: "string" }, tokens: { type: "string" }, hours: { type: "string" }, try: { type: "boolean" }, ask: { type: "string" }, "sign-in": { type: "string" } } as const;
type Flags = Readonly<Partial<Record<keyof typeof FLAGS, string | boolean>>>;
/** What a run is, as it is kept with its yes. `shut` is what HARNESS_SHUT named when it was asked for, since Hamlet may start the run and knows of no such folder. */
type Asked = Trial<Panel> & Readonly<{ shut?: string }>;
/** The smallest run that shows whether all of it works: one change with a bug, read once. */
const TRY: Trial<Panel> = { was: { name: "now" }, now: { name: "now" }, hidden: false, cases: 1, times: 1 }, TRY_MOST: Most = { calls: 10, tokens: 5_000_000, hours: 1 };

/** Hidden changes are read once for two versions, so all of them, also those that `pick` finds before the run ends. */
const ALL = 1000;

const count = (flag: string, given: unknown): number => {
  const n = Number(given);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${flag} is a whole number above 0`);
  return n;
};
function versionOf(project: Project, flag: string, given: unknown): Panel {
  if (given === "now" || given === "weak") return { name: given };
  let panel: Panel | null = null;
  try { panel = JSON.parse(String(given)); } catch { /* Said below. */ }
  if (panel === null || typeof panel !== "object") throw new Error(`--${flag} is now, weak, or a version of your own as JSON`);
  return frozen(project, panel);
}
const trialOf = (project: Project, v: Flags): Trial<Panel> => ({ was: versionOf(project, "was", v.was ?? "now"), now: versionOf(project, "now", v.now), hidden: v.hidden === true, cases: count("cases", v.cases ?? (v.hidden === true ? ALL : 20)), times: count("times", v.times ?? 2) });

const many = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`, million = (n: number): string => `${(n / 1e6).toFixed(1)} million`;
const GROUPS: Readonly<Record<Group, string>> = { passed: "bugs that got past the reviewers", caught: "bugs that a reviewer caught", clean: "clean changes" };
/** Versions as they are told of. A panel's own name is all that is known of it. */
const named = (p: Panel): string => (p.name === "now" ? "today's reviewers" : `“${p.name}”`);

/** Whether a version is read alone, and not held against another. */
const alone = ({ was, now }: Trial<Panel>): boolean => JSON.stringify(was) === JSON.stringify(now);

/** What the owner is asked, with the real numbers: what it is for in the first line, and below it what it takes. The page itself says the limits. */
function asking(name: string, trial: Trial<Panel>, guess: Guess | null, left: number): string {
  const all = chosen(name, trial), more = trial.hidden ? chosen(name, { ...trial, cases: ALL }).length - all.length : 0, bugs = all.filter((c) => c.mend !== null).length, clean = all.length - bugs, one = alone(trial), readings = all.length * trial.times * (one ? 1 : 2);
  const both = (bug: string, good: string): string => [...(bugs > 0 ? [bug] : []), ...(clean > 0 ? [good] : [])].join(" and "), aim = one ? both("how many of the bugs they find", "how often they send good work back") : both("which find more of the bugs", "which send back less good work");
  return [
    `Read ${both(many(bugs, "past bug"), many(clean, "clean change"))} again${trial.times > 1 ? `, ${trial.times} times${all.length > 1 ? " each" : ""},` : ""} with ${named(trial.now)}${one ? "" : ` and with ${named(trial.was)}`}, to see ${aim}.`,
    [
      ...(left < readings ? [`${readings - left} of its ${readings} readings are there already.`] : []),
      ...(guess === null ? [] : [`${left < readings ? "The rest" : "It"} most likely takes ${guess.hours < 1 ? many(Math.max(1, Math.round(guess.hours * 60)), "minute") : `${guess.hours.toFixed(1)} hours`}, ${million(guess.tokens)} tokens and ${many(guess.calls, "call")} of a model, going by ${guess.from}.`]),
      ...(all.length < trial.cases && trial.cases < ALL ? [`${trial.cases} changes were asked for, and no more are there.`] : []),
      ...(trial.hidden ? [`The hidden cases are asked about these two versions only once.${more > 0 ? ` ${more} more ${more === 1 ? "is" : "are"} left out, and can't be read for these two later.` : ""}`] : []),
    ].join(" "),
  ].filter(Boolean).join("\n");
}

const VERDICTS = { better: "better", worse: "worse", unsure: "no clear difference" };
const verdict = (p: Paired): string => `${VERDICTS[p.state]}${p.least === null ? ", too few changes differ to tell" : p.state === "unsure" ? `, a difference under ${Math.round(100 * p.least)} of 100 can be missed` : ""}`;
/** What came of it, in totals. No case is named, so this holds for the hidden ones too. */
export function scoreText(trial: Trial<Panel>, c: PanelsCompared | null): string {
  if (c === null) return "Nothing to compare yet: no change was read by both versions as often as asked.";
  const sum = (s: PanelsCompared["was"]): string => `${million(s.tokens)} tokens and ${Math.round(s.minutes)} minutes of reading, by ${s.ran.join(", ") || "nobody"}`;
  // One version alone is compared with nothing.
  const one = alone(trial), both = (of: (s: PanelsCompared["was"]) => string, p?: Paired): string => (one ? of(c.now) : `${of(c.now)}, and ${of(c.was)} before${p === undefined ? "" : `: ${verdict(p)}`}`);
  const pointed = ({ slight, unshown }: PanelsCompared["was"]): string => {
    const how = ([[slight, "called minor"], [unshown, "with a proof that showed nothing"]] as const).filter(([n]) => n > 0);
    return `${slight + unshown}${how.length === 0 ? "" : ` (${how.map(([n, words]) => `${n} ${words}`).join(", ")})`}`;
  };
  return [
    `${named(trial.now)}${one ? "" : ` against ${named(trial.was)}`}, on ${trial.hidden ? "the hidden" : "the open"} changes, ${many(trial.times, "time")} each`,
    `  bugs found: ${both((s) => `${s.found} of ${s.bugs}${s.narrow > 0 ? ` (${s.narrow} at the right place, with a proof that the repair does not satisfy)` : ""}`, c.missed)}`,
    ...([c.was, c.now].some((s) => s.found < s.bugs) ? [`  missed although a reviewer pointed at the place: ${both(pointed)}`] : []),
    ...(c.now.clean > 0 ? [`  clean changes sent back: ${both((s) => `${s.alarms} of ${s.clean}`, c.alarms)}`] : []),
    `  it took: ${both(sum)}`,
    ...(c.left > 0 ? [`  ${many(c.left, "change")} not read by both yet, and not counted`] : []),
  ].join("\n");
}

/** The same for the page to draw: each version with its numbers, the one on trial first. `by` says what it was counted by. */
type Shown = Readonly<{ by: string; hidden: boolean; times: number; left: number; sides: readonly (PanelSide & Readonly<{ who: string }>)[]; missed?: Pick<Paired, "state" | "least">; alarms?: Pick<Paired, "state" | "least"> }>;
const WHOLE = "All of it was read";
const shows = (trial: Trial<Panel>, c: PanelsCompared | null, by: string): Shown | undefined => {
  if (c === null) return undefined;
  const side = (p: Panel, s: PanelSide) => ({ who: named(p), ...s }), told = ({ state, least }: Paired) => ({ state, least });
  return { by, hidden: trial.hidden, times: trial.times, left: c.left, sides: [side(trial.now, c.now), ...(alone(trial) ? [] : [side(trial.was, c.was)])], ...(alone(trial) ? {} : { missed: told(c.missed), alarms: told(c.alarms) }) };
};

/** What the command does, and its exit code. A test says where the words go and who answers in place of the models. */
export async function command(args: readonly string[], say: (text: string) => void = console.log, how?: Partial<How>, signal: AbortSignal = new AbortController().signal, ask: typeof askUse = askUse): Promise<number> {
  const { values: v, positionals: [file, what, ...more] } = parseArgs({ args: [...args], options: FLAGS, allowPositionals: true });
  if (file === undefined || !["pick", "show", "score", "ask", "run"].includes(what) || more.length > 0 || (what === "score" && (v.ask === undefined) === (v.now === undefined)) || (what === "ask" && (v.try ? Object.keys(v).length > 1 : v.now === undefined)) || (what === "run" && v.ask === undefined)) return say(USAGE), 2;
  const project = readProject(file), { name } = project;
  if (what === "pick") {
    // A run that reads meanwhile would count other cases at its end than at its start.
    const log = openRecords(join(project.work, "harness.db"), Date.now());
    let leave = (): void => {};
    try {
      leave = holdRooms(1, 2);
      const got = await pick(project, log, v.bugs === undefined ? wanted() : wanted(count("bugs", v.bugs)));
      for (const [group, { there, missing, out, small = 0 }] of Object.entries(got)) say(`${there} ${GROUPS[group as Group]}${missing > 0 ? `, ${missing} missing` : ""}${small > 0 ? `\n  ${small} of them have findings too small to send them back` : ""}${Object.entries(out).map(([why, n]) => `\n  ${n} fell out: ${why}`).join("")}`);
    } finally {
      log.close(), leave();
    }
    const gone = cases(name).filter((c) => c.spoiled !== undefined);
    return say(`${inUse(name).filter((c) => isHidden(name, c.task)).length} of them are hidden${gone.length > 0 ? `. ${many(gone.length, "more case")} ${gone.length === 1 ? "is" : "are"} no longer read${[...Map.groupBy(gone, (c) => c.spoiled!)].map(([why, of]) => `\n  ${of.length}: ${why}`).join("")}` : ""}`), 0;
  }
  if (bank(project) === null) return say("The bank has no cases yet. Begin with: pick"), 1;
  if (what === "show") {
    for (const c of inUse(name).filter((x) => !isHidden(name, x.task))) say(`${c.id} (${c.group}) ${c.task} ${c.change.slice(0, 12)}, read by ${c.reviewers.join(", ")}${c.lines.map((l) => `\n  ${l.file}:${l.from}${l.to > l.from ? `-${l.to}` : ""}`).join("")}`);
    return 0;
  }
  const all = exam(project, how);
  if (what === "score" && v.ask !== undefined) {
    const id = count("ask", v.ask), run = uses(useFile(name)).find((u) => u.id === id && u.kind === "reviewers");
    if (run === undefined || run.state !== "ended") return say(`There is no run ${id} of the reviewers that has ended`), 1;
    // Other reviewers by now, or more read since by another run, would put their result in place of its own. One that kept no numbers doesn't say what it read, but it was before its end.
    const trial = run.run as Asked, got = all.compared(trial), { by, last } = all.basis(trial), had = run.shows as Shown | undefined;
    if (got === null || (had === undefined ? last > run.over! : had.by !== by)) return say("Nothing of it can be counted now: the reviewers or the cases are others than they were, or another run has read more of them since"), 1;
    return recount(useFile(name), id, scoreText(trial, got), shows(trial, got, by)), say(scoreText(trial, got)), 0;
  }
  if (what === "score") {
    const trial = trialOf(project, v);
    return say(scoreText(trial, all.compared(trial))), 0;
  }
  if (what === "ask") {
    const trial = v.try ? TRY : trialOf(project, v), guess = all.guess(trial);
    for (const panel of [trial.was, trial.now]) sound(projectFor(project, panel));
    if (all.same(trial)) return say("Both versions are the same reviewers, so there is nothing to compare"), 1;
    if (!all.free(trial)) return say("The hidden cases were asked about these two versions already, with other --cases or --times. Only the very same can still be asked, to read what was cut off"), 1;
    if (all.left(trial) === 0) return say("Nothing is left to read for this. See it with: score"), 1;
    const given = Object.fromEntries((["calls", "tokens", "hours"] as const).flatMap((k) => (v[k] === undefined ? [] : [[k, count(k, v[k])]])));
    if (!v.try && guess === null && Object.keys(given).length < 3) return say("Hamlet's log has no reviews to go by, so give --calls, --tokens and --hours"), 1;
    // A third more than it most likely takes, since a hard limit that is met just before the end wastes what was read.
    const most: Most = v.try ? TRY_MOST : { ...(guess === null ? {} : { calls: Math.ceil((guess.calls * 4) / 3), tokens: Math.ceil((guess.tokens * 4) / 3), hours: Math.ceil((guess.hours * 4) / 3) }), ...given } as Most;
    const id = await ask(name, { kind: "reviewers", what: asking(name, trial, guess, all.left(trial)), run: { ...trial, ...(process.env.HARNESS_SHUT ? { shut: process.env.HARNESS_SHUT } : {}) }, most });
    // Asked for again while it can still be used, it is the run that was there.
    const has = uses(useFile(name)).some((u) => u.id === id && u.state === "yes");
    return say(`Run ${id} ${has ? "has the owner's yes already" : "waits for the owner's yes on the Progress page"}. ${trial.hidden ? "The hidden cases need a sign-in of their own, so start it after that with" : "Hamlet starts it after that, and says there how it goes. By hand it is"}: run --ask ${id} --sign-in <folder>`), 0;
  }

  if (v["sign-in"] !== undefined) signIn(resolve(String(v["sign-in"])));
  // The hours of a run count from its start, so one that another run keeps out is not begun.
  roomsFree(1, 2);
  const id = count("ask", v.ask), meter = openMeter(useFile(name), id, "reviewers"), { shut, ...trial } = meter.plan.run as Asked;
  if (shut !== undefined) process.env.HARNESS_SHUT = [process.env.HARNESS_SHUT, shut].filter(Boolean).join(":");
  try {
    await all.run(trial, meter, signal);
  } catch (error) {
    if (!(error instanceof Spent) && !signal.aborted) throw error;
    let goes = false;
    try { goes = meter.left().calls > 0; } catch { /* Its limits are used up, or somebody stopped it. */ }
    // At its limits it is over, and what it read until then is all that it shows. Else it may end while it waits, when nobody is there to count.
    const got = all.compared(trial), shown = shows(trial, got, all.basis(trial).by), is = uses(useFile(name)).find((u) => u.id === id)!;
    if (is.state === "ended" || (is.state === "yes" && is.calls >= is.most.calls)) recount(useFile(name), id, `${is.note || `run ${id} has made its ${is.most.calls} calls`}. ${many(all.left(trial), "reading")} left.\n${scoreText(trial, got)}`, shown);
    else if (shown !== undefined) showed(useFile(name), id, shown);
    return say(`${signal.aborted ? "It was stopped" : (error as Error).message}. ${many(all.left(trial), "reading")} left. What was read is kept. ${goes ? "The same command goes on from here" : `It takes a new yes to go on from here: ask for the same again${trial.hidden ? ", with the same --cases and --times, or the hidden cases are not asked" : ""}`}.`), error instanceof Later && goes ? LATER : 1;
  }
  const left = all.left(trial);
  // The page shows this too, since nobody sees what a run that Hamlet started says.
  const came = `${left === 0 ? WHOLE : `${many(left, "reading")} broke off twice and count for nothing. Why stands in the bank's rounds.jsonl`}.\n${scoreText(trial, all.compared(trial))}`;
  meter.end(came, shows(trial, all.compared(trial), all.basis(trial).by)), say(came);
  return 0;
}

if (import.meta.main) {
  const runs = process.argv.includes("run");
  // The daily work of this machine goes first.
  if (runs) setPriority(15);
  try {
    process.exitCode = await command(process.argv.slice(2), console.log, undefined, runs ? untilStopped() : undefined);
  } catch (error) {
    // Most are words for whoever typed the command. Only a fault of the program needs to say where it was.
    console.error((error as Error).name === "Error" ? (error as Error).message : error);
    process.exitCode = error instanceof NotNow ? LATER : 1;
  }
}
