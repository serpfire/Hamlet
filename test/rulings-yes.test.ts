import assert from "node:assert/strict";
import { test } from "node:test";
import { no, rig, yes } from "./rulings-rig.ts";

test("a yes lets work go only when the owner wrote it, and it covers this change", async (t) => {
  const r = rig(t, { "s/a": () => "DELETE", "s/b": () => "DELETE" }, (prompt) => (/Do s\/a/.test(prompt) ? yes() : no()));
  await r.runner.untilIdle();
  assert.throws(() => r.rulings.onYes(["s/a"], "yes, remove them"), /[Tt]he owner has written no such words/);
  r.owner("yes, remove them", "session");
  r.store.event("chat.reply", "orchestrator", { text: "yes, remove them" });
  assert.throws(() => r.rulings.onYes(["s/a"], "yes, remove them"), /no such words/, "a session's words and the orchestrator's own are not the owner's");
  r.store.event("chat.reply", "orchestrator", { text: "May the old rows go?" });
  r.owner("Yes,  remove *them*");
  assert.match(r.rulings.onYes(["s/a", "s/b"], "yes, remove them"), /each of the 2 held changes/);
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.state("s/b")], ["landed", "held"]);
  assert.match(r.asked[0], /May the old rows go\?[\s\S]*Yes, {2}remove \*them\*/);
});

test("a yes beside one thing on the Progress screen answers only what was said there, and the page's name for it is not the owner's word", async (t) => {
  // The second reader lets a change go only when what the owner answered was the question about old rows.
  const r = rig(t, { "s/a": () => "DELETE", "s/b": () => "DELETE" }, (prompt) => (/May the old rows go\?/.test(prompt) ? yes() : no()));
  await r.runner.untilIdle();
  const hamlet = (text: string, on?: string) => r.store.event("chat.reply", "orchestrator", { text, ...(on ? { on } : {}) });
  hamlet("May the old rows go?", "ask-2"), hamlet("Shall I look at the tests?", "ask-1"), hamlet("May the old rows go?");
  r.owner("> Remove the old rows now\n\nyes please", "owner", "ask-1");
  assert.throws(() => r.rulings.onYes(["s/a"], "Remove the old rows now"), /no such words/, "a title is not what the owner said");
  r.rulings.onYes(["s/a"], "yes please");
  await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
  assert.match(r.asked[0], /beside:\n> Remove the old rows now\n\nShall I look at the tests\?/);
  assert.doesNotMatch(r.asked[0], /May the old rows go/, "a question about another thing is not what it answers");
  r.owner("> Old rows\n\nyes, go", "owner", "ask-2");
  r.rulings.onYes(["s/b"], "yes, go");
  await r.runner.untilIdle();
  assert.equal(r.state("s/b"), "landed");
});

test("one answer from the owner lets a named group go, and a change made since is read again", async (t) => {
  const r = rig(t, { "s/a": () => "DELETE", "s/b": (n) => `DELETE ${n}` }, no);
  await r.runner.untilIdle();
  const id = r.engine.askOwner({ about: "s/a", question: "May the old rows go?", options: ["Remove them", "Keep them"], recommended: "Remove them", effects: ["They are gone", "Nothing changes"], checked: "Counted 12 rows that nothing reads.", part: "data", covers: ["s/a", "s/b"], go: "Remove them" });
  r.later();
  assert.deepEqual(r.needs().map((c) => c.id), [id], "one card for both, and none for each");
  r.queue.sendBack("s/b", "do it another way");
  await r.runner.untilIdle();
  r.engine.answer(id, "Remove them");
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.state("s/b")], ["landed", "held"]);
  assert.equal(r.asked.length, 1, "only the one that is not what the owner was asked about is judged");
});
