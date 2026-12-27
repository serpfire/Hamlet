import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { WorkerCall } from "../src/ports.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import type { Row } from "../src/store.ts";
import { Store } from "../src/store.ts";
import { Team } from "../src/team.ts";

/** Hamlet with two builders, s/a and s/b, whose worktrees hold three tests. A test ends when `end` is called for it. */
function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "lead-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const task of ["a", "b"]) {
    mkdirSync(join(dir, "s", task, "api"), { recursive: true });
    for (const n of [1, 2, 3]) writeFileSync(join(dir, "s", task, `api/${n}.test.js`), "");
  }
  const store = new Store(":memory:", () => 0), engine = new Engine(store, RULES), ends: ((passed: boolean) => void)[] = [], waits: number[] = [];
  const project = { repo: dir, tests: [{ under: "api/", run: "node --test FILE" }], lookups: [], decided: [], allowChecks: [], track: null } as unknown as Project;
  const checks = { once: (_path: string, command: string, signal: AbortSignal, _there: unknown, _landing: unknown, wait: number) => new Promise((resolve) => {
    waits.push(wait);
    ends.push((passed) => resolve({ passed, out: `ran ${command}` }));
    signal.addEventListener("abort", () => resolve({ passed: null, out: "" }), { once: true });
  }) } as unknown as Checks;
  const team = new Team(engine, { project, tree: (task: string) => join(dir, task) } as unknown as Repo, checks);
  const tools = (makeTools as (...args: any[]) => ReturnType<typeof makeTools>)(engine, {} as Queue, project, {} as Plans, {} as Learning, undefined, undefined, undefined, undefined, undefined, team);
  engine.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  while (engine.claim());
  const run = (file: string, task = "s/a"): unknown => callTool(tools, "run_test", { file, task }, "orchestrator");
  const answers = (task: string): string[] => store.all("select body from messages where recipient = ? and kind = 'answer' order by id", task).map((m) => m.body);
  const next = (kind: string): Row => { const e = engine.claim(); assert.equal(e?.kind, kind); return e!; };
  return { store, engine, team, run, ends, waits, answers, next };
}
const words = (line: Row): any => JSON.parse(line.data);

test("tests that Hamlet starts give its turn back at once, run one at a time, and another builder is answered meanwhile", async (t) => {
  const { engine, team, run, ends, waits, answers, next } = rig(t);
  const asked = engine.askLead("s/a", "Is it my change?"), line = next("chat");
  for (const n of [1, 2, 3]) assert.match(String(run(`api/${n}.test.js`)), /as soon as there is room[\s\S]*not answered yet/);
  assert.match(String(run("api/2.test.js")), /in line already/);
  assert.throws(() => run("api/none.test.js"), /is not there/);
  assert.throws(() => run("web/x.test.js"), /not a test file this project says how to run/);
  const first = team.carry(next("test"), new AbortController().signal);
  assert.equal(engine.claim(), undefined, "one test at a time, and one turn");
  engine.finish(line.key, () => engine.answerLead(asked, "I am testing it."));
  assert.deepEqual(answers("s/a"), [], "words from before the result are no answer");

  const other = engine.askLead("s/b", "Which name?"), second = next("chat");
  assert.equal(words(second).question, other);
  engine.finish(second.key, () => engine.answerLead(other, "The short one."));
  assert.deepEqual(answers("s/b"), ["The short one."], "while the first test still runs");

  ends[0](true), await first;
  const mid = team.carry(next("test"), new AbortController().signal);
  assert.equal(engine.claim(), undefined, "nothing is told before the last has ended");
  ends[1](false), await mid;
  const last = team.carry(next("test"), new AbortController().signal);
  ends[2](true), await last;
  const told = next("chat");
  assert.equal(words(told).question, asked);
  assert.match(words(told).text, /The 3 tests[\s\S]*1\.test\.js, on the work of s\/a[\s\S]*It passed[\s\S]*2\.test\.js[\s\S]*It failed[\s\S]*3\.test\.js[\s\S]*for the message below[\s\S]*Is it my change\?/);
  assert.equal(engine.claim(), undefined, "one turn for all three");
  engine.finish(told.key, () => engine.answerLead(asked, "No, main."));
  assert.deepEqual(answers("s/a"), ["No, main."]);
  assert.ok(waits.every((ms) => ms === 15 * 60_000), "it has longer to find room than inside a turn");
});

test("a choice stays Hamlet's while a test for it runs, and is put again only after its result", async (t) => {
  const { store, engine, team, run, ends, next } = rig(t), id = engine.ask("s/a", "Which?", ["one", "two"], "one");
  const asks = (): unknown[] => { const d = store.one("select asks, answer from decisions where id = ?", id)!; return [d.asks, d.answer]; };
  const line = next("chat");
  run("api/1.test.js");
  const going = team.carry(next("test"), new AbortController().signal);
  engine.finish(line.key, () => engine.leadDone(id));
  assert.deepEqual(asks(), [1, null]);
  ends[0](true), await going;
  const told = next("chat");
  assert.equal(words(told).decision, id);
  // A test for it that starts another keeps the message it was all about.
  run("api/2.test.js");
  engine.finish(told.key, () => engine.leadDone(id));
  assert.deepEqual(asks(), [1, null]);
  const again = team.carry(next("test"), new AbortController().signal);
  ends[1](false), await again;
  const more = next("chat");
  assert.match(words(more).text, /message below[\s\S]*\[choice /);
  engine.finish(more.key, () => engine.leadDone(id));
  assert.deepEqual(asks(), [2, null], "left open with its result read, it is put once more as before");
});

test("a result that is in before the turn has ended still comes before the answer", async (t) => {
  const { engine, team, run, ends, answers, next } = rig(t), asked = engine.askLead("s/a", "Mine?"), line = next("chat");
  run("api/1.test.js");
  const going = team.carry(next("test"), new AbortController().signal);
  ends[0](true), await going;
  engine.finish(line.key, () => engine.answerLead(asked, "Testing."));
  assert.deepEqual(answers("s/a"), []);
  const told = next("chat");
  engine.finish(told.key, () => engine.answerLead(asked, "It passes."));
  assert.deepEqual(answers("s/a"), ["It passes."]);
});

test("a restart runs a test again, the owner's own goes first when it ends, and one that cannot run says so", async (t) => {
  const { store, engine, team, run, ends, next } = rig(t);
  engine.effect("chat:90", "chat", "orchestrator", { by: "owner", line: 7, on: "x", text: "Does it pass?" });
  const line = next("chat");
  run("api/1.test.js"), run("api/2.test.js");
  engine.finish(line.key, () => {});
  const stop = new AbortController(), cut = team.carry(next("test"), stop.signal);
  stop.abort(), await cut;
  assert.equal(store.one("select state from effects where key = 'test:1'")!.state, "started", "it is not taken as a result");
  engine.recover();
  let row = engine.claim();
  while (row && row.kind !== "test") row = engine.claim();
  assert.deepEqual([row?.key, row?.starts], ["test:1", 2]);
  const again = team.carry(row!, new AbortController().signal);
  ends[1](true), await again;
  const gone = next("test"), data = JSON.stringify({ ...JSON.parse(gone.data), file: "api/none.test.js" });
  store.run("update effects set data = ? where key = ?", data, gone.key);
  engine.toLead({ by: "harness", text: "[harness] older" });
  await team.carry({ ...gone, data }, new AbortController().signal);
  const told = words(next("chat"));
  assert.deepEqual([told.by, told.on, told.line], ["owner", "x", undefined]);
  assert.match(told.text, /It passed[\s\S]*It could not be run: api\/none\.test\.js is not there[\s\S]*Does it pass\?/);
});

test("in the running service a real test on main is started over Hamlet's own door, and its result begins a new turn", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lead-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git");
  git(dir, "clone", "--quiet", "origin.git", "repo");
  mkdirSync(join(dir, "repo/api"));
  writeFileSync(join(dir, "repo/api/one.test.mjs"), 'import { test } from "node:test";\ntest("one", () => {});\n');
  git(join(dir, "repo"), "add", "."), git(join(dir, "repo"), "commit", "--quiet", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --test"], tests: [{ under: "api/", run: "node --test FILE" }], rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const lines: string[] = [], said: string[] = [];
  const claude = {
    run: async (call: WorkerCall) => {
      lines.push(call.prompt);
      if (lines.length === 1) {
        const key = new AgentTools(service.engine, Buffer.from(readFileSync(join(dir, "home/t.key"), "utf8"), "hex"), async () => []).key("orchestrator");
        const r = await fetch(`http://127.0.0.1:${service.port}/mcp/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_test", arguments: { file: "api/one.test.mjs" } } }) });
        said.push(await r.text());
      }
      return { ok: true, tokens: 1, turns: 1, text: `answer ${lines.length}` };
    },
    steer: async () => false,
  };
  const service = await start(join(dir, "harness.json"), { workers: { claude } });
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const door = new URL(service.url);
  await fetch(`${door.origin}/api/chat`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `harness=${door.searchParams.get("key")}` }, body: JSON.stringify({ text: "Does it pass?" }) });
  for (let i = 0; i < 400 && service.engine.store.one("select count(*) n from events where type = 'chat.reply'")!.n < 2; i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.match(said[0], /as soon as there is room/);
  assert.equal(lines.length, 2, said[0]);
  assert.match(lines[1], /The test you started has ended[\s\S]*one\.test\.mjs, on main[\s\S]*It passed\.[\s\S]*Does it pass\?$/);
  assert.deepEqual(service.engine.store.all("select data from events where type = 'chat.reply' order by seq").map((e) => JSON.parse(e.data)), [{ text: "answer 1" }, { text: "answer 2" }], "The owner reads both");
});
