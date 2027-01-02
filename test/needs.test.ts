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

test("a change held back for a reason is never advised to land, and it is the owner's to see only once it seems forgotten", () => {
  let now = 1;
  const HOUR = 3_600_000, store = new Store(":memory:", () => now), engine = new Engine(store, RULES), queue = new Queue(engine, { project } as unknown as Repo, {} as Checks);
  const keys = ["lead", "mine", "passed", "pull", "session"];
  engine.createSwarm("s", "g", keys.map((key) => ({ key, title: `Title of ${key}`, brief: "b", deps: [], files: [key], checks: ["true"] })));
  for (const key of keys) {
    store.run("insert into commits (task, base, sha, small, paths) values (?, 'b', 'c', 0, '[]')", `s/${key}`);
    store.run("insert into cars (task, sha, state, note) values (?, 'c', 'queued', '')", `s/${key}`);
  }
  store.set("queue.paused", "until the morning");
  for (const [key, by] of [["lead", "orchestrator"], ["mine", "owner"], ["passed", "relay:orchestrator"], ["pull", "orchestrator"], ["session", "session:1"]] as const) queue.hold(`s/${key}`, "only after 5:40 AM", by);
  store.set("pull.s/pull", "12");
  const cards = () => needs(engine, queue).filter((c) => c.id.startsWith("held:")), ids = () => cards().map((c) => c.id.slice(7)).sort();

  assert.deepEqual(ids(), ["mine", "passed", "pull"]);
  now += 11 * HOUR;
  assert.deepEqual(ids(), ["mine", "passed", "pull"]);
  now += 2 * HOUR;
  assert.deepEqual(ids(), [...keys].sort());
  const late = cards().find((c) => c.id === "held:s/lead")!;
  assert.deepEqual([late.title, late.why], ["“Title of lead” has been held back for 13 hours.", "The reason the orchestrator gave: only after 5:40 AM"]);
  assert.match(late.choices[0].say!, /s\/lead has been held back for 13 hours: “only after 5:40 AM”/);
  for (const c of cards()) {
    assert.ok(c.choices[0].recommended && c.choices[0].tool === undefined, `${c.id}: what it advises changes nothing by itself`);
    assert.deepEqual(c.choices.slice(1).map((x) => [x.tool, x.recommended === true]), [["release_change", false], ["send_back", false], ["remove_change", false]], c.id);
  }
  // The orchestrator set itself a time for it, so it is not forgotten.
  store.run("insert into wakes (task, at, why) values ('s/lead', ?, 'after the deploy')", now + HOUR);
  assert.ok(!ids().includes("lead"));
});

test("a plan that was made to be read first is a card until it is started or dismissed, and a swarm that was paused is none", () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, RULES), queue = new Queue(engine, { project } as unknown as Repo, {} as Checks);
  const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning), plans = () => needs(engine, queue).filter((c) => c.id.startsWith("plan:"));
  const make = (id: string, goal: string, draft: boolean) => engine.createSwarm(id, goal, ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [`${id}/${key}`], checks: ["true"] })), draft);
  const long = "A reader can leave a comment on any part of a report, and the one who wrote the report is told of it";
  make("one", "Reports take comments.", true), make("two", `${long}.`, true), make("going", "g", false), make("paused", "g", false);
  engine.pause("paused");

  const [one, two, ...rest] = plans();
  assert.deepEqual([one.id, one.title, one.why, rest], ["plan:one", "Start the plan “Reports take comments”?", "It has 2 tasks, and none has begun.", []]);
  assert.ok(two.title.length < 90 && two.title.endsWith("…”?") && two.why.startsWith(`${long}. It has 2 tasks`), two.title);
  assert.deepEqual(one.choices.map((c) => [c.label, c.recommended === true, c.tool]), [["Read the plan", true, undefined], ["Start it", false, "resume_swarm"], ["Dismiss", false, "dismiss_swarm"]]);

  // Each button settles it, and one that is paused again after its start was read long ago.
  callTool(tools, "resume_swarm", one.choices[1].args, "owner");
  callTool(tools, "dismiss_swarm", two.choices[2].args, "owner");
  assert.deepEqual(plans(), []);
  engine.pause("one");
  assert.deepEqual(plans(), []);
});
