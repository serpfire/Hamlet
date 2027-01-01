// The register of parts: a row for each rule and each reviewer with what the log says of it, and what the page and the owner's taps do with it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { callTool } from "../src/control.ts";
import { Engine, Refused, RULES } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import type { Loop } from "../src/loop.ts";
import { leftOut, partOn, type PartEnd } from "../src/part-test.ts";
import type { TaskPlan } from "../src/plan.ts";
import { PLAN_RULES, Planning } from "../src/planning.ts";
import { readProject, type Project } from "../src/project.ts";
import { register, spent } from "../src/register.ts";
import { registerPart } from "../src/register-part.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { chrome } from "./chrome.ts";

const DAY = 86_400_000, project = { planning: Object.fromEntries(PLAN_RULES.map((r) => [r, true])), reviewers: [{ name: "security", focus: "What a stranger could do." }, { name: "ux", focus: "What people see.", pictures: true }] } as unknown as Project;
function fresh() {
  let now = 20 * DAY;
  const store = new Store(":memory:", () => now), learning = new Learning(new Engine(store, RULES));
  const planning = { switch: (rule: string, on: boolean, by: string): void => (store.set(`planning.off.${rule}`, on ? null : by), store.event("planning.switched", rule, { on, by })) };
  const part = registerPart({ engine: { store }, project, learning, planning, progress: { escaped: () => null }, uses: { list: () => [] } } as unknown as Loop);
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')");
  const add = (n: number): string => (store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, 's', ?, 't', 'b', '[]', '[]', 'build', 'open')", `s/t${n}`, `t${n}`), `s/t${n}`);
  return { store, learning, part, add, page: (): any => part.page!(new URLSearchParams()), use: (tool: string, args: object, by = "owner"): any => callTool(part.tools!, tool, args, by), pass: (ms: number) => void (now += ms) };
}
const rows = (store: Store, results: readonly PartEnd[] = [], days = 14) => new Map(register(store, project, { results: () => [...results] }, days).map((r) => [r.key, r]));

test("every planning rule and every reviewer has a row that says what it prevents and where, also when the log is empty", () => {
  const got = rows(fresh().store);
  assert.deepEqual([...got.keys()], [...PLAN_RULES, "reviewer:security", "reviewer:ux"]);
  for (const r of got.values()) assert.ok(r.name.length > 5 && r.where.length > 5 && r.prevents.length > 5 && r.on, r.key), assert.deepEqual([r.lastTest, r.proven, r.lastCatch, r.times], [null, null, null, 0], r.key);
  assert.deepEqual([...got.values()].filter((r) => r.unsplit !== null).map((r) => r.key), ["tests", "lists", "cases", "scope", "gaps", "reviewer:security"], "the other reviewer sees pictures alone");
  assert.equal(got.get("reviewer:security")!.prevents, "What a stranger could do.");
});

test("what a part cost and caught is added up from its own entries, over the days that are asked for", () => {
  const { store, pass } = fresh();
  store.event("near.ended", "s/old", { verdict: "back", ms: 60_000 }), pass(15 * DAY);
  store.event("near.ended", "s/a", { verdict: "passes", ms: 60_000 }), store.event("near.ended", "s/a", { verdict: "back", ms: 120_000 }), pass(1000), store.event("near.ended", "s/b", { verdict: "none", ms: 0 });
  store.event("bites.ended", "s/a", { verdict: "exempt" }), store.event("bites.ended", "s/a", { verdict: "back", ms: 30_000 });
  store.event("planning.read", "s/a", { problems: ["it is vague"], tokens: 400, ms: 60_000 }), store.event("planning.read", "s/b", { problems: [], tokens: 600, ms: 60_000 });
  store.event("check.known", "s/a", { failed: ["x"] }), store.event("hard.tried", "s/a", { kind: "size" }), store.event("hard.missing", "s/a", { kinds: ["size"] }), store.event("finding.weighed", "s/a", { file: "x" });
  for (const [found, ms] of [["passes", 30_000], ["passes", 60_000], ["fails", 30_000]] as const) store.event("proof.before", "s/a", { found, ms });
  store.event("worker.review", "s/a#1", { reviewer: "ux", tokens: 1000, ms: 60_000 }), store.event("worker.review", "s/a#1", { reviewer: "security", tokens: 5000, ms: 0 });
  for (const state of ["proven", "unproven", "false", "minor"]) store.event("finding.raised", "s/a", { reviewer: "ux", state, ...(state === "proven" ? { before: "passes" } : state === "unproven" ? { before: "fails" } : {}) });
  store.event("planning.refused", "orchestrator", { problems: ["a: its checks run no test (node x)", "a: out_of_scope needs a line", "b: used_by is missing: search the repo", "b: unverified is missing"] });
  const got = rows(store), at = (key: string) => { const { times, cost, catches } = got.get(key)!; return [times, cost?.tokens, cost?.minutes, catches]; }, none = undefined;
  assert.deepEqual(Object.fromEntries([...got.keys()].map((k) => [k, at(k)])), {
    near: [3, 0, 3, 1], bites: [1, 0, 0.5, 1], reader: [2, 1000, 2, 1], base: [1, none, none, 1], hard: [2, none, none, 1], seen: [1, none, none, 1], before: [3, 0, 2, 1], missed: [0, none, none, 0], gaps: [0, none, none, null],
    tests: [1, none, none, 1], lists: [2, none, none, 2], cases: [0, none, none, 0], scope: [1, none, none, 1], "reviewer:ux": [1, 1000, 1, 2], "reviewer:security": [1, 5000, 0, 0],
  });
  assert.equal(got.get("near")!.lastCatch, store.now() - 1000);
  assert.deepEqual([rows(store, [], 60).get("near")!.times, spent(store, "near", { tasks: ["s/a"] }).times, spent(store, "reviewer:ux", { tasks: ["s/b"] }).times], [4, 2, 0]);
});

test("a plan that planning.ts really sends back is counted for the rule that did, whatever words it says that in", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "register-")), { store } = fresh(), engine = new Engine(store, RULES);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Stands in for the program that knows a project's tests: a check that says "good" runs one.
  writeFileSync(join(dir, "says.mjs"), 'let t = ""; for await (const p of process.stdin) t += p;\nconsole.log(JSON.stringify({ tasks: JSON.parse(t).tasks.map((x) => ({ key: x.key, tests: x.checks.some((c) => c.includes("good")), missed: x.files.filter((f) => f.endsWith(".test.js")) })) }));');
  mkdirSync(join(dir, "orchestrator")), writeFileSync(join(dir, "orchestrator/.git"), "");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], tests: [{ under: "api/", run: "node alone REST" }], planning: { tests: `node ${join(dir, "says.mjs")}`, lists: true, cases: true, scope: true }, reviewers: [] }));
  const real = readProject(join(dir, "harness.json")), rules = new Planning(engine, { project: real, tree: (n: string) => join(dir, n), listMain: async () => ["api/src/a.js"] } as unknown as Repo);
  const good = { key: "a", brief: "Do it.", deps: [], files: ["api/src/a.js"], checks: ["node good"], used_by: [], unverified: [], cases: ["One gives one", "None gives none"], out_of_scope: "The page" };
  const bad: readonly (readonly [string, object])[] = [["tests", { checks: ["node bad"] }], ["tests", { files: ["api/tests/a.test.js"] }], ["lists", { used_by: undefined }], ["lists", { unverified: undefined }], ["lists", { used_by: ["api/src/gone.js reads it"] }], ["lists", { used_by: Array(9).fill("x") }], ["lists", { unverified: Array(9).fill("x") }], ["cases", { cases: ["One"] }], ["scope", { out_of_scope: "" }]];
  const want: Record<string, number> = { tests: 0, lists: 0, cases: 0, scope: 0 }, got = () => Object.fromEntries(Object.keys(want).map((rule) => [rule, spent(store, rule, {}).catches]));
  await rules.take([{ title: "Good", ...good }], "orchestrator");
  for (const [i, [rule, over]] of bad.entries()) {
    await assert.rejects(rules.take([{ title: `Plan ${i}`, ...good, ...over } as TaskPlan], "orchestrator"), Refused);
    want[rule] += 1;
    assert.deepEqual(got(), want, `${rule}: ${JSON.stringify(over)}`);
  }
});

test("a part is proven on the model of the last test that ended worse without it, with what got worse, and by no other test", () => {
  const { store, page } = fresh(), end = (part: string, test: number, state: string, model: string | null, up: string[] = []): void => store.event("part.ended", part, { test, state, model, saved: null, each: 200, main: null, guards: ["failed-attempts", "red-checks", "sent-back", "review-returns"].map((measure) => ({ measure, state: up.includes(measure) ? "worse" : "unsure", with: 0, without: 1, rise: null })) });
  const began = (part: string): number => (store.event("part.testing", part, {}), store.one("select max(seq) seq from events")!.seq), [near, again, hard, bites, seen] = ["near", "near", "hard", "bites", "seen"].map(began);
  end("near", near, "worse", "model-a", ["failed-attempts", "red-checks"]), end("near", again, "no harm seen", "model-b"), end("hard", hard, "no harm seen", "model-b"), end("bites", bites, "no harm seen", "model-c"), end("seen", seen, "worse", null, ["sent-back"]);
  store.event("part.watched", "bites", { test: bites, state: "worse", with: 0, without: 9 }), store.event("part.watched", "hard", { test: hard, state: "unsure", with: 0, without: 1 });
  const got = rows(store);
  assert.deepEqual(["near", "hard", "bites", "seen", "reader"].map((k) => got.get(k)!.proven), [{ model: "model-a", worse: ["failed tries", "red checks"] }, null, { model: "model-c", worse: ["bugs that got past review"] }, { model: null, worse: ["changes sent back"] }, null]);
  assert.equal(page().ended.find((e: any) => e.part === "bites").state, "worse", "so its test says the same on the page");
});

test("the page answers with an empty log, and a tap of the owner's alone starts, ends and keeps", () => {
  const r = fresh(), empty = r.page();
  r.part.looked!();
  assert.deepEqual([empty.running, empty.ended, empty.untried, empty.rows.length], [[], [], [], PLAN_RULES.length + 2]);
  for (const by of ["orchestrator", "session:1", "relay:1"]) assert.throws(() => r.use("test_part", { part: "near" }, by), /[Oo]nly [Tt]he owner|[Tt]he owner's/, by), assert.throws(() => r.use("keep_part", { part: "near" }, by), /[Oo]nly [Tt]he owner|[Tt]he owner's/, by);
  r.use("test_part", { part: "near", measure: "red-checks", percent: 1 });
  assert.deepEqual(JSON.parse(r.store.one("select data from events where type = 'part.testing'")!.data), { by: "owner", place: "check" }, "there is no way to say what it is judged by");
  let page = r.page();
  assert.deepEqual([page.running.map((t: any) => [t.part, t.title, t.has, t.not, t.aim, t.told]), page.rows.find((x: any) => x.key === "near").testing], [[["near", "Nearby tests before the review", 0, 0, 100, []]], true]);
  for (let i = 0; i < 200; i += 1) leftOut(r.store, "near", r.add(i)), r.store.event("task.done", `s/t${i}`);
  r.part.looked!(), page = r.page();
  assert.deepEqual([page.running[0].has, page.running[0].aim], [100, 200]);
  assert.match(page.running[0].told[0], /^At 100 tasks a side nothing was clear yet\. failed tries: 0\.00 a task with it, 0\.00 without\. red checks/);
  for (let i = 200; i < 400; i += 1) leftOut(r.store, "near", r.add(i)), r.store.event("task.done", `s/t${i}`);
  r.part.looked!(), page = r.page();
  assert.deepEqual([page.running, page.ended.map((e: any) => [e.part, e.state, e.kept, e.may])], [[], [["near", "no harm seen", false, true]]]);
  r.use("keep_part", { part: "near" });
  assert.deepEqual([r.page().ended[0].kept, r.page().rows.find((x: any) => x.key === "near").on], [true, false]);
  r.use("end_part_test", { part: "near" });
  assert.deepEqual([r.page().ended[0].kept, r.page().rows.find((x: any) => x.key === "near").on], [false, true]);
});

test("an idea that was built with a part of its own can be tested, and one that was not built or has none is not offered", () => {
  const r = fresh(), idea = (part: (id: number) => string | null, built = true): number => {
    const id = r.learning.suggest("Say it once", "why");
    r.store.event("idea.written", String(id), { measure: "agent-minutes", percent: 20, worse: "x", part: part(id), seqs: [1] });
    if (built) r.learning.settle(id, "built", "owner");
    return id;
  };
  const mine = idea((id) => `idea:${id}`);
  idea((id) => `idea:${id}`, false), idea(() => null), idea(() => "near");
  assert.deepEqual(r.page().untried, [{ part: `idea:${mine}`, title: "Say it once", told: [] }]);
  r.use("test_part", { part: `idea:${mine}` });
  assert.deepEqual([r.page().untried, r.page().running.map((t: any) => t.title)], [[], ["Say it once"]]);
  assert.ok([1, 2].map((n) => partOn(r.store, `idea:${mine}`, r.add(n))).includes(true));
  r.use("end_part_test", { part: `idea:${mine}` });
  assert.deepEqual([r.page().ended, r.page().untried.map((i: any) => i.told.length)], [[], [1]], "one that was stopped can be tested again");
});

test("on the Progress page the owner starts a test and stops it", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "register-page-"))), was = process.env.HARNESS_HOME;
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home")), git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], planning: { cases: true, hard: true }, reviewers: [{ name: "security", provider: "claude", paths: ["**"], focus: "What a stranger could do." }], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(join(dir, "harness.json"), { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } });
  const browser = await chrome(t, async () => {
    await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    if (was === undefined) delete process.env.HARNESS_HOME; else process.env.HARNESS_HOME = was;
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(service.url), await page.goto(`${new URL(service.url).origin}/#progress`);
  await page.getByText("Parts of Hamlet").click(), await page.getByText("In a test").first().click();
  const row = page.locator("li", { hasText: "Hard cases tried before review" });
  await page.getByText("Each result says the smallest rise that would most likely have been seen.").waitFor();
  assert.match(await page.locator("li", { hasText: "Cases the tests must prove" }).innerText(), /No test can leave it out: it acts before a task has its number/);
  await row.getByRole("button", { name: "Test without it" }).click();
  await page.getByText("0 of 100 finished tasks with it, 0 of 100 without").waitFor();
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByText("Ended early: the owner stopped it.").waitFor();
  assert.equal(await row.getByRole("button", { name: "Test without it" }).count(), 1);
});
