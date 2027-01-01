// The end of a change to Hamlet, once its verdict is in. One that is clearly better is kept by code. For any other the owner says it: the way back
// that every change has, or that it stays all the same. Either way nothing is built or taken out here.
import { escapedIn, unreadIn } from "./audit/run.ts";
import type { Tools } from "./control.ts";
import { Refused } from "./engine.ts";
import type { Loop } from "./loop.ts";
import { BY_TYPE } from "./store.ts";

type Change = Readonly<{ id: string; at: number; kept?: true; result: Readonly<{ state: string; bugs?: "later" | "unknown" }> }>;
type Given = Pick<Loop, "progress" | "engine" | "audits">;
/** The days of the audit that a verdict takes its bugs from (service.ts), and how long after a change such bugs show. */
const DAYS = 30, SHOW = 3 * 86_400_000;

const changesOf = ({ progress }: Given): readonly Change[] => (progress.page() as { changes: readonly Change[] }).changes;
/** Why the bugs that got past review are not counted yet for a verdict that hangs on them, or null when they are, or never can be. Hamlet keeps
    no audit over a restart, so for some minutes after each start the page says "unknown" of what will be known. */
function uncounted({ audits }: Given, { at, result: { state, bugs } }: Change): string | null {
  if (!["better", "fewer"].includes(state) || bugs === undefined) return null;
  if (bugs === "later") return "the bugs that got past review show about three days after its last tasks landed";
  const { answer, busy } = audits.of(DAYS);
  if (answer === null || unreadIn(answer)) return busy ? "the bugs that got past review are still being counted. Try again in a few minutes" : "the bugs that got past review could not be counted now. It is tried again within the hour";
  // An audit that had nothing old enough to watch says so of a new change too, and will know more of it.
  return escapedIn(answer) === null && at > Date.parse((answer as { to: string }).to) - SHOW ? "nothing of its time was watched long enough for bugs that got past review" : null;
}

/** Notes each change that is clearly better as kept, after every regular look back. True when it has to be asked again soon, since the audit has no answer yet. */
export function settleBetter(loop: Given): boolean {
  const open = changesOf(loop).filter((c) => c.result.state === "better" && !c.kept), waits = open.filter((c) => uncounted(loop, c) !== null);
  for (const c of open) if (!waits.includes(c)) loop.engine.store.event("change.kept", c.id, { by: "code" });
  if (waits.length === 0) return false;
  const { answer } = loop.audits.of(DAYS);
  return answer === null || unreadIn(answer);
}

/** The owner's own tap: it stays, though it is not clearly better. */
export function keep(loop: Given, id: string, by: string): void {
  if (by !== "owner") throw new Refused(["only the owner keeps a change to Hamlet that is not clearly better, with the button on its page"]);
  const { store } = loop.engine, change = changesOf(loop).find((c) => c.id === id);
  if (!change) throw new Refused([`there is no change ${id}`]);
  if (["undoing", "undone"].includes(change.result.state)) throw new Refused(["taking it back was asked for already"]);
  if (store.one(`select 1 from events where ${BY_TYPE} and type = 'change.kept' and ref = ?`, id)) throw new Refused(["it is kept already"]);
  if (!["better", "fewer", "worse", "mixed", "flat", "more"].includes(change.result.state)) throw new Refused(["its verdict is not in yet"]);
  const why = uncounted(loop, change);
  if (why !== null) throw new Refused([`its verdict is not in yet: ${why}`]);
  store.event("change.kept", id, { by });
}

export const keepTools = (loop: Given): Tools => ({
  keep_change: { about: "Keep a live change to the harness whose verdict is in and is not clearly better. For the owner's own hand alone.", ownerOnly: true, args: { change: { type: "string", about: "its id on the Progress screen, such as change-12" } }, run: (a, by) => keep(loop, a.change, by) },
});
