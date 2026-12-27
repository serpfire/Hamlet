import assert from "node:assert/strict";
import { test } from "node:test";
import { Refused } from "../src/engine.ts";
import { asProposed } from "../src/planning.ts";
import { markOf, markUndrawn, undrawnOn } from "../src/undrawn.ts";
import { OPTION, rig, TWICE, WHY, yes } from "./undrawn-rig.ts";

test("a marked change that a second reader confirms passes with one look, while the owner is awake and was asked nothing", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION }, yes);
  assert.match(await r.check(), TWICE, "without a mark the old rule holds");
  assert.equal(r.asked.length, 0, "and no reader is asked");
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  assert.equal(await r.check(), "");
  assert.match(r.asked[0], /no page passes the new option yet[\s\S]*- web\/labels\.js[\s\S]*short = false/, "the reader sees the reason, the file and the change itself");
  await r.check();
  assert.equal(r.asked.length, 1, "the same code is read once");
  await r.alter({ "web/labels.js": OPTION.replace("None", "Nobody") });
  await r.check();
  assert.equal(r.asked.length, 2, "and changed code is read again");
});

test("a template, a style or a help page is never cleared by a mark, whatever a reader would say", async (t) => {
  for (const file of ["web/Page.vue", "web/help.md"]) {
    const r = await rig(t, { "web/labels.js": OPTION, [file]: file.endsWith("vue") ? "<template><p>Two</p></template>\n" : "Two\n" }, yes);
    markUndrawn(r.store, "s/a", WHY, "orchestrator");
    const failed = await r.check();
    assert.match(failed, TWICE, file), assert.match(failed, /touches a template, a style or a text/);
    assert.equal(r.asked.length, 0);
  }
});

test("only a planner says that work never lands, with a reason, and nothing that lands may build on it", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION }, yes), why = "a mock-up to look at", task = (key: string, never_lands?: string, deps: string[] = []) => ({ key, title: "T", brief: "b", deps, files: [`web/${key}.js`], checks: ["true"], never_lands });
  await assert.rejects(async () => r.tool("create_swarm", { id: "n", goal: "g", tasks: [task("a", "yes")] }), /a: never_lands is only for work/);
  await assert.rejects(async () => r.tool("create_swarm", { id: "n", goal: "g", tasks: [task("a", why), task("b", undefined, ["a"])] }), /b needs a, which never lands/);
  await r.tool("create_swarm", { id: "n", goal: "g", tasks: [task("a", why), task("b", why, ["a"])] });
  assert.equal(r.store.setting("never.n/b"), why);
  assert.equal("never_lands" in asProposed(task("x", why) as any), false);
});

test("the mark comes with the planner's plan and never with a builder's, and the planner can switch the rule off but never on", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION }, yes), task = (key: string, draws_nothing?: string) => ({ key, title: "T", brief: "b", deps: [], files: [`web/${key}.js`], checks: ["true"], draws_nothing });
  await assert.rejects(async () => r.tool("create_swarm", { id: "p", goal: "g", tasks: [task("a", "trust me")] }), /^Refused: a: draws_nothing is only for/);
  await r.tool("create_swarm", { id: "p", goal: "g", tasks: [task("a", WHY), task("b"), task("c", "none")] });
  assert.deepEqual(["p/a", "p/b", "p/c"].map((id) => markOf(r.store, id)), [WHY, null, null]);
  assert.equal("draws_nothing" in asProposed(task("x", WHY) as any), false);
  await r.tool("draws_nothing", { task: "p/a", why: "none" });
  assert.equal(markOf(r.store, "p/a"), null);
  for (const by of ["owner", "orchestrator"]) {
    await r.tool("undrawn_rule", { state: "off" }, by);
    await assert.rejects(async () => r.tool("undrawn_rule", { state: "on" }), /off and not on again/, `switched off by ${by}`);
    assert.equal(undrawnOn(r.store), false);
    await r.tool("undrawn_rule", { state: "on" }, "owner");
    assert.equal(undrawnOn(r.store), true);
  }
});

test("a component's script is read along with the rest", async (t) => {
  const r = await rig(t, { "web/labels.js": OPTION, "web/Page.vue": "<script setup>\nconst a = 2;\n</script>\n<template><p>One</p></template>\n" }, yes);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  assert.equal(await r.check(), "");
  assert.match(r.asked[0], /- web\/Page\.vue/), assert.match(r.asked[0], /- web\/labels\.js/);
});
