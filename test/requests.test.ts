import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { needs } from "../src/needs.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { reminder } from "../src/requests.ts";
import { Store } from "../src/store.ts";

const project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project;
const WHAT = "Run one command to sign in to the host", HOW = "The deploy needs it. In Terminal, run:\n\n```\nhost login\n```";
function hamlet() {
  const store = new Store(":memory:", () => 1000), engine = new Engine(store, { ...RULES, slots: 0 }), queue = new Queue(engine, { project } as never, {} as never);
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning);
  return { store, tools, cards: () => needs(engine, queue), fail: () => (store.run("insert into attempts (id, task, n, provider, state, note) values ('s/a#1', 's/a', 1, 'claude', 'failed', 'no sign-in')"), store.run("update tasks set state = 'failed', attempt = 1"), store.run("update effects set state = 'done' where kind = 'chat'")),
    ask: (more: object = {}, by = "orchestrator") => callTool(tools, "request_step", { what: WHAT, how: HOW, ...more }, by) as number,
    close: (request: number, by = "orchestrator") => callTool(tools, "close_request", { request, why: "the deploy went through" }, by) };
}

test("a step only the owner can do is a line of the chat and one card, which opens that line and answers it", () => {
  const h = hamlet(), line = h.ask(), [card, ...others] = h.cards();
  assert.deepEqual([card.id, card.title, card.why, card.request, others], [`request:${line}`, WHAT, HOW, line, []]);
  assert.deepEqual(card.choices.map((c) => [c.label, c.recommended === true, c.say ?? c.open]), [["Done", true, `> ${WHAT}\n\nDone.`], ["Open it in the chat", false, { kind: "line", id: String(line) }]]);
  const said = h.store.one("select type, data from events where seq = ?", line)!;
  assert.deepEqual([said.type, JSON.parse(said.data)], ["chat.reply", { text: `**${WHAT}**\n\n${HOW}` }]);
});

test("the card goes once the orchestrator has what it asked for, and until then each of its turns begins with a reminder", () => {
  const h = hamlet();
  assert.equal(reminder(h.store), "");
  const line = h.ask();
  assert.ok(reminder(h.store).includes(`${line} “${WHAT}”`));
  h.close(line);
  assert.deepEqual([h.cards(), reminder(h.store)], [[], ""]);
  assert.throws(() => h.close(line), /no request/);
  assert.notEqual(h.ask(), line, "what is needed again is asked again");
});

test("an ordinary line of the orchestrator's is no card, also when it asks something", () => {
  const h = hamlet();
  h.store.event("chat.reply", "orchestrator", { text: "Could you run `host login`?" });
  assert.deepEqual(h.cards(), []);
});

test("one that is unclear, asked twice, about no task, or from anybody else is refused, and nothing is said in the chat", () => {
  const h = hamlet();
  for (const [more, why] of [[{ what: "x".repeat(90) }, /what is one line/], [{ what: "a\nb" }, /what is one line/], [{ what: " " }, /what is one line/], [{ how: "do it" }, /how says/], [{ task: "s/none" }, /no task/]] as const) assert.throws(() => h.ask(more), why);
  for (const by of ["session:abc", "relay:abc", "owner"]) assert.throws(() => h.ask({}, by), /only the orchestrator/, by);
  assert.equal(h.store.one("select count(*) n from events where type = 'chat.reply'")!.n, 0);
  const line = h.ask();
  assert.throws(() => h.ask(), /asked that already/);
  assert.throws(() => h.close(line, "session:abc"), /only the orchestrator/);
  assert.equal(h.cards().length, 1);
  assert.ok(["request_step", "close_request"].every((n) => toolList(h.tools).some((t: any) => t.name === n)));
});

test("a stopped task that waits for the step has that one card, and its own again after it", () => {
  const h = hamlet();
  h.fail();
  assert.deepEqual(h.cards().map((c) => c.id), ["failed:s/a"]);
  const line = h.ask({ task: "s/a" });
  assert.deepEqual(h.cards().map((c) => [c.id, c.task]), [[`request:${line}`, "s/a"]]);
  h.close(line);
  assert.deepEqual(h.cards().map((c) => c.id), ["failed:s/a"]);
});
