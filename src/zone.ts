// The happy zone: the load this machine can carry while tests still finish on time. Tests that start together each see a
// quiet machine, so what was just started is counted before the load shows it. What is landing goes first.
import { availableParallelism, loadavg } from "node:os";
import { freeShare } from "./machine.ts";

/** `cool` is the load a core that is left free below the line, by all but landing. Twice as much while landing is tested. */
export type Limits = Readonly<{ loadPerCore: number; freeMemory: number; cool: number; testWidth: number; landWait: number; widthEnv: string | null }>;
export type Reading = Readonly<{ one: number; five: number; cores: number; freeMemory: number }>;
/** Ends a run. `spoiled` when the machine and not the code upset it, null when it was stopped and says nothing. */
export type Leave = (spoiled: boolean | null) => void;
/** Whether a run is for what lands. "landed" is a later check of what is in main already: it lets what still waits to land go
    first, for `landWait` minutes at most, and is one of them after that. */
export type Landing = boolean | "landed";
/** Room for a run of `width` workers. Null when `signal` ended the wait. `what` names the run in what is recorded of it, and `who` the folder it runs in. */
export type Enter = (width: number, landing: Landing, signal: AbortSignal, what?: string, who?: string) => Promise<Leave | null>;
/** A run that goes on or waits, and since when. */
export type Seat = Readonly<{ what: string; who: string; at: number; waiting: boolean }>;

const MINUTE = 60_000;
/** How long small checks may go ahead of a wide one that is first in line. After that the room that comes free is kept for it.
    What lands counts from when it came. A builder's counts from when it became first, since it may have stood in line for longer than this. */
const PASS = 3 * MINUTE;
/** The suite a command runs a half of, or null. Its halves are one command but for this option. */
const halfOf = (command: string): string | null => (/--half=\d+/.test(command) ? command.replace(/--half=\d+/, "--half") : null);
type Run = { readonly width: number; readonly landing: Landing; readonly at: number; readonly what: string; readonly who: string };
type Waiter = Run & { readonly go: (leave: Leave | null) => void };

export const readNow = async (): Promise<Reading> => {
  const [one, five] = loadavg();
  return { one, five, cores: availableParallelism(), freeMemory: await freeShare() };
};

/** Why a run of `width` more workers would take the machine out of the zone, or null. `coming` is load that does not show yet. */
export function outside(now: Reading, limits: Limits, width: number, coming: number, landing: boolean, tested: boolean): string | null {
  const line = (limits.loadPerCore - (landing ? 0 : limits.cool * (tested ? 2 : 1))) * now.cores;
  if (now.freeMemory < limits.freeMemory) return `${Math.round(now.freeMemory * 100)}% of memory is free, and the line is ${Math.round(limits.freeMemory * 100)}%`;
  if (now.five > line) return `load is ${now.five.toFixed(0)}, and the line is ${line.toFixed(0)}`;
  if (now.one + coming + width > line) return `load is ${(now.one + coming).toFixed(0)} with what just started, and ${width} more would pass the line of ${line.toFixed(0)}`;
  return null;
}

export class Zone {
  private readonly limits: Limits;
  private readonly read: () => Promise<Reading>;
  private readonly note: (type: string, data: object) => void;
  private readonly now: () => number;
  private readonly running = new Set<Run>();
  private waiters: readonly Waiter[] = [];
  private looking = false;
  private why: string | null = null;
  /** When each waiter was first in line for the first time. What lands and steps ahead of it does not begin that anew: with a landing
      every few minutes a wide one would never get its turn. */
  private readonly firstAt = new WeakMap<Waiter, number>();
  /** The load a core that is the edge of the zone. It moves with what is measured. */
  line: number;

  constructor(limits: Limits, note: (type: string, data: object) => void, read: () => Promise<Reading> = readNow, now: () => number = Date.now) {
    this.limits = limits;
    this.line = limits.loadPerCore;
    this.note = note;
    this.read = read;
    this.now = now;
  }

  private edge(): Limits {
    return { ...this.limits, loadPerCore: this.line };
  }

  /** How many test runs go on, and how many wait. */
  get counts(): Readonly<{ running: number; waiting: number }> {
    return { running: this.running.size, waiting: this.waiters.length };
  }

  /** Whether something that lands is being tested, or waits to be. */
  get landing(): boolean {
    return [...this.running, ...this.waiters].some((r) => Boolean(r.landing));
  }

  /** The test runs that wait for room, and why. */
  waiting(): Readonly<{ runs: number; why: string }> | null {
    return this.waiters.length === 0 || this.why === null ? null : { runs: this.waiters.length, why: this.why };
  }

  /** Every run that goes on or waits. */
  seats(): Seat[] {
    const seat = (waiting: boolean) => ({ what, who, at }: Run): Seat => ({ what, who, at, waiting });
    return [...[...this.running].map(seat(false)), ...this.waiters.map(seat(true))];
  }

  /** Why no new task starts now, or null. */
  async crowded(): Promise<string | null> {
    const why = outside(await this.read(), this.edge(), 0, this.coming(), false, this.landing);
    return why === null ? null : `this machine is at the edge of its happy zone${this.landing ? " while changes are tested to land" : ""}: ${why}`;
  }

  readonly enter: Enter = (width, landing, signal, what = "", who = "") => new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const waiter: Waiter = { width, landing, what, who, at: this.now(), go: (leave) => (signal.removeEventListener("abort", gone), resolve(leave)) };
    const gone = (): void => {
      this.waiters = this.waiters.filter((w) => w !== waiter);
      waiter.go(null);
    };
    signal.addEventListener("abort", gone, { once: true });
    this.waiters = [...this.waiters, waiter];
    void this.look();
  });

  /** What lands goes ahead of a later check of what has landed, and both ahead of the rest, each in the order it came. */
  private place(w: Waiter): number {
    if (w.landing === "landed") return this.now() - w.at >= this.limits.landWait * MINUTE ? 0 : 1;
    return w.landing ? 0 : 2;
  }

  /** Whether another half of the same suite goes on for the same code. Then this one goes in only where it fits, however long it has
      waited: two halves past the line would be more workers than the one suite was. That run ends within `checkMinutes`, and this one is next. */
  private halved(w: Waiter): boolean {
    const suite = halfOf(w.what);
    return suite !== null && [...this.running].some((r) => r.who === w.who && halfOf(r.what) === suite);
  }

  /** Whether it has waited so long that it goes in past the line. A later check gave way for as long again, so it waits twice as long. */
  private late(w: Waiter): boolean {
    return Boolean(w.landing) && this.now() - w.at >= this.limits.landWait * MINUTE * (w.landing === "landed" ? 2 : 1);
  }

  /** A check that needs at most half of what the first in line does, and fits under its own line now. One of what waits to land may pass
      whoever is first. A builder's may pass a builder's, and only while nothing that lands waits: room that comes free is for that. */
  private small(now: Reading, first: Waiter): Waiter | undefined {
    const lands = this.waiters.some((w) => Boolean(w.landing));
    return this.waiters.find((w) => w !== first && (w.landing === true || (w.landing === false && !lands)) && w.width * 2 <= first.width
      && outside(now, this.edge(), w.width, this.coming(), Boolean(w.landing), this.landing) === null);
  }

  /** How long this one has kept small ones from being held up by it. */
  private held(first: Waiter): number {
    if (!this.firstAt.has(first)) this.firstAt.set(first, this.now());
    return this.now() - (first.landing ? first.at : this.firstAt.get(first)!);
  }

  /** Lets in whoever is first, for as long as they fit. While a wide one waits for room, a small one that fits goes ahead of it. Called when a run comes or ends, and every few seconds. */
  async look(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      while (this.waiters.length > 0) {
        // A reading that fails holds nothing back: a machine that cannot be measured must still work.
        const now = await this.read().catch((error: Error) => (this.note("zone.unread", { why: error.message }), null));
        // Placed at each look, since a later check moves up once it has waited long enough.
        this.waiters = [...this.waiters].sort((a, b) => this.place(a) - this.place(b) || a.at - b.at);
        const widthFor = (w: Waiter): number => (now ? Math.min(w.width, Math.max(1, Math.floor(now.cores / 2))) : w.width);
        const tight = (w: Waiter): string | null => now && outside(now, this.edge(), widthFor(w), this.coming(), Boolean(w.landing), this.landing);
        // A half that is late and may not pass the line holds up nobody behind it: with one suite they would have had their turn by now.
        const first = this.waiters.find((w) => !this.late(w) || !this.halved(w) || tight(w) === null) ?? this.waiters[0];
        if (!first) return;
        const width = widthFor(first), why = tight(first), waited = this.now() - first.at, late = this.late(first) && !this.halved(first);
        if (why && !late) {
          const small = now && this.held(first) < PASS ? this.small(now, first) : undefined;
          if (small === undefined) return void (this.why = why);
          this.note("zone.passed", { what: small.what.slice(0, 200), width: small.width, landing: small.landing, waited: this.now() - small.at, ahead: first.what.slice(0, 200) });
          this.begin(small, small.width, this.now() - small.at);
          continue;
        }
        if (why || waited > MINUTE) this.note("zone.entered", { what: first.what.slice(0, 200), width, landing: first.landing, waited, ...(why ? { though: why } : {}) });
        this.begin(first, width, waited);
      }
    } finally {
      this.looking = false;
    }
  }

  private begin(next: Waiter, width: number, waited: number): void {
    const run: Run = { width, landing: next.landing, what: next.what, who: next.who, at: this.now() };
    this.running.add(run);
    this.waiters = this.waiters.filter((w) => w !== next);
    this.why = null;
    next.go((spoiled) => (this.running.delete(run), this.record(run, waited, spoiled), void this.look()));
  }

  /** A run of a minute or more, as pace.ts reads it to find where the line belongs. A shorter one says little about load. */
  private record(run: Run, waited: number, spoiled: boolean | null): void {
    const ms = this.now() - run.at;
    if (spoiled !== null && ms >= MINUTE) this.note("zone.ran", { what: run.what.slice(0, 200), width: run.width, landing: run.landing, waited, ms, spoiled });
  }

  /** Load that will come from runs that began a moment ago. The one-minute load shows it bit by bit, at this rate. */
  private coming(): number {
    return [...this.running].reduce((sum, r) => sum + r.width * Math.exp(-(this.now() - r.at) / MINUTE), 0);
  }
}

/** How many workers a test command starts: what it says itself, two for each test file it names, or the project's usual. */
export function widthOf(command: string, limits: Limits): number {
  if (/\bnode --check\b/.test(command)) return 1;
  const said = new RegExp(`(?:--maxWorkers[= ]${limits.widthEnv ? `|\\b${limits.widthEnv}=` : ""})(\\d+)`).exec(command);
  if (said) return Math.max(1, Number(said[1]));
  const files = command.split(/\s+/).filter((w, i, all) => /\.test\.[cm]?[jt]sx?$/.test(w) && !w.includes("*") && all[i - 1] !== "--exclude").length;
  return files > 0 ? Math.min(files * 2, limits.testWidth) : limits.testWidth;
}
