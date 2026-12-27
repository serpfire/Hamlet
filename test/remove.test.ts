import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import { rig, states, task, write } from "./queue-rig.ts";

test("the reason a change was taken out is asked of the orchestrator, kept and shown", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b") }), h = r.boot();
  const tools = makeTools(h.engine, h.queue, h.repo.project, {} as Plans, {} as Learning), call = (name: string, args: object, by: "owner" | "orchestrator" = "orchestrator") => callTool(tools, name, args, by) as any;
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b")]);
  await h.runner.untilIdle();
  for (const args of [{ task: "s/a" }, { task: "s/a", why: "  " }]) assert.throws(() => call("remove_change", args), /why is missing/);
  assert.equal(states(h.store).a, "queued");
  call("remove_change", { task: "s/a", why: "The owner wants it next week" });
  assert.match(call("explain", { task: "s/a" }), /taken out by the orchestrator: [Tt]he owner wants it next week/);
  assert.match(call("status", { swarm: "s" }).tasks[0].note, /next week/);
  assert.deepEqual(JSON.parse(h.store.one("select data from events where type = 'queue.remove'")!.data), { why: "The owner wants it next week", by: "orchestrator" });
  call("remove_change", { task: "s/b" }, "owner");
  assert.equal(states(h.store).b, "removed", "The owner's button asks for none");
});

test("what a change does that is the owner's still holds it when it is put back", async (t) => {
  const r = rig(t, () => ({ rules: { oneWay: { touches: [], paths: ["migrations/**"] } } }), { "x.txt": "0" }, { a: write("migrations/1.sql", "drop") }), h = r.boot();
  const tools = makeTools(h.engine, h.queue, h.repo.project, {} as Plans, {} as Learning);
  h.engine.createSwarm("s", "g", [task("a", [], ["migrations/1.sql"])]);
  await h.runner.untilIdle();
  callTool(tools, "remove_change", { task: "s/a", why: "wait" }, "orchestrator");
  assert.match(String(await callTool(tools, "requeue_change", { task: "s/a" }, "orchestrator")), /is held, since what it does is [Tt]he owner's/);
  assert.equal(states(h.store).a, "held");
});
