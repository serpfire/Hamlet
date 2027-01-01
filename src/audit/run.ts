// Runs the audit for the Numbers page beside Hamlet, as the same command anyone can type, so the page shows what the command prints
// and the service never waits for it. An answer goes up to a full hour and is kept until the next one.
import { join } from "node:path";
import { run, type Ran } from "../exec.ts";
import { UNREAD } from "./facts.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, KEPT = 50_000_000, LONGEST = 5 * 60_000;
/** Bugs that got past review: the task that brought each, among those that landed in this time. */
export type Escaped = Readonly<{ from: number; to: number; bugs: readonly string[] }>;
export type Said = Readonly<{ answer: object | null; /** A newer answer is being worked out. */ busy: boolean; wrong: string | null }>;

/** What an audit says of them, or null when it could not count any: the app's history was not there, or nothing was watched long enough. */
export function escapedIn(answer: any): Escaped | null {
  const quality = answer?.figures.find((f: { key: string }) => f.key === "quality");
  return !quality || quality.value === null ? null : { from: Date.parse(answer.from), to: Date.parse(answer.to), bugs: answer.bugs.map((b: { from: string }) => b.from) };
}

/** Whether an audit could not read the app's history. The next one may, while what was not watched long enough stays unknown. */
export const unreadIn = (answer: any): boolean => answer?.figures.some((f: { key: string; value: number | null; note?: string }) => f.key === "quality" && f.value === null && f.note === UNREAD) ?? false;

export class Audits {
  private readonly now: () => number;
  private readonly command: (from: number, to: number) => Promise<Pick<Ran, "code" | "out" | "stdout">>;
  private readonly kept = new Map<number, Readonly<{ to: number; answer: object | null; wrong: string | null }>>();
  private busy: Promise<void> | null = null;
  private readonly ended = new AbortController();

  constructor(settings: string, now: () => number, command?: Audits["command"]) {
    this.now = now;
    this.command = command ?? ((from, to) => run("nice", ["-n", "15", process.execPath, "--no-warnings", join(import.meta.dirname, "audit.ts"), settings, "--json", "--from", new Date(from).toISOString(), "--to", new Date(to).toISOString()], { cwd: import.meta.dirname, keep: KEPT, signal: AbortSignal.any([this.ended.signal, AbortSignal.timeout(LONGEST)]) }));
  }

  /** What is known of these days now. The page asks again while it is busy. One audit runs at a time. */
  of(days: number): Said {
    const to = Math.floor(this.now() / HOUR) * HOUR, had = this.kept.get(days);
    if (had?.to === to) return { answer: had.answer, busy: false, wrong: had.wrong };
    this.busy ??= this.work(days, to).finally(() => { this.busy = null; });
    return { answer: had?.answer ?? null, busy: true, wrong: null };
  }

  private async work(days: number, to: number): Promise<void> {
    const got = await this.command(to - days * DAY, to).then((ran) => {
      if (ran.code !== 0) throw new Error(`the audit ended with ${ran.code}: ${ran.out.trim().slice(-2000)}`);
      return { answer: JSON.parse(ran.stdout) as object, wrong: null };
    }).catch((error) => {
      if (!this.ended.signal.aborted) console.error("the audit for the Numbers page:", error);
      return { answer: this.kept.get(days)?.answer ?? null, wrong: "The newest audit could not be worked out. Why is in Hamlet's log. It is tried again in the next hour." };
    });
    this.kept.set(days, { to, ...got });
  }

  async stop(): Promise<void> {
    this.ended.abort();
    await this.busy;
  }
}
