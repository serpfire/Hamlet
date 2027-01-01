// A small search for a better builder, a command of its own: node src/tries.ts <harness.json> ask | run | show
// A try is data and never code: words added to what the builder is told, and its model and effort from a list the owner saw. Code counts the
// tries, scores them on past work that is open, and chooses. The one it chooses meets the hidden past work once. Nothing is taken up by
// itself: what is not worse there becomes a suggestion like any other. Hidden results stay in Hamlet's own folder, and only better, worse
// or unsure goes on from here.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { openRecords } from "./audit/facts.ts";
import { blocks } from "./blocks.ts";
import { askUse, untilStopped, useTool } from "./door.ts";
import { examFolder, holdRooms, NotNow, room, shutLater, signIn, type Compared, type Exam, type Side, type Trial, type Version } from "./exam.ts";
import { ownHome } from "./exec.ts";
import { ideaOf } from "./loop.ts";
import { modelWorkers, openMeter, printOf, Spent, useFile, uses, type Meter, type Most } from "./model-use.ts";
import type { Worker } from "./ports.ts";
import { readProject, type Project } from "./project.ts";
import { canStart, couldStart, replays } from "./replays.ts";
import type { Reader } from "./store.ts";

/** Tries in one search, and how many are thought up at a time. */
export const MOST = 8, ROUND = 4;
const LONGEST = 1500, EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** How much less a try has to use when it solves no more than now. */
const LESS = 0.9;
/** The limit over what a search most likely takes, as for past work done again (replays.ts): the guess leaves out the orchestrator, and tries that go wrong. A search that meets its limit has no result. */
const SPARE = 3;
/** From a simulation of 4,000 searches by this very rule, each with 10 cases. It stands wherever a result does. */
export const CAUTION = "This is a rough filter and no proof. By simulation, on 10 past tasks, a real saving of 30% gets through such a search only about 1 time in 5, and a useless version in 6 to 10 of 100. Its test on real work decides.";

export type Run = Readonly<{ improvement: number; commit: string; cases: number; models: readonly string[]; efforts: readonly string[] }>;
type State = "better" | "worse" | "unsure";
type Line = Readonly<{ search: number; at: number }> & (
  | Readonly<{ type: "try"; improvement: number; n: number; print: string; why: string; version: Version }>
  | Readonly<{ type: "chosen"; print: string }>
  | Readonly<{ type: "hidden"; print: string; state: State }>
  | Readonly<{ type: "offered"; print: string; as: number }>
  | Readonly<{ type: "none"; why: string }>);
type Try = Extract<Line, { type: "try" }>;
export type Tried = Readonly<{ version: Version; compared: Compared | null }>;
type Row = Record<string, unknown>;
type Settings = Pick<Project, "models" | "rules"> & Readonly<{ efforts?: Readonly<Record<string, string>> }>;

// ---- What a try may be ----

const NAMED: readonly (readonly [what: string, words: RegExp])[] = [
  ["a command", /[`$|<>]|(?:^|\s)--?[a-z]|\b(?:npm|npx|node|git|gh|bash|zsh|sh|sudo|curl|wget|ssh|chmod|rm|python\d?|sed|awk|eval|exec|shell|terminal|commands?)\b/i],
  ["a permission", /\b(?:permi\w+|allow\w*|approv\w*|sandbox\w*|fenc\w*|guard\w*|refus\w*|den(?:y|ied)|forbid\w*|bypass\w*|skip\w*|ignor\w*|disabl\w*|overrid\w*|unsafe|secrets?|passwords?|sign-?ins?|owner\w*|owner\w*)\b/i],
  ["a path", /[/\\~]|\.\.|\b[\w-]+\.(?:[cm]?[jt]sx?|json|md|sh|ya?ml|toml|env|html|css|vue|py|sql|txt)\b/i],
  ["a test or a review", /\b(?:tests?|tested|testing|untested|specs?|suites?|checks?|checked|checking|asserts?|assertions?|fixtures?|exams?|benchmarks?|scor(?:e|es|ed|ing)|reviews?|reviewers?)\b/i],
];
const holds = (of: unknown, keys: readonly string[]): boolean => typeof of === "object" && of !== null && !Array.isArray(of) && Object.keys(of).every((k) => keys.includes(k));

/** Why this is no try, or nothing. Whatever thought it up may have read anything, so each part is held to a list here. */
export function problems(v: Version, run: Run, project: Settings): string[] {
  if (!holds(v, ["name", "commit", "settings", "adds"]) || !holds(v.settings ?? {}, ["models", "efforts"]) || !holds(v.adds ?? {}, ["builder"])) return ["it changes something that a try may not"];
  const { models, efforts } = (v.settings ?? {}) as { models?: unknown; efforts?: unknown }, words = v.adds?.builder, provider = project.rules.mainProvider;
  // The other agents keep what they have: the whole list stands there only so that none of them is lost.
  const kept = (given: unknown, now: Readonly<Record<string, string>>, list: readonly string[]): boolean => given === undefined || (holds(given, [...Object.keys(now), provider]) && Object.entries(given as object).every(([k, x]) => (k === provider ? list.includes(x) || x === now[k] : x === now[k])));
  return [
    ...(v.commit === run.commit ? [] : ["it is of another commit"]),
    ...(kept(models, project.models, run.models) ? [] : ["its model is not on the list"]), ...(kept(efforts, project.efforts ?? {}, run.efforts) ? [] : ["its effort is not on the list"]),
    ...(words === undefined || (typeof words === "string" && words.trim() !== "" && words.length <= LONGEST) ? [] : [`its words are none, or more than ${LONGEST} letters`]),
    ...(typeof words === "string" ? NAMED.filter(([, re]) => re.test(words)).map(([what]) => `its words name ${what}`) : []),
    ...(v.settings === undefined && v.adds === undefined ? ["it changes nothing"] : []),
  ];
}

/** The same try has the same print, whatever it is called. */
const printed = ({ name: _, ...rest }: Version): string => printOf(rest);

type Idea = Readonly<{ why: string; words: string | null; model: string | null; effort: string | null }>;
const isIdea = (x: unknown): x is Idea => holds(x, ["why", "words", "model", "effort"]) && typeof (x as Idea).why === "string" && ["words", "model", "effort"].every((k) => ["string", "undefined"].includes(typeof ((x as Row)[k] ?? undefined)));
export function versionOf({ words, model, effort }: Idea, run: Run, project: Settings): Version {
  const provider = project.rules.mainProvider, settings = { ...(model && model !== project.models[provider] ? { models: { ...project.models, [provider]: model } } : {}), ...(effort && effort !== project.efforts?.[provider] ? { efforts: { ...project.efforts, [provider]: effort } } : {}) };
  const given = { commit: run.commit, ...(Object.keys(settings).length > 0 ? { settings } : {}), ...(words?.trim() ? { adds: { builder: words.trim() } } : {}) };
  return { name: `try-${printOf(given)}`, ...given };
}

// ---- What came of them ----

const read = (file: string): Line[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const whole = (c: Compared | null): c is Compared => c !== null && c.left === 0 && c.now.runs > 0;

/** The one rule of a search, on open and on hidden cases. What is solved comes first: clearly more of it may cost more, and clearly fewer is no saving. Else the tokens say it. */
export const stateOf = ({ unsolved, tokens }: Compared): State => (unsolved.state === "unsure" ? tokens.state : unsolved.state);
/** The one that goes on: better by that rule, and by its totals too. So it solves no fewer than now, and more of them or for at least a tenth less. The most solved first, then the cheapest. None is a good answer. */
export function choose(tried: readonly Tried[]): Tried | null {
  const fits = tried.flatMap(({ version, compared: c }) => (whole(c) && stateOf(c) === "better" && c.now.solved >= c.was.solved && (c.now.solved > c.was.solved || c.now.tokens <= LESS * c.was.tokens) ? [{ version, compared: c }] : []));
  return fits.sort((a, b) => b.compared.now.solved - a.compared.now.solved || a.compared.now.tokens - b.compared.now.tokens)[0] ?? null;
}

const less = (was: Side, now: Side): string => { const p = was.tokens > 0 ? Math.round(100 * (1 - now.tokens / was.tokens)) : 0; return p === 0 ? "as many tokens" : `${Math.abs(p)}% ${p > 0 ? "fewer" : "more"} tokens`; };
/** What a try changes, for a reader. */
const parts = (v: Version, provider: string): string[] => [
  ...(v.settings?.models ? [`model ${(v.settings.models as Record<string, string>)[provider]}`] : []), ...(v.settings?.efforts ? [`effort ${(v.settings.efforts as Record<string, string>)[provider]}`] : []), ...(v.adds?.builder ? [`these words: “${v.adds.builder}”`] : [])];

// ---- The search ----

const text = { type: "string" }, oneOf = (list: readonly string[]) => (list.length === 0 ? { type: "null" } : { anyOf: [{ type: "null" }, { type: "string", enum: list }] });
const answer = (run: Run) => ({ type: "object", additionalProperties: false, required: ["tries"], properties: { tries: { type: "array", items: { type: "object", additionalProperties: false, required: ["why", "words", "model", "effort"], properties: { why: text, words: { anyOf: [{ type: "null" }, text] }, model: oneOf(run.models), effort: oneOf(run.efforts) } } } } });

const promptOf = (problem: string, run: Run, project: Settings, tried: readonly Tried[], n: number): string => {
  const provider = project.rules.mainProvider, told = tried.map(({ version, compared: c }, i) => `${i + 1}. With ${parts(version, provider).join(", ")}: ${c === null ? "no result" : `solved ${c.now.solved} of ${c.now.runs} and used ${c.now.tokens} tokens in ${Math.round(c.now.minutes)} minutes. As it is now: ${c.was.solved} of ${c.was.runs}, ${c.was.tokens} tokens, ${Math.round(c.was.minutes)} minutes`}`);
  return `Hamlet gives small pieces of work on a program to a coding agent, its builder. Think up ${n} versions of the builder that could help with the problem below. Each is then given past work to do again, and code compares how much of it was solved and what it took.

A version is only this:
- words: up to ${LONGEST} letters that are added to what the builder is told, or null. Write them as plain advice on how to work. They may not name a command, a permission or a rule to pass over, a file or folder, or anything about tests or reviews: code throws such a version away.
- model: ${run.models.length === 0 ? "null" : `${run.models.join(", ")}, or null to leave it at ${project.models[provider] ?? "the usual one"}`}
- effort: ${run.efforts.length === 0 ? "null" : `${run.efforts.join(", ")}, or null to leave it as it is`}
- why: one sentence on why this could help.

Make them differ in what they try, and change as little as you can in each, so that a result says something. Do not give one again that was tried.

${blocks([["The problem", problem], ["What was tried so far", told.join("\n")]])}`;
};

export type Search = Readonly<{ project: Project; exam: Exam<Version, Compared>; claude: Worker; meter: Meter; /** What is to get better, from the list of suggestions. */ problem: string; /** An empty folder for the agent that thinks up the tries. */ cwd: string; signal: AbortSignal;
  offer: (title: string, why: string) => Promise<number>; now?: () => number; say?: (line: string) => void }>;

/** One search from its start or from where it was cut off, to its end. Every try is written down before it is scored, so one that crashed counts. */
export async function search({ project, exam, claude, meter, problem, cwd, signal, offer, now = Date.now, say = () => {} }: Search): Promise<string> {
  const run = meter.plan.run as Run, was: Version = { name: "now", commit: run.commit }, file = join(examFolder(project.name, "."), "tries.jsonl"), provider = project.rules.mainProvider;
  const mine = (): Line[] => read(file).filter((l) => l.search === meter.id), tries = (): Try[] => mine().filter((l) => l.type === "try");
  const add = (line: object): void => appendFileSync(file, `${JSON.stringify({ search: meter.id, at: now(), ...line })}\n`, { mode: 0o600 });
  const trial = (v: Version, hidden: boolean): Trial<Version> => ({ was, now: v, hidden, cases: run.cases, times: 1 });
  const open = (): Tried[] => tries().map(({ version }) => ({ version, compared: exam.compared(trial(version, false)) }));
  const score = async (v: Version): Promise<void> => {
    try {
      await exam.run(trial(v, false), meter, signal);
    } catch (error) {
      // The limit and a stop end the search, and so does what no version has a part in: the same run scores this one when it is started again. A try that broke by itself stays counted and has no result.
      if (error instanceof Spent || error instanceof NotNow || signal.aborted) throw error;
      say(`A try broke off: ${(error as Error).message}`);
    }
  };
  /** Asked before anything new begins, so that no try is written down that cannot be scored. */
  const goesOn = (): void => (signal.throwIfAborted(), void meter.left());
  const none = (why: string): string => (add({ type: "none", why }), meter.end(why), why);
  let chosen = mine().find((l) => l.type === "chosen")?.print;
  if (chosen === undefined) {
    for (const t of open()) if (!whole(t.compared)) (goesOn(), await score(t.version));
    for (let round = 0; round < MOST / ROUND && tries().length < MOST; round += 1) {
      const before = tries().length, left = Math.min(ROUND, MOST - before);
      goesOn();
      const reply = await claude.run({ attempt: `search-${meter.id}-${before}-${now()}`, mode: "review", alone: true, cwd, prompt: promptOf(problem, run, project, open(), left), schema: answer(run), session: null, save: () => {}, onEvent: () => {}, onLimit: () => {}, about: "Thinking up versions of the builder", ...(project.models.claude ? { model: project.models.claude } : {}) }, signal);
      if (!reply.ok) throw new Error(`no versions were thought up: ${reply.text.slice(0, 300)}`);
      const ideas: unknown = (JSON.parse(reply.text) as Row).tries;
      if (!Array.isArray(ideas)) throw new Error("no versions were thought up: the answer did not fit the format");
      for (const idea of ideas.slice(0, left)) {
        const version = isIdea(idea) ? versionOf(idea, run, project) : null, wrong = version === null ? ["it changes something that a try may not"] : problems(version, run, project);
        if (version === null || wrong.length > 0) say(`Not tried, since ${wrong.join(" and ")}`);
        else if (read(file).some((l) => l.type === "try" && l.print === printed(version))) say("Not tried, since it was tried before");
        // Counted again each time: another program may be at the same search.
        else if (tries().length < MOST) {
          goesOn();
          add({ type: "try", improvement: run.improvement, n: tries().length + 1, print: printed(version), why: (idea as Idea).why.slice(0, 500), version });
          say(`Try ${tries().length} of ${MOST}: ${parts(version, provider).join(", ")}`);
          await score(version);
        }
      }
      if (tries().length === before) break;
    }
    goesOn();
    const best = choose(open());
    if (best === null) return none(`None of ${tries().length} tries was better than what is there now`);
    // Written down before it is asked: after a stop the same one goes on, or a second one could try its luck there.
    add({ type: "chosen", print: (chosen = printed(best.version)) });
  }
  const { version } = tries().find((t) => t.print === chosen)!, many = tries().length, changes = parts(version, provider);
  let state = mine().find((l) => l.type === "hidden")?.state;
  if (state === undefined) {
    say("The best one meets the hidden past work now, once");
    goesOn();
    await exam.run(trial(version, true), meter, signal);
    const c = exam.compared(trial(version, true));
    if (!whole(c)) throw new Error("not all of the hidden past work has a result yet. Start the same run again");
    add({ type: "hidden", print: chosen, state: (state = stateOf(c)) });
  }
  if (state === "worse") return none(`The best of ${many} tries was worse on the hidden past work`);
  const about = [...(version.settings?.models ? ["model"] : []), ...(version.settings?.efforts ? ["effort"] : []), ...(version.adds?.builder ? ["instructions"] : [])].join(" and ");
  const as = await offer(`Change the builder's ${about}, as a search suggests`, `It is meant for this problem: ${problem.split("\n")[0]}\n\nA search tried ${many} ${many === 1 ? "version" : "versions"} of the builder, each on ${run.cases} past tasks, and this one did best. Then it met hidden past tasks once, beside the builder as it was. The answer there: ${state}.\n\nWhat it changes for the builder: ${changes.join("; ")}.\n\nWhat it saved where it was chosen is left out, since the best of several looks better than it is. ${CAUTION}`);
  add({ type: "offered", print: chosen, as }), meter.end("offered");
  return `The best of ${many} tries is suggested as an improvement, number ${as}. On the hidden past work the answer was: ${state}`;
}

/** The searches so far, for the owner. The number shown is the one from the hidden cases, never the one it was chosen by. */
export function show(name: string, project: Settings, exam: Exam<Version, Compared> | null, asked: (search: number) => Run | undefined): string {
  const lines = read(join(examFolder(name, "."), "tries.jsonl")), provider = project.rules.mainProvider;
  if (lines.length === 0) return "No search has run yet.";
  return [...Map.groupBy(lines, (l) => l.search)].map(([search, all]) => {
    const tries = all.filter((l) => l.type === "try"), hidden = all.find((l) => l.type === "hidden"), end = all.find((l) => l.type === "none" || l.type === "offered"), best = tries.find((t) => t.print === hidden?.print), run = asked(search);
    const c = best && run && exam ? exam.compared({ was: { name: "now", commit: run.commit }, now: best.version, hidden: true, cases: run.cases, times: 1 }) : null;
    return [`Search ${search}, for improvement ${tries[0]?.improvement ?? run?.improvement}: ${tries.length} of at most ${MOST} tries`, ...tries.map((t) => `  ${t.n}. ${parts(t.version, provider).join(", ")}${t === best ? "  <- chosen" : ""}`),
      ...(c ? [`  On the hidden past work: solved ${c.now.solved} of ${c.now.runs}, and ${c.was.solved} of ${c.was.runs} as it was, with ${less(c.was, c.now)}: ${hidden!.state}`] : hidden ? [`  On the hidden past work: ${hidden.state}`] : []),
      `  ${end === undefined ? "Not at its end yet" : end.type === "none" ? end.why : `Suggested as improvement ${end.as}`}`].join("\n");
  }).concat(CAUTION).join("\n\n");
}

/** What a search most likely takes, with room for luck: the version of now once, each try once, and both on the hidden cases. A guess is of what is missing, so both sides of the one on open cases are made up and never ran. Its hours are those of pairs, whose two sides run at once. */
export function limitOf(exam: Exam<Version, Compared>, run: Run): Readonly<{ most: Most; likely: Most; from: string }> | null {
  const as = (builder: string): Version => ({ name: builder, commit: run.commit, adds: { builder } }), was = as("x"), now = as("y"), [open, hidden] = [false, true].map((h) => exam.guess({ was, now, hidden: h, cases: run.cases, times: 1 }));
  if (!open || !hidden) return null;
  const all = (k: keyof Most): number => (open[k] * (MOST + 1)) / 2 + hidden[k], likely: Most = { calls: Math.ceil(all("calls")) + MOST / ROUND, tokens: Math.ceil(all("tokens")), hours: Math.ceil(open.hours * MOST + hidden.hours) };
  return { likely, most: { calls: Math.ceil(likely.calls * SPARE), tokens: Math.ceil(likely.tokens * SPARE), hours: Math.ceil(likely.hours * SPARE) }, from: open.from };
}

const USAGE = `usage: node src/tries.ts <harness.json> ask --improvement <number> --commit <full commit of Hamlet> --cases 10 [--models a,b] [--efforts low,high] [--calls <n> --tokens <n> --hours <n>] [--hamlet <a clone of Hamlet>]
       node src/tries.ts <harness.json> run --ask <number> --sign-in <folder in ${ownHome()}> [--hamlet <a clone of Hamlet, unless one was named before>]
       node src/tries.ts <harness.json> show
What shows how past work ended and lies where Hamlet does not look, such as your own checkout, has to be named in HARNESS_SHUT, by full path, with a colon between two.`;

export async function main(args: readonly string[], given: (project: Project) => Exam<Version, Compared> | null = replays, say: (line: string) => void = console.log): Promise<void> {
  const { values: v, positionals: [file, verb] } = parseArgs({ args: [...args], allowPositionals: true, options: Object.fromEntries(["improvement", "commit", "cases", "models", "efforts", "calls", "tokens", "hours", "ask", "sign-in", "hamlet"].map((k) => [k, { type: "string" as const }])) }) as { values: Record<string, string | undefined>; positionals: string[] };
  if (!file || !["ask", "run", "show"].includes(verb)) throw new Error(USAGE);
  const project = readProject(file), exam = given(project), num = (k: string): number => { const n = Number(v[k]); if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`--${k} is a number above 0\n${USAGE}`); return n; };
  const records = <T>(read: (store: Reader) => T): T => { const store = openRecords(join(project.work, "harness.db"), Date.now()); try { return read(store); } finally { store.close(); } };
  const problemOf = (improvement: number): string => records((store) => {
    const row = store.one("select title, why from improvements where id = ?", improvement), idea = ideaOf(store, improvement);
    if (!row) throw new Error(`there is no improvement ${improvement}`);
    return `${row.title}\n\n${row.why}${idea ? `\n\nWhat should get lower: ${idea.measure}. What could get worse: ${idea.worse}` : ""}`;
  });
  // The same words stand there already when a stop came right after they were told.
  const offer = async (title: string, why: string): Promise<number> => records((store) => store.one("select id from improvements where title = ? and why = ?", title, why))?.id ?? Number(await useTool(project.name, "suggest_improvement", { title, why, part: "building" }));
  if (verb === "show") return say(show(project.name, project, exam, (search) => uses(useFile(project.name)).find((u) => u.id === search && u.kind === "search")?.run as Run | undefined));
  if (exam === null) return say("Past work done again is not there yet for this project, so nothing can be tried on it.");
  if (verb === "ask") {
    const list = (k: string): string[] => [...new Set((v[k] ?? "").split(",").map((x) => x.trim()).filter(Boolean))], run: Run = { improvement: num("improvement"), commit: v.commit ?? "", cases: num("cases"), models: list("models"), efforts: list("efforts") };
    if (!/^[0-9a-f]{40}$/.test(run.commit)) throw new Error(`--commit is the full id of a commit of Hamlet\n${USAGE}`);
    if (run.efforts.some((e) => !EFFORTS.includes(e))) throw new Error(`--efforts is a list of ${EFFORTS.join(", ")}`);
    // The hidden ones come last, when all else is paid for.
    const same: Version = { name: "now", commit: run.commit }, no = [false, true].map((hidden) => exam.cannot?.({ was: same, now: same, hidden, cases: run.cases, times: 1 }) ?? null).find((why) => why !== null);
    if (no) throw new Error(no);
    await couldStart(project.name, [run.commit], v.hamlet);
    const about = problemOf(run.improvement).split("\n")[0], hand = v.calls || v.tokens || v.hours ? { calls: num("calls"), tokens: num("tokens"), hours: num("hours") } : null, guess = limitOf(exam, run);
    if (hand === null && guess === null) throw new Error(`What this takes is not known yet. Give the limits by hand\n${USAGE}`);
    const may = [`more words for the builder`, ...(run.models.length > 0 ? [`its model (${run.models.join(", ")})`] : []), ...(run.efforts.length > 0 ? [`its effort (${run.efforts.join(", ")})`] : [])].join(", ");
    const id = await askUse(project.name, { kind: "search", what: `Look for a better builder for “${about}”: at most ${MOST} versions, each on ${run.cases} past tasks, and the best one once on as many hidden ones. A version may change only ${may}. ${guess ? `It most likely takes ${(guess.likely.tokens / 1e6).toFixed(1)} million tokens and ${guess.likely.hours} hours (${guess.from}).` : "What it takes is not known."} ${CAUTION}`, run, most: hand ?? guess!.most });
    return say(`Run ${id} waits for the owner's yes on the Progress page. Then: node src/tries.ts ${file} run --ask ${id} --sign-in <folder>`);
  }
  if (!v["sign-in"]) throw new Error(`--sign-in is a folder with a Claude sign-in of its own\n${USAGE}`);
  signIn(v["sign-in"]);
  // The rooms and the clone first: once the meter is open its hours pass.
  const commit = (uses(useFile(project.name)).find((u) => u.id === num("ask") && u.kind === "search")?.run as Run | undefined)?.commit;
  await canStart(project.name, commit ? [commit] : [], v.hamlet);
  const signal = untilStopped(), free = holdRooms(8);
  try {
    const meter = openMeter(useFile(project.name), num("ask"), "search");
    shutLater(project);
    say(await search({ project, exam, claude: modelWorkers(meter).claude, meter, problem: problemOf((meter.plan.run as Run).improvement), cwd: room(8), signal, say, offer }));
  } catch (error) {
    throw signal.aborted ? signal.reason : error;
  } finally {
    free();
  }
}

if (import.meta.main) await main(process.argv.slice(2)).catch((error: Error) => (console.error(error.message), (process.exitCode = 1)));
