// What a rollback takes out of main, and the reason that it gives for it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { until, world } from "./landing-rig.ts";
import { states, task } from "./queue-rig.ts";

type World = ReturnType<typeof world>;
/** What the agents of the changes that came out were told, and what main's own history says. */
const reasons = ({ r, h }: World): string[] => [...h.store.all("select data from events where type = 'car.ejected' order by seq").map((e) => JSON.parse(e.data).why), r.git(`${r.dir}/origin.git`, "log", "--format=%b", "--grep=^Revert", "main")];

// Each has a queue of its own and mostly waits for Git, so they go side by side.
describe("what a rollback takes out", { concurrency: true }, () => {
  test("one that stopped tells its agent what it was asked for with, once it goes on", async (t) => {
    const w = world(t, ["a"]), { h } = w;
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    w.make("refused");
    h.queue.rollBack(1, "customers see a blank page");
    await h.runner.untilIdle();
    w.drop("refused");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), w.log()], [{ a: "landed" }, ["site: a1", "site:", "site: a2"]]);
    reasons(w).forEach((said) => assert.match(said, /customers see a blank page/));
  });

  test("one that waits for the remote keeps its reason and takes all out, whatever a slow check finds meanwhile", async (t) => {
    const w = world(t, ["a", "b"], { slow: true }), { r, h } = w, event = h.store.event.bind(h.store);
    w.make("sick", "b1"), w.make("red", "a1");
    h.store.event = (type, ref, data) => { event(type, ref, data); if (type === "batch.moved" && ref === "1" && (data as { state: string }).state === "reverting" && !w.has("once")) w.make("once"), w.gone(); };
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("a"), task("b")]);
    await h.runner.untilIdle();
    h.queue.resume();
    const idle = h.runner.untilIdle();
    await until(() => w.batch(1)?.state === "waiting", "the rollback waits");
    w.make("slow-may-end");
    await until(() => h.store.one("select 1 from events where type = 'batch.proved'") !== undefined, "the slow check ends");
    w.back();
    await idle;
    assert.deepEqual([h.queue.paused, states(h.store), r.main("a.txt"), r.main("b.txt"), w.log()[1]], [null, { a: "landed", b: "landed" }, "a2", "b2", "site:"]);
    assert.equal(reasons(w).length, 3);
    reasons(w).forEach((said) => assert.match(said, /the live check failed: site/));
  });

  test("one that main held already stays there, and so does what was undone", async (t) => {
    const w = world(t, ["a", "b", "c"]), { r, h } = w;
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c")]);
    await h.runner.untilIdle();
    r.land("b by hand", { "b.txt": "b1\n" });
    h.queue.resume();
    await h.runner.untilIdle();
    await h.queue.undo("s/c", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    h.queue.rollBack(1, "customers see a blank page");
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), w.log()], [{ a: "landed", b: "landed", c: "reverted" }, ["site: a1 b1 c1", "site: a1 b1", "site: b1", "site: a2 b1"]]);
  });

  test("one that broke a slow check comes out of main with what builds on it, also where main held a third one already", async (t) => {
    const w = world(t, ["b", "c", "d"], { slow: true }), { r, h } = w;
    w.make("slow-may-end"), w.make("red", "c1");
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("c"), task("b", ["c"]), task("d")]);
    await h.runner.untilIdle();
    r.land("b by hand", { "b.txt": "b1\n" });
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([h.queue.paused, r.main("c.txt"), r.log().filter((l) => l.startsWith("Revert"))], [null, "c2", ["Revert part of batch 1"]]);
  });

  test("a part that the owner undid already is not taken out once more, and what landed since stays live", async (t) => {
    const w = world(t, ["a", "b", "c"], { slow: true }), { h } = w;
    w.make("red", "a1");
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("a"), task("b")]);
    await h.runner.untilIdle();
    h.queue.resume();
    const checked = h.runner.untilIdle();
    await until(() => w.told().length === 2, "both are live");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    h.engine.createSwarm("s2", "g", [task("c")]);
    const idle = h.runner.untilIdle();
    await until(() => w.told().length === 3, "what landed after the undo is live");
    w.make("slow-may-end");
    await Promise.all([checked, idle]);
    assert.deepEqual([h.queue.paused, w.log().at(-1)], [null, "site: b1 c1"]);
  });

  test("an undo that stopped has nothing left to do once a rollback did its work", async (t) => {
    const w = world(t, ["a"]), { h } = w;
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    w.make("refused");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    w.drop("refused");
    h.queue.rollBack(1, "customers see a blank page");
    await h.runner.untilIdle();
    h.queue.resume();
    await h.runner.untilIdle();
    assert.deepEqual([h.queue.paused, h.queue.undoing, h.store.one("select 1 from events where type = 'undo.asked'"), w.log().at(-1)], [null, false, undefined, "site: a2"]);
  });
});
