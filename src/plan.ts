// Plan rules: pure functions over a task graph. No I/O, no clock, no randomness.

export type TaskPlan = Readonly<{
  key: string;
  title: string;
  brief: string;
  deps: readonly string[];
  /** Paths this task may change: a file, or a folder written as "dir/**". */
  files: readonly string[];
  /** Commands that prove the task is done. */
  checks: readonly string[];
  kind?: string;
  /** What else uses the part it changes, what the planner did not look up, the cases its tests must prove, what is not part of it, why no test can show it, and why it is meant to change nothing: written into the brief. */
  used_by?: readonly string[];
  unverified?: readonly string[];
  cases?: readonly string[];
  out_of_scope?: string;
  untested?: string;
  same_behavior?: string;
  /** Why nobody can see a difference from it yet, for a task on the files of a screen (undrawn.ts). */
  draws_nothing?: string;
  /** Why it may start before the work in the owner's areas though it is in none (order.ts). */
  ahead?: string;
  /** Why its finished work stays out of the land queue. */
  never_lands?: string;
  /** The pull requests whose change it brings onto main, by number (pulls.ts). */
  pull?: string;
  /** What this task finishes, such as issue:12. It is told when the work starts and when it is live. */
  source?: string;
}>;

/** Why a task's work never goes live. It is built, checked and reviewed as any other, and can be looked at. */
export const NEVER_LANDS = "only for work that is made to be looked at or tried and must not go live, such as a mock-up: why, in one line of at least 10 characters";
export const isNever = (why: unknown): why is string => typeof why === "string" && why.trim().length >= 10;
export const neverKey = (task: string): string => `never.${task}`;

const KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;

const prefixOf = (path: string): { base: string; folder: boolean } =>
  path.endsWith("/**") ? { base: path.slice(0, -2), folder: true } : { base: path, folder: false };

export function pathsOverlap(a: string, b: string): boolean {
  if (a === "**" || b === "**") return true;
  const x = prefixOf(a);
  const y = prefixOf(b);
  if (x.folder && y.folder) return x.base.startsWith(y.base) || y.base.startsWith(x.base);
  if (x.folder) return y.base.startsWith(x.base);
  if (y.folder) return x.base.startsWith(y.base);
  return x.base === y.base;
}

const badPath = (path: string): boolean =>
  path === "" || path.startsWith("/") || path.split("/").includes("..") || (path !== "**" && path.replace(/\/\*\*$/, "").includes("*"));

/** The paths of files a text names, for work whose files are not listed. */
export const pathsIn = (text: string): string[] => [...text.matchAll(/(?:[\w@.-]+\/)+[\w.-]+\.\w+/g)].map((m) => m[0]);

/** Every key each task depends on, directly or through others. Assumes no loop. */
export function ancestors(tasks: readonly TaskPlan[]): ReadonlyMap<string, ReadonlySet<string>> {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const memo = new Map<string, ReadonlySet<string>>();
  const visit = (key: string): ReadonlySet<string> => {
    const known = memo.get(key);
    if (known) return known;
    const deps = byKey.get(key)?.deps ?? [];
    const all = new Set(deps.flatMap((d) => [d, ...visit(d)]));
    memo.set(key, all);
    return all;
  };
  tasks.forEach((t) => visit(t.key));
  return memo;
}

/** The keys left once every task without an unmet dependency is peeled away: the loops and what hangs off them. */
function loopKeys(tasks: readonly TaskPlan[]): string[] {
  const known = new Set(tasks.map((t) => t.key));
  let left = [...tasks];
  for (;;) {
    const open = new Set(left.map((t) => t.key));
    const next = left.filter((t) => t.deps.some((d) => known.has(d) && open.has(d)));
    if (next.length === left.length) return next.map((t) => t.key).sort();
    left = next;
  }
}

/** What is wrong with where a task comes from. A pull request is given by its number: an address can be another repository's, and landing would close it there. */
export const oddSource = (source: string | null | undefined): string[] => (source?.startsWith("pull:") && !/^pull:[1-9]\d{0,8}$/.test(source) ? ["a source that is a pull request is pull: and its number, such as pull:287"] : []);

/** Every problem in a plan, all at once, so a planner can fix them in one reply. Empty means the plan is good. */
export function planProblems(tasks: readonly TaskPlan[]): string[] {
  if (tasks.length === 0) return ["the plan has no tasks"];
  const keys = tasks.map((t) => t.key);
  const known = new Set(keys);
  const own = tasks.flatMap((t) => [
    ...(KEY.test(t.key) ? [] : [`${JSON.stringify(t.key)}: a key is lowercase letters, digits and dashes`]),
    ...(keys.filter((k) => k === t.key).length > 1 ? [`${t.key}: the key is used more than once`] : []),
    ...oddSource(t.source).map((p) => `${t.key}: ${p}`),
    ...(t.brief.trim() === "" ? [`${t.key}: the brief is empty`] : []),
    ...(t.checks.length === 0 ? [`${t.key}: no check proves it is done`] : []),
    ...(t.files.length === 0 ? [`${t.key}: it names no files it may change`] : []),
    ...t.files.filter(badPath).map((f) => `${t.key}: ${JSON.stringify(f)} is not a path inside the repo or a "dir/**" folder`),
    ...t.deps.filter((d) => !known.has(d)).map((d) => `${t.key}: depends on ${d}, which is not in the plan`),
  ]);
  const loops = loopKeys(tasks);
  if (loops.length > 0) return [...new Set(own), `these tasks wait on each other in a loop: ${loops.join(", ")}`];
  const above = ancestors(tasks);
  const clashes = tasks.flatMap((a, i) =>
    tasks.slice(i + 1).flatMap((b) => {
      if (a.key === b.key || above.get(a.key)?.has(b.key) || above.get(b.key)?.has(a.key)) return [];
      const file = a.files.find((f) => b.files.some((g) => pathsOverlap(f, g)));
      return file === undefined ? [] : [`${a.key} and ${b.key} could run together but both may change ${file}: add a dependency or split the file`];
    }),
  );
  return [...new Set([...own, ...clashes])];
}

/** How many tasks wait on each one, near or far. The one that unlocks the most runs first. */
export function unlocks(tasks: readonly Readonly<{ key: string; deps: readonly string[] }>[]): ReadonlyMap<string, number> {
  return new Map(tasks.map(({ key }) => {
    const behind = new Set<string>();
    for (let more = [key]; more.length > 0;) {
      more = tasks.filter((t) => !behind.has(t.key) && t.deps.some((d) => more.includes(d))).map((t) => t.key);
      more.forEach((k) => behind.add(k));
    }
    return [key, behind.size];
  }));
}

/** The length of the longest chain each task starts: 1 for a task nothing waits on. Higher runs first. */
export function chainLengths(tasks: readonly Readonly<{ key: string; deps: readonly string[] }>[]): ReadonlyMap<string, number> {
  const waiting = new Map<string, string[]>(tasks.map((t) => [t.key, []]));
  tasks.forEach((t) => t.deps.forEach((d) => waiting.get(d)?.push(t.key)));
  const memo = new Map<string, number>();
  const visit = (key: string): number => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    const length = 1 + Math.max(0, ...(waiting.get(key) ?? []).map(visit));
    memo.set(key, length);
    return length;
  };
  tasks.forEach((t) => visit(t.key));
  return memo;
}
