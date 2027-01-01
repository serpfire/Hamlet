import assert from "node:assert/strict";
import { test } from "node:test";
import { bands, lineNow, sample, tune } from "../src/pace.ts";
import { Store } from "../src/store.ts";

const HOUR = 3_600_000, MINUTE = 60_000;
function machine() {
  const at = { now: 100 * 24 * HOUR }, store = new Store(":memory:", () => at.now);
  /** Test runs of five minutes on a calm machine, `slower` times that at this load, one after another. */
  const run = (times: number, load: number, slower = 1, spoiled = 0, waiting = 0): void => {
    for (let i = 0; i < times; i += 1) {
      const ms = 5 * MINUTE * slower;
      for (let m = 0; m * MINUTE < ms; m += 1) (sample(store, { load, free: 0.6, agents: 2, tests: 1, waiting }), (at.now += MINUTE));
      store.event("zone.ran", "service", { what: "npm test", width: 8, landing: false, waited: 0, ms, spoiled: i < spoiled });
      at.now += 2 * MINUTE;
    }
  };
  return { at, store, run };
}

test("each load is set beside the same test's time on a calm machine", () => {
  const { store, run } = machine();
  run(10, 0.4);
  run(4, 0.9, 1.2);
  run(4, 1.3, 2, 1);
  assert.deepEqual(bands(store, 7).map((b) => [b.from, b.runs, b.slower, b.spoiled]), [[0, 10, 1, 0], [0.8, 4, 1.2, 0], [1.2, 4, 2, 0.25]]);
});

test("the line goes up a step only when work waited and runs near it stay quick, and never twice in a day", () => {
  const { at, store, run } = machine();
  run(10, 0.4);
  run(19, 0.95, 1.2, 0, 1);
  assert.equal(tune(store, 1), 1, "19 runs are too few");
  run(1, 0.95, 1.2, 0, 1);
  assert.equal(tune(store, 1), 1.1);
  run(5, 1.05, 1.2, 0, 1);
  assert.equal(tune(store, 1), 1.1);
  at.now += 24 * HOUR;
  assert.equal(tune(store, 1), 1.1, "the runs from before the move say nothing of the new line");
  assert.equal(lineNow(store, 1), 1.1);
});

test("the runs are read no more often for many commands than for one, since the line is looked at four times a minute", () => {
  const { store, run } = machine(), { all } = store;
  run(10, 0.4);
  for (let i = 0; i < 30; i += 1) store.event("zone.ran", "service", { what: `npm run part${i}`, width: 8, landing: false, waited: 0, ms: 60_000, spoiled: false });
  let reads = 0;
  store.all = ((sql: string, ...more: never[]) => ((reads += sql.includes("zone.ran") ? 1 : 0), all.call(store, sql, ...more))) as typeof all;
  tune(store, 1);
  assert.ok(reads > 0 && reads <= 2, `${reads} times`);
});

test("with nothing waiting the line stays, and slow or spoiled runs bring it down", () => {
  const idle = machine();
  idle.run(10, 0.4);
  idle.run(25, 0.95, 1.1);
  assert.equal(tune(idle.store, 1), 1);
  const slow = machine();
  slow.run(10, 0.4);
  slow.run(25, 0.95, 1.8);
  assert.equal(tune(slow.store, 1), 0.9);
  const spoiled = machine();
  spoiled.run(10, 0.4);
  spoiled.run(25, 0.95, 1.1, 5);
  assert.equal(tune(spoiled.store, 1), 0.9);
});
