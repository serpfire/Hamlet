import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { entries } from "../src/answers.ts";
import { Engine, Refused, RULES, type TurnInput, type TurnResult } from "../src/engine.ts";
import { Queue } from "../src/queue.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";
import { deleteSwarm, dismissFinished, dismissSwarm, restoreSwarm } from "../src/swarms.ts";
// @ts-expect-error a page file, which has no types
import { sorted, tally } from "../ui/standing.js";

const task = (key: string, deps: string[] = []) => ({ key, title: key, brief: `do ${key}`, deps, files: [`src/${key}.ts`], checks: ["true"], source: `bead:bd-${key}` });
const project = { allowChecks: [], quickChecks: [], decided: [], tests: [], land: {}, buildChecks: [], landChecks: [], deploys: [], rules: RULES } as any;
function rig() {
  const engine = new Engine(new Store(":memory:", () => 0), { ...RULES, slots: 9 }), { store } = engine;
  const queue = new Queue(engine, { project } as any, {} as any);
  const put = (id: string, state: string, car?: string): void => {
    store.run("update tasks set state = ? where id = ?", state, id);
    if (car) store.run("insert into cars (task, sha, state) values (?, 'x', ?)", id, car);
  };
  const now = (id: string) => store.one("select t.state, c.state car from tasks t left join cars c on c.task = t.id where t.id = ?", id);
  return { engine, store, queue, put, now, hidden: (id: string) => store.one("select hidden from swarms where id = ?", id)!.hidden };
}

test("a dismissed swarm only leaves the list, and comes back by itself when work on it starts again", () => {
  const { engine, store, put, hidden } = rig();
  engine.createSwarm("s", "g", [task("a")]);
  assert.throws(() => dismissSwarm(engine, "s"), Refused);
  put("s/a", "done", "landed");
  store.run("update swarms set state = 'done'");
  dismissSwarm(engine, "s");
  assert.equal(hidden("s"), "dismissed");
  restoreSwarm(engine, "s");
  assert.equal(hidden("s"), null);
  assert.throws(() => restoreSwarm(engine, "s"), Refused);
  dismissSwarm(engine, "s");
  engine.addTasks("s", [task("b")]);
  assert.equal(hidden("s"), null);
  engine.pause("s");
  dismissSwarm(engine, "s");
  engine.resume("s");
  assert.equal(hidden("s"), null);
});

test("dismissing the finished ones leaves each that still has a change to land", () => {
  const { engine, store, put, hidden } = rig();
  for (const [id, state, car] of [["live", "done", "landed"], ["line", "done", "queued"], ["held", "done", "held"], ["out", "done", "removed"], ["gone", "dropped", "ejected"], ["going", "running", undefined]] as const) {
    engine.createSwarm(id, "g", [task("a")]);
    put(`${id}/a`, state, car);
    if (state !== "running") store.run("update swarms set state = 'done' where id = ?", id);
  }
  assert.equal(dismissFinished(engine), "3 swarms dismissed");
  assert.deepEqual(["live", "line", "held", "out", "gone", "going"].map(hidden), ["dismissed", null, null, "dismissed", "dismissed", null]);
});

test("deleting a swarm ends its work, keeps what is live, and leaves its answers in the log", () => {
  const { engine, store, queue, put, now, hidden } = rig();
  engine.createSwarm("s", "g", ["live", "again", "line", "held", "bad", "busy", "next"].map((k) => task(k, k === "next" ? ["busy"] : [])));
  engine.createSwarm("other", "g", [task("a")]);
  const asked = engine.ask("s/busy", "Which colour?", ["Red", "Blue"], "Red"), old = engine.ask("s/live", "Which name?", ["A", "B"], "A");
  store.run("update decisions set stage = 'owner'");
  engine.answer(old, "B");
  put("s/live", "done", "landed"), put("s/again", "running", "landed"), put("s/line", "done", "queued"), put("s/held", "done", "held"), put("s/bad", "failed");
  engine.setFocus("s");
  deleteSwarm(engine, queue, "s");
  assert.deepEqual([now("s/live"), now("s/again")].map((x) => [x!.state, x!.car]), [["done", "landed"], ["done", "landed"]]);
  assert.deepEqual([now("s/line"), now("s/held")].map((x) => [x!.state, x!.car]), [["dropped", "removed"], ["dropped", "removed"]]);
  assert.deepEqual(["s/bad", "s/busy", "s/next"].map((t) => now(t)!.state), ["dropped", "dropped", "dropped"]);
  assert.equal(now("other/a")!.state, "running");
  assert.equal(store.one("select count(*) n from effects where state != 'done' and ref like 's/%' and kind = 'turn'")!.n, 0);
  assert.deepEqual([hidden("s"), engine.focus], ["deleted", null]);
  const log = entries(store);
  assert.equal(log.find((e) => e.id === old)!.answer, "B");
  assert.ok(log.some((e) => e.id === asked));
  for (const again of [() => engine.resume("s"), () => engine.addTasks("s", [task("z")]), () => restoreSwarm(engine, "s"), () => deleteSwarm(engine, queue, "s"), () => queue.requeue("s/line"), () => queue.sendBack("s/line", "go on")]) assert.throws(again, Refused);
});

test("a swarm with a change in a batch is not deleted, and nothing of it changes", () => {
  const { engine, queue, put, now, hidden } = rig();
  engine.createSwarm("s", "g", [task("a"), task("b")]);
  put("s/a", "done", "batched");
  assert.throws(() => deleteSwarm(engine, queue, "s"), /going live now/);
  assert.deepEqual([hidden("s"), now("s/b")!.state], [null, "running"]);
});

test("deleting stops the agent that is at work, and its late answer changes nothing", async () => {
  const { engine, queue, now } = rig();
  engine.createSwarm("s", "g", [task("a")]);
  let ended = false;
  const turn = (_: TurnInput, signal: AbortSignal) => new Promise<TurnResult>((resolve) => signal.addEventListener("abort", () => ((ended = true), resolve({ outcome: "finished", summary: "late" }))));
  const alive = setInterval(() => {}, 1000), idle = new Runner(engine, { turn, check: async () => ({ ok: true, failures: [] }) }).untilIdle();
  await new Promise((r) => setTimeout(r, 5));
  deleteSwarm(engine, queue, "s");
  await idle;
  clearInterval(alive);
  assert.deepEqual([ended, now("s/a")!.state], [true, "dropped"]);
});

test("only the owner can delete a swarm", async () => {
  const { engine, queue, hidden } = rig();
  engine.createSwarm("s", "g", [task("a")]);
  const tools = makeTools(engine, queue, project, {} as any, {} as any);
  await assert.rejects(async () => callTool(tools, "delete_swarm", { swarm: "s" }, "orchestrator"), /only [Tt]he owner/);
  await callTool(tools, "delete_swarm", { swarm: "s" }, "owner");
  assert.equal(hidden("s"), "deleted");
});

test("the page counts each task once, and lists a swarm in one place", () => {
  const t = (swarm: string, state: string, car: string | null = null) => ({ swarm, state, car });
  const state = {
    swarms: [{ id: "a", goal: "Ships the thing", state: "running", hidden: null }, { id: "f", goal: "Fixes it", state: "running", hidden: null }, { id: "p", goal: "Later", state: "paused", hidden: null }, { id: "l", goal: "All live", state: "done", hidden: null },
      { id: "w", goal: "Waits", state: "done", hidden: null }, { id: "d", goal: "Put away", state: "done", hidden: "dismissed" }, { id: "x", goal: "Gone", state: "done", hidden: "deleted" }],
    tasks: [t("a", "running", "ejected"), t("a", "waiting"), t("a", "open"), t("a", "done", "landed"), t("a", "done", "batched"), t("a", "done", "held"), t("a", "done", "ejected"), t("a", "done", "removed"), t("a", "done"), t("a", "dropped"), t("f", "failed"), t("w", "done", "queued"), t("l", "done", "landed")],
  };
  assert.deepEqual(tally(state.swarms[0], state), { all: 9, working: 2, failed: 0, open: 1, live: 1, landing: 1, line: 2, other: 2 });
  const names = (words?: string) => Object.fromEntries(Object.entries(sorted(state, words)).map(([k, v]: any) => [k, v.map((w: any) => w.id)]));
  assert.deepEqual(names(), { running: ["f", "a"], paused: ["p"], finished: ["w", "l"], dismissed: ["d"] });
  assert.deepEqual(names("THE ships"), { running: ["a"], paused: [], finished: [], dismissed: [] });
});
