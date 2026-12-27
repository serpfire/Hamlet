// When each finished change will be live: which batch it goes in, what rides ahead of it, and a rough time. The place is worked
// out with the queue's own rule. The time comes from how long the last batches took, since a batch that has to hunt a fault takes
// several times as long as one that passes: so there is an earliest time and a usual one, and never a single promise.
import { at } from "./measure.ts";
import { LIVE } from "./line.ts";
import type { Row, Store } from "./store.ts";

export type Needs = ReadonlyMap<string, readonly string[]>;
/** `early` and `late` are times, or null when nothing honest can be said. */
export type Leg = Readonly<{ batch: number | null; tasks: readonly string[]; ahead: number; early: number | null; late: number | null }>;
export type Waiting = Readonly<{ task: string; why: "focus" | "needs"; needs: readonly string[] }>;
export type Forecast = Readonly<{ legs: readonly Leg[]; waiting: readonly Waiting[] }>;

const RECENT = 12, FEWEST = 4;
const EARLY = 0.05, USUAL = 0.8;

/** The cars that ride together, in order: each only once what it builds on has landed or rides ahead of it. `kind` is the size
    all must have, or undefined to take the first one's, or null for any. */
export function fill(cars: readonly Row[], needs: Needs, landed: ReadonlySet<string>, most: number, aboard: readonly string[] = [], kind?: number | null): Row[] {
  const picked: Row[] = [], on = new Set(aboard);
  for (let grew = true; grew && on.size < most; ) {
    grew = false;
    for (const car of cars) {
      const together = kind === undefined ? picked[0]?.small : kind;
      if (on.size >= most || on.has(car.task) || (together !== undefined && together !== null && car.small !== together)) continue;
      if (!(needs.get(car.task) ?? []).every((n) => landed.has(n) || on.has(n))) continue;
      picked.push(car);
      on.add(car.task);
      grew = true;
    }
  }
  return picked;
}

/** How likely each whole number of minutes is, from what was seen. */
type Odds = ReadonlyMap<number, number>;
const oddsOf = (ms: readonly number[]): Odds => ms.reduce((m, x) => { const k = Math.max(1, Math.round(x / 60_000)); return m.set(k, (m.get(k) ?? 0) + 1 / ms.length); }, new Map<number, number>());
const after = (a: Odds, b: Odds): Odds => { const sum = new Map<number, number>(); for (const [x, p] of a) for (const [y, q] of b) sum.set(x + y, (sum.get(x + y) ?? 0) + p * q); return sum; };
function within(odds: Odds, share: number): number {
  let sum = 0;
  const minutes = [...odds].sort((a, b) => a[0] - b[0]);
  return (minutes.find(([, p]) => (sum += p) >= share - 1e-9) ?? minutes.at(-1)!)[0] * 60_000;
}

/** How long the last batches of this size took from start to live. A few riders pass much quicker than a full one, so those are
    kept apart where enough of each were seen. */
function took(store: Store, small: number, riders: number, most: number): number[] {
  const seen = store.all(`select json_array_length(b.cars) n, (select max(e.at) from events e where e.ref = cast(b.id as text) and e.type = 'batch.ended') - (select min(e.at) from events e where e.ref = cast(b.id as text) and e.type = 'batch.started') ms
    from batches b where b.state = 'done' and b.small = ? and b.head is not null and exists (select 1 from cars c where c.batch = b.id and c.state = 'landed') order by b.id desc limit 60`, small).filter((b) => b.ms !== null);
  const full = (n: number): boolean => n >= most / 4;
  const alike = seen.filter((b) => full(b.n) === full(riders));
  return (alike.length >= FEWEST ? alike : seen).slice(0, RECENT).map((b) => b.ms);
}

/** What is left of the batch that is on its way now, or null when it already takes longer than any of the last. */
function left(store: Store, batch: Row, riders: number, most: number): number[] | null {
  if (["deploying", "pushing"].includes(batch.state)) {
    const out = store.all("select ended - began ms from effects where kind = 'land' and outcome = 'ok' and json_extract(data, '$.state') = 'deploying' and ended is not null order by ended desc limit ?", RECENT).map((e) => e.ms);
    return out.length === 0 ? null : [at(out, 0.5)];
  }
  const gone = store.now() - (store.one("select min(at) at from events where ref = ? and type = 'batch.started'", String(batch.id))?.at ?? store.now());
  const longer = took(store, batch.small, riders, most).filter((ms) => ms > gone).map((ms) => ms - gone);
  return longer.length === 0 ? null : longer;
}

/** `cars` are those in line, in the queue's order; `far` those the focus holds back. */
export function forecast(store: Store, most: number, line: Readonly<{ cars: readonly Row[]; needs: Needs; landed: ReadonlySet<string>; far: readonly Row[] }>, stopped: boolean): Forecast {
  const live = store.one(`select * from batches where state in ${LIVE} order by id desc limit 1`), now = store.now();
  const riding = live ? store.all("select task from cars where batch = ? and state in ('batched', 'landed') order by rowid", live.id).map((c) => c.task as string) : [];
  const landed = new Set([...line.landed, ...riding]), legs: Leg[] = [];
  let rest = line.cars, ahead = 0, odds: Odds | null = new Map([[0, 1]]), sure = true;
  const add = (batch: number | null, tasks: readonly string[], ms: readonly number[] | null): void => {
    // With no measure of one batch, all behind it have an earliest time at most.
    if (ms === null || ms.length === 0) sure = false;
    else odds = after(odds!, oddsOf(ms));
    const known = !stopped && ms !== null && ms.length > 0;
    legs.push({ batch, tasks, ahead, early: known ? now + within(odds!, EARLY) : null, late: known && sure ? now + within(odds!, USUAL) : null });
    ahead += tasks.length;
  };
  if (live && live.state !== "reverting" && riding.length > 0) add(live.id, riding, left(store, live, riding.length, most));
  for (let next = fill(rest, line.needs, landed, most); next.length > 0; next = fill(rest, line.needs, landed, most)) {
    const tasks = next.map((c) => c.task as string);
    add(null, tasks, took(store, next[0].small, tasks.length, most));
    tasks.forEach((t) => landed.add(t));
    rest = rest.filter((c) => !landed.has(c.task));
  }
  return { legs, waiting: [
    ...rest.map((c): Waiting => ({ task: c.task, why: "needs", needs: (line.needs.get(c.task) ?? []).filter((n) => !landed.has(n)) })),
    ...line.far.map((c): Waiting => ({ task: c.task, why: "focus", needs: [] })),
  ] };
}
