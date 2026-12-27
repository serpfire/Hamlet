/** A time limit that can stand still. `signal` ends when the time is used up. It stands still for `most` in all, and goes on
    after that whatever still holds it, so what waits for ever ends too. */
export class Clock {
  private readonly end = new AbortController();
  private readonly most: number;
  private left: number;
  private stood = 0;
  private from = 0;
  private holds = 0;
  private over = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(ms: number, most = Infinity) {
    this.left = ms;
    this.most = most;
    this.go();
  }

  get signal(): AbortSignal {
    return this.end.signal;
  }

  /** Whether it has stood still for as long as it may. */
  get spent(): boolean {
    return this.stood >= this.most;
  }

  /** How long it has stood still so far. */
  get waited(): number {
    return this.holds > 0 && !this.over && !this.spent ? this.stood + Date.now() - this.from : this.stood;
  }

  private go(): void {
    this.from = Date.now();
    this.timer = setTimeout(() => this.end.abort(), this.left);
  }

  private still(): void {
    clearTimeout(this.timer);
    this.left = Math.max(0, this.left - (Date.now() - this.from));
    this.from = Date.now();
    if (this.most !== Infinity) this.timer = setTimeout(() => ((this.stood = this.most), this.go()), this.most - this.stood);
  }

  /** Stands still until every hold is let go. */
  hold(): () => void {
    if (this.holds++ === 0 && !this.over && !this.spent) this.still();
    return () => {
      if (--this.holds > 0 || this.over || this.spent) return;
      clearTimeout(this.timer);
      this.stood += Date.now() - this.from;
      this.go();
    };
  }

  /** What it timed has ended. */
  stop(): void {
    this.over = true;
    clearTimeout(this.timer);
  }
}

const clocks = new WeakMap<AbortSignal, Clock>();

/** Work that is given `signal` is timed by `clock`, which stands still while that work waits for room on the machine. */
export const timedBy = (signal: AbortSignal, clock: Clock): AbortSignal => (clocks.set(signal, clock), signal);

/** Waits for room with the clock of `signal`, if it has one, standing still. */
export async function waiting<T>(signal: AbortSignal, room: () => Promise<T>): Promise<T> {
  const goOn = clocks.get(signal)?.hold();
  try {
    return await room();
  } finally {
    goOn?.();
  }
}
