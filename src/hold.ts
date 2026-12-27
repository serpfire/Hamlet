// A short hold on the orchestrator's next line, so that a new build can be switched on between two of its turns. The next
// line is taken up the moment one ends, so without it there is no such moment while lines wait. The queue goes on meanwhile.
// It ends by itself, at every start, and as soon as the owner writes.
import type { Store } from "./store.ts";

export const HOLD_MS = 10 * 60_000;
const KEY = "lead.held";

export const held = (store: Store): boolean => store.now() < Number(store.setting(KEY) ?? 0);

/** The turn that is going finishes, and no other begins. False, and nothing is held, while the owner waits for an answer. */
export const hold = (store: Store): boolean => store.tx(() => {
  if (store.one("select 1 from effects where kind = 'chat' and state != 'done' and json_extract(data, '$.by') = 'owner'")) return false;
  store.set(KEY, String(store.now() + HOLD_MS));
  store.event("lead.held", "orchestrator", { minutes: HOLD_MS / 60_000 });
  return true;
});

/** Inside a transaction, or as a step of its own. The event is what wakes the runner. */
export function letGo(store: Store, why: string): void {
  if (store.setting(KEY) === null) return;
  store.set(KEY, null);
  store.event("lead.let-go", "orchestrator", { why });
}

export const letGoWhenOver = (store: Store): void => void (held(store) || letGo(store, "its time was over"));
