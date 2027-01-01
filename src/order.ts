// Which tracked work may start now, the work that unlocks the most behind it first. It is worked out from the tracker each
// time it is asked for, since what unlocks the most changes with everything that lands.

import type { Store } from "./store.ts";

/** An open item with the links it has. `status` in `deps` is that of the item it waits for. */
export type Piece = Readonly<{
  id: string; title: string; status: string; priority: number; epic: boolean; assignee: string | null; labels: readonly string[];
  parent: string | null; parked: boolean; deps: readonly Readonly<{ id: string; open: boolean }>[];
  /** For an item whose parent is not open: what is above it, the nearest first, up to the first open one or the top. */
  above?: readonly Readonly<{ id: string; deferred: boolean }>[];
  /** Whether it has a part that is not closed, one that is set aside too. */
  split?: boolean;
  /** The part of the app it is about, such as Shop/Basket. It is known only while an area is one (sources.ts). */
  part?: string;
}>;
/** `behind` counts the open work that waits on it, near or far. `opens` is how much of that could start once it is done. */
export type Next = Readonly<{ area: string | null; id: string; title: string; behind: number; opens: number; priority: number; started: string | null; labels: readonly string[] }>;

/** How an area names a part of the app in place of an item: it holds all open work that the board sorts there (app-map.ts), also what comes in later. */
export const PART = "part:";
export const partOf = (item: string): string | null => (item.startsWith(PART) ? item.slice(PART.length) : null);
/** The end of a part's name that leaves its smaller parts out, so that only what is about it as a whole is meant. */
export const ALONE = "/-";
export const holdsPart = (part: string, at: string | null | undefined): boolean => (part.endsWith(ALONE) ? at === part.slice(0, -ALONE.length) : at === part || at?.startsWith(`${part}/`) === true);
export type Area = Readonly<{ name: string; items: readonly string[]; by: string | null }>;
export type Order = Readonly<{ next: Next[]; held: number; waiting: number; areas: Readonly<{ name: string; by: string | null; left: number }>[] }>;

const HELD = /^(parked$|held-)/;
export const setAside = (p: Piece): boolean => p.parked || p.labels.some((l) => HELD.test(l));

/** Open items under a parent that is not open, put under the nearest open one above, so that they count and wait with their epic.
    One set aside on the way up holds them. */
export function rejoined(pieces: readonly Piece[]): Piece[] {
  const open = new Set(pieces.map((p) => p.id));
  return pieces.map((p): Piece => (!p.above ? p : { ...p, parent: p.above.find((a) => open.has(a.id))?.id ?? p.parent, parked: p.parked || p.above.some((a) => a.deferred) }));
}

/** Epics are not counted: they are the sum of their pieces. A piece of an epic is credited with what waits for that epic,
    and one that frees an epic with the pieces inside it. With areas set, only work in one, or that one waits for, is given,
    the first area's first, and only what waits inside that area counts. Every walk is a loop, so neither a long chain nor a ring ends it. */
export const ranked = (pieces: readonly Piece[], areas: readonly Area[] = []): Order => placed(pieces, areas).order;

/** The same, with the place in `areas` that each open item without parts counts in, or -1, and for each area all that is in it, and that with what it waits for. */
export function placed(pieces: readonly Piece[], areas: readonly Area[] = []): Readonly<{ order: Order; at: ReadonlyMap<string, number>; inside: readonly ReadonlySet<string>[]; holds: readonly ReadonlySet<string>[] }> {
  const byId = new Map(pieces.map((p) => [p.id, p])), kids = new Map<string, string[]>(), waits = new Map<string, string[]>();
  const add = (to: Map<string, string[]>, key: string, id: string): unknown => to.set(key, [...(to.get(key) ?? []), id]);
  for (const p of pieces) {
    if (p.parent !== null) add(kids, p.parent, p.id);
    p.deps.filter((d) => d.open).forEach((d) => add(waits, d.id, p.id));
  }
  const line = (id: string): Piece[] => {
    const up: Piece[] = [];
    for (let p = byId.get(id); p && !up.includes(p); p = p.parent === null ? undefined : byId.get(p.parent)) up.push(p);
    return up;
  };
  const blockers = (id: string): Set<string> => new Set(line(id).flatMap((p) => p.deps.filter((d) => d.open).map((d) => d.id)));
  // One whose parts are all put off is no work itself either: that is in those, for when they are taken up again.
  const leaf = (p: Piece): boolean => !kids.has(p.id) && !p.split;
  const behind = (from: string): Set<string> => {
    const freed = new Set<string>(), closed = new Set<string>(), toClose = [from];
    while (toClose.length > 0) {
      const id = toClose.pop()!;
      if (closed.has(id)) continue;
      closed.add(id);
      const parent = byId.get(id)?.parent;
      if (parent && byId.has(parent)) toClose.push(parent);
      for (const reached = [...(waits.get(id) ?? [])]; reached.length > 0;) {
        const next = reached.pop()!;
        if (freed.has(next)) continue;
        freed.add(next);
        toClose.push(next);
        reached.push(...(kids.get(next) ?? []));
      }
    }
    return new Set([...freed].filter((id) => id !== from && !byId.get(id)!.epic));
  };
  /** What closes with it: itself, and each epic above whose last open piece it is. */
  const closes = (p: Piece): Set<string> => {
    const done = new Set([p.id]);
    for (const up of line(p.id).slice(1)) {
      if (!(kids.get(up.id) ?? []).every((k) => done.has(k))) break;
      done.add(up.id);
    }
    return done;
  };
  const inside = areas.map((a) => {
    const named = a.items.flatMap((i) => partOf(i) ?? []);
    // An epic may be about one part and a piece of it about another, so a part holds the pieces that are sorted there and nothing by their epic.
    const all = new Set(named.length === 0 ? [] : pieces.filter((p) => leaf(p) && named.some((n) => holdsPart(n, p.part))).map((p) => p.id));
    // A chosen epic may itself be closed with open work left under it.
    for (const more = [...a.items, ...pieces.filter((p) => p.above?.some((up) => a.items.includes(up.id))).map((p) => p.id)]; more.length > 0;) {
      const id = more.pop()!;
      if (all.has(id)) continue;
      all.add(id);
      more.push(...(kids.get(id) ?? []));
    }
    return all;
  });
  const reach = new Map(pieces.filter(leaf).map((p) => [p.id, behind(p.id)]));
  const areaOf = (p: Piece): number => inside.findIndex((all) => all.has(p.id) || [...reach.get(p.id)!].some((id) => all.has(id)));
  const at = new Map(pieces.filter(leaf).map((p) => [p.id, areaOf(p)]));
  const work = pieces.filter((p) => leaf(p) && (areas.length === 0 || at.get(p.id)! >= 0)), free = work.filter((p) => blockers(p.id).size === 0);
  const able = free.filter((p) => !line(p.id).some(setAside));
  const next = able.map((p): Next => {
    const area = at.get(p.id)!, done = closes(p), all = new Set([...reach.get(p.id)!].filter((id) => area < 0 || inside[area].has(id)));
    return {
      area: areas[area]?.name ?? null,
      id: p.id, title: p.title, behind: all.size, priority: p.priority, labels: p.labels,
      opens: [...all].filter((id) => leaf(byId.get(id)!) && [...blockers(id)].every((b) => done.has(b))).length,
      started: p.status === "in_progress" ? (p.assignee ?? "someone") : null,
    };
  }).sort((a, b) => at.get(a.id)! - at.get(b.id)! || b.behind - a.behind || b.opens - a.opens || a.priority - b.priority || Number(b.started !== null) - Number(a.started !== null) || (a.id < b.id ? -1 : 1));
  const holds = inside.map((all) => new Set([...all, ...[...reach].filter(([, freed]) => [...freed].some((id) => all.has(id))).map(([id]) => id)]));
  return { at, inside, holds, order: { next, held: free.length - able.length, waiting: work.length - free.length, areas: areas.map((a, i) => ({ name: a.name, by: a.by, left: work.filter((p) => at.get(p.id) === i).length })) } };
}

/** What is in each area, by the area's own items, so that a new order holds at once and only a new area has to be read. `asked` are
    the sources of tasks that were looked for: one that is in no area is not looked for again. */
export type Inside = Readonly<{ asked: readonly string[]; areas: Readonly<Record<string, readonly string[]>> }>;
export const NOTHING: Inside = { asked: [], areas: {} };
export const keyOf = (area: Pick<Area, "items">): string => area.items.join(" ");

/** A planned task: `source` is the item it finishes, and `needs` the tasks it builds on. */
export type Planned = Readonly<{ id: string; swarm: string; source: string | null; begun: boolean; needs: readonly string[]; ahead?: boolean }>;

const OFF = "focus.first.off";
/** Whether planned work outside the owner's areas starts after the work in them, and open work under a closed parent counts with its epic. */
export const focusFirst = (store: Store): boolean => store.setting(OFF) === null;
export const switchFocusFirst = (store: Store, on: boolean, by: string): void => void (on === focusFirst(store) || store.tx(() => (store.set(OFF, on ? null : by), store.event("focus.first.switched", "harness", { on, by }))));

/** Why a task may start before the work in the owner's areas. Without it, work in no area starts after theirs. */
export const AHEAD = "only for work outside the areas the owner chose that must start before the work in them: 'live fault: ' and what is broken live now and which users it hurts, or 'owner asked: ' and the owner's own words asking for it. Left out, it starts once no ready task of the areas is left";
export const isAhead = (why: unknown): why is string => typeof why === "string" && /^(live fault|owner asked): \S.{9,}/is.test(why.trim());
export const aheadKey = (task: string): string => `ahead.${task}`;

/** The place of each task's area, 0 for the first. An item that takes several tasks is named on the last one only, so a task counts
    in the first area that it or a task waiting for it is in, and else in its swarm's. Work once begun carries on: it stands with the
    first area. Work in no area comes after them all, unless it or a task waiting for it is marked to go ahead. An item the tracker
    was not asked about yet stands between the two until it is known. `focused` off, work in no area stands with the first area. */
export function placesOf(areas: readonly Area[], inside: Inside, tasks: readonly Planned[], focused = true): ReadonlyMap<string, number> {
  const sets = areas.map((a) => new Set(inside.areas[keyOf(a)] ?? [])), byId = new Map(tasks.map((t) => [t.id, t])), waits = new Map<string, string[]>();
  tasks.forEach((t) => t.needs.forEach((n) => waits.set(n, [...(waits.get(n) ?? []), t.id])));
  const own = new Map(tasks.map((t) => [t.id, t.source === null ? -1 : sets.findIndex((all) => all.has(t.source!))]));
  const first = (ids: Iterable<string>): number => Math.min(...[...ids].map((id) => own.get(id) ?? -1).filter((n) => n >= 0));
  const swarms = new Map([...Map.groupBy(tasks, (t) => t.swarm)].map(([s, all]) => [s, first(all.map((t) => t.id))]));
  const asked = new Set(inside.asked), read = areas.some((a) => Object.hasOwn(inside.areas, keyOf(a)));
  const unknown = new Set(tasks.filter((t) => t.source !== null && !asked.has(t.source)).map((t) => t.swarm));
  const last = (t: Planned): number => (!focused || !read ? 0 : (t.source === null ? unknown.has(t.swarm) : !asked.has(t.source)) ? areas.length - 0.5 : areas.length);
  const place = (t: Planned): number => {
    const seen = new Set<string>();
    for (const more = [t.id]; more.length > 0;) {
      const id = more.pop()!;
      if (!seen.has(id) && byId.has(id)) (seen.add(id), more.push(...(waits.get(id) ?? [])));
    }
    if (focused && [...seen].some((id) => byId.get(id)!.ahead)) return -1;
    if (t.begun) return 0;
    const near = first(seen), swarm = swarms.get(t.swarm)!;
    // Its own item is known to be in no area: the swarm says nothing more about it.
    if (near === Infinity && t.source !== null) return last(t);
    return near !== Infinity ? near : swarm !== Infinity ? swarm : last(t);
  };
  return new Map(tasks.map((t) => [t.id, place(t)]));
}
