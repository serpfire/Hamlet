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
  /** Which hard cases it must hold up in, or why none applies (hard.ts). */
  hard?: readonly string[];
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
  /** The files it shares with a task that may run at the same time, and which part each of the two changes (apart.ts). */
  apart?: readonly Apart[];
  /** Why a chain of tasks this long is needed. The first task past the limit says it for all behind it. */
  long_chain?: string;
}>;
/** One file that two tasks change side by side, said by either of them. */
export type Apart = Readonly<{ with: string; file: string; parts: string }>;

/** Why a task's work never goes live. It is built, checked and reviewed as any other, and can be looked at. */
export const NEVER_LANDS = "only for work that is made to be looked at or tried and must not go live, such as a mock-up: why, in one line of at least 10 characters";
export const isNever = (why: unknown): why is string => typeof why === "string" && why.trim().length >= 10;
export const neverKey = (task: string): string => `never.${task}`;

/** How many tasks may wait one behind the other before the plan has to say why. */
export const CHAIN = 5;
const WHY = 20;
const isWhy = (why: unknown): why is string => typeof why === "string" && why.trim().length >= WHY;
export const APART = `only when two tasks that can run together change separate parts of one file: with is the other task's key, file is that one file, listed by both, and parts says which part each of the two changes, by the names of its functions, sections or routes, in at least ${WHY} characters. Then neither waits for the other, and both builders are told. Not when one needs what the other makes, or for a file where every change lands on the same lines, such as a list or a generated file`;
export const LONG_CHAIN = `only for the task that makes a chain longer than ${CHAIN} tasks, each waiting for the one before: why each step truly needs the last, in one line of at least ${WHY} characters`;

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

/** What a task says of the files it shares, or null when that is not in the form it has to have. */
const claims = (t: TaskPlan): readonly Apart[] | null => {
  const said: unknown = t.apart ?? [];
  return Array.isArray(said) && said.every((a) => typeof a?.with === "string" && typeof a.file === "string" && isWhy(a.parts)) ? said : null;
};

/** Whether the plan says that these two change separate parts of this file. It has to be the same one file in both. */
const saidApart = (a: TaskPlan, b: TaskPlan, file: string): boolean => [[a, b], [b, a]].some(([by, other]) => claims(by)?.some((c) => c.with === other.key && c.file === file));

/** What is wrong with what new tasks say of files they share: it has to be about another task of the plan, and a file that both list.
    Only what is new is held to this, since a plan may change afterwards. */
export const apartProblems = (plan: readonly TaskPlan[], added: readonly TaskPlan[]): string[] => added.flatMap((t) => (claims(t) ?? []).flatMap((c) => {
  const other = [...plan, ...added].find((o) => o.key === c.with && o.key !== t.key);
  return other === undefined ? [`${t.key}: apart names ${c.with}, which is no other task of this plan`] : [t, other].filter((o) => !o.files.includes(c.file)).map((o) => `${t.key}: apart names ${c.file}, which ${o.key} ${isDone(o) ? "has finished with, so nothing needs to be said" : "does not list by that name among its files"}`);
}));

/** How the plan keeper stands in for the files of finished work: nothing can clash with it, and nothing waits for it. */
export const doneFiles = (key: string): string[] => [`.done/${key}`];
const isDone = (t: TaskPlan): boolean => t.files[0] === doneFiles(t.key)[0];

/** Each chain that these new tasks make longer than it may be without a reason, told once, at the first task past the limit.
    `plan` is what the swarm has already. A plan with other faults is left to those. */
export function chainProblems(plan: readonly TaskPlan[], added: readonly TaskPlan[]): string[] {
  const all = [...plan, ...added];
  if (planProblems(all).length > 0) return [];
  const byKey = new Map(all.filter((t) => !isDone(t)).map((t) => [t.key, t])), memo = new Map<string, readonly string[]>();
  const chain = (key: string): readonly string[] => {
    const known = memo.get(key), deps = byKey.get(key)!.deps.filter((d) => byKey.has(d));
    if (known) return known;
    const longest = [...deps.map(chain).reduce((a, b) => (b.length > a.length ? b : a), []), key];
    memo.set(key, longest);
    return longest;
  };
  const above = ancestors(all), wrong = added.filter((t) => chain(t.key).length > CHAIN && ![t.key, ...above.get(t.key)!].some((k) => isWhy(byKey.get(k)?.long_chain)));
  return wrong.filter((t) => !wrong.some((o) => above.get(t.key)!.has(o.key)))
    .map((t) => `${t.key} is number ${chain(t.key).length} in a row of tasks that each wait for the one before: ${chain(t.key).join(", ")}. Take out each wait that is not needed. If all are, say so in long_chain of ${t.key}: ${LONG_CHAIN}`);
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
    ...(claims(t) === null ? [`${t.key}: apart is ${APART}`] : []),
    ...((t.long_chain ?? "") !== "" && typeof t.long_chain !== "string" ? [`${t.key}: long_chain is ${LONG_CHAIN}`] : []),
    ...t.deps.filter((d) => !known.has(d)).map((d) => `${t.key}: depends on ${d}, which is not in the plan`),
  ]);
  const loops = loopKeys(tasks);
  if (loops.length > 0) return [...new Set(own), `these tasks wait on each other in a loop: ${loops.join(", ")}`];
  const above = ancestors(tasks);
  const clashes = tasks.flatMap((a, i) =>
    tasks.slice(i + 1).flatMap((b) => {
      if (a.key === b.key || above.get(a.key)?.has(b.key) || above.get(b.key)?.has(a.key)) return [];
      const file = a.files.find((f) => b.files.some((g) => pathsOverlap(f, g) && !(f === g && saidApart(a, b, f))));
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
