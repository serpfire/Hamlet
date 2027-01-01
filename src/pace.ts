// Where the edge of the happy zone belongs on this machine, by measurement and with no model. Each test run is set beside
// the same command's own time on a calm machine. Once a day the line moves one step: up while runs near it are nearly as
// quick and as sound as on a calm machine and work waited for room, down when they are not.
import { at } from "./measure.ts";
import { BY_TYPE, type Store } from "./store.ts";

const DAY = 86_400_000, STEP = 0.1, LEAST = 0.6, MOST = 1.6, CALM = 0.6;
/** Runs a band needs before it says anything. */
const ENOUGH = 20;
/** The slowdown and the share of spoiled runs past which a load costs more than it brings. */
const SLOW = 1.4, SPOILED = 0.05;

export type Band = Readonly<{ from: number; to: number; runs: number; slower: number | null; spoiled: number }>;
type Ran = Readonly<{ what: string; ms: number; spoiled: boolean; load: number }>;

export const SCHEMA = "create table if not exists machine (at integer primary key, load real not null, free real not null, agents integer not null, tests integer not null, waiting integer not null)";

/** One reading a minute, kept for 60 days. `load` is the one-minute load a core. */
export function sample(store: Store, now: Readonly<{ load: number; free: number; agents: number; tests: number; waiting: number }>): void {
  const minute = Math.floor(store.now() / 60_000) * 60_000;
  if (store.run("insert or ignore into machine (at, load, free, agents, tests, waiting) values (?, ?, ?, ?, ?, ?)", minute, now.load, now.free, now.agents, now.tests, now.waiting) > 0) store.run("delete from machine where at < ?", minute - 60 * DAY);
}

/** Every run with the mean load while it went on. One with no reading beside it is left out. */
const runs = (store: Store, since: number): Ran[] => store.all(`select json_extract(e.data, '$.what') what, json_extract(e.data, '$.ms') ms, json_extract(e.data, '$.spoiled') spoiled,
  (select avg(m.load) from machine m where m.at between e.at - json_extract(e.data, '$.ms') and e.at) load from events e where e.type = 'zone.ran' and e.${BY_TYPE} and e.at >= ?`, since)
  .filter((r) => r.load !== null).map((r) => ({ what: r.what, ms: r.ms, spoiled: Boolean(r.spoiled), load: r.load }));

/** What each load does to test runs. A time is compared only with the same command's typical time on a calm machine. */
export function bands(store: Store, days: number): Band[] {
  const all = runs(store, store.now() - days * DAY), calm = new Map<string, number>();
  for (const what of new Set(all.map((r) => r.what))) {
    const quiet = all.filter((r) => r.what === what && !r.spoiled && r.load < CALM).map((r) => r.ms);
    if (quiet.length >= 3) calm.set(what, at(quiet, 0.5));
  }
  const edges = [0, CALM, 0.8, 1, 1.2, 1.4, 1.6, Infinity];
  return edges.slice(0, -1).map((from, i) => band(all, calm, from, edges[i + 1])).filter((b) => b.runs > 0);
}

function band(all: readonly Ran[], calm: ReadonlyMap<string, number>, from: number, to: number): Band {
  const here = all.filter((r) => r.load >= from && r.load < to);
  const slower = here.filter((r) => !r.spoiled && calm.has(r.what)).map((r) => r.ms / calm.get(r.what)!);
  return { from, to, runs: here.length, slower: slower.length === 0 ? null : at(slower, 0.5), spoiled: here.length === 0 ? 0 : here.filter((r) => r.spoiled).length / here.length };
}

/** The line as measured so far, or what the settings start it at. */
export const lineNow = (store: Store, start: number): number => Number(store.setting("zone.line") ?? start);

/** Moves the line at most one step, at most once a day, and only on enough runs near it since it last moved. */
export function tune(store: Store, start: number): number {
  const line = lineNow(store, start), now = store.now(), moved = Number(store.setting("zone.moved") ?? 0);
  if (now - moved < DAY) return line;
  // Asked once and not for each command, since this is asked four times a minute for as long as there are too few runs near the line.
  const from = Math.max(moved, now - 14 * DAY), all = runs(store, from), months = runs(store, now - 60 * DAY), calm = new Map<string, number>();
  for (const what of new Set(all.map((r) => r.what))) {
    const quiet = months.filter((r) => r.what === what && !r.spoiled && r.load < CALM).map((r) => r.ms);
    if (quiet.length >= 3) calm.set(what, at(quiet, 0.5));
  }
  const near = band(all, calm, line - 0.2, line + 0.1), base = band(months, calm, 0, CALM);
  if (near.runs < ENOUGH || near.slower === null) return line;
  const bad = near.slower > SLOW || (near.spoiled > SPOILED && near.spoiled > 2 * base.spoiled);
  const waited = store.one("select count(*) n from machine where at >= ? and waiting > 0", from)!.n;
  if (!bad && waited === 0) return line;
  const next = Math.round(Math.min(MOST, Math.max(LEAST, line + (bad ? -STEP : STEP))) * 100) / 100;
  if (next === line) return line;
  store.tx(() => {
    store.set("zone.line", String(next));
    store.set("zone.moved", String(now));
    store.event("zone.line", "service", { from: line, to: next, runs: near.runs, slower: Math.round(near.slower! * 100) / 100, spoiled: Math.round(near.spoiled * 100) / 100, waited });
  });
  return next;
}
