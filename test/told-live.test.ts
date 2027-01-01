// A change is told as live once the app has it, and not before.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { needs } from "../src/needs.ts";
import { batchRun } from "../src/timeline.ts";
import { until, world } from "./landing-rig.ts";
import { task } from "./queue-rig.ts";

// Each has a queue of its own and mostly waits for Git, so they go side by side.
describe("what is told as live", { concurrency: true }, () => {
  test("what lands as a freeze is lifted goes out with what waited", async (t) => {
    const { h, log, told, batch } = world(t, ["a", "b"]), read = h.repo.fetchMain.bind(h.repo);
    h.queue.freeze("not now");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    h.engine.createSwarm("s2", "g", [task("b")]);
    let lifted: Promise<void> | null = null;
    h.repo.fetchMain = async () => {
      const was = await read();
      // It is pressed as b is pushed, and has read main when b lands.
      if (lifted === null && batch(2)?.state === "pushing") (lifted = h.queue.unfreeze()), await new Promise((r) => setTimeout(r, 0));
      else if (lifted !== null && batch(2).state === "pushing" && new Error().stack!.includes("unfreeze")) await until(() => batch(2).state === "done", "b lands");
      return was;
    };
    await h.runner.untilIdle();
    await lifted;
    await h.runner.untilIdle();
    assert.deepEqual([log(), told(), h.queue.owed], [["site: a1 b1"], ["s/a", "s2/b"], []]);
  });

  test("what waited for a freeze is live also when deploys are frozen again before the last of it is out", async (t) => {
    const { h, has, make, drop, log, told } = world(t, ["a"]);
    h.queue.freeze("not now");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    make("hang");
    await h.queue.unfreeze();
    const idle = h.runner.untilIdle();
    await until(() => has("begun-site"), "it goes out");
    h.queue.freeze("not now either");
    drop("hang");
    await idle;
    assert.deepEqual([log(), told()], [["site: a1"], ["s/a"]]);
  });

  test("one whose deploy was skipped is live with what goes out next", async (t) => {
    const { h, make, drop, log, told } = world(t, ["a", "b"]);
    make("down-site");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    h.queue.skipDeploy(1);
    drop("down-site");
    h.engine.createSwarm("s2", "g", [task("b")]);
    await h.runner.untilIdle();
    assert.deepEqual([log(), told()], [["site: a1 b1"], ["s/a", "s2/b"]]);
  });

  test("one that went along with a deploy that was skipped is live with the next deploy of the same surface, and not with what lands before that", async (t) => {
    const { h, make, drop, log, told } = world(t, ["a", "b", "c", "d"], { sites: { site: ["a.txt", "b.txt", "d.txt"] } });
    const land = async (name: string, ...keys: string[]) => (h.engine.createSwarm(name, "g", keys.map((k) => task(k))), h.runner.untilIdle());
    h.queue.pause("gather");
    await land("s", "a", "b");
    make("down-site");
    h.queue.resume();
    await h.runner.untilIdle();
    // Its deploy takes that of the first along, and stops too.
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    h.queue.skipDeploy(2);
    drop("down-site");
    await land("s2", "c");
    assert.deepEqual([log(), told(), batchRun(h.store, 1)!.end], [[], ["s2/c"], "Landed, not live yet"]);
    await land("s3", "d");
    assert.deepEqual([log(), told(), batchRun(h.store, 1)!.end], [["site: b1 c1 d1"], ["s2/c", "s/b", "s3/d"], "Live"]);
  });

  test("a deploy that stopped goes out by itself, so its live check blames no change that came after it", async (t) => {
    const { r, h, make, drop, told } = world(t, ["a", "c"], { sites: { site: ["c.txt"], api: ["a.txt"] } });
    make("down-api"), make("sick", "a1");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    make("refused");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    drop("down-api", "refused");
    // The undo no longer fits, so it is asked for and lands nothing.
    r.git(`${r.dir}/peer`, "pull", "-q", "origin", "main"), r.land("a by hand", { "a.txt": "by hand\n" });
    h.engine.createSwarm("s2", "g", [task("c")]);
    await h.runner.untilIdle();
    h.queue.resume();
    await h.runner.untilIdle();
    // Nor can the first come out of main by itself after what was done by hand, so landing stops there.
    assert.match(h.queue.paused!, /^reverting batch 1: /);
    assert.deepEqual([h.store.one("select state || ejects c from cars where task = 's2/c'")!.c, told()], ["queued0", []]);
  });

  test("the card of a deploy that stopped says so once it went out with an undo", async (t) => {
    const { h, make, drop, log, told } = world(t, ["a", "b"]);
    h.queue.pause("gather");
    h.engine.createSwarm("s", "g", [task("a"), task("b")]);
    await h.runner.untilIdle();
    make("down-site");
    h.queue.resume();
    await h.runner.untilIdle();
    const card = () => needs(h.engine, h.queue).filter((c) => c.id === "queue").map((c) => [c.why, ...c.choices.map((x) => x.label)]);
    assert.deepEqual(card(), [["Batch 1 was tried 3 times, and its deploy did not go through. Its code is on main, but may not be live.", "Try it again", "Skip this deploy"]]);
    drop("down-site");
    await h.queue.undo("s/a", "it shows the wrong sum", "leave");
    await h.runner.untilIdle();
    assert.deepEqual([log(), told(), batchRun(h.store, 1)!.end], [["site: b1"], ["s/b"], "Live"]);
    assert.deepEqual(card(), [["Batch 1 was tried 3 times, and its deploy did not go through. That is settled since, and only what comes after it still waits.", "Go on"]]);
  });
});
