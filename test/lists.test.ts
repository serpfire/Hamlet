import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readProject } from "../src/project.ts";
import { config, events, LISTS, own, START, together } from "./lists-rig.ts";
import { put, rig, states, task, write } from "./queue-rig.ts";

test("a list is written for the batch, whatever a builder left in it, and no task's commit holds it", async (t) => {
  const live = (dir: string, name: string) => `node -e "require('fs').appendFileSync('${dir}/live','${name} ')"`;
  const r = rig(t, (dir) => ({ ...config()(), deploys: [{ name: "api", run: live(dir, "api"), paths: ["src/**"] }, { name: "page", run: live(dir, "page"), paths: ["page/**"] }] }), START, {
    a: write("src/a", "1"),
    b: (cwd) => (put(cwd, "src/b", "2"), put(cwd, "page/list.txt", "by hand")),
    c: write("other", "3"),
  });
  const h = r.boot();
  await together(h, [own("a"), own("b"), task("c", [], ["other"])]);
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed" });
  assert.equal(r.main("page/list.txt"), "src/a 1\nsrc/b 2\nsrc/x 0");
  assert.deepEqual([h.turns.get("a"), h.turns.get("b")], [1, 1], "nobody was sent back for it");
  for (const { sha, paths } of h.store.all("select sha, paths from commits")) {
    assert.ok(!r.git(join(r.dir, "repo"), "diff", "--name-only", `${sha}^`, sha).includes("page/"));
    assert.ok(!paths.includes("page/"), "so it adds nothing to a change's size, nor to what is asked of the owner");
  }
  assert.deepEqual(r.log().slice(0, 1), ["The lists that are made from the code, written for batch 1"]);
  assert.equal(r.log().length, 5, "one commit for the batch, beside the start and the three changes");
  assert.deepEqual(events(h, "lists.written"), [{ ref: "1", files: ["page/list.txt"] }]);
  assert.equal(readFileSync(join(r.dir, "live"), "utf8"), "api page ", "a page that the list is part of is put live too");
  assert.equal(h.store.one("select head from batches where id = 1")!.head, r.git(join(r.dir, "origin.git"), "rev-parse", "main"));
});

test("a batch that changes nothing a list is made from adds no commit and runs no script", async (t) => {
  const r = rig(t, config(), { ...START, "make.mjs": `${START["make.mjs"]}\nimport { appendFileSync } from "node:fs"; if (process.argv[2]) appendFileSync(${JSON.stringify("ran")}, ".");` }, { c: write("other", "3") });
  const h = r.boot();
  await together(h, [task("c", [], ["other"])]);
  assert.deepEqual([r.log(), h.turns.get("c"), events(h, "lists.written")], [["Add c", "start"], 1, []]);
});

test("a setting that could write elsewhere or needs a shell is refused", (t: TestContext) => {
  const r = rig(t, config(), START, {}), at = join(r.dir, "bad.json");
  const said = (generated: unknown): string => {
    writeFileSync(at, JSON.stringify({ name: "t", repo: "repo", work: "work", generated }));
    try { return String(readProject(at).generated.length); } catch (error) { return (error as Error).message; }
  };
  assert.equal(said(LISTS), "1");
  for (const bad of [{ ...LISTS[0], run: "node a.mjs > b" }, { ...LISTS[0], files: [] }, { ...LISTS[0], files: ["../x"] }, { ...LISTS[0], files: ["/etc/x"] }, { ...LISTS[0], files: ["src/"] }, { ...LISTS[0], paths: undefined }]) assert.match(said([bad]), /generated: .* needs a run/, JSON.stringify(bad));
  assert.match(said({}), /generated is not a list/);
  assert.ok(existsSync(at) && execFileSync("git", ["--version"]));
});
