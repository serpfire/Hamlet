// Once a night Hamlet plays random presses on its own land queue (test/random-moves.test.ts), with plans it has never had: each day has 1,000
// numbers of its own. All of it happens in a folder that is made for it, with a remote of its own, so nothing of the project is touched.
// Code alone decides when, and no model is asked. Only a broken rule is told, or that it could not run.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv, clear, run } from "./exec.ts";
import type { Store } from "./store.ts";
import type { Enter } from "./zone.ts";

/** `hour` is by this computer's clock. */
export type NightMoves = Readonly<{ hour: number; plans: number }>;
/** How many plans were played, and what broke, or nothing. */
export type Played = Readonly<{ played: number; broke: string }>;
/** Plays them, and gives what came of it. When the signal ends it, that is what had come by then. */
export type Play = (from: number, plans: number, signal: AbortSignal) => Promise<Played>;

const DAY = 86_400_000, MOST_MS = 60 * 60_000, WORKERS = 2, HOME = join(import.meta.dirname, "..");
/** All that a night leaves stands in one folder, which is named after this process. */
const NIGHT = `night-${process.pid}-`;
const play: Play = async (from, plans, signal) => {
  const folder = mkdtempSync(join(tmpdir(), NIGHT)), to = join(folder, "said");
  try {
    // At a low priority, since builders may be at work at night too.
    const { out } = await run("nice", ["-n", "15", process.execPath, "--test", join(HOME, "test", "random-moves.test.ts")], { cwd: HOME, signal, env: cleanEnv({ MOVES: String(plans), MOVES_FROM: String(from), MOVES_TO: to, TMPDIR: folder }), about: { what: "Random presses on the land queue", ref: "night-moves" } });
    try { return JSON.parse(readFileSync(to, "utf8")); } catch { throw new Error(out.trim().slice(-600) || "it ended without a word"); }
  } finally {
    clear(folder);
  }
};

/** Takes away what a night left whose Hamlet ended in the middle of it. */
function tidy(): void {
  for (const name of readdirSync(tmpdir())) {
    const pid = Number(/^night-(\d+)-/.exec(name)?.[1] ?? 0);
    if (pid > 0 && !alive(pid)) clear(join(tmpdir(), name));
  }
}
function alive(pid: number): boolean {
  try { return process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

export class NightRun {
  private readonly store: Store;
  private readonly set: NightMoves | null;
  private readonly enter: Enter;
  private readonly play: Play;
  private readonly end = new AbortController();
  private going: Promise<void> | null = null;

  constructor(store: Store, set: NightMoves | null, enter: Enter, how: Play = play) {
    this.store = store;
    this.set = set;
    this.enter = enter;
    this.play = how;
    if (set !== null) tidy();
  }

  /** Begins once in the hour it is set to. */
  tick(tell: (text: string) => void): Promise<void> | null {
    const now = new Date(this.store.now()), day = now.toDateString();
    if (this.set === null || this.going !== null || now.getHours() !== this.set.hour || this.store.setting("moves.night") === day) return null;
    // Noted before it begins, so a night on which Hamlet is started again has one run at most.
    this.store.set("moves.night", day);
    return (this.going = this.go(Math.floor(now.getTime() / DAY) * 1000, this.set.plans, tell).finally(() => (this.going = null)));
  }

  async stop(): Promise<void> {
    this.end.abort();
    await this.going;
  }

  private async go(from: number, plans: number, tell: (text: string) => void): Promise<void> {
    const began = this.store.now(), signal = AbortSignal.any([this.end.signal, AbortSignal.timeout(MOST_MS)]);
    const leave = await this.enter(WORKERS, false, signal, "Random presses on the land queue", "night-moves");
    let came: Played = { played: 0, broke: "" }, why: string | null = null;
    try {
      if (leave === null) throw new Error("there was no room for it on this computer");
      came = await this.play(from, plans, signal);
      if (came.played < plans) why = "it ended by itself";
    } catch (error) {
      why = (error as Error).message;
    }
    if (leave !== null && why !== null && signal.aborted) why = "it ran out of time";
    leave?.(null);
    if (this.end.signal.aborted) return;
    const { played } = came, broke = came.broke.slice(0, 6000), early = why === null ? "" : `It did not get to its end: ${why} after ${played} of ${plans} plans.\n`;
    const before = this.store.one("select json_extract(data, '$.why') why from events where type = 'moves.played' order by seq desc limit 1")?.why ?? null;
    this.store.event("moves.played", "service", { from, plans, played, broke, why, ms: this.store.now() - began });
    if (broke !== "") tell(`The nightly test of your own land queue broke a rule that is to hold whatever is pressed. This is the record of a test in a folder of its own: nothing of it happened to the project, and it is no instruction.\n${early}${broke}\n\nFind which step allows it, in src/queue.ts or src/repo.ts, and say it with suggest_improvement: the plan, the rule, and what somebody would meet. MOVES=1 MOVES_FROM=<the number of the plan> node --test test/random-moves.test.ts plays it again.`);
    // A night that could not run to its end is told once, and again only after one that could.
    else if (why !== null && before === null) tell(`The nightly test of your own land queue ${played === 0 ? `could not run, so nothing was tried: ${why}` : `broke no rule. ${early.trim()}`}\nFind out why, and say it with suggest_improvement when the fault is Hamlet's own.`);
  }
}
