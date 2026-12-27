import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { config, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

test("a list is written again when a live change is undone or a batch is rolled back", async (t) => {
  const r = rig(t, config(), START, { a: write("src/a", "1"), b: write("src/b", "2"), c: write("src/c", "3") });
  const h = r.boot();
  await together(h, [own("a"), own("b")]);
  h.engine.createSwarm("s2", "g", [own("c")]);
  await h.runner.untilIdle();
  assert.equal(r.main("page/list.txt"), "src/a 1\nsrc/b 2\nsrc/c 3\nsrc/x 0");
  await h.queue.undo("s/a", "It is wrong", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([r.main("src/a"), r.main("page/list.txt")], [null, "src/b 2\nsrc/c 3\nsrc/x 0"]);
  assert.match(h.store.one("select note from batches order by id desc limit 1")!.note, /tests passed after the undo/);
  h.queue.rollBack(1, "all of it");
  await h.runner.untilIdle();
  // Its change goes back to its builder and lands again, so the rollback itself is read from its commit.
  const origin = join(r.dir, "origin.git"), back = r.git(origin, "log", "--format=%H", "--grep=^Revert batch 1", "main");
  assert.equal(r.git(origin, "show", `${back}:page/list.txt`), "src/c 3\nsrc/x 0");
  assert.equal(r.main("page/list.txt"), "src/b 2\nsrc/c 3\nsrc/x 0");
});
