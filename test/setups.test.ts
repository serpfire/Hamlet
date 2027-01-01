import assert from "node:assert/strict";
import { test } from "node:test";
import { switches } from "../src/setups.ts";
import { Store } from "../src/store.ts";

function fresh() {
  let now = 0;
  const store = new Store(":memory:", () => now);
  const turn = (setup: object, type = "worker.turn", more: object = {}): void => { now += 1; store.event(type, "s/t#1", { ...more, setup: { provider: "claude", model: "opus-1", effort: "high", version: "2.1.0", ...setup } }); };
  return { store, turn, found: () => switches(store).map((s) => [s.title, s.at, s.system]) };
}

test("a switch is told once three turns in a row ran on the new one, from the first of them", () => {
  const { turn, found } = fresh();
  turn({}), turn({}), turn({ model: "opus-2" }), turn({}), turn({ model: "opus-2" }), turn({ model: "opus-2" });
  assert.deepEqual(found(), [], "builders that were at work already still end on the old one");
  turn({ model: "opus-2" }), turn({ model: "opus-2" }), turn({ model: null });
  assert.deepEqual(found(), [["Builders on Claude: opus-2, before opus-1", 5, "building"]]);
});

test("an effort, a version and the number of agents are switches too, each with an id of its own", () => {
  const { store, turn, found } = fresh();
  turn({}, undefined, { limit: 4 }), [1, 2, 3].forEach(() => turn({ effort: "low", version: "2.2.0" }, undefined, { limit: 8 }));
  assert.deepEqual(found().map(([title]) => title), ["Agents at once: 8, before 4", "Claude Code 2.2.0, before 2.1.0", "Builders on Claude: low effort, before high"]);
  assert.equal(new Set(switches(store).map((s) => s.id)).size, 3);
});

test("turns that were at work before a switch and end after it tell of no switch back", () => {
  const { turn, found } = fresh(), begun = (ms: number) => ({ ms });
  turn({}), [1, 2, 3].forEach(() => turn({ version: "2.2.0" }, "worker.review", { reviewer: "plain", ...begun(0) }));
  [1, 2, 3, 4].forEach((n) => turn({}, "worker.turn", begun(10 + n)));
  turn({ version: "2.2.0" });
  assert.deepEqual(found(), [["Claude Code 2.2.0, before 2.1.0", 2, "building"]]);
  [1, 2, 3].forEach(() => turn({}, "worker.turn", begun(0)));
  assert.deepEqual(found().map(([title]) => title), ["Claude Code 2.2.0, before 2.1.0", "Claude Code 2.1.0, before 2.2.0"], "a real one back is told");
});

test("reviewers that switch together are one switch, and a tool that only reviewers use is judged by what they find", () => {
  const { store, turn, found } = fresh(), review = (reviewer: string, model: string): void => turn({ provider: "codex", model, version: model }, "worker.review", { reviewer });
  turn({}), ["old", "new", "new", "new"].forEach((model) => ["plain", "deep", "wide"].forEach((name) => review(name, model)));
  assert.deepEqual(found().map(([title, , system]) => [title, system]), [["Codex new, before old", "reviewing"], ["Reviewers: new, before old", "reviewing"]]);
  assert.deepEqual(new Set(switches(store).map((s) => s.measure)), new Set(["review-problems"]));
  // One that goes back and forth on the same day is told each time.
  ["old", "new"].forEach((model) => [1, 2, 3].forEach(() => turn({ provider: "codex", model, version: "new" }, "worker.review", { reviewer: "deep" })));
  assert.deepEqual(found().slice(2).map(([title]) => title), ["The reviewer deep: old, before new", "The reviewer deep: new, before old"]);
});

test("each reviewer and each provider is followed by itself, and one on trial is not", () => {
  const { turn, found } = fresh();
  const review = (reviewer: string, model: string, shadow = false): void => turn({ provider: "codex", model, version: "0.80.0" }, "worker.review", { reviewer, shadow });
  turn({}), [1, 2, 3].forEach(() => (review("plain", "gpt-1"), review("deep", "gpt-2"), review("new", "gpt-3", true)));
  assert.deepEqual(found(), [], "another model of another reviewer is no switch");
  [1, 2, 3].forEach(() => (review("deep", "gpt-4"), review("new", "gpt-4", true)));
  assert.deepEqual(found().map(([title, , system]) => [title, system]), [["The reviewer deep: gpt-4, before gpt-2", "reviewing"]]);
});

test("turns from before this was written down say nothing", () => {
  const { store, found } = fresh();
  ["opus-1", "opus-2", "opus-2", "opus-2"].forEach((ran) => store.event("worker.turn", "s/t#1", { ran }));
  assert.deepEqual(found(), []);
});
