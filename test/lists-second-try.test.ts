import assert from "node:assert/strict";
import { test } from "node:test";
import { config, events, first, IN_BATCH, own, START, together } from "./lists-rig.ts";
import { rig, states, task, write } from "./queue-rig.ts";

test("a script that fails once is run again, and nobody hears of it", async (t) => {
  const r = rig(t, config(), first(`const { existsSync, writeFileSync: w } = await import("node:fs"), once = process.cwd() + "-once"; if (${IN_BATCH} && !existsSync(once)) { w(once, ""); process.exit(9); }`), { a: write("src/a", "1") });
  const h = r.boot();
  await together(h, [own("a")]);
  assert.deepEqual([states(h.store), h.turns.get("a"), r.main("page/list.txt")], [{ a: "landed" }, 1, "src/a 1\nsrc/x 0"]);
  assert.equal(events(h, "lists.failed").length, 0);
});

test("work built on a change that has not landed is not failed for the list that one made old", async (t) => {
  const r = rig(t, config({ planning: { base: true } }), START, { a: write("src/a", "1"), b: write("other", "2") });
  const h = r.boot();
  h.queue.pause("keep it off main");
  h.engine.createSwarm("s", "g", [own("a"), task("b", ["a"], ["other"], ["node check.mjs"])]);
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("b"), h.store.one("select state from tasks where id = 's/b'")!.state], [1, "done"]);
});
