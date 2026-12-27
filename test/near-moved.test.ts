// The same as near.test.ts, for main that moved while the work was made. A file of its own, since each test starts a whole Hamlet.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { hamlet, put, says } from "./near-rig.ts";

test("a guard that landed after the work began is met too, and the builder gets a worktree that has it", async (t) => {
  let there = "";
  const { prompts, ended } = await hamlet(t, { "guards/any.test.mjs": says("true") }, (n, at, land) => {
    if (n === 1) land({ "guards/late.test.mjs": says('text("new.txt") !== "bad"') });
    else there = execFileSync("ls", [join(at, "guards")], { encoding: "utf8" });
    put(at, { "new.txt": n === 1 ? "bad" : "good" });
  });
  assert.match(prompts[1], /Main has moved since you began/);
  assert.match(there, /late\.test\.mjs/);
  assert.deepEqual(ended.map((e) => [e.verdict, e.moved]), [["back", true], ["passes", undefined]]);
});
