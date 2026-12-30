import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { coreOf, printOf } from "../src/asks.ts";
import { rig as land } from "./queue-rig.ts";
import { no, rig } from "./rulings-rig.ts";

const file = (path: string, line: string) => ({ path, added: 1, removed: 0, patch: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n+${line}` });

test("the core of a change is all but its test files, and a change of tests alone has none", () => {
  const app = file("api/a.js", "x"), both = [app, file("api/tests/a.test.js", "1")];
  assert.equal(coreOf(both), coreOf([app, file("api/tests/a.test.js", "2"), file("web/__tests__/b.js", "3")]));
  assert.equal(coreOf([app]), printOf([app]));
  assert.notEqual(coreOf(both), coreOf([file("api/a.js", "y"), both[1]]));
  assert.notEqual(coreOf(both), coreOf([...both, file("api/tests/helper.js", "4")]), "a helper is no test file, so it asks again");
  assert.equal(coreOf([both[1]]), null);
  const run = (line: string) => ({ ...file("api/seed.test.js", line), runs: true as const });
  assert.notEqual(coreOf([app, run("1")]), coreOf([app, run("2")]), "a test file that the app itself runs is part of what it does");
});

test("a changed test file that the app names is marked, in any form or through another test, and one that only tests name is not", async (t) => {
  const far = `import x from "./seed.test.js";\n${"// line\n".repeat(40)}`;
  const r = land(t, () => ({}), { "api/a.js": far, "api/b.js": 'import y from "./lib/b";', "api/c.js": "import('../odd/one[1].spec')", "api/d.js": 'import z from "@/web/deep.test?raw";', "api/other.test.js": 'import "./only.test.js"', "api/seed.test.js": 'import "./inner.test.js"', "api/e.js": 'import "../web/__tests__/utils.js"', "package.json": '{"scripts":{"seed":"node api/run.test.js"}}' }, {}), { repo } = r.boot(), peer = join(r.dir, "peer"), was = r.git(peer, "rev-parse", "HEAD");
  r.land("next", { "api/a.js": `${far}new`, ...Object.fromEntries(["api/inner.test.js", "api/run.test.js", "web/__tests__/b.js", "web/__tests__/index.js", "web/__tests__/util.js", "web/__tests__/utils.js", "odd/one[1].spec.ts", "src/web/deep.test.ts", "api/only.test.js"].map((p) => [p, "1"])) });
  await repo.fetchMain();
  const changed = await repo.diff(was, r.git(peer, "rev-parse", "HEAD"));
  assert.deepEqual(changed.filter((f) => f.runs).map((f) => f.path), ["api/inner.test.js", "api/run.test.js", "odd/one[1].spec.ts", "src/web/deep.test.ts", "web/__tests__/utils.js"]);
});

/** Work on `a.js`, held for a DELETE, that comes back with what `later` writes. */
async function back(t: Parameters<typeof rig>[0], later: Record<string, string>, first: Record<string, string> = {}) {
  let r: ReturnType<typeof rig>;
  const put = (more: Record<string, string>): void => Object.entries(more).forEach(([p, text]) => { const at = join(r.repo.tree("s/a"), p); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); });
  r = rig(t, { "s/a": (n) => (put(n === 1 ? { "a.test.js": "1", ...first } : later), n > 1 && "a.js" in later ? later["a.js"] : "DELETE") }, no, { rules: { oneWay: { touches: [], paths: [] } } }, { "s/a": "a.js" });
  r.store.run("update tasks set files = ?", JSON.stringify(["a.js", "a.test.js", "c.test.js"]));
  await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
  // Landing waits, so that it can come back after the yes.
  r.store.set("queue.paused", "owner");
  r.queue.release("s/a", "owner");
  assert.equal(r.state("s/a"), "queued");
  r.queue.sendBack("s/a", "mend the stub");
  await r.runner.untilIdle();
  return { r, state: r.state("s/a"), kept: r.store.all("select 1 from events where type = 'yes.kept'").length };
}

test("a new version with other tests goes on with the same yes", async (t) => {
  const { state, kept } = await back(t, { "a.test.js": "2", "c.test.js": "3" });
  assert.deepEqual([state === "held", kept], [false, 1]);
});

test("any other line, or a test that does something of the owner's itself, asks again", async (t) => {
  // A yes to what a test does is a yes to that test as it was.
  const [line, tests] = await Promise.all([back(t, { "a.js": "DELETE all" }), back(t, { "a.test.js": "DELETE more" }, { "a.test.js": "DELETE" })]);
  assert.deepEqual([line, tests].map(({ state, kept }) => [state, kept]), [["held", 0], ["held", 0]]);
});
