// A project's settings, read from its harness.json. One bad or unknown setting stops the service with every problem named.
import type { Steps } from "./live.ts";
import type { LiveErrors } from "./live-errors.ts";
import type { NightMoves } from "./night-moves.ts";
import { existsSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { AskRule } from "./asks.ts";
import { RULES, type Rules } from "./engine.ts";
import { PARTS } from "./rule.ts";
import type { FarSetting } from "./far.ts";
import type { Generated } from "./lists.ts";
import { readLayout, type Layout } from "./places.ts";
import type { Rerun } from "./flaky.ts";
import type { Limits } from "./zone.ts";

export type Deploy = Readonly<{ name: string; run: string; verify?: string; undo?: string; paths: readonly string[] }>;
/** `only` runs a few test files, where the word FILES stands for them, so a failure is traced without the whole check. */
export type LandCheck = Readonly<{ run: string; paths: readonly string[]; slow: boolean; only?: string;
  /** It has to pass before anything lands and takes long. A small change it is for rides with the rest, or it would hold them all up alone. */
  long?: true;
  /** What runs in its place while it is switched off by this name (switches.ts). */
  off?: Readonly<{ name: string; run: string }> }>;
export type Reviewer = Readonly<{ name: string; provider: string; model?: string; focus: string; paths: readonly string[]; effort?: string; smallEffort?: string;
  /** It also joins a change that adds or removes a line matching this pattern. */
  lines?: string;
  /** Its findings are kept for comparing and never block. */
  shadow?: boolean;
  /** It also joins every change to a guarded path, and gives the second opinion when the orchestrator would clear one. */
  guards?: boolean;
  /** It judges the last pictures of the screen, against the brief, and is not shown the code. */
  pictures?: boolean;
}>;
/** A question an agent can ask of live data through the harness, which holds the sign-in. `run` is given the question as its last argument. */
export type Lookup = Readonly<{ name: string; run: string; about: string; for: readonly string[];
  /** It takes long, so it runs beside the chat and its result comes as a new message (live.ts): how much of the machine it takes, as a check's width. */
  later?: number }>;
export type Project = Readonly<{
  /** The folder beside harness.json where the project adds to what its agents are told (agents.ts). */
  agents: string;
  name: string; repo: string; work: string; remote: string; main: string;
  /** Run once in a fresh worktree, before its first check. */
  setup: readonly string[];
  /** Folders outside the worktree that `setup` may write in, such as a shared set of packages. Its own worktree and the package managers' caches it always may. */
  setupWrites: readonly string[];
  /** Checks a batch must pass, besides its tasks' own: each on every batch, or only on one that changes its `paths`.
      A `slow` one runs before a normal batch lands and straight after a small one does. */
  landChecks: readonly LandCheck[];
  /** Quick checks a change goes through on a second machine while it waits in line, so that what it breaks is found before it holds up
      a batch. They replace nothing: a batch still runs all of its own. */
  early: readonly Readonly<{ run: string; paths: readonly string[]; /** The workers it starts, when its command does not say. */ width?: number }>[];
  /** Files that a script of the project writes from its code. The harness writes them itself, and no task's change holds them (lists.ts). */
  generated: readonly Generated[];
  /** What counts as small, measured on the finished change. Anything that touches a `risky` path never is. */
  small: Readonly<{ lines: number; files: number; risky: readonly string[] }>;
  /** Run on every task's commit beside its own checks, before anyone reviews it. */
  buildChecks: readonly string[];
  /** The checks a quick change runs when its asker names none. */
  quickChecks: readonly string[];
  /** What the repo tells its agents: `rules` are files every agent gets in full, and `skills` are the ones it may open. */
  guides: Readonly<{ rules: readonly string[]; skills: readonly string[] }>;
  /** Extra rules tried on every second suitable task, until `each` tasks have them and as many have not. `rules` is a file beside harness.json. */
  trial: Readonly<{ name: string; rules: string; each: number }> | null;
  /** A session that holds this many tokens hands its work to a fresh one. A model named here has its own number. */
  handoffAt: Readonly<Record<string, number>>;
  /** What a plan is held to before a builder gets it (planning.ts). `tests` is a program that says which test files a plan's checks run.
      With `lists`, a task says what else uses the part it changes and what was not looked up, with `cases` which cases its tests must prove, and with `scope` what is not part of it. The `reader` is a second agent that reads a plan
      of at least `files` files, on a guarded path, or with `waiting` tasks behind it, for at most `minutes`. It is the builders' own model, unless it names another, at the effort it names or the usual one. With `gaps` the regular look back counts what builders had to ask,
      with `base` a check that fails without the change too is not sent back (known.ts), and with `bites` work goes back when its new tests pass without it (bites.ts). `near` is a program that runs the tests a change most often breaks unnoticed, on the last commit of the checkout it stands in, before any review (near.ts).
      With `missed`, so many repairs a day of bugs that got past also name the test that would have shown the bug (missed.ts). Each can be left out. */
  planning: Readonly<{ tests?: string; lists?: boolean; cases?: boolean; scope?: boolean; gaps?: boolean; base?: boolean; bites?: boolean; hard?: boolean; seen?: boolean; before?: boolean; missed?: number; near?: string; reader?: Readonly<{ provider?: string; model?: string; effort?: string; files: number; waiting: number; minutes: number }> }> | null;
  /** The programs a plan's checks may start with, such as "node --test" or "npm test". */
  allowChecks: readonly string[];
  /** How to run one failed test file by itself, for the checks that begin with `check`. FILE is the file, as the run printed it. */
  reruns: readonly Rerun[];
  /** The right way to run one test file, by where it is. FILE is its path in the repo, and REST what is left of it after `under`. */
  tests: readonly Readonly<{ under: string; run: string }>[];
  /** How a change is told to be the owner's to decide. Left out, any change to a guarded path is. */
  asks: AskRule | null;
  lookups: readonly Lookup[];
  /** Other checkouts of this project on this machine, by full path, whose copy of main is kept as new as Hamlet's own: lookups and the
      tracker's checks read files there. Only that one ref is moved, and never what is checked out. */
  follow: readonly string[];
  /** The fixed list of live steps the owner may say yes to, and the one script that says what each would do and does it (live.ts). Left out, there are none. */
  steps: Steps | null;
  /** How the errors that the live app logs are read, and how often (live-errors.ts). Left out, nobody watches them. */
  liveErrors: LiveErrors | null;
  /** When at night Hamlet plays random presses on its own land queue, and how many plans (night-moves.ts). Left out, it does not. */
  nightMoves: NightMoves | null;
  /** A file with what the owner decided before, one JSON object a line, or several. Read for `past_decisions`, and never shown to a builder. */
  decided: readonly string[];
  /** A file in the repo with the seconds a test file may take: `limitSeconds`, and `slow` for those that took longer when the limit
      began. A change is sent back when a test file it adds or edits takes longer, also by itself. Left out, nothing is held to a time. */
  fileTimes: string | null;
  /** A command that names the tests of code nothing uses, one a line. What a batch adds to them is told to the orchestrator, and holds nothing up (unused.ts). */
  unusedCode: string | null;
  checkMinutes: number;
  /** Lets checks reach the internet. Off, they reach this machine alone. */
  checkNetwork: boolean;
  /** The sites a builder may read, each by its exact host. Left out, builders have no internet. */
  internet: readonly string[];
  /** Lets a builder read public GitHub through the harness, which only ever reads. */
  github: boolean;
  /** Lets every agent's commands use GitHub as the owner's own account (github-relay.ts). */
  githubAccount: boolean;
  reviewers: readonly Reviewer[];
  models: Readonly<Record<string, string>>;
  /** The effort each provider's builders think with. One chosen for a single task goes before it, and left out, the provider's tool decides. */
  efforts: Readonly<Record<string, string>>;
  /** In the order they go out, each only when a batch changes its `paths`. `verify` proves it works live. When that is red,
      `undo` puts back what was live, and the batch comes back out of main. */
  deploys: readonly Deploy[];
  /** How to see a screen while it is being built. A change under `paths` must be looked at, as it is, before it passes. */
  preview: Readonly<{
    /** Starts the dev server; PORT is replaced by a free port. */
    run: string;
    folder: string;
    paths: readonly string[];
    /** Those of `paths` that a screen gets its data from but that draw nothing. A change to these alone is looked at once, since there is no look to improve. */
    behind: readonly string[];
    /** Plain scripts, each by its exact path, that a person read and found to put nothing new on a screen when only their logic changes: they
        decide where someone goes. It is set here alone. No tool of an agent or the orchestrator writes this file, and a task's worktree does not hold it. */
    steers: readonly string[];
    sizes: readonly string[];
    scheme: "light" | "dark";
    /** The fewest versions an agent must look at before it may stop. */
    looks: number;
    /** The most versions one task may look at. */
    most: number;
    minText: number;
    network: boolean;
    /** Files in the repo that say what good design is here, given to every agent that builds a screen. */
    guides: readonly string[];
    /** A Playwright sign-in state file for a test account, and a browser's path when Chrome is not the one to use. */
    signIn?: string;
    /** A module of the project's own that lets a look use the app signed in: it stands between each page and the world, so it
        decides what a page may read and change, and the agent never holds the sign-in. It is loaded into the harness. */
    access?: string;
    /** What an agent should know before it looks, such as which records it may change. */
    about?: string;
    browser?: string;
    /** Other ways to open a preview, each a button beside its link: the page it opens at, for a task whose worktree has the file `has`. */
    also: readonly Readonly<{ label: string; to: string; has: string }>[];
    /** The ports previews answer on, so each can be opened from another machine. Left out, any free port of this one. */
    ports: readonly number[];
  }> | null;
  /** Where work can come from: "issue" for GitHub Issues, "pull" for its pull requests. */
  sources: readonly string[];
  /** When set, no work starts here that this source does not list, so whatever follows the source sees all of it. `how` says
      what an item must look like, and each of `owners` is whose work it can be, with the label that says so. */
  track: Readonly<{ source: string; how: string; owners: Readonly<Record<string, string>> }> | null;
  /** Only these can be taken in with take_commit. `from` is the commit it was built on, when the work is several commits and
     this is the last. */
  takes: readonly Readonly<{ commit: string; from?: string; said: string }>[];
  /** Providers paid for by an API key (keys.ts), and not by the sign-in of their command: "claude". Codex takes a key by itself, with `codex login --with-api-key`. */
  apiKeys: readonly string[];
  /** New work waits above this load a core, or below this share of free memory. A session that takes more than `sessionGb` is ended. */
  room: Limits & Readonly<{ sessionGb: number }>;
  /** Other machines. This version runs on one machine, so it stays empty. */
  far: readonly FarSetting[];
  /** A program that waits for this harness's turn to land, for a main that another queue lands on too. See turns.ts. */
  turn: string | null;
  /** The folder that holds the log of every question asked of the owner, for any session on this machine. Left out, none is written. */
  answers: string | null;
  batch: number;
  /** The parts of the app, for the board, from a file beside harness.json (places.ts). Left out, the project's folders stand for them. */
  map: Layout | null;
  /** The Guide page, which is there unless this is false. With `first`, the words of a first change to ask for, it also leads someone new
      through that one, and `then` is what it offers to ask for next. */
  guide: Readonly<{ first?: string; then?: string }> | null;
  rules: Rules;
}>;

/** Whether text can be used as a search with something to pick out of it. */
function isPattern(text: unknown): boolean {
  try {
    return typeof text === "string" && new RegExp(`${text}|`).exec("")!.length > 1;
  } catch {
    return false;
  }
}

/** Whether text is one program with its arguments. */
function isCommand(text: unknown): boolean {
  try {
    return typeof text === "string" && commandWords(text).length > 0;
  } catch {
    return false;
  }
}

const wholes = (of: any, names: readonly string[]): boolean => names.every((n) => Number.isInteger(of?.[n]) && of[n] > 0);
const isPlanning = (p: any): boolean => typeof p === "object" && Object.keys(p).every((k) => ["tests", "lists", "cases", "scope", "reader", "gaps", "base", "bites", "near", "hard", "seen", "missed", "before"].includes(k)) && [p.tests, p.near].every((x) => ["string", "undefined"].includes(typeof x))
  && [p.lists, p.cases, p.scope, p.gaps, p.base, p.bites, p.hard, p.seen, p.before].every((x) => x === undefined || typeof x === "boolean") && (p.missed === undefined || (Number.isInteger(p.missed) && p.missed > 0)) && (p.reader === undefined || (["string", "undefined"].includes(typeof p.reader?.provider) && wholes(p.reader, ["files", "waiting", "minutes"])));

/** How hard a model can be told to think, the least first. */
export const EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

const DEFAULTS = { guide: {}, map: null, steps: null, liveErrors: null, nightMoves: null, planning: null, turn: null, answers: null, fileTimes: null, unusedCode: null, guides: {}, trial: null, handoffAt: {}, remote: "origin", main: "main", setup: [], setupWrites: [], landChecks: [], generated: [], early: [], small: {}, buildChecks: [], quickChecks: [], allowChecks: [], reruns: [], tests: [], asks: null, lookups: [], follow: [], decided: [], checkMinutes: 20, checkNetwork: false, internet: [], github: false, githubAccount: false, reviewers: [], models: {}, efforts: {}, deploys: [], preview: null, sources: [], track: null, takes: [], apiKeys: [], room: {}, far: [], batch: 6, rules: {} };

/** What the practice site goes by where its own harness.json says nothing. That file is copied once, by the version someone began with, and
    an update never changes it. So what a later version adds for the practice site belongs here and not in demo/harness.json. */
export const PRACTICE = {
  guide: {
    first: "Turn this page into the front page of a small bakery, with a menu of six things and their prices. Ask me what I think of the look.",
    then: "Add a page to order a cake, opening hours on the front page, and a footer with links on both. Show me the plan first.",
  },
  // A small change lands without a look, so someone new would never get to answer.
  small: { lines: 0, files: 0 },
};
/** The practice site has its "GitHub" in a folder beside its settings. No other project does, also not one that is called demo. In its
    usual folder it may have been given another name. */
const isPractice = (at: string, name: unknown): boolean => (name === "demo" || basename(at) === "practice") && existsSync(join(at, "origin.git"));

export function readProject(file: string): Project {
  const at = resolve(file, "..");
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const known = ["name", "repo", "work", ...Object.keys(DEFAULTS)];
  const all = { ...DEFAULTS, ...(isPractice(at, raw.name) ? PRACTICE : {}), ...raw } as Record<string, any>;
  const small = { lines: 40, files: 4, risky: [], ...all.small };
  const problems = [
    ...Object.keys(raw).filter((k) => !known.includes(k)).map((k) => `${k} is not a setting`),
    ...["name", "repo", "work"].filter((k) => typeof raw[k] !== "string" || raw[k] === "").map((k) => `${k} is missing`),
    ...["setup", "setupWrites", "landChecks", "generated", "early", "buildChecks", "quickChecks", "allowChecks", "reruns", "reviewers", "apiKeys", "deploys", "sources", "takes", "far", "tests", "lookups", "follow", "decided"].filter((k) => !Array.isArray(all[k])).map((k) => `${k} is not a list`),
    ...(Array.isArray(all.reviewers) ? all.reviewers : []).flatMap((r: any, i: number) => ["name", "provider", "focus"].filter((k) => typeof r?.[k] !== "string").map((k) => `reviewers[${i}].${k} is missing`).concat(Array.isArray(r?.paths) ? [] : [`reviewers[${i}].paths is not a list`])),
    ...(Array.isArray(all.setupWrites) ? all.setupWrites : []).filter((p: unknown) => typeof p !== "string" || !/^\/[^/]+\/[^/]+\/./.test(p) || p.split("/").includes("..")).map((p: unknown) => `setupWrites: ${JSON.stringify(p)} is not a folder by its full path, or is too wide`),
    ...(Array.isArray(all.sources) ? all.sources : []).filter((s: any) => !["issue", "bead", "pull"].includes(s)).map((s: any) => `sources: ${JSON.stringify(s)} is not one; use "issue" or "pull"`),
    ...(all.track === null || (all.sources.includes?.(all.track?.source) && all.track.source !== "pull" && typeof all.track.how === "string" && Object.keys(all.track.owners ?? {}).length > 0) ? [] : ["track needs a source that is in sources and can be added to, how an item is written, and its owners"]),
    ...(Array.isArray(all.takes) ? all.takes : []).filter((t: any) => ![t?.commit, t?.from ?? t?.commit].every((c) => /^[0-9a-f]{40}$/.test(c)) || typeof t.said !== "string" || t.said.trim() === "").map((t: any) => `takes: ${JSON.stringify(t)} needs a commit's full id, and what the owner said`),
    ...(Array.isArray(all.deploys) ? all.deploys : []).filter((d: any) => typeof d?.name !== "string" || typeof d?.run !== "string").map((d: any) => `deploys: ${JSON.stringify(d)} needs a name and a run`),
    ...(Array.isArray(all.generated) ? all.generated : []).filter((g: any) => !isCommand(g?.run) || [g.files, g.paths].some((l) => !Array.isArray(l) || l.length === 0 || l.some((p: unknown) => typeof p !== "string" || p === "")) || g.files.some((p: string) => !/^[\w.-][\w./-]*$/.test(p) || p.split("/").includes("..") || p.endsWith("/"))).map((g: any) => `generated: ${JSON.stringify(g)} needs a run with no shell syntax, the files it writes, each by its exact path in the repo, and the paths it reads`),
    ...(Array.isArray(all.early) ? all.early : []).filter((c: any) => typeof c?.run !== "string" || (c.paths !== undefined && !Array.isArray(c.paths)) || (c.width !== undefined && !(Number.isInteger(c.width) && c.width > 0))).map((c: any) => `early: ${JSON.stringify(c)} needs a run, paths that are a list, and a width that is a whole number`),
    ...(Array.isArray(all.reruns) ? all.reruns : []).filter((r: any) => typeof r?.check !== "string" || typeof r?.run !== "string" || !r.run.includes("FILE") || (r.wrappers !== undefined && !Array.isArray(r.wrappers)) || (r.counted !== undefined && !isPattern(r.counted)) || !Object.values(r.steps ?? {}).every((s) => typeof s === "string" && /^[\w./-]+$/.test(s))).map((r: any) => `reruns: ${JSON.stringify(r)} needs a check, and a run that holds FILE`),
    ...(Array.isArray(all.internet) ? all.internet : [""]).filter((h: unknown) => typeof h !== "string" || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || /^[\d.]+$/.test(h)).map((h: unknown) => `internet: ${JSON.stringify(h)} is not one site's exact host, such as docs.example.com`),
    ...(Array.isArray(all.internet) ? all.internet : []).filter((h: unknown) => /(^|\.)github(usercontent)?\.com$/.test(String(h))).map((h: unknown) => `internet: ${h} would let a builder post there; set github to true instead, which only reads`),
    ...(Array.isArray(all.far) && all.far.length > 0 ? ["far: this version runs on one machine"] : []),
    ...(Array.isArray(all.tests) ? all.tests : []).filter((x: any) => typeof x?.under !== "string" || !/FILE|REST/.test(x?.run ?? "")).map((x: any) => `tests: ${JSON.stringify(x)} needs the folder it is for, and a run that holds FILE or REST`),
    ...(Array.isArray(all.lookups) ? all.lookups : []).filter((x: any) => [x?.name, x?.run, x?.about].some((v) => typeof v !== "string" || v === "") || !Array.isArray(x.for) || x.for.some((w: unknown) => w !== "orchestrator" && w !== "builder")).map((x: any) => `lookups: ${JSON.stringify(x)} needs a name, a run, what it is about, and whom it is for: orchestrator, builder or both`),
    ...(Array.isArray(all.lookups) ? all.lookups : []).filter((x: any) => x?.later !== undefined && !(Number.isInteger(x.later) && x.later > 0 && Array.isArray(x.for) && x.for.every((w: unknown) => w === "orchestrator"))).map((x: any) => `lookups: ${JSON.stringify(x)} has a later that is not a whole number above 0, or is for others than the orchestrator, who alone is told a result later`),
    ...(Array.isArray(all.follow) ? all.follow : []).filter((p: unknown) => typeof p !== "string" || !isAbsolute(p)).map((p: unknown) => `follow: ${JSON.stringify(p)} is not a checkout by its full path`),
    ...(all.steps === null || (typeof all.steps?.run === "string" && all.steps.run !== "" && Array.isArray(all.steps.list) && all.steps.list.length > 0 && all.steps.list.every((s: any) => /^[a-z][a-z0-9-]*$/.test(s?.name ?? "") && typeof s.about === "string" && s.about !== "")) ? [] : ["steps needs a run, and a list with a short lowercase name and an about for each"]),
    ...(all.asks === null || (typeof all.asks?.script === "string" && Object.values(all.asks.classes ?? { x: 0 }).every((c: any) => c === null || (Object.hasOwn(PARTS, c?.part) && typeof c.clear === "boolean")) && Array.isArray(all.asks.migrations ?? [])) ? [] : ["asks needs a script, and for each class a part of the rule and whether it can be cleared"]),
    ...(all.trial === null || ([all.trial?.name, all.trial?.rules].every((v) => typeof v === "string" && v !== "") && Number.isInteger(all.trial.each) && all.trial.each > 0) ? [] : ["trial needs a name, the file its rules are in, and each: how many tasks a side"]),
    ...(all.liveErrors === null || ([all.liveErrors?.where, all.liveErrors?.question].every((v) => typeof v === "string" && v !== "") && wholes(all.liveErrors, ["minutes", "days"]) && all.liveErrors.minutes >= 5 && (all.lookups ?? []).some?.((l: any) => l?.name === all.liveErrors.where && l.later === undefined)) ? [] : ["liveErrors needs where, one of the lookups that answer at once, a question, and the whole numbers minutes, 5 or more, and days"]),
    ...(all.nightMoves === null || (Number.isInteger(all.nightMoves?.hour) && all.nightMoves.hour >= 0 && all.nightMoves.hour < 24 && wholes(all.nightMoves, ["plans"]) && all.nightMoves.plans <= 1000) ? [] : ["nightMoves needs an hour from 0 to 23, and plans, a whole number up to 1000"]),
    ...(all.answers === null || typeof all.answers === "string" ? [] : ["answers is not a folder"]),
    ...(all.fileTimes === null || (typeof all.fileTimes === "string" && /^[\w.-][\w./-]*$/.test(all.fileTimes)) ? [] : ["fileTimes is not the path of a file in the repo"]),
    ...(all.planning === null || isPlanning(all.planning) ? [] : ["planning has tests and near, each a command; lists, cases, scope, gaps, base, bites, hard, seen and before, true or false; missed, a whole number of repairs a day; and reader, with the whole numbers files, waiting and minutes"]),
    ...(Array.isArray(all.landChecks) ? all.landChecks : []).filter((c: any) => c?.off !== undefined && !(/^[a-z][a-z-]*$/.test(c.off?.name ?? "") && c.off.name !== "unused-code" && typeof c.off.run === "string" && c.off.run !== "")).map((c: any) => `landChecks: ${JSON.stringify(c)} needs in off a short lowercase name and a run`),
    ...(all.unusedCode === null || (typeof all.unusedCode === "string" && all.unusedCode !== "") ? [] : ["unusedCode is not a command"]),
    ...(all.guide === null || all.guide === false || (typeof all.guide === "object" && !Array.isArray(all.guide) && Object.entries(all.guide).every(([k, v]) => ["first", "then"].includes(k) && typeof v === "string" && v.trim() !== "")) ? [] : ["guide has first and then, each the words to ask for, or is false for no Guide page"]),
    ...(all.turn === null || typeof all.turn === "string" ? [] : ["turn is not a command"]),
    ...(all.map === null || (typeof all.map === "string" && all.map !== "") ? [] : ["map is not the name of a file beside this one"]),
    ...(typeof all.github === "boolean" ? [] : ["github is not true or false"]),
    ...(typeof all.githubAccount === "boolean" ? [] : ["githubAccount is not true or false"]),
    ...(all.preview !== null && typeof all.preview?.run !== "string" ? ["preview.run is missing"] : []),
    ...(all.preview?.also === undefined || (Array.isArray(all.preview.also) && all.preview.also.every((a: any) => typeof a?.label === "string" && typeof a.has === "string" && /^\/(?![/\\])/.test(a.to))) ? [] : ["preview.also is not a list of { label, to, has }, with a page of the site in to"]),
    ...(all.preview?.steers === undefined || (Array.isArray(all.preview.steers) && all.preview.steers.every((p: unknown) => typeof p === "string" && /^[\w./-]+\.[cm]?[jt]s$/.test(p))) ? [] : ["preview.steers is not a list of scripts, each by its exact path"]),
    ...(all.preview?.ports === undefined || (Array.isArray(all.preview.ports) && all.preview.ports.every((p: unknown) => Number.isInteger(p) && (p as number) > 1023 && (p as number) < 65536)) ? [] : ["preview.ports is not a list of port numbers"]),
    ...(Array.isArray(all.apiKeys) ? all.apiKeys : []).filter((p: any) => p !== "claude").map((p: any) => `apiKeys: ${JSON.stringify(p)} is not one; use "claude". Codex takes a key with codex login --with-api-key`),
    ...(typeof all.efforts === "object" && all.efforts !== null && !Array.isArray(all.efforts) ? Object.entries(all.efforts) : [["efforts", null] as const]).filter(([who, effort]) => !["claude", "codex"].includes(who) || !EFFORTS.includes(effort as string)).map(([who, effort]) => `efforts: ${JSON.stringify({ [who]: effort })} needs a provider, claude or codex, and one of ${EFFORTS.join(", ")}`),
    ...(all.rules.helper === undefined || all.rules.helper === null || (Array.isArray(all.rules.helper.models) && all.rules.helper.models.length > 0 && all.rules.helper.models.every((m: any) => typeof m?.model === "string" && ["low", "medium", "high", "xhigh", "max"].includes(m.effort)) && all.rules.helper.models.at(-1).level === undefined && ["after", "perDay", "stopAt", "stopAtOpen"].every((k) => Number.isInteger(all.rules.helper[k]) && all.rules.helper[k] > 0)) ? [] : ["rules.helper needs models, each with a model and an effort and the last with no level of its own, and the whole numbers after, perDay, stopAt and stopAtOpen"]),
    ...Object.keys(all.rules).filter((k) => !(k in RULES)).map((k) => `rules.${k} is not a rule`),
  ];
  if (problems.length > 0) throw new Error(`${file}:\n${problems.join("\n")}`);
  const landChecks = all.landChecks.map((c: any) => (typeof c === "string" ? { run: c, paths: ["**"], slow: false } : { paths: ["**"], slow: false, ...c }));
  const preview = all.preview && { folder: ".", paths: ["**"], behind: [], steers: [], sizes: ["1440x900", "390x844", "2560x1440"], scheme: "light", looks: 2, most: 8, minText: 16, network: false, guides: [], also: [], ports: [], ...all.preview, ...(all.preview.access ? { access: resolve(at, all.preview.access) } : {}) };
  return Object.freeze({ ...all, guide: all.guide || null, map: all.map === null ? null : readLayout(resolve(at, all.map)), agents: resolve(at, "agents"), guides: { rules: [], skills: [], ...all.guides }, trial: all.trial && { ...all.trial, rules: resolve(at, all.trial.rules) }, handoffAt: { default: 300_000, ...all.handoffAt }, room: { loadPerCore: 1.2, freeMemory: 0.25, cool: 0.15, testWidth: 8, landWait: 10, widthEnv: null, sessionGb: 12, ...all.room }, deploys: all.deploys.map((d: any) => ({ paths: ["**"], ...d })), preview, landChecks, early: all.early.map((c: any) => ({ paths: ["**"], ...c })), far: all.far.map((f: any) => ({ loadPerCore: 0.7, skip: [], ...f })), reruns: all.reruns.map((r: any) => ({ wrappers: [], ...r })), small, answers: all.answers === null ? null : resolve(at, all.answers), decided: all.decided.map((f: string) => resolve(at, f)), asks: all.asks === null ? null : { migrations: [], mirrors: [], ...all.asks }, repo: resolve(at, raw.repo), work: resolve(at, raw.work), rules: { ...RULES, ...all.rules } }) as unknown as Project;
}

/** Splits a check into a program and its arguments. Quotes group words; anything a shell would act on is refused. */
export function commandWords(command: string): string[] {
  const bare = command.replace(/'[^']*'|"[^"]*"/g, "");
  if (/[;&|<>$`\\\n(){}*?#~'"]/.test(bare)) throw new Error(`${command}: a check is one program with its arguments, with no shell syntax`);
  return [...command.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

export function checkProblem(command: string, allowed: readonly string[]): string | null {
  try {
    const words = commandWords(command);
    const ok = allowed.some((a) => commandWords(a).every((w, i) => words[i] === w));
    return ok ? null : `${command}: checks must start with one of: ${allowed.join(", ") || "(none are allowed yet)"}`;
  } catch (error) {
    return (error as Error).message;
  }
}
