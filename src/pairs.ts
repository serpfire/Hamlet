// Every two open items that are alike enough to be looked at, in words or in meaning. To hold each beside every other takes
// four times as long in a list that is twice as long, and the tracker is read anew each minute. So in a long list only what
// changed is held beside the rest, and all of it is only done anew when much has changed.
import { FILED, inTurns, NEAR, within, type Alike, type Match, type Thing, type Weights } from "./alike.ts";
import { closest, type Numbers } from "./meaning.ts";
import { nearness, type Two } from "./same.ts";

export type Pair = Two & Pick<Match, "files" | "calls" | "words">;
/** From MEANT on two are worth a question to Jev for what they mean alone, and the PAIRED nearest of each are asked about. */
export const MEANT = 0.6, PAIRED = 5;
/** A list of so many open items is gone through anew at each change, which takes a tenth of a second. A longer one is once this share of all items has changed since,
    because what a word counts for moves with the whole list. */
const SHORT = 500, MOVED = 0.02;
/** One that stayed as it was is held beside the rest again once what its words count for has moved it by this much since the last time. So a pair that is not found yet is less than three times this over the limit. */
const DRIFT = 0.005;

/** All of them, with what they were found in: `of` is what the first items of the list mean. `worded` are alike in words or at work in one place, and `nearest` has those that
    come close in meaning alone, for each item. `held` is what the words of each counted for when it was last held beside all others, and `moved` how many items have changed since every two were. */
export type Every = Readonly<{ alike: Alike; held: ReadonlyMap<string, Weights>; of: readonly (Numbers | null)[]; worded: ReadonlyMap<string, Pair>; nearest: ReadonlyMap<string, readonly Pair[]>; moved: number }>;

export const pair = (a: string, b: string): string => [a, b].sort().join(" ");
/** Whether they were split on purpose, so that being near in meaning says nothing. */
export const splitUp = (a: Thing, b: Thing): boolean => (!!a.parent && a.parent === b.parent) || within(a, b) || within(b, a);

/** Every two of the first items of the list. `of` holds what each of these means, or null where that is not known. With `was` only what changed since is held beside the others. */
export const everyTwo = (alike: Alike, of: readonly (Numbers | null)[], was: Every | null = null, short = SHORT): Promise<Every> => inTurns(held(alike, of, was, short));

/** One that is there only for a place that both are at work in can still say the same in other words. */
const meantBy = (p: Pair): Pair => (p.score < NEAR && (p.close ?? 0) >= MEANT && !splitUp(p.a, p.b) ? { ...p, meant: true } : p);

/** Each pair once. */
export const pairsIn = ({ worded, nearest }: Every): Pair[] => [...new Map([...[...nearest.values()].flat().map((p) => [pair(p.a.id, p.b.id), p] as const), ...worded])].map(([, p]) => p);

function* held(alike: Alike, of: readonly (Numbers | null)[], was: Every | null, short: number): Generator<void, Every> {
  const ids = alike.ids.slice(0, of.length), things = ids.map((id) => alike.things.get(id)!), near = closest(of), place = new Map(ids.map((id, at) => [id, at]));
  const worded = new Map<string, Pair>(), nearest = new Map<string, readonly Pair[]>();
  const two = (at: number, m: Match): Pair => {
    const a = things[at], { id, ...more } = m, b = alike.things.get(id)!, close = near.two(at, place.get(id)!);
    return meantBy({ ...more, a, b, ...(close === null ? {} : { close }) });
  };
  /** The nearest in meaning of one, of those that are near, without those that are found by their words. */
  const best = (at: number, some: readonly (readonly [other: number, close: number])[]): readonly Pair[] => some.filter(([o]) => !worded.has(pair(ids[at], ids[o])) && !splitUp(things[at], things[o])).sort((x, y) => y[1] - x[1]).slice(0, PAIRED * 3)
    .flatMap(([o, close]): Pair[] => {
      const { id: _, ...m } = alike.beside(things[at], ids[o]), p = { ...m, a: things[at], b: things[o], close };
      // It has come to be alike in words since.
      return m.score >= NEAR ? (worded.set(pair(ids[at], ids[o]), p), []) : [{ ...p, meant: true }];
    }).sort((x, y) => nearness(y) - nearness(x)).slice(0, PAIRED);

  const since = was && of.length > short ? yield* changes(alike, of, was) : null;
  if (since === null || since.moved > MOVED * alike.ids.length) {
    const by: [number, number][][] = ids.map(() => []);
    // Each is held beside those before it only, and both are told.
    for (const [at, t] of things.entries()) {
      for (const m of alike.like(t, NEAR, at)) worded.set(pair(t.id, m.id), two(at, m));
      yield;
      near.beside(at, MEANT, at).forEach(([o, close]) => (by[at].push([o, close]), by[o].push([at, close])));
      yield;
    }
    for (const at of ids.keys()) if (by[at].length > 0) nearest.set(ids[at], best(at, by[at])), yield;
    return { alike, held: new Map(ids.map((id) => [id, alike.weights(id)])), of, worded, nearest, moved: 0 };
  }

  const { fresh, stays } = since, last = new Map<string, Weights>(), redo = new Set<number>(), both = (p: Pair): void => { if ((p.close ?? 0) >= MEANT) redo.add(place.get(p.a.id)!), redo.add(place.get(p.b.id)!); };
  // What a word counts for has moved a little, so two that stay are weighed anew. Each pair is found by its words or else by its meaning, and one that goes from the one to the other is looked for anew.
  const again = (p: Pair): Pair => ({ ...p, score: alike.between(p.a, p.b) });
  for (const [key, p] of was!.worded) {
    if (!stays(p.a.id) || !stays(p.b.id)) continue;
    const { meant: _, ...now } = again(p);
    if (now.score >= (now.files.length > 0 ? FILED : NEAR)) worded.set(key, meantBy(now)); else both(p);
    yield;
  }
  for (const some of was!.nearest.values()) {
    for (const p of some) if (stays(p.a.id) && stays(p.b.id)) { const { meant: _, ...now } = again(p); if (now.score >= NEAR) worded.set(pair(p.a.id, p.b.id), now), both(p); }
    yield;
  }
  for (const [at, id] of ids.entries()) {
    const then = stays(id) ? was!.held.get(id)! : null, still = then !== null && alike.drift(id, then) <= DRIFT;
    last.set(id, still ? then : alike.weights(id));
    if (!still) for (const m of alike.like(things[at], NEAR, ids.length)) { const key = pair(id, m.id); if (!worded.has(key)) { const p = two(at, m); worded.set(key, p), both(p); } }
    yield;
  }
  for (const at of fresh) {
    // One that came near may take the place of another there.
    redo.add(at), near.beside(at, MEANT).forEach(([o]) => redo.add(o));
    yield;
  }
  // Nor may one that was near and went away, or means something else now, keep its place there.
  for (const [at, n] of was!.of.entries()) {
    const id = was!.alike.ids[at];
    if (n === null || stays(id) || of[place.get(id) ?? -1] === n) continue;
    near.beside(n, MEANT).forEach(([o]) => redo.add(o));
    yield;
  }
  for (const [id, some] of was!.nearest) {
    const at = place.get(id);
    if (at === undefined || redo.has(at)) continue;
    if (some.some((p) => !stays(p.a.id) || !stays(p.b.id))) redo.add(at); else nearest.set(id, some.map(again));
    yield;
  }
  for (const at of redo) nearest.set(ids[at], best(at, near.beside(at, MEANT))), yield;
  return { alike, held: last, of, worded, nearest, moved: since.moved };
}

/** What is new or not the same since: which of the first items, whether one of them stayed as it was, and how many of all changed. */
function* changes(alike: Alike, of: readonly (Numbers | null)[], was: Every): Generator<void, Readonly<{ fresh: readonly number[]; stays: (id: string) => boolean; moved: number }>> {
  const before = new Map(was.of.map((n, at) => [was.alike.ids[at], n])), same = alike.readAs(was.alike), stay = new Set<string>(), fresh: number[] = [];
  for (const [at, n] of of.entries()) {
    const id = alike.ids[at];
    if (before.get(id) === n && before.has(id) && alike.things.get(id) === was.alike.things.get(id) && same(id)) stay.add(id); else fresh.push(at);
    yield;
  }
  let moved = was.moved;
  for (const [id, t] of alike.things) if (was.alike.things.get(id) !== t) moved++;
  for (const id of was.alike.ids) if (!alike.things.has(id)) moved++;
  return { fresh, stays: (id) => stay.has(id), moved: Math.max(moved, was.moved + fresh.length) };
}
