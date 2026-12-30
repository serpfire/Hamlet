// A change on a screen's files that nobody can see: it needs one look and no question to the owner. What code
// cannot tell (unseen.ts) counts only when the planner marked the task with a reason, nothing but the change's scripts is in
// doubt, and a second reader confirms it from the change itself. The builder's word counts for nothing. In every other case, and whenever
// something goes wrong on the way, the change is drawn: it is looked at twice and the owner is asked.
import { blocks } from "./blocks.ts";
import { Refused } from "./engine.ts";
import type { Repo } from "./repo.ts";
import type { Verdict } from "./review.ts";
import type { Store } from "./store.ts";
import { isScript } from "./unseen.ts";
import { ownersWord } from "./who.ts";

const OFF = "looks.off.undrawn";
/** Shorter than the time a check has, so that a reader who hangs leaves the old rule and does not end the check. */
const READS_MS = 8 * 60_000;
export const DRAWS_NOTHING = "only for a task on the files of a screen from which nobody can see a difference yet, such as an option that no page passes: why that is so. A second reader checks it against the finished change, and when it agrees, one look is enough and the owner is not asked. The task that first makes it visible never has this";
type Judge = (task: string, sha: string, question: string, signal: AbortSignal) => Promise<Verdict>;

export const undrawnOn = (store: Store): boolean => store.setting(OFF) === null;
export function switchUndrawn(store: Store, on: boolean, by: string): void {
  if (on === undrawnOn(store)) return;
  // The planner also switches it off when the owner says so in the chat, and nothing shows that it was the owner's wish. So it never switches it on.
  if (on && !ownersWord(by)) throw new Refused(["you can switch it off and not on again. Tell the owner why it should be on"]);
  store.tx(() => (store.set(OFF, on ? null : by), store.event("undrawn.switched", "harness", { on, by })));
}

/** Why the planner says that a task draws nothing, or null. */
export const markOf = (store: Store, task: string): string | null => (undrawnOn(store) ? store.setting(`undrawn.${task}`) : null);

export const isWhy = (why: unknown): why is string => typeof why === "string" && why.trim().length >= 20;

/** Takes the mark off again, for work that came to show something. Only a check asks for it, so it says when no check is still to come. */
export function unmarkUndrawn(store: Store, task: string, by: string): string {
  store.tx(() => (store.set(`undrawn.${task}`, null), store.event("undrawn.unmarked", task, { by })));
  const row = store.one("select state, attempt from tasks where id = ?", task);
  if (row?.state === "done") return "The mark is off, but this work is finished, so that changes nothing about it now. To have it looked at as a screen, send it back with what it shows.";
  const reviewed = row?.state === "checking" && store.one("select 1 from effects where ref = ? and kind = 'review' and state != 'done'", `${task}#${row.attempt}`) !== undefined;
  return reviewed ? "The mark is off, but this work has passed its check and is in review. That counts only if the review sends it back. To make sure of it, send its agent a message with what it shows." : "The mark is off.";
}

export function markUndrawn(store: Store, task: string, why: string, by: string): string {
  if (!store.one("select 1 from tasks where id = ? and state not in ('done', 'dropped')", task)) throw new Refused([`${task} is not work that is still to be finished`]);
  if (!isWhy(why)) throw new Refused(["say why nobody can see a difference yet, such as which options no page passes"]);
  store.tx(() => (store.set(`undrawn.${task}`, why.trim()), store.event("undrawn.marked", task, { why: why.trim(), by })));
  return "A second reader checks this when the work is done. If it does not agree, or a style, a template or a text is touched, the owner is asked as before.";
}

const list = (lines: readonly string[]): string => lines.map((l) => `- ${l}`).join("\n");
/** `others` are changed files that draw nothing themselves, such as a store. `asked` is what the owner was asked about the screen, and `refused` why an earlier version was not accepted. */
const ask = (why: string, files: readonly string[], { others, asked, refused }: Readonly<{ others: readonly string[]; asked: readonly string[]; refused?: string }>): string => `Would anyone who uses this app see or notice any difference on any screen once this change is live? The planner says no, for the reason below. Do not take that as true. Judge every changed line of the files named.

${blocks([
  ["The planner's reason", why], ["The files to judge", list(files)],
  ...(others.length > 0 ? [["Judge these just as strictly. They draw nothing themselves, but a page shows what a store, a route or a helper gives it", list(others)] as const] : []),
  ...(asked.length > 0 ? [["While this was built, the owner was asked about how its screen looks, which speaks against the planner's reason. Find out what each question is about, and whether this change shows it", list(asked)] as const] : []),
  ...(refused === undefined ? [] : [["A reader refused this change before, perhaps in this same form, for this reason. Check whether it still holds", refused] as const]),
])}

A script can hold what people see as much as a template can: words, labels, colors, number and date formats, sort orders. A calculation that a live page uses changes what that page shows when its result can differ for any input.
For each file, find every caller of what changed in it, outside its tests, and follow it to the pages. ok is true only when you have seen for every changed line that no page runs it yet, or that every page which runs it shows and does exactly what it did: the same words, figures, order, colors, layout, addresses, history and timing. A new option counts as unused only when no caller passes it and leaving it out does what was done before.
ok is false when anything could look, read, move or behave differently for anyone, in any state, or when you are not sure. why: one or two plain sentences with the file and line that decide it.`;

/** `mark` is the planner's reason, when only that and a reader's yes let the change pass. */
type Unseen = Readonly<{ same: boolean; why?: string; mark?: string }>;
/** Whether nobody can see this change, and what the reader said when the planner's mark was not accepted. */
export async function undrawn(store: Store, repo: Repo, judge: Judge, work: Readonly<{ task: string; base: string; sha: string; tree: string; others: readonly string[] }>, drawn: readonly string[], signal: AbortSignal, limit = READS_MS): Promise<Unseen> {
  const { task, base, sha, tree, others: beside } = work;
  if (await repo.drawsTheSame(base, sha, drawn)) return { same: true };
  if (!undrawnOn(store)) return { same: false };
  const mark = markOf(store, task);
  if (mark === null) return { same: false };
  const others = drawn.filter((f) => !isScript(f));
  if (!(await repo.drawsTheSame(base, sha, others))) return { same: false, why: "It touches a template, a style or a text that people see, so it cannot count as drawing nothing." };
  // Another reason from the planner is read anew, and a reason is no way round a reader, who is told why the last one
  // refused. One that came after a reading was not known to its reader, so the change is read again.
  const tours = store.all("select seq, data from events where ref = ? and type = 'tour.made' order by seq", task);
  const before = store.one("select data from events where ref = ? and type = 'undrawn.read' and json_extract(data, '$.tree') = ? and json_extract(data, '$.mark') = ? and seq > ? order by seq desc limit 1", task, tree, mark, tours.at(-1)?.seq ?? 0);
  if (before) return verdictOf(JSON.parse(before.data), mark);
  const asked = [...new Set(tours.flatMap((e): { path: string; on: string; ask: string }[] => JSON.parse(e.data).items ?? []).map((q) => `${q.path}, on "${q.on}": ${q.ask}`))];
  const refused = store.one("select json_extract(data, '$.why') why from events where ref = ? and type = 'undrawn.read' and json_extract(data, '$.ok') = 0 order by seq desc limit 1", task)?.why;
  try {
    const { ok, why } = await judge(task, sha, ask(mark, drawn, { others: beside, asked, refused }), AbortSignal.any([signal, AbortSignal.timeout(limit)]));
    store.event("undrawn.read", task, { tree, mark, ok, why });
    // It may have been switched off, or the mark taken away, while the reader read.
    return markOf(store, task) === mark ? verdictOf({ ok, why }, mark) : { same: false };
  } catch (error) {
    if (signal.aborted) throw error;
    store.event("undrawn.failed", task, { tree, why: (error as Error).message });
    return { same: false, why: `The second reader could not be asked whether anything visible changes (${(error as Error).message}), so it counts as drawn.` };
  }
}

const verdictOf = ({ ok, why }: Verdict, mark: string): Unseen => (ok === true ? { same: true, mark } : { same: false, why: `A second reader does not agree that nothing visible changes: ${why}` });
