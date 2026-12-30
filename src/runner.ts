// The runner: carries out effects through the ports and reports back. It holds no state a restart would miss.
import { setTimeout } from "node:timers/promises";
import { Clock, timedBy } from "./clock.ts";
import type { CheckResult, Engine, Ports, ReviewResult, TurnResult } from "./engine.ts";
import type { Row } from "./store.ts";

const LAND_MS = 6 * 3_600_000;
/** How long a step may wait for room on the machine in all, in lengths of its own time. */
const WAITS = 4;
const LATE = "it ran out of time";
/** How long Hamlet waits before it does a failed step of its own once more: a lock or a network that is gone for a moment is back by then. */
const AGAIN_MS = 20_000;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A step that this computer refuses, whatever the work holds. */
class ByComputer extends Error {}

export class Runner {
  private readonly engine: Engine;
  private readonly ports: Ports;
  private readonly live = new Map<string, Promise<void>>();
  private readonly stop = new AbortController();
  private readonly stops = new Map<string, AbortController>();
  private fault: unknown = null;
  againMs = AGAIN_MS;
  /** Tries whether this computer can save work now, and says what refuses it. Set by the service. */
  trial: () => Promise<string | null> = async () => null;

  /** Other kinds of effect, such as the land queue's: each carries its effect out and records the result itself. */
  private readonly others: Readonly<Record<string, (effect: Row, signal: AbortSignal) => Promise<void>>>;
  private waiter: (() => void) | null = null;

  constructor(engine: Engine, ports: Ports, others: Readonly<Record<string, (effect: Row, signal: AbortSignal) => Promise<void>>> = {}) {
    this.engine = engine;
    this.ports = ports;
    this.others = others;
    engine.reviews = ports.review !== undefined;
    engine.onStop = (key) => this.stops.get(key)?.abort(new Error("stopped"));
  }

  /** Starts every effect that is waiting. The engine's own limits decide how many there are. */
  private pump(): void {
    for (let effect = this.engine.claim(); effect !== undefined; effect = this.engine.claim()) {
      const { key } = effect;
      const work = this.carryOut(effect).catch((error: unknown) => void (this.fault ??= error)).finally(() => {
        // One that was put down may have been begun again before it had quite ended.
        if (this.live.get(key) === work) (this.live.delete(key), this.stops.delete(key));
      });
      this.live.set(key, work);
    }
  }

  private async carryOut(effect: Row): Promise<void> {
    const own = new AbortController();
    this.stops.set(effect.key, own);
    // An agent's turn has its limit. A batch is many checks and deploys, and a review many readers and proofs. A test the orchestrator started may wait long for room. Each of those has its own, so the whole only gets a far one.
    if (["land", "prove", "early", "review", "judge", "close", "unused", "red", "test", "look", "live"].includes(effect.kind)) return this.timed(effect, AbortSignal.any([this.stop.signal, own.signal, AbortSignal.timeout(LAND_MS)]), () => LATE);
    // The limit of a turn, and of a task's own checks, is on its own time.
    const ms = this.engine.rules.turnMs, clock = new Clock(ms, ms * WAITS);
    this.engine.clocks.set(effect.ref, clock);
    try {
      await this.timed(effect, timedBy(AbortSignal.any([this.stop.signal, own.signal, clock.signal]), clock), () => (clock.spent ? `${LATE}, after it had waited ${Math.round((ms * WAITS) / 60_000)} minutes for room on the machine` : LATE));
    } finally {
      // Kept, so the records can tell a step that waited from one that worked.
      const waited = clock.waited;
      clock.stop();
      if (waited >= 1000) this.engine.store.event("room.waited", effect.key, { ms: waited, ...(clock.signal.aborted ? { late: true } : {}) });
      if (this.engine.clocks.get(effect.ref) === clock) this.engine.clocks.delete(effect.ref);
    }
  }

  private async timed(effect: Row, signal: AbortSignal, late: () => string): Promise<void> {
    if (effect.kind === "check") {
      const task = this.engine.store.one("select t.id, t.checks from attempts a join tasks t on t.id = a.task where a.id = ?", effect.ref)!;
      const input = { key: effect.key, task: task.id, attempt: effect.ref, checks: JSON.parse(task.checks) };
      const result = await this.within<CheckResult>(signal, late, () => this.twice(effect.key, () => this.ports.check(input, signal), signal), (why, refused) => ({ ok: false, failures: [`the checks did not finish: ${why}`], ...(refused ? { refused: why } : {}) }));
      if (!this.stop.signal.aborted) this.engine.checked(effect.key, result);
      return;
    }
    const other = this.others[effect.kind];
    if (other) return other(effect, signal);
    if (effect.kind === "review") {
      const task = this.engine.store.one("select task from attempts where id = ?", effect.ref)!.task;
      const result = await this.within<ReviewResult>(signal, late, () => this.ports.review!({ key: effect.key, task, attempt: effect.ref }, signal), (why) => ({ reviewed: false, why }));
      if (!this.stop.signal.aborted) this.engine.reviewed(effect.key, result);
      return;
    }
    const input = this.engine.turnInput(effect);
    const result = await this.within<TurnResult>(signal, late, () => this.ports.turn(input, signal), (why) => ({ outcome: "error", summary: why }));
    if (!this.stop.signal.aborted) this.engine.turnEnded(effect.key, result);
  }

  /** A step of Hamlet's own that breaks is done once more before anyone hears of it. When it breaks again, a trial save tells whose it is: what the
      computer refuses to Hamlet's own file too is no builder's to mend, and all else may be, such as a file that nobody may read. */
  private async twice<T>(key: string, step: () => Promise<T>, signal: AbortSignal): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (signal.aborted) throw error;
      this.engine.store.event("step.again", key, { why: words(error).slice(0, 2000) });
      await setTimeout(this.againMs, undefined, { signal });
    }
    try {
      return await step();
    } catch (error) {
      throw signal.aborted || (await this.trial()) === null ? error : new ByComputer(words(error));
    }
  }

  /** A port that throws or overruns its time becomes a recorded failure, never a lost task. */
  private async within<T>(signal: AbortSignal, why: () => string, work: () => Promise<T>, failed: (why: string, refused: boolean) => T): Promise<T> {
    let onAbort = (): void => {};
    const late = new Promise<T>((resolve) => {
      onAbort = () => resolve(failed(why(), false));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([work(), late]);
    } catch (error) {
      return failed(words(error), error instanceof ByComputer);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** Runs until nothing is left that code can move on. */
  async untilIdle(): Promise<void> {
    for (;;) {
      if (this.fault) throw this.fault;
      this.pump();
      if (this.live.size === 0) return;
      await Promise.race(this.live.values());
    }
  }

  /** Runs until halted, woken by nudge() whenever a command may have left work. */
  async forever(): Promise<void> {
    while (!this.stop.signal.aborted) {
      if (this.fault) throw this.fault;
      this.pump();
      // A provider coming back from its limit is the one thing that moves on with the clock alone.
      const back = Math.min(...this.engine.limited().values());
      const timer = Number.isFinite(back) ? globalThis.setTimeout(() => this.wakeUp(), Math.min(Math.max(back - Date.now(), 1000), 2 ** 31 - 1)) : undefined;
      await Promise.race([new Promise<void>((resolve) => (this.waiter = resolve)), ...this.live.values()]);
      clearTimeout(timer);
    }
  }

  private wakeUp(): void {
    this.engine.store.tx(() => this.engine.schedule());
    this.nudge();
  }

  nudge(): void {
    this.waiter?.();
  }

  /** Stops at once, leaving unfinished effects for recover() to put back. What it gives is done when the last of what
      was going on has ended. */
  halt(): Promise<unknown> {
    this.stop.abort();
    this.nudge();
    return Promise.allSettled(this.live.values());
  }
}
