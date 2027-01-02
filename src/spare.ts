// Tells the orchestrator when places are free and no task is left to fill them.
import type { Engine } from "./engine.ts";
import { workPaused } from "./tuning.ts";

/** How long places stay free before it is told, so the end of one task and the start of the next is no news. */
const FIRST_MS = 5 * 60_000;
/** Told again after this, and then twice as long each time, since it may have found that all the rest must wait. */
const AGAIN_MS = 30 * 60_000, LONGEST_MS = 4 * 3_600_000;

type Told = Readonly<{ since: number; next: number; gap: number; started: number }>;

/** The places no task can fill, or 0 while one is ready, new work is paused or held to one swarm, or no plan has usage left. */
export function spare(engine: Engine): number {
  const { store, rules } = engine, out = engine.resting();
  if (engine.focus !== null || workPaused(store) || Object.keys(rules.providers).every((p) => out.has(p))) return 0;
  const ready = store.one(`select 1 from tasks t join swarms s on s.id = t.swarm where t.state = 'open' and s.state = 'running'
    and not exists (select 1 from deps d join tasks n on n.id = d.needs where d.task = t.id and n.state != 'done')`);
  return ready ? 0 : Math.max(0, rules.slots - store.one("select count(*) n from attempts where state in ('running','checking')")!.n);
}

/** Those that are being told right now. */
const telling = new WeakSet<Engine>();

/** Looks once. `tell` gives false when code can see that there is nothing to start: then no model is woken to find that out, which once cost
    93,000 tokens, and it is looked at again after FIRST_MS. What was told is kept, so a restart does not repeat it, and a task that starts begins the count again. While the
    tracked work waits for the owner to choose, nothing is told: there is nothing to start, and each telling uses the plan. */
export function fill(engine: Engine, tell: (text: string) => void | Promise<void | false>, waitsForChoice = false): void {
  if (telling.has(engine)) return;
  const { store } = engine, now = store.now(), free = spare(engine), kept = store.setting("spare.told");
  // A full machine starts nothing, and a chat still going may be planning the very work this would ask for.
  if (engine.crowded() !== null || store.one("select 1 from effects where kind = 'chat' and state != 'done'")) return;
  if (free === 0 || waitsForChoice) return kept === null ? undefined : store.tx(() => store.set("spare.told", null));
  const started = store.one("select coalesce(max(seq), 0) seq from events where type = 'task.started'")!.seq as number;
  const told = kept === null ? null : (JSON.parse(kept) as Told);
  if (told === null || told.started !== started) return store.tx(() => store.set("spare.told", JSON.stringify({ since: now, next: now + FIRST_MS, gap: AGAIN_MS, started })));
  if (now < told.next) return;
  const minutes = Math.round((now - told.since) / 60_000);
  // Told before it is kept, so a harness cut off between the two tells it again rather than never. Telling may take a while, since the tracker is read for it.
  const said = tell(`${free} of ${engine.rules.slots} places have been free for ${minutes} minutes, and no task is ready to fill them. Ask next_work what unlocks the most and start it now, by your rule for free places. If all that is left must wait, say for what in one line.`);
  const keep = (): void => store.tx(() => {
    store.set("spare.told", JSON.stringify({ ...told, next: now + told.gap, gap: Math.min(told.gap * 2, LONGEST_MS) }));
    store.event("spare.told", "service", { free, minutes });
  });
  if (!(said instanceof Promise)) return keep();
  telling.add(engine);
  void said.then((was) => (was === false ? store.tx(() => store.set("spare.told", JSON.stringify({ ...told, next: now + FIRST_MS }))) : keep())).catch((error) => console.error("free places:", error)).finally(() => telling.delete(engine));
}
