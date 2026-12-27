import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { config, events, own, START, together } from "./lists-rig.ts";
import { rig, write } from "./queue-rig.ts";

const live = (dir: string, name: string) => ({ name, run: `node -e "require('fs').appendFileSync('${dir}/live','${name} ')"`, paths: [name === "api" ? "src/**" : "page/**"] });
const deploying = (more: object = {}) => (dir: string) => ({ ...config(more)(), deploys: [live(dir, "api"), live(dir, "page")] });
const wentOut = (r: { dir: string }, after = ""): string => readFileSync(join(r.dir, "live"), "utf8").slice(after.length);

test("a rollback puts a page live whose list it changed, also when its batch had changed none", async (t) => {
  // The list says yes only while both are there, so the first of them changes nothing in it.
  const make = `import { existsSync, writeFileSync } from "node:fs"; if (process.argv[2] === "write") writeFileSync("page/list.txt", existsSync("src/a") && existsSync("src/b") ? "yes" : "no");`;
  const r = rig(t, deploying({ landChecks: [] }), { "make.mjs": make, "src/x": "0", "page/list.txt": "no" }, { a: write("src/a", "1"), b: write("src/b", "1") }), h = r.boot();
  await together(h, [own("a", [], ["node -e 1"])]);
  h.engine.createSwarm("s2", "g", [own("b", [], ["node -e 1"])]);
  await h.runner.untilIdle();
  const before = wentOut(r);
  assert.equal(before, "api api page ");
  h.queue.pause("so that it does not land again");
  h.queue.rollBack(1, "It is wrong");
  await h.runner.untilIdle();
  assert.deepEqual([wentOut(r, before), r.main("page/list.txt")], ["api page ", "no"]);
});

test("a rollback waits for no list, and one that stays old is told of", async (t) => {
  const make = START["make.mjs"].replace('=== "write") {', '=== "write") { if (/revert-\\d+$/.test(process.cwd())) process.exit(9);');
  const r = rig(t, deploying(), { ...START, "make.mjs": make }, { a: write("src/a", "1") }), h = r.boot();
  await together(h, [own("a")]);
  h.queue.pause("so that it does not land again");
  h.queue.rollBack(1, "It is wrong");
  await h.runner.untilIdle();
  assert.deepEqual([r.main("src/a"), r.main("page/list.txt")], [null, "src/a 1\nsrc/x 0"]);
  assert.match(events(h, "lists.old")[0].why, /page\/list.txt, failed: exit 9/);
});
