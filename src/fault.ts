// Why landing sent a change back, and what main was then. A change that was at fault goes back in line only once it was changed or
// main has moved: the same change on the same main would only fail again, and cost every change beside it a round of tests.
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";

/** Without `main` it goes back only once it is changed. */
type Fault = Readonly<{ sha: string; main: string | null; why: string }>;
const key = (task: string): string => `fault.${task}`;
const first = (why: string): string => why.split("\n").slice(0, 3).join(" ").slice(0, 400);

export function atFault(store: Store, task: string, main: string | null, why: string): void {
  const sha = store.one("select sha from cars where task = ?", task)?.sha;
  if (sha !== undefined) store.set(key(task), JSON.stringify({ sha, main, why: first(why) } satisfies Fault));
}

export const cleared = (store: Store, task: string): void => store.set(key(task), null);

/** Null when landing never found this very change at fault. */
export function faultOf(store: Store, task: string): Fault | null {
  const kept: Fault | null = JSON.parse(store.setting(key(task)) ?? "null");
  return kept !== null && kept.sha === store.one("select sha from cars where task = ?", task)?.sha ? kept : null;
}

/** What to tell whoever puts it back in line as it is, or a refusal when it could only fail again. `main` is where main stands now. */
export function mayGoAgain(store: Store, task: string, main: string): string {
  if (store.one("select 1 from tasks where id = ? and state in ('open','running','waiting','checking')", task)) throw new Refused([`its agent is at work on ${task}, which goes back in line by itself when that is finished`]);
  const fault = faultOf(store, task), car = store.one("select state, note from cars where task = ?", task);
  // Sent back by someone, or before this was kept: that main moved cannot be shown.
  if (fault === null && car?.state === "ejected") throw new Refused([`${task} was sent back to be changed, and has not been: ${first(car.note)}`, "use send_back with what to fix"]);
  if (fault === null) return `${task} is back in line. Landing has found no fault in it.`;
  if (fault.main === null) throw new Refused([`${task} was sent back to be changed, and has not been: ${fault.why}`, "it goes back in line only once it is. Use send_back with what to fix"]);
  if (fault.main === main) throw new Refused([`${task} was itself at fault: ${fault.why}`, "neither it nor main has changed since, so it would fail again. Use send_back with what to fix"]);
  return `${task} is back in line. It was itself at fault when it was sent back: ${fault.why} It is unchanged, but main has moved since.`;
}
