// Work that was begun here and not brought to its end, found in the records and the tracker by code, so that no model spends
// a word on looking for it. The orchestrator is told when places are free (spare.ts), and next_work lists all of it.
import { shortened } from "./engine.ts";
import { graveLeft } from "./leftovers.ts";
import { placed, setAside, type Area, type Piece } from "./order.ts";
import type { Store } from "./store.ts";

/** `ref` is the tracker's item, or the task a finding was raised on. `days` since anything was done about it here. */
export type LooseEnd = Readonly<{ ref: string; title: string; why: string; area: string | null; days: number }>;

const DAY = 86_400_000;

/** `source` is the tracker's name. Left out is all that is still in hand, was set aside, waits for something else, is the sum of open parts,
    or was touched in the last day, since the tracker and whoever works on it may only be about to follow. */
export function looseEnds(store: Store, source: string, pieces: readonly Piece[], areas: readonly Area[]): LooseEnd[] {
  const now = store.now(), { at } = placed(pieces, areas), byId = new Map(pieces.map((p) => [p.id, p]));
  const held = (id: string): boolean => {
    const seen = new Set<string>();
    for (let p = byId.get(id); p && !seen.has(p.id); p = p.parent === null ? undefined : byId.get(p.parent)) {
      seen.add(p.id);
      if (setAside(p) || p.deps.some((d) => d.open)) return true;
    }
    return false;
  };
  const rows = store.all(`select t.source, t.state, s.state swarm, s.hidden, c.state car, c.note,
    (select max(at) from events where ref = t.id and type in ('task.done', 'task.dropped', 'task.reopened', 'task.started', 'car.landed', 'car.live')) last
    from tasks t join swarms s on s.id = t.swarm left join cars c on c.task = t.id where t.source like ?`, `${source}:%`);
  const begun = [...Map.groupBy(rows, (r) => (r.source as string).slice(source.length + 1))].flatMap(([id, tries]): (LooseEnd & { waits: boolean })[] => {
    const piece = byId.get(id), last = Math.max(...tries.map((t) => t.last ?? 0));
    // Only an item without open parts has a place in `at`.
    if (!piece || !at.has(id) || held(id) || last > now - DAY) return [];
    if (tries.some((t) => t.hidden === "deleted" || t.swarm !== "done" || !["done", "dropped"].includes(t.state) || ["queued", "held", "batched", "ejected"].includes(t.car))) return [];
    const live = tries.filter((t) => t.car === "landed").length;
    // Finished, and kept out of the line with a note of what it waits for. That may have come true since.
    const waits = live > 0 ? undefined : tries.find((t) => t.state === "done" && t.car === "removed" && t.note && !/nothing of its own left to land/.test(t.note));
    const why = waits ? `finished and not live. Its note: ${shortened(waits.note.replace(/^it never lands: /, ""), 220)}` : live > 0 ? `${live} ${live === 1 ? "change" : "changes"} for it went live, and it is still open` : tries.some((t) => t.state === "done") ? "work on it ended with nothing put live, and it is still open" : "it was begun and dropped, and nothing took its place";
    return [{ ref: `${source}:${id}`, title: piece.title, waits: waits !== undefined, why, area: areas[at.get(id)!]?.name ?? null, days: Math.floor((now - last) / DAY) }];
  });
  const place = (e: LooseEnd): number => { const n = areas.findIndex((a) => a.name === e.area); return n < 0 ? areas.length : n; };
  const priority = (e: LooseEnd): number => byId.get(e.ref.slice(source.length + 1))?.priority ?? 9;
  const found = [...new Map(graveLeft(store).map((f) => [f.task, f])).values()].map((f): LooseEnd => ({ ref: f.task, title: shortened(f.problem, 140), why: `a reviewer called this serious (finding ${f.id}), it went live, and nobody mended or refuted it`, area: null, days: Math.floor((now - f.at) / DAY) }));
  return [...begun.sort((a, b) => Number(b.waits) - Number(a.waits) || place(a) - place(b) || priority(a) - priority(b) || b.days - a.days || (a.ref < b.ref ? -1 : 1)).map(({ waits: _, ...e }) => e), ...found];
}

const SHOWN = 5;
/** Said after the news that places are free. Nothing when there are none. */
export function endsWords(ends: readonly LooseEnd[]): string {
  if (ends.length === 0) return "";
  return `\n\nLoose ends, by the records: ${ends.length}${ends.length > SHOWN ? `, of which the first ${SHOWN} are here and all are in next_work` : ""}. Finished work that waits comes first, then the owner's areas. Look before you believe one.\n${ends.slice(0, SHOWN).map((e) => `- ${e.ref}, ${e.title}: ${e.why}${e.days > 0 ? `, ${e.days} ${e.days === 1 ? "day" : "days"} ago` : ""}${e.area ? ` (${e.area})` : ""}`).join("\n")}`;
}
