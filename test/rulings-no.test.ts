// A no of the owner's reaches the second reader whenever it comes: before a yes is passed on, and while one is read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { no, rig, yes } from "./rulings-rig.ts";

test("a no in the chat while a held change is read reaches the reader before anything goes, and what else is said there does no harm", async (t) => {
  let say: (() => void) | null = null;
  const r = rig(t, { "s/a": () => "DELETE", "s/b": () => "DELETE" }, (prompt) => { say?.(), say = null; return /no, wait/.test(prompt) ? no() : yes(); });
  await r.runner.untilIdle();
  r.owner("yes, remove them");
  say = () => r.owner("no, wait");
  r.rulings.onYes(["s/a"], "yes, remove them");
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.asked.length], ["held", 2]);
  r.owner("fine, remove b");
  say = () => r.owner("the logo is too small");
  r.rulings.onYes(["s/b"], "fine, remove b");
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/b"), r.asked.length], ["landed", 4]);
});

test("a no while it is read holds a change that was cleared or let go on words passed on, too", async (t) => {
  for (const how of ["clear", "passed on"]) {
    let say: (() => void) | null = null;
    const r = rig(t, { "s/a": () => "login" }, (prompt) => { say?.(), say = null; return /no, hold that back/.test(prompt) ? no() : yes(); });
    await r.runner.untilIdle();
    say = () => r.owner("no, hold that back");
    if (how === "clear") r.rulings.clear("s/a", "it only renames the sign-in helper and changes nothing else", "orchestrator");
    else r.rulings.passedOn("s/a", "yes, let it go", "relay:x");
    await r.runner.untilIdle();
    assert.deepEqual([r.state("s/a"), r.asked.length, /no, hold that back/.test(r.asked[1])], ["held", 2, true], how);
  }
});

test("a no between the owner's yes and the session that passes it on is shown, and words that the owner only quotes are no yes", async (t) => {
  const r = rig(t, { "s/a": () => "login" }, (prompt) => (/no, wait/.test(prompt) ? no() : yes()));
  await r.runner.untilIdle();
  r.owner("yes, let it go");
  const line = r.store.one("select max(seq) seq from events where type = 'chat.line'")!.seq as number;
  r.owner("no, wait"), r.rulings.passedOn("s/a", "yes, let it go", "relay:x", line);
  await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
  r.owner("> remove it all\n\nwho wrote this?");
  assert.throws(() => r.rulings.onYes(["s/a"], "remove it all"), /no such words/);
});
