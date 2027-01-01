// A change may stand on main by two commits, or by one that it shares, and an undo takes out all of it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { world } from "./landing-rig.ts";
import { put, states, task, write } from "./queue-rig.ts";

/** Its second version adds a file to what its first one brought. */
const TWICE = { a: (cwd: string, turn: number) => put(cwd, `a${turn}.txt`, `a${turn}\n`) };
const TASK = task("a", [], ["a1.txt", "a2.txt"]);

// Each has a queue of its own and mostly waits for Git, so they go side by side.
describe("a change with more than one commit, or a shared one", { concurrency: true }, () => {
  test("one that was sent back after it landed, and landed again, comes out whole, and by itself once more", async (t) => {
    const { h, log } = world(t, [], { script: { ...TWICE, b: write("b.txt", "b1\n") } });
    h.engine.createSwarm("s", "g", [TASK]);
    await h.runner.untilIdle();
    h.queue.sendBack("s/a", "add the second half", false, "owner");
    await h.runner.untilIdle();
    // One between the two stays.
    h.engine.createSwarm("s2", "g", [task("b")]);
    await h.runner.untilIdle();
    assert.deepEqual(await h.queue.undoLook("s/a"), { also: [], fits: true, database: false, later: [] });
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([h.store.one("select state from cars where task = 's/a'")!.state, log()], ["reverted", ["site: a1", "site: a1 a2", "site: a1 a2 b1", "site: b1"]]);
  });

  test("one whose second half was put on main by hand comes out with its first", async (t) => {
    const { r, h } = world(t, [], { script: TWICE });
    h.engine.createSwarm("s", "g", [TASK]);
    await h.runner.untilIdle();
    h.queue.pause("gather");
    h.queue.sendBack("s/a", "add the second half", false, "owner");
    await h.runner.untilIdle();
    r.git(`${r.dir}/peer`, "pull", "-q", "origin", "main"), r.land("the second half by hand", { "a2.txt": "a2\n" });
    h.queue.resume();
    await h.runner.untilIdle();
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), r.main("a1.txt"), r.main("a2.txt")], [{ a: "reverted" }, null, "a2"]);
  });

  test("two of one batch that make the same change come out together", async (t) => {
    const { r, h } = world(t, [], { script: { a: write("x.txt", "1"), b: write("x.txt", "1") } });
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("a", [], ["x.txt"])]);
    h.engine.createSwarm("s2", "g", [task("b", [], ["x.txt"])]);
    await h.runner.untilIdle();
    h.queue.resume();
    await h.runner.untilIdle();
    const also = async (key: string) => (await h.queue.undoLook(key)).also;
    assert.deepEqual([await also("s/a"), await also("s2/b")], [["s2/b"], ["s/a"]]);
    await h.queue.undo("s2/b", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), r.main("x.txt")], [{ a: "reverted", "/b": "reverted" }, "0"]);
  });

  test("a rollback of its second landing leaves the first, which an undo then finds", async (t) => {
    const { r, h } = world(t, [], { script: { a: (cwd, turn) => put(cwd, `a${Math.min(turn, 2)}.txt`, `a${turn}\n`) } });
    h.engine.createSwarm("s", "g", [TASK]);
    await h.runner.untilIdle();
    h.queue.sendBack("s/a", "add the second half", false, "owner");
    await h.runner.untilIdle();
    h.queue.rollBack(2, "customers see a blank page");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), r.main("a1.txt"), r.main("a2.txt")], [{ a: "landed" }, "a1", "a3"]);
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), r.main("a1.txt"), r.main("a2.txt")], [{ a: "reverted" }, null, null]);
  });
});
