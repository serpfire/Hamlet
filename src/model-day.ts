// A day with a new model: past work done again on it, step by step, and what that comes to. It reaches no model by itself. The two exams do,
// through the meter of a run that has the owner's yes, and all that is told here is worked out again from what they kept.
import { setPriority } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { bank } from "./bank.ts";
import { askUse, untilStopped } from "./door.ts";
import { type Compared, type Exam, hiddenFree, NotNow, type Panel, type PanelsCompared, signIn, type Trial, type Version } from "./exam.ts";
import { advise, adviseReviewers, levelOf, told, toldPanels, without, type Advice, type Results } from "./model-day/advice.ts";
import { type Meter, openMeter, printOf, Spent, type Use, useFile, uses } from "./model-use.ts";
import { EFFORTS, type Project, readProject } from "./project.ts";
import { canStart, couldStart, replays } from "./replays.ts";

/** The past work that a day is made of. Null is what does not have its cases yet. */
export type Exams = Readonly<{ bank: Exam<Panel, PanelsCompared> | null; replays: Exam<Version, Compared> | null }>;
export const examsOf = (project: Project): Exams => ({ bank: bank(project), replays: replays(project) });

export type Step = "first" | "efforts" | "confirm" | "reviewers";
/** In the order they are run. */
export const STEPS: Readonly<Record<Step, string>> = {
  first: "40 open cases once: the old model, the new one, and the new one in plain Claude Code",
  efforts: "20 open cases once: the new model at each of the five efforts, against the old one as it is",
  confirm: "the best of these against the old model: all open cases twice more, then the hidden ones once",
  reviewers: "today's reviewers against the same ones on the new model: every open change three times",
};
const ALL = 1000, NAMES = Object.keys(STEPS) as Step[], ID = /^[0-9a-f]{40}$/;
/** What the meter's record says of a run that went through all it had to do. */
const DONE = "done";
/** An exam gives up on a case that shows nothing. One in so many of a comparison may be left out, or a single one would hold up a whole day. */
const OUT = 10;
/** What hiddenOnce says (exam.ts). Of all that can go wrong among hidden cases only this is told, since it names none. */
const ASKED = "the hidden cases were asked about these two versions already";
/** What the owner says yes to. It stands beside the yes, so nothing else is ever run by it. */
export type Run = Readonly<{ step: Step; trials: readonly Trial<Version | Panel>[]; old: string; new: string }>;
type Pair = Readonly<{ old: string; new: string }>;

/** What the exams keep is known by all that a version is but its name, so the steps share what they have in common. */
const version = (name: "old" | "new" | "plain", commit: string, model: string, effort: string | null): Version => ({ name, commit, settings: { models: { claude: model }, ...(effort === null ? {} : { efforts: { claude: effort } }) }, ...(name === "plain" ? { plain: true } : {}) });
const nameless = ({ name: _, ...v }: Version): Omit<Version, "name"> => v;
const effortOf = (v: Version): string | null => (v.settings?.efforts as Record<string, string> | undefined)?.claude ?? null;
/** `now` is the effort builders have today, and `best` the one that is to be tried again. */
export function trialsOf(step: Step, pair: Pair, commit: string, now: string | null, best: string | null): readonly Trial<Version | Panel>[] {
  const was = version("old", commit, pair.old, now), fresh = (effort: string | null): Version => version("new", commit, pair.new, effort);
  if (step === "first") return [{ was, now: fresh(now), hidden: false, cases: 40, times: 1 }, { was: version("plain", commit, pair.new, now), now: fresh(now), hidden: false, cases: 40, times: 1 }];
  if (step === "efforts") return EFFORTS.map((effort) => ({ was, now: fresh(effort), hidden: false, cases: 20, times: 1 }));
  // The best of six looks good by luck too, so it is really tried again: the first run of each open case, by which it was picked, is left out here.
  if (step === "confirm") return [{ was, now: fresh(best), hidden: false, cases: ALL, times: 2, after: 1 }, { was, now: fresh(best), hidden: true, cases: ALL, times: 1 }];
  return [{ was: { name: "now" }, now: { name: "new", model: pair.new }, hidden: false, cases: ALL, times: 3 }];
}

/** What a run holds, when it is one that `ask` makes. Any session can ask for one of this kind with something else in it, and that is never read or run. */
function runOf(data: unknown): Run | null {
  const { step, trials, old, new: fresh } = (data ?? {}) as Run, [one] = Array.isArray(trials) ? trials : [];
  if (!NAMES.includes(step) || typeof old !== "string" || typeof fresh !== "string" || !one?.was || !one.now) return null;
  const was = one.was as Version, now = one.now as Version;
  if ([was, now].some((v) => effortOf(v) !== null && !EFFORTS.includes(effortOf(v)!)) || (step !== "reviewers" && !ID.test(was.commit))) return null;
  const own = trialsOf(step, { old, new: fresh }, was.commit, effortOf(was), effortOf(now));
  return JSON.stringify(own) === JSON.stringify(trials) ? { step, trials: own, old, new: fresh } : null;
}

type Asked = Readonly<{ use: Use; run: Run }>;
type Day = Pair & Readonly<{ was: Version | null; steps: Readonly<Partial<Record<Step, Asked>>> }>;
/** The last day with these two models, or with any. All its steps have one commit and one old effort, so that nothing from another Hamlet is mixed in. */
function dayOf(all: readonly Use[], pair?: Pair, was?: Version): Day | null {
  const asked = all.filter((u) => u.kind === "model-day" && u.state !== "no").flatMap((use): Asked[] => { const run = runOf(use.run); return run === null ? [] : [{ use, run }]; });
  const { old, new: fresh } = pair ?? asked.at(-1)?.run ?? {}, olds = ({ run }: Asked): Version | null => (run.step === "reviewers" ? null : (run.trials[0].was as Version)), like = (v: Version): string => printOf([v.commit, v.settings]);
  if (old === undefined || fresh === undefined) return null;
  const mine = asked.filter(({ run }) => run.old === old && run.new === fresh), one = was ?? mine.map(olds).findLast((v) => v !== null) ?? null;
  return { old, new: fresh, was: one, steps: Object.fromEntries(mine.filter((a) => olds(a) === null || like(olds(a)!) === like(one!)).map((a) => [a.run.step, a])) };
}

const examFor = (step: Step, exams: Exams): Exam<any, Compared | PanelsCompared> | null => (step === "reviewers" ? exams.bank : exams.replays);
type Got = Readonly<{ got: readonly (Compared | PanelsCompared | null)[]; done: boolean }>;
/** What each step of a day has come to. A step that is half done counts for nothing yet, since whoever looks until luck helps finds something. */
const gotOf = (day: Day, exams: Exams): Readonly<Record<Step, Got>> => Object.fromEntries(NAMES.map((step): [Step, Got] => {
  const exam = examFor(step, exams), asked = day.steps[step], got = exam && asked ? asked.run.trials.map((t) => exam.compared(t)) : [];
  return [step, { got, done: got.length > 0 && !got.includes(null) && asked!.use.state === "ended" && asked!.use.note === DONE }];
})) as Record<Step, Got>;

function resultsOf(day: Day, all: Readonly<Record<Step, Got>>): Results {
  const of = (step: Step): readonly any[] | null => (all[step].done ? all[step].got : null), effort = (step: Step, i = 0): string | null => effortOf(day.steps[step]!.run.trials[i].now as Version);
  const first = of("first"), levels = of("efforts"), again = of("confirm"), r: Results = { old: day.old, new: day.new, first: first && { effort: effort("first"), got: first[0] }, plain: first && first[1], levels: (levels ?? []).map((got, i) => ({ effort: effort("efforts", i), got })), confirm: null, reviewers: of("reviewers")?.[0] ?? null };
  return again === null || first === null || levels === null || levelOf(r, effort("confirm")) === null ? r : { ...r, confirm: { effort: effort("confirm"), open: again[0], hidden: again[1] } };
}

export type Look = Pair & Readonly<{ steps: readonly Readonly<{ step: Step; about: string; state: string; lines: string[] }>[]; advice: Advice; reviewers: ReturnType<typeof adviseReviewers>; /** The settings that would change if the owner follows the advice. */ change: string[] }>;
/** Every step of a day with its state and numbers, and the advice. Without a pair it is the last day that was asked for, or null. */
export function look(project: Pick<Project, "models" | "efforts" | "reviewers">, all: readonly Use[], exams: Exams, pair?: Pair): Look | null {
  const day = dayOf(all, pair);
  if (day === null) return null;
  const got = gotOf(day, exams), steps = NAMES.map((step) => {
    const asked = day.steps[step], state = asked?.use.state, lines = got[step].got.flatMap((g, i): string[] => {
      const t = asked!.run.trials[i], plain = step === "first" && i === 1;
      if (g === null) return [];
      const lacks = got[step].done ? without(g) : g.left > 0 ? ` ${g.left} ${g.left === 1 ? "case has" : "cases have"} no result yet.` : "";
      if (step === "reviewers") return [toldPanels(g as PanelsCompared, day.new) + lacks];
      // Of hidden cases that are not all done not even a sum is told: over one case it would be that case's result.
      if (t.hidden && !got[step].done) return [`${g.left} hidden ${g.left === 1 ? "case has" : "cases have"} no result yet`];
      return [`${step === "efforts" ? `${effortOf(t.now as Version)}: ` : t.hidden ? "Hidden cases: " : ""}${told(g as Compared, plain ? "plain Claude Code" : day.old, plain ? "Hamlet on the new model" : day.new)}${lacks}`];
    });
    return { step, about: STEPS[step], lines, state: examFor(step, exams) === null ? "not there yet" : asked === undefined ? "not asked for yet" : got[step].done ? "done" : state === "asked" ? "waits for the owner's yes" : state !== "yes" ? "stopped before its end" : asked.use.began === null ? "may be run" : "begun" };
  });
  const results = resultsOf(day, got), advice = advise(results), reviewers = adviseReviewers(results, new Set(elsewhere(project).map((r) => `${r.provider} ${r.model}`)).size);
  return { old: day.old, new: day.new, steps, advice, reviewers, change: [...(advice.do === "switch" ? changes(project, advice.model, advice.effort) : []), ...(reviewers.do === "switch" ? project.reviewers.filter((r) => r.provider === "claude" && r.model !== day.new).map((r) => `reviewers, ${r.name}: "model": ${JSON.stringify(r.model ?? null)} becomes ${JSON.stringify(day.new)}`) : [])] };
}
/** The bank gives another Claude model to Claude reviewers alone. */
const elsewhere = ({ reviewers }: Pick<Project, "reviewers">): Project["reviewers"] => reviewers.filter((r) => r.provider !== "claude");
const changes = ({ models, efforts }: Pick<Project, "models" | "efforts">, model: string, effort: string | null): string[] =>
  ([["models", models.claude, model], ["efforts", efforts.claude, effort ?? undefined]] as const).filter(([, was, now]) => was !== now).map(([what, was, now]) => `${what}: "claude": ${JSON.stringify(was ?? null)} becomes ${JSON.stringify(now ?? null)}`);

export const ADVICE: Readonly<Record<Advice["do"], string>> = { switch: "Switch to it", keep: "Keep the old one", yours: "Yours to weigh", confirm: "Looks better, not confirmed", unknown: "No advice yet" };
/** The same for a terminal. */
export const shown = (l: Look, step?: Step): string => [
  `${l.new} against ${l.old}`, ...l.steps.filter((s) => step === undefined || s.step === step).flatMap((s) => [`\n${s.step}: ${s.state}`, `  ${s.about}`, ...s.lines.map((x) => `  - ${x}`)]),
  ...(step === undefined ? [`\nBuilders: ${ADVICE[l.advice.do]}`, ...l.advice.why.map((w) => `  - ${w}`), `\nReviewers: ${ADVICE[l.reviewers.do]}`, ...l.reviewers.why.map((w) => `  - ${w}`), ...(l.change.length > 0 ? ["\nWhat would change in harness.json, by a session and only after the owner's yes:", ...l.change.map((c) => `  - ${c}`)] : [])] : []),
].join("\n");

const LIMITS = ["calls", "tokens", "hours"] as const;
type Limit = (typeof LIMITS)[number];
const numbers = (n: Readonly<Record<Limit, number>>): string => `${Math.ceil(n.calls).toLocaleString("en")} calls, ${(n.tokens / 1e6).toFixed(1)} million tokens and ${Math.ceil(n.hours)} ${Math.ceil(n.hours) === 1 ? "hour" : "hours"}`;
/** What a run may use at the least, so that it can end one case also when that takes more than most do. */
const LEAST: Readonly<Record<Limit, number>> = { calls: 20, tokens: 1, hours: 3 };
/** Puts one step before the owner with its limits, a third above what it most likely takes. Gives what to tell. */
export async function ask(project: Pick<Project, "name" | "efforts" | "reviewers">, all: readonly Use[], exams: Exams, given: Pair & Readonly<{ step?: string; commit?: string }> & Readonly<Partial<Record<Limit, number>>>, put = askUse): Promise<string> {
  const pair = { old: given.old, new: given.new }, effort = project.efforts.claude ?? null, commit = given.commit ?? dayOf(all, pair)!.was?.commit ?? "";
  const day = dayOf(all, pair, version("old", commit, pair.old, effort))!, got = gotOf(day, exams), step = (given.step ?? NAMES.find((s) => !got[s].done)) as Step | undefined;
  if (step === undefined) throw new Error("every step has its results: look at them with show");
  if (!NAMES.includes(step)) throw new Error(`--step is one of ${NAMES.join(", ")}`);
  const exam = examFor(step, exams);
  if (exam === null) throw new Error(`${step} is not there yet: it needs ${step === "reviewers" ? "the reviewers' bank" : "the past work"}, which has no cases. First make them: node src/${step === "reviewers" ? "bank.ts <harness.json> pick" : "replays.ts <harness.json> make"}`);
  if (step !== "reviewers" && !ID.test(commit)) throw new Error("say with --commit which commit of Hamlet is installed, by its full id");
  if (got[step].done) throw new Error(`${step} has its results already: look at them with show`);
  const last = day.steps[step]?.use;
  if (last?.state === "yes" && last.calls < last.most.calls) throw new Error(`run ${last.id} of this step has its yes already: go on with run --ask ${last.id}`);
  let best: string | null = null;
  if (step === "confirm") {
    const missing = (["first", "efforts"] as const).filter((s) => !got[s].done), said = advise({ ...resultsOf(day, got), confirm: null });
    if (missing.length > 0) throw new Error(`confirm tries the best of the two steps before it again, and ${missing.join(" and ")} did not run to the end on this commit`);
    if (said.do !== "confirm" && said.do !== "yours") throw new Error(`there is nothing to confirm. ${said.why[0]} The reviewers can be tried all the same, with --step reviewers`);
    best = said.effort;
  }
  const run: Run = { step, trials: trialsOf(step, pair, commit, effort, best), ...pair };
  const no = run.trials.map((t) => exam.cannot?.(t) ?? null).find((why) => why !== null);
  if (no) throw new Error(no);
  if (run.trials.some((t) => t.hidden && !hiddenFree(project.name, "replay", [nameless(t.was as Version), nameless(t.now as Version)], t))) throw new Error(`${ASKED}, and not as many as this step asks. They are asked only once, so these two can't be confirmed`);
  const others = step === "reviewers" ? elsewhere(project).map((r) => `${r.name} (${r.provider})`) : [];
  const guesses = run.trials.map((t) => exam.guess(t)), known = guesses.every((g) => g !== null), sum = (k: Limit): number => guesses.reduce((n, g) => n + (g?.[k] ?? 0), 0);
  if (!known && LIMITS.some((k) => given[k] === undefined)) throw new Error("nobody knows yet what this takes: say the most it may use with --calls, --tokens and --hours");
  // After a first try all that is left may be cases that show nothing. Each of them is tried twice, in two starts, and a limit below that would end every run before the step.
  const stuck = last !== undefined && got[step].got.every((g) => g !== null && g.left <= casesIn(g) / OUT), more = Math.max(stuck ? 4 : 4 / 3, LEAST.calls / Math.max(sum("calls"), 1));
  const most = Object.fromEntries(LIMITS.map((k) => [k, given[k] ?? Math.max(LEAST[k], Math.ceil(sum(k) * more))])) as Record<Limit, number>;
  const what = `Try ${pair.new} against ${pair.old}${pair.old === pair.new ? ", the model in use against itself" : ""}: ${STEPS[step]}.${step === "confirm" ? ` The best was ${pair.new} ${best === null ? "at its usual effort" : `at ${best} effort`}.` : ""}${others.length > 0 ? ` On another provider than Claude, and so the same on both sides: ${others.join(", ")}.` : ""} ${known ? `Most likely about ${numbers({ calls: sum("calls"), tokens: sum("tokens"), hours: sum("hours") })}, by ${[...new Set(guesses.map((g) => g!.from))].join(" and ")}.${["first", "efforts"].includes(step) ? " A version that stands in more than one comparison is run once, so it may take less." : ""}` : "Nobody knows yet what it takes, so its limits were set by hand."}`;
  // Said before the first hours are paid for: the day ends with the hidden cases.
  const ends = step === "first" ? (exam.cannot?.(trialsOf("confirm", pair, commit, effort, effort)[1]) ?? null) : null;
  return `${step === "first" ? "A newer model often needs a newer Claude Code. Update that before you begin, since a change halfway spoils the comparison.\n" : ""}${ends === null ? "" : `As it stands this day can't be confirmed at its end: ${ends}.\n`}${what}\nIt may use at most ${numbers(most)}. That waits for the owner's yes on the Progress page as run ${await put(project.name, { kind: "model-day", what, run, most })}.`;
}

/** Works through what a run still lacks, and says how it stands. True when its step has ended. */
export async function work(meter: Meter, exams: Exams, signal: AbortSignal, say: (line: string) => void = console.log): Promise<boolean> {
  const run = runOf(meter.plan.run), exam = run && examFor(run.step, exams);
  if (run === null) throw new Error(`run ${meter.id} is none that model-day asks for`);
  if (!exam) throw new Error(`${run.step} is not there yet`);
  const got = () => run.trials.map((t) => exam.compared(t)), before = JSON.stringify(got());
  let why = "";
  try {
    for (const [i, t] of run.trials.entries()) {
      signal.throwIfAborted();
      say(`${run.step}, ${i + 1} of ${run.trials.length}`);
      await exam.run(t, meter, signal).catch((error: Error) => {
        if (!t.hidden || error instanceof Spent || error instanceof NotNow || signal.aborted || error.message === ASKED) throw error;
        throw new Error("a fault in the hidden cases. Its words are kept back, since they may name one", { cause: error });
      });
    }
  } catch (error) {
    // Any other error is a fault, and the same run can go on once it is mended.
    if (!(error instanceof Spent) && !signal.aborted) throw error;
    why = signal.aborted ? "it was stopped" : (error as Error).message;
  }
  const now = got(), lacks = now.filter((c) => c === null || c.left > 0), which = lacks.map((c) => (c === null ? "all cases" : `${c.left} of ${casesIn(c)} cases`)).join(", ");
  // Each exam went through all that was missing, and there is nothing that was not there before.
  const again = why === "" && JSON.stringify(now) === before;
  if (why === "" && (lacks.length === 0 || (again && lacks.every((c) => c !== null && c.left <= casesIn(c) / OUT)))) {
    // Also where the last call took it over a limit: all that it was for is there.
    meter.end(DONE), say(`${run.step} is done.${lacks.length > 0 ? ` Left out, since they showed nothing again: ${which}.` : ""} Look at it with show${run.step === NAMES.at(-1) ? "" : ", and ask again for the next step"}.`);
    return true;
  }
  const use = uses(meter.file).find((u) => u.id === meter.id)!, over = use.state !== "yes" || use.calls >= use.most.calls;
  // Hours and tokens end a run by themselves. Calls do not, since the last one may still be at work, and here none is.
  if (over && use.state === "yes") meter.end(`it has made its ${use.most.calls} calls`);
  say(`${run.step} is not done${why === "" ? "" : `: ${why}`}.${lacks.length > 0 ? ` ${lacks.length} of its ${run.trials.length} comparisons lack results: ${which}.` : ""}${again ? " This start brought nothing new, and more than a tenth of the cases is too many to leave out. Find out first why they show nothing." : ""} What has ended is kept and is not done again. ${over ? "Ask for this step again, and a new yes covers the rest" : `Start run ${meter.id} again to go on`}.`);
  return false;
}
const casesIn = (c: Compared | PanelsCompared): number => c.left + ("unsolved" in c ? c.unsolved.cases : c.missed.cases + c.alarms.cases);

const USAGE = `usage: node src/model-day.ts <harness.json> ask | show --old <model> --new <model> [--step ${NAMES.join("|")}]
       ask also takes --commit <the installed Hamlet's>, and --calls, --tokens and --hours for limits of your own, and --hamlet <a clone of Hamlet>
       node src/model-day.ts <harness.json> run --ask <number> --sign-in <a folder in Hamlet's own, with a Claude sign-in> [--hamlet <a clone of Hamlet, unless one was named before>]
What shows how past work ended and lies where Hamlet does not look, such as your own checkout, has to be named in HARNESS_SHUT, by full path, with a colon between two.`;
/** The command, with what it is given. A test says which past work there is. */
export async function command(args: readonly string[], exams: (project: Project) => Exams = examsOf): Promise<void> {
  const text = { type: "string" } as const, { positionals: [file, verb, ...rest], values: v } = parseArgs({ args: [...args], allowPositionals: true, options: { old: text, new: text, step: text, commit: text, calls: text, tokens: text, hours: text, ask: text, "sign-in": text, hamlet: text } });
  const whole = (name: Limit | "ask"): number | undefined => { const n = Number(v[name]); if (v[name] !== undefined && !(Number.isInteger(n) && n > 0)) throw new Error(`--${name} is a whole number above 0`); return v[name] === undefined ? undefined : n; };
  const pair = v.old && v.new ? { old: v.old, new: v.new } : undefined;
  if (!file || rest.length > 0 || !["ask", "run", "show"].includes(verb) || (verb === "ask" && !pair) || (verb === "run" && !(v.ask && v["sign-in"])) || (v.step !== undefined && !NAMES.includes(v.step as Step))) throw new Error(USAGE);
  const project = readProject(file), at = useFile(project.name), past = exams(project);
  if (verb === "show") {
    const seen = look(project, uses(at), past, pair);
    return console.log(seen === null ? "No day with a new model was asked for yet." : shown(seen, v.step as Step | undefined));
  }
  /** The versions of Hamlet that a run needs. The reviewers read without another one, and in rooms of their own. */
  const needs = (run: Run | null): string[] | null => (run?.step === "reviewers" ? null : (run?.trials ?? []).flatMap((t) => [t.was, t.now] as Version[]).map((x) => x.commit));
  if (verb === "ask") return console.log(await ask(project, uses(at), past, { ...pair!, step: v.step, commit: v.commit, calls: whole("calls"), tokens: whole("tokens"), hours: whole("hours") }, async (name, plan) => {
    const commits = needs(plan.run as Run);
    if (commits !== null) await couldStart(name, commits, v.hamlet);
    return askUse(name, plan);
  }));
  const id = whole("ask")!;
  // The daily work of this machine goes first, before a day that takes its hours.
  setPriority(15), signIn(resolve(v["sign-in"]!));
  const commits = needs(runOf(uses(at).find((u) => u.id === id)?.run));
  if (commits !== null) await canStart(project.name, commits, v.hamlet);
  if (!(await work(openMeter(at, id, "model-day"), past, untilStopped()))) process.exitCode = 1;
}
if (import.meta.main) await command(process.argv.slice(2)).catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
