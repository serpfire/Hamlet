import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { PlanReader } from "../src/plan-reader.ts";
import { asked } from "../src/hard.ts";
import { HEAD, SAME, withoutLists } from "../src/marks.ts";
import { checkFlags } from "../src/missed.ts";
import { newBrief, Planning } from "../src/planning.ts";
import type { Plans } from "../src/plans.ts";
import { readProject } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import type { Reviews } from "../src/review.ts";
import { Store } from "../src/store.ts";

const MAIN = ["api/src/a.js", "api/src/b.js", "api/tests/a.test.js", "docs/x.md"], GOOD = { used_by: ["api/src/b.js calls it with two arguments"], unverified: [] as string[], cases: ["Two words give two rows", "No words give an empty list and no error"] };
/** Stands in for the project's own program: a check that says "good" runs what it names, and any other runs no test. */
const PROGRAM = `let t = ""; for await (const p of process.stdin) t += p;
if (t.includes("explode")) { console.error("no such module"); process.exit(1); }
console.log(JSON.stringify({ tasks: JSON.parse(t).tasks.map((x) => ({ key: x.key, tests: x.checks.some((c) => c.includes("good")), missed: x.files.filter((f) => f.endsWith(".test.js") && !x.checks.some((c) => c.includes(f))) })) }));`;

function rig(t: TestContext, planning: object | null = {}) {
  const dir = mkdtempSync(join(tmpdir(), "planning-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  mkdirSync(join(dir, "orchestrator")), writeFileSync(join(dir, "orchestrator/.git"), ""), writeFileSync(join(dir, "says.mjs"), PROGRAM);
  const all = { tests: `node ${join(dir, "says.mjs")}`, lists: true, cases: true, reader: { files: 3, waiting: 2, minutes: 1 }, ...planning };
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], models: { claude: "the-builders" }, quickChecks: ["node bad"], tests: [{ under: "api/", run: "node alone REST" }], planning: planning === null ? null : all, rules: { oneWay: { touches: [], paths: ["api/src/auth/**"] } } }));
  const project = readProject(join(dir, "harness.json")), clock = { now: 1_000_000 };
  const store = new Store(":memory:", () => clock.now), engine = new Engine(store, project.rules);
  const repo = { project, tree: (n: string) => join(dir, n), listMain: async () => MAIN, upstreamNow: async () => "main", at: async (n: string) => join(dir, n), drop: async () => {} } as unknown as Repo;
  const rules = project.planning ? new Planning(engine, repo) : undefined;
  const tools = makeTools(engine, { attention: () => [] } as unknown as Queue, project, {} as Plans, {} as Learning, undefined, undefined, undefined, undefined, undefined, undefined, undefined, rules);
  const call = async (name: string, args: object): Promise<any> => callTool(tools, name, args, "orchestrator");
  const events = (type: string): any[] => store.all("select ref, data from events where type = ? order by seq", type).map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));
  return { dir, project, store, engine, repo, rules: rules!, tools, call, events, clock };
}
const task = (key: string, more: object = {}) => ({ key, title: key, brief: `Do ${key}.`, deps: [], files: [`api/src/${key}.js`], checks: ["node good"], ...GOOD, ...more });

test("a plan whose checks run no test, or not the test it names, goes back to its planner with the right command, and nothing is started", async (t) => {
  const r = rig(t);
  const bad = [task("a", { checks: ["node bad"] }), task("b", { files: ["api/src/b.js", "api/tests/b.test.js"] })];
  await assert.rejects(r.call("create_swarm", { id: "s", goal: "g", tasks: bad }), (e: Error) => /a: its checks run no test \(node bad\)/.test(e.message) && /b: no check of it runs api\/tests\/b\.test\.js\. Add this one: node alone tests\/b\.test\.js/.test(e.message));
  assert.equal(r.store.one("select count(*) n from tasks")!.n, 0);
  await r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", { checks: ["node bad"], untested: "it only moves a word" }), task("b"), task("words", { files: ["docs/x.md"], checks: ["node bad"] })] });
  assert.match(r.store.one("select brief from tasks where id = 's/a'")!.brief, /Why no check here runs a test: it only moves a word/);
  assert.deepEqual(r.events("planning.made").map((e) => [e.ref, e.rules, e.weight]), [["s/a", ["tests", "lists", "cases", "reader"], null], ["s/b", ["tests", "lists", "cases", "reader"], null], ["s/words", ["tests", "lists", "cases", "reader"], null]]);
});

test("a quick change is held to the same, and one that says why no test can show it goes on", async (t) => {
  const r = rig(t);
  await assert.rejects(r.call("quick_change", { ask: "Fix it", ...GOOD }), /its checks run no test/);
  assert.equal(await r.call("quick_change", { ask: "Fix it\n\nIn a.js.", checks: "node good", ...GOOD }), "quick-1/change");
  const row = r.store.one("select title, brief from tasks")!;
  assert.equal(row.title, "Fix it");
  assert.match(row.brief, /^Fix it\n\nIn a\.js\.\n\n# From the planner\n\nWhat else uses the part you change\. Keep it working:\n- api\/src\/b\.js calls it with two arguments\n\nCases the tests must prove\.[^]*- No words give an empty list and no error\n\nThis is a quick change/);
});

test("a task says what else uses its part and what was not looked up, and its builder and reviewers read both in its brief", async (t) => {
  const r = rig(t);
  const without = { ...task("a"), used_by: undefined, unverified: undefined };
  await assert.rejects(r.call("create_swarm", { id: "s", goal: "g", tasks: [without] }), (e: Error) => /a: used_by is missing: search the repo/.test(e.message) && /a: unverified is missing/.test(e.message));
  await assert.rejects(r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", { used_by: ["api/src/gone.js reads it", "/api/things calls it"] })] }), /^Error: a: used_by names api\/src\/gone\.js, which main does not have$|used_by names api\/src\/gone\.js, which main does not have$/);
  await assert.rejects(r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", { unverified: Array(9).fill("x") })] }), /keep unverified to the 8/);
  await r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", { unverified: ["that the route is public"] }), task("b", { used_by: [] })] });
  const brief = (id: string): string => r.store.one("select brief from tasks where id = ?", id)!.brief;
  assert.match(brief("s/a"), /Not verified\. Look each one up in the code before you build on it:\n- that the route is public\n\nCases/);
  assert.match(brief("s/b"), /A search found nothing else that uses the part you change\.\n\nCases/);
  assert.equal(withoutLists(brief("s/a")), "Do a.");
});

test("a task says in one line what is out of scope, first of all that its builder reads after the brief, and a change of the task keeps it", async (t) => {
  const r = rig(t, { scope: true }), one = "the export button,\n  and the old table", swarm = (id: string, more: object) => r.call("create_swarm", { id, goal: "g", draft: "yes", tasks: [task("a", { title: id, ...more })] });
  for (const [id, line] of [["none", undefined], ["blank", " "], ["long", "x".repeat(241)]] as const) await assert.rejects(swarm(id, { out_of_scope: line }), /a: out_of_scope needs one line of at most 240 characters/);
  await assert.rejects(r.call("quick_change", { ask: "Fix it", checks: "node good", ...GOOD }), /change: out_of_scope needs one line/);
  await swarm("s", { out_of_scope: one, untested: "it only moves a word" });
  const brief = (): string => r.store.one("select brief from tasks where id = 's/a'")!.brief;
  assert.match(brief(), /^Do a\.\n\n# From the planner\n\nOut of scope: the export button, and the old table\nDo none of that[^\n]*ask with ask_lead\.\n\nWhat else uses/);
  await r.call("edit_task", { task: "s/a", brief: "Do it well.", cases: ["One word gives one row", "No words give none"] });
  assert.match(brief(), /^Do it well\.[^]*Out of scope: the export button/);
  await r.call("edit_task", { task: "s/a", out_of_scope: "the header" });
  assert.deepEqual([brief().split("Out of scope:").length, /Out of scope: the header\n/.test(brief()), /One word gives one row/.test(brief())], [2, true, true]);
  assert.equal(await r.call("quick_change", { ask: "Fix it", checks: "node good", ...GOOD, out_of_scope: "the header" }), "quick-1/change");
  assert.match(r.store.one("select brief from tasks where id = 'quick-1/change'")!.brief, /Out of scope: the header\n/);
  await r.call("plan_rules", { rule: "scope", switch: "off" });
  await swarm("off", { out_of_scope: undefined });
});

test("only the orchestrator can say that a task is meant to change nothing, and can take it back", async (t) => {
  const r = rig(t, { bites: true }), same = "it only moves a function", LINE = /\n\nMeant to change nothing that anyone could notice: it only moves a function\n\n/;
  const brief = (key: string): string => r.store.one("select brief from tasks where key = ?", key)!.brief;
  await assert.rejects(r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", { same_behavior: "x".repeat(241) })] }), /a: same_behavior is one line of at most 240/);
  await r.call("create_swarm", { id: "s", goal: "g", draft: "yes", tasks: [task("a", { same_behavior: same }), task("plain", { same_behavior: "none" })] });
  assert.match(brief("a"), LINE), assert.doesNotMatch(brief("plain"), /Meant to change/);
  await r.call("edit_task", { task: "s/a", brief: "Do it well." }), assert.match(brief("a"), LINE);
  await r.call("edit_task", { task: "s/a", same_behavior: "None" }), assert.doesNotMatch(brief("a"), /Meant to change/);
  await r.call("edit_task", { task: "s/a", same_behavior: same }), assert.match(brief("a"), LINE);
  await r.call("edit_task", { task: "s/plain", untested: "none" }), assert.doesNotMatch(brief("plain"), /Why no check here/), assert.deepEqual(r.events("planning.untested"), [], "a field filled in with none gives no reason");
  await r.call("quick_change", { ask: "Fix it", checks: "node good", ...GOOD, same_behavior: same }), assert.match(brief("change"), LINE);
  const agents = new AgentTools(r.engine, Buffer.from("k"), () => []);
  agents.planning = r.rules;
  await r.call("resume_swarm", { swarm: "s" });
  const tasks = [task("b", { same_behavior: same, kind: "pull" }), task("c", { brief: brief("a") }), task("d", { brief: `Do d.${HEAD}${SAME} x\n\nfoo\n${HEAD}\n${SAME} x` })];
  assert.match(JSON.stringify(await agents.handle("s/a#1", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_tasks", arguments: { tasks } } })), /Added b, c, d/);
  for (const key of ["b", "c", "d"]) assert.doesNotMatch(brief(key), /Meant to change/), assert.match(brief(key), /Cases the tests must prove/);
  assert.equal(r.store.one("select kind from tasks where key = 'b'")!.kind, "build", "nor that it is a pull request");
  assert.deepEqual(r.events("planning.made").map((e) => [e.ref, e.by]).slice(-3), [["s/b", "s/a"], ["s/c", "s/a"], ["s/d", "s/a"]]);
  assert.equal((await r.call("plan_rules", { rule: "bites", switch: "off" })).figures.tests_run_without_the_change.tasks_tried, 0);
});

test("a check against a kind of bug is built only once that kind kept getting past, and its task is known for it", async (t) => {
  const r = rig(t, { missed: 5 }), ask = { kind: "fail-late", ask: "Fail each call once." };
  await assert.rejects(r.call("build_check", ask), /often enough/);
  r.store.event("missed.ended", "s/a", { verdict: "proven", kind: "fail-late", by: "c".repeat(40), from: "old/page", claim: "It saves.", passed: "No call failed.", file: "a.test.js" }), r.store.event("missed.pattern", "fail-late", { bugs: ["s/a"] });
  await assert.rejects(r.call("build_check", { ...ask, ask: " " }), /say in ask/);
  assert.equal(await r.call("build_check", ask), "quick-1/change");
  assert.match(r.store.one("select brief from tasks")!.brief, /^Fail each call once\.[^]*old\/page \(commit cccccccccccc\) claimed: It saves\./);
  assert.deepEqual([checkFlags(r.store, "quick-1/change").length, r.events("missed.check")], [1, [{ ref: "quick-1/change", kind: "fail-late" }]]);
  assert.equal((await r.call("plan_rules", {})).figures.bugs_that_got_past.proven, 1);
  assert.equal((rig(t).tools as Record<string, unknown>).build_check, undefined);
});

test("a changed brief keeps its lists, and new ones take their place", async (t) => {
  const r = rig(t);
  await r.call("create_swarm", { id: "s", goal: "g", draft: "yes", tasks: [task("a")] });
  const brief = (): string => r.store.one("select brief from tasks")!.brief;
  await r.call("edit_task", { task: "s/a", brief: "Do it well." });
  assert.match(brief(), /^Do it well\.\n\n# From the planner\n\nWhat else uses[^]*two arguments\n\nCases[^]*no error$/);
  await r.call("edit_task", { task: "s/a", used_by: ["api/src/a.js too"], unverified: [] });
  assert.match(brief(), /^Do it well\.\n\n# From the planner\n\n[^]*- api\/src\/a\.js too\n\nCases[^]*no error$/);
  assert.equal(brief().includes("two arguments"), false);
  assert.equal(newBrief("Old", "New", {}), "New");
  await r.call("edit_task", { task: "s/a", title: "Only the title" });
  assert.match(brief(), /^Do it well/);
});

test("a list that is no list changes nothing, and a brief copied with its lists has each only once", async (t) => {
  const r = rig(t), brief = (id: string): string => r.store.one("select brief from tasks where id = ?", id)!.brief;
  await r.call("create_swarm", { id: "s", goal: "g", draft: "yes", tasks: [task("a")] });
  await assert.rejects(r.call("edit_task", { task: "s/a", title: "T", cases: ["one", 2] }), /cases/);
  assert.equal(newBrief(brief("s/a"), undefined, { used_by: "" as unknown as string[] }), brief("s/a"));
  await r.call("add_tasks", { swarm: "s", tasks: [task("b", { brief: brief("s/a"), used_by: ["api/src/a.js alone"] })] });
  assert.match(brief("s/b"), /^Do a\.\n\n# From the planner\n\nWhat else uses[^]*- api\/src\/a\.js alone\n\nCases[^]*no error$/);
  assert.deepEqual([brief("s/b").split("# From the planner").length, brief("s/b").includes("two arguments")], [2, false]);
});

test("a changed task is held only to what the change makes wrong, and the owner's own change to nothing", async (t) => {
  const r = rig(t), old = "api/tests/a.test.js";
  r.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["api/src/a.js"], checks: ["node bad"] }, { key: "b", title: "b", brief: "b", deps: [], files: ["api/src/b.js"], checks: ["node good"] }], true);
  await r.call("edit_task", { task: "s/a", files: "api/src/a.js\napi/src/c.js" });
  await assert.rejects(r.call("edit_task", { task: "s/b", checks: "node bad" }), /s\/b: its checks run no test/);
  await assert.rejects(r.call("edit_task", { task: "s/b", files: `api/src/b.js\n${old}` }), /no check of it runs api\/tests\/a\.test\.js[^]*when the task takes that file away, say so in its brief/);
  await r.call("edit_task", { task: "s/b", files: `api/src/b.js\n${old}`, brief: "Do b. Delete a.test.js, which nothing needs." });
  r.engine.createSwarm("w", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["api/src/a.js"], checks: ["node good"] }], true);
  const words = async (id: string, brief: string): Promise<boolean> => r.call("create_swarm", { id, goal: "g", draft: "yes", tasks: [task("a", { title: id, brief, files: ["api/tests/row-drop.test.js"] })] }).then(() => true, () => false);
  assert.deepEqual([await words("w1", "Extend row-drop.test.js to prove that removing a row works."), await words("w2", "Remove the row, and add a case to api/tests/row-drop.test.js."), await words("w3", "Delete `api/tests/x.test.js` and `api/tests/row-drop.test.js`."), await words("w4", "The file row-drop.test.js is renamed.")], [false, false, true, true]);
  // The owner saves a brief while the orchestrator's change is looked at.
  const change = r.call("edit_task", { task: "w/a", used_by: ["api/src/b.js"] });
  r.engine.edit("w/a", { brief: "The owner's words" }, "owner"), await change;
  assert.match(r.store.one("select brief from tasks where id = 'w/a'")!.brief, /^[Tt]he owner's words\n\n# From the planner/);
  const whole = r.call("edit_task", { task: "w/a", brief: "The orchestrator's words" });
  r.engine.edit("w/a", { brief: "The owner's newer words" }, "owner"), await assert.rejects(whole, /brief was changed while yours was looked at/);
  assert.equal(r.store.one("select brief from tasks where id = 'w/a'")!.brief, "The owner's newer words");
  await r.call("edit_task", { task: "w/a", brief: "Read, then changed" });
  assert.deepEqual([await words("w5", "Do not delete row-drop.test.js. Extend it."), await words("w6", "You must not move or delete row-drop.test.js."), await words("w7", "It shouldn't remove row-drop.test.js."), await words("w8", "It is not needed any more, so delete row-drop.test.js.")], [false, false, false, true]);
  r.store.run("delete from tasks where swarm like 'w%'");
  await r.call("edit_task", { task: "s/b", checks: "node bad", untested: "it only moves a word" });
  await callTool(r.tools, "edit_task", { task: "s/a", title: "New", brief: "b", files: "api/tests/c.test.js", checks: "node worse" }, "owner");
  assert.deepEqual(r.store.all("select title, checks from tasks order by key").map((x) => [x.title, x.checks]), [["New", '["node worse"]'], ["b", '["node bad"]']]);
});

test("nothing is held for ever: what was said twice is let through, one that cannot be judged goes on, and both are written down", async (t) => {
  const r = rig(t), swarm = (id: string, title = "a") => r.call("create_swarm", { id, goal: "g", tasks: [task("a", { title, checks: ["node bad"] })] });
  await assert.rejects(swarm("s")), await assert.rejects(swarm("s"));
  await assert.rejects(swarm("other", "Something else"), /run no test/, "what was said of other work does not count");
  await swarm("s");
  assert.equal(r.events("planning.let-through").length, 1);
  r.clock.now += 3_600_001;
  await assert.rejects(swarm("later"), /run no test/, "and neither does what was said an hour ago");
  await r.call("create_swarm", { id: "x", goal: "g", tasks: [task("a", { checks: ["node explode"] })] });
  assert.match(r.events("planning.not-checked")[0].why, /no such module/);
  assert.match((await r.call("whats_stuck", {})).find((a: any) => a.ref === "planning").what, /checks of new plans are not looked at[^]*no such module/);
  await r.call("create_swarm", { id: "y", goal: "g", tasks: [task("a")] });
  assert.deepEqual((await r.call("whats_stuck", {})).filter((a: any) => a.ref === "planning"), []);
});

test("each rule has a switch of its own, and without the setting nothing changes", async (t) => {
  const r = rig(t), bad = { id: "s", goal: "g", tasks: [{ ...task("a", { checks: ["node bad"] }), used_by: undefined }] };
  await r.call("plan_rules", { rule: "tests", switch: "off" });
  await assert.rejects(r.call("create_swarm", bad), (e: Error) => /used_by is missing/.test(e.message) && !/run no test/.test(e.message));
  assert.deepEqual((await r.call("plan_rules", { rule: "lists", switch: "off" })).on, ["cases", "reader"]);
  await assert.rejects(r.call("create_swarm", { ...bad, tasks: [{ ...bad.tasks[0], cases: ["Only one"] }] }), /cases needs two to four/);
  assert.deepEqual((await r.call("plan_rules", { rule: "cases", switch: "off" })).on, ["reader"]);
  await r.call("create_swarm", { ...bad, tasks: [{ ...bad.tasks[0], unverified: undefined, cases: undefined }] });
  assert.equal(r.store.one("select brief from tasks")!.brief, "Do a.");
  assert.deepEqual((await r.call("plan_rules", { rule: "tests", switch: "on" })).on, ["tests", "reader"]);
  await assert.rejects(r.call("plan_rules", { rule: "naps", switch: "on" }), /rule is one of/);
  await assert.rejects(r.call("plan_rules", { rule: "tests" }), /both/);
  const plain = rig(t, null);
  await plain.call("create_swarm", bad);
  assert.equal(await plain.call("quick_change", { ask: "Fix it" }), "quick-1/change");
  assert.equal(toolList(plain.tools).some((x: any) => x.name === "plan_rules"), false);
  for (const odd of [{ reader: { provider: "claude" } }, { base: "yes" }, { bites: "yes" }, { hard: "yes" }, { seen: 1 }, { before: 1 }, { missed: true }, { missed: 0 }]) assert.throws(() => rig(t, odd), /planning has tests and near, [^;]*; lists, [^;]* before, true or false;/);
});

test("a plan names the hard cases that apply, or none with a reason, and a change of the task keeps them", async (t) => {
  const r = rig(t, { hard: true }), swarm = (id: string, hard: unknown, more: object = {}) => r.call("create_swarm", { id, goal: "g", tasks: [{ ...task("a"), ...more, hard }] });
  // The same words are let through the third time, so what was refused is forgotten between them.
  let n = 0;
  for (const [bad, why] of [[undefined, /hard needs one to three lines/], [[], /hard needs one to three/], [["a very large site"], /begins with part:, large: or many:/], [["part: a", "part: b"], /names each kind once/], [["none:"], /begins with part:/], [["none: x", "part: y"], /begins with part:/], [[`part: ${"x".repeat(300)}`], /at most 240/]] as const) (r.store.run("delete from events where type = 'planning.refused'"), await assert.rejects(swarm(`bad-${n += 1}`, bad), why, String(bad)));
  await swarm("s", ["part: the save fails halfway, and nothing is doubled", "large: 2 million rows"]);
  const brief = (id: string): string => r.store.one("select brief from tasks where id = ?", id)!.brief;
  assert.match(brief("s/a"), /Hard cases to try before review\.[^\n]*tried tool, before you stop:\n- part: the save fails halfway, and nothing is doubled\n- large: 2 million rows/);
  await swarm("w", undefined, { files: ["docs/x.md"] });
  await swarm("q", ["none: it only moves a word"]);
  assert.match(brief("q/a"), /No hard case applies: it only moves a word/);
  await r.call("edit_task", { task: "s/a", brief: "Do it better." });
  assert.match(brief("s/a"), /^Do it better\.[\s\S]*- large: 2 million rows/);
  for (const bad of [["none"], ["Large: 50k rows"]]) await assert.rejects(r.call("edit_task", { task: "s/a", hard: bad }), /begins with part:/);
  assert.doesNotMatch(newBrief("Do it.", undefined, { hard: ["Large: 50k rows"] }), /Hard cases to try/, "one that nobody could meet is not asked, also when it was let through");
  await r.call("edit_task", { task: "s/a", hard: ["part:it stops halfway"] });
  assert.deepEqual(asked(brief("s/a")), ["part"], "with no space after its colon too");
  await r.call("edit_task", { task: "s/a", hard: ["many: two teams"] });
  assert.deepEqual([asked(brief("s/a")), asked(brief("q/a")), asked("Hard cases to try before review.\n- part: x")], [["many"], [], []], "only the planner's own part counts");
});

test("work a builder proposes is held to the same rules", async (t) => {
  const r = rig(t);
  await r.call("create_swarm", { id: "s", goal: "g", tasks: [task("a")] });
  const agents = new AgentTools(r.engine, Buffer.from("k"), () => []);
  agents.planning = r.rules;
  const propose = (tasks: object[]) => agents.handle("s/a#1", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_tasks", arguments: { tasks } } });
  assert.match(JSON.stringify(await propose([{ ...task("b"), used_by: undefined }])), /used_by is missing/);
  assert.match(JSON.stringify(await propose([task("b")])), /Added b/);
  assert.deepEqual(r.events("planning.made").map((e) => e.ref), ["s/a", "s/b"]);
});

/** A reader that answers with `problems` once `go` is called. */
function readerOf(r: ReturnType<typeof rig>, problems: object[]) {
  const asked: { call: string; who: unknown; prompt: string; signal: AbortSignal }[] = [];
  let go = (): void => {}, held = false;
  const reviews = { readAt: async (call: string, who: unknown, prompt: string, _s: unknown, _c: string, _a: string, signal: AbortSignal) => {
    asked.push({ call, who, prompt, signal });
    if (held) await new Promise<void>((ok, no) => { go = ok; signal.addEventListener("abort", () => no(new Error("stopped"))); });
    return { value: { problems }, tokens: 7 };
  } } as unknown as Reviews;
  return { reader: new PlanReader(r.engine, r.rules, r.repo, reviews), asked, hold: () => (held = true), go: () => go() };
}
const chats = (r: ReturnType<typeof rig>): string[] => r.store.all("select data from effects where kind = 'chat'").map((e) => JSON.parse(e.data).text);
const heavy = { files: ["api/src/1.js", "api/src/2.js", "api/src/3.js"] }, PROBLEM = { says: "a takes one thing", code: "it takes two, api/src/a.js:3", fix: "Pass both." };

test("only a large or risky plan that still waits is read, one at a time, and what is wrong goes to the orchestrator", async (t) => {
  const r = rig(t), { reader, asked, hold, go } = readerOf(r, [PROBLEM]);
  await r.call("create_swarm", { id: "s", goal: "g", tasks: [
    task("first", { files: ["api/src/x1.js", "api/src/x2.js", "api/src/x3.js"] }), task("small", { deps: ["first"] }), task("large", { ...heavy, deps: ["first"] }), task("guarded", { files: ["api/src/auth/in.js"], deps: ["first"] })] });
  assert.deepEqual(r.events("planning.made").map((e) => e.weight), ["it may change 3 files", null, "it may change 3 files", "it may change api/src/auth/in.js, which is guarded"]);
  hold();
  const one = reader.next();
  await new Promise((ok) => setTimeout(ok, 20)), await reader.next();
  assert.deepEqual(asked.map((a) => a.call), ["s/large#0:plan"], "the first started at once, so its plan is not read any more");
  assert.deepEqual(asked[0].who, { provider: "claude", model: "the-builders", effort: undefined }, "it reads as the builders do");
  assert.match(asked[0].prompt, /could I build this without guessing\?/);
  assert.match(asked[0].prompt, /# large\n\nDo large\.[^]*Its checks:\n- node good[^]*- s\/first: first \(done before this one starts\)/);
  go(), await one;
  assert.match(chats(r)[0], /read the plan of s\/large against the code, before it starts[^]*1\. The plan says: a takes one thing[^]*edit_task[^]*not [Tt]he owner's/);
  const two = reader.next();
  await new Promise((ok) => setTimeout(ok, 20)), go(), await two, await reader.next();
  assert.deepEqual(asked.map((a) => a.call), ["s/large#0:plan", "s/guarded#0:plan"]);
  assert.deepEqual(r.events("planning.read").map((e) => [e.ref, e.problems.length, e.tokens]), [["s/large", 1, 7], ["s/guarded", 1, 7]]);
});

test("a reading holds no task up, and never begins on a busy machine, while the plan rests or with the rule off", async (t) => {
  const r = rig(t), { reader, asked, hold, go } = readerOf(r, [PROBLEM]);
  await r.call("create_swarm", { id: "s", goal: "g", draft: "yes", tasks: [task("large", heavy)] });
  r.engine.crowded = () => "busy";
  await reader.next();
  r.engine.crowded = () => null, r.store.set("plan.claude", "");
  await reader.next();
  r.store.set("plan.claude", null), r.rules.switch("reader", false, "owner");
  await reader.next();
  assert.equal(asked.length, 0);
  r.rules.switch("reader", true, "owner"), hold();
  const one = reader.next();
  await new Promise((ok) => setTimeout(ok, 20));
  r.engine.resume("s");
  assert.equal(r.store.one("select state from tasks")!.state, "running", "its turn came while it was read");
  go(), await one;
  assert.match(chats(r)[0], /It has started meanwhile/);
});

test("a reading that is cut off is begun again, one that fails is tried twice, and a clean plan disturbs nobody", async (t) => {
  const r = rig(t), first = readerOf(r, []);
  await r.call("create_swarm", { id: "s", goal: "g", draft: "yes", tasks: [task("large", heavy)] });
  first.hold();
  const cut = first.reader.next();
  await new Promise((ok) => setTimeout(ok, 20)), await first.reader.stop(), await cut;
  assert.deepEqual([r.events("planning.read-failed").length, r.events("planning.read").length], [0, 0]);
  const broken = new PlanReader(r.engine, r.rules, r.repo, { readAt: async () => { throw new Error("no answer"); } } as unknown as Reviews);
  await broken.next();
  assert.equal(r.events("planning.read-failed")[0].why, "no answer");
  const again = readerOf(r, []);
  await again.reader.next(), await again.reader.next();
  assert.deepEqual([again.asked.length, r.events("planning.read").length, chats(r).length], [1, 1, 0]);
  await r.call("add_tasks", { swarm: "s", tasks: [task("more", { files: ["api/src/4.js", "api/src/5.js", "api/src/6.js"] })] });
  await broken.next(), await broken.next(), await broken.next();
  assert.equal(r.events("planning.read-failed").filter((e) => e.ref === "s/more").length, 2);
});

test("the figures set builds from before the rules beside those with them", async (t) => {
  const r = rig(t);
  r.engine.createSwarm("old", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["x"], checks: ["node good"] }]);
  await r.call("create_swarm", { id: "new", goal: "g", tasks: [task("b"), task("c", heavy)] });
  const built = (id: string, minutes: number, back: boolean): void => {
    r.store.run("update tasks set state = 'done' where id = ?", id), r.store.event("task.done", id);
    r.store.run("update effects set state = 'done', began = 0, ended = ? where ref = ? and kind = 'turn'", minutes * 60_000, `${id}#1`);
    r.store.event("review.ended", `${id}#1:review:1`, back ? { reviewed: true, send: "fix it" } : { reviewed: true });
  };
  built("old/a", 20, true), built("new/b", 4, false), built("new/c", 6, true);
  const { figures } = await r.call("plan_rules", {});
  assert.deepEqual([figures.before_the_rules, figures.with_the_rules, figures.large_or_risky_not_read], [{ builds: 1, sent_back: 1, middle_build_minutes: 20 }, { builds: 2, sent_back: 1, middle_build_minutes: 4 }, { builds: 1, sent_back: 1, middle_build_minutes: 6 }]);
});
