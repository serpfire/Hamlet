import type { Facts, Task } from "../facts.ts";
import { ENOUGH, facts, task, total, type Rule } from "../rule.ts";

type Measure = "once" | "tokens";
type Fix = Readonly<{ name: string; /** Went live, and the start of the time it was predicted from. */ at: number; since: number; said: string; measure: Measure; /** What was predicted, as numbers, or null where the prediction was about something the records do not hold. */ goal: Readonly<{ from: number; to: number }> | null; why?: string }>;

/** Add a line for each change to Hamlet that promised something, on the day it goes live. */
const FIXES: readonly Fix[] = [];
/** The records are read from here on, or from before when the span begins earlier. */
export const SINCE = Math.min(...FIXES.map((f) => f.since));

const MEASURES: Readonly<Record<Measure, Readonly<{ name: string; unit: "share" | "tokens"; of: (t: Task) => number }>>> = {
  once: { name: "Done in one go by one builder", unit: "share", of: (t) => (t.once ? 1 : 0) },
  tokens: { name: "Builders' and reviews' tokens for each task", unit: "tokens", of: (t) => t.tokens },
};
/** Sizes by lines changed. */
const sizeOf = (t: Task): string | null => (t.lines === null ? null : t.lines <= 100 ? "small" : t.lines <= 400 ? "medium" : "large");
/** Fewer of one size than this on either side, and that size is left out. */
const EACH = 5;
const mean = (list: readonly number[]): number => total(list) / list.length;

/** What a fix did: its measure before, weighed to the sizes that came after, and after. */
export function judge(fix: Fix, all: Facts["all"], to: number): object {
  const before = Map.groupBy(all.filter((t) => t.made >= fix.since && t.live < fix.at), sizeOf), after = Map.groupBy(all.filter((t) => t.made >= fix.at && t.live < to), sizeOf);
  const { name, unit, of } = MEASURES[fix.measure], done = total([...after.values()].map((l) => l.length)), base = { name: fix.name, at: fix.at, said: fix.said, measure: name, unit, done, needs: ENOUGH };
  const sizes = ["small", "medium", "large"].filter((s) => (before.get(s)?.length ?? 0) >= EACH && (after.get(s)?.length ?? 0) >= EACH), held = total(sizes.map((s) => after.get(s)!.length));
  if (done < ENOUGH || held < ENOUGH) return { ...base, done: Math.min(done, held), state: "early", was: null, now: null };
  const was = total(sizes.map((s) => after.get(s)!.length * mean(before.get(s)!.map(of)))) / held, now = mean(sizes.flatMap((s) => after.get(s)!.map(of)));
  if (fix.goal === null) return { ...base, state: "unjudged", was, now, why: fix.why };
  const got = (now - was) / (fix.goal.to - fix.goal.from);
  return { ...base, state: got >= 0.75 ? "kept" : got >= 0.25 ? "partly" : "missed", was, now };
}

const fix = (some: Partial<Fix> = {}): Fix => ({ name: "f", at: 1000, since: 0, said: "s", measure: "once", goal: { from: 0.4, to: 0.6 }, ...some });
const many = (n: number, some: (i: number) => Partial<Task>): Task[] => Array.from({ length: n }, (_, i) => task(some(i)));
/** Tried on made-up tasks by the test, since a fix is no part of the facts. */
export const JUDGED = [
  { says: "19 finished tasks are too early to tell", got: judge(fix(), [...many(20, () => ({ made: 1, live: 2 })), ...many(19, () => ({ made: 1000, live: 1001 }))], 2000), want: { state: "early", done: 19 } },
  { says: "a task made before it went live tells nothing about it", got: judge(fix(), many(40, () => ({ made: 999, live: 1500 })), 2000), want: { state: "early", done: 0 } },
  { says: "the whole gain that was promised", got: judge(fix(), [...many(20, (i) => ({ made: 1, live: 2, once: i < 8 })), ...many(20, (i) => ({ made: 1000, live: 1001, once: i < 12 }))], 2000), want: { state: "kept", was: 0.4, now: 0.6 } },
  { says: "smaller tasks alone are no gain", got: judge(fix(), [...many(20, () => ({ made: 1, live: 2, lines: 900, once: false })), ...many(20, () => ({ made: 1, live: 2, lines: 9, once: true })), ...many(20, () => ({ made: 1000, live: 1001, lines: 9, once: true }))], 2000), want: { state: "missed", was: 1, now: 1 } },
  { says: "without a number to hold it against it is shown and not judged", got: judge(fix({ goal: null, measure: "tokens", why: "w" }), [...many(20, () => ({ made: 1, live: 2, tokens: 10 })), ...many(20, () => ({ made: 1000, live: 1001, tokens: 8 }))], 2000), want: { state: "unjudged", was: 10, now: 8, why: "w" } },
];

export default {
  name: "Past fixes",
  definition: `What each change to Hamlet promised, against what happened. Only tasks made after it went live count as after, and only tasks of a similar size are held against each other. It is too early to tell until ${ENOUGH} of them are finished, each with others of its size on both sides. Three quarters of the promised gain or more is kept, and under a quarter is missed.`,
  read: ({ all, to }) => ({ fixes: FIXES.filter((f) => f.at < to).map((f) => judge(f, all, to)) }),
  cases: [{ says: "a fix that is not live yet is not listed", facts: facts({ to: 1 }), want: { fixes: [] } }],
} satisfies Rule;
