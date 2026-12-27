import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { BLOCKED, Engine, RULES, UNCHANGED } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { needs } from "../src/needs.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Checks } from "../src/checks.ts";
import type { Repo } from "../src/repo.ts";
import type { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const project = { allowChecks: [], quickChecks: [], buildChecks: [], landChecks: [], deploys: [], batch: 6, track: null } as unknown as Project;

test("every card says what happened, gives choices that work with one to take first, and says what waiting means", () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, { ...RULES, oneWay: { touches: [], paths: ["migrations/**"] } });
  const queue = new Queue(engine, { project } as unknown as Repo, {} as Checks);
  const sources = { untold: () => [{ item: "bead:bd-1", why: "br: it is locked\nmore" }], tellAgain: () => {} } as unknown as Sources;
  engine.createSwarm("s", "g", ["ask", "failed", "approve", "byhand", "ejected"].map((key) => ({ key, title: `Title of ${key}`, brief: "b", deps: [], files: [key], checks: ["true"] })));
  assert.deepEqual(needs(engine, queue), []);

  const choice = engine.ask("s/ask", "Split?", ["Show", "Hide"], "Hide");
  assert.deepEqual(needs(engine, queue), [], "a builder's choice is the orchestrator's until it is passed on");
  engine.askOwner({ about: choice, question: "Should a shop with no reviews show the stars?\n\nHiding them is clearer than an empty row.", options: ["Show an empty row", "Hide the stars"], recommended: "Hide the stars", effects: ["People see an empty box", "People see one row less"], checked: "Counted 12 shops with no reviews.", part: "screen" });
  store.run("update effects set state = 'done' where kind = 'chat'");
  engine.stop("s/failed", "failed: the tests are red\nline two");
  for (const [task, state, ejects, paths] of [["approve", "held", 0, '["migrations/1.sql"]'], ["byhand", "held", 0, "[]"], ["ejected", "ejected", 9, "[]"]] as const) {
    store.run("insert into commits (task, base, sha, small, paths) values (?, 'b', 'c', 0, ?)", `s/${task}`, paths);
    store.run("insert into cars (task, sha, state, ejects, note) values (?, 'c', ?, ?, 'why it is so')", `s/${task}`, state, ejects);
  }
  store.set("main.red", '["npm test"]');
  store.set("queue.paused", "checking batch 3: a page of output\nmore of it");
  store.run("insert into batches (id, cars, state, note) values (2, '[]', 'done', 'its slow checks never finished: x')");

  const cards = needs(engine, queue, sources), tools = makeTools(engine, queue, project, {} as Plans, {} as Learning, undefined, sources);
  assert.deepEqual(cards.map((c) => c.id), ["s/ask?1", "queue", "main", "failed:s/failed", "held:s/approve", "held:s/byhand", "ejected:s/ejected", "slow:2", "untold:bead:bd-1"]);
  for (const card of cards) {
    assert.deepEqual(card.choices.map((c) => c.recommended === true), card.choices.map((_, i) => i === 0), `${card.id}: the one to take comes first`);
    assert.ok(card.title.length < 90 && card.otherwise !== "" && !card.why.includes("\n"), card.id);
    for (const c of card.choices) {
      assert.equal([c.tool, c.say, c.open].filter((x) => x !== undefined).length, 1, `${card.id}: ${c.label}`);
      if (c.tool === undefined) continue;
      const missing = Object.entries(tools[c.tool].args).filter(([k, a]) => !a.optional && !(k in (c.args ?? {})) && k !== c.needs);
      assert.deepEqual(missing, [], `${card.id}: ${c.label}`);
    }
  }
  assert.deepEqual([cards[0].title, cards[0].why, cards[0].choices[0].label], ["Should a shop with no reviews show the stars?", "Hiding them is clearer than an empty row.", "Hide the stars"]);
  assert.deepEqual([cards[0].choices[0].does, /12 shops/.test(cards[0].more!)], ["People see one row less", true]);
  assert.match(cards[4].why, /needs your yes because of migrations\/1\.sql \(/);

  // Where starting over would end the same, the card does not advise it.
  for (const why of [`${BLOCKED}no such table`, `${UNCHANGED}look again`]) {
    store.run("update attempts set note = ? where task = 's/failed'", why);
    const [first, ...rest] = needs(engine, queue).find((c) => c.id === "failed:s/failed")!.choices;
    assert.ok(first.recommended && first.tool === undefined && first.say!.includes("s/failed"), why);
    assert.ok(rest.every((c) => c.label !== "Try again" && !c.recommended), why);
  }

  // The lead can give a task more looks while it is being worked on, and at no other time.
  store.run("update tasks set state = 'running', attempt = 1 where id = 's/failed'");
  callTool(tools, "give_looks", { task: "s/failed", looks: 3, why: "the chart is still cut off" }, "orchestrator");
  assert.deepEqual(store.all("select ref, json_extract(data, '$.looks') n from events where type = 'looks.given'").map((r) => [r.ref, r.n]), [["s/failed#1", 3]]);
  store.run("update tasks set state = 'failed' where id = 's/failed'");
  assert.throws(() => callTool(tools, "give_looks", { task: "s/failed", looks: 3, why: "x" }, "orchestrator"), /not being worked on/);

  // Pressing one settles it, and a pause made on purpose needs nobody.
  callTool(tools, "answer", cards[0].choices[0].args, "owner");
  callTool(tools, "retry_task", cards[3].choices[0].args, "owner");
  store.set("queue.paused", "until the morning");
  assert.deepEqual(needs(engine, queue).map((c) => c.id).slice(0, 2), ["main", "held:s/approve"]);
});
