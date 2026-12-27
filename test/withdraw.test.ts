import assert from "node:assert/strict";
import { test } from "node:test";
import { entries } from "../src/answers.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { needs } from "../src/needs.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";

const project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project, WHY = "The code settles it: no page uses that colour.";
function hamlet() {
  const store = new Store(":memory:", () => 1000), engine = new Engine(store, { ...RULES, slots: 0 }), queue = new Queue(engine, { project } as never, {} as never);
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  store.run("update tasks set attempt = 1");
  const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning);
  const ask = (about = "s/a") => engine.askOwner({ about, question: "Blue?\n\nIt fits.", options: ["yes", "no"], recommended: "yes", effects: ["1", "2"], checked: "looked at the page and the code", part: "scope" });
  return { store, engine, queue, tools, ask, back: (decision: string, why = WHY, by = "orchestrator") => callTool(tools, "withdraw_question", { decision, why }, by) };
}

test("the orchestrator takes back its own open question, its card goes, and the owner reads why", () => {
  const h = hamlet(), id = h.ask();
  assert.equal(needs(h.engine, h.queue).length, 1);
  h.back(id);
  assert.deepEqual([needs(h.engine, h.queue).length, h.engine.attention().length], [0, 0]);
  const kept = entries(h.store).find((e) => e.id === id)!;
  assert.deepEqual([kept.status, kept.answer, kept.given_by_owner, kept.note], ["withdrawn", null, null, WHY]);
  assert.match(JSON.parse(h.store.one("select data from events where type = 'chat.note'")!.data).text, /^A question to you was taken back: “Blue\?”\. The code settles it/);
  assert.throws(() => h.engine.answer(id, "yes"), /closed: The code settles it/, "an answer that comes too late is told why");
  assert.throws(() => h.back(id), /closed already/);
});

test("one that the owner has answered, or a session has passed an answer to, stays as it is", () => {
  for (const by of ["owner", "relay:abc"]) {
    const h = hamlet(), id = h.ask();
    h.engine.answer(id, "no", by);
    assert.throws(() => h.back(id), /an answer stands/, by);
    assert.deepEqual({ ...h.store.one("select answer, by from decisions") }, { answer: "no", by });
  }
});

test("a question a builder waits on, one not with the owner, and one without a reason are not taken back, and nobody else takes one back", () => {
  const h = hamlet(), choice = h.engine.ask("s/a", "Which?", ["x", "y"], "x");
  assert.throws(() => h.back(choice), /settle_choice/);
  h.ask(choice);
  assert.throws(() => h.back(choice), /the agent on s\/a waits for [Tt]he owner's answer/);
  assert.throws(() => h.engine.settleChoice(choice, "x", "because"), /only [Tt]he owner answers/);
  const own = h.ask();
  assert.throws(() => h.back(own, "no"), /why says/);
  assert.throws(() => h.back("s/a?9"), /no decision/);
  for (const by of ["session:abc", "relay:abc", "owner"]) assert.throws(() => h.back(own, WHY, by), /only the orchestrator/, by);
  assert.equal(needs(h.engine, h.queue).length, 2);
  assert.ok(toolList(h.tools).some((t: any) => t.name === "withdraw_question"));
});
