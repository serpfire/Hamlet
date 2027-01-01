import assert from "node:assert/strict";
import { test } from "node:test";
import { paired } from "../src/paired.ts";

const some = (n: number, of: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => of(i));

test("less in every case is better, and turned round it is worse", () => {
  const was = some(12, (i) => 5 + i), now = was.map((x) => x - 1);
  assert.equal(paired(was, now).state, "better");
  assert.equal(paired(now, was).state, "worse");
  assert.deepEqual(paired(was, now), paired(was, now), "the same numbers give the same answer");
});

test("fewer than six cases that differ say nothing, and the same version never differs from itself", () => {
  const was = some(40, () => 1);
  assert.deepEqual(paired(was, was.map((x, i) => (i < 5 ? 0 : x))), { state: "unsure", was: 1, now: 35 / 40, least: null, cases: 40 });
  assert.equal(paired(was, was.map((x, i) => (i < 6 ? 0 : x))).state, "better");
  assert.equal(paired(was, was).state, "unsure");
  assert.equal(paired([], []).state, "unsure");
  assert.throws(() => paired([1], []));
});

test("without a real difference luck is taken for one in few of 100 tries, and a clear one is seen", () => {
  let a = 7;
  const random = (): number => (a = (a * 48271) % 2147483647) / 2147483647, solves = (p: number): number => [1, 2, 3].filter(() => random() > p).length / 3;
  const told = (gain: number): number => some(200, () => 0).filter(() => { const hard = some(40, () => random()); return paired(hard.map((h) => solves(0.4 + 0.4 * h)), hard.map((h) => solves(0.4 + 0.4 * h + gain))).state !== "unsure"; }).length;
  assert.ok(told(0) <= 20, `${told(0)} of 200`);
  assert.ok(told(0.2) >= 150, `${told(0.2)} of 200`);
});
