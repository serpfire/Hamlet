import assert from "node:assert/strict";
import { test } from "node:test";
import { Lists } from "../src/lists.ts";
import { Reviews } from "../src/review.ts";

/** What a proof shows when the script that writes the lists ends this way. */
const prove = async (ran: () => object, again: boolean, stop = new AbortController()): Promise<string> => {
  let dropped = 0;
  const project = { generated: [{ run: "w", files: ["l"], paths: ["src/**"] }], allowChecks: ["node"] };
  const repo: any = { project, at: async () => "/nowhere", drop: async () => void (dropped += 1), put: async () => {}, stage: async () => [], changed: async () => ["src/a"] };
  const checks = { lists: new Lists(repo, async () => ran() as any, () => {}), once: async () => ({ passed: false, out: "red" }) };
  const said = await (Reviews.prototype as any).prove.call({ project, repo, checks }, "sha", "n", { command: "node x", files: [] }, stop.signal, again).then((s: any) => `${s.state}: ${s.why}`, () => "thrown");
  assert.equal(dropped, 1, "its worktree is dropped");
  return said;
};
const hangs = () => ({ code: null, out: "", stopped: "time" });

test("a list script that hangs costs one proof, but in a re-read the review starts over", async () => {
  assert.match(await prove(hangs, false), /^none: .*did not finish/);
  assert.equal(await prove(hangs, true), "thrown");
});

test("a review that is stopped stays stopped", async () => {
  const stop = new AbortController();
  assert.equal(await prove(() => { stop.abort(); return hangs(); }, false, stop), "thrown");
});
