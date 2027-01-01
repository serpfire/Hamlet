// A deploy that stopped, or waits for a remote that is gone, goes on from where it was: not past a freeze, and also when a
// slow check of its batch ends in between. Each with a slow check has a control without one.
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { needs } from "../src/needs.ts";
import { rig, task, write } from "./queue-rig.ts";

type Hamlet = ReturnType<ReturnType<typeof rig>["boot"]>;
const until = async (ok: () => boolean, what: string): Promise<void> => { for (let i = 0; i < 1000; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`never: ${what}`); };
const batch = (h: Hamlet) => h.store.one("select state, note from batches where id = 1")!;

/** Deploys work once the file `up` is there, and the slow check ends once `slow-may-end` is. */
const world = (t: Parameters<typeof rig>[0], slow: boolean) => {
  const r = rig(t, (dir) => ({ allowChecks: ["node", "true"], quickChecks: ["true"], deploys: [{ name: "site", paths: ["**"], run: `node -e "const fs=require('fs');if(!fs.existsSync('${dir}/up'))process.exit(1);fs.appendFileSync('${dir}/live','x')"` }],
    ...(slow ? { landChecks: [{ run: `node -e "const t=setInterval(()=>{if(require('fs').existsSync('${dir}/slow-may-end'))clearInterval(t)},20)"`, slow: true }] } : {}) }), { "x.txt": "0" }, { a: write("a.txt", "a") }), h = r.boot();
  h.queue.pollMs = 50;
  return { r, h, live: () => (existsSync(join(r.dir, "live")) ? readFileSync(join(r.dir, "live"), "utf8").length : 0), make: (name: string) => writeFileSync(join(r.dir, name), "") };
};

for (const slow of [false, true]) {
  const beside = slow ? "also when its slow check ends in between" : "without a slow check";
  test(`a deploy that gave up goes out once landing is resumed, ${beside}`, async (t) => {
    const { h, live, make } = world(t, slow);
    h.engine.createSwarm("s", "g", [task("a")]);
    const idle = h.runner.untilIdle();
    await until(() => batch(h)?.state === "failed", "the deploy gives up");
    make("slow-may-end");
    await idle;
    assert.match(batch(h).note, /^deploying: /, "the step it goes on from");
    make("up");
    h.queue.resume();
    await h.runner.untilIdle();
    assert.equal(live(), 1);
  });

  test(`a remote that goes away during a deploy is waited for, ${beside}`, async (t) => {
    const { r, h, live, make } = world(t, slow), origin = join(r.dir, "origin.git"), event = h.store.event.bind(h.store);
    h.store.event = (type, ref, data) => { event(type, ref, data); if (type === "car.landed" && existsSync(origin)) renameSync(origin, join(r.dir, "gone.git")); };
    h.engine.createSwarm("s", "g", [task("a")]);
    const idle = h.runner.untilIdle();
    await until(() => batch(h)?.state === "waiting", "the batch waits for the remote");
    (make("up"), make("slow-may-end"));
    if (slow) await until(() => h.store.one("select 1 from events where type = 'batch.proved'") !== undefined, "the slow check ends");
    renameSync(join(r.dir, "gone.git"), origin);
    await idle;
    assert.deepEqual([batch(h).state, live()], ["done", 1]);
  });
}

test("a deploy that gave up before a freeze does not go out while it lasts, and goes out once when it is lifted", async (t) => {
  const { h, live, make } = world(t, false);
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  h.queue.freeze("not now");
  make("up");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([live(), h.queue.owed, h.store.one("select 1 from events where type = 'car.live'")], [0, ["site"], undefined], "it is owed, and nobody is told that it is live");
  await h.queue.unfreeze();
  await h.runner.untilIdle();
  assert.deepEqual([live(), h.queue.owed], [1, []]);
});

test("slow checks that never finish are told, also when the deploy has stopped meanwhile and goes out after", async (t) => {
  const { h, live, make } = world(t, true), { checks } = h.queue as any, all = checks.all.bind(checks);
  checks.all = async (path: string, ...rest: unknown[]) => { if (path.includes("prove-")) throw new Error("the computer was too busy"); return all(path, ...rest); };
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  const told = () => h.queue.attention().filter((a) => a.ref === "main").map((a) => a.what);
  assert.deepEqual([batch(h).state, told()], ["failed", ["Batch 1 landed, but its slow checks never finished: the computer was too busy"]]);
  make("up");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([live(), told().length, needs(h.engine, h.queue).map((c) => c.id)], [1, 1, ["slow:1"]]);
});
