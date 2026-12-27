import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Engine, Refused, RULES, type Rules, type TurnInput, type TurnResult } from "../src/engine.ts";
import { guarded, run } from "../src/exec.ts";
import { checkProblem } from "../src/project.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";

const task = (key: string, deps: string[] = []) => ({ key, title: key, brief: `do ${key}`, deps, files: [`src/${key}.ts`], checks: ["true"] });
const done: TurnResult = { outcome: "finished", summary: "built" };
const pass = async () => ({ ok: true, failures: [] });
const state = (e: Engine, id: string) => e.store.one("select state from tasks where id = ?", id)!.state;
const engineAt = (rules: Partial<Rules> = {}, now = () => 0) => new Engine(new Store(":memory:", now), { ...RULES, ...rules });

test("stop ends the agent's turn at once and leaves the task for a retry", async () => {
  const e = engineAt();
  e.createSwarm("s", "g", [task("a")]);
  let ended = false;
  const alive = setInterval(() => {}, 1000);
  const turn = (_: TurnInput, signal: AbortSignal) => new Promise<TurnResult>(() => signal.addEventListener("abort", () => (ended = true)));
  const runner = new Runner(e, { turn, check: pass });
  const idle = runner.untilIdle();
  await new Promise((r) => setTimeout(r, 5));
  e.stop("s/a", "wrong approach");
  await idle;
  clearInterval(alive);
  assert.equal(ended, true);
  assert.equal(e.attention()[0].what, "failed: wrong approach");
  e.retry("s/a");
  await new Runner(e, { turn: async () => done, check: pass }).untilIdle();
  assert.equal(state(e, "s/a"), "done");
});

test("a quiet agent is reported only when it does nothing: a long test says nothing while it runs", () => {
  let now = 0;
  const e = engineAt({}, () => now);
  e.createSwarm("s", "g", [task("a")]);
  now = RULES.turnMs / 2;
  e.idle = () => 0;
  assert.deepEqual(e.attention(), []);
  e.idle = () => now;
  assert.match(e.attention()[0].what, /done nothing for 15 minutes/);
  // What its reviewers and turns do counts as its own doing, and what is done to the task does not.
  e.store.event("wake.set", "s/a", {});
  assert.equal(e.attention().length, 1);
  e.store.event("worker.used", "s/a#1:turn:1", {});
  e.store.event("worker.used", "s/a#10", {});
  assert.deepEqual(e.attention(), []);
});

test("a usage limit costs no attempt: the turn waits, other providers go on, and it resumes after the reset", async () => {
  let now = 0;
  const e = engineAt({ routes: { other: "codex" } }, () => now);
  e.createSwarm("s", "g", [task("a"), { ...task("b"), kind: "other" }, task("c")]);
  const ran: string[] = [];
  const turn = async (i: TurnInput): Promise<TurnResult> => {
    ran.push(`${i.task} ${i.resumed}`);
    if (i.provider === "claude" && now === 0) {
      e.store.run("insert or replace into settings (key, value) values ('limit.claude.5h', ?)", JSON.stringify({ blocked: true, resetsAt: 100 }));
      return { outcome: "limited", summary: "out of usage" };
    }
    return done;
  };
  const runner = new Runner(e, { turn, check: pass });
  await runner.untilIdle();
  assert.deepEqual([state(e, "s/a"), state(e, "s/b"), state(e, "s/c")], ["running", "done", "running"]);
  assert.match(e.explain("s/a"), /usage ran out; it goes on at 1970-01-01T00:01:40/);
  now = 100_001;
  await runner.untilIdle();
  assert.deepEqual([state(e, "s/a"), state(e, "s/c"), e.store.one("select max(n) n from attempts")!.n], ["done", "done", 1]);
  assert.ok(ran.includes("s/a true"));
});

test("a draft waits to be read, and its tasks can be changed, re-routed and dropped", async () => {
  const e = engineAt();
  e.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c")], true);
  assert.equal(e.explain("s/a"), "its swarm is paused");
  e.edit("s/a", { brief: "do it better", provider: "codex" });
  assert.throws(() => e.edit("s/a", { deps: ["b"] }), /loop/);
  assert.throws(() => e.edit("s/a", { files: ["src/c.ts"] }), /could run together/);
  assert.throws(() => e.drop("s/a"), /s\/b still needs s\/a/);
  e.edit("s/b", { deps: [] });
  e.drop("s/b");
  e.resume("s");
  const got: string[] = [];
  await new Runner(e, { turn: async (i) => (got.push(`${i.task} ${i.provider} ${i.brief}`), done), check: pass }).untilIdle();
  assert.deepEqual(got.sort(), ["s/a codex do it better", "s/c claude do c"]);
  assert.equal(e.store.one("select state from swarms")!.state, "done");
});

test("a message sent mid-turn reaches the agent on its next turn when it could not be taken at once", async () => {
  const e = engineAt();
  e.createSwarm("s", "g", [task("a")]);
  const seen: string[][] = [];
  const turn = async (i: TurnInput) => {
    seen.push(i.messages.map((m) => m.body));
    if (i.first) e.send("owner", "s/a", "note", "use tabs");
    return done;
  };
  await new Runner(e, { turn, check: pass }).untilIdle();
  assert.deepEqual(seen, [[], ["use tabs"]]);
});

test("code an agent wrote cannot read the harness's keys, write outside its worktree or reach the internet, and still runs", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fence-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const js = (code: string, network = false) => run(...guarded("node", ["-e", code], cwd, network), { cwd });
  const outside = join(homedir(), `.fence-test-${process.pid}`);
  const file = join(homedir(), ".harness", `test-${process.pid}`);
  mkdirSync(join(homedir(), ".harness"), { recursive: true, mode: 0o700 });
  writeFileSync(file, "key");
  try {
    const read = await js(`console.log(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"))`);
    assert.notEqual(read.code, 0);
    assert.doesNotMatch(read.out, /^key$/m);
    assert.notEqual((await js(`require("fs").writeFileSync(${JSON.stringify(outside)}, "x")`)).code, 0);
    assert.equal(existsSync(outside), false);
    const dial = (host: string, port: number): string => `require("net").connect(${port}, ${JSON.stringify(host)}).on("connect", () => process.exit(0)).on("error", () => process.exit(3))`;
    assert.equal((await js(dial("1.1.1.1", 443))).code, 3);
    assert.equal((await js(`const s = require("net").createServer((c) => c.end()).listen(0, "127.0.0.1", () => require("net").connect(s.address().port, "127.0.0.1").on("connect", () => process.exit(0)).on("error", () => process.exit(3)))`)).code, 0);
    assert.equal((await js(`require("fs").writeFileSync("inside", "x")`)).code, 0);
    // One more folder may be opened for it, and nothing beside that folder.
    mkdirSync(join(outside, "objects"), { recursive: true });
    const write = (name: string) => run(...guarded("node", ["-e", `require("fs").writeFileSync(${JSON.stringify(join(outside, name))}, "x")`], cwd, false, [join(outside, "objects")]), { cwd });
    assert.equal((await write("objects/new")).code, 0);
    assert.notEqual((await write("config")).code, 0);
  } finally {
    rmSync(file);
    rmSync(outside, { recursive: true, force: true });
  }
});

// An agent's own process holds the GitHub sign-in, which its commands never see. Code it wrote runs in this other fence.
test("code an agent wrote cannot read the variables of another program", { skip: process.platform !== "darwin" && "sysctl is the Mac's way" }, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fence-")), held = spawn(process.execPath, ["-e", "console.log('up'); setTimeout(() => {}, 30000)"], { env: { HELD: "sign-in-of-another" } });
  t.after(() => (held.kill(), rmSync(cwd, { recursive: true, force: true })));
  await once(held.stdout, "data");
  const look = `import ctypes
m=(ctypes.c_int*3)(1,49,${held.pid});n=ctypes.c_size_t(1048576);b=ctypes.create_string_buffer(1048576)
print("asked", ctypes.CDLL(None).sysctl(m,3,b,ctypes.byref(n),None,0), "HELD=" + "sign-in" if b"HELD=" in b.raw else "nothing")`;
  assert.match((await run("/usr/bin/python3", ["-c", look], { cwd })).out, /asked 0 HELD=sign-in/, "without the fence it can, so this test looks in the right place");
  assert.match((await run(...guarded("/usr/bin/python3", ["-c", look], cwd), { cwd })).out, /asked -1 nothing/);
});

test("a check is one allowed program and never reaches a shell", () => {
  const ok = ["node --test", "npm test"];
  assert.equal(checkProblem("node --test test/a.test.js", ok), null);
  for (const bad of ["node -e 1", "npm test && curl x", "node --test $(id)", "node --test > /etc/x", "rm -rf x", "node --test 'a"]) assert.notEqual(checkProblem(bad, ok), null, bad);
  assert.throws(() => { throw new Refused(["x"]); }, Refused);
});

test("nothing new starts while the machine is crowded, and it says why", async () => {
  const e = engineAt();
  let busy: string | null = "this machine is at the edge of its happy zone";
  e.crowded = () => busy;
  e.createSwarm("s", "g", [task("a")]);
  assert.match(e.explain("s/a"), /happy zone/);
  busy = null;
  e.store.tx(() => e.schedule());
  await new Runner(e, { turn: async () => done, check: pass }).untilIdle();
  assert.equal(state(e, "s/a"), "done");
});
