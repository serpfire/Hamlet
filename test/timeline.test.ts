import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { steps } from "../src/measure.ts";
import { Store } from "../src/store.ts";
import { batchRun, runOf, slowest } from "../src/timeline.ts";

const MIN = 60_000;

/** A task whose story is written minute by minute, as the harness writes it down. */
function story() {
  let now = 0;
  const store = new Store(":memory:", () => now), e = new Engine(store, { ...RULES, slots: 0 });
  e.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: `Title ${key}`, brief: "b", deps: [], files: [key], checks: ["true"] })));
  store.run("delete from events");
  const at = (minute: number): void => void (now = minute * MIN);
  const did = (minute: number, type: string, ref: string, data: object = {}): void => (at(minute), store.event(type, ref, data));
  let n = 0;
  const step = (kind: string, from: number, to: number | null, outcome: string | null = "ok", ref = "s/a#1", data = "{}"): void =>
    void store.run("insert into effects (key, kind, ref, data, state, queued, began, ended, outcome) values (?, ?, ?, ?, 'done', ?, ?, ?, ?)", kind === "land" ? `batch:${ref}:${n += 1}` : `${ref}:${kind}:${n += 1}`, kind, ref, data, from * MIN, from * MIN, to === null ? null : to * MIN, outcome);
  const told = (run = runOf(store, "s/a")!) => run.spans.map((s) => [s.at / MIN, s.ms / MIN, s.kind, s.what]);
  return { store, at, did, step, told };
}

test("a run is one strip with no gap in it, from its start until it is live", () => {
  const { store, did, step, told } = story();
  did(0, "task.ready", "s/a");
  step("turn", 2, 8), step("check", 8, 9, "failed"), step("turn", 9, 10), step("check", 10, 11);
  did(9.5, "look.taken", "s/a#1");
  did(11, "look.waits", "s/a");
  did(20, "tour.answered", "s/a", { item: { ask: "Is this right?", answer: "Yes" } });
  step("review", 21, 25, "found problems");
  did(25, "finding.raised", "s/a", { state: "proven", shadow: false, problem: "x is null", short: "The total can be missing" });
  did(25, "finding.raised", "s/a", { state: "minor", shadow: false, problem: "a name" }), did(25, "finding.raised", "s/a", { state: "proven", shadow: true, problem: "a trial" });
  step("turn", 25, 28), step("review", 28, 30);
  did(30, "task.done", "s/a"), did(30, "car.joined", "s/a", { held: false });
  did(33, "batch.started", "1", { cars: ["s/a", "s/b"] }), did(33, "car.riding", "s/a", { batch: 1 }), did(33, "batch.moved", "1", { state: "building" });
  did(34, "batch.moved", "1", { state: "checking" }), did(40, "batch.moved", "1", { state: "blaming" });
  did(42, "batch.blamed", "1", { guilty: ["s/b"] }), did(42, "batch.moved", "1", { state: "building" }), did(42.5, "batch.moved", "1", { state: "checking" });
  did(50, "batch.moved", "1", { state: "pushing" }), did(50, "car.landed", "s/a", { batch: 1 }), did(51, "batch.moved", "1", { state: "deploying" });
  did(54, "batch.ended", "1", { state: "done", note: "" }), did(54, "car.live", "s/a", { batch: 1 });
  store.run("insert into cars (task, sha, state, small) values ('s/a', 'x', 'landed', 0)");
  assert.deepEqual(told(), [[0, 2, "wait", "Waited for a free place"], [2, 9, "build", "Built"], [11, 10, "you", "Waited for you"], [21, 4, "check", "Review found 1 problem"], [25, 3, "build", "Fixed it"],
    [28, 2, "check", "Review passed"], [30, 3, "wait", "In line to land"], [33, 17, "land", "Tested in batch 1"], [50, 4, "land", "Deployed"]]);
  const run = runOf(store, "s/a")!;
  assert.equal(run.spans[1].note, "Looked at the page once. Its checks failed once");
  assert.deepEqual([run.spans[2].note, run.spans[2].answer], ["Is this right?", "Yes"]);
  assert.deepEqual(run.spans[3].list, [{ text: "The total can be missing" }], "only what stopped it, in the plain line");
  assert.match(run.spans[7].note!, /Another change broke a test run/);
  assert.deepEqual([run.end, run.good, run.ms], ["Live", true, 54 * MIN]);
  const batch = batchRun(store, 1)!;
  assert.deepEqual(batch.spans.map((s) => [s.at / MIN, s.ms / MIN, s.what, s.bad ?? false]), [[33, 1, "2 changes put together", false], [34, 6, "Tests failed", true], [40, 2, "Found what broke them", false], [42, 8, "Tests passed with the other 1", false], [50, 4, "Deployed", false]]);
  assert.deepEqual([batch.of, batch.live, batch.end, batch.spans[2].list], [2, 1, "Live", [{ text: "Title b", task: "s/b" }]]);
  const { changes, typical, runs } = slowest(store, 1, false) as any;
  assert.deepEqual([changes, typical, runs[0].task, slowest(store, 1, true)], [1, 54 * MIN, "s/a", { changes: 0, typical: 0, totals: {}, runs: [] }]);
});

test("a run that goes on ends now, and says what it is doing", () => {
  const { store, at, did, step, told } = story();
  assert.equal(runOf(store, "s/a"), null, "one that never could start has no time");
  did(0, "task.ready", "s/a"), step("turn", 0, null, null), at(7);
  assert.deepEqual(told(), [[0, 7, "build", "Being built"]]);
  assert.deepEqual([runOf(store, "s/a")!.end, runOf(store, "s/a")!.spans[0].going], [null, true]);
});

test("a try that stops, a wait for help and a change that is sent back are each told once", () => {
  const { store, at, did, step, told } = story();
  did(0, "task.ready", "s/a"), step("turn", 0, 5), did(5, "attempt.failed", "s/a#1", { why: "it ran out of turns\nmore" }), did(5, "task.failed", "s/a", { why: "it ran out of turns" });
  did(15, "task.reopened", "s/a"), step("turn", 16, 20, "ok", "s/a#2"), step("review", 20, 21, "ok", "s/a#2");
  did(21, "car.joined", "s/a", { held: false }), did(22, "car.riding", "s/a", { batch: 1 }), did(30, "car.ejected", "s/a", { why: "Its checks passed alone but fail on current main:\n$ x" }), did(30, "task.sent-back", "s/a", { why: "" });
  step("turn", 31, 33, "ok", "s/a#2"), at(33);
  assert.deepEqual(told(), [[0, 5, "build", "This try was stopped"], [5, 10, "wait", "Stopped and needed help"], [15, 1, "wait", "Waited for a free place"], [16, 4, "build", "Built again"], [20, 1, "check", "Review passed"],
    [21, 1, "wait", "In line to land"], [22, 8, "land", "Sent back by batch 1"], [30, 1, "wait", "Waited for its builder"], [31, 2, "build", "Fixed what sent it back"]]);
  const [stopped, help, , , , , back] = runOf(store, "s/a")!.spans;
  assert.deepEqual([stopped.note, help.note, back.note], ["It ran out of turns", undefined, "Its tests failed on the newest code"]);
});

test("a change that was opened again after it was live counts only the time it was worked on", () => {
  const { store, did, step } = story();
  did(0, "task.ready", "s/a"), step("turn", 0, 5), did(5, "car.live", "s/a", {});
  did(100, "task.sent-back", "s/a", { why: "" }), step("turn", 100, 104), did(104, "car.live", "s/a", {});
  store.run("insert into cars (task, sha, state) values ('s/a', 'x', 'landed')");
  assert.equal(runOf(store, "s/a")!.ms, 9 * MIN);
  assert.equal(runOf(store, "s/a", true)!.ms, 5 * MIN, "Numbers counts until it was first live");
});

test("Numbers counts the time a screen waited for the owner", () => {
  const { store, at, did, step } = story();
  did(0, "look.waits", "s/a"), step("check", 47, 48), at(50);
  assert.equal(steps(store, 1).find((s) => s.step === "Waiting for the owner")!.wait, 47 * MIN);
});
