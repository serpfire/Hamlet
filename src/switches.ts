// Switches for how landings are checked, which work at once and need no restart. A landing check may say what runs in its place while
// it is switched off (`off` in harness.json), so that a faster way to run a suite can be tried on real rounds and taken back. Several checks
// may share a name, such as the groups of one suite: they are switched together, and what runs in their place runs once.
import { at } from "./measure.ts";
import type { LandCheck, Project } from "./project.ts";
import type { Store } from "./store.ts";
import type { Unused } from "./unused.ts";

const DAY = 86_400_000, RUNS = 5, UNUSED = "unused-code";
const keyOf = (name: string): string => `check.off.${name}`;

/** The check as it runs now. Everything else about it stays the same. */
export const asSwitched = (store: Store, check: LandCheck): LandCheck => (check.off && store.setting(keyOf(check.off.name)) !== null ? { ...check, run: check.off.run } : check);

const switched = (project: Project): readonly LandCheck[] => (project.landChecks ?? []).filter((c) => c.off);
export const switchNames = (project: Project): string[] => [...new Set(switched(project).map((c) => c.off!.name)), ...(project.unusedCode ? [UNUSED] : [])];

export function flip(store: Store, unused: Unused, name: string, on: boolean, by: string): void {
  if (name === UNUSED) return unused.switch(on, by);
  store.tx(() => (store.set(keyOf(name), on ? null : by), store.event("check.switched", name, { on, by })));
}

/** Each switch, and what there is to judge it by. */
export function switches(store: Store, project: Project, unused: Unused): object {
  // Each way to run a suite has commands of its own, so a run's rows say which way it was, and like is set beside like. A way of several
  // commands took what all of them took on the same code, and only where every one of them passed.
  const seconds = (runs: readonly string[]): object => {
    const rows = store.all(`select sum(ms) ms from results where ok = 1 and command in (${runs.map(() => "?").join(", ")}) group by tree having count(*) = ? order by max(at) desc limit ?`, ...runs, runs.length, RUNS);
    const all = rows.map((r) => Math.round(r.ms / 1000)).sort((x, y) => x - y);
    return { newest_green_runs: all.length, ...(all.length === 0 ? {} : { median: at(all, 0.5), lowest: all[0], highest: all.at(-1) }) };
  };
  const count = (type: string): number => store.one("select count(*) n from events where type = ? and at >= ?", type, store.now() - 7 * DAY)!.n;
  return Object.fromEntries([
    ...[...Map.groupBy(switched(project), (c) => c.off!.name)].map(([name, some]) => {
      const all = (runs: readonly string[]): object => seconds([...new Set(runs)]);
      return [name, { on: asSwitched(store, some[0]) === some[0], seconds_when_on: all(some.map((c) => c.run)), seconds_when_off: all(some.map((c) => c.off!.run)) }];
    }),
    ...(project.unusedCode ? [[UNUSED, { on: unused.on, warnings_in_7_days: count("unused.told"), could_not_judge_in_7_days: count("unused.failed") }]] : []),
  ]);
}
