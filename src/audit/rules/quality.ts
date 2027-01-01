import { type Landing, UNREAD } from "../facts.ts";
import { ENOUGH, costliest, facts, landing, total, type Rule } from "../rule.ts";

const HOUR = 3_600_000;
/** How long after it landed a change is watched. Every change is given all of it. A mend asked for late in it may still be on its way
    at the end, so the newest changes can look a little better than they are. */
export const WATCHED = 48 * HOUR;
const YOUNG = "A change is watched for 48 hours first, and none in this time has been. A longer time shows it.";
/** A change brought a bug when it wrote this many of the lines its repair replaced, and this share of them. */
export const LEAST = 3, SHARE = 0.4;
/** Words by which a task says that something in the app is wrong, near the start of its brief. */
export const FAULT = /\bbug\b|\blive fault\b|\bthe faults?\b|\b(small|same) faults?\b|what is wrong|wrong figures|\bcause[,.:]|safety (stop|limit)/i;
/** A review had seen it already, so it did not get past. */
export const SEEN = /\bfindings? \d{3,}|\breviews? (of .{1,60} )?(left|found)|rated minor|findings below/i;

/** The bugs that got past, each once, with the landing that brought it: the one that wrote most of the lines the fix replaced. */
export function escapes(landings: readonly Landing[]): Readonly<{ fix: Landing; from: Landing }>[] {
  const by = new Map(landings.map((l) => [l.sha, l]));
  // One that landed twice is still one mend.
  const seen = new Set<string>();
  return landings.flatMap((fix) => {
    if (fix.listed || !FAULT.test(fix.words.slice(0, 900)) || SEEN.test(fix.words.slice(0, 1500))) return [];
    const [first] = Object.entries(fix.wrote).flatMap(([sha, n]) => { const from = by.get(sha); return from && from.task !== fix.task && from.at < fix.made && fix.made - from.at <= WATCHED ? [{ from, n }] : []; }).sort((a, b) => b.n - a.n || a.from.at - b.from.at || (a.from.sha < b.from.sha ? -1 : 1));
    return first && first.n >= LEAST && first.n >= SHARE * fix.out && !seen.has(fix.task) ? (seen.add(fix.task), [{ fix, from: first.from }]) : [];
  });
}

const broken = landing({ sha: "1", task: "a/new", at: HOUR });
const mended = { sha: "2", task: "b/mend", made: 3 * HOUR, at: 5 * HOUR, words: "Totals add up\nTHE FAULT. The total counts a day twice.", out: 10, wrote: { 1: 6 } };
const counted = (...some: Parameters<typeof landing>[0][]) => facts({ landings: [broken, ...some.map((s) => landing(s))] });

export default {
  name: "Quality",
  definition: `Bugs that got past Hamlet, for every 100 changes that landed. One counts when a later task says that something is wrong, was asked for within 48 hours after a change landed, and at least ${100 * SHARE}% of the app's lines it replaced, and no fewer than ${LEAST}, were written by that change. What a review had listed already does not count. Only changes that landed at least 48 hours before the end are counted. It is a lower limit: a bug nobody reported, or a mend that only adds lines, is not seen, and one asked for just before the end may not have landed yet.`,
  read: ({ landings, from, to }) => {
    const figure = { value: null, unit: "per 100" as const, of: 0 };
    if (landings === null) return { figure: { ...figure, note: UNREAD } };
    const watched = landings.filter((l) => l.at >= from && l.at < to - WATCHED), of = new Set(watched.map((l) => l.task)).size;
    if (of === 0) return { figure: { ...figure, note: YOUNG } };
    const inTime = new Set(watched.map((l) => l.sha)), bugs = escapes(landings).filter((e) => inTime.has(e.from.sha));
    const tasks = costliest(bugs.map(({ fix, from }) => ({ id: fix.task, ms: fix.at - fix.made, why: `mends what ${from.task} brought` })));
    return { figure: { value: (100 * bugs.length) / of, unit: "per 100", of, note: `At least ${bugs.length} ${bugs.length === 1 ? "bug" : "bugs"} over ${of} changes. More may have got past unseen.${of < ENOUGH ? " Too few to go by." : ""}` }, bugs: bugs.map(({ fix, from }) => ({ fix: fix.task, from: from.task })),
      losses: [{ name: "Bugs that got past Hamlet", ms: total(tasks.map((t) => t.ms)), tasks, check: "Quality above should fall." }] };
  },
  cases: [
    { says: "a mend of lines a change brought is one bug of that change", facts: counted(mended), want: { bugs: [{ fix: "b/mend", from: "a/new" }] } },
    { says: "work that only builds on it, and names no fault, is none", facts: counted({ ...mended, words: "Totals can be sorted" }), want: { bugs: [] } },
    { says: "a mend asked for before the change landed cannot be about it", facts: counted({ ...mended, made: HOUR - 1 }), want: { bugs: [] } },
    { says: "a mend asked for 48 hours later still counts, and a moment after that no more", facts: counted({ ...mended, made: 49 * HOUR, at: 50 * HOUR }, { ...mended, sha: "3", task: "b/late", made: 49 * HOUR + 1, at: 50 * HOUR }), want: { bugs: [{ fix: "b/mend", from: "a/new" }] } },
    { says: "a mend that replaced mostly older lines points at no change", facts: counted({ ...mended, wrote: { 1: 3 } }), want: { bugs: [] } },
    { says: "a mend that landed twice is one bug", facts: counted(mended, { ...mended, sha: "3", at: 6 * HOUR }), want: { bugs: [{ fix: "b/mend", from: "a/new" }] } },
    { says: "two lines are too few to go by", facts: counted({ ...mended, out: 2, wrote: { 1: 2 } }), want: { bugs: [] } },
    { says: "what the review had listed did not get past", facts: counted({ ...mended, listed: true }, { ...mended, sha: "3", task: "b/x", words: "Mend the bug\nFindings 101 and 102." }), want: { bugs: [] } },
    { says: "a change that landed under 48 hours before the end is left out", facts: { ...counted(mended), to: 49 * HOUR }, want: { figure: { value: null, unit: "per 100", of: 0, note: YOUNG } } },
    { says: "without the app's history it is not measured", facts: facts({ landings: null }), want: { figure: { value: null, unit: "per 100", of: 0, note: UNREAD } } },
  ],
} satisfies Rule;
