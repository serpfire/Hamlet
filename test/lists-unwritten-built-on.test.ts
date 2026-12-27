import assert from "node:assert/strict";
import { test } from "node:test";
import { config, first, IN_BATCH, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

test("nor is one that builds on another, though the two together are the code of the batch", async (t) => {
  const r = rig(t, config(), first(`if (${IN_BATCH}) process.exit(9);`), { a: write("src/a", "1"), b: write("src/b", "2") });
  const h = r.boot();
  await together(h, [own("a"), own("b", ["a"])]);
  assert.deepEqual([r.log(), h.turns.get("a"), h.turns.get("b")], [["start"], 1, 1]);
  assert.match(h.queue.stop!.more, /a list was not written/);
});
