import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { config, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

const live = (dir: string, name: string) => ({ name, run: `node -e "require('fs').appendFileSync('${dir}/live','${name} ')"`, paths: [name === "api" ? "src/**" : "page/**"] });
const deploying = (dir: string) => ({ ...config()(), deploys: [live(dir, "api"), live(dir, "page")] });
const wentOut = (r: { dir: string }, after = ""): string => readFileSync(join(r.dir, "live"), "utf8").slice(after.length);

test("an undo that was cut off after its push still puts a page live whose list it changed", async (t) => {
  const r = rig(t, deploying, START, { a: write("src/a", "1") }), h = r.boot();
  await together(h, [own("a")]);
  const before = wentOut(r), takeOut = h.repo.takeOut.bind(h.repo);
  let cut = 0;
  h.repo.takeOut = async (...given) => {
    const sha = await takeOut(...given);
    if (cut++ === 0) throw new Error("cut off");
    return sha;
  };
  await h.queue.undo("s/a", "It is wrong", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([cut, wentOut(r, before), r.main("page/list.txt")], [2, "api page ", "src/x 0"]);
});
