// Whether a difference between two groups is bigger than luck would explain. Trouble comes in bursts, a few tasks carrying most
// of it, so nothing is assumed about how it is spread: the same numbers are dealt out again at random, thousands of times, and
// what counts is how often chance alone gives a difference as large.

/** Finished tasks on each side at a first look, and at the second and last one for what could not be told by then. */
export const LOOKS: readonly number[] = [100, 200];
/** How often luck alone may give such a difference at one look. By simulation, two looks at 3% let 3 to 6 of 100 useless lessons through. */
export const LUCK = 0.03;
export const DEALS = 4000;

export type Verdict = "better" | "worse" | "unsure";

/** The same numbers give the same verdict every time, so the deals are drawn from a fixed start. */
export function dice(): () => number {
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

/** How far out a sum lies at LUCK, in spreads of what luck deals, and what a real change needs on top to be seen 8 times in 10. */
export const LUCKY = 1.88, MOSTLY = 0.84;

/** The smallest fall that would most likely have been seen between two groups of one size, as a share of what the first came to: 1 when even all of it gone could be missed. `beyond` times `alone` is a second bar, for a measure that also moves by itself. */
export function needed(was: readonly number[], now: readonly number[], beyond = 0, alone = 0): number {
  const all = [...was, ...now], sum = all.reduce((n, x) => n + x, 0), mean = sum / all.length;
  // With a few cases even none at all is what luck gives, whatever the sum below says.
  if (all.length < 2 || sum <= 0 || verdict(was, now.map(() => 0)) !== "better") return 1;
  const luck = Math.sqrt((all.length * all.reduce((n, x) => n + (x - mean) ** 2, 0)) / (all.length - 1)) / sum;
  const far = Math.max(LUCKY * luck, beyond * alone) + MOSTLY * Math.max(luck, alone);
  return far >= 1 ? 1 : (2 * far) / (1 + far);
}
