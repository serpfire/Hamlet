// Whether a difference between two groups is bigger than luck would explain. Trouble comes in bursts, a few tasks carrying most
// of it, so nothing is assumed about how it is spread: the same numbers are dealt out again at random, thousands of times, and
// what counts is how often chance alone gives a difference as large.

/** Finished tasks on each side at a first look, and at the second and last one for what could not be told by then. */
export const LOOKS: readonly number[] = [100, 200];
/** How often luck alone may give such a difference at one look. By simulation, two looks at 3% let 3 to 6 of 100 useless lessons through. */
const LUCK = 0.03;
const DEALS = 4000;

export type Verdict = "better" | "worse" | "unsure";

/** The same numbers give the same verdict every time, so the deals are drawn from a fixed start. */
function dice(): () => number {
  let a = 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often luck gives `now` a sum as low as it has, and as high. */
export function chance(was: readonly number[], now: readonly number[]): Readonly<{ low: number; high: number }> {
  const all = [...was, ...now], sum = now.reduce((n, x) => n + x, 0), next = dice(), tiny = 1e-9;
  let low = 1, high = 1;
  for (let d = 0; d < DEALS; d += 1) {
    let dealt = 0;
    for (let i = 0; i < now.length; i += 1) {
      const j = i + Math.floor(next() * (all.length - i));
      [all[i], all[j]] = [all[j], all[i]];
      dealt += all[i];
    }
    if (dealt <= sum + tiny) low += 1;
    if (dealt >= sum - tiny) high += 1;
  }
  return { low: low / (DEALS + 1), high: high / (DEALS + 1) };
}

/** Every measure counts something that costs time, so less of it is better. */
export function verdict(was: readonly number[], now: readonly number[]): Verdict {
  if (was.length === 0 || now.length === 0) return "unsure";
  const { low, high } = chance(was, now);
  return low <= LUCK ? "better" : high <= LUCK ? "worse" : "unsure";
}
