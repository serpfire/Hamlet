import assert from "node:assert/strict";
import { test } from "node:test";
import type { Looks } from "../src/look.ts";
import { show } from "../src/tour.ts";
import { markUndrawn } from "../src/undrawn.ts";
import { ASK, OPTION, rig, STORE, WHY } from "./undrawn-rig.ts";

test("taking a mark off says when it comes too late, and a better reason is read anew", async (t) => {
  let ok = false;
  const r = await rig(t, STORE, () => JSON.stringify({ ok, why: "Page.vue:3 passes it" })), off = () => r.tool("draws_nothing", { task: "s/a", why: "none" });
  markUndrawn(r.store, "s/a", WHY, "orchestrator"), await r.check(), await r.check();
  assert.equal(r.asked.length, 1);
  ok = true, markUndrawn(r.store, "s/a", "Page.vue:3 passes it only behind a switch that is off", "orchestrator");
  assert.equal(await r.check(), "");
  assert.equal(r.asked.length, 2), assert.match(r.asked[1], /behind a switch that is off[^]*A reader refused this change before/);
  assert.equal(await off(), "The mark is off.");
  r.store.run("update tasks set state = 'checking', attempt = 1 where id = 's/a'"), r.store.tx(() => r.engine.effect("s/a#1:review:1", "review", "s/a#1"));
  assert.match(String(await off()), /is in review/);
  r.store.run("update tasks set state = 'done' where id = 's/a'");
  assert.match(String(await off()), /is finished/);
});

test("the reader is told of the other files, of a question that came after a reading, and why an earlier version was refused", async (t) => {
  let ok = true;
  const r = await rig(t, { ...STORE, "api.js": "export const names = 2;\n", "labels.test.js": "// a test\n" }, () => JSON.stringify({ ok, why: "Page.vue:3 passes it" }));
  markUndrawn(r.store, "s/a", WHY, "orchestrator"), r.store.run("update tasks set files = '[\"**\"]' where id = 's/a'");
  r.store.event("tour.made", "s/a", { questions: 1 });
  assert.equal(await r.check(), "", "a question kept without its words, as they once were, stops nothing");
  assert.match(r.asked[0], /Judge these just as strictly[^]*- api\.js\n/), assert.doesNotMatch(r.asked[0], /- labels\.test\.js|[Tt]he owner was asked|A reader refused/);
  r.store.run("update tasks set attempt = 1 where id = 's/a'"), await show(r.engine, { missing: async () => [] } as unknown as Looks, "s/a", "The reports page.", [ASK]);
  ok = false, await r.check();
  assert.equal(r.asked.length, 2, "the same code is read again once the owner was asked something");
  await r.alter({ "web/labels.js": `${OPTION}// again\n` }), await r.check();
  assert.match(r.asked[2], /A reader refused this change before[^]*Page\.vue:3 passes it/);
});
