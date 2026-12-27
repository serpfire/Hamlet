// Who broke a batch in which many tests failed. A few of the files that say the most find a change at fault, then all of them
// are run on the batch without it, and what still fails is looked for again. Nothing here lets anything land: it can only
// take changes out, and the rest of the batch goes through all of its checks again.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { all, reachedFrom, ROOM, type Blame, type Found, type Rider, type Tests, type Verdict } from "./blame.ts";
import { NoVerdict, tail, type Checked, type Checks } from "./checks.ts";
import { MOST } from "./flaky.ts";
import type { Repo } from "./repo.ts";

/** More files than this add time and hardly any evidence. What is left out is still tested before anything lands. */
export const MOST_FILES = 60;
const ROUNDS = 5;

export type Broken = Readonly<{ base: string; head: string; path: string; riders: readonly Rider[]; tests: Tests; unlisted?: boolean }>;
export type Searched = Readonly<{ mine: Checked[]; already: string[]; verdict: Verdict }>;

/** At most `most` of them, spread evenly over the list. */
export const spread = <T>(items: readonly T[], most: number): T[] => (items.length <= most ? [...items] : Array.from({ length: most }, (_, i) => items[Math.floor((i * items.length) / most)]));

/** The files that tell the changes apart best: those that fewest changes could have broken, and one of each such group. */
export function telling(files: readonly string[], riders: readonly Rider[], reach: (file: string) => ReadonlySet<string>): string[] {
  const groups = new Map<string, Readonly<{ file: string; n: number }>>();
  for (const file of files) {
    const seen = reach(file), touched = riders.filter((r) => r.paths.some((p) => seen.has(p))).map((r) => r.task), key = touched.join(" ");
    // A file that no change seems to touch comes last: nothing is known of it.
    if (!groups.has(key)) groups.set(key, { file, n: touched.length || Infinity });
  }
  return [...groups.values()].sort((a, b) => (a.n === b.n ? 0 : a.n - b.n)).slice(0, MOST).map((g) => g.file);
}

/** Null when the files by themselves show nobody at fault. Then the checks themselves have to be run again, as they are. */
export async function searchMany(on: Readonly<{ repo: Repo; checks: Checks; blame: Blame }>, batch: number, broken: Broken, signal: AbortSignal): Promise<Searched | null> {
  const { repo, checks, blame } = on, { base, head, path, riders } = broken;
  const tests = new Map(spread([...broken.tests], MOST_FILES));
  /** The files that fail in one tree. One that is not there cannot fail. */
  const failing = async (at: string, sha: string, commands: readonly string[], fresh: boolean): Promise<Checked[]> => {
    const here = commands.filter((c) => existsSync(join(at, tests.get(c)!)));
    const results = (await all(here, ROOM, (c) => checks.all(at, sha, [c], signal, fresh))).flat();
    const stuck = results.find((r) => r.state === "unfinished");
    if (stuck) throw new NoVerdict(stuck);
    return results.filter((r) => r.state === "red");
  };
  /** The same on main with some changes on top, or null when those cannot be put together. */
  const failingOn = async (name: string, some: readonly Rider[], commands: readonly string[]): Promise<Checked[] | null> => {
    const at = await repo.stack(`${name}-${batch}`, base, some.map((r) => r.commit));
    try {
      return at.head === null ? null : await failing(at.path, await checks.lists.dress(at.path, at.head, some.flatMap((r) => r.paths), signal), commands, false);
    } finally {
      await repo.drop(at.path);
    }
  };

  const still = await failing(path, head, [...tests.keys()], true);
  if (still.length === 0) return null;
  const already = ((await failingOn("base", [], still.map((r) => r.command))) ?? []).map((r) => r.command);
  const mine = still.filter((r) => !already.includes(r.command));
  if (mine.length === 0) return null;
  if (riders.length === 1 && !broken.unlisted) return { mine, already, verdict: { guilty: [{ task: riders[0].task, why: mine.slice(0, MOST).map((r) => `$ ${r.command}\n${tail(r.output)}`).join("\n\n"), beside: [] }], suspects: [riders[0].task], how: "record", runs: 0, files: mine.length } };

  const files = await repo.list(head), text = new Map<string, string>(), reached = new Map<string, ReadonlySet<string>>();
  const read = (p: string): string => text.get(p) ?? (text.set(p, readFileSync(join(path, p), "utf8")), text.get(p)!);
  const reach = (file: string): ReadonlySet<string> => reached.get(file) ?? (reached.set(file, reachedFrom([file], files, read)), reached.get(file)!);

  const guilty: Found[] = [], suspects = new Set<string>(), hows = new Set<Verdict["how"]>();
  let left = mine, rest = [...riders], runs = 0;
  for (let round = 0; round < ROUNDS && left.length > 0 && rest.length > 0; round += 1) {
    const chosen = telling(left.map((r) => tests.get(r.command)!), rest, reach), red = left.filter((r) => chosen.includes(tests.get(r.command)!));
    const found = await blame.find(batch, { base, head, riders: rest, red, ran: new Set(), tests, many: true }, path, signal);
    runs += found.runs;
    found.suspects.forEach((s) => suspects.add(s));
    if (found.guilty.length === 0) {
      left = left.filter((r) => !red.includes(r));
      continue;
    }
    hows.add(found.how);
    const out = found.guilty.map((g) => g.task);
    rest = rest.filter((r) => !out.includes(r.task) && !r.needs.some((n) => out.includes(n)));
    const now = rest.length === 0 ? [] : await failingOn("rest", rest, mine.map((r) => r.command));
    // Its agent hears of every file at once, and not of the next one after each repair.
    const over = now === null ? [] : left.filter((r) => !red.includes(r) && !now.some((n) => n.command === r.command)).map((r) => tests.get(r.command)!);
    const also = over.length === 0 ? "" : `\n\nThese failed in the batch too, and pass without ${out.length === 1 ? "this change" : `${out.join(" and ")}`}${rest.length < riders.length - guilty.length - out.length ? " and what builds on it" : ""}:\n${over.join("\n")}`;
    guilty.push(...found.guilty.map((g) => ({ ...g, why: g.why + also })));
    if (now === null) break;
    left = now;
  }
  const how = hows.has("together") ? "together" : hows.has("tried") ? "tried" : "record";
  return guilty.length === 0 ? null : { mine, already, verdict: { guilty, suspects: [...suspects], how, runs, files: mine.length } };
}
