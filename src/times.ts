// How long each test file took, read from what a run printed, and which of them a change may not land with. The list of files
// that may take longer is the repo's own. A busy machine makes a file slow, so no time counts against a change before the file
// was also too slow by itself (tooSlow in checks.ts).
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** What the repo allows. `slow` holds the files that were over `limitSeconds` when the limit began, each with its seconds then. */
export type Limits = Readonly<{ limitSeconds: number; slow: Readonly<Record<string, number>> }>;
/** A test file over its limit: what it took and what it may take, in seconds. */
export type Slow = Readonly<{ file: string; took: number; allowed: number }>;

/** A listed file may grow by half. */
const GROWTH = 1.5;
/** How many runs keep their times. */
export const KEPT_TIMES = 200;
const LINE = /^[ \t]*[✓❯×][ \t]+(?:\|[^|\n]+\|[ \t]+)?([\w@.+/-]+\.(?:test|spec)\.[cm]?[jt]sx?)[ \t]+\(\d+ tests?\b[^)\n]*\)[ \t]+(\d+)[ \t]*ms\b/gm;
const tenth = (ms: number): number => Math.round(ms / 100) / 10;

/** Each test file Vitest names in this output, by its path in the repo, with its milliseconds: its own tests, not its loading. */
export function fileTimes(output: string, files: readonly string[]): Record<string, number> {
  const tests = files.filter((f) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f)), ends = new Map<string, string | null>();
  // A suite prints its files from its own folder. A name that ends the path of two files is left out: nobody can say which it was.
  for (const file of tests) for (let at = file.indexOf("/"); at >= 0; at = file.indexOf("/", at + 1)) ends.set(file.slice(at + 1), ends.has(file.slice(at + 1)) ? null : file);
  const known = new Set(tests), times: Record<string, number> = {};
  for (const [, printed, ms] of output.matchAll(LINE)) {
    const file = known.has(printed) ? printed : ends.get(printed);
    if (file) times[file] = Math.max(times[file] ?? 0, Number(ms));
  }
  return times;
}

/** The repo's limits, or null where it has none. A file that is there and cannot be read is said, and never taken for "no limit". */
export function limitsIn(text: string | null, at: string): Limits | null {
  if (text === null) return null;
  const { limitSeconds, slow } = JSON.parse(text) as Limits;
  if (!(limitSeconds > 0) || typeof slow !== "object" || slow === null || !Object.values(slow).every((s) => s > 0)) throw new Error(`${at} needs limitSeconds, and slow with each file's seconds`);
  return { limitSeconds, slow };
}

/** The files over their limit, the slowest first. While the list is empty nobody knows which files were slow before, so only one
    that is not in `before` is held to the limit. */
export function over(times: Readonly<Record<string, number>>, limits: Limits, before: ReadonlySet<string>): Slow[] {
  const started = Object.keys(limits.slow).length > 0;
  return Object.entries(times)
    .filter(([file]) => started || !before.has(file))
    .map(([file, ms]) => ({ file, took: tenth(ms), allowed: Math.max(limits.limitSeconds, Math.round((limits.slow[file] ?? 0) * GROWTH * 10) / 10) }))
    .filter((s) => s.took > s.allowed)
    .sort((a, b) => b.took - a.took);
}

export const slowWords = (slow: readonly Slow[]): string => slow.map((s) =>
  `${s.file} takes ${s.took} seconds when it runs by itself, and may take ${s.allowed}. Draw less of the page, build what its tests share once for the file, use fake timers instead of waiting, or split the file.`).join("\n");

/** The newest times of each suite, in the form Vitest's JSON report has, for a script of the repo to start or shrink its list with. */
export function reportOf(runs: readonly Readonly<Record<string, number>>[]): Readonly<{ testResults: readonly Readonly<{ name: string; startTime: number; endTime: number }>[] }> {
  return { testResults: runs.flatMap((r) => Object.entries(r)).map(([name, ms]) => ({ name, startTime: 0, endTime: ms })) };
}

// node src/times.ts <harness.db> <report.json> "<command>"... writes the newest whole passed run of each command as one report.
if (import.meta.main) {
  const [db, out, ...commands] = process.argv.slice(2);
  if (!db || !out || commands.length === 0) (console.error('usage: node src/times.ts <harness.db> <report.json> "<command>"...'), process.exit(2));
  const store = new DatabaseSync(db, { readOnly: true });
  const runs = commands.map((command) => {
    const row = store.prepare("select times, at from file_times where command = ? order by at desc limit 1").get(command) as { times: string; at: number } | undefined;
    if (row === undefined) (console.error(`no times are kept of: ${command}`), process.exit(1));
    const times = JSON.parse(row!.times) as Record<string, number>;
    console.log(`${Object.keys(times).length} files, ${new Date(row!.at).toLocaleString()}: ${command}`);
    return times;
  });
  writeFileSync(out, JSON.stringify(reportOf(runs)));
}
