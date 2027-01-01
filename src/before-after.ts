// The judgement of a change to Hamlet itself. Tasks cannot be split for one, as they are for a lesson (lesson-test.ts), so the tasks
// before it went live stand against the ones after. Meanwhile the work changes and other changes go live, and a measure moves by
// itself: on made-up logs whose numbers drift, luck alone as the bar called 24 to 47 of 100 changes that did nothing better or worse.
// So a change must also have moved its measure further than the measure moves on other dates of the same log. No clock is read here.
import { COUNTED, PIECE, TIMED } from "./learn.ts";
import { LOOKS, needed, verdict, type Verdict } from "./luck.ts";
import { BY_TYPE, type Reader } from "./store.ts";

/** Other dates a measure is looked at on, and as how many of them USUAL counts. The first dates of a log share nearly all their tasks, so they say little yet. */
const MOST = 200, DATES = 40;
/** How far a measure that drifts a little moves by itself, as `moved` counts it. By simulation the middle one of logs like Hamlet's. */
const USUAL = 0.18;
/** How many times its usual move a change has to show. By simulation this calls 1 to 11 of 100 changes that did nothing better or worse, and about 15 where the log is short and its numbers drift a lot. */
const BEYOND = 2.2;
/** Tasks before a change that are read: its own, and those that the other dates need. */
export const FAR = 2 * LOOKS.at(-1)! + MOST * PIECE;

const total = (list: readonly number[]): number => list.reduce((n, x) => n + x, 0);
/** How far a sum went from one side to the other, from -1, all gone, to 1. Half as much and twice as much are as far. */
const moved = (was: readonly number[], now: readonly number[]): number => (total(now) - total(was)) / Math.max(1, total(now) + total(was));

/** How far a measure usually goes by itself, from as many tasks to as many, by the dates before a change. Later dates are left out, so that a verdict never changes once it is there. The tasks right before it are in: a trouble that came by itself can go by itself. */
function drift(was: readonly number[], size: number): number {
  const far: number[] = [];
  for (let at = was.length - size; at >= size && far.length < MOST; at -= 1) far.push(moved(was.slice(at - size, at), was.slice(at, at + size)));
  return Math.sqrt((DATES * USUAL ** 2 + total(far.map((m) => m * m))) / (DATES + far.length));
}

export type Judged = Readonly<{ state: Verdict; before: number; after: number; /** The smallest fall that would most likely have been seen, as a share of what was there before: 1 when none would. */ least: number }>;

/** What a change did by so many tasks on each side. `was` goes back as far as there is a log, since that shows how much the measure moves by itself. Both are in pieces of PIECE tasks. */
export function judge(was: readonly number[], now: readonly number[], each: number): Judged {
  const size = each / PIECE, a = was.slice(-size), b = now.slice(0, size), alone = drift(was, size), state = verdict(a, b);
  return { state: Math.abs(moved(a, b)) > BEYOND * alone ? state : "unsure", before: total(a), after: total(b), least: needed(a, b, BEYOND, alone) };
}

type Counted = Readonly<{ at: readonly number[]; n: readonly number[]; key: "seq" | "at" }>;
type Done = Readonly<{ seq: number; at: number; ref: string }>;
/** The place of the first one above `x` in a list that goes up. */
function above(list: readonly number[], x: number): number {
  let low = 0, high = list.length;
  while (low < high) { const mid = (low + high) >> 1; if (list[mid] <= x) low = mid + 1; else high = mid; }
  return low;
}

/** What each measure counted, and every task that finished. Read once, and again when another task has finished, since a page asks about hundreds of changes at a time. */
export class Counts {
  private readonly store: Reader;
  private dones: readonly Done[] = [];
  private times: readonly number[] = [];
  private last = 0;
  private readonly read = new Map<string, Counted>();

  constructor(store: Reader) {
    this.store = store;
  }

  /** The event that the newest finished task wrote. */
  newest(): number {
    const last = this.store.one(`select coalesce(max(seq), 0) s from events where ${BY_TYPE} and type = 'task.done'`)!.s;
    if (last !== this.last) {
      this.last = last;
      this.read.clear();
      this.dones = this.store.all(`select seq, at, ref from events where ${BY_TYPE} and type = 'task.done' order by seq`) as Done[];
      this.times = this.dones.map((d) => d.at);
    }
    return last;
  }

  /** How many tasks had finished before a time, or have in all. A comparison is cut there. */
  finished(before = Infinity): number {
    this.newest();
    return above(this.times, before - 1);
  }

  /** The tasks up to a cut and after it, as many as asked for or as there are. */
  tasks(at: number, before: number, after: number): Readonly<{ was: readonly Done[]; now: readonly Done[] }> {
    this.newest();
    return { was: this.dones.slice(Math.max(0, at - before), at), now: this.dones.slice(at, at + after) };
  }

  /** What some measures came to together, in pieces of PIECE tasks, up to a cut and after it. A piece that is not full is left out. */
  around(measures: readonly string[], at: number, before: number, after: number): Readonly<{ was: number[]; now: number[] }> {
    this.newest();
    const back = Math.floor(Math.min(at, before) / PIECE), on = Math.floor(Math.min(this.dones.length - at, after) / PIECE), start = at - back * PIECE;
    const edges = Array.from({ length: back + on }, (_, i) => this.dones[start + (i + 1) * PIECE - 1]), pieces = edges.map(() => 0);
    if (edges.length > 0) for (const measure of measures) {
      const { at: when, n, key } = this.of(measure), end = edges.at(-1)![key];
      let piece = 0;
      for (let i = above(when, start === 0 ? 0 : this.dones[start - 1][key]); i < when.length && when[i] <= end; i += 1) {
        while (when[i] > edges[piece][key]) piece += 1;
        pieces[piece] += n[i];
      }
    }
    return { was: pieces.slice(0, back), now: pieces.slice(back) };
  }

  private of(measure: string): Counted {
    const kept = this.read.get(measure);
    if (kept) return kept;
    const counted = COUNTED.find(([name]) => name === measure), timed = TIMED.find(([name]) => name === measure);
    const rows = counted ? this.store.all(`select seq at, 1 n from events where ${counted[2]} order by seq`) : this.store.all(`select ended at, (ended - began) / 60000.0 n from effects where ended is not null and began is not null and ${timed![2]} order by ended`);
    const found: Counted = { at: rows.map((r) => r.at), n: rows.map((r) => r.n), key: counted ? "seq" : "at" };
    this.read.set(measure, found);
    return found;
  }
}
