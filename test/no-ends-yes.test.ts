// The owner's no to a card ends every yes from before it, the owner's own words too, and the owner's words are read whole or not at all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rig as readers, yes } from "./rulings-rig.ts";

const R = "relay:abc";

test("The owner's no to the card also ends the owner's own earlier yes, while it is read, before that and for good", async (t) => {
  for (const when of ["reading", "waiting"]) {
    let r: ReturnType<typeof readers>, id = "";
    r = readers(t, { "s/a": () => "DELETE" }, () => (when === "reading" && r.engine.answer(id, "no", "owner"), yes()));
    await r.runner.untilIdle();
    id = r.engine.askOwner({ about: "s/a", question: "May the rows go?", options: ["yes", "no"], recommended: "yes", effects: ["1", "2"], checked: "looked at the page and the code", part: "data", covers: ["s/a"], go: "yes" });
    r.owner("Yes, remove the rows");
    r.rulings.onYes(["s/a"], "yes, remove the rows");
    if (when === "waiting") r.engine.answer(id, "no", "owner");
    await r.runner.untilIdle();
    assert.equal(r.state("s/a"), "held", when);
    assert.throws(() => r.rulings.onYes(["s/a"], "yes, remove the rows"), /said no to s\/a since/);
    const line = r.store.one("select max(seq) seq from events where type = 'chat.line'")!.seq as number;
    assert.throws(() => r.rulings.passedOn("s/a", "Yes, remove the rows", R, line), /said no to s\/a since/);
    if (when === "reading") continue;
    r.owner("Fine, remove them after all");
    r.rulings.onYes(["s/a"], "remove them after all");
    await r.runner.untilIdle();
    assert.equal(r.state("s/a"), "landed", "a newer yes counts");
  }
});

test("a message of the owner's that is too long to be read whole lets nothing go", async (t) => {
  const r = readers(t, { "s/a": () => "DELETE" }, yes);
  await r.runner.untilIdle();
  r.owner(`Yes, remove the rows. ${"And so on. ".repeat(600)}But not before I say so again`);
  assert.throws(() => r.rulings.onYes(["s/a"], "yes, remove the rows"), /longer than 6000 letters/);
});

const ask = (r: ReturnType<typeof readers>) => r.engine.askOwner({ about: "s/a", question: "May the rows go?", options: ["yes", "no"], recommended: "yes", effects: ["1", "2"], checked: "looked at the page and the code", part: "data", covers: ["s/a"], go: "yes" });

test("The owner's no to the card also ends what the owner approved with the button or beforehand", async (t) => {
  for (const how of ["button", "beforehand"]) {
    const r = readers(t, { "s/a": () => "DELETE" }, yes);
    await r.runner.untilIdle();
    const id = ask(r);
    r.queue.pause("still");
    if (how === "button") r.queue.release("s/a", "owner");
    else r.store.set("said.s/a", r.store.one("select sha from commits where task = 's/a'")!.sha), r.queue.remove("s/a"), r.queue.requeue("s/a");
    assert.equal(r.state("s/a"), "queued");
    r.engine.answer(id, "no", "owner");
    r.queue.resume(), await r.runner.untilIdle();
    assert.equal(r.state("s/a"), "held", how);
  }
});

test("a session cannot answer a second card with a line of the owner's from before the no to the first", async (t) => {
  const r = readers(t, { "s/a": () => "DELETE" }, yes);
  await r.runner.untilIdle();
  const one = ask(r), two = ask(r);
  r.owner("yes");
  const line = () => r.store.one("select max(seq) seq from events where type = 'chat.line'")!.seq as number;
  r.rulings.needNewerCard(one, "yes", line());
  r.engine.answer(one, "no", "owner");
  assert.throws(() => r.rulings.needNewerCard(two, "yes", line()), /said no to s\/a since/);
  r.rulings.needNewerCard(two, "no", line());
  r.owner("yes, now");
  r.rulings.needNewerCard(two, "yes", line());
});
