// Resume takes up all that stopped after its push, one after the other, and nothing that stopped long ago.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { until, world } from "./landing-rig.ts";
import { states, task } from "./queue-rig.ts";

// Each has a queue of its own and mostly waits for Git, so they go side by side.
describe("what Resume takes up", { concurrency: true }, () => {
  test("of two undos that stopped both are done, and one that the owner asked for anew is not begun again later", async (t) => {
    const { r, h, make, drop, log } = world(t, ["a", "b"]);
    h.engine.createSwarm("s", "g", [task("a"), task("b")]);
    await h.runner.untilIdle();
    make("refused");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.queue.undo("s/b", "it shows the wrong name", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), h.queue.undoing], [{ a: "landed", b: "landed" }, true]);
    drop("refused");
    await h.queue.undo("s/b", "it shows the wrong name", "fix");
    await h.runner.untilIdle();
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), r.main("a.txt"), log().at(-1), h.queue.undoing], [{ a: "reverted", b: "landed" }, null, "site: b2", false]);
    h.queue.pause("lunch");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), log().at(-1)], [{ a: "reverted", b: "landed" }, "site: b2"]);
  });

  test("a rollback that stopped goes before the undo that stopped after it, which can only go live without what broke the app", async (t) => {
    const { h, has, make, drop, log } = world(t, ["a", "b"]);
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    make("sick", "b1"), make("hang"), drop("begun-site");
    h.engine.createSwarm("s2", "g", [task("b")]);
    const idle = h.runner.untilIdle();
    await until(() => has("begun-site"), "b goes live");
    make("refused"), drop("hang");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await idle;
    drop("refused");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([h.queue.paused, h.store.all("select task, state from cars order by task").map((c) => c.state), log().at(-1)], [null, ["reverted", "landed"], "site: b2"]);
  });

  test("an undo that stopped is done also when a deploy stopped after it", async (t) => {
    const { h, make, drop, log } = world(t, ["a"]);
    h.queue.freeze("not now");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    make("refused"), make("down-site");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    await h.queue.unfreeze();
    await h.runner.untilIdle();
    drop("refused", "down-site");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), log()], [{ a: "reverted" }, ["site:"]]);
  });

  test("a deploy that stopped never goes out once its slow check has failed", async (t) => {
    const { h, make, drop, log, batch } = world(t, ["a"], { slow: true });
    make("down-site"), make("red", "a1");
    h.engine.createSwarm("s", "g", [task("a")]);
    const idle = h.runner.untilIdle();
    await until(() => batch(1)?.state === "failed", "the deploy gives up");
    make("slow-may-end");
    await idle;
    drop("down-site");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), log()], [{ a: "landed" }, ["site:", "site: a2"]]);
  });

  test("one that an older version passed over stays where it is", async (t) => {
    const { h, make, drop } = world(t, ["a"]);
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    make("refused");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    drop("refused");
    // It took up only the last of those that had stopped.
    h.store.set("queue.paused", null), h.store.event("queue.resume", "queue", { by: "owner" });
    h.queue.pause("lunch");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), h.queue.undoing], [{ a: "landed" }, false]);
  });
});
