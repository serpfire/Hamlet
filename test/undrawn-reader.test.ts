import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { Refused } from "../src/engine.ts";
import { markUndrawn, switchUndrawn, undrawn } from "../src/undrawn.ts";
import { OWNER, OPTION, rig, TWICE, WHY, yes } from "./undrawn-rig.ts";

test("with a reader who disagrees, is unsure in form, or cannot be asked, the change counts as drawn", async (t) => {
  let answer = JSON.stringify({ ok: false, why: "Page.vue:3 passes it" });
  const r = await rig(t, { "web/labels.js": OPTION }, () => answer);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  const refused = await r.check();
  assert.match(refused, TWICE), assert.match(refused, /does not agree that nothing visible changes: Page\.vue:3 passes it/);
  answer = JSON.stringify({ why: "maybe" }), await r.alter({ "web/labels.js": `${OPTION}\n` });
  const odd = await r.check();
  assert.match(odd, /could not be asked/), assert.match(odd, OWNER, "with its second version made, the owner is still asked");
  answer = "not json";
  assert.match(await r.check(), OWNER, "a reading that failed is tried again and still lets nothing through");
  assert.equal(r.store.one("select count(*) n from events where type = 'undrawn.failed'")!.n, 2);
});

test("the switch brings the old rule back at once, and a mark needs a reason and work that is not finished", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION }, yes);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  switchUndrawn(r.store, false, "owner");
  assert.match(await r.check(), TWICE);
  assert.equal(r.asked.length, 0);
  switchUndrawn(r.store, true, "owner");
  assert.equal(await r.check(), "");
  assert.throws(() => markUndrawn(r.store, "s/a", "trust me", "orchestrator"), Refused);
  assert.throws(() => markUndrawn(r.store, "s/none", WHY, "orchestrator"), Refused);
});

test("a reader who hangs, or a switch thrown while it reads, leaves the old rule, and a check that is stopped stays stopped", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION }, yes);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  const sha = (await r.repo.seal("s/a", execFileSync("git", ["rev-parse", "HEAD"], { cwd: r.path, encoding: "utf8" }).trim(), "x"))!, base = execFileSync("git", ["rev-parse", `${sha}^`], { cwd: r.path, encoding: "utf8" }).trim();
  const go = (judge: any, signal = new AbortController().signal) => undrawn(r.store, r.repo, judge, { task: "s/a", base, sha, tree: `t${Math.random()}`, others: [] }, ["web/labels.js"], signal, 50);
  const hangs = (_: string, __: string, ___: string, signal: AbortSignal) => new Promise((_, no) => {
    const end = (): void => no(new Error("stopped"));
    if (signal.aborted) end();
    signal.addEventListener("abort", end);
    setTimeout(end, 5000);
  });
  assert.match((await go(hangs)).why!, /could not be asked/);
  const over = new AbortController(), stopped = go(hangs, over.signal);
  over.abort();
  await assert.rejects(stopped);
  assert.deepEqual(await go(async () => (switchUndrawn(r.store, false, "owner"), { ok: true, why: "" })), { same: false });
});
