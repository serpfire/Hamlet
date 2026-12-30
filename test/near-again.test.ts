// The nearby tests of work that has not changed since they passed are not run again, but for a quick change, which lands before every suite has run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Near } from "../src/near.ts";
import { Store } from "../src/store.ts";

/** Counts the runs. `tree` is what the work holds, and `passes` how the tests end. */
function near() {
  const store = new Store(":memory:", () => 0), now = { tree: "t1", passes: true as boolean | null, runs: 0 };
  const repo = { fetchMain: async () => "main", stacked: async () => "head", at: async () => "/tmp/none", changed: async () => ["a.js"], drop: async () => {}, list: async () => [] };
  const checks = { lists: { write: async () => ({ files: [] }) }, once: async () => (now.runs += 1, { passed: now.passes, out: "" }) };
  const found = new Near({ store, clocks: new Map() } as any, { planning: { near: "node near.mjs" } } as any, repo as any, checks as any);
  const look = (more: object = {}) => found.broken({ task: "s/a", attempt: "s/a#1", base: "main", sha: "sha", tree: now.tree, small: false, ...more }, new AbortController().signal);
  return { now, look };
}

test("work that is as it was when its nearby tests passed is not tested again in the same try", async () => {
  const { now, look } = near();
  assert.deepEqual([await look(), await look(), now.runs], [null, null, 1]);
  now.tree = "t2";
  await look();
  assert.equal(now.runs, 2, "any edit of the builder's runs them again");
  now.tree = "t1";
  await look();
  assert.equal(now.runs, 3, "only the last run counts, not one before other work");
  await look({ attempt: "s/a#2" });
  assert.equal(now.runs, 4, "a new try begins afresh");
});

test("a run that did not pass is no pass", async () => {
  const { now, look } = near();
  now.passes = null;
  await look(), await look();
  assert.equal(now.runs, 2);
});

test("a quick change is tested each time, since it lands before the slow suites have run", async () => {
  const { now, look } = near();
  await look({ small: true }), await look({ small: true });
  assert.equal(now.runs, 2);
});
