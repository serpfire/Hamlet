// The areas as the owner's page shows them: how far each one is and each epic in it, what starts next, and what is in no area.
import { placed, setAside, type Area, type Piece } from "./order.ts";

/** One item of the tracker, open or not, as part of an area. */
export type Part = Readonly<{ id: string; title: string; closed: boolean; parent: string | null; at: number | null; reason?: string | null }>;
/** What this harness is doing with an item that is not live yet. */
export type Hand = "built" | "going" | "stuck";
export type Tally = Readonly<{ done: number; built: number; going: number; stuck: number; ready: number; waits: number }>;
export type Epic = Tally & Readonly<{ id: string; title: string }>;
export type AreaView = Tally & Readonly<{ name: string; items: readonly string[]; by: string | null; lately: number; singles: Tally | null; outside: number; epics: Epic[]; next: Readonly<{ id: string; title: string }>[] }>;
export type Overview = Readonly<{ areas: AreaView[]; others: Readonly<{ id: string; title: string; left: number; aside: boolean }>[] }>;

/** Titles in the tracker begin with the kind of item, which a list of epics need not repeat. */
const named = (title: string): string => title.replace(/^(epic|feature|bug|task)\s*·\s*/i, "");

/** Only items without parts are counted, as an epic is the sum of its parts. One that sits in two areas counts in the first,
    as it does when work is taken. `parts` holds all that is inside the areas, open or closed. */
export function overview(areas: readonly Area[], pieces: readonly Piece[], parts: readonly Part[], hands: ReadonlyMap<string, Hand>, now: number): Overview {
  const { order, at } = placed(pieces, areas), byId = new Map(parts.map((p) => [p.id, p])), title = new Map([...pieces, ...parts].map((p) => [p.id, p.title]));
  const kids = new Map<string, string[]>();
  for (const p of parts) if (p.parent !== null) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.id]);
  const rank = new Map(order.next.map((n, i) => [n.id, i]));
  const leaves = (id: string): string[] => {
    const seen = new Set<string>();
    for (const more = [id]; more.length > 0;) {
      const one = more.pop()!;
      if (!seen.has(one)) (seen.add(one), more.push(...(kids.get(one) ?? [])));
    }
    return [...seen].filter((x) => !kids.has(x));
  };
  const tally = (ids: readonly string[]): Tally => {
    const left = ids.filter((id) => at.has(id)), held = (h: Hand): number => left.filter((id) => hands.get(id) === h).length, free = left.filter((id) => !hands.has(id));
    const ready = free.filter((id) => rank.has(id)).length;
    return { done: ids.filter((id) => byId.get(id)?.closed).length, built: held("built"), going: held("going"), stuck: held("stuck"), ready, waits: free.length - ready };
  };
  const counted = new Set<string>();
  const views = areas.map((area, i): AreaView => {
    // What an earlier area holds is left to it.
    const mine = (id: string): string[] => leaves(id).filter((x) => (byId.get(x)?.closed ? !counted.has(x) : at.get(x) === i));
    const tops = [...new Set(area.items.flatMap((id) => kids.get(id) ?? [id]))], groups = tops.filter((id) => kids.has(id)).map((id) => ({ id, ids: mine(id) })).filter((g) => g.ids.length > 0);
    const inside = new Set(area.items.flatMap(mine)), single = tops.filter((id) => !kids.has(id) && inside.has(id)), outside = [...at].filter(([id, n]) => n === i && !inside.has(id)).map(([id]) => id);
    inside.forEach((id) => counted.add(id));
    const first = (ids: readonly string[]): number => Math.min(...ids.map((id) => (hands.has(id) ? -1 : rank.get(id) ?? Infinity)));
    const epics = groups.map((g) => ({ first: first(g.ids.filter((id) => at.has(id))), id: g.id, title: named(title.get(g.id) ?? g.id), ...tally(g.ids) }));
    return {
      name: area.name, items: area.items, by: area.by, ...tally([...inside, ...outside]),
      lately: [...inside].filter((id) => (byId.get(id)?.at ?? 0) > now - 86_400_000).length,
      // The epics stand in the order work gets to them, what is in hand first.
      epics: epics.sort((a, b) => a.first - b.first || (a.id < b.id ? -1 : 1)).map(({ first: _, ...e }) => e),
      singles: single.length > 0 ? tally(single) : null, outside: outside.length,
      next: order.next.filter((n) => at.get(n.id) === i && !hands.has(n.id)).slice(0, 3).map((n) => ({ id: n.id, title: named(n.title) })),
    };
  });
  const chosen = new Set(areas.flatMap((a) => a.items)), up = new Map(pieces.map((p) => [p.id, p])), open = new Map<string, number>(), parents = new Set(pieces.map((p) => p.parent));
  for (const p of pieces.filter((x) => !parents.has(x.id))) {
    let top = p;
    for (const seen = new Set([p.id]); top.parent !== null && up.has(top.parent) && !seen.has(top.parent);) (seen.add(top.parent), (top = up.get(top.parent)!));
    open.set(top.id, (open.get(top.id) ?? 0) + 1);
  }
  const others = pieces.filter((p) => p.epic && (p.parent === null || !up.has(p.parent)) && !chosen.has(p.id) && parents.has(p.id))
    .sort((a, b) => a.priority - b.priority || open.get(b.id)! - open.get(a.id)!).map((p) => ({ id: p.id, title: named(p.title), left: open.get(p.id) ?? 0, aside: setAside(p) }));
  return { areas: views, others };
}
