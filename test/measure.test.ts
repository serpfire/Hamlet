import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { at, journeys, models, steps } from "../src/measure.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";

test("every step is stamped by itself: how long it waited, how long it took and how it went", async () => {
  let now = 1_000_000;
  const store = new Store(":memory:", () => now);
  const e = new Engine(store, { ...RULES, slots: 1 });
  e.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  let red = true;
  await new Runner(e, {
    turn: async (i) => ((now += 60_000), e.spent(i.key, 500, "opus"), { outcome: "finished", summary: "" }),
    check: async () => { now += 5_000; const ok = !red; red = false; return { ok, failures: ok ? [] : ["x"] }; },
  }).untilIdle();
  const all = new Map(steps(store, 1).map((s) => [s.step, s]));
  const { series, ...building } = all.get("Building")!;
  assert.deepEqual({ ...building, wait: 0 }, { step: "Building", runs: 3, failed: 0, wait: 0, work: 60_000, slow: 60_000, total: 180_000, tokens: 1500, before: null });
  assert.deepEqual([all.get("Testing a change")!.runs, all.get("Testing a change")!.failed, all.get("Testing a change")!.work], [3, 1, 5_000]);
  assert.deepEqual([series.parts.length, series.each, series.parts.at(-1), series.parts.filter((p) => p !== null).length], [24, 3_600_000, { runs: 3, failed: 0, typical: 60_000, slow: 60_000 }, 1]);
  assert.equal(all.get("Testing a change")!.series.parts.at(-1)!.failed, 1);
  assert.equal(all.get("Waiting for a free slot")!.slow, 130_000, "b waited while a was built twice");
  assert.deepEqual((models(store, 1) as any[]).map((m) => [m.step, m.model, m.runs, m.tokens]), [["Building", "opus", 3, 500]]);
  now += 86_400_001;
  assert.equal(steps(store, 1).length, 0);
});

test("the time from ready to live is kept apart by size, and compared with the time before", () => {
  const day = 86_400_000;
  let now = 10 * day;
  const store = new Store(":memory:", () => now);
  const e = new Engine(store, RULES);
  const go = (key: string, small: number, start: number, ms: number): void => {
    now = start;
    e.createSwarm(key, "g", [{ key: "t", title: "t", brief: "b", deps: [], files: [key], checks: ["true"] }]);
    store.run("insert into cars (task, sha, state, small) values (?, 'x', 'landed', ?)", `${key}/t`, small);
    now = start + ms;
    store.event("car.live", `${key}/t`);
  };
  go("a", 1, 10 * day, 1000);
  go("b", 1, 11 * day + 5, 400);
  go("c", 0, 11 * day + 5, 9000);
  now = 11 * day + 20_000;
  assert.deepEqual(journeys(store, 1).map((j) => [j.size, j.typical, j.before]), [["Small changes", 400, 1000], ["Larger changes", 9000, null]].map((x) => x));
});

test("shares are taken from the sorted list", () => {
  assert.deepEqual([at([], 0.5), at([3, 1, 2], 0.5), at([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)], [0, 2, 9]);
});

test("a span is cut into parts that hold every run once, both ends included, and a part with none is a gap and not zero", () => {
  const hour = 3_600_000, day = 24 * hour, now = 100 * day, store = new Store(":memory:", () => now);
  const ran = (key: string, ended: number, ms: number, outcome = "ok"): void => void store.run("insert into effects (key, kind, ref, data, state, queued, began, ended, outcome) values (?, 'check', 'x', '{}', 'done', ?, ?, ?, ?)", key, ended - ms, ended - ms, ended, outcome);
  ran("first", now - 7 * day, 1000), ran("before", now - 7 * day - 1, 9000), ran("edge", now - 6 * hour, 2000), ran("edge-", now - 6 * hour - 1, 4000), ran("last", now, 5000, "failed"), ran("joined", now, 7000, "joined");
  const of = (days: number) => steps(store, days).find((s) => s.step === "Testing a change")!, week = of(7);
  assert.deepEqual([week.series.parts.length, week.series.each, week.series.from], [28, 6 * hour, now - 7 * day]);
  assert.equal(week.series.parts.reduce((n, p) => n + (p?.runs ?? 0), 0), week.runs);
  assert.deepEqual(week.series.parts.flatMap((p, i) => (p === null ? [] : [[i, p.runs, p.failed, p.typical, p.slow]])), [[0, 1, 0, 1000, 1000], [26, 1, 0, 4000, 4000], [27, 2, 1, 2000, 5000]]);
  assert.deepEqual([1, 30, 90].map((d) => [of(d).series.parts.length, of(d).series.each]), [[24, hour], [30, day], [90, day]]);
  // A wait stands where it began, as the row counts it.
  store.run("insert into events (at, type, ref, data) values (?, 'car.joined', 'a', '{}'), (?, 'car.riding', 'a', '{}')", now - 2 * day, now - hour);
  const line = steps(store, 7).find((s) => s.step === "In line to land")!;
  assert.deepEqual([line.series.parts.findIndex((p) => p !== null), line.series.parts[20]], [20, { runs: 1, failed: 0, typical: 2 * day - hour, slow: 2 * day - hour }]);
});
