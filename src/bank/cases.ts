// Which past changes are the bank's cases: those that brought a bug past the reviewers, those whose bug a reviewer caught, and those that
// stayed clean. Code alone picks them, from Hamlet's log and the app's history. A case is never changed or taken away, or a later
// comparison would not be about the same ones. Only a clean one that is clean no more is marked, and not read after that, and one from
// before cases had their task's plan is given it once. All of it is real work, so it lies in Hamlet's own folder and nowhere else.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { gather, type Landing } from "../audit/facts.ts";
import { history, isApp } from "../audit/history.ts";
import { escapes, FAULT, WATCHED } from "../audit/rules/quality.ts";
import { examFolder, hideToo, isHidden } from "../exam.ts";
import type { Project } from "../project.ts";
import { HARD } from "../hard.ts";
import { unmarked } from "../marks.ts";
import { purposeOf, type Purpose } from "../purpose.ts";
import { Repo } from "../repo.ts";
import { joins } from "../review.ts";
import { BY_TYPE, type Reader } from "../store.ts";

export type Group = "passed" | "caught" | "clean";
/** Lines of one file, as the change itself numbers them. */
export type Lines = Readonly<{ file: string; from: number; to: number }>;
/** `mend` is a commit in which the bug is gone, and null for a clean change. A clean one has the id of its bug case with "-clean" behind it.
    `about` is what a reviewer was told it is for, before anyone had read it, and `plan` the part its planner wrote. `spoiled` says why it is no longer read, such as a clean one that is clean no more. */
export type Case = Readonly<{ id: string; group: Group; task: string; base: string; change: string; mend: string | null; about: string; plan?: string; lines: readonly Lines[]; reviewers: readonly string[]; spoiled?: string }>;
export type Wanted = Readonly<Record<Group, number>>;
/** For each group: how many there are, how many are missing, and how many others fell out for which reason. `small` is how many clean ones have findings too small to send them back. */
export type Picked = Readonly<Record<Group, Readonly<{ there: number; missing: number; out: Readonly<Record<string, number>>; small?: number }>>>;

/** So many changes with a bug, half of them of each kind, and as many clean ones. A third of them is hidden, so 30 leave about 20 to work with. */
export const wanted = (bugs = 30): Wanted => ({ passed: Math.ceil(bugs / 2), caught: Math.floor(bugs / 2), clean: bugs });

/** A bug needs this long to show: the two days a change is watched for, and one for its repair to land. */
const SETTLED = WATCHED + 24 * 3_600_000;
const NOBODY = "no reviewer reads such a change", UNDONE = "it was taken out again, or is being worked on again", UNTOLD = "what its task asked for before it was read can't be told any more";
/** A diff that no setting of Git's owner changes. */
const PLAIN = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
const file = (name: string): string => join(examFolder(name, "bank"), "cases.json");
/** The commits of all cases. Git clears those that no branch holds after two weeks, so each case has refs of its own here. */
export const commits = (name: string): string => join(examFolder(name, "bank"), "cases.git");
/** Every case that was ever picked. */
export const cases = (name: string): Case[] => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), "utf8")) : []);
const holds = (c: Case): boolean => c.spoiled === undefined;
/** Those that are read. */
export const inUse = (name: string): Case[] => cases(name).filter(holds);

/** Line numbers as the fewest pieces. */
function pieces(all: ReadonlyMap<string, ReadonlySet<number>>): Lines[] {
  return [...all].flatMap(([name, numbers]) => [...numbers].sort((a, b) => a - b).reduce<{ file: string; from: number; to: number }[]>((some, n) => {
    if (some.at(-1)?.to === n - 1) some.at(-1)!.to = n;
    else some.push({ file: name, from: n, to: n });
    return some;
  }, []));
}

/** The lines of a change that its repairs replaced, by their numbers in the change itself: other work may have moved them since. */
async function broken(repo: Repo, change: string, mends: readonly string[]): Promise<Lines[]> {
  const app = repo.project.repo, found = new Map<string, Set<number>>();
  for (const mend of mends) for (const patch of (await repo.git(app, "diff", ...PLAIN, "-M", "-U0", `${mend}^`, mend)).split(/^(?=diff --git )/m)) {
    const name = /^--- a\/(.*?)\t?$/m.exec(patch.split(/^@@ /m)[0])?.[1], gone = [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? /gm)].map((m) => `-L${m[1]},+${m[2] ?? 1}`).filter((l) => !l.endsWith("+0"));
    if (name === undefined || !isApp(name) || gone.length === 0) continue;
    let by = "", line = 0;
    for (const l of (await repo.git(app, "blame", "-w", "--line-porcelain", ...gone, `${mend}^`, "--", name)).split("\n")) {
      const head = /^([0-9a-f]{40}) (\d+) \d+/.exec(l);
      if (head) [by, line] = [head[1], Number(head[2])];
      else if (l.startsWith("filename ") && by === change) found.set(l.slice(9), (found.get(l.slice(9)) ?? new Set()).add(line));
    }
  }
  return pieces(found);
}

/** Adds cases until there are as many as wanted, or no more that qualify. */
export async function pick(project: Project, store: Reader, want: Wanted = wanted()): Promise<Picked> {
  const { name, repo: app } = project, repo = new Repo(project), bare = commits(name), to = store.now(), all = cases(name);
  const out: Record<Group, Record<string, number>> = { passed: {}, caught: {}, clean: {} };
  const drop = (group: Group, why: string): void => void (out[group][why] = (out[group][why] ?? 0) + 1);
  /** A clean one is there for the bug it was found for, so without that it counts for none. */
  const counts = (c: Case): boolean => holds(c) && (c.group !== "clean" || all.some((b) => b.group !== "clean" && holds(b) && c.id.startsWith(`${b.id}-`)));
  const lacks = (group: Group): number => Math.max(0, want[group] - all.filter((c) => counts(c) && c.group === group).length);
  const isThere = (sha: string): Promise<boolean> => repo.git(app, "cat-file", "-e", `${sha}^{commit}`).then(() => true, () => false);
  /** How large a change is, and which reviewers read it. */
  const read = async (at: string, change: string): Promise<Readonly<{ size: number; readers: string[] }>> => {
    const files = repo.files(await repo.git(at, "diff", ...PLAIN, "--no-renames", `${change}^`, change));
    return { size: files.reduce((n, f) => n + f.added + f.removed, 0), readers: project.reviewers.filter((r) => !r.pictures && joins(r, files, project.rules.oneWay.paths)).map((r) => r.name) };
  };
  const made = async (group: Group, task: string, change: string, mend: string | null, { about, plan }: Purpose, lines: readonly Lines[]): Promise<Omit<Case, "id">> =>
    ({ group, task, base: await repo.git(app, "rev-parse", `${change}^`), change, mend, about, plan, lines, reviewers: (await read(app, change)).readers });
  /** What a reviewer was told of a task up to then. What was written later may name the bug. A test may have kept the hard cases from this task, which planning.ts can't be asked here, since it would write that down. */
  const purpose = (task: string, before: number): Purpose | null => {
    const without = store.one("select 1 from events where type = 'part.side' and ref = ? and json_extract(data, '$.part') = 'hard' and json_extract(data, '$.has') = 0", task) !== undefined;
    const off = store.one("select json_extract(data, '$.on') is_on from events where ref = 'hard' and type = 'planning.switched' and at < ? order by seq desc limit 1", before)?.is_on === 0;
    return purposeOf(store, task, { shown: (brief) => (without || off ? unmarked(brief, [HARD]) : brief), tried: project.planning?.hard === true && !off, before });
  };
  /** When the first review that a task had began, and how it ended. One that found nothing leaves nothing behind but this. What is said while it goes on is told to nobody who reads. */
  const firstRead = (task: string) => store.one(`select coalesce((select began from effects where key = events.ref), at) at, data from events where ${BY_TYPE} and type = 'review.ended' and ref glob ? and json_extract(data, '$.reviewed') = 1 order by seq limit 1`, `${task}#*`);
  /** Up to when what was written for a task is told to those who read it again. Words from after the first look at a bug may name it. A clean one has none, and what it was allowed to do until it landed belongs to it. */
  const toldUntil = (group: Group, task: string, landed: number | undefined): number | undefined => {
    const read = group === "clean" ? undefined : firstRead(task)?.at;
    return group === "caught" || landed === undefined ? read : Math.min(landed, read ?? landed);
  };
  const save = (): void => (writeFileSync(`${file(name)}.new`, JSON.stringify(all, null, 1), { mode: 0o600 }), renameSync(`${file(name)}.new`, file(name)));
  /** The commits go first, so that no case is there without them. */
  const keep = async (some: readonly Case[]): Promise<void> => {
    if (some.length === 0) return;
    if (!existsSync(bare)) await repo.git("/", "init", "--quiet", "--bare", "--shared=0600", bare);
    await repo.git(bare, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", `file://${app}`, ...some.flatMap((c) => (["base", "change", "mend"] as const).flatMap((what) => (c[what] === null ? [] : [`+${c[what]}:refs/cases/${c.id}/${what}`]))));
    all.push(...some), save();
  };

  const from = store.one(`select min(at) at from events where ${BY_TYPE}`)?.at ?? to;
  // Nothing is asked of any time, only what stands on main, so the span is empty.
  const landings = gather(store, await history(app, `refs/remotes/${project.remote}/${project.main}`, from - WATCHED, to), to, to).landings!;
  const landed = new Map(store.all("select task, sha from cars where state = 'landed'").map((c) => [c.task as string, c.sha as string]));

  // What speaks against a clean change. Small findings do not, since no review sends work back for them. A serious one does, also when a second
  // look only noted it, or when a shadow found it: a first look would have sent the work back, and it may be right.
  const having = (what: string): Set<string> => new Set(store.all(`select distinct task from findings where ${what}`).map((f) => f.task as string));
  const left = having("state in ('proven', 'unproven') or (severity = 'serious' and (state = 'minor' or taken is not null))"), small = having("severity = 'minor'");
  const undone = new Set(store.all(`select ref, data from events where ${BY_TYPE} and type = 'change.undone'`).flatMap((e) => [e.ref as string, ...(JSON.parse(e.data).also ?? [])]));
  // A task that only clears up small findings repairs no fault, whatever its words.
  const writer = new Map(landings.map((l) => [l.sha, l.task])), faulty = new Set(landings.filter((l) => !l.listed && FAULT.test(l.words.slice(0, 900))).flatMap((l) => Object.keys(l.wrote).filter((sha) => writer.get(sha) !== l.task)));
  const against = (task: string, some: readonly Landing[]): string | null =>
    some.length > 1 ? "it landed more than once" : undone.has(task) || !landed.has(task) ? UNDONE : left.has(task) ? "a finding that would have sent it back was left open or mended later" : faulty.has(some[0].sha) ? "a later repair of a fault replaced a line of it" : null;
  const byTask = Map.groupBy(landings.toReversed(), (l) => l.task), back = (sha: string): Promise<boolean> => repo.takenBack(sha, (batch) => store.one("select base from batches where id = ?", batch)?.base ?? null);

  // Those from before this was kept had the commit message in its place.
  const untold = all.filter((c) => holds(c) && c.plan === undefined).length, landedAt = new Map(landings.map((l) => [l.sha, l.at]));
  for (const [i, c] of all.entries()) {
    if (!holds(c) || c.plan !== undefined) continue;
    const at = toldUntil(c.group, c.task, landedAt.get(c.change)), said = at === undefined ? null : purpose(c.task, at);
    all[i] = said === null ? { ...c, spoiled: UNTOLD } : { ...c, ...said };
  }
  if (untold > 0) save();

  // A bug can show long after, so each clean case is looked at again. Its readings stay, and so does its name.
  const was = all.filter(holds).length;
  for (const [i, c] of all.entries()) {
    if (c.group !== "clean" || !holds(c)) continue;
    const some = byTask.get(c.task), why = (some && against(c.task, some)) ?? ((await back(c.change)) ? UNDONE : null);
    if (why !== null) all[i] = { ...c, spoiled: why };
  }
  if (all.filter(holds).length < was) save();
  const taken = new Set(all.filter(holds).map((c) => c.task));

  // One change is one case, however often it was mended: after its last repair all its bugs are gone.
  const past = [...Map.groupBy(escapes(landings), (e) => e.from.sha).values()].map((of) => ({ ...of[0].from, mends: of.map((e) => e.fix).sort((a, b) => a.at - b.at) })).sort((a, b) => b.at - a.at), passed: Omit<Case, "id">[] = [];
  for (const { sha, task, at, mends } of past) {
    if (all.some((c) => holds(c) && c.change === sha) || passed.length === lacks("passed")) continue;
    const lines = await broken(repo, sha, mends.map((m) => m.sha)), said = purpose(task, toldUntil("passed", task, at)!), one = said && (await made("passed", task, sha, mends.at(-1)!.sha, said, lines));
    const why = taken.has(task) ? "its task is a case already" : lines.length === 0 ? "the lines with the bug were not found in it" : one === null ? UNTOLD : one.reviewers.length === 0 ? NOBODY
      // Its repair would have to be hidden with it, and has been open to everybody.
      : isHidden(name, task) && all.some((c) => holds(c) && mends.some((m) => m.task === c.task) && !isHidden(name, c.task)) ? "it is a hidden one, and its repair is an open case" : null;
    if (why === null) taken.add(task), passed.push(one!);
    else drop("passed", why);
  }

  const proven = Map.groupBy(store.all("select f.id, f.task, f.sha, f.file, f.line from findings f join cars c on c.task = f.task where c.state = 'landed' and f.shadow = 0 and f.state = 'fixed' and f.verdict = 'its proof now passes' order by f.id desc"), (f) => f.task as string), caught: Omit<Case, "id">[] = [];
  for (const [task, found] of proven) {
    if (all.some((c) => c.group === "caught" && c.task === task) || caught.length === lacks("caught")) continue;
    const first = store.one("select sha from findings where task = ? order by id limit 1", task)!.sha as string, began = firstRead(task), said = began === undefined ? null : purpose(task, began.at);
    const mine = found.filter((f) => f.sha === first), log = store.all("select type, data from events where ref = ? and type in ('finding.judged', 'car.joined') order by seq", task).map((e) => ({ type: e.type, ...JSON.parse(e.data) }));
    const mend = log.slice(log.findLastIndex((e) => e.state === "fixed" && mine.some((f) => f.id === e.id)) + 1).find((e) => e.type === "car.joined")?.sha ?? landed.get(task)!;
    const why = taken.has(task) ? "its task is a case already" : mine.length === 0 || began === undefined || JSON.parse(began.data).send === undefined ? "the bug was not in the first version that was reviewed" : mend === first || !(await isThere(first)) || !(await isThere(mend)) ? "Git no longer has both versions" : said === null ? UNTOLD : null;
    const one = why === null ? await made("caught", task, first, mend, said!, pieces(new Map([...Map.groupBy(mine, (f) => normalize(f.file))].map(([at, of]) => [at, new Set(of.map((f) => f.line as number))])))) : null;
    if (one !== null && one.reviewers.length > 0) taken.add(task), caught.push(one);
    else drop("caught", why ?? NOBODY);
  }

  const next = 1 + Math.max(0, ...all.map((c) => parseInt(c.id, 10)));
  // By turns, so that the first few are of both kinds.
  await keep(Array.from({ length: Math.max(passed.length, caught.length) }, (_, i) => [passed[i], caught[i]]).flat().filter((c) => c !== undefined).map((c, i) => ({ id: String(next + i), ...c })));
  // What mended a hidden bug gives it away. A repair may have brought a bug of its own, so this goes on until nothing more is hidden.
  for (let open: string[] = [""]; open.length > 0; ) {
    open = past.filter((p) => all.some((c) => holds(c) && c.change === p.sha) && isHidden(name, p.task)).flatMap((p) => p.mends.map((m) => m.task)).filter((t) => !isHidden(name, t));
    hideToo(name, [...new Set(open)]);
  }

  const alone = lacks("clean") === 0 ? [] : await Promise.all(all.filter((c) => holds(c) && c.group !== "clean").map((c) => ({ ...c, had: all.filter((x) => x.group === "clean" && x.id.startsWith(`${c.id}-`)) })).filter((c) => !c.had.some(holds)).map(async (c) => ({ ...c, ...(await read(bare, c.change)) })));
  if (alone.length > 0) {
    const free: (Awaited<ReturnType<typeof read>> & Readonly<{ sha: string; task: string; hidden: boolean; said: Purpose }>)[] = [], pairs = new Map<string, Case>();
    for (const [task, some] of byTask) {
      if (taken.has(task)) continue;
      const said = purpose(task, some[0].at), why = some[0].at > to - SETTLED ? "it landed less than three days ago" : against(task, some) ?? (said === null ? UNTOLD : null);
      const got = why === null ? await read(app, some[0].sha) : null;
      if (got !== null && got.readers.length > 0) free.push({ ...got, sha: some[0].sha, task, hidden: isHidden(name, task), said: said! });
      else drop("clean", why ?? NOBODY);
    }
    const like = (c: (typeof alone)[number]): typeof free => free.filter((f) => f.hidden === isHidden(name, c.task) && f.readers.join() === c.readers.join() && 2 * f.size >= c.size && f.size <= 2 * c.size).sort((a, b) => Math.abs(a.size - c.size) - Math.abs(b.size - c.size));
    // Those with the least to choose from go first.
    for (const c of alone.map((c) => ({ c, n: like(c).length })).sort((a, b) => a.n - b.n).map(({ c }) => c)) for (const f of pairs.size < lacks("clean") ? like(c) : []) {
      free.splice(free.indexOf(f), 1);
      if (await back(f.sha)) { drop("clean", UNDONE); continue; }
      pairs.set(c.id, { id: `${c.id}-clean${c.had.length === 0 ? "" : `-${c.had.length + 1}`}`, ...(await made("clean", f.task, f.sha, null, f.said, [])) });
      break;
    }
    if (pairs.size < lacks("clean")) free.forEach(() => drop("clean", "no bug case that had no partner was like it"));
    await keep(alone.flatMap((c) => pairs.get(c.id) ?? []));
  }
  const told = (group: Group): Picked[Group] => ({ there: all.filter((c) => holds(c) && c.group === group).length, missing: lacks(group), out: out[group] });
  return { passed: told("passed"), caught: told("caught"), clean: { ...told("clean"), small: all.filter((c) => holds(c) && c.group === "clean" && small.has(c.task)).length } };
}
