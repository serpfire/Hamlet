// A no that the owner writes about a change that is finished already: with Send back, or as a comment. The change is built again, and nothing
// may let it go without that no having been read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { no, rig, yes } from "./rulings-rig.ts";

const NO = "no, do not remove those rows", WHY = "it does what those words say, and nothing else at all";
const BACK: Record<string, (r: ReturnType<typeof rig>, by: string) => unknown> = {
  "sent back": (r, by) => callTool(makeTools(r.engine, r.queue, r.repo.project, {} as never, {} as never), "send_back", { task: "s/a", words: NO }, by),
  "a comment": (r, by) => r.queue.sendBack("s/a", NO, true, by),
};
for (const [way, say] of Object.entries(BACK)) test(`${way}: the owner's no reaches whoever judges the change that is built after it`, async (t) => {
  const r = rig(t, { "s/a": (n) => `DELETE ${n}` }, (prompt) => (prompt.includes(NO) ? no() : yes()));
  await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
  r.owner("yes, remove them"), r.rulings.onYes(["s/a"], "yes, remove them");
  await say(r, "owner"), await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.asked.at(-1)!.includes(`(to the builder of s/a) ${NO}`)], ["held", true]);
  assert.deepEqual({ ...r.store.one("select sender, turn is not null given from messages where body = ?", NO) }, { sender: "owner", given: 1 });
});

test("a no with which a finished change was sent back is shown when what is built after it is to be cleared", async (t) => {
  const r = rig(t, { "s/a": (n) => `login ${n}` }, (prompt) => (prompt.includes(NO) ? no() : yes()));
  await r.runner.untilIdle();
  r.queue.sendBack("s/a", NO, false, "owner"), await r.runner.untilIdle();
  r.rulings.clear("s/a", WHY), await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
});
