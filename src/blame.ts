// Which change broke the batch. The failure itself says what code it was in: the files it names, what those tests import,
// and every file the failing run loaded. The changes that touch that code are tried first, each alone on main and all at
// once. Only a clash of changes that each pass alone is narrowed down in steps, and only a change seen to fail is ever blamed.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { NoVerdict, tail, type Checked, type Checks } from "./checks.ts";
import { scratch } from "./exec.ts";
import { failedFiles } from "./flaky.ts";
import type { Repo } from "./repo.ts";

/** One change in the batch: its commit there, the files it changed, and the riders it builds on. */
export type Rider = Readonly<{ task: string; commit: string; paths: readonly string[]; needs: readonly string[] }>;
export type Failed = Readonly<{ base: string; head: string; riders: readonly Rider[]; red: readonly Checked[]; ran: ReadonlySet<string>; tests?: Tests;
  /** Part of a search with many failed files (many.ts): the riders may be only some of the batch, and what is missed now is found in the next round. */
  many?: boolean }>;
/** For a command that runs one test file: that file. Where it does not exist, the command has nothing to fail. */
export type Tests = ReadonlyMap<string, string>;
/** `how` it was found: "record" when the failure pointed at it, "tried" when every change had to be, "together" when it fails only on top of others. */
export type Found = Readonly<{ task: string; why: string; beside: readonly string[] }>;
export type Verdict = Readonly<{ guilty: readonly Found[]; suspects: readonly string[]; how: "record" | "tried" | "together" | "nobody"; runs: number;
  /** How many failed test files it was found by, when there were many. */
  files?: number;
  /** Nobody, because the failed checks passed on the whole batch when they were run again: the failure did not come back. */
  passed?: true }>;

// eslint-disable-next-line no-control-regex
const COLOR = /\u001b\[[0-9;]*m/g;
const BAD_LINE = /\b(?:FAIL(?:ED|URE)?|not ok|[A-Za-z]*Error|error)\b|[✖✗×❯]|^\s*at\s/;
const FILE = /(?:[\w@.+-]*\/)*[\w@.+-]+\.[A-Za-z]{1,5}\b/g;
export const isTest = (path: string): boolean => /(?:^|[._-])(?:test|spec)s?[._-]|(?:^|\/)(?:tests?|specs?|__tests__)\//.test(path);

/** The file on main a printed path means, or null: the same path, or the only one that ends with it. */
export function meant(printed: string, files: readonly string[]): string | null {
  const ends = files.filter((f) => printed === f || printed.endsWith(`/${f}`) || f.endsWith(`/${printed.replace(/^(?:\.\.?\/)+/, "")}`));
  return files.includes(printed) ? printed : ends.length === 1 ? ends[0] : null;
}

/** The files a failure's own lines name, as printed and as the repo has them. A line about a test that passed is not read. */
export function namedIn(output: string, files: readonly string[]): Map<string, string> {
  const words = output.replace(COLOR, "").split("\n").filter((l) => BAD_LINE.test(l)).flatMap((l) => l.match(FILE) ?? []);
  return new Map([...new Set(words)].flatMap((w): [string, string][] => { const file = meant(w, files); return file === null ? [] : [[w, file]]; }));
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"'\n]+)["']/g;
/** Every file these reach by imports, themselves included. An alias such as "@/lib/x" is matched by its end. */
export function reachedFrom(starts: readonly string[], files: readonly string[], read: (path: string) => string): Set<string> {
  const known = new Set(files), seen = new Set(starts), left = [...starts];
  while (left.length > 0) {
    const from = left.pop()!;
    if (!/^\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(extname(from))) continue;
    for (const [, asked] of read(from).matchAll(IMPORT)) {
      const plain = asked.split("?")[0], local = plain.startsWith(".");
      if (!local && !/^[@~#]\//.test(plain)) continue;
      const base = local ? normalize(join(dirname(from), plain)) : plain.slice(2);
      const tries = [base, ...[".js", ".ts", ".tsx", ".jsx", ".mjs", ".vue", "/index.js", "/index.ts"].map((e) => base + e), base.replace(/\.js$/, ".ts")];
      const file = local ? tries.find((t) => known.has(t)) : files.find((f) => tries.some((t) => f.endsWith(`/src/${t}`)) && f.split("/")[0] === from.split("/")[0]);
      if (file && !seen.has(file)) (seen.add(file), left.push(file));
    }
  }
  return seen;
}

/** A folder Node writes what a run loaded into, and what it wrote, as paths in the tree the run was in. */
export function recorder(tree: string): Readonly<{ folder: string; loaded: () => Set<string> }> {
  const { path: folder, drop } = scratch();
  const inside = `file://${encodeURI(realpathSync(tree))}/`;
  const loaded = (): Set<string> => {
    const found = readdirSync(folder).flatMap((f) => [...readFileSync(join(folder, f), "utf8").matchAll(/"url":"(file:[^"]+)"/g)].map((m) => m[1]));
    drop();
    return new Set(found.filter((u) => u.startsWith(inside) && !u.includes("/node_modules/")).map((u) => decodeURI(u.slice(inside.length)).split("?")[0]));
  };
  return { folder, loaded };
}

export class Blame {
  private readonly repo: Repo;
  private readonly checks: Checks;

  constructor(repo: Repo, checks: Checks) {
    this.repo = repo;
    this.checks = checks;
  }

  /** The changes the failure points at, by the closest evidence there is: named in it, then imported by its tests, then loaded by it. */
  async suspects(failed: Failed, tree: string): Promise<string[]> {
    const files = await this.repo.list(failed.head);
    const named = new Set(failed.red.flatMap((r) => [...namedIn(r.output, files).values()]));
    const reached = reachedFrom([...named].filter(isTest), files, (p) => readFileSync(join(tree, p), "utf8"));
    const touching = (paths: ReadonlySet<string>): string[] => failed.riders.filter((r) => r.paths.some((p) => paths.has(p))).map((r) => r.task);
    const close = touching(new Set([...named, ...reached]));
    if (close.length > 0) return close;
    const far = touching(failed.ran);
    // Something every change touches points at nobody.
    return far.length < failed.riders.length || far.length === 1 ? far : [];
  }

  async find(batch: number, failed: Failed, tree: string, signal: AbortSignal): Promise<Verdict> {
    const { riders, base, tests } = failed;
    const commands = failed.red.map((r) => r.command);
    // Many whole test suites at once starve each other, and then each fails for no fault of the change it is trying.
    const light = commands.every((c) => tests?.has(c)), room = light ? ROOM : 2, atOnce = light && !failed.many;
    const suspects = await this.suspects(failed, tree);
    let runs = 0;
    /** The commit that a tried one was tested as, where its lists had to be written. */
    const testedAs = new Map<string, string>();
    /** What the failed checks say on a commit, or on main with some commits on top. Null when those cannot be put together. `fresh` runs them now, whatever is kept. */
    const runOn = async (name: string, sha: string, on: readonly string[], fresh: boolean): Promise<readonly Checked[] | null> => {
      const head = await this.repo.stacked(sha, on);
      if (head === null) return null;
      const there = new Set(tests ? await this.repo.list(head) : []), here = commands.filter((c) => !tests?.has(c) || there.has(tests.get(c)!));
      // Where lists are written, what is kept for a commit as it stands may come from a batch, this one or an earlier, that couldn't write them.
      const undressed = this.checks.lists.files.length > 0 && !testedAs.has(head);
      const results = (fresh || undressed ? null : await this.checks.kept(testedAs.get(head) ?? head, here)) ?? (await inTree(name, head, here, fresh));
      const stuck = results.find((r) => r.state === "unfinished");
      if (stuck) throw new NoVerdict(stuck);
      return results;
    };
    /** Those that failed as the batch did, or null when none did. */
    const asBatch = (results: readonly Checked[] | null): readonly Checked[] | null => {
      const red = (results ?? []).filter((r) => r.state === "red" && sameFailure(failed.red.find((f) => f.command === r.command)!, r));
      return red.length > 0 ? red : null;
    };
    const tryOn = async (name: string, sha: string, on: readonly string[] = []): Promise<readonly Checked[] | null> => asBatch(await runOn(name, sha, on, false));
    /** A worktree is made only for code that was not tried yet: for a large repo it takes longer than the test. */
    const inTree = async (name: string, head: string, here: readonly string[], fresh: boolean): Promise<Checked[]> => {
      const path = await this.repo.at(`blame-${batch}-${name}`, head);
      try {
        runs += 1;
        const whole = await this.checks.lists.dress(path, head, riders.flatMap((r) => r.paths), signal);
        testedAs.set(head, whole);
        return await this.checks.all(path, whole, here, signal, fresh);
      } finally {
        await this.repo.drop(path);
      }
    };
    const said = (red: readonly Checked[]): string => red.map((r) => `$ ${r.command}\n${tail(r.output)}`).join("\n\n");
    const alone = async (some: readonly Rider[]): Promise<Found[]> => {
      const tried = await all(some, room, async (r) => ({ r, red: await tryOn(`alone-${riders.indexOf(r)}`, base, [...riders.filter((x) => r.needs.includes(x.task)), r].map((x) => x.commit)) }));
      const red = new Set(tried.filter((t) => t.red).map((t) => t.r.task));
      // One that fails only because of what it builds on is not the cause.
      return tried.filter((t) => t.red && !t.r.needs.some((n) => red.has(n))).map((t) => ({ task: t.r.task, why: said(t.red!), beside: [] }));
    };
    // Single test files are quick, so every change is tried at once: two that each broke something go back together.
    const first = await alone(riders.filter((r) => atOnce || suspects.includes(r.task)));
    if (first.length > 0) return { guilty: first, suspects, how: first.every((g) => suspects.includes(g.task)) ? "record" : "tried", runs };
    const rest = atOnce ? [] : await alone(riders.filter((r) => !suspects.includes(r.task)));
    if (rest.length > 0) return { guilty: rest, suspects, how: "tried", runs };
    // Each passes alone, so they clash, or the failure was no change's fault. The search below takes it as certain that all of them
    // fail together, and a kept result says only that they did once. So that is run again first, and nobody is looked for when it passes.
    const onto = (some: readonly Rider[]): readonly [string, readonly string[]] => (failed.many ? [base, some.map((r) => r.commit)] : [some.at(-1)!.commit, []]);
    const nobody = (whole: readonly Checked[] | null): Verdict => ({ guilty: [], suspects, how: "nobody", runs, ...(whole?.every((r) => r.state === "ok") ? { passed: true as const } : {}) });
    const again = (): Promise<readonly Checked[] | null> => runOn("again", ...onto(riders), true);
    const now = await again();
    // Red in another place than before is no proof either way. It is searched anew, from what this last run said.
    const elsewhere = asBatch(now) === null ? (now ?? []).filter((r) => r.state === "red") : [];
    if (elsewhere.length > 0) throw new Error(`${elsewhere.map((r) => r.command).join(", ")} failed again on the same code, but in other tests: ${tail(elsewhere[0].output, 10)}`);
    if (asBatch(now) === null) return nobody(now);
    // The change after which the batch first fails, on top of those before it, is one of them.
    const few = Math.min(room, 3);
    const upTo = (i: number): Promise<readonly Checked[] | null> => tryOn(`after-${i}`, ...onto(riders.slice(0, i + 1)));
    const at = await firstRed(riders.length, few, async (i) => (await upTo(i)) !== null), last = riders[at];
    // Then what it clashes with, the same way: the fewest of the first ones it still fails with end in one of those. That one is
    // kept, and more are looked for only while it does not fail with what is kept.
    const beside: Rider[] = [], others = riders.slice(0, at).filter((r) => !last.needs.includes(r.task));
    const group = (more: readonly Rider[]): Rider[] => {
      const some = new Set([last, ...beside, ...more].flatMap((r) => [r.task, ...r.needs]));
      return riders.filter((r) => some.has(r.task));
    };
    const beneath = (more: readonly Rider[]): Promise<readonly Checked[] | null> => tryOn(`beside-${beside.length}-${more.length}`, base, group(more).map((r) => r.commit));
    for (let left = others.length; left > 0 && (beside.length === 0 || (await beneath([])) === null); ) {
      left = await firstRed(left, few, async (i) => (await beneath(others.slice(0, i + 1))) !== null);
      beside.push(others[left]);
    }
    // Nobody is sent back on what was left over: the very group that is named is run once more, and has to be seen to fail.
    const named = group([]), proof = await runOn("proof", base, named.map((r) => r.commit), true), why = asBatch(proof);
    if (why === null) return nobody(named.length === riders.length ? proof : await again());
    return { guilty: [{ task: last.task, why: said(why), beside: riders.filter((r) => beside.includes(r)).map((r) => r.task) }], suspects, how: "together", runs };
  }
}

/** The first of `n` places at which it is red with all before it, given that it is red at the last. `few` are asked at once, so 32
    places take three rounds of three and not 32 tries. */
export async function firstRed(n: number, few: number, red: (i: number) => Promise<boolean>): Promise<number> {
  let green = -1, last = n - 1;
  while (last - green > 1) {
    const gap = last - green, some = [...new Set(Array.from({ length: few }, (_, k) => green + Math.floor((gap * (k + 1)) / (few + 1))))].filter((i) => i > green && i < last);
    const places = some.length > 0 ? some : [green + 1];
    const seen = await all(places, few, async (i) => ({ i, red: await red(i) })), first = seen.find((s) => s.red);
    green = seen.filter((s) => !s.red && (first === undefined || s.i < first.i)).at(-1)?.i ?? green;
    last = first?.i ?? last;
  }
  return last;
}

/** Whether a try failed in a test file the batch failed in. One that failed elsewhere shows nothing about this failure. */
function sameFailure(was: Checked, now: Checked): boolean {
  const before = failedFiles(was.output), here = failedFiles(now.output);
  return before === null || here === null || here.some((f) => before.includes(f));
}

export const ROOM = Math.max(2, Math.floor(availableParallelism() / 3));
/** Runs `work` on every item, at most `room` at once. */
export async function all<T, R>(items: readonly T[], room: number, work: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const one = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) out[i] = await work(items[i], i);
  };
  // Every one is waited for, so no tree is left in use behind a failure.
  const ended = await Promise.allSettled(Array.from({ length: Math.min(items.length, room) }, one));
  const wrong = ended.find((e) => e.status === "rejected");
  if (wrong) throw wrong.reason;
  return out;
}
