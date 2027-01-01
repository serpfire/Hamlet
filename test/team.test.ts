import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { asleep, rest, stirs } from "../src/awake.ts";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { unrelated, type Looks } from "../src/look.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { commandsFor, idle, testCommand } from "../src/proofs.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import type { Reviews } from "../src/review.ts";
import { Sources, type Exec } from "../src/sources.ts";
import { Store } from "../src/store.ts";
import { Team } from "../src/team.ts";
import { closeQuestions, settled, show, waiting } from "../src/tour.ts";

const tests = [{ under: "api/", run: "node alone.mjs REST" }, { under: "pipeline/", run: "node --test FILE" }];
const plan = (key: string, more: object = {}) => ({ key, title: `Title ${key}`, brief: `the brief of ${key}`, deps: [] as string[], files: [key], checks: ["true"], ...more });
const said = (reply: any): string => reply.result.content[0].text;

test("a test is run the way its own suite runs it, whatever command a proof came with", () => {
  assert.equal(testCommand({ tests }, "api/tests/x.test.js"), "node alone.mjs tests/x.test.js");
  assert.equal(testCommand({ tests }, "web/x.test.js"), null);
  for (const bad of ["api/../x.test.js", "api/x y.test.js", "api/x;ls.test.js"]) assert.equal(testCommand({ tests }, bad), null, bad);
  assert.deepEqual(commandsFor({ tests }, "npx --prefix api vitest run tests/x.test.js", []), ["node alone.mjs tests/x.test.js"]);
  assert.deepEqual(commandsFor({ tests }, "npx --prefix api vitest run x.test.js", ["api/tests/deep/x.test.js"]), ["node alone.mjs tests/deep/x.test.js"]);
  assert.deepEqual(commandsFor({ tests }, "node --test pipeline/a.test.js pipeline/b.test.js", []), ["node --test pipeline/a.test.js", "node --test pipeline/b.test.js"]);
  for (const kept of ["npx --prefix api vitest run tests/x.test.js -t one", "node --check api/src/x.js", "npm --prefix api run test:arch-boundary"]) assert.deepEqual(commandsFor({ tests }, kept, []), [kept]);
});

test("a run that tested nothing is told from one that failed or passed", () => {
  for (const out of ["No test files found, exiting with code 1", " Test Files  1 skipped (1)\n      Tests  3 skipped (3)", "ℹ tests 0\nℹ pass 0", "# tests 0", "Could not find '/x/a.test.js'", "failed to load config from /x/vitest.config.js"]) assert.notEqual(idle(out), null, out);
  for (const out of ["      Tests  1 failed | 2 passed (3)", "      Tests  4 passed | 1 skipped (5)", "ℹ tests 3\nℹ fail 1", "AssertionError: 1 !== 2", ""]) assert.equal(idle(out), null, out);
});

test("a live route that fails is the change's own only when the change speaks of it", () => {
  const failed = (path: string, status = 500) => `the console shows an error: Failed to load resource: the server responded with a status of ${status} () (https://api.example.com${path})`, origin = "http://127.0.0.1:1";
  assert.deepEqual(unrelated([failed("/api/news-items/12"), failed("/api/news-items/12", 404)], origin, "+const totals = 1"), ["/api/news-items/12"]);
  assert.equal(unrelated([failed("/api/news-items/12")], origin, "+fetch(`/api/news-items/${id}`)"), null);
  assert.equal(unrelated([failed("/api/news-items/12"), "the page scrolls sideways by 4px"], origin, ""), null, "something else is wrong too");
  assert.equal(unrelated([failed("/api/12")], origin, ""), null, "a route with no words could be anyone's");
  assert.equal(unrelated([`the console shows an error: Failed to load resource: the server responded with a status of 404 () (${origin}/src/a.js)`], origin, ""), null, "the dev server's files are the change's");
  assert.equal(unrelated([], origin, ""), null);
});

test("live data is asked one question at a time, cut to size, logged without its answer, and only by whom it is for", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-")), ask = join(dir, "ask.mjs"), store = new Store(":memory:", () => 0), engine = new Engine(store, RULES);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(ask, `const q = process.argv.at(-1); if (q === "bad") { console.error("no such column"); process.exit(3); } const cols = Array.from({ length: 400 }, (_, i) => "c" + i).join(", "); if (q === "wide") { console.error("no such column: nope at offset 7\\ncolumns of sites: " + cols + "\\ncolumns of teams: " + cols); process.exit(3); } if (q === "widest") { console.error("no such column: nope" + cols.repeat(12)); process.exit(3); } if (q === "long") { console.error("x".repeat(5000) + " the reason"); process.exit(3); } for (let i = 0; i < (q === "many" ? 500 : 1); i += 1) console.log(q + " token=abcdefghijkl " + i);`);
  writeFileSync(join(dir, "past.jsonl"), [{ ts: "2026-08-01", question: "Show Acme rows in the monthly report?", answer: "yes" }, { ts: "2026-09-01", question: "Show Acme rows in the monthly report?", answer: "no, hide them" }, { ts: "2026-09-02", question: "Acme report rows overnight?", answer: "yes", overnight: true }, { asked_at: "2026-09-03", question: "Acme report by a session?", answer: "yes", given_by_owner: null }, { ts: "2026-09-04", question: "Which colour?", answer: "blue" }].map((e) => JSON.stringify(e)).join("\n"));
  const project = { repo: dir, tests: [], buildChecks: [], decided: [join(dir, "gone.jsonl"), join(dir, "past.jsonl")], lookups: [{ name: "db", run: `node ${ask}`, about: "the database", for: ["orchestrator", "builder"] }, { name: "cost", run: `node ${ask}`, about: "costs", for: ["orchestrator"] }] } as unknown as Project;
  const team = new Team(engine, { project } as unknown as Repo, {} as Checks);
  assert.match(await team.lookUp("db", "select 1", "builder", "s/a"), /^select 1 token=\[left out\] 0$/);
  const many = await team.lookUp("db", "many", "builder", "s/a");
  assert.deepEqual([many.split("\n").length, /500 lines in all/.test(many)], [31, true]);
  await assert.rejects(team.lookUp("db", "bad", "builder", "s/a"), /no such column/);
  assert.throws(() => team.lookUp("cost", "x", "builder", "s/a"), /not one of: db/);
  assert.throws(() => team.lookUp("db", "--write", "builder", "s/a"), /dash/);
  assert.deepEqual(store.all("select data from events where type = 'lookup.ran'").map((e) => JSON.parse(e.data)).map((e) => [e.question, e.lines, "answer" in e]), [["select 1", 1, false], ["many", 500, false], ["bad", 0, false]]);
  // Every column of every table it asked is named, though that is long. Any other error keeps its end.
  await assert.rejects(team.lookUp("db", "wide", "builder", "s/a"), (e: Error) => /no such column: nope/.test(e.message) && /columns of sites: c0,/.test(e.message) && /columns of teams: [^]*c399$/.test(e.message));
  await assert.rejects(team.lookUp("db", "widest", "builder", "s/a"), (e: Error) => e.message.length < 12_300 && /^it was not answered: no such column/.test(e.message) && /columns of one table by itself\)$/.test(e.message));
  await assert.rejects(team.lookUp("db", "long", "builder", "s/a"), (e: Error) => e.message.length < 1600 && /the reason$/.test(e.message));
  assert.deepEqual(team.past("acme rows in the report").map((p) => p.answer), ["no, hide them", "yes"]);
  await assert.rejects(team.test(dir, "x.test.js", "s/a"), /not a test file this project says how to run/);

  // The tools are offered as the roles have them, and a reviewer holds one that changes nothing.
  engine.createSwarm("s", "g", [plan("a")]);
  store.run("update tasks set attempt = 1"), store.run("insert or ignore into attempts (id, task, n, provider, state) values ('s/a#1', 's/a', 1, 'claude', 'running')");
  const agents = new AgentTools(engine, Buffer.from("k"), () => []), names = async (who: string) => ((await agents.handle(who, { id: 1, method: "tools/list" })) as any).result.tools.map((x: any) => x.name);
  assert.ok(!(await names("s/a#1")).includes("look_up"));
  agents.team = team, agents.reviews = { tryProof: async (call: string, p: any) => `${call} ${p.command}` } as unknown as Reviews;
  assert.ok((await names("s/a#1")).includes("look_up") && (await names("s/a#1")).includes("run_test"));
  assert.deepEqual(await names("s/a#1:security"), ["try_proof"]);
  const use = async (who: string, name: string, args: object) => said(await agents.handle(who, { id: 1, method: "tools/call", params: { name, arguments: args } }));
  assert.equal(await use("s/a#1:security", "try_proof", { command: "node p.cjs", files: [] }), "s/a#1:security node p.cjs");
  assert.match(await use("s/a#1:security", "decide", {}), /there is no tool decide/);
  assert.match(await use("s/a#1", "look_up", { where: "db", question: "select 2" }), /^select 2/);
});

test("work does not start while its tracker item waits on another, unless it is built on the task that finishes that", async () => {
  const waits: Record<string, object[]> = { "bd-2": [{ id: "bd-1", title: "First", status: "open", dependency_type: "blocks" }], "bd-3": [{ id: "bd-1", title: "First", status: "closed", dependency_type: "blocks" }] };
  const exec: Exec = async (_, args) => JSON.stringify([{ id: args[1], title: args[1], status: "open", dependencies: waits[args[1]] ?? [] }]);
  const engine = new Engine(new Store(":memory:", () => 0), RULES), sources = new Sources(engine, {} as Queue, { project: { sources: ["bead"], repo: "/x" } } as unknown as Repo, exec);
  const one = plan("one", { source: "bead:bd-1" }), two = plan("two", { source: "bead:bd-2" });
  await assert.rejects(sources.mayStart(null, [two]), /two: bead:bd-2 still waits on bd-1 \(First\)/);
  await assert.rejects(sources.mayStart(null, [one, two]), /still waits/, "beside it is not on top of it");
  await sources.mayStart(null, [one, plan("mid", { deps: ["one"] }), { ...two, deps: ["mid"] }]);
  await sources.mayStart(null, [plan("three", { source: "bead:bd-3" }), plan("none")]);
  engine.createSwarm("s", "g", [one]);
  await sources.mayStart("s", [{ ...two, deps: ["one"] }]);
});

test("while the owner is up a screen's questions are the owner's, and a good night lets them go", async () => {
  let now = 0;
  const engine = new Engine(new Store(":memory:", () => now), RULES), { store } = engine, looks = { missing: async () => [] } as unknown as Looks;
  engine.createSwarm("s", "g", [plan("a"), plan("b")]);
  const q = (ask: string) => ({ path: "/p", on: "h1", ask });
  for (const id of ["s/a", "s/b"]) await show(engine, looks, id, "A page.", [q("Calmer?"), q("Shorter?"), q("Bigger?")]);
  store.run("update tasks set state = 'done' where id = 's/b'");
  assert.throws(() => closeQuestions(engine, "s/a", [], "it is plain"), /[Tt]he owner wants a say/);
  assert.equal(closeQuestions(engine, "s/b", [2], "it is live and looks like the rest"), "2 closed, 1 left for the owner.");
  assert.deepEqual((waiting(engine) as any[]).map((w) => [w.task, w.questions.map((x: any) => x.ask)]), [["s/a", ["Calmer?", "Shorter?", "Bigger?"]], ["s/b", ["Shorter?"]]]);
  rest(engine, true, "owner");
  assert.equal(asleep(store), true);
  closeQuestions(engine, "s/a", [], "settled by the screens around it");
  now += 60_000, stirs(engine);
  assert.equal(asleep(store), true, "one last word is no new day");
  now += 8 * 3_600_000, stirs(engine);
  assert.equal(asleep(store), false);
  store.run("update tasks set state = 'dropped' where id = 's/b'");
  assert.equal(settled(engine, "s/b"), true, "nobody is asked about dropped work");
});

test("the orchestrator's own reports fit in one answer, and one task can be read whole", () => {
  const engine = new Engine(new Store(":memory:", () => 0), { ...RULES, slots: 1 }), { store } = engine;
  const queue = { paused: null, frozen: null, explain: () => "not in the queue", flags: () => [] } as unknown as Queue;
  const tools = makeTools(engine, queue, { allowChecks: [], quickChecks: [], decided: [], tests: [], track: null } as unknown as Project, {} as Plans, {} as Learning);
  for (let i = 0; i < 60; i += 1) engine.createSwarm(`s${i}`, "a goal ".repeat(60), Array.from({ length: 8 }, (_, n) => plan(`t${n}`)));
  const all = callTool(tools, "status", {}, "orchestrator") as any;
  assert.ok(JSON.stringify(all).length < 20_000, String(JSON.stringify(all).length));
  assert.deepEqual([all.owner, all.swarms[0].tasks, all.going.length], ["awake", { open: 7, running: 1 }, 1]);
  assert.equal((callTool(tools, "status", { swarm: "s3" }, "orchestrator") as any).tasks.length, 8);
  assert.throws(() => callTool(tools, "status", { swarm: "none" }, "orchestrator"), /no swarm none/);
  const whole = () => callTool(tools, "read_task", { task: "s0/t0" }, "orchestrator") as any;
  assert.deepEqual([whole().brief, whole().asked_on_screen], ["the brief of t0", []]);
  // An answer that changes nothing is in no comment, so this is where the orchestrator sees that the owner gave it.
  store.run("insert into tours (task, about, items, at) values ('s0/t0', 'A page.', ?, 0)", JSON.stringify([{ path: "/p", on: "h1", ask: "Is it right?", answers: ["Yes", "No"], answer: "Yes" }, { path: "/p", on: "h2", ask: "Is it plain?" }]));
  assert.deepEqual(whole().asked_on_screen, [{ ask: "Is it right?", on: "h1 on /p", answer: "Yes" }, { ask: "Is it plain?", on: "h2 on /p", answer: null }]);
  callTool(tools, "owner_rests", { state: "asleep" }, "orchestrator");
  assert.equal((callTool(tools, "status", {}, "orchestrator") as any).owner, "asleep");
  assert.equal(store.one("select count(*) n from events where type = 'owner.asleep'")!.n, 1);
});
