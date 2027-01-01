import assert from "node:assert/strict";
import { test } from "node:test";
import { falseVerdicts, words } from "../src/false-verdicts.ts";
import { Store } from "../src/store.ts";

/** A log of tasks a minute apart, each with as many red checks as `red` says. */
function log(tasks: number, red: (i: number) => number): Store {
  let now = 0;
  const store = new Store(":memory:", () => now);
  store.tx(() => { for (let i = 0; i < tasks; i += 1) { now += 60_000; for (let n = 0; n < red(i); n += 1) store.event("checks.ended", `s/t${i}#1`, { ok: false }); store.event("task.done", `s/t${i}`); } });
  return store;
}

test("a measure that goes up and down by itself fools luck alone, and the page's own rule far less", () => {
  const [found, ...more] = falseVerdicts(log(1200, (i) => (Math.floor(i / 100) % 2 === 1 ? 2 : 1) * (i % 2)), 20);
  assert.deepEqual([found.measure, found.dates, more], ["red-checks", 20, []], "what never happened is left out");
  assert.ok(found.luck >= 12 && found.now <= 4, JSON.stringify(found));
  assert.match(words([found]), /By luck alone, as before this rule: \d+ of 100/);
});

test("too short a log says so", () => {
  assert.match(words(falseVerdicts(log(150, () => 1))), /it takes 200/);
  assert.equal(falseVerdicts(log(200, (i) => i % 2))[0].dates, 1);
});
