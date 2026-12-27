import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { config, events, own, START, together } from "./lists-rig.ts";
import { put, rig, task } from "./queue-rig.ts";

test("a script that fails is told of, changes nothing, and is no pass: the project's own check stops the change", async (t) => {
  const r = rig(t, config(), START, { a: (cwd, turn) => put(cwd, "src/a", turn === 1 ? "stop" : "go") });
  const h = r.boot();
  await together(h, [own("a", [], ["node -e 1"])]);
  const [failed] = events(h, "lists.failed");
  assert.match(failed.why, /exit 3/);
  assert.equal(failed.ref, "node make.mjs write");
  assert.equal(h.turns.get("a"), 2);
  assert.equal(r.main("page/list.txt"), "src/a go\nsrc/x 0", "nor did half a list land");
});

test("a task's worktree is left without the list after its checks, so what was looked at is what is there", async (t) => {
  const seen: boolean[] = [];
  const r = rig(t, config({ buildChecks: ["node check.mjs"] }), START, { a: (cwd, turn) => (turn === 2 && seen.push(readFileSync(join(cwd, "page/list.txt"), "utf8") === "src/x 0"), put(cwd, "src/a", "1"), put(cwd, "ok", String(turn))) });
  const h = r.boot();
  await together(h, [task("a", [], ["src/a", "ok"], [`node -e "process.exit(require('fs').readFileSync('ok','utf8')==='2'?0:1)"`])]);
  assert.deepEqual([seen, h.turns.get("a"), r.main("page/list.txt")], [[true], 2, "src/a 1\nsrc/x 0"]);
});
