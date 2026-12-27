// The owner says no after a yes: whatever the change is doing by then, it does not go live, and neither does what builds on it.
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { put, rig, states, task, write } from "./queue-rig.ts";

const R = "relay:abc", A = write("guard/a.txt", "a"), a = task("a", [], ["guard/a.txt"]);

/** A held change that a yes has let go, with the queue still paused. */
async function letGo(t: TestContext, script: Parameters<typeof rig>[3], tasks: object[], by = R) {
  const r = rig(t, () => ({ rules: { oneWay: { touches: [], paths: ["guard/**"] } } }), { "x.txt": "0" }, script), h = r.boot();
  h.queue.pollMs = 20;
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", tasks as never);
  await h.runner.untilIdle();
  assert.equal(states(h.store).a, "held");
  h.store.tx(() => (h.queue.settleFlags("s/a", by, "yes"), h.store.run("update cars set state = 'queued', note = '' where task = 's/a'")));
  const push = h.repo.push.bind(h.repo);
  /** Does this once, just before the first push. */
  const beforePush = (what: () => void): void => {
    let done = false;
    h.repo.push = async (head, wanted) => (done || ((done = true), what()), push(head, wanted));
  };
  return { r, h, beforePush, no: () => h.store.tx(() => h.queue.takeYesBack("s/a", "owner")), go: async () => (h.queue.resume(), await h.runner.untilIdle()) };
}

// Each has a remote and a clone of its own, so they run side by side.
describe("a no after a yes", { concurrency: true }, () => {
  for (const at of ["building", "pushing"]) test(`a no while its batch waits for a remote that went away at ${at} holds it`, async (t) => {
    const { r, h, no, go } = await letGo(t, { a: A }, [a]), origin = join(r.dir, "origin.git"), away = join(r.dir, "away.git"), event = h.store.event;
    let cut = false, said = "";
    h.store.event = (type: string, ref: string, data: any) => {
      event(type, ref, data);
      if (type !== "batch.moved") return;
      if (data.state === at && !cut) (cut = true, renameSync(origin, away));
      if (data.state === "waiting" && said === "") setTimeout(() => (said = no(), renameSync(away, origin)), 20);
    };
    await go();
    assert.equal(said, "too late", "nothing leaves a batch at that step, so the push itself has to look");
    assert.deepEqual([r.main("guard/a.txt"), states(h.store).a], [null, "held"]);
  });

  test("a no between a push that failed and the next try holds it, whoever had said yes", async (t) => {
    for (const by of [R, "owner"]) {
      const { r, h, no, go, beforePush } = await letGo(t, { a: A }, [a], by);
      beforePush(() => { no(); throw new Error("the push was refused: 500"); });
      await go();
      assert.deepEqual([r.main("guard/a.txt"), states(h.store).a], [null, "held"], by);
    }
  });

  test("what builds on a change that is held again does not land without it, and the rest of the batch does", async (t) => {
    for (const moved of [true, false]) {
      const { r, h, no, go, beforePush } = await letGo(t, { a: A, b: write("b.txt", "b"), c: write("c.txt", "c") }, [a, task("b", ["a"]), task("c")]);
      beforePush(() => { no(); if (moved) r.land("peer", { "p.txt": "p" }); });
      await go();
      assert.deepEqual([states(h.store), r.main("b.txt"), r.main("c.txt")], [{ a: "held", b: "queued", c: "landed" }, null, "c"], String(moved));
    }
  });

  test("a no that comes once the push has gone through leaves it landed, also when Hamlet was cut off before it noted that", async (t) => {
    const { r, h, no, go } = await letGo(t, { a: A }, [a]), push = h.repo.push.bind(h.repo);
    let first = true;
    h.repo.push = async (head, wanted) => {
      if (!first) return push(head, wanted);
      first = false;
      assert.equal(await push(head, wanted), "pushed");
      no();
      throw new Error("cut off");
    };
    await go();
    assert.deepEqual([r.main("guard/a.txt"), states(h.store).a], ["a", "landed"]);
  });
});
