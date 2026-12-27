import assert from "node:assert/strict";
import { test } from "node:test";
import { config, events, own, START, together } from "./lists-rig.ts";
import { put, rig, write } from "./queue-rig.ts";

test("a change that a list cannot settle is found alone, and those beside it are not blamed for a list that is old", async (t) => {
  const r = rig(t, config(), START, {
    a: write("src/a", "1"), b: write("src/b", "2"),
    bad: (cwd, turn) => put(cwd, "src/bad", turn === 1 ? "odd" : "good"),
  });
  const h = r.boot();
  await together(h, [own("a"), own("bad", [], ["node -e 1"]), own("b")]);
  assert.deepEqual([h.turns.get("a"), h.turns.get("bad"), h.turns.get("b")], [1, 2, 1]);
  assert.deepEqual(events(h, "batch.blamed").map((e) => e.guilty), [["s/bad"]]);
  assert.equal(r.main("page/list.txt"), "src/a 1\nsrc/b 2\nsrc/bad good\nsrc/x 0");
});
