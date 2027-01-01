// Which past work can be done again: `make` in replays.ts goes through the log and keeps what is fair and what its own tests can judge. It uses
// no model. The cases are real work, so they lie in the exam's own folder, and the commits they need in a bare repository beside them.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, posix } from "node:path";
import { gather, openRecords } from "../audit/facts.ts";
import { history } from "../audit/history.ts";
import { escapes } from "../audit/rules/quality.ts";
import { ofTests } from "../bites.ts";
import { Checks } from "../checks.ts";
import { examFolder, holdRooms, isHidden, room } from "../exam.ts";
import { run } from "../exec.ts";
import { printOf } from "../model-use.ts";
import { pathsOverlap } from "../plan.ts";
import { checkProblem, type Project } from "../project.ts";
import { testCommand } from "../proofs.ts";
import { Repo, type FileDiff } from "../repo.ts";
import { Store, type Reader, type Row } from "../store.ts";
import { isNode, type Node } from "../unseen.ts";
import { treesOf, Untold, whyNot, wrongs, type Changed } from "./proof.ts";

/** One piece of past work as it was handed in, with the accepted tests that judge it. It was built on `base`, `sha` is what was accepted, and
    `landed` the same as main has it. `trouble` says that it did not go well at once, and `used` what it took then. */
export type Case = Readonly<{ task: string; title: string; brief: string; kind: string; files: readonly string[]; checks: readonly string[]; tests: readonly string[]; base: string; sha: string; landed: string | null; trouble: boolean; used: Readonly<{ calls: number; tokens: number; minutes: number }> }>;

/** More test files than this take too long to run five times over. */
const MOST = 8;
/** After so many in a row of which this machine could say nothing, something here is broken. */
const BROKEN = 5;
const DAY = 86_400_000;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/, MIGRATION = /(?:^|\/)migrations?\//i;

const at = (name: string, file: string): string => join(examFolder(name, "replay"), file);
/** Holds the commits of every case, each under a name of its own. */
export const commitsOf = (name: string): string => at(name, "cases.git");
const written = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");
/** Every line of a file of the exam as data. One that was cut off as it was written is passed over: what it said is found out again. */
export const linesOf = <T>(file: string): T[] => written(file).split("\n").flatMap((l) => { try { return [JSON.parse(l) as T]; } catch { return []; } });
export const addLine = (file: string, data: unknown): void => appendFileSync(file, `${/[^\n]$/.test(written(file)) ? "\n" : ""}${JSON.stringify(data)}\n`, { mode: 0o600 });
/** Why a task is no case. One that was a case until now leaves the set. */
export const drop = (name: string, task: string, why: string): void => addLine(at(name, "no-cases.jsonl"), { task, why });
const dropped = (name: string): Map<string, string> => new Map(linesOf<{ task: string; why: string }>(at(name, "no-cases.jsonl")).map((l) => [l.task, l.why]));
/** The open cases or the hidden ones, always the same first. A task that was hidden since is no longer open. No other takes the place of one that
    left, so that what is compared stays the same. */
export function casesOf(name: string, hidden: boolean, most = Infinity): Case[] {
  const out = dropped(name);
  return linesOf<Case>(at(name, "cases.jsonl")).filter((c) => isHidden(name, c.task) === hidden).slice(0, most).filter((c) => !out.has(c.task));
}

/** Whether its checks may still be run here. A version would not take the brief else. Only today's settings say so, so it is never written down. */
export const runsToday = (c: Pick<Case, "checks">, allowed: readonly string[]): boolean => c.checks.every((check) => checkProblem(check, allowed) === null);

/** Why work is none as the settings are today. It is never written down either, so that the work is looked at again once they say more. */
const NO_COMMAND = "nothing says how one of its tests runs by itself (tests)";

type Piece = Omit<Case, "tests">;
/** What the log says of every task that was ever accepted: the piece of work, or why it is none, the newest first. `bugs` are the tasks that brought a bug which got past. */
export function fromLog(store: Reader, bugs: ReadonlySet<string>): Readonly<{ task: string; piece: Piece | string }>[] {
  const seen = (id: string, type: string, more = ""): Row[] => store.all(`select at, data from events where type = ?1 and (ref = ?2 or (ref >= ?2 || '#' and ref < ?2 || '$')) ${more} order by seq`, type, id);
  const piece = (t: Row): Piece | string => {
    const began = seen(t.id, "task.started")[0]?.at, done = seen(t.id, "task.done")[0]?.at, edits = seen(t.id, "task.edited").filter((e) => began === undefined || e.at >= began);
    if (t.car !== "landed" || seen(t.id, "car.live").length === 0 || began === undefined || done === undefined) return "it is not live";
    if (seen(t.id, "change.undone").length + seen(t.id, "undo.asked").length > 0) return "it was undone";
    if (bugs.has(t.id)) return "a bug got past it";
    if (t.kind === "pull" || t.taken !== null) return "it took over work that was finished elsewhere";
    if (edits.some((e) => ["title", "brief", "files", "checks", "kind"].some((k) => k in JSON.parse(e.data)))) return "its brief was changed after the work had begun";
    if (seen(t.id, "lookup.ran").length > 0) return "it looked something up in live data";
    if (![t.base, t.sha].every((c) => /^[0-9a-f]{40}$/.test(c))) return "its commits are gone";
    // A file that its builder asked for on the way was not in what was handed in.
    const later = new Set(seen(t.id, "task.files").flatMap((e) => JSON.parse(e.data).added as string[])), files = (JSON.parse(t.files) as string[]).filter((f) => !later.has(f));
    if (files.length === 0) return "the files it was given cannot be told any more";
    const steps = store.all("select tokens from effects where tokens > 0 and (ref = ?1 or (ref >= ?1 || '#' and ref < ?1 || '$'))", t.id), read = seen(t.id, "planning.read").map((e) => JSON.parse(e.data).tokens ?? 0);
    const calls = seen(t.id, "worker.turn").length + seen(t.id, "worker.review").length;
    const trouble = seen(t.id, "attempt.failed").length + seen(t.id, "task.sent-back").length > 0 || seen(t.id, "checks.ended").some((e) => JSON.parse(e.data).ok === false) || seen(t.id, "review.ended").some((e) => typeof JSON.parse(e.data).send === "string");
    return { task: t.id, title: t.title, brief: t.brief, kind: t.kind, files, checks: JSON.parse(t.checks), base: t.base, sha: t.sha, landed: t.landed ?? null, trouble,
      used: { calls: Math.max(calls, steps.length) + read.length, tokens: [...steps.map((s) => s.tokens as number), ...read].reduce((n, x) => n + x, 0), minutes: Math.round((done - began) / 6000) / 10 } };
  };
  return store.all("select t.*, c.base, c.sha, r.state car, r.landed, (select value from settings where key = 'taken.' || t.id) taken from tasks t join commits c on c.task = t.id left join cars r on r.task = t.id order by t.rowid desc")
    .map((t) => ({ task: t.id, piece: piece(t) }));
}

/** What a script takes from other modules: each by its name, with the names it takes from there. */
function takenBy(path: string, text: string): Readonly<{ from: string; names: readonly string[] }>[] {
  const found: { from: string; names: string[] }[] = [], spaces = new Map<string, string[]>();
  const word = (n: unknown): string => String((n as Node).name ?? (n as Node).value), said = (n: unknown): string | null => (isNode(n) && n.type === "StringLiteral" ? (n.value as string) : null);
  /** The module that a call loads, stands in for or asks for, such as import(), require() and vi.mock(). */
  const loads = (n: unknown): string | null => {
    if (!isNode(n)) return null;
    if (n.type === "AwaitExpression") return loads(n.argument);
    const callee = n.callee as Node | undefined, called = callee?.type === "MemberExpression" ? word(callee.property) : callee?.type === "Import" ? "import" : (callee?.name as string | undefined);
    return n.type === "ImportExpression" ? said(n.source) : n.type === "CallExpression" && /^(?:import|require|mock|doMock|unmock|importActual|importMock|requireActual|requireMock|module)$/.test(called ?? "") ? said((n.arguments as Node[])[0]) : null;
  };
  const visit = (n: Node): void => {
    const from = said(n.source);
    if (from !== null && n.importKind !== "type" && n.exportKind !== "type" && n.type !== "ImportExpression") {
      const names: string[] = [];
      for (const s of (n.specifiers ?? []) as Node[]) {
        if (s.type === "ImportNamespaceSpecifier") spaces.set(word(s.local), names);
        else if (s.importKind !== "type") names.push(s.type === "ImportDefaultSpecifier" ? "default" : s.type === "ExportSpecifier" ? word(s.local) : word(s.imported));
      }
      found.push({ from, names });
    }
    const loaded = loads(n);
    if (loaded !== null) found.push({ from: loaded, names: [] });
    if (n.type === "VariableDeclarator" && loads(n.init) !== null) {
      const names = (((n.id as Node).properties ?? []) as Node[]).flatMap((p) => (isNode(p.key) ? [word(p.key)] : []));
      if ((n.id as Node).type === "Identifier") spaces.set(word(n.id), names);
      found.push({ from: loads(n.init)!, names });
    }
    if (n.type === "MemberExpression" && isNode(n.object) && n.object.type === "Identifier" && n.computed !== true) spaces.get(word(n.object))?.push(word(n.property));
    for (const [key, value] of Object.entries(n)) if (key !== "loc") for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) visit(child);
  };
  treesOf(path, text)?.forEach((t) => visit(t.tree));
  return found;
}

/** The names a module gives out, or null when they cannot be told, such as one that passes on all of another. */
function givenBy(path: string, text: string): Set<string> | null {
  const names = new Set<string>(), trees = /\.(?:vue|svelte)$/.test(path) ? null : treesOf(path, text);
  if (trees === null) return null;
  const bound = (n: Node): string[] => (n.type === "Identifier" ? [n.name as string] : [...((n.properties ?? []) as Node[]).map((p) => (p.value ?? p.argument) as Node), ...((n.elements ?? []) as (Node | null)[]), n.left as Node, n.argument as Node].filter(isNode).flatMap(bound));
  for (const n of trees.flatMap((t) => t.tree.body as Node[])) {
    if (n.type === "ExportAllDeclaration" && !n.exported) return null;
    if (n.type === "ExportDefaultDeclaration") names.add("default");
    for (const s of (n.specifiers ?? []) as Node[]) if (n.type === "ExportNamedDeclaration") names.add(String((s.exported as Node).name ?? (s.exported as Node).value));
    const made = n.type === "ExportNamedDeclaration" ? (n.declaration as Node | null) : null;
    if (made) for (const d of (made.declarations ?? [made]) as Node[]) if (isNode(d.id)) bound(d.id).forEach((name) => names.add(name));
  }
  return names.size === 0 ? null : names;
}

const ENDS = ["", ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".vue", ".svelte", ".json", "/index.js", "/index.ts", "/index.jsx", "/index.tsx"];
/** Whether text has this name in it as a word of its own. */
const holds = (text: string, name: string): boolean => new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`).test(text);

/** A name that the accepted tests use, that the change made and that nobody was told: another right answer would have another name there and
    fail. Null when there is none. `told` is all that was handed in, and `read` gives a file as the base or the change has it. */
export async function untoldName(tests: readonly string[], added: readonly string[], told: string, was: ReadonlySet<string>, is: ReadonlySet<string>, read: (side: "was" | "is", path: string) => Promise<string>): Promise<string | null> {
  const packages = (await Promise.all([...was].filter((f) => /(?:^|\/)package\.json$/.test(f)).map((f) => read("was", f)))).join("\n");
  const isTold = (file: string): boolean => holds(told, file) || (!/^index\./.test(posix.basename(file)) && holds(told, posix.basename(file)));
  for (const test of tests.filter((f) => is.has(f))) {
    const text = await read("is", test), named = added.find((f) => !ofTests(f) && holds(text, posix.basename(f)) && !isTold(f));
    if (named !== undefined) return named;
    for (const { from, names } of takenBy(test, text)) {
      const near = from.startsWith("."), pack = from.split("/").slice(0, from.startsWith("@") ? 2 : 1).join("/");
      if (!near && (/^[\w-]+:/.test(from) || builtinModules.includes(from) || packages.includes(`"${pack}"`))) continue;
      // What is no package begins with a short name for a folder, so its end finds the file.
      const plain = near ? posix.join(posix.dirname(test), from) : from.replace(/^[@~#$][\w-]*\//, ""), places = [plain, plain.replace(/\.[cm]?jsx?$/, "")].flatMap((p) => ENDS.map((e) => p + e));
      const found = places.find((p) => is.has(p)) ?? (near ? undefined : [...is].find((f) => places.some((p) => f.endsWith(`/${p}`))));
      if (found === undefined && !near && !holds(told, pack)) return pack;
      // What belongs to the tests comes along with them.
      if (found === undefined || ofTests(found)) continue;
      if (!was.has(found) && !isTold(found)) return found;
      const old = was.has(found) ? await read("was", found) : "", given = old === "" ? new Set<string>() : givenBy(found, old);
      const strange = names.find((n) => n !== "default" && !(given === null ? holds(old, n) : given.has(n)) && !holds(told, n));
      if (strange !== undefined) return `${strange} of ${found}`;
    }
  }
  return null;
}

type Want = Readonly<{ open: number; hidden: number }>;
/** Goes through the log until there are enough cases, and says how many fell out and why. Started again it goes on: what it has found out stays. */
export async function make(project: Project, signal: AbortSignal, say: (line: string) => void, want: Want = { open: 40, hidden: 20 }): Promise<void> {
  // The rooms of the runs are held too: what a run is working on may not change under it.
  const free = holdRooms(3, 4, 5, 6);
  try {
    await making(project, signal, say, want);
  } finally {
    free();
  }
}

/** All that is asked of the log, read at once. Making cases takes hours, and as long as someone reads the log, the file beside it that Hamlet writes into only grows. */
async function readLog(project: Project): Promise<Readonly<{ log: ReturnType<typeof fromLog>; bases: ReadonlyMap<number, string | null> }>> {
  const db = join(project.work, "harness.db");
  if (!existsSync(db)) throw new Error(`there is no log at ${db}`);
  const store = openRecords(db, Date.now());
  try {
    const first = store.one("select min(at) at from events")?.at ?? store.now(), main = `refs/remotes/${project.remote}/${project.main}`;
    const landings = gather(store, await history(project.repo, main, first, store.now() + DAY), first, store.now() + DAY).landings ?? [];
    return { log: fromLog(store, new Set(escapes(landings).map((e) => e.from.task))), bases: new Map(store.all("select id, base from batches").map((b) => [b.id, b.base])) };
  } finally {
    store.close();
  }
}

async function making(project: Project, signal: AbortSignal, say: (line: string) => void, want: Want): Promise<void> {
  const { name } = project, bare = commitsOf(name);
  const git = async (...args: string[]): Promise<void> => {
    const ran = await run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: "/", signal });
    if (ran.code !== 0) throw new Error(`git ${args.find((a) => /^[a-z]+$/.test(a))}: ${ran.out.trim().slice(-500)}`);
  };
  const { log, bases } = await readLog(project), live = new Repo(project), here = room(3), clone = join(here, "repo");
  try {
    await git("init", "--quiet", "--initial-branch=main", clone);
    if (!existsSync(bare)) await git("init", "--quiet", "--bare", "--shared=0600", "--initial-branch=main", bare);
    const repo = new Repo({ ...project, repo: clone, work: join(here, "work") }), checks = new Checks(new Store(":memory:", Date.now), repo, async () => { throw new Error("no model is asked here"); });

    // What the log says costs nothing, so it is asked anew each time: work that was a case may have been undone since.
    const cases = (hidden: boolean): Case[] => casesOf(name, hidden).filter((c) => runsToday(c, project.allowChecks)), said = new Map(log.flatMap(({ task, piece }) => (typeof piece === "string" ? [[task, piece] as const] : [])));
    [false, true].flatMap((hidden) => casesOf(name, hidden)).filter((c) => said.has(c.task)).forEach((c) => drop(name, c.task, said.get(c.task)!));
    // One that was a case stays one, and counts for nothing until its check is allowed again.
    log.forEach(({ task, piece }) => typeof piece !== "string" && !runsToday(piece, project.allowChecks) && said.set(task, "one of its checks is not allowed today (allowChecks)"));
    const known = new Set([...dropped(name).keys(), ...said.keys(), ...[false, true].flatMap(cases).map((c) => c.task)]), left = log.flatMap(({ task, piece }) => (typeof piece === "string" || known.has(task) ? [] : [{ ...piece, hidden: isHidden(name, task) }]));

    /** Why it is no case, or the case. */
    const tried = async ({ hidden: _, ...piece }: (typeof left)[number]): Promise<Case | string> => {
      const mark = `refs/made/${printOf(piece.task)}`;
      try {
        await git("-C", clone, "fetch", "--quiet", "--no-tags", `file://${project.repo}`, `+${piece.base}:${mark}/base`, `+${piece.sha}:${mark}/sha`);
      } catch (error) {
        signal.throwIfAborted();
        if (/not our ref|no such remote ref|unadvertised|did not send all|couldn't find remote ref/i.test(String(error))) return "its commits are gone";
        throw error;
      }
      const changed: readonly FileDiff[] = await repo.diff(piece.base, piece.sha), paths = changed.map((f) => f.path);
      const guards = [...project.rules.oneWay.paths, ...project.small.risky, ...(project.asks?.migrations ?? []), ...(project.asks?.mirrors ?? [])];
      if (paths.some((p) => MIGRATION.test(p) || guards.some((g) => pathsOverlap(g, p)))) return "it touches a migration or a guarded path";
      const was = new Set(await repo.list(piece.base)), is = new Set(await repo.list(piece.sha)), tests = changed.filter((f) => TEST.test(f.path) && f.added > 0 && is.has(f.path)).map((f) => f.path);
      if (tests.length === 0) return "it changes no test";
      if (tests.length > MOST) return `it changes more than ${MOST} test files`;
      if (tests.some((f) => testCommand(project, f) === null)) return NO_COMMAND;
      const told = [piece.title, piece.brief, ...piece.files, ...piece.checks].join("\n"), read = async (side: "was" | "is", path: string): Promise<string> => (await repo.text(side === "was" ? piece.base : piece.sha, path)) ?? "";
      if ((await untoldName(paths.filter(ofTests), paths.filter((p) => !was.has(p)), told, was, is, read)) !== null) return "its tests use a name that only the accepted change has";
      if (piece.landed !== null && (await live.takenBack(piece.landed, (n) => bases.get(n) ?? null))) return "it was undone";
      const code: Changed[] = await Promise.all(changed.filter((f) => is.has(f.path) && !ofTests(f.path) && f.added + f.removed > 0).map(async (f) => ({ path: f.path, patch: f.patch, is: await read("is", f.path) }))), wrong = wrongs(piece.task, code);
      if (wrong === null) return "code can make no wrong change of it";
      const c: Case = { ...piece, tests };
      const why = await whyNot(repo, checks, c, paths, wrong, signal);
      if (why !== null) return why;
      await git("-C", bare, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", `file://${clone}`, `+${mark}/base:${mark}/base`, `+${mark}/sha:${mark}/sha`);
      return c;
    };

    const count = (hidden: boolean, trouble?: boolean): number => cases(hidden).filter((c) => trouble === undefined || c.trouble === trouble).length;
    // Only of an open one is told what it printed: a hidden one would be named by it.
    let silent = 0, untold = 0, such = "";
    for (;;) {
      signal.throwIfAborted();
      const open = [false, true].filter((hidden) => count(hidden) < (hidden ? want.hidden : want.open) && left.some((p) => p.hidden === hidden));
      if (open.length === 0) break;
      const hidden = open[0], few = count(hidden, true) <= count(hidden, false), next = left.findIndex((p) => p.hidden === hidden && p.trouble === few), [piece] = left.splice(next >= 0 ? next : left.findIndex((p) => p.hidden === hidden), 1);
      try {
        const got = await tried(piece);
        silent = 0;
        if (got === NO_COMMAND) said.set(piece.task, got);
        else if (typeof got === "string") drop(name, piece.task, got);
        else addLine(at(name, "cases.jsonl"), got), say(`${count(false)} open and ${count(true)} hidden cases so far`);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Untold)) throw piece.hidden ? new Error("something went wrong with a hidden one. What it said is not shown, since that would name it") : error;
        silent += 1, untold += 1, such = piece.hidden ? such : `. Such as ${error.message}`;
        if (silent >= BROKEN) throw new Error(`nothing could be told of the last ${BROKEN} pieces of work, so something is broken here. Put it right and start this again${such}`);
      }
    }

    const why = Map.groupBy(new Map([...dropped(name), ...said]), ([, w]) => w), looked = why.values().reduce((n, all) => n + all.length, untold) + count(false) + count(true);
    say(`Looked at ${looked} of ${log.length} pieces of accepted work. Fell out:`);
    [...why].sort((a, b) => b[1].length - a[1].length).forEach(([w, all]) => say(`  ${all.length}: ${w}`));
    if (untold > 0) say(`  ${untold}: this machine could not tell this time, so they are tried again when this is started again${such}`);
    for (const hidden of [false, true]) {
      const n = count(hidden), least = hidden ? want.hidden : want.open;
      say(`${n} ${hidden ? "hidden" : "open"} cases, ${count(hidden, true)} of them with trouble the first time.${n < least ? ` That is too few: ${least} are wanted, and the log holds no more.` : ""}`);
    }
  } finally {
    room(3);
  }
}
