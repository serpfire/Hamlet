import assert from "node:assert/strict";
import { test } from "node:test";
import { Counts, judge } from "../src/before-after.ts";
import { needed, verdict } from "../src/luck.ts";
import { Store } from "../src/store.ts";

const many = (n: number, of: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => of(i));

test("a fall that this measure makes by itself on other dates is not called better", () => {
  const steady = many(120, (i) => 3 + (i % 2)), after = many(20, (i) => 1 + (i % 2));
  assert.equal(judge(steady, after, 100).state, "better");
  // Up and down by itself every hundred tasks, and at its height when the change goes live.
  const waves = many(120, (i) => (Math.floor(i / 20) % 2 === 1 ? 3 + (i % 2) : 1 + (i % 2)));
  assert.equal(judge(waves, after, 100).state, "unsure");
  assert.ok(judge(waves, after, 100).least > judge(steady, after, 100).least);
});

test("a log too short to show how a measure moves takes a usual move for it, so only a large fall counts", () => {
  const before = many(20, (i) => 4 + (i % 2));
  assert.equal(judge(before, many(20, (i) => 3 + (i % 2)), 100).state, "unsure", "luck alone would call this better");
  assert.equal(judge(before, many(20, () => 1), 100).state, "better");
  assert.equal(judge(many(20, () => 1), before, 100).state, "worse");
});

test("what is said to be needed is seen most of the time, by the numbers alone", () => {
  assert.equal(needed([0, 0], [0, 0]), 1, "nothing to lower");
  assert.equal(needed([5, 0, 0, 0], [0, 0, 0, 0]), 1, "one burst says nothing");
  assert.equal(needed(many(40, (i) => (i < 3 ? 1 : 0)), many(40, (i) => (i < 10 ? 1 : 0))), 1, "of three, even none left is luck");
  // Groups whose real fall is what is said to be needed. A bar set too low or too high shows here.
  let seed = 7, seen = 0;
  const dice = (): number => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647, group = (each: number): number[] => many(40, () => many(5, () => (dice() < 0.25 ? 3 : 0)).reduce((n, x) => n + (dice() < each ? x : 0), 0));
  for (let i = 0; i < 100; i += 1) { const was = group(1), fall = needed(was, group(1)); if (verdict(was, group(1 - fall)) === "better") seen += 1; }
  assert.ok(seen >= 65 && seen <= 97, `${seen} of 100`);
  assert.ok(needed(many(40, (i) => i % 3), many(40, (i) => i % 3)) < needed(many(20, (i) => i % 3), many(20, (i) => i % 3)), "more tasks see less");
});

test("counts are cut into pieces of five tasks around an event, back to the start of the log and never beyond", () => {
  let now = 0;
  const store = new Store(":memory:", () => now), counts = new Counts(store);
  const tasks = (n: number, red: (i: number) => boolean): void => { for (let i = 0; i < n; i += 1) { now += 60_000; if (red(i)) store.event("checks.ended", `s/t${i}#1`, { ok: false }); store.event("task.done", `s/t${i}`); } };
  const step = (minutes: number): void => void store.run("insert into effects (key, kind, ref, data, state, began, ended) values (?, 'turn', 's/t#1', '{}', 'done', ?, ?)", `k${now}`, now - minutes * 60_000, now);
  store.event("checks.ended", "s/early#1", { ok: false });
  tasks(5, () => false), step(7), tasks(7, (i) => i === 0);
  now += 1;
  const at = counts.finished(now);
  tasks(3, () => true), store.event("checks.ended", "s/last#1", { ok: false });
  assert.deepEqual(counts.around(["red-checks"], at, 1000, 1000), { was: [1, 0], now: [] }, "the two oldest are left out, and what came with them");
  tasks(3, () => false);
  assert.deepEqual(counts.around(["red-checks"], at, 5, 5), { was: [0], now: [4] }, "read again once another task has finished");
  assert.deepEqual(counts.around(["agent-minutes", "red-checks"], at, 10, 5), { was: [8, 0], now: [4] });
  assert.deepEqual([counts.tasks(at, 2, 1).was.map((t) => t.ref), counts.tasks(at, 2, 1).now.length], [["s/t5", "s/t6"], 1]);
});
