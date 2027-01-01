// The owner puts a change back in line as it is while its agent mends it, and the agent is done while the older version is on its
// way.
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { until } from "./landing-rig.ts";
import { put, rig, states, task } from "./queue-rig.ts";

type Hamlet = ReturnType<ReturnType<typeof rig>["boot"]>;
/** The agent of a is at work on its second version when the first one goes back in line. */
function world(t: TestContext, file: (turn: number) => string, check: (dir: string) => string) {
  const agents = { a: (cwd: string, turn: number) => { if (turn === 2) (writeFileSync(join(r.dir, "again"), ""), h.queue.requeue("s/a")); put(cwd, file(turn), `a${turn}`); }, b: (cwd: string) => put(cwd, "b.txt", "b1") };
  const r = rig(t, (dir) => ({ allowChecks: ["node", "sh"], landChecks: [`sh ${dir}/check.sh`] }), { "x.txt": "0" }, agents), h: Hamlet = r.boot();
  writeFileSync(join(r.dir, "check.sh"), check(r.dir));
  return { r, h, many: (type: string): number => h.store.one("select count(*) n from events where type = ? and ref = 's/a'", type)!.n };
}

test("one that is being tested gives its place to the newer version, which is not blamed for it, and what builds on it waits", async (t) => {
  // The first version fails, and once it is back in line its tests take until the second one is there.
  const { r, h, many } = world(t, () => "a.txt", (dir) => `[ ! -e ${dir}/again ] || touch ${dir}/testing\nwhile [ -e ${dir}/again ]; do sleep 0.02; done\n! grep -q a1 a.txt\n`);
  h.engine.createSwarm("s", "g", [task("a", [], ["a.txt"], [`sh -c "while [ ! -e ${join(r.dir, "testing")} ] && ! grep -q a1 a.txt; do sleep 0.02; done"`]), task("b", ["a"])]);
  const idle = h.runner.untilIdle();
  await until(() => many("car.joined") === 2, "the second version joins");
  rmSync(join(r.dir, "again"));
  await idle;
  assert.deepEqual([states(h.store), many("car.ejected"), r.main("a.txt"), r.log().filter((l) => l.startsWith("Add"))], [{ a: "landed", b: "landed" }, 1, "a2", ["Add b", "Add a"]]);
});

test("one that is being pushed lands, the newer version lands after it, and an undo takes out both", async (t) => {
  const { r, h, many } = world(t, (turn) => `a${turn}.txt`, () => "true\n"), push = h.repo.push.bind(h.repo), at = join(r.dir, "pushing");
  h.repo.push = async (...given) => { if (existsSync(join(r.dir, "again"))) (writeFileSync(at, ""), await until(() => many("task.done") >= 2, "the second version is done")); return push(...given); };
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a", [], ["a1.txt", "a2.txt"], [`sh -c "while [ ! -e ${at} ] && [ -e a2.txt ]; do sleep 0.02; done"`])]);
  await h.runner.untilIdle();
  h.queue.sendBack("s/a", "add the second half", false, "owner");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store), r.main("a1.txt"), r.main("a2.txt"), r.log().filter((l) => l.startsWith("Add"))], [{ a: "landed" }, "a1", "a2", ["Add a", "Add a"]]);
  await h.queue.undo("s/a", "it shows the wrong sum", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store), r.main("a1.txt"), r.main("a2.txt")], [{ a: "reverted" }, null, null]);
});
