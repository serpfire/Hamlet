import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";

const project = { allowChecks: ["true"], quickChecks: ["true"], track: null } as unknown as Project;
const task = (key: string, files: string[], deps: string[] = [], brief = "b") => ({ key, title: key, brief, deps, files, checks: ["true"] });
function hamlet() {
  const store = new Store(":memory:", () => 1000), engine = new Engine(store, { ...RULES, slots: 0 }), tools = makeTools(engine, {} as Queue, project, {} as Plans, {} as Learning);
  const call = (name: string, args: object, by = "orchestrator"): Promise<unknown> => Promise.resolve(callTool(tools, name, args, by));
  const landed = (id: string, state: string, paths: string[]) => (store.run("update tasks set state = 'done' where id = ?", id), store.run("insert into commits (task, base, sha, paths) values (?, 'b', 'x', ?)", id, JSON.stringify(paths)), store.run("insert into cars (task, sha, state) values (?, 'x', ?)", id, state));
  return { store, engine, call, landed };
}

test("a new swarm that shares files with open work starts all the same, and its planner is told with what", async () => {
  const h = hamlet();
  await h.call("create_swarm", { id: "old", goal: "g", tasks: [task("api", ["api/src/a.js", "api/src/b.js"]), task("ui", ["ui/**"])] });
  const said = String(await h.call("create_swarm", { id: "new", goal: "g", tasks: [task("one", ["api/src/a.js"]), task("two", ["ui/home/x.vue", "docs/a.md"]), task("three", ["free.js"])] }));
  assert.match(said, /^Other open work may change the same files\. Nothing is held back/);
  assert.deepEqual(said.split("\n").slice(1), ["- one and old/api (planned): api/src/a.js", "- two and old/ui (planned): ui/home/x.vue"]);
  assert.equal(h.store.one("select count(*) n from tasks where swarm = 'new'")!.n, 3, "it is a warning, not a block");
  assert.equal(await h.call("create_swarm", { id: "apart", goal: "g", tasks: [task("one", ["other.js"])] }), undefined);
});

test("tasks of one swarm are left to the plan rules, and dropped or live work is no longer open", async () => {
  const h = hamlet();
  await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x/a.js"]), task("live", ["x/live.js"]), task("gone", ["x/gone.js"]), task("line", ["x/planned.js"])] });
  assert.equal(await h.call("add_tasks", { swarm: "s", tasks: [task("b", ["x/a.js"], ["a"])] }), undefined);
  h.landed("s/live", "landed", ["x/live.js"]), h.landed("s/line", "queued", ["x/really.js"]);
  h.store.run("update tasks set state = 'dropped' where id = 's/gone'");
  assert.equal(await h.call("create_swarm", { id: "t", goal: "g", tasks: [task("c", ["x/live.js", "x/gone.js", "x/planned.js"])] }), undefined);
  assert.match(String(await h.call("create_swarm", { id: "u", goal: "g", tasks: [task("d", ["x/really.js"])] })), /- d and s\/line \(finished, not landed yet\): x\/really\.js/);
  for (const state of ["held", "batched", "ejected"]) {
    h.store.run("update cars set state = ? where task = 's/line'", state);
    assert.match(String(await h.call("add_tasks", { swarm: "t", tasks: [task(`e-${state}`, ["x/really.js"], ["c"])] })), /and s\/line/, state);
    h.store.run("update tasks set state = 'dropped' where key = ?", `e-${state}`);
  }
});

test("quick changes, whose files are not listed, are compared by the files their words name, both ways", async () => {
  const h = hamlet();
  const first = await h.call("quick_change", { ask: "Fix the total in frontend/src/total.js" });
  assert.equal(first, "quick-1/change", "with nothing to tell the answer is as it was");
  assert.match(String(await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["frontend/src/**"])] })), /- a and quick-1\/change \(planned\): frontend\/src\/total\.js/);
  assert.match(String(await h.call("quick_change", { ask: "Again: frontend/src/total.js" })), /^quick-2\/change\n\nOther open work[^]*- change and quick-1\/change/);
  assert.equal(await h.call("quick_change", { ask: "Something with no file" }), "quick-3/change");
  assert.equal(await h.call("quick_change", { ask: "By hand: frontend/src/total.js" }, "owner"), "quick-4/change", "the page takes the name as it is");
});

test("a task whose files are changed is compared too, and a long list is cut with how many more there are", async () => {
  const h = hamlet();
  for (let i = 0; i < 10; i += 1) h.engine.createSwarm(`s${i}`, "g", [task("a", ["shared/x.js"])]);
  h.engine.createSwarm("t", "g", [task("a", ["mine.js"])]);
  assert.equal(await h.call("edit_task", { task: "t/a", title: "Only its name" }), undefined);
  const said = String(await h.call("edit_task", { task: "t/a", files: "shared/x.js" }));
  assert.deepEqual([said.split("\n").length, said.split("\n").at(-1)], [10, "- and 2 more"]);
});
