import assert from "node:assert/strict";
import { test } from "node:test";
import { config, first, IN_BATCH, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

test("the only change of a batch is not blamed for a list that could not be written there", async (t) => {
  const r = rig(t, config(), first(`if (${IN_BATCH}) process.exit(9);`), { a: write("src/a", "1") });
  const h = r.boot();
  await together(h, [own("a")]);
  assert.deepEqual([r.log(), h.turns.get("a")], [["start"], 1]);
  assert.match(h.queue.stop!.more, /a list was not written/);
});
