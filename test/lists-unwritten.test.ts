import assert from "node:assert/strict";
import { test } from "node:test";
import { config, first, IN_BATCH, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

test("a batch whose list could not be written never lands as one that failed by chance", async (t) => {
  const r = rig(t, config(), first(`if (${IN_BATCH}) process.exit(9);`), { a: write("src/a", "1"), b: write("src/b", "2") });
  const h = r.boot();
  await together(h, [own("a"), own("b")]);
  assert.deepEqual(r.log(), ["start"], "neither change is on main with an old list");
  assert.deepEqual([h.turns.get("a"), h.turns.get("b")], [1, 1], "and nobody is sent back for it");
  assert.match(h.queue.stop!.more, /fails only where a list was not written: "node make.mjs write", which writes page\/list.txt, failed: exit 9/);
});
