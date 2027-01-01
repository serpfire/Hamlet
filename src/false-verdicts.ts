// How far the verdicts on Progress can be trusted: it pretends that a change went live on many past dates and asks what the page would
// have said of it. Nothing went live for these dates, so what it says for most of them is false. Real changes went live near some, so
// the true share is lower than the one shown. It reads the log and writes nothing: `node src/false-verdicts.ts <harness.json or its harness.db>`.
import { join } from "node:path";
import { openRecords } from "./audit/facts.ts";
import { Counts, FAR, judge } from "./before-after.ts";
import { MEASURES, PIECE } from "./learn.ts";
import { LOOKS, verdict } from "./luck.ts";
import { readProject } from "./project.ts";
import type { Reader } from "./store.ts";

/** Dates tried for each measure, spread over the log. */
const TRIED = 60;
export type Tried = Readonly<{ measure: string; dates: number; /** How many were called better or worse, now and by the rule before, which asked only whether luck explains it. */ now: number; luck: number }>;

/** Each measure on dates with enough finished tasks on both sides. One that never counted anything there is left out. */
export function falseVerdicts(store: Reader, tried = TRIED): Tried[] {
  const counts = new Counts(store), first = LOOKS[0], room = counts.finished() - 2 * first;
  if (room < 0) return [];
  const some = Math.min(tried, Math.floor(room / PIECE) + 1), dates = Array.from({ length: some }, (_, i) => first + (some === 1 ? 0 : Math.round((i * room) / (some - 1))));
  return MEASURES.flatMap((measure): Tried[] => {
    let now = 0, luck = 0, any = false;
    for (const date of dates) {
      const { was, now: after } = counts.around([measure], date, FAR, LOOKS.at(-1)!), looks = LOOKS.filter((each) => was.length * PIECE >= each && after.length * PIECE >= each);
      any ||= [...was, ...after].some((n) => n > 0);
      if (looks.some((each) => judge(was, after, each).state !== "unsure")) now += 1;
      if (looks.some((each) => verdict(was.slice(-each / PIECE), after.slice(0, each / PIECE)) !== "unsure")) luck += 1;
    }
    return any ? [{ measure, dates: dates.length, now, luck }] : [];
  });
}

/** The same for a terminal. */
export function words(list: readonly Tried[]): string {
  if (list.length === 0) return `Too few finished tasks: it takes ${2 * LOOKS[0]}.`;
  const share = (n: number, of: number): string => `${Math.round((100 * n) / of)} of 100`, sum = (of: (t: Tried) => number): number => list.reduce((n, t) => n + of(t), 0), wide = Math.max(...list.map((t) => t.measure.length));
  return [`Dates called better or worse, though no change was made for them: ${share(sum((t) => t.now), sum((t) => t.dates))}. By luck alone, as before this rule: ${share(sum((t) => t.luck), sum((t) => t.dates))}.`, "",
    ...list.map((t) => `  ${t.measure.padEnd(wide)}  ${share(t.now, t.dates)}, before ${share(t.luck, t.dates)}  (${t.dates} dates)`)].join("\n");
}

if (import.meta.main) {
  const [file] = process.argv.slice(2);
  if (!file) (console.error("usage: node src/false-verdicts.ts <harness.json or harness.db>"), process.exit(2));
  const store = openRecords(file.endsWith(".db") ? file : join(readProject(file).work, "harness.db"), Date.now());
  try {
    console.log(words(falseVerdicts(store)));
  } finally {
    store.close();
  }
}
