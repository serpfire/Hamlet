import assert from "node:assert/strict";
import { test } from "node:test";
import { Accept } from "../src/accept.ts";
import { Learning } from "../src/learn.ts";
import { rig, yes, no } from "./rulings-rig.ts";
import type { TestContext } from "node:test";

function hamlet(t: TestContext, reads: (prompt: string) => { ok: boolean; why: string } = yes) {
  const r = rig(t, { "s/a": () => "x" }, yes), learning = new Learning(r.engine), asked: string[] = [];
  const accept = new Accept(r.engine, learning, r.rulings, { judgeText: async (_, prompt) => (asked.push(prompt), reads(prompt)) });
  const suggest = (title: string, loosens = true): number => learning.suggest(title, `why ${title}`, loosens);
  const state = (id: number) => r.store.one("select state, said from improvements where id = ?", id)!;
  return { ...r, learning, accept, asked, suggest, stands: (id: number) => state(id).state as string, state };
}

test("The owner's words in the chat accept the suggestions they name, each read by itself, and it stays the owner's", async (t) => {
  const h = hamlet(t, (prompt) => (/# The suggestion, number \d+\n\n<part-\w+>\nOne look/.test(prompt) ? yes() : no())), one = h.suggest("One look"), two = h.suggest("No looks");
  await assert.rejects(h.accept.onYes([one], "I approve 1 / 2", "", "orchestrator"), /[Tt]he owner has written no such words/);
  h.store.event("chat.reply", "orchestrator", { text: "May one look be enough?" });
  h.owner("I approve 1 / 2");
  const said = await h.accept.onYes([one, two, one], "I approve 1 / 2", "", "orchestrator");
  assert.match(said, new RegExp(`^${one}: accepted on the owner's yes[^\\n]*\\n${two}: still open\\. The second reader does not find`));
  assert.deepEqual([h.stands(one), h.stands(two), h.asked.length], ["accepted", "open", 2]);
  assert.match(h.asked[0], /May one look be enough\?[^]*I approve 1 \/ 2/);
  assert.match(h.state(one).said, /^owner: in the chat, .*"I approve 1 \/ 2"$/);
  assert.throws(() => h.learning.settle(one, "declined", "orchestrator", "it changed"), /only [Tt]he owner can decline it/);
  await assert.rejects(h.accept.onYes([one], "I approve 1 / 2", "", "orchestrator"), /is accepted already/, "a yes counts once");
});

test("a card counts only as the owner answered it on the page, and what each option does is shown to the reader", async (t) => {
  const h = hamlet(t), one = h.suggest("One look");
  const ask = () => h.engine.askOwner({ about: "s/a", question: "Is one look enough when nothing changes?", options: ["Yes, one look", "No"], recommended: "Yes, one look", effects: ["Builders look once", "Nothing changes"], checked: "Counted 40 such looks.", part: "data" });
  const passed = ask();
  await assert.rejects(h.accept.onYes([one], "", passed, "orchestrator"), /not answered by [Tt]he owner on the page/);
  h.engine.answer(passed, "Yes, one look");
  await assert.rejects(h.accept.onYes([one], "", passed, "orchestrator"), /not answered by [Tt]he owner on the page/, "a session may have pressed it");
  const card = ask();
  h.store.event("decision.channel", card, { by: "owner" });
  h.engine.answer(card, "Yes, one look");
  assert.match(await h.accept.onYes([one], "", card, "orchestrator"), /accepted on [Tt]he owner's yes/);
  assert.match(h.asked[0], /Is one look enough[^]*Yes, one look: Builders look once[^]*answered on the card/);
});

test("nothing is accepted when the owner writes meanwhile, when it changed, when the reader is not there, or by anybody else", async (t) => {
  let during = (): void => {};
  const h = hamlet(t, () => (during(), yes())), one = h.suggest("One look"), own = h.suggest("Faster looks", false);
  h.owner("yes to one look");
  const go = (id = one, by = "orchestrator") => h.accept.onYes([id], "yes to one look", "", by);
  await assert.rejects(go(own), /yours to accept/);
  await assert.rejects(go(99), /no improvement/);
  await assert.rejects(go(one, "session:x"), /this is for the orchestrator/);
  await assert.rejects(h.accept.onYes([], "yes to one look", "", "orchestrator"), /names 1 to 5/);
  during = () => void h.owner("wait, not that one");
  assert.match(await go(), /still open: [Tt]he owner has written something/);
  during = () => void h.store.run("update improvements set why = 'and no review' where id = ?", one);
  assert.match(await go(), /still open: it was changed while it was read/);
  during = () => { throw new Error("no plan is left"); };
  assert.match(await go(), /could not be asked \(no plan is left\)/);
  assert.equal(h.stands(one), "open");
});
