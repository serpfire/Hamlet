// Whether two versions differ on the same cases. Each case is its own measure: how hard it is falls out, since both versions had it. When
// nothing differs, which of the two did better in a case is a coin's work, so the coins are thrown again, thousands of times.
import { DEALS, dice, LUCK, LUCKY, MOSTLY, type Verdict } from "./luck.ts";

/** `least` is the smallest difference in the middle of all cases that would most likely have been seen, in the unit of the numbers, or null when these cases could show none. */
export type Paired = Readonly<{ state: Verdict; was: number; now: number; least: number | null; cases: number }>;

/** One number for each case on each side, in the same order: the average of its runs. Less is better, as in luck.ts, so give what was missed and not what was found. */
export function paired(was: readonly number[], now: readonly number[]): Paired {
  if (was.length !== now.length) throw new Error("both versions need a number for each case");
  const n = was.length, mean = (all: readonly number[]): number => (n === 0 ? 0 : all.reduce((a, x) => a + x, 0) / n), apart = now.map((x, i) => x - was[i]).filter((d) => Math.abs(d) > 1e-9);
  const sum = apart.reduce((a, d) => a + d, 0), next = dice();
  let low = 1, high = 1;
  for (let i = 0; i < DEALS; i += 1) {
    const dealt = apart.reduce((a, d) => a + (next() < 0.5 ? d : -d), 0);
    if (dealt <= sum + 1e-9) low += 1;
    if (dealt >= sum - 1e-9) high += 1;
  }
  // Of five coins all fall one way in 3 of 100 throws, which is what luck may do here. So fewer than six cases that differ say nothing.
  const enough = apart.length >= 6, state = !enough ? "unsure" : low / (DEALS + 1) <= LUCK ? "better" : high / (DEALS + 1) <= LUCK ? "worse" : "unsure";
  return { state, was: mean(was), now: mean(now), least: enough ? ((LUCKY + MOSTLY) * Math.sqrt(apart.reduce((a, d) => a + d * d, 0))) / n : null, cases: n };
}
