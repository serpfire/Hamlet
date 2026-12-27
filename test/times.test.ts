import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import { Checks } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";
import { fileTimes, limitsIn, over, reportOf } from "../src/times.ts";

const FILES = ["api/tests/a.test.js", "api/tests/routes/b.test.js", "frontend/src/c.spec.js", "api/tests/twin.test.js", "pipeline/tests/twin.test.js"];

test("each file's time is read from what Vitest prints, by its path in the repo", () => {
  const out = [
    " ✓ tests/a.test.js (44 tests) 1859ms", " ✓ |unit| tests/routes/b.test.js (3 tests | 1 skipped) 12ms", " ✓ src/c.spec.js (1 test) 7ms",
    "   ✓ a test that names tests/a.test.js (9 tests) in its title 99999ms", " ✓ tests/a.test.js (44 tests) 1500ms", " ✓ tests/gone.test.js (1 test) 5ms", " ✓ tests/twin.test.js (1 test) 5ms", " Test Files  3 passed (3)",
  ].join("\n");
  assert.deepEqual(fileTimes(out, FILES), { "api/tests/a.test.js": 1859, "api/tests/routes/b.test.js": 12, "frontend/src/c.spec.js": 7 });
});

test("a listed file may grow by half, and before the list is started only a new file is held to the limit", () => {
  const times = { "a.test.js": 10_000, "b.test.js": 10_100, "slow.test.js": 30_000, "new.test.js": 11_000 }, before = new Set(["a.test.js", "b.test.js", "slow.test.js"]);
  assert.deepEqual(over(times, { limitSeconds: 10, slow: { "slow.test.js": 20 } }, before).map((s) => [s.file, s.took, s.allowed]), [["new.test.js", 11, 10], ["b.test.js", 10.1, 10]]);
  assert.deepEqual(over({ "slow.test.js": 30_100 }, { limitSeconds: 10, slow: { "slow.test.js": 20 } }, before), [{ file: "slow.test.js", took: 30.1, allowed: 30 }]);
  assert.deepEqual(over(times, { limitSeconds: 10, slow: {} }, before).map((s) => s.file), ["new.test.js"]);
});

test("a repo without limits has none, and limits that cannot be read are said", () => {
  assert.equal(limitsIn(null, "l.json"), null);
  for (const bad of ["{", "{}", '{"limitSeconds":0,"slow":{}}', '{"limitSeconds":10}', '{"limitSeconds":10,"slow":{"a":"x"}}']) assert.throws(() => limitsIn(bad, "l.json"));
});

test("the report has the form the app's own script reads", () => {
  assert.deepEqual(reportOf([{ "a.test.js": 1200 }, { "b.test.js": 5 }]), { testResults: [{ name: "a.test.js", startTime: 0, endTime: 1200 }, { name: "b.test.js", startTime: 0, endTime: 5 }] });
});

const LIMITS = JSON.stringify({ limitSeconds: 10, slow: { "t/old.test.js": 20 } });
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const built = new Map<string | null, string>();
after(() => built.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
/** A remote with one commit and a clone of it, made once for each kind of limits. */
function started(limits: string | null): string {
  if (built.has(limits)) return built.get(limits)!;
  const dir = mkdtempSync(join(tmpdir(), "times-start-"));
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "peer");
  const files = { "suite.cjs": SUITE, "t/old.test.js": "25 25", "t/idle.test.js": "50 50", ...(limits === null ? {} : { "limits.json": limits }) };
  for (const [p, text] of Object.entries(files)) put(join(dir, "peer"), p, text);
  git(join(dir, "peer"), "add", "-A"), git(join(dir, "peer"), "commit", "-qm", "start"), git(join(dir, "peer"), "push", "-q", "origin", "HEAD:main"), git(dir, "clone", "-q", "origin.git", "repo");
  built.set(limits, dir);
  return dir;
}
/** Prints a time for each test file: `together` seconds in the whole run and `alone` by itself, as the file itself says. Notes each run. */
const SUITE = `const fs = require("fs"), path = require("path"), up = (at) => (fs.existsSync(path.join(at, "where")) ? path.join(at, "ran") : up(path.dirname(at))), one = process.argv[2], names = one ? [one] : fs.readdirSync("t").map((f) => "t/" + f);
fs.appendFileSync(up(process.cwd()), (one ?? "whole") + "\\n");
for (const f of names) { const [together, alone] = fs.readFileSync(f, "utf8").split(" "); console.log(" ✓ " + f + " (2 tests) " + (one ? alone : together) * 1000 + "ms"); }`;

type Act = (cwd: string, turn: number, prompt: string) => void;
/** A real remote, clone and land queue. `own` are the checks each task has of its own, by its key. */
async function landed(t: TestContext, script: Readonly<Record<string, Act>>, { own = {}, limits = LIMITS, setting = "limits.json" }: { own?: Record<string, string[]>; limits?: string | null; setting?: string | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "times-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(started(limits), dir, { recursive: true });
  // The suite says where it notes its runs, and the clone where its remote is.
  writeFileSync(join(dir, "where"), dir);
  git(join(dir, "repo"), "remote", "set-url", "origin", join(dir, "origin.git"));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], landChecks: ["node suite.cjs"], tests: [{ under: "t/", run: "node suite.cjs FILE" }], fileTimes: setting }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => 0), engine = new Engine(store, project.rules), repo = new Repo(project), checks = new Checks(store, repo), queue = new Queue(engine, repo, checks);
  engine.onDone = (id, nothing) => queue.join(id, nothing);
  const turns: Record<string, number> = {}, prompts: string[] = [];
  const run = async (call: WorkerCall) => {
    const key = call.attempt.replace(/#.*/, "").replace(/^s\d*\//, "");
    turns[key] = (turns[key] ?? 0) + 1, prompts.push(call.prompt);
    if (call.session === null) call.save(`session-${key}`);
    script[key](call.cwd, turns[key], call.prompt);
    return { ok: true, text: "built", tokens: 1, turns: 1 };
  };
  const runner = new Runner(engine, makePorts({ engine, project, repo, checks, workers: { claude: { run, steer: async () => false } } }), { land: (e, s) => queue.carry(e, s), prove: (e, s) => queue.prove(e, s), line: (e, s) => queue.line.fit(e, s), early: (e, s) => queue.line.early(e, s), tell: async () => {} });
  queue.pause("let them gather");
  engine.createSwarm("s", "g", Object.keys(script).map((key) => ({ key, title: `Add ${key}`, brief: key, deps: [], files: [`t/${key}.test.js`, "t/old.test.js", "limits.json"].slice(0, key === "old" || key === "greedy" ? 3 : 1), checks: own[key] ?? ["node -e 1"] })));
  await runner.untilIdle();
  queue.resume();
  await runner.untilIdle();
  const main = (path: string): string => git(join(dir, "origin.git"), "show", `main:${path}`);
  const events = (type: string) => store.all("select ref, data from events where type = ? order by seq", type).map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));
  return { store, turns, prompts, main, events, ran: existsSync(join(dir, "ran")) ? readFileSync(join(dir, "ran"), "utf8").trim().split("\n") : [], cars: Object.fromEntries(store.all("select task, state from cars order by task").map((c) => [c.task.slice(2), c.state])) };
}
const put = (cwd: string, path: string, text: string): void => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), text); };
const file = (name: string, text: string): Act => (cwd) => put(cwd, `t/${name}.test.js`, text);

describe("in the land queue", { concurrency: 5 }, () => {
test("a change whose test file is too slow, also by itself, is sent back, and the rest of its batch lands", async (t) => {
  const r = await landed(t, { good: file("good", "3 3"), slow: (cwd, turn, prompt) => {
    if (turn > 1) assert.match(prompt, /t\/slow\.test\.js takes 30 seconds when it runs by itself, and may take 10\./);
    put(cwd, "t/slow.test.js", turn === 1 ? "40 30" : "4 4");
  } });
  assert.deepEqual([r.cars, r.turns, r.main("t/slow.test.js")], [{ good: "landed", slow: "landed" }, { good: 1, slow: 2 }, "4 4"]);
  assert.equal(r.ran.filter((x) => x === "t/slow.test.js").length, 1, "only the slow file is run again");
  assert.deepEqual(r.events("test.slow"), [{ ref: "t/slow.test.js", file: "t/slow.test.js", took: 40, allowed: 10, alone: 30, landing: true }]);
});

test("a file that was slow only beside the others lands, and one that no change touched is told once and stops nothing", async (t) => {
  const r = await landed(t, { busy: file("busy", "40 9"), other: file("other", "1 1") });
  assert.deepEqual([r.cars, r.turns], [{ busy: "landed", other: "landed" }, { busy: 1, other: 1 }]);
  assert.deepEqual(r.events("tests.slow").map((e) => e.files), [[{ file: "t/idle.test.js", took: 50, allowed: 10 }]]);
  assert.deepEqual(r.ran.filter((x) => x !== "whole"), ["t/busy.test.js"]);
});

test("the builder hears of a slow file from its own checks, before it is in line, so no batch is tested twice for it", async (t) => {
  const r = await landed(t, { slow: (cwd, turn) => put(cwd, "t/slow.test.js", turn === 1 ? "40 30" : "4 4") }, { own: { slow: ["node suite.cjs t/slow.test.js"] } });
  assert.deepEqual([r.cars, r.turns.slow, r.store.all("select id from batches").length], [{ slow: "landed" }, 2, 1]);
  assert.equal(r.events("test.slow")[0].landing, false);
  assert.match(r.prompts[0], /Keep test files fast/);
});

test("a listed file may take half as long again, and a change cannot give itself more time", async (t) => {
  const [listed, greedy] = await Promise.all([landed(t, { old: file("old", "29 29") }), landed(t, { greedy: (cwd, turn) => {
    put(cwd, "limits.json", JSON.stringify({ limitSeconds: 100, slow: { "t/greedy.test.js": 90 } }));
    put(cwd, "t/greedy.test.js", turn === 1 ? "40 40" : "2 2");
  } })]);
  assert.deepEqual([listed.cars, listed.turns.old], [{ old: "landed" }, 1]);
  assert.equal(greedy.turns.greedy, 2);
});

test("without the setting, without limits in the repo, or with limits that cannot be read, everything lands as before", async (t) => {
  await Promise.all([{ setting: null }, { limits: null }, { limits: "{ broken" }].map(async (how: { setting?: null; limits?: string | null }) => {
    const r = await landed(t, { slow: file("slow", "40 30") }, how);
    assert.deepEqual([r.cars, r.turns.slow, r.ran.filter((x) => x !== "whole")], [{ slow: "landed" }, 1, []], JSON.stringify(how));
    assert.equal(r.events("times.failed").length > 0, how.limits === "{ broken");
    assert.equal(r.store.all("select 1 from file_times").length > 0, how.setting !== null);
  }));
});
});
