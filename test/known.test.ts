import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Checked, Checks, Once } from "../src/checks.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Known } from "../src/known.ts";
import { Learning } from "../src/learn.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const never = new AbortController().signal, CHECK = "npm test";
/** What Vitest prints of these failed tests. */
const fails = (...tests: string[]): string => `${tests.map((t) => ` FAIL  ${t}`).join("\n")}\n Test Files  ${new Set(tests.map((t) => t.split(" ")[0])).size} failed (9)\n      Tests  ${tests.length} failed (9)\n`;
const red = (output: string): Checked => ({ command: CHECK, state: "red", output, reused: false });
const failed = (out: string): Once => ({ passed: false, out });
const TWO = "tests/old.test.js > adds > two", THREE = "tests/old.test.js > adds > three", NEW = "tests/new.test.js > n";

/** A repo with a base and a change on it, and a check that answers on the base with what `there` says. */
function rig(t: TestContext, there: () => Once, on = true) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "known-"))), repo = join(dir, "repo"), clock = { now: 1_000_000 };
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" }).trim();
  mkdirSync(join(repo, "api/tests"), { recursive: true }), git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "api/tests/old.test.js"), ""), git("add", "."), git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "api/tests/new.test.js"), ""), git("add", "."), git("commit", "-qm", "change");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "p", repo: "repo", work: "work", allowChecks: ["npm"], planning: { base: on } }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => clock.now), engine = new Engine(store, project.rules), runs: string[] = [];
  const checks = { once: async (path: string, command: string) => (runs.push(`${command}: ${readdirSync(join(path, "api/tests")).join(",")}`), there()) } as unknown as Checks;
  const work = { task: "s/a", attempt: "s/a#1", base, sha: git("rev-parse", "HEAD"), touched: ["api/tests/new.test.js"] };
  const known = new Known(engine, project, new Repo(project), checks), trees = join(dir, "work/trees.noindex");
  return { store, clock, runs,
    /** How many of these failures stay with the builder. */
    own: async (all: Checked[], more: object = {}, named = [CHECK]): Promise<number> => (await known.own(all, named, { ...work, ...more }, never)).length,
    told: (): string[] => store.all("select data from effects where kind = 'chat'").map((e) => JSON.parse(e.data).text), left: (): string[] => (existsSync(trees) ? readdirSync(trees) : []) };
}

test("a check that fails in the same tests on the task's base is not sent back, runs there once, and is told to the orchestrator once a day", async (t) => {
  const r = rig(t, () => failed(fails(THREE, TWO)));
  assert.equal(await r.own([red(fails(TWO, THREE))]), 0);
  assert.deepEqual(r.runs, [`${CHECK}: old.test.js`], "it ran on the code without the change");
  assert.match(r.told()[0], /s\/a fails, and it fails in the same tests[^]*\$ npm test\nFAIL tests\/old\.test\.js > adds > two[^]*not [Tt]he owner's/);
  assert.equal(await r.own([red(fails(TWO))], { task: "s/b" }), 0);
  assert.deepEqual([r.runs.length, r.told().length, r.left()], [1, 1, []]);
  const seen: number[] = [];
  for (let i = 0; i < 4; i += 1) r.clock.now += 50_000_000, assert.equal(await r.own([red(fails(TWO))]), 0), seen.push(r.told().length);
  assert.deepEqual(seen, [1, 2, 2, 3], "one that comes back all the time is still told each day");
  assert.deepEqual(r.store.all("select 1 from results"), [], "nothing is kept that a landing could use");
});

test("a check goes back as before when it fails only with the change, in one more test, or in a file the change touched", async (t) => {
  const pass = rig(t, () => ({ passed: true, out: " Test Files  1 passed (1)" })), some = rig(t, () => failed(fails(TWO)));
  assert.equal(await pass.own([red(fails(TWO))]), 1);
  assert.deepEqual([await some.own([red(fails(TWO, THREE))]), await some.own([red(fails(TWO))])], [1, 0]);
  some.runs.length = 0;
  const other = { base: "0".repeat(40) };
  for (const tests of [[NEW], [TWO, NEW], ["tests/gone.test.js > g"]]) assert.equal(await some.own([red(fails(...tests))], other), 1);
  assert.equal(await some.own([red(fails(TWO))], { ...other, touched: ["api/tests/old.test.js"] }), 1);
  assert.deepEqual([some.runs, pass.told()], [[], []], "none of these needed a run on the base");
});

test("tests made in a loop are told apart, though they share a place or a name", async (t) => {
  const node = (...names: string[]): string => `ℹ fail ${names.length}\nℹ cancelled 0\n\n✖ failing tests:\n${names.map((n, i) => `\ntest at tests/old.test.js:2:68\n✖ ${n} (${i}.34ms)\n  Error: bad\n`).join("")}`;
  const r = rig(t, () => failed(node("case one"))), same = rig(t, () => failed(fails(TWO)));
  assert.deepEqual([await r.own([red(node("case one", "case two"))]), await r.own([red(node("case two"))]), await r.own([red(node("case one"))])], [1, 1, 0]);
  const timed = rig(t, () => failed(node("waits (100ms) then stops")));
  assert.deepEqual([await timed.own([red(node("waits (100ms) then retries"))]), await timed.own([red(node("waits (100ms) then stops"))])], [1, 0], "a time in a test's own name");
  assert.deepEqual([await same.own([red(fails(TWO, TWO))]), await same.own([red(fails(TWO))])], [1, 0]);
});

test("what cannot be judged goes back as before: no test named, a check the plan did not name, a run that did not end, an error, and the rule switched off", async (t) => {
  let end: () => Once = () => ({ passed: null, out: "" });
  const out = fails(TWO), r = rig(t, () => end());
  assert.equal(await r.own([red("no such command"), { ...red(out), state: "unfinished" }]), 2);
  assert.equal(await r.own([red(out)], {}, ["npm run other"]), 1);
  assert.equal(r.runs.length, 0);
  assert.equal(await r.own([red(out)]), 1);
  end = () => { throw new Error("no room on the disk"); };
  assert.equal(await r.own([red(out)]), 1);
  assert.match(r.store.one("select data from events where type = 'check.base-failed'")!.data, /no room on the disk/);
  end = () => failed(out);
  r.store.set("planning.off.base", "owner");
  assert.equal(await r.own([red(out)]), 1);
  r.store.set("planning.off.base", null);
  assert.equal(await r.own([red(out)]), 0, "a run that did not end is made again");
  assert.equal(await rig(t, () => failed(out), false).own([red(out)]), 1);
  assert.deepEqual(r.left(), []);
});

test("a whole service: work whose only failed check fails without it too is built in one turn, and what lands is still tested", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "known-service-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home")), git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  const repo = join(dir, "repo"), check = "node --test old.test.mjs";
  writeFileSync(join(repo, "old.test.mjs"), 'import { test } from "node:test";\ntest("adds", () => { throw new Error("old fault"); });\n');
  git(repo, "add", "."), git(repo, "commit", "--quiet", "-m", "x"), git(repo, "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node --test"], planning: { base: true }, rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const claude = { steer: async () => true, run: async (call: { mode: string; cwd: string }) => (call.mode === "build" && writeFileSync(join(call.cwd, "a.txt"), "b"), { ok: true, tokens: 1, turns: 1, text: "made" }) };
  const service = await start(join(dir, "harness.json"), { workers: { claude } }), { store } = service.engine;
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  service.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.txt"], checks: [check] }]);
  for (let i = 0; i < 400 && store.one("select state from cars")?.state !== "landed"; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.one("select state from cars")?.state, "landed");
  assert.equal(store.one("select turns from attempts")!.turns, 1, "its builder was not sent back");
  assert.match(store.one("select data from events where type = 'check.known'")!.data, /test at old\.test\.mjs:2:1/);
  assert.deepEqual(JSON.parse(store.one("select data from events where type = 'main.red'")!.data).checks, [check], "the landing ran it for itself and saw that main fails it too");
});

test("the look back counts builders' questions and helper calls, with the questions in their own words, and can leave them out", () => {
  const store = new Store(":memory:", () => 0), engine = new Engine(store, RULES), learning = new Learning(engine), reports: string[] = [];
  learning.onReport = (text) => void reports.push(text);
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["x"], checks: ["npm test"] }]);
  engine.askLead("s/a", "Which of the two\nlists is meant?"), engine.askLead("s/a", "Is it per team?");
  engine.ask("s/a", "Blue or red?", ["Blue", "Red"], "Blue"), engine.send("owner", "s/a", "note", "Go on"), store.event("helper.called", "s/a#2", { model: "m" });
  store.event("task.done", "s/1"), store.event("task.done", "s/2");
  assert.equal(learning.measures(0).find((m) => m.name === "plan-gaps")!.perTask, 1.5);
  learning.look();
  assert.match(reports[0], /- plan-gaps: 1\.50 a task[^\n]*\n  2 times: questions about a plan\n    s\/a asked: Is it per team\?\n    s\/a asked: Which of the two lists is meant\?$/);
  store.set("planning.off.gaps", "owner"), store.set("learn.since", "0"), store.event("attempt.failed", "s/a#1", { why: "x" });
  learning.look();
  assert.match(reports[1], /- failed-attempts/), assert.doesNotMatch(reports[1], /- plan-gaps/);
});
