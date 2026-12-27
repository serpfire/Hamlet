// What a change breaks that its own checks do not name is found on current main before its review, and only what is its own sends it back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hamlet, put, says } from "./near-rig.ts";

test("work that breaks a guard its checks do not name goes back before review, with what the guard said, and lands once it is mended", async (t) => {
  const { prompts, ended } = await hamlet(t, { "guards/list.test.mjs": says('text("list.txt") === "one"'), "list.txt": "one" }, (n, at) => put(at, { "list.txt": n === 1 ? "two" : "one", "new.txt": "made" }));
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /your change breaks a test that they do not name[^]*\$ node --test guards\/list\.test\.mjs[^]*it does not hold/);
  assert.doesNotMatch(prompts[1], /Main has moved/);
  assert.deepEqual(ended.map((e) => [e.verdict, e.files]), [["back", ["guards/list.test.mjs"]], ["passes", undefined]]);
});

test("a guard that is red on main already sends nobody back", async (t) => {
  const { prompts, ended } = await hamlet(t, { "guards/old.test.mjs": says("false") }, (_, at) => put(at, { "new.txt": "made" }));
  assert.equal(prompts.length, 1);
  assert.deepEqual(ended.map((e) => [e.verdict, e.files, e.why]), [["not-its-own", ["guards/old.test.mjs"], undefined]]);
});
