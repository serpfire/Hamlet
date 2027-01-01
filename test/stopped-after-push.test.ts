// What was pushed to main but not written down goes live with what landed after it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { world } from "./landing-rig.ts";
import { states, task } from "./queue-rig.ts";

/** Has the named step of `repo` break off after its push for as long as the file is there. */
const breaks = (w: ReturnType<typeof world>, step: "revert" | "takeOut"): void => {
  const repo = (w.h.queue as unknown as { repo: Record<string, (...args: unknown[]) => Promise<unknown>> }).repo, does = repo[step].bind(repo);
  repo[step] = async (...args) => {
    const did = await does(...args);
    if (w.has("breaks")) throw new Error("the disk is full");
    return did;
  };
};

describe("a step that stopped after its push", { concurrency: true }, () => {
  test("a rollback does not bring back live what was undone meanwhile", async (t) => {
    const w = world(t, ["a", "b"]), { h, make, drop, log } = w;
    breaks(w, "revert");
    h.engine.createSwarm("s", "g", [task("b")]);
    await h.runner.untilIdle();
    make("sick", "a1"), make("breaks");
    h.engine.createSwarm("s2", "g", [task("a")]);
    await h.runner.untilIdle();
    await h.queue.undo("s/b", "it shows the wrong name", "leave");
    await h.runner.untilIdle();
    assert.equal(log().at(-1), "site:");
    drop("breaks");
    h.queue.pause("lunch");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([h.store.all("select state from cars order by task").map((c) => c.state), log()], [["reverted", "landed"], ["site: b1", "site: a1 b1", "site:", "site:", "site: a2"]]);
  });

  test("an undo does not bring back live what was undone after it", async (t) => {
    const w = world(t, ["a", "b"]), { h, make, drop, log } = w;
    breaks(w, "takeOut");
    h.engine.createSwarm("s", "g", [task("a"), task("b")]);
    await h.runner.untilIdle();
    make("breaks");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    drop("breaks");
    await h.queue.undo("s/b", "it shows the wrong name", "leave");
    await h.runner.untilIdle();
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), log().at(-1)], [{ a: "reverted", b: "reverted" }, "site:"]);
  });
});
