import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { NO_BAD, put, rig, states, task } from "./queue-rig.ts";

/** A change that breaks a landing check, and has done so as often as an agent gets to mend it. */
async function broken(t: TestContext) {
  const r = rig(t, () => ({ landChecks: [NO_BAD] }), { "x.txt": "0" }, { a: (cwd, turn) => put(cwd, "bad.txt", `bad ${turn}`)}), h = r.boot();
  const tools = makeTools(h.engine, h.queue, h.repo.project, {} as Plans, {} as Learning), call = async (name: string, args: object, by: "owner" | "orchestrator" = "orchestrator") => callTool(tools, name, args, by);
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a", [], ["bad.txt"])]);
  await h.runner.untilIdle();
  h.store.run("update cars set ejects = 3");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.equal(states(h.store).a, "ejected");
  return { r, h, call };
}

test("a change that was itself at fault goes back as it is only once main has moved, and it is said why it came back", async (t) => {
  const { r, h, call } = await broken(t);
  await assert.rejects(call("requeue_change", { task: "s/a" }), /was itself at fault: [\s\S]*fail on current main[\s\S]*neither it nor main has changed/);
  assert.equal(states(h.store).a, "ejected");
  assert.equal(JSON.parse(h.store.setting("fault.s/a")!).main, h.store.one("select base from batches order by id desc limit 1")!.base, "the main it was tested on");
  // Taking it out first is no way round that.
  await call("remove_change", { task: "s/a", why: "out of the way" });
  await assert.rejects(call("requeue_change", { task: "s/a" }), /was itself at fault/);
  assert.equal(states(h.store).a, "removed");
  h.queue.pause("look at it in line");
  // The owner's own button puts it back all the same.
  await call("requeue_change", { task: "s/a" }, "owner");
  assert.equal(states(h.store).a, "queued");
  await call("remove_change", { task: "s/a", why: "out of the way" });

  r.land("a peer lands", { "peer.txt": "1" });
  await h.repo.fetchMain();
  assert.match(String(await call("requeue_change", { task: "s/a" })), /was itself at fault[\s\S]*main has moved since[\s\S]*taken out by the orchestrator: out of the way/);
  assert.equal(states(h.store).a, "queued");
});

test("a change is not put back while its agent is at work on it, and once it was changed its old fault is forgotten", async (t) => {
  const { h, call } = await broken(t);
  h.queue.pause("look at it in line");
  await call("send_back", { task: "s/a", words: "try again" });
  await assert.rejects(call("requeue_change", { task: "s/a" }), /its agent is at work/);
  await h.runner.untilIdle();
  assert.equal(states(h.store).a, "queued");
  await call("remove_change", { task: "s/a", why: "not today" });
  assert.match(String(await call("requeue_change", { task: "s/a" })), /found no fault in it[\s\S]*not today/);
});

test("what the owner had taken out of the live app does not come back as it was, however far main moves", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: (cwd, turn) => { if (turn > 1) throw new Error("its agent gives up"); put(cwd, "a.txt", "a"); } }), h = r.boot();
  const tools = makeTools(h.engine, h.queue, h.repo.project, {} as Plans, {} as Learning);
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  await h.queue.undo("s/a", "it looks wrong", "fix");
  await h.runner.untilIdle().catch(() => {});
  h.store.run("update tasks set state = 'failed' where id = 's/a'");
  r.git(join(r.dir, "peer"), "pull", "-q", "origin", "main");
  r.land("a peer lands", { "peer.txt": "1" });
  await h.repo.fetchMain();
  await assert.rejects(async () => callTool(tools, "requeue_change", { task: "s/a" }, "orchestrator"), /taken out of the live app by [Tt]he owner[\s\S]*only once it is/);
});

test("one that was sent back in words, or before faults were kept, goes back in line only once it is changed, also after it was taken out", async () => {
  const project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project;
  for (const old of [false, true]) {
    const store = new Store(":memory:", () => 0), engine = new Engine(store, { ...RULES, slots: 0 }), queue = new Queue(engine, { project, upstreamNow: async () => "newer" } as unknown as Repo, {} as Checks);
    const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning), call = async (name: string, args: object, by: "owner" | "orchestrator" = "orchestrator") => callTool(tools, name, args, by);
    engine.createSwarm("s", "g", [task("a")]);
    store.run("update tasks set state = 'done', attempt = 1");
    store.run("insert into attempts (id, task, n, provider, state) values ('s/a#1', 's/a', 1, 'claude', 'passed')");
    store.run("insert into commits (task, base, sha, paths) values ('s/a', 'b', 'x', '[]')");
    store.run("insert into cars (task, sha, state, note) values ('s/a', 'x', ?, 'red on main')", old ? "ejected" : "queued");
    if (!old) await call("send_back", { task: "s/a", words: "the numbers are wrong" }, "owner");
    store.run("update tasks set state = 'failed'");
    await assert.rejects(call("requeue_change", { task: "s/a" }), /sent back to be changed, and has not been/);
    await call("remove_change", { task: "s/a", why: "out of the way" });
    await assert.rejects(call("requeue_change", { task: "s/a" }), old ? /red on main/ : /the numbers are wrong/);
    queue.pause("look at it in line");
    await call("requeue_change", { task: "s/a" }, "owner");
    assert.equal(store.one("select state from cars")!.state, "queued");
    // The owner took it as it is, so it can be put aside and back again.
    await call("remove_change", { task: "s/a", why: "for a minute" });
    assert.match(String(await call("requeue_change", { task: "s/a" })), /back in line/);
  }
});
