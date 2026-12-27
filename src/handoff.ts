// A session whose conversation has grown long costs more at every step and works worse. At a set size it is asked to stop
// and say where it is, and a fresh session goes on from that and from what code can see: the brief, the change so far,
// the messages and the failed checks. So nothing rests on the summary alone.
import { sessionOf } from "./plans.ts";
import type { Project } from "./project.ts";
import type { FileDiff } from "./repo.ts";
import type { Store } from "./store.ts";

/** The most sessions one turn may go through. More than this is a task that should have been several. */
export const MOST_SESSIONS = 8;
const PATCH = 40_000;
/** Claude says how much a model holds only when a turn ends, so until then it is taken to be the smaller size. */
const WINDOW = 200_000;

export const ASK = `[from the harness] This conversation is nearly as long as it may be. Bring what you are doing to a safe point in the next step or two, without starting anything new. Then stop, and make your last message a handoff to the fresh session that goes on with your task. Start it with the word HANDOFF, and say:
- what is done, and where;
- what is left, in order, with the very next step first;
- what you found out that is not in the code: what you tried that did not work, choices you made and why, and commands that matter.
If the task is already finished, end as you usually would instead.`;

export const isHandoff = (text: string): boolean => /^\W*HANDOFF\b/.test(text);
export const isFull = (text: string): boolean => /prompt is too long|context (?:window|length)|maximum context|too many tokens/i.test(text);

export class Handoffs {
  private readonly store: Store;
  private readonly project: Project;

  constructor(store: Store, project: Project) {
    this.store = store;
    this.project = project;
  }

  /** The size at which this model hands off: the project's number, or three quarters of what the model holds when that is less. */
  limit(model: string): number {
    const { handoffAt } = this.project;
    return Math.min(handoffAt[model] ?? handoffAt.default, 0.75 * Number(this.store.setting(`window.${model}`) ?? WINDOW));
  }

  holds(model: string, window: number): void {
    this.store.set(`window.${model}`, String(window));
  }

  part(attempt: string): number {
    return Number(this.store.setting(`part.${attempt}`) ?? 0);
  }

  note(attempt: string): string | null {
    return this.store.setting(`handoff.${attempt}`);
  }

  /** Ends the session: the next one is new, and gets these words. */
  end(provider: string, attempt: string, words: string, tokens: number): void {
    this.store.tx(() => {
      const session = sessionOf(this.store, provider, attempt);
      this.store.run("delete from sessions where session = ?", session);
      this.store.set(`part.${attempt}`, String(this.part(attempt) + 1));
      this.store.set(`handoff.${attempt}`, words.replace(/^\W*HANDOFF[*_:.\s-]*?(?:\n+|(?=\w)|(?=[*#-] ?\w))/, "").trim());
      this.store.event("handoff.made", attempt, { tokens, part: this.part(attempt) });
    });
  }

  /** What a fresh session is given besides its brief. */
  carried(task: string, attempt: string, change: readonly FileDiff[]): string {
    const { store } = this;
    const mail = store.all("select id, sender, recipient, kind, body from messages where recipient = ? or sender = ? order by id desc limit 20", task, task).reverse();
    const red = store.one("select data from events where type = 'checks.ended' and ref = ? order by seq desc limit 1", attempt);
    const failures: string[] = red ? (JSON.parse(red.data).failures ?? []) : [];
    const patch = change.map((f) => f.patch).join("\n");
    return [
      "# Going on from an earlier session\n\nThis task was begun in a session whose conversation grew too long. Its work is in your worktree. Look at it before you change anything, and do not do again what is done.",
      `## What it said\n\n${this.note(attempt) || "It ran out of room before it could say where it was."}`,
      `## Its change so far\n\n${change.length === 0 ? "Nothing yet." : `${change.map((f) => `- ${f.path}: ${f.added} added, ${f.removed} removed`).join("\n")}\n\n${patch.length > PATCH ? `${patch.slice(0, PATCH)}\n… and more. Read the files for the rest.` : patch}`}`,
      ...(failures.length > 0 ? [`## Checks that failed last\n\n${failures.join("\n\n").slice(0, 10_000)}`] : []),
      ...(mail.length > 0 ? [`## Messages so far\n\n${mail.map((m) => `[message ${m.id} from ${m.sender} to ${m.recipient}, ${m.kind}]\n${m.body}`).join("\n\n")}`] : []),
    ].join("\n\n");
  }
}

/** How often sessions handed over, and how full they were. */
export function handoffs(store: Store, days: number): Readonly<{ times: number; typical: number }> {
  const sizes = store.all("select data from events where type = 'handoff.made' and at >= ?", store.now() - days * 86_400_000).map((e) => JSON.parse(e.data).tokens as number).sort((a, b) => a - b);
  return { times: sizes.length, typical: sizes[Math.floor(sizes.length / 2)] ?? 0 };
}
