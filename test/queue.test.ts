import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Case } from "../src/flaky.ts";
import { Checks } from "../src/checks.ts";
import { run } from "../src/exec.ts";
import type { Place } from "../src/far.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { needs } from "../src/needs.ts";
import type { Plans } from "../src/plans.ts";
import type { Looks } from "../src/look.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { type Exec } from "../src/sources.ts";
import { Store } from "../src/store.ts";
import { Zone } from "../src/zone.ts";
import { NO_BAD, put, rig, states, task, write } from "./queue-rig.ts";

test("dependents build on work before it lands, and all of it lands in order", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, {
    a: write("a.txt", "a"),
    b: (cwd) => (assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "a"), put(cwd, "b.txt", "b")),
  });
  const h = r.boot();
  h.queue.pause("hold the queue shut");
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), h.turns.get("b")], [null, 1]);
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(r.log(), ["Add b", "Add a", "start"]);
});

test("a change that breaks the batch is found and sent back, and the others land", async (t) => {
  // c passes its own check; its file breaks only the land check, once it is in a batch.
  const r = rig(t, () => ({ landChecks: [NO_BAD] }), { "x.txt": "0" }, {
    a: write("a.txt", "a"), b: write("b.txt", "b"), d: write("d.txt", "d"),
    c: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "bad.txt", "bad");
      assert.match(prompt, /fail on current main/);
      rmSync(join(cwd, "bad.txt"));
      put(cwd, "good.txt", "ok");
    },
  });
  const h = r.boot();
  h.queue.pause("let them gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c", [], ["bad.txt", "good.txt"]), task("d")]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed", d: "landed" });
  assert.deepEqual([r.main("bad.txt"), r.main("good.txt")], [null, "ok"]);
  assert.deepEqual([h.turns.get("a"), h.turns.get("b"), h.turns.get("c"), h.turns.get("d")], [1, 1, 2, 1]);
});

const blamed = (s: Store) => s.all("select data from events where type = 'batch.blamed' order by seq").map((e) => JSON.parse(e.data));
/** Runs swarm "s" to its end with the queue shut until every change is in line, so they all ride together. */
const together = async (h: { queue: Queue; engine: Engine; runner: Runner }, tasks: ReturnType<typeof task>[]): Promise<void> => {
  h.queue.pause("let them gather");
  h.engine.createSwarm("s", "g", tasks);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
};

test("the failure points at the change that broke it, so that one alone is tried and pulled, and the rest land in the same batch", async (t) => {
  // The test imports lib/sum.mjs through lib/all.mjs. Four other changes touch files it never loads.
  const files = { "lib/sum.mjs": "export const sum = (a, b) => a + b;\n", "lib/all.mjs": "export * from './sum.mjs';\n", "t/sum.test.mjs": "import { sum } from '../lib/all.mjs';\nif (sum(1, 2) !== 3) throw new Error('sum is wrong');\n" };
  const r = rig(t, () => ({ landChecks: ["node t/sum.test.mjs"] }), files, {
    a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c"), d: write("d.txt", "d"),
    bad: (cwd, turn, prompt) => (turn > 1 && assert.match(prompt, /sum is wrong/), put(cwd, "lib/sum.mjs", `export const sum = (a, b) => ${turn === 1 ? "a - b" : "b + a"};\n`)),
  });
  const h = r.boot();
  await together(h, [task("a"), task("b"), task("bad", [], ["lib/sum.mjs"]), task("c"), task("d")]);
  assert.deepEqual(blamed(h.store), [{ how: "record", guilty: ["s/bad"], beside: [], suspects: ["s/bad"], of: 5, runs: 1 }]);
  assert.deepEqual([r.main("lib/sum.mjs"), h.turns.get("a"), h.turns.get("bad")], ["export const sum = (a, b) => b + a;", 1, 2]);
  assert.deepEqual(h.store.all("select cars, state from batches order by id").map((b) => [JSON.parse(b.cars).length, b.state]), [[5, "done"], [1, "done"]]);
});

test("two changes that fail only together: the later one is pulled and told which one it clashes with", async (t) => {
  const both = `node -e "const f=require('fs');process.exit(f.existsSync('x1.txt')&&f.existsSync('y1.txt')?1:0)"`;
  // Whichever joined the queue later is the one sent back, and it is the one that finds another way.
  const half = (key: string, other: string): Act => (cwd, turn, prompt) => {
    if (turn === 1) return put(cwd, `${key}1.txt`, "1");
    assert.match(prompt, new RegExp(`passes alone but fails together with s/${other}, which is landing first`));
    rmSync(join(cwd, `${key}1.txt`));
    put(cwd, `${key}2.txt`, "1");
  };
  const r = rig(t, () => ({ landChecks: [both] }), { "x.txt": "0" }, { a: write("a.txt", "a"), x: half("x", "y"), m: write("m.txt", "m"), y: half("y", "x"), z: write("z.txt", "z") });
  const h = r.boot();
  await together(h, [task("a"), task("x", [], ["x1.txt", "x2.txt"]), task("m"), task("y", [], ["y1.txt", "y2.txt"]), task("z")]);
  const [found] = blamed(h.store);
  assert.deepEqual([found.how, found.guilty.length, [...found.guilty, ...found.beside].sort()], ["together", 1, ["s/x", "s/y"]]);
  assert.deepEqual([h.turns.get("x")! + h.turns.get("y")!, h.turns.get("a"), h.turns.get("z")], [3, 1, 1]);
  assert.deepEqual(new Set(Object.values(states(h.store))), new Set(["landed"]));
});

test("what builds on the change at fault is not blamed: it waits, then lands after the fix", async (t) => {
  const r = rig(t, () => ({ landChecks: [NO_BAD] }), { "x.txt": "0" }, {
    a: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "1") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "1"))),
    b: write("b.txt", "b"), c: write("c.txt", "c"),
  });
  const h = r.boot();
  await together(h, [task("a", [], ["bad.txt", "good.txt"]), task("b", ["a"]), task("c")]);
  assert.deepEqual(blamed(h.store).map((f) => f.guilty), [["s/a"]]);
  assert.deepEqual([h.turns.get("b"), h.turns.get("c"), r.main("b.txt"), r.main("bad.txt")], [1, 1, "b", null]);
});

test("a conflict with main goes back with the conflict marked in the file, and lands once settled", async (t) => {
  const r = rig(t, () => ({}), { "a.txt": "one\n" }, {
    a: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "a.txt", "two\n");
      assert.match(prompt, /these files conflict: a\.txt/);
      assert.match(readFileSync(join(cwd, "a.txt"), "utf8"), /<<<<<<<[\s\S]*peer[\s\S]*two/);
      put(cwd, "a.txt", "peer and two\n");
    },
    b: write("b.txt", "b"),
  });
  const h = r.boot();
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a"), task("b")]);
  await h.runner.untilIdle();
  r.land("a peer lands first", { "a.txt": "peer\n" });
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("b.txt"), h.turns.get("b")], ["peer and two", "b", 1]);
});

test("a check main already fails blames no change, and is put in front of someone", async (t) => {
  const r = rig(t, () => ({ landChecks: [NO_BAD] }), { "bad.txt": "bad" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), h.turns.get("a")], ["a", 1]);
  assert.match(h.queue.attention()[0].what, /Main already fails/);
});

test("a flaky check is recorded and blames no change", async (t) => {
  // Fails the first time it ever runs, then passes.
  const r = rig(t, (dir) => ({ landChecks: [`node -e "const f=require('fs'),p='${dir}/ran';const n=f.existsSync(p);f.writeFileSync(p,'');process.exit(n?0:1)"`] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), h.turns.get("a"), h.store.one("select count(*) n from flakes")!.n], ["a", 1, 1]);
});

test("what a failed run said is kept when the check passes on the same code after it, and only so many are kept", async (t) => {
  const suite = `const f = require("fs"), at = process.argv[2], first = !f.existsSync(at); f.writeFileSync(at, ""); console.log(first ? " FAIL  t/slow.test.js > waits\\nError: Test timed out in 30000ms." : "all passed"); process.exitCode = first ? 1 : 0;`;
  const r = rig(t, () => ({}), { "suite.cjs": suite }, {}), h = r.boot(), sha = r.git(`${r.dir}/repo`, "rev-parse", "HEAD"), path = await h.repo.at("batch-1", sha), signal = new AbortController().signal;
  const command = `node suite.cjs ${join(r.dir, "ran")}`, checks = new Checks(h.store, h.repo), go = async (c: string) => (await checks.all(path, sha, [c], signal, true))[0].state;
  assert.deepEqual([await go(command), await go(command)], ["red", "ok"]);
  assert.match(h.store.one("select output from results where command = ?", command)!.output, /^all passed/);
  const red = h.store.one("select * from reds")!, told = h.store.one("select ref, data from events where type = 'check.flaky'")!;
  assert.match(red.output, /t\/slow\.test\.js > waits\nError: Test timed out in 30000ms\./);
  assert.deepEqual([told.ref, JSON.parse(told.data).red, JSON.parse(told.data).files], [command, red.id, ["t/slow.test.js"]]);
  // The oldest go once there are a thousand.
  h.store.run("insert into reds (id, command, tree, output, ms, at) values (1000, 'x', 'x', 'x', 1, 1)");
  assert.equal(await go(`node -e "process.exit(1)"`), "red");
  assert.deepEqual(h.store.all("select id from reds order by id").map((x) => x.id), [1000, 1001]);
});

test("a test that fails among others and passes alone is judged while it is built, and only a real pass lands", async (t) => {
  // With the change in, the whole check fails until the machine is steady; by itself the test passes, unless the code is broken.
  const file = 'import { test } from "node:test";\nimport { existsSync, readFileSync } from "node:fs";\nimport "./a.mjs";\ntest("t", () => { if ((!process.env.ALONE && !existsSync(process.env.STEADY ?? "/none") && readFileSync("a.mjs", "utf8") !== "") || existsSync("broken")) throw new Error("slow"); });\n';
  const config = () => ({ allowChecks: ["env"], reruns: [{ check: "env", run: "env ALONE=1 node --test --test-reporter=spec FILE" }] });
  const go = async (sure: number | Error, broken = false, steadies = true) => {
    const seen: Case[] = [];
    const r = rig(t, config, { "x.txt": "0", "a.mjs": "", "t.test.mjs": file }, { a: (cwd) => { put(cwd, "a.mjs", "export {};"); if (broken) put(cwd, "broken", "1"); } });
    const h = r.boot(undefined, undefined, async (c) => { seen.push(c); if (sure instanceof Error) throw sure; if (steadies && sure > 0.9) put(r.dir, "steady", "1"); return sure; });
    h.engine.createSwarm("s", "g", [{ ...task("a", [], ["a.mjs", "broken"]), checks: [`env STEADY=${r.dir}/steady node --test --test-reporter=spec t.test.mjs`] }]);
    await h.runner.untilIdle();
    return { seen, landed: r.main("a.mjs") === "export {};", judged: h.store.one("select data from events where type = 'check.judged' order by seq limit 1")?.data as string };
  };
  const flaky = await go(0.93);
  assert.deepEqual([flaky.landed, flaky.seen[0].alone.map((a) => a.file), flaky.seen[0].reached], [true, ["t.test.mjs"], ["a.mjs"]]);
  const still = await go(0.93, false, false);
  assert.deepEqual([still.landed, still.seen.length > 0], [false, true], "the judge's yes alone lands nothing");
  assert.equal((await go(0.4)).landed, false, "the judge was not sure");
  const none = await go(new Error("no key"));
  assert.deepEqual([none.landed, /passed when run alone.*no key/.test(none.judged)], [false, true], "nobody could judge");
  const real = await go(0.99, true);
  assert.deepEqual([real.landed, real.seen.length, /failed too/.test(real.judged)], [false, 0, true]);
});

test("a red live check takes the batch back out, puts main live again, and sends the change back", async (t) => {
  const live = (dir: string) => ({ deploys: [{ name: "site",
    run: `node -e "const f=require('fs');f.writeFileSync('${dir}/live',f.existsSync('bad.txt')?'bad':'good')"`,
    verify: `node -e "process.exit(require('fs').readFileSync('${dir}/live','utf8')==='bad'?1:0)"`,
  }] });
  const r = rig(t, live, { "x.txt": "0" }, {
    a: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "bad.txt", "1");
      assert.match(prompt, /taken back out of main: the live check failed/);
      assert.equal(r.main("bad.txt"), null);
      rmSync(join(cwd, "bad.txt"));
      put(cwd, "good.txt", "1");
    },
  });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["bad.txt", "good.txt"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("bad.txt"), r.main("good.txt"), readFileSync(join(r.dir, "live"), "utf8")], [null, "1", "good"]);
  assert.equal(states(h.store).a, "landed");
  assert.match(r.log()[1], /^Revert batch 1/);
});

test("a deploy that keeps failing pauses the queue with its reason and blames no change; resume goes on from there", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [{ name: "site", run: `node -e "process.exit(require('fs').existsSync('${dir}/login')?0:1)"` }] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.match(h.queue.paused!, /^deploying batch 1/);
  const [card] = needs(h.engine, h.queue);
  assert.match(card.why, /its deploy did not go through\. Its code is on main, but may not be live/);
  assert.deepEqual(card.choices.map((c) => c.tool), ["resume_queue", "skip_deploy"]);
  assert.deepEqual([r.main("a.txt"), states(h.store).a, h.turns.get("a")], ["a", "landed", 1]);
  writeFileSync(join(r.dir, "login"), "");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.equal(h.store.one("select state from batches where id = 1")!.state, "done");
});

test("a full session hands over: a fresh one gets the brief, the note and the change so far, and finishes the task", async (t) => {
  const r = rig(t, () => ({ handoffAt: { default: 1000 } }), { "x.txt": "0" }, {});
  const h = r.boot();
  const calls: WorkerCall[] = [];
  const asked: string[] = [];
  const run = async (call: WorkerCall) => {
    calls.push(call);
    call.save(`session-${calls.length}`);
    if (calls.length === 1) {
      put(call.cwd, "a.txt", "half");
      call.onContext!(1200, null);
      call.onContext!(1300, null);
      return { ok: true, text: "HANDOFF: half is written, whole is left", tokens: 1, turns: 1 };
    }
    put(call.cwd, "a.txt", "whole");
    return { ok: true, text: "done", tokens: 1, turns: 1 };
  };
  const { engine, store, queue } = h;
  const project = readProject(join(r.dir, "harness.json")), repo = new Repo(project);
  const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async (_, text) => (asked.push(text), true) } } });
  engine.createSwarm("s", "g", [task("a")]);
  await new Runner(engine, ports, { land: (e, signal) => queue.carry(e, signal), prove: (e, signal) => queue.prove(e, signal), line: (e, signal) => queue.line.fit(e, signal), early: (e, signal) => queue.line.early(e, signal) }).untilIdle();
  assert.equal(asked.length, 1, "it is asked once");
  assert.deepEqual(calls.map((c) => [c.session, c.part]), [[null, 0], [null, 1]]);
  assert.match(calls[1].prompt, /do a[\s\S]*half is written, whole is left[\s\S]*a\.txt: 1 added[\s\S]*\+half/);
  assert.deepEqual([r.main("a.txt"), store.one("select count(*) n from events where type = 'handoff.made'")!.n, store.one("select attempt from tasks")!.attempt], ["whole", 1, 1]);
});

test("a session that is not there any more is begun again with the whole brief, and a stopped turn starts none", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, {});
  const { engine, store } = r.boot();
  const project = readProject(join(r.dir, "harness.json")), repo = new Repo(project);
  const calls: WorkerCall[] = [];
  const run = async (call: WorkerCall) => (calls.push(call), call.session === null ? { ok: true, text: "done", tokens: 1, turns: 1 } : { ok: false, lost: true, text: "no such session", tokens: 0, turns: 0 });
  const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
  engine.createSwarm("s", "g", [task("a")]);
  store.run("insert into sessions (attempt, session) values ('s/a#1@main', 'gone')");
  const input = { key: "k", attempt: "s/a#1", task: "s/a", swarm: "s", provider: "claude", turn: 2, first: false, resumed: false, title: "A", brief: "the whole brief", files: ["a.txt"], checks: [], messages: [] };
  assert.equal((await ports.turn(input, new AbortController().signal)).outcome, "finished");
  assert.deepEqual([calls.length, calls[1].session], [2, null]);
  assert.match(calls[1].prompt, /the whole brief/);
  assert.deepEqual(await ports.turn(input, AbortSignal.abort()), { outcome: "error", summary: "stopped" });
  assert.equal(calls.length, 2);
});

test("a change to a one-way path waits for the owner alone; the rest land", async (t) => {
  const r = rig(t, () => ({ rules: { oneWay: { touches: [], paths: ["migrations/**"] } } }), { "x.txt": "0" }, { a: write("migrations/1.sql", "drop"), b: write("b.txt", "b") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["migrations/1.sql"]), task("b")]);
  await h.runner.untilIdle();
  assert.deepEqual(states(h.store), { a: "held", b: "landed" });
  assert.throws(() => h.queue.release("s/a", "orchestrator"), /[Tt]he owner's own approval/);
  // Taking it out and putting it back is no way round that.
  h.queue.remove("s/a");
  h.queue.requeue("s/a");
  assert.equal(states(h.store).a, "held");
  assert.throws(() => h.queue.release("s/a", "orchestrator"), /[Tt]he owner's own approval/);
  h.queue.release("s/a", "owner");
  await h.runner.untilIdle();
  assert.equal(r.main("migrations/1.sql"), "drop");
});

test("a task may change a file its plan did not think of, but not one another unfinished task may change", async (t) => {
  const r = rig(t, () => ({ rules: { slots: 1 } }), { "x.txt": "0" }, {
    a: (cwd, turn, prompt) => {
      if (turn === 1) return (put(cwd, "a.txt", "a"), put(cwd, "helper.txt", "h"), put(cwd, "b.txt", "not mine"));
      assert.match(prompt, /another task may change too[\s\S]*b\.txt/);
      rmSync(join(cwd, "b.txt"));
    },
    b: write("b.txt", "b"),
  });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a"), task("b")]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("helper.txt"), r.main("b.txt")], ["a", "h", "b"]);
});

test("work that was there already is finished on proof, and an empty change without a word is not", async (t) => {
  let said = false;
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: () => { said ? h.store.set("already.s/a#1", "x.txt has it") : (said = true); }, b: write("b.txt", "b") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("a"), h.store.one("select state from tasks where key = 'a'")!.state, r.main("b.txt")], [2, "done", "b"]);
});

test("the same code is never tested twice", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["a.txt"], [`node -e "require('fs').appendFileSync('${r.dir}/ran','.')"`])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), readFileSync(join(r.dir, "ran"), "utf8")], ["a", "."]);
});

test("a check whose tool is missing sets the worktree up again, and is not kept as a verdict on the code", async (t) => {
  const setup = `node -e "require('fs').mkdirSync('tools',{recursive:true});require('fs').writeFileSync('tools/t','')"`;
  const r = rig(t, () => ({ setup: [setup] }), { ".gitignore": "tools\n" }, { a: (cwd) => (put(cwd, "a.txt", "a"), rmSync(join(cwd, "tools"), { recursive: true, force: true })) });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["a.txt"], [`node -e "process.exit(require('fs').existsSync('tools/t') ? 0 : 127)"`])]);
  const repo = h.repo, open = repo.open.bind(repo);
  // Set up once before its agent works, as a worktree that has been checked before is.
  repo.open = async (...args) => { const at = await open(...args); writeFileSync(join(r.git(at.path, "rev-parse", "--absolute-git-dir"), "harness-setup"), ""); return at; };
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), h.turns.get("a")], ["a", 1]);
});

test("a small change that needs a long check rides with the rest, and one that does not still goes first", async (t) => {
  const r = rig(t, () => ({ landChecks: [{ run: "node -e 2", paths: ["api/**"], long: true }] }), { "x.txt": "0" }, { api: write("api/a.txt", "1"), site: write("site.txt", "1"), big: write("api/big.txt", "1\n".repeat(200)) });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("api", [], ["api/a.txt"]), task("site"), task("big", [], ["api/big.txt"])]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(h.store.all("select small, cars from batches order by id").map((b) => [b.small, JSON.parse(b.cars).sort()]), [[1, ["s/site"]], [0, ["s/api", "s/big"]]]);
});

test("the long check runs beside the others, and a red one in either lane still stops the batch", async (t) => {
  // Each waits up to ten seconds for the other, so they pass only side by side.
  const meet = (dir: string, me: string, other: string) => `node -e "const fs=require('fs');fs.writeFileSync('${dir}/${me}','');const end=Date.now()+10000;while(!fs.existsSync('${dir}/${other}')&&Date.now()<end);process.exit(fs.existsSync('${dir}/${other}')?0:1)"`;
  const r = rig(t, (dir) => ({ landChecks: [{ run: meet(dir, "one", "two"), long: true }, { run: meet(dir, "two", "one") }, NO_BAD] }), { "x.txt": "0" }, { a: write("a.txt", "a"), c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "bad") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "ok"))) });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("c", [], ["bad.txt", "good.txt"])]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("bad.txt"), h.store.one("select json_extract(data, '$.guilty[0]') g from events where type = 'batch.blamed'")!.g], ["a", null, "s/c"]);
});

/** A suite in two halves, as api-tests.mjs is: a file's name says which half it is in. Each file in t/ names what breaks it; `beside` breaks one only beside others. */
const HALVES = `import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
const [, , ran, what] = process.argv, all = readdirSync("t").map((f) => "t/" + f), files = what.startsWith("half") ? all.filter((f) => f.includes(what.at(-1) + ".test")) : [what];
appendFileSync(ran, what + "\\n");
if (what.startsWith("half")) { const end = Date.now() + 10000; appendFileSync(ran + what, ""); while (!existsSync(ran + (what === "half1" ? "half2" : "half1")) && Date.now() < end); if (Date.now() >= end) process.exit(3); }
const red = files.filter((f) => { const [bad, how] = readFileSync(f, "utf8").trim().split(" "); return existsSync(bad) && (how !== "beside" || what.startsWith("half")); });
red.forEach((f) => console.log(" FAIL  " + f + " > it holds"));
console.log(red.length ? " Test Files  " + red.length + " failed (" + files.length + ")\\n      Tests  1 failed (1)" : " Test Files  " + files.length + " passed (" + files.length + ")\\n      Tests  1 passed (1)");
process.exit(red.length ? 1 : 0);`;
const halvesRig = (t: TestContext, how: string) => rig(t, (dir) => ({
  landChecks: [1, 2].map((n) => ({ run: `node suite.mjs ${join(dir, "ran")} half${n}`, long: true })), reruns: [{ check: `node suite.mjs ${join(dir, "ran")}`, run: `node suite.mjs ${join(dir, "ran")} FILE`, wrappers: [] }],
}), { "suite.mjs": HALVES, "t/a1.test.js": "never.txt", "t/a2.test.js": `bad.txt${how}` }, { a: write("a.txt", "a"), c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "1") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "1"))) });

test("two halves of a suite run side by side, and a file that fails in one is run by itself to find the change", async (t) => {
  const r = halvesRig(t, ""), h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "good.txt"])]);
  assert.deepEqual([states(h.store), r.main("bad.txt"), blamed(h.store).map((b) => b.guilty)], [{ a: "landed", c: "landed" }, null, [["s/c"]]]);
  const ran = readFileSync(join(r.dir, "ran"), "utf8").trim().split("\n"), batches = h.store.one("select count(*) n from batches")!.n;
  assert.ok(ran.includes("t/a2.test.js"), "the failed file by itself");
  for (const half of ["half1", "half2"]) assert.ok(ran.filter((l) => l === half).length <= batches + 1, `${half}: ${ran.join(" ")}`);
});

test("a file that fails only beside the others of its half has that half run again, and not the other one", async (t) => {
  const r = halvesRig(t, " beside"), h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "good.txt"])]);
  assert.deepEqual([states(h.store), r.main("bad.txt"), blamed(h.store).map((b) => b.guilty)], [{ a: "landed", c: "landed" }, null, [["s/c"]]]);
  const ran = readFileSync(join(r.dir, "ran"), "utf8").trim().split("\n"), times = (half: string): number => ran.filter((l) => l === half).length;
  assert.ok(times("half2") > times("half1"), ran.join(" "));
});

test("a quick step that turns both halves red is looked for once, by itself", async (t) => {
  const suite = `const fs = require("fs"), [, , ran, half] = process.argv; fs.appendFileSync(ran, half + "\\n"); if (fs.existsSync("bad.txt")) { console.log("  FAIL    quick-step  exit 1 in 6.7s\\n  NOT RUN suite  skipped"); process.exit(1); }`;
  const r = rig(t, (dir) => ({ landChecks: [1, 2].map((n) => ({ run: `node gate.cjs ${join(dir, "ran")} half${n}`, long: true })), reruns: [{ check: "node gate.cjs", run: "node one.cjs FILE", steps: { "quick-step": "step.cjs" } }] }),
    { "gate.cjs": suite, "step.cjs": `process.exit(require("fs").existsSync("bad.txt") ? 1 : 0)` }, { a: write("a.txt", "a"), c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "1") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "1"))) });
  const h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "good.txt"])]);
  assert.deepEqual([states(h.store), r.main("bad.txt"), blamed(h.store).map((b) => b.guilty)], [{ a: "landed", c: "landed" }, null, [["s/c"]]]);
  const batches = h.store.one("select count(*) n from batches")!.n, ran = readFileSync(join(r.dir, "ran"), "utf8").trim().split("\n");
  assert.ok(ran.length <= 2 * (batches + 1), `${ran.length} runs of a half for ${batches} batches`);
});

test("a second half held back by a first one that never ends has its turn when that one's time is up", async (t) => {
  // A machine that is always past its line, and a wait for room that is over at once.
  const r = rig(t, () => ({ checkMinutes: 0.03, room: { landWait: 0 } }), { "half.cjs": `if (process.argv[2] === "--half=1") setTimeout(() => {}, 60_000);` }, {});
  const h = r.boot(), entered: { what: string; waited: number }[] = [], sha = r.git(r.dir + "/repo", "rev-parse", "HEAD");
  const zone = new Zone(h.repo.project.room, (type, data) => type === "zone.entered" && entered.push(data as { what: string; waited: number }), async () => ({ one: 99, five: 99, cores: 28, freeMemory: 0.7 }));
  const checks = new Checks(h.store, h.repo, undefined, zone.enter), halves = [1, 2].map((n) => `node half.cjs --half=${n} --maxWorkers=6`);
  const path = await h.repo.at("batch-1", sha), go = (half: string) => checks.all(path, sha, [half], new AbortController().signal);
  // Started side by side, either may ask for room first. Here the one that hangs does.
  const first = go(halves[0]);
  while (entered.length === 0) await new Promise((r) => setTimeout(r, 5));
  const got = [...(await go(halves[1])), ...(await first)];
  assert.deepEqual(got.map((c) => [c.command, c.state]).sort(), [[halves[0], "unfinished"], [halves[1], "ok"]]);
  assert.deepEqual(entered.map((e) => e.what), halves);
  assert.ok(entered[1].waited >= 1_500, `it waited ${entered[1].waited} ms for the first one's 1800`);
});

test("the halves run side by side for an undo too", async (t) => {
  // Each half waits for the other once a.txt is gone, which it is only after the undo.
  const half = `const fs = require("fs"), [, , at, me, other] = process.argv; if (!fs.existsSync("a.txt")) { fs.writeFileSync(at + me, ""); const end = Date.now() + 10000; while (!fs.existsSync(at + other) && Date.now() < end); process.exit(fs.existsSync(at + other) ? 0 : 1); }`;
  const r = rig(t, (dir) => ({ landChecks: [["1", "2"], ["2", "1"]].map(([me, other]) => ({ run: `node half.cjs ${join(dir, "half")} ${me} ${other}`, long: true })) }), { "half.cjs": half }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.equal(r.main("a.txt"), "a");
  await h.queue.undo("s/a", "wrong", "leave");
  await h.runner.untilIdle();
  assert.match(h.store.one("select note from batches order by id desc limit 1")!.note, /tests passed after the undo/);
});

test("a quick step that fails is run by itself to find the change at fault, and never the whole suite", async (t) => {
  const gate = `const fs = require("fs"); try { require("./step.cjs"); } catch { console.log("  PASS    other-step  exit 0 in 1ms\\n  FAIL    quick-step  exit 1 in 6.7s\\n  NOT RUN suite  skipped"); process.exit(1); } fs.appendFileSync(process.env.TMPDIR + "/ran", "x"); process.exit(0);`;
  const step = `if (require("fs").existsSync("bad.txt")) { if (require.main === module) { console.log("bad.txt:1 is wrong"); process.exit(1); } throw new Error("red"); }`;
  const r = rig(t, () => ({ landChecks: ["node gate.cjs"], reruns: [{ check: "node gate.cjs", run: "node one.cjs FILE", steps: { "quick-step": "step.cjs" } }] }), { "gate.cjs": gate, "step.cjs": step }, {
    a: write("a.txt", "a"), b: write("b.txt", "b"), c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "bad") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "ok"))) });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c", [], ["bad.txt", "good.txt"])]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed" });
  const [found] = h.store.all("select data from events where type = 'batch.blamed'").map((e) => JSON.parse(e.data));
  assert.deepEqual([found.guilty, found.runs], [["s/c"], 3], "every change is tried at once, since the step is quick");
  // The gate ran once on the batch and once on each batch that landed after it, and on no single change.
  const gates = h.store.one("select count(*) n from results where command = 'node gate.cjs'")!.n, batches = h.store.one("select count(*) n from batches")!.n;
  assert.ok(gates <= batches + 1, `${gates} runs for ${batches} batches`);
  assert.ok(h.store.one("select 1 from results where command = 'node step.cjs' and ok = 0"));
});

test("the names of failed tests outlive the cut, so only those are run again to find the change at fault", async (t) => {
  // A suite that names its failed file first and then prints far more than is kept. It ends by itself: on macOS process.exit drops what a slow reader has not taken yet.
  const suite = `require("fs").appendFileSync(process.env.TMPDIR + "/../suite-ran", ""); const bad = require("fs").existsSync("bad.txt"); if (bad) console.log(" FAIL  tests/a.test.js > it holds"); for (let i = 0; i < 4000; i += 1) console.log("ok " + i + " something that passed"); console.log(bad ? " Test Files  1 failed | 9 passed (10)" : " Test Files  10 passed (10)"); process.exitCode = bad ? 1 : 0;`;
  const one = `const bad = require("fs").existsSync("bad.txt"); console.log(bad ? " FAIL  tests/a.test.js > it holds\\n Test Files  1 failed (1)" : " Test Files  1 passed (1)\\n      Tests  1 passed (1)"); process.exit(bad ? 1 : 0);`;
  const r = rig(t, () => ({ landChecks: ["node suite.cjs"], reruns: [{ check: "node suite.cjs", run: "node one.cjs FILE" }] }), { "suite.cjs": suite, "one.cjs": one.replaceAll("\\\\n", "\\n"), "tests/a.test.js": "" }, {
    a: write("a.txt", "a"), b: write("b.txt", "b"), c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "bad") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "ok"))) });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c", [], ["bad.txt", "good.txt"])]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed" });
  const [first] = h.store.all("select data from events where type = 'batch.blamed'").map((e) => JSON.parse(e.data));
  assert.deepEqual(first.guilty, ["s/c"]);
  assert.equal(h.store.one("select count(*) n from results where command = 'node suite.cjs' and ok = 0")!.n, 1, `the whole suite ran red once and was not used in the search: ${JSON.stringify([h.store.all("select id, cars, note from batches"), h.store.all("select substr(tree, 1, 7) tree, command, ok from results where command like 'node %.cjs%'")])}`);
  assert.ok(h.store.one("select 1 from results where command = 'node one.cjs tests/a.test.js'"));
});

test("a small change lands before the slow checks, and comes back out if they turn red", async (t) => {
  const slow = (dir: string) => ({ quickChecks: ["node -e 1"], landChecks: [{ run: `node -e "require('fs').appendFileSync('${dir}/slow','.');process.exit(require('fs').existsSync('bad.txt')?1:0)"`, slow: true }] });
  const r = rig(t, slow, { "x.txt": "0" }, {
    good: write("good.txt", "1"),
    bad: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "bad.txt", "1");
      assert.equal(r.main("bad.txt"), null);
      assert.match(prompt, /breaks a check that ran after it landed/);
      rmSync(join(cwd, "bad.txt"));
      put(cwd, "fixed.txt", "1");
    },
    big: write("big.txt", "1\n".repeat(200)),
  });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("big"), task("good"), task("bad", [], ["bad.txt", "fixed.txt"])]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  const batches = h.store.all("select small, cars from batches where cars != '[]' order by id");
  assert.deepEqual(JSON.parse(batches[0].cars).sort(), ["s/bad", "s/good"]);
  assert.equal(batches[0].small, 1);
  // The slow check of what was in main already let what still waits to land go first. Before a big change lands, it gives way to none.
  const room = h.asked.filter((a) => a.what.includes("/slow'")).map((a) => a.landing);
  assert.deepEqual([room[0], room.includes(true)], ["landed", true]);
  assert.deepEqual([r.main("bad.txt"), r.main("fixed.txt"), r.main("good.txt")], [null, "1", "1"]);
  assert.ok(r.main("big.txt"));
  // Only the one that broke it came back out: the other was never touched, and its work is not redone.
  assert.equal(h.turns.get("good"), 1);
  assert.deepEqual(r.log().filter((l) => l.startsWith("Revert")), ["Revert part of batch 1"]);
  assert.deepEqual(states(h.store), { bad: "landed", big: "landed", good: "landed" });
});

test("a batch rolled back by hand comes out whole, also a change sent back since it landed, and what came out before stays out", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  const h = r.boot(), git = (...args: string[]) => execFileSync("git", args, { cwd: join(r.dir, "origin.git"), encoding: "utf8" }).trim();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c")]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  const batch = h.store.one("select * from batches where id = 1")!, landed = (k: string): string => h.store.one("select landed from cars where task = ?", `s/${k}`)!.landed;
  assert.equal(git("rev-list", "--count", `${batch.base}..${batch.head}`), "3");
  const part = await h.repo.revert(1, batch.base, batch.head, "c alone", [landed("c")]);
  assert.equal(git("ls-tree", "--name-only", part), "a.txt\nb.txt\nx.txt");
  h.queue.pause("look");
  h.queue.sendBack("s/a", "It needs a yes");
  h.queue.rollBack(1, "a needs a yes");
  h.queue.resume();
  await h.runner.untilIdle();
  const whole = git("log", "--format=%H", "--grep=^Revert batch 1", "main");
  assert.equal(git("ls-tree", "--name-only", whole), "x.txt");
  assert.equal(await h.repo.revert(1, batch.base, batch.head, "again"), whole, "a second run after a crash takes nothing more out");
});

test("a remote that stops answering is waited for, and the queue goes on by itself", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.queue.pollMs = 50;
  h.queue.pause("until the network is gone");
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  renameSync(join(r.dir, "origin.git"), join(r.dir, "gone.git"));
  h.queue.resume();
  const idle = h.runner.untilIdle();
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(h.store.one("select state from batches")!.state, "waiting");
  renameSync(join(r.dir, "gone.git"), join(r.dir, "origin.git"));
  await idle;
  assert.deepEqual([r.main("a.txt"), h.queue.paused, h.turns.get("a")], ["a", null, 1]);
});

const says = (dir: string, word: string): string => `node -e "require('fs').appendFileSync('${dir}/log','${word} ')"`;
const read = (dir: string): string => readFileSync(join(dir, "log"), "utf8").trim();

test("deploys go out in the project's order, each only when its files changed; a red one is undone at once", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [
    { name: "worker", run: says(dir, "worker"), paths: ["worker/**"] },
    { name: "api", run: says(dir, "api"), paths: ["api/**"], undo: says(dir, "undo-api"), verify: NO_BAD.replace("bad.txt", "api/bad.txt") },
    { name: "site", run: says(dir, "site"), paths: ["site/**"] },
  ] }), { "x.txt": "0" }, {
    a: (cwd) => (put(cwd, "site/a", "1"), put(cwd, "worker/a", "1")),
    b: (cwd, turn) => (turn === 1 ? put(cwd, "api/bad.txt", "1") : (rmSync(join(cwd, "api/bad.txt")), put(cwd, "api/good.txt", "1"))),
  });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["site/**", "worker/**"]), task("b", ["a"], ["api/**"])]);
  await h.runner.untilIdle();
  assert.equal(read(r.dir), "worker site api undo-api api api");
  assert.deepEqual([r.main("api/bad.txt"), r.main("api/good.txt")], [null, "1"]);
});

test("a freeze lands everything, puts nothing live, and pays what is owed once", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [{ name: "api", run: says(dir, "api"), paths: ["b.txt"] }, { name: "site", run: says(dir, "site"), paths: ["a.txt", "c.txt"] }] }), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  writeFileSync(join(r.dir, "log"), "");
  const h = r.boot();
  h.queue.freeze("the import is running");
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c", ["b"])]);
  await h.runner.untilIdle();
  const live = () => h.store.all("select ref from events where type = 'car.live' order by ref").map((e) => e.ref);
  assert.deepEqual([r.main("c.txt"), read(r.dir), h.queue.owed, live()], ["c", "", ["api", "site"], []]);
  await h.queue.unfreeze();
  await h.runner.untilIdle();
  assert.deepEqual([read(r.dir), h.queue.owed, live()], ["api site", [], ["s/a", "s/b", "s/c"]]);
});

test("a focus starts and lands one swarm; the rest keep their place and go on after", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a"), "o/b": write("b.txt", "b"), "o/c": write("c.txt", "c") });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("o", "other", [task("b"), task("c", ["b"])]);
  h.engine.stop("o/b", "later");
  h.engine.createSwarm("s", "g", [task("a")]);
  h.engine.setFocus("s");
  h.engine.retry("o/b");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("b.txt")], ["a", null]);
  assert.match(h.engine.explain("o/b"), /the focus is on s/);
  h.engine.setFocus(null);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("b.txt"), r.main("c.txt")], ["b", "c"]);
});

/** Stands in for br and gh, keeping what was asked of them. */
function clis(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = `${command} ${args.join(" ")}`;
    calls.push(line);
    const key = Object.keys(answers).find((k) => line.startsWith(k));
    if (key === undefined) return "";
    return typeof answers[key] === "string" ? answers[key] as string : `2026 INFO a log line\n${JSON.stringify(answers[key])}`;
  };
  return { calls, exec };
}

test("a pull request goes through the queue: an agent settles its conflict, and it is closed when it is live", async (t) => {
  const r = rig(t, () => ({ sources: ["pull"], quickChecks: ["node -e 1"] }), { "a.txt": "one\n" }, { "pull-7/change": (cwd, _, prompt) => {
    assert.match(prompt, /pull request 7[\s\S]*Conflict marks are still in: a\.txt/);
    put(cwd, "a.txt", "both\n");
  } });
  r.git(join(r.dir, "peer"), "checkout", "-qb", "feature");
  put(join(r.dir, "peer"), "a.txt", "theirs\n");
  put(join(r.dir, "peer"), "b.txt", "b");
  r.git(join(r.dir, "peer"), "add", "-A");
  r.git(join(r.dir, "peer"), "commit", "-qm", "work");
  r.git(join(r.dir, "peer"), "push", "-q", "origin", "feature:refs/pull/7/head");
  r.git(join(r.dir, "peer"), "checkout", "-q", "-");
  r.land("main moves", { "a.txt": "main\n" });
  const { calls, exec } = clis({ "gh pr view 7": { number: 7, title: "Better a", body: "It improves a", url: "https://x/pull/7", changedFiles: 2 } });
  const h = r.boot(":memory:", exec);
  await h.sources.take("7");
  await assert.rejects(h.sources.take("7"), /already in/);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("b.txt")], ["both", "b"]);
  assert.match(calls.at(-1)!, /^gh pr close 7 --comment Landed as [0-9a-f]{12}: Better a$/);
});

test("a finished commit lands whole only when the owner said so for that very commit, and only while it fits on main", async (t) => {
  const takes: { commit: string; said: string }[] = [];
  const r = rig(t, () => ({ sources: ["bead"], quickChecks: ["node -e 1"], takes }), { "a.txt": "one\n", "old.txt": "old\n" }, {});
  const peer = join(r.dir, "peer"), repo = join(r.dir, "repo");
  const made = (name: string, change: () => void): string => {
    r.git(peer, "checkout", "-qb", name, "main");
    change();
    r.git(peer, "add", "-A");
    r.git(peer, "commit", "-qm", `${name} it\n\nwhy it was done`);
    r.git(peer, "push", "-q", repo, `${name}:refs/heads/${name}`);
    const sha = r.git(peer, "rev-parse", "HEAD");
    r.git(peer, "checkout", "-q", "main");
    return sha;
  };
  const good = made("good", () => put(peer, ".claude/skills/x.md", "right\n"));
  const torn = made("torn", () => put(peer, "a.txt", "theirs\n")), gone = made("gone", () => put(peer, "old.txt", "new\n"));
  const other = made("other", () => put(peer, "c.txt", "c"));
  r.git(peer, "rm", "-q", "old.txt");
  r.land("main moves", { "a.txt": "main\n" });
  takes.push(...[good, torn, gone].map((commit) => ({ commit, said: "yes, that one" })));
  writeFileSync(join(r.dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], sources: ["bead"], quickChecks: ["node -e 1"], takes }));
  const project = readProject(join(r.dir, "harness.json"));
  const h = r.boot(":memory:", clis({ "br show bd-1": [{ id: "bd-1", title: "Fix x", description: "" }] }).exec);
  Object.assign(h.sources, { project });
  const take = (commit: string) => callTool(makeTools(h.engine, h.queue, project, {} as Plans, {} as Learning, undefined, h.sources), "take_commit", { commit, title: "Fix x", source: "bead:bd-1" }, "orchestrator") as Promise<string>;
  await assert.rejects(take(other), /[Tt]he owner has not said/);
  await assert.rejects(take(good.slice(0, 12)), /[Tt]he owner has not said/);
  await assert.rejects(take(torn), /no longer fits on main[^:]*: a\.txt/);
  await assert.rejects(take(gone), /no longer fits on main/);
  assert.equal(h.store.all("select 1 from tasks").length, 0);
  const id = await take(good);
  await assert.rejects(take(good), /already in/);
  await h.runner.untilIdle();
  assert.equal(h.store.one("select state from cars where task = ?", id)?.state, "landed");
  assert.equal(r.main(".claude/skills/x.md"), "right");
  assert.equal(r.main("c.txt"), null);
  writeFileSync(join(r.dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", takes: [{ commit: "148a336", said: "yes" }] }));
  assert.throws(() => readProject(join(r.dir, "harness.json")), /full id/);
});

test("several finished commits land as one on the owner's yes, guarded files too, and an edit to them needs the owner again", async (t) => {
  const from = "0".repeat(40), takes = [{ commit: from, said: "yes" }];
  const settings = { quickChecks: ["node -e 1"], rules: { oneWay: { touches: [], paths: ["guard/**"] } } };
  const r = rig(t, () => settings, { "a.txt": "one\n" }, {});
  const peer = join(r.dir, "peer"), start = r.git(peer, "rev-parse", "HEAD");
  const branch = (name: string): string => {
    r.git(peer, "checkout", "-qb", name, start);
    [["guard/one.sh", name], ["b.txt", name]].forEach(([p, c]) => (put(peer, p, c), r.git(peer, "add", "-A"), r.git(peer, "commit", "-qm", `${name} ${p}`)));
    r.git(peer, "push", "-q", join(r.dir, "repo"), `${name}:refs/heads/${name}`);
    const sha = r.git(peer, "rev-parse", "HEAD");
    r.git(peer, "checkout", "-q", "main");
    return sha;
  };
  const whole = branch("whole"), edited = branch("edited");
  r.land("main moves", { "a.txt": "two\n" });
  takes.splice(0, 1, ...[whole, edited].map((commit) => ({ commit, from: start, said: "yes, both" })));
  writeFileSync(join(r.dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], ...settings, takes }));
  const h = r.boot();
  Object.assign(h.sources, { project: readProject(join(r.dir, "harness.json")) });
  h.queue.pause("hold the queue shut");
  const mine = await h.sources.takeCommit(edited, "Edited");
  put(h.repo.tree(mine), "guard/one.sh", "someone else's");
  await h.runner.untilIdle();
  assert.equal(h.store.one("select state from cars where task = ?", mine)?.state, "held");
  assert.throws(() => h.queue.release(mine, "orchestrator"), /needs [Tt]he owner's own approval/);
  const id = await h.sources.takeCommit(whole, "Whole");
  assert.match(h.store.one("select brief from tasks where id = ?", id)!.brief, /whole guard\/one\.sh\s+whole b\.txt/);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("guard/one.sh"), r.main("b.txt"), r.main("a.txt")], ["whole", "whole", "two"]);
});

test("a bead is claimed when its work starts and closed when it is live, once each, and a tracker that is down is tried again", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const { calls, exec } = clis({ "br show bd-1": [{ id: "bd-1", title: "Add a", description: "the brief" }] });
  let down = 1;
  const h = r.boot(":memory:", async (...x) => { if (x[1][0] === "update" && down-- > 0) throw new Error("the tracker is asleep"); return exec(...x); });
  assert.match(await h.sources.ask("bead", ["bd-1"]), /source to the item[\s\S]*## bead:bd-1 Add a\n\nthe brief/);
  h.engine.createSwarm("s", "g", [{ ...task("a"), source: "bead:bd-1" }]);
  await h.runner.untilIdle();
  assert.deepEqual(calls.map((c) => c.split(" ").slice(0, 3).join(" ")), ["br show bd-1", "br show bd-1", "br show bd-1", "br update bd-1", "br show bd-1", "br comments add", "br close bd-1"]);
  assert.deepEqual(h.sources.attention(), []);
});

test("a bead this harness holds already is not claimed again, since br refuses that while it waits on another", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const { calls, exec } = clis({ "br show bd-1": [{ id: "bd-1", title: "Add a", description: "", status: "in_progress", assignee: "harness" }] });
  const h = r.boot(":memory:", exec);
  h.engine.createSwarm("s", "g", [{ ...task("a"), source: "bead:bd-1" }]);
  await h.runner.untilIdle();
  assert.equal(calls.some((c) => c.startsWith("br update")), false);
  assert.equal(r.main("a.txt"), "a");
});

test("work that began in the chat is put in the tracker, claimed, before it may start", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"], quickChecks: ["node -e 1"], allowChecks: ["node -e"], track: { source: "bead", how: "", owners: { ours: "org:ours" } } }), { "x.txt": "0" }, {});
  let refuse = true;
  const { calls, exec } = clis({ "br create": "bd-7\n", "br show bd-7": [{ id: "bd-7", title: "It works", dependencies: [] }] });
  const h = r.boot(":memory:", async (...x) => { if (refuse) throw new Error("br: not saved, rewrite it"); return exec(...x); });
  const tools = makeTools(h.engine, h.queue, readProject(join(r.dir, "harness.json")), {} as Plans, {} as Learning, undefined, h.sources);
  const call = (name: string, args: object) => callTool(tools, name, args, "orchestrator");
  assert.throws(() => call("quick_change", { ask: "Fix it" }), /not in the tracker yet/);
  const item = { kind: "bug", title: "Bug: it works", body: "why", owner: "ours" };
  await assert.rejects(call("track_work", item) as Promise<string>, /rewrite it/);
  refuse = false;
  await assert.rejects(call("track_work", { ...item, owner: "other" }) as Promise<string>, /owner is one of: ours/);
  assert.equal(await call("track_work", item), "bead:bd-7");
  assert.equal(calls[0], "br create --title=Bug: it works -t bug --description=why --labels=org:ours --status=in_progress --assignee=harness --actor=harness --silent");
  await call("quick_change", { ask: "Fix it", source: "bead:bd-7" });
  assert.equal(h.engine.store.one("select source from tasks")!.source, "bead:bd-7");
});

test("work others finished shows with this harness's own, once, and only what went live", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const closed = (id: string, close_reason: string, days = 1, issue_type = "task") => ({ id, title: id, close_reason, closed_at: at(days), issue_type });
  const { exec } = clis({ "br show bd-1": [{ id: "bd-1", title: "Add a", description: "" }], "br list --status closed": [closed("bd-3", "landed", 3), closed("bd-2", "Shipped: abc"), closed("bd-1", "Landed as abc"), closed("bd-4", "duplicate of bd-2"), closed("bd-5", "fixed by bd-2"), closed("bd-6", "landed", 40), closed("bd-7", "landed", 1, "epic"), closed("bd-8", "")] });
  const h = r.boot(":memory:", exec);
  h.engine.createSwarm("s", "g", [{ ...task("a"), source: "bead:bd-1" }]);
  await h.runner.untilIdle();
  assert.deepEqual((await h.sources.finished()).map((f: any) => f.item), ["bead:bd-2", "bead:bd-3"]);
});

test("an item opens with its words and what the commits that name it changed", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"] }), { "x.txt": "0" }, {});
  r.land("Add y\n\nBead: bd-1.2", { "y.txt": "y\n" });
  r.land("Add z\n\nBead: bd-1.23", { "z.txt": "z\n" });
  const { exec } = clis({ "br show bd-1.2": [{ id: "bd-1.2", title: "Add y", description: "why" }], "br show bd-9": [{ id: "bd-9", title: "Nothing yet", description: "" }] });
  const h = r.boot(":memory:", exec);
  await h.repo.fetchMain();
  const got = await h.sources.item("bead", "bd-1.2") as any;
  assert.deepEqual([got.title, got.body, got.files.map((x: any) => x.path)], ["Add y", "why", ["y.txt"]]);
  assert.equal((await h.sources.item("bead", "bd-9") as any).files, null);
});

test("a bead someone else holds is not built twice", async (t) => {
  let free = false;
  const r = rig(t, () => ({ sources: ["bead"], rules: { attempts: 9 } }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot(":memory:", async (_, args) => { if (args[0] === "show") return "[]"; if (!free) throw new Error("already assigned to someone-x"); return ""; });
  h.engine.createSwarm("s", "g", [{ ...task("a", [], ["a.txt"], [`node -e "setTimeout(()=>{},1500)"`]), source: "bead:bd-1" }]);
  await h.runner.untilIdle();
  assert.match(h.engine.attention()[0].what, /bead:bd-1 could not be claimed, so someone else may have it: already assigned to someone-x/);
  assert.equal(r.main("a.txt"), null);
  free = true;
});

test("a clash with what others landed is found before the change is reviewed or joins a batch", async (t) => {
  const r = rig(t, () => ({}), { "a.txt": "one\n" }, { a: (cwd, turn, prompt) => {
    if (turn === 1) return (put(cwd, "a.txt", "mine\n"), r.land("theirs", { "a.txt": "theirs\n" }), r.git(join(r.dir, "repo"), "fetch", "-q", "origin"));
    assert.match(prompt, /no longer fits on it: a\.txt/);
    assert.match(readFileSync(join(cwd, "a.txt"), "utf8"), /<<<<<<<[\s\S]*theirs[\s\S]*mine/);
    put(cwd, "a.txt", "both\n");
  } });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), h.store.one("select count(*) n from events where type = 'car.ejected'")!.n, h.store.one("select count(*) n from events where type = 'turn.free'")!.n], ["both", 0, 1]);
});

test("a finished change can go up as a pull request, and merging it there lands it here", async (t) => {
  const r = rig(t, () => ({ sources: ["pull"] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  let state = "OPEN";
  const { calls, exec } = clis({ "gh pr create": "https://github.com/x/y/pull/12\n" });
  const h = r.boot(":memory:", async (...x) => (x[1][1] === "view" ? JSON.stringify({ state }) : exec(...x)));
  h.queue.pause("to choose");
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.equal(await h.sources.open("s/a"), "https://github.com/x/y/pull/12");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), states(h.store).a], [null, "held"]);
  assert.match(calls[0], /--base main --head harness\/s-a --title Add a/);
  assert.equal(r.git(join(r.dir, "origin.git"), "show", "harness/s-a:a.txt"), "a");
  await h.sources.follow();
  assert.equal(states(h.store).a, "held");
  state = "MERGED";
  await h.sources.follow();
  assert.equal(states(h.store).a, "landed");
});

test("another push getting in first rebuilds the batch on the new main", async (t) => {
  let raced = false;
  const r = rig(t, (dir) => ({ landChecks: [`node -e "process.exit(0)" ${dir}`] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  const event = h.store.event.bind(h.store);
  h.store.event = (type, ref, data) => {
    event(type, ref, data);
    if (type === "batch.moved" && (data as any).state === "pushing" && !raced) (raced = true, r.land("a peer races in", { "p.txt": "p" }));
  };
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual(r.log(), ["Add a", "a peer races in", "start"]);
});

test("a check that could not judge is no pass and blames nobody, and what it only tells is kept as an event", async (t) => {
  const r = rig(t, (dir) => ({ landChecks: [`node ${dir}/guard.mjs`] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const says = (code: number, words: string): void => writeFileSync(join(r.dir, "guard.mjs"), `console.log(${JSON.stringify(words)}); process.exitCode = ${code};`);
  says(75, "broken: secret-scan: gitleaks is not there");
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), states(h.store), count(h.store, "car.ejected"), h.turns.get("a")], [null, { a: "queued" }, 0, 1]);
  const cards = () => needs(h.engine, h.queue).map((n) => [n.id, `${n.why} ${(n as { more?: string }).more ?? ""}`.includes("gitleaks is not there")]);
  assert.deepEqual(cards(), [["queue", true], ["guards", true]], "The owner's page says at once that landing stopped, and why");
  says(0, "all is well\nnoted: plans on abc (exit 1): x.js:3 is gone\n");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), cards()], ["a", []]);
  assert.deepEqual(JSON.parse(h.store.one("select data from events where type = 'check.noted'")!.data).noted, ["plans on abc (exit 1): x.js:3 is gone"]);
});

test("a warning about unused code comes after the landing, and the batch lands whatever becomes of it", async (t) => {
  const r = rig(t, () => ({ unusedCode: "node unused.cjs" }), { "x.txt": "0", "unused.cjs": "const fs = require('fs'); if (fs.existsSync('broken')) throw new Error('broken'); if (fs.existsSync('a.js')) (console.log('a.test.js tests only code nothing live loads (a.js): connect it'), process.exitCode = 1);" }, { a: write("a.js", "a"), b: (cwd) => (put(cwd, "b.js", "b"), put(cwd, "broken", "1")) });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["a.js"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.js"), count(h.store, "unused.told"), count(h.store, "unused.failed")], ["a", 1, 0]);
  h.engine.createSwarm("s2", "g", [task("b", [], ["b.js", "broken"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("b.js"), count(h.store, "unused.told"), count(h.store, "unused.failed")], ["b", 1, 1]);
});

test("a suite that is switched after it failed is no pass when its other form does not finish", async (t) => {
  const r = rig(t, (dir) => ({ landChecks: [{ run: NO_BAD, off: { name: "groups", run: `node ${dir}/never.mjs` } }] }), { "x.txt": "0" }, { a: write("bad.txt", "bad") });
  writeFileSync(join(r.dir, "never.mjs"), "process.exitCode = 75;");
  const h = r.boot(), queue = h.queue as any, blame = queue.blame.bind(queue);
  queue.blame = (...args: unknown[]) => (h.store.set("check.off.groups", "orchestrator"), blame(...args));
  h.engine.createSwarm("s", "g", [task("a", [], ["bad.txt"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("bad.txt"), count(h.store, "car.landed")], [null, 0]);
});

test("a group that breaks without naming a file is found, also beside one that fails on main already", async (t) => {
  const own = `const one = process.argv[2]; console.log(" FAIL  src/x.test.js > breaks\\n Test Files  1 failed (1)"); process.exitCode = 1;`;
  const r = rig(t, () => ({ landChecks: [`node shared.cjs`, `node own.cjs`], reruns: [{ check: "node own.cjs", run: "node own.cjs FILE" }, { check: "node shared.cjs", run: "node own.cjs FILE" }] }),
    { "x.txt": "0", "src/x.test.js": "", "own.cjs": own, "shared.cjs": `if (require("fs").existsSync("bad.txt")) (console.log("Startup Error"), process.exitCode = 1);` }, { a: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "bad") : (rmSync(join(cwd, "bad.txt")), put(cwd, "a.txt", "a"))) });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["bad.txt", "a.txt"])]);
  await h.runner.untilIdle();
  assert.deepEqual([r.main("bad.txt"), r.main("a.txt"), h.turns.get("a"), count(h.store, "car.ejected")], [null, "a", 2, 1]);
});

test("the project's own checks of every change send it back to its builder before it is in line, beside the checks it was given", async (t) => {
  const r = rig(t, () => ({ buildChecks: [NO_BAD] }), { "x.txt": "0" }, {
    a: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "bad.txt", "bad");
      assert.match(prompt, /existsSync/);
      rmSync(join(cwd, "bad.txt"));
      put(cwd, "a.txt", "a");
    },
  });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a", [], ["a.txt", "bad.txt"])]);
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("a"), r.main("a.txt"), r.main("bad.txt"), count(h.store, "car.ejected"), count(h.store, "batch.started")], [2, "a", null, 0, 1]);
});

test("with no turn to wait for, another tool that lands during the tests or in the very moment of the push costs a new test run and nothing else", async (t) => {
  // The check notes which commit it tested. The first time, the other tool lands while it runs.
  const r = rig(t, (dir) => ({ landChecks: [`node ${dir}/check.mjs`] }), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const origin = join(r.dir, "origin.git"), peer = join(r.dir, "peer"), tested = join(r.dir, "tested");
  const commit = (name: string): void => (put(peer, name, "p"), r.git(peer, "add", "-A"), void r.git(peer, "commit", "-qm", `the other tool lands ${name}`));
  commit("p.txt");
  writeFileSync(join(r.dir, "check.mjs"), `import { execFileSync } from "node:child_process"; import { appendFileSync, existsSync } from "node:fs";
if (!existsSync(${JSON.stringify(tested)})) execFileSync("git", ["push", "-q", "origin", "HEAD:main"], { cwd: ${JSON.stringify(peer)} });
appendFileSync(${JSON.stringify(tested)}, execFileSync("git", ["rev-parse", "HEAD"]));`);
  // The second time, it lands after this harness has looked at main and before its push is taken: git itself has to refuse that one.
  const hook = join(origin, "hooks/pre-receive");
  const h = r.boot(), event = h.store.event.bind(h.store);
  let pushes = 0;
  h.store.event = (type, ref, data) => {
    event(type, ref, data);
    if (type !== "batch.moved" || (data as any).state !== "pushing" || (pushes += 1) !== 2) return;
    commit("q.txt");
    r.git(peer, "push", "-q", "origin", "HEAD:refs/heads/theirs");
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\nrm "$0"\nunset GIT_QUARANTINE_PATH\ngit update-ref refs/heads/main refs/heads/theirs\n`, { mode: 0o755 });
  };
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.deepEqual(r.log(), ["Add a", "the other tool lands q.txt", "the other tool lands p.txt", "start"]);
  const runs = readFileSync(tested, "utf8").trim().split("\n");
  assert.deepEqual([pushes, runs.length, runs.at(-1), existsSync(hook)], [3, 3, r.git(origin, "rev-parse", "main"), false], "what is on main is what was tested last");
  assert.deepEqual([h.turns.get("a"), count(h.store, "car.ejected"), count(h.store, "batch.trouble")], [1, 0, 0]);
});

test("a worktree whose making was cut off is made again, whatever it left", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, {});
  const h = r.boot(), clone = join(r.dir, "repo"), repo = new Repo(readProject(join(r.dir, "harness.json")));
  void h;
  const { path, base } = await repo.open("s/a", []);
  const again = async () => assert.deepEqual(await repo.open("s/a", []), { path, base, made: true });
  // It was made but not marked; it is locked as git leaves one it was still filling; and its folder is there with git knowing nothing of it.
  r.git(clone, "update-ref", "-d", "refs/harness/base/s--a");
  await again();
  r.git(clone, "worktree", "lock", "--reason", "initializing", path);
  r.git(clone, "update-ref", "-d", "refs/harness/base/s--a");
  await again();
  rmSync(path, { recursive: true, force: true });
  mkdirSync(path);
  await again();
  assert.equal((await repo.open("s/a", [])).made, false);
});

test("stopped at any step and restarted, the queue lands everything exactly once", async (t) => {
  const plan = [task("a"), task("b", ["a"]), task("c")];
  const script: Script = { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") };
  const go = async (crashAt: number): Promise<number> => {
    const r = rig(t, () => ({}), { "x.txt": "0" }, script);
    let step = 0;
    let dead = false;
    const point = (): void => {
      if (!dead && ++step === crashAt) dead = true;
      if (dead) throw new Error("crash");
    };
    for (;;) {
      const h = r.boot(join(r.dir, "h.db"));
      const tx = h.store.tx.bind(h.store);
      h.store.tx = (work) => {
        point();
        const value = tx(() => {
          const inner = work();
          point();
          return inner;
        });
        point();
        return value;
      };
      try {
        if (!h.store.one("select 1 from swarms")) h.engine.createSwarm("s", "g", plan);
        h.engine.recover();
        await h.runner.untilIdle();
        assert.deepEqual(r.log().sort(), ["Add a", "Add b", "Add c", "start"], `stopped at ${crashAt}: ${JSON.stringify(h.store.all("select t.id, t.state, a.note, c.state car, c.note said from tasks t left join attempts a on a.task = t.id left join cars c on c.task = t.id"))}`);
        assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed" }, `stopped at ${crashAt}`);
        h.store.close();
        return step;
      } catch (error) {
        if (!dead) throw error;
        // What was mid-flight in the dead process runs out before the next one opens the same trees, however busy this machine is.
        await h.runner.halt();
        await new Promise((resolve) => setTimeout(resolve, 100));
        h.store.close();
        dead = false;
      }
    }
  };
  const steps = await go(0);
  const points = Array.from({ length: steps }, (_, i) => i + 1).filter((n) => n % 4 === 1);
  // Each has a repo and a store of its own, so a few run side by side.
  const left = [...points];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let at = left.shift(); at !== undefined; at = left.shift()) await go(at); }));
  t.diagnostic(`${points.length} of ${steps} stopping points, spread evenly`);
});

test("a long answer of git is kept whole, so the first files of a large repo are not lost", async () => {
  const dir = mkdtempSync(join(tmpdir(), "large-")), git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", input: args[0] === "fast-import" ? stream : "" });
  const names = Array.from({ length: 5000 }, (_, i) => `a-folder-with-a-long-name/another-folder/file-number-${String(i).padStart(6, "0")}.js`);
  const stream = `blob\nmark :1\ndata 1\nx\ncommit refs/remotes/origin/main\ncommitter a <a@localhost> 0 +0000\ndata 1\nm\n${names.map((n) => `M 100644 :1 ${n}\n`).join("")}\n`;
  git("init", "-q");
  git("fast-import", "--quiet");
  const kept = await new Repo({ repo: dir, work: join(dir, "work"), remote: "origin", main: "main" } as unknown as ConstructorParameters<typeof Repo>[0]).listMain();
  assert.ok(names.join("\n").length > 300_000);
  assert.deepEqual([kept.length, kept[0]], [5000, names[0]]);
  rmSync(dir, { recursive: true });
});

test("each function is known by the one file on main that defines it, in whatever language, and what several define by none", async () => {
  const dir = mkdtempSync(join(tmpdir(), "defines-")), files: Record<string, string> = {
    "src/loaf.ts": "export async function bakeLoaf(kind: string) {\n  const rise = async () => {};\n}\nexport const OVEN_HEAT = 220;\nexport class Oven {\n  private async heatUp(to: number): Promise<void> {\n    if (to > 1) {\n    }\n  }\n}\n",
    "ui/till.vue": "<script>\nexport default {\n  methods: {\n    async payNow(card) {\n      askBank(card, () => {\n      });\n    },\n  },\n};\n</script>\n",
    "jobs/count.py": "class Till:\n    def count_coins(self):\n        pass\n", "jobs/run.go": "func (o *Oven) TurnOff() error {\n}\n", "db/1.sql": "CREATE OR REPLACE FUNCTION bread_total(a int) RETURNS int\n",
    "a.js": "function twice() {}\n", "b.js": "function twice() {}\n", "test/loaf.test.ts": "function bakeLoaf() {}\nfunction onlyInTests() {}\n",
  }, git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  for (const [f, text] of Object.entries(files)) mkdirSync(join(dir, f, ".."), { recursive: true }), writeFileSync(join(dir, f), text);
  git("init", "-q"), git("add", "."), git("-c", "user.name=a", "-c", "user.email=a@localhost", "commit", "-qm", "m"), git("update-ref", "refs/remotes/origin/main", "HEAD");
  const repo = new Repo({ repo: dir, work: join(dir, "work"), remote: "origin", main: "main" } as unknown as ConstructorParameters<typeof Repo>[0]), all = await repo.definesMain();
  assert.deepEqual(Object.fromEntries(all), { bakeLoaf: "src/loaf.ts", rise: "src/loaf.ts", OVEN_HEAT: "src/loaf.ts", Oven: "src/loaf.ts", heatUp: "src/loaf.ts", payNow: "ui/till.vue", Till: "jobs/count.py", count_coins: "jobs/count.py", TurnOff: "jobs/run.go", bread_total: "db/1.sql", onlyInTests: "test/loaf.test.ts" });
  assert.equal(await repo.definesMain(), all, "it is read once for each main");
  // What the owner set for their own searches changes nothing, a sentence or a call defines nothing, and the map is the same one while only what is inside has changed.
  const put = (file: string, text: string) => (writeFileSync(join(dir, file), text), git("add", "."), git("-c", "user.name=a", "-c", "user.email=a@localhost", "commit", "-qm", "m"), git("update-ref", "refs/remotes/origin/main", "HEAD"));
  git("config", "grep.lineNumber", "true"), git("config", "grep.column", "true"), git("config", "color.ui", "always"), git("config", "color.grep", "always");
  put("README.MD", "function toldOnly() is what the text speaks of.\n"), put("src/sum.ts", "{\n  const total = (1 + 2) * 3;\n  each(list, function () {\n  });\n}\n"), put("db/2.sql", "create table t (\n  type text not null\n);\n");
  assert.equal(await repo.definesMain(), all);
  put("src/new.ts", "export type Crumb = string;\n");
  assert.deepEqual([...(await repo.definesMain())].filter(([n]) => !all.has(n)), [["Crumb", "src/new.ts"]]);
  // When git cannot look, the last map counts, and it is asked again after a while and not at once.
  const last = await repo.definesMain(), inside = repo as unknown as { raw: (...given: unknown[]) => Promise<object>; defined: { again: number } }, { raw } = inside;
  let looked = 0;
  put("src/newer.ts", "export type Flour = string;\n"), (inside.raw = async (...given) => ((given[1] as string[])[0] === "grep" ? ((looked += 1), { code: 128, out: "no room", stdout: "" }) : raw.apply(repo, given)));
  assert.deepEqual([await repo.definesMain() === last, await repo.definesMain() === last, looked], [true, true, 1]);
  (inside.raw = raw), (inside.defined.again = 0);
  assert.equal((await repo.definesMain()).get("Flour"), "src/newer.ts");
  rmSync(dir, { recursive: true });
});

test("only a change to what a screen loads asks for a look, and a test beside it does not", async (t) => {
  const r = rig(t, () => ({ preview: { run: "node x PORT", paths: ["ui/**"] } }), { "x.txt": "0" }, {});
  const { engine, store } = r.boot();
  const project = readProject(join(r.dir, "harness.json")), repo = new Repo(project);
  const looks = { problems: async () => ["look at it"], outside: async () => false, end: () => {} } as unknown as Looks;
  const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), looks, workers: {} });
  const files = ["ui/__tests__/a.js", "ui/b.test.js", "ui/ab-test-panel.js"];
  engine.createSwarm("s", "g", files.map((f, i) => task(`t${i}`, [], [f])));
  const said: boolean[] = [];
  for (const [i, f] of files.entries()) {
    put((await repo.open(`s/t${i}`, [])).path, f, "x");
    said.push((await ports.check({ key: "k", task: `s/t${i}`, attempt: `s/t${i}#1`, checks: [] }, new AbortController().signal)).ok);
  }
  assert.deepEqual(said, [true, true, false]);
});

test("a worktree goes even when git no longer knows it", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, {});
  const repo = new Repo(readProject(join(r.dir, "harness.json")));
  const { path } = await repo.open("s/a", []);
  rmSync(join(r.dir, "repo/.git/worktrees"), { recursive: true });
  await repo.close("s/a");
  assert.equal(existsSync(path), false);
  assert.equal((await repo.open("s/a", [])).made, true);
});

test("changes that join while a batch waits for its turn to land ride with it", async (t) => {
  const r = rig(t, (dir) => {
    writeFileSync(join(dir, "gate.mjs"), `import { existsSync } from "node:fs"; setInterval(() => existsSync(${JSON.stringify(join(dir, "go"))}) && console.log("ours"), 20); process.stdin.resume().on("end", () => process.exit());`);
    return { turn: `node ${join(dir, "gate.mjs")}` };
  }, { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c", ["b"])]);
  const landing = h.runner.untilIdle();
  for (const from = Date.now(); states(h.store).c !== "queued"; await new Promise((f) => setTimeout(f, 20))) assert.ok(Date.now() - from < 20_000, "they never joined");
  writeFileSync(join(r.dir, "go"), "");
  await landing;
  assert.deepEqual(h.store.all("select state, cars from batches").map((b) => [b.state, JSON.parse(b.cars)]), [["done", ["s/a", "s/b", "s/c"]]]);
  assert.deepEqual(r.log(), ["Add c", "Add b", "Add a", "start"]);
});

test("words about a change that is being tested to go live are taken, and its agent gets them once it is live", async (t) => {
  let asked = "";
  const r = rig(t, (dir) => {
    writeFileSync(join(dir, "gate.mjs"), `import { existsSync } from "node:fs"; setInterval(() => existsSync(${JSON.stringify(join(dir, "go"))}) && console.log("ours"), 20); process.stdin.resume().on("end", () => process.exit());`);
    return { turn: `node ${join(dir, "gate.mjs")}` };
  }, { "x.txt": "0" }, { a: (cwd, turn, prompt) => (put(cwd, "a.txt", `a${turn}`), void (turn === 2 && (asked = prompt))), b: write("b.txt", "b") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  const landing = h.runner.untilIdle();
  for (const from = Date.now(); states(h.store).a !== "batched"; await new Promise((f) => setTimeout(f, 20))) assert.ok(Date.now() - from < 20_000, "it never rode");
  assert.match(h.queue.sendBack("s/a", "Make the title plainer", true), /still rides/);
  assert.throws(() => h.queue.sendBack("s/a", ""), /Say what to change/);
  assert.deepEqual([states(h.store).a, h.store.one("select state from tasks where id = 's/a'")!.state, h.turns.get("a")], ["batched", "done", 1], "the batch it rides in is left alone");
  writeFileSync(join(r.dir, "go"), "");
  await landing;
  assert.match(asked, /Make the title plainer/);
  assert.deepEqual([h.turns.get("a"), h.turns.get("b"), r.main("a.txt")], [2, 1, "a2"]);
  assert.deepEqual(h.store.all("select state, cars from batches order by id").slice(0, 1).map((b) => b.state), ["done"]);
  assert.deepEqual(states(h.store), { a: "landed", b: "landed" });
  assert.equal(h.store.one("select count(*) n from messages where kind = 'later' and turn is null")!.n, 0);
});

// A land check that says when it runs, and ends only once it may.
const waiting = (dir: string): string => `node wait.mjs ${join(dir, "runs")} ${join(dir, "go")}`;
const WAIT = `import { appendFileSync, existsSync } from "node:fs";
appendFileSync(process.argv[2], "x");
setInterval(() => existsSync(process.argv[3]) && process.exit(existsSync("a.txt") ? 1 : 0), 20);`;
const until = async (what: string, is: () => boolean): Promise<void> => {
  for (const from = Date.now(); !is(); await new Promise((f) => setTimeout(f, 20))) assert.ok(Date.now() - from < 20_000, what);
};

for (const [how, leave, state] of [
  ["held", (h: any) => h.queue.hold("s/a", "it needs a yes"), "held"],
  ["taken out", (h: any) => h.queue.remove("s/a"), "removed"],
] as const) test(`a change is ${how} while its batch is tested: what builds on it waits, and the others land without it`, async (t) => {
  const r = rig(t, (dir) => ({ landChecks: [{ run: waiting(dir), paths: ["**"] }] }), { "x.txt": "0", "wait.mjs": WAIT }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c")]);
  await h.runner.untilIdle();
  h.queue.resume();
  const landing = h.runner.untilIdle();
  await until("the check never ran", () => existsSync(join(r.dir, "runs")));
  leave(h);
  writeFileSync(join(r.dir, "go"), "");
  await landing;
  assert.deepEqual(states(h.store), { a: state, b: "queued", c: "landed" });
  assert.deepEqual(h.store.all("select state, cars from batches order by id").map((b) => [b.state, JSON.parse(b.cars).sort()]), [["failed", ["s/a", "s/b", "s/c"]], ["done", ["s/c"]]]);
  assert.equal(h.store.one("select count(*) n from events where type in ('car.ejected', 'batch.blamed', 'batch.trouble')")!.n, 0, "nobody is blamed");
  assert.equal(h.queue.paused, null);
});

test("a change that is sent back while its batch is tested leaves it at once, and lands after the others", async (t) => {
  const r = rig(t, (dir) => ({ landChecks: [{ run: waiting(dir), paths: ["**"] }] }), { "x.txt": "0", "wait.mjs": WAIT }, { a: (cwd, turn) => (turn === 1 ? put(cwd, "a.txt", "bad") : (rmSync(join(cwd, "a.txt")), put(cwd, "a2.txt", "good"))), c: write("c.txt", "c") });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a", [], ["a.txt", "a2.txt"]), task("c")]);
  await h.runner.untilIdle();
  h.queue.resume();
  const landing = h.runner.untilIdle();
  await until("the check never ran", () => existsSync(join(r.dir, "runs")));
  assert.match(h.queue.sendBack("s/a", "It fails the check"), /out of its batch/);
  writeFileSync(join(r.dir, "go"), "");
  await landing;
  assert.deepEqual([states(h.store), h.turns.get("a"), h.turns.get("c"), r.main("a2.txt")], [{ a: "landed", c: "landed" }, 2, 1, "good"]);
});

test("work that never lands stays out of line when it is finished, and leaves it when that is said later", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [{ ...task("a"), never_lands: "a mock-up to look at" }, { ...task("b"), never_lands: "none" }]);
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store), r.main("a.txt"), r.main("b.txt")], [{ a: "removed", b: "landed" }, null, "b"]);
  assert.throws(() => h.queue.requeue("s/a"), /never lands/);
  assert.throws(() => h.queue.never("s/b", "a mock-up to look at"), /has landed already/);
  assert.throws(() => h.queue.never("s/c", "no"), /why is only for work/);
  h.queue.pause("gather");
  h.engine.addTasks("s", [task("c")]);
  await h.runner.untilIdle();
  h.queue.never("s/c", "only to try it out");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store).c, r.main("c.txt"), h.queue.explain("s/c")], ["removed", null, "removed: it never lands: only to try it out"]);
  callTool(makeTools(h.engine, h.queue, h.repo.project, {} as any, {} as any), "never_lands", { task: "s/c", why: "none" }, "orchestrator");
  h.queue.requeue("s/c");
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store).c, r.main("c.txt")], ["landed", "c"]);
});

test("a change whose batch is on its way out cannot leave it, and what is said about it then waits", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  h.queue.resume();
  h.store.run("update batches set state = 'pushing'");
  assert.throws(() => h.queue.hold("s/a", "wait"), /past its tests/);
  assert.throws(() => h.queue.remove("s/a"), /past its tests/);
  assert.match(h.queue.sendBack("s/a", "Say it better"), /still rides/);
  assert.equal(states(h.store).a, "batched");
});

test("only the failed test files are run again to find who broke them, and one that came with a change is nobody else's", async (t) => {
  // Prints as Vitest does. The suite runs every file in t/, and keeps count of how often it was run.
  const suite = `import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
const one = process.argv[3], files = one ? [one] : readdirSync("t").map((f) => "t/" + f);
appendFileSync(process.argv[2], (one ?? "all") + "\\n");
const red = files.filter((f) => !existsSync(f) || existsSync(readFileSync(f, "utf8").trim()));
red.forEach((f) => console.log(" FAIL  " + f + " > it holds"));
console.log(red.length ? " Test Files  " + red.length + " failed (" + files.length + ")\\n      Tests  1 failed (1)" : " Test Files  " + files.length + " passed (" + files.length + ")\\n      Tests  1 passed (1)");
process.exit(red.length ? 1 : 0);`;
  const r = rig(t, (dir) => ({ landChecks: [`node suite.mjs ${join(dir, "ran")}`], reruns: [{ check: "node suite.mjs", run: `node suite.mjs ${join(dir, "ran")} FILE`, wrappers: [] }] }),
    { "suite.mjs": suite, "t/old.test.js": "bad.txt" }, {
      a: write("a.txt", "a"), b: write("b.txt", "b"),
      c: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "1") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "1"))),
      d: (cwd, turn) => (put(cwd, "d.txt", "1"), put(cwd, "t/new.test.js", turn === 1 ? "d.txt" : "none.txt")),
    });
  const h = r.boot();
  await together(h, [task("a"), task("b"), task("c", [], ["bad.txt", "good.txt"]), task("d", [], ["d.txt", "t/new.test.js"])]);
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed", d: "landed" });
  assert.deepEqual([h.turns.get("a"), h.turns.get("b"), h.turns.get("c"), h.turns.get("d")], [1, 1, 2, 2]);
  assert.deepEqual(blamed(h.store).map((b) => [...b.guilty].sort()), [["s/c", "s/d"]]);
  const whole = readFileSync(join(r.dir, "ran"), "utf8").split("\n").filter((l) => l === "all").length;
  assert.ok(whole <= 4, `the whole suite ran ${whole} times`);
});

/** Prints as Vitest does, with a line of its own that no reader knows. Each file in t/ names what breaks it; `beside` breaks one only beside the others. */
const MANY = `import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
const one = process.argv[3], files = one ? [one] : readdirSync("t").map((f) => "t/" + f);
appendFileSync(process.argv[2], (one ?? "all") + "\\n");
const red = files.filter((f) => { const [bad, how] = readFileSync(f, "utf8").trim().split(" "); return existsSync(bad) && (how !== "beside" || !one); });
if (!one) console.log("FAIL    a  exit 1 in 1ms");
red.forEach((f) => console.log(" FAIL  " + f + " > it holds"));
console.log(red.length ? " Test Files  " + red.length + " failed (" + files.length + ")" : " Test Files  " + files.length + " passed (" + files.length + ")\\n      Tests  1 passed (1)");
process.exit(red.length ? 1 : 0);`;
const manyRig = (t: TestContext, tests: Record<string, string>, script: Script) => rig(t, (dir) => ({ landChecks: [`node suite.mjs ${join(dir, "ran")}`], tests: [{ under: "t/", run: `node suite.mjs ${join(dir, "ran")} FILE` }] }), { "suite.mjs": MANY, ...tests }, script);
const ranIn = (dir: string): string[] => readFileSync(join(dir, "ran"), "utf8").trim().split("\n");
const fixed = (bad: string): Act => (cwd, turn) => (turn === 1 ? put(cwd, bad, "1") : (rmSync(join(cwd, bad)), put(cwd, `${bad}.ok`, "1")));

test("many failed files find every change at fault in one search, and the whole suite is not run again for it", async (t) => {
  const tests = Object.fromEntries([...Array(8)].map((_, i) => [`t/x${i}.test.js`, "bad.txt"]).concat([...Array(4)].map((_, i) => [`t/y${i}.test.js`, "worse.txt"]), [["t/ok.test.js", "never.txt"]]));
  const r = manyRig(t, tests, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: fixed("bad.txt"), d: fixed("worse.txt"), e: write("e.txt", "e") });
  const h = r.boot(), prompts: string[] = [], send = h.engine.sendBack.bind(h.engine);
  h.engine.sendBack = (task, why, ...more) => (prompts.push(why), send(task, why, ...more));
  await together(h, [task("a"), task("b"), task("c", [], ["bad.txt", "bad.txt.ok"]), task("d", [], ["worse.txt", "worse.txt.ok"]), task("e", ["d"])]);
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed", d: "landed", e: "landed" });
  const [first] = blamed(h.store);
  assert.deepEqual([[...first.guilty].sort(), first.files], [["s/c", "s/d"], 12]);
  assert.equal(blamed(h.store).length, 1, "both were found in the one search");
  assert.ok(prompts.some((p) => /pass without/.test(p) && [...p.matchAll(/t\/x\d\.test\.js/g)].length >= 8), "its agent is told every file it broke");
  // Once red, once for the rest of the batch, and once for what came back.
  const whole = ranIn(r.dir).filter((l) => l === "all").length;
  assert.ok(whole <= 4, `the whole suite ran ${whole} times`);
  assert.equal(h.turns.get("e"), 1, "what builds on a change at fault is not asked again");
});

test("a clash of two changes is found among many failed files too", async (t) => {
  const pair = MANY.replace("existsSync(bad)", 'bad.split("+").every((b) => existsSync(b))');
  const r = manyRig(t, { ...Object.fromEntries([...Array(7)].map((_, i) => [`t/x${i}.test.js`, "one.txt+two.txt"])), "suite.mjs": pair }, { a: write("a.txt", "a"), c: fixed("one.txt"), d: fixed("two.txt") });
  const h = r.boot();
  await together(h, [task("a"), task("c", [], ["one.txt", "one.txt.ok"]), task("d", [], ["two.txt", "two.txt.ok"])]);
  const [first] = blamed(h.store);
  // Whichever rode later is the one sent back.
  assert.deepEqual([first.how, first.guilty.length, [...first.guilty, ...first.beside].sort(), first.files], ["together", 1, ["s/c", "s/d"], 7]);
  assert.deepEqual(states(h.store), { a: "landed", c: "landed", d: "landed" });
});

test("a clash of three among many changes is narrowed down in a few tries, and nothing is tried twice", async (t) => {
  const three = MANY.replace("existsSync(bad)", 'bad.split("+").every((b) => existsSync(b))'), more = [..."abcdefghi"];
  const r = manyRig(t, { ...Object.fromEntries([...Array(7)].map((_, i) => [`t/x${i}.test.js`, "one.txt+two.txt+six.txt"])), "suite.mjs": three }, { ...Object.fromEntries(more.map((k) => [k, write(`${k}.txt`, k)])), x: fixed("one.txt"), y: fixed("two.txt"), z: fixed("six.txt") });
  const h = r.boot();
  await together(h, [...more.slice(0, 3).map((k) => task(k)), task("x", [], ["one.txt", "one.txt.ok"]), ...more.slice(3, 6).map((k) => task(k)), task("y", [], ["two.txt", "two.txt.ok"]), ...more.slice(6).map((k) => task(k)), task("z", [], ["six.txt", "six.txt.ok"])]);
  const [first] = blamed(h.store);
  assert.deepEqual([first.how, first.guilty.length, [...first.guilty, ...first.beside].sort()], ["together", 1, ["s/x", "s/y", "s/z"]]);
  // Each of the 12 alone, and then few: one after another it took 12 and 11 more.
  assert.ok(first.runs <= 12 + 16, `${first.runs} tries`);
  assert.equal(h.store.one("select count(*) n from cars where state = 'landed'")!.n, 12);
});

/** A check that is red on the whole batch only, once for each letter of `times`, in the test file of that name, and says so as Vitest does. */
const SLOW = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const [log, times, ...all] = process.argv.slice(2), here = all.every((f) => existsSync(f));
appendFileSync(log, (here ? "all" : "some") + "\\n");
const n = readFileSync(log, "utf8").split("\\n").filter((l) => l === "all").length, red = here && n <= times.length;
console.log(red ? " FAIL  t/" + times[n - 1] + ".test.js > it is quick enough\\n Test Files  1 failed (1)\\n      Tests  1 failed (1)" : "ok");
process.exit(red ? 1 : 0);`;
/** Four changes that ride together past a check that fails as `times` says and never again. */
const slowBatch = async (t: TestContext, times: string) => {
  const keys = ["a", "b", "c", "d"], r = rig(t, (dir) => ({ landChecks: [`node slow.mjs ${join(dir, "ran")} ${times} ${keys.map((k) => `${k}.txt`).join(" ")}`] }), { "slow.mjs": SLOW }, Object.fromEntries(keys.map((k) => [k, write(`${k}.txt`, k)])));
  const h = r.boot();
  await together(h, keys.map((k) => task(k)));
  return { h, whole: ranIn(r.dir).filter((l) => l === "all").length };
};

test("a failure that does not come back sends nobody back: the whole group is run again before a clash is looked for", async (t) => {
  const { h, whole } = await slowBatch(t, "ss");
  assert.deepEqual(blamed(h.store), []);
  assert.deepEqual([states(h.store), [..."abcd"].map((k) => h.turns.get(k))], [{ a: "landed", b: "landed", c: "landed", d: "landed" }, [1, 1, 1, 1]]);
  assert.deepEqual(h.store.all("select state from batches").map((b) => b.state), ["done"], "the same batch goes on");
  assert.equal(whole, 3, "red in the batch, red when run again, green before the search for a clash");
});

test("a group that is about to be sent back is run once more, and sends nobody back when it passes", async (t) => {
  const { h, whole } = await slowBatch(t, "sss");
  assert.deepEqual(blamed(h.store), []);
  assert.deepEqual([states(h.store), whole], [{ a: "landed", b: "landed", c: "landed", d: "landed" }, 4]);
});

test("a batch that fails each time in another test sends nobody back, and is searched anew", async (t) => {
  const { h, whole } = await slowBatch(t, "xyz");
  assert.deepEqual([blamed(h.store), count(h.store, "batch.trouble"), whole], [[], 1, 4]);
  const notes = h.store.all("select json_extract(data, '$.note') note from events where type = 'batch.moved'").map((e) => e.note);
  assert.ok(notes.some((n) => /^red: node slow\.mjs .* \(t\/x\.test\.js\)$/.test(n)), `the failed test is named: ${notes.join(" | ")}`);
  assert.deepEqual(states(h.store), { a: "landed", b: "landed", c: "landed", d: "landed" });
});

test("a clash is sent back with the words of the run that was made to prove it", async (t) => {
  const says = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const red = existsSync("x1.txt") && existsSync("y1.txt");
if (red) appendFileSync(process.argv[2], (existsSync("a.txt") ? "whole" : "pair") + "\\n"), console.log("red run " + readFileSync(process.argv[2], "utf8").trim().split("\\n").length + " of the clash");
process.exit(red ? 1 : 0);`;
  const half = (key: string): Act => (cwd, turn) => (turn === 1 ? put(cwd, `${key}1.txt`, "1") : (rmSync(join(cwd, `${key}1.txt`)), put(cwd, `${key}2.txt`, "1")));
  const r = rig(t, (dir) => ({ landChecks: [`node says.mjs ${join(dir, "ran")}`] }), { "says.mjs": says }, { a: write("a.txt", "a"), x: half("x"), y: half("y") });
  const h = r.boot(), prompts: string[] = [], send = h.engine.sendBack.bind(h.engine);
  h.engine.sendBack = (task, why, ...more) => (prompts.push(why), send(task, why, ...more));
  await together(h, [task("a"), task("x", [], ["x1.txt", "x2.txt"]), task("y", [], ["y1.txt", "y2.txt"])]);
  assert.equal(blamed(h.store)[0].how, "together");
  const ran = ranIn(r.dir);
  assert.equal(ran.at(-1), "pair", "the last red run is of the very group that is named");
  assert.match(prompts[0], new RegExp(`red run ${ran.length} of the clash`));
  assert.deepEqual(new Set(Object.values(states(h.store))), new Set(["landed"]));
});

test("a failed file that passes in the end lets nothing through while its whole suite is still red", async (t) => {
  // By itself the file fails once and then passes. Beside the others it fails for as long as both changes are there.
  const suite = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const one = process.argv[3], both = existsSync("x1.txt") && existsSync("y1.txt");
appendFileSync(process.argv[2], (one ? "one" : "all") + (both ? " both" : "") + "\\n");
const red = both && (!one || readFileSync(process.argv[2], "utf8").split("\\n").filter((l) => l === "one both").length <= 1);
if (red) console.log(" FAIL  t/pair.test.js > it holds");
console.log(red ? " Test Files  1 failed (1)\\n      Tests  1 failed (1)" : " Test Files  1 passed (1)\\n      Tests  1 passed (1)");
process.exit(red ? 1 : 0);`;
  const half = (key: string): Act => (cwd, turn) => (turn === 1 ? put(cwd, `${key}1.txt`, "1") : (rmSync(join(cwd, `${key}1.txt`)), put(cwd, `${key}2.txt`, "1")));
  const r = rig(t, (dir) => ({ landChecks: [`node suite.mjs ${join(dir, "ran")}`], reruns: [{ check: "node suite.mjs", run: `node suite.mjs ${join(dir, "ran")} FILE`, wrappers: [] }] }),
    { "suite.mjs": suite, "t/pair.test.js": "" }, { a: write("a.txt", "a"), x: half("x"), y: half("y") });
  const h = r.boot();
  await together(h, [task("a"), task("x", [], ["x1.txt", "x2.txt"]), task("y", [], ["y1.txt", "y2.txt"])]);
  const [found] = blamed(h.store);
  assert.deepEqual([found.how, [...found.guilty, ...found.beside].sort()], ["together", ["s/x", "s/y"]]);
  assert.ok(r.main("x1.txt") === null || r.main("y1.txt") === null, "the clash never reached main");
  assert.deepEqual(new Set(Object.values(states(h.store))), new Set(["landed"]));
});

test("a quick step that fails beside many failed files is looked for in the same search", async (t) => {
  const suite = MANY.replace('if (!one) console.log("FAIL    a  exit 1 in 1ms");', 'const step = !one && existsSync("slip.txt"); if (step) console.log("  FAIL    quick-step  exit 1 in 1.0s");').replace("process.exit(red.length ? 1 : 0)", "process.exit(red.length || step ? 1 : 0)");
  const r = rig(t, (dir) => ({
    landChecks: [`node suite.mjs ${join(dir, "ran")}`], tests: [{ under: "t/", run: `node suite.mjs ${join(dir, "ran")} FILE` }],
    reruns: [{ check: `node suite.mjs ${join(dir, "ran")}`, run: "node one.cjs FILE", steps: { "quick-step": "step.cjs" } }],
  }), { "suite.mjs": suite, "step.cjs": `process.exit(require("fs").existsSync("slip.txt") ? 1 : 0)`, ...Object.fromEntries([...Array(7)].map((_, i) => [`t/x${i}.test.js`, "bad.txt"])) }, { a: write("a.txt", "a"), c: fixed("bad.txt"), d: fixed("slip.txt") });
  const h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "bad.txt.ok"]), task("d", [], ["slip.txt", "slip.txt.ok"])]);
  assert.deepEqual(blamed(h.store).map((b) => [...b.guilty].sort()), [["s/c", "s/d"]], "both in one search");
  assert.deepEqual(states(h.store), { a: "landed", c: "landed", d: "landed" });
});

test("many files that fail only beside each other let nothing through: the whole suite has the last word", async (t) => {
  const r = manyRig(t, Object.fromEntries([...Array(7)].map((_, i) => [`t/x${i}.test.js`, "bad.txt beside"])), { a: write("a.txt", "a"), c: fixed("bad.txt") });
  const h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "bad.txt.ok"])]);
  assert.deepEqual([blamed(h.store)[0].guilty, blamed(h.store)[0].files], [["s/c"], undefined]);
  assert.deepEqual([states(h.store), r.main("bad.txt")], [{ a: "landed", c: "landed" }, null]);
});

test("many failures main already has blame nobody, and a new one beside them is still found", async (t) => {
  const old = Object.fromEntries([...Array(6)].map((_, i) => [`t/o${i}.test.js`, "old.txt"]));
  const r = manyRig(t, { ...old, "old.txt": "1", "t/n.test.js": "bad.txt" }, { a: write("a.txt", "a"), c: fixed("bad.txt") });
  const h = r.boot();
  await together(h, [task("a"), task("c", [], ["bad.txt", "bad.txt.ok"])]);
  assert.deepEqual(blamed(h.store)[0].guilty, ["s/c"]);
  assert.equal(r.main("bad.txt"), null);
});

// ---- What is looked at while changes wait ----

const count = (s: Store, type: string): number => s.one("select count(*) n from events where type = ?", type)!.n;
/** A second machine that really runs each command on the commit it is given. */
const second = (ran: string[]) => (repo: Repo): Place[] => [{
  name: "second", takes: (command) => command === NO_BAD, enter: async () => () => {}, setUp: async () => null,
  run: async (command, _path, sha, signal) => {
    ran.push(command);
    const path = await repo.at(`second-${ran.length}`, sha), [, program, code] = /^(\S+) -e "(.*)"$/.exec(command)!;
    try {
      return await run(program, ["-e", code], { cwd: path, signal });
    } finally {
      await repo.drop(path);
    }
  },
}];

test("what builds on a change that no longer fits keeps its place, and its agent is not asked again", async (t) => {
  const r = rig(t, () => ({}), { "a.txt": "one\n" }, {
    a: (cwd, turn) => put(cwd, "a.txt", turn === 1 ? "two\n" : "peer and two\n"),
    b: write("b.txt", "b"), c: write("c.txt", "c"),
  });
  const h = r.boot();
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c")]);
  await h.runner.untilIdle();
  // The line was looked at before this landed, so the batch is what finds it.
  r.land("a peer lands first", { "a.txt": "peer\n" });
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("b.txt"), r.main("c.txt")], ["peer and two", "b", "c"]);
  assert.deepEqual([h.turns.get("a"), h.turns.get("b"), h.turns.get("c"), count(h.store, "car.ejected")], [2, 1, 1, 1]);
});

test("a change that clashes with one ahead of it in line is sent back while it waits, with that work in its worktree, and both land together", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "one\n" }, {
    a: write("x.txt", "A\n"),
    "q/b": (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "x.txt", "B\n");
      assert.match(prompt, /It clashes with s\/a, which lands before it: these files conflict: x\.txt/);
      assert.match(readFileSync(join(cwd, "x.txt"), "utf8"), /<<<<<<<[\s\S]*A[\s\S]*B/);
      put(cwd, "x.txt", "A and B\n");
    },
    c: write("c.txt", "c"),
  });
  const h = r.boot();
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a", [], ["x.txt"]), task("c")]);
  await h.runner.untilIdle();
  h.engine.createSwarm("q", "g", [task("b", [], ["x.txt"])]);
  await h.runner.untilIdle();
  // All of it before anything was put in a batch.
  assert.deepEqual([h.turns.get("q/b"), count(h.store, "line.clashed"), count(h.store, "batch.started")], [2, 1, 0]);
  assert.deepEqual(h.store.all("select task, needs from deps").map((d) => [d.task, d.needs]), [["q/b", "s/a"]]);
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("x.txt"), r.main("c.txt"), h.turns.get("a"), count(h.store, "car.ejected"), count(h.store, "batch.started")], ["A and B", "c", 1, 0, 1]);
});

test("a change made to follow another in the line does not wait for one that was taken out of it", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "one\n" }, { a: write("x.txt", "A\n"), "q/b": (cwd, turn) => put(cwd, "x.txt", ["B\n", "A and B\n", "B again\n"][turn - 1]) });
  const h = r.boot();
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a", [], ["x.txt"])]);
  await h.runner.untilIdle();
  h.engine.createSwarm("q", "g", [task("b", [], ["x.txt"])]);
  await h.runner.untilIdle();
  h.queue.remove("s/a");
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("q/b"), r.main("x.txt"), h.store.all("select * from deps").length], [3, "B again", 0]);
});

/** b clashes with a, keeps a's version and says it has nothing of its own left. c is built on b. */
const givesWay = async (t: TestContext, config: (dir: string) => object = () => ({})) => {
  const r = rig(t, config, { "x.txt": "one\n" }, {
    a: write("x.txt", "A\n"),
    "q/b": (cwd, turn) => { if (turn > 1) h.store.set("already.q/b#1", "a has it"); put(cwd, "x.txt", turn === 1 ? "B\n" : "A\n"); },
    "q/c": write("c.txt", "c"),
  });
  const h = r.boot();
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a", [], ["x.txt"])]);
  await h.runner.untilIdle();
  h.engine.createSwarm("q", "g", [task("b", [], ["x.txt"]), task("c", ["b"])]);
  await h.runner.untilIdle();
  const live = (): string[] => h.store.all("select ref from events where type = 'car.live' order by seq").map((e) => e.ref);
  const car = (id: string): string => h.store.one("select state from cars where task = ?", id)!.state;
  return { r, h, live, car };
};

test("a change with nothing of its own left leaves the line, and is live only once the work it gave way to is", async (t) => {
  const { r, h, live, car } = await givesWay(t);
  assert.deepEqual([h.turns.get("q/b"), count(h.store, "line.clashed"), car("q/b"), live()], [2, 1, "removed", []]);
  // What is built on it waits for the work it gave way to, and not for a change that never lands.
  assert.match(h.queue.explain("q/c"), /paused/);
  assert.throws(() => h.queue.requeue("q/b"), /nothing of its own/);
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("x.txt"), r.main("c.txt"), h.turns.get("q/b"), live().sort()], ["A", "c", 2, ["q/b", "q/c", "s/a"]]);
  assert.deepEqual([count(h.store, "batch.started"), h.queue.attention()], [1, []]);
});

test("work a change gave way to that is taken out of the line is put in front of someone, and never told as live", async (t) => {
  const { r, h, live } = await givesWay(t);
  h.queue.remove("s/a");
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("q/b"), live().includes("q/b")], [2, false]);
  assert.match(h.queue.attention().find((a) => a.ref === "q/b")!.what, /s\/a/);
  h.queue.requeue("s/a");
  await h.runner.untilIdle();
  assert.deepEqual([r.main("x.txt"), live().includes("q/b"), h.queue.attention()], ["A", true, []]);
});

test("a live change that is sent back and needs nothing more is still live, and can still be undone", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "one\n" }, { a: (cwd, turn) => { if (turn > 1) h.store.set("already.s/a#1", "it is right as it is"); put(cwd, "a.txt", "a"); }, b: write("b.txt", "b") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  await h.runner.untilIdle();
  const was = h.store.one("select batch, landed from cars where task = 's/a'"), batches = count(h.store, "batch.started");
  h.queue.sendBack("s/a", "look again");
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("a"), h.store.one("select batch, landed from cars where task = 's/a' and state = 'landed'"), count(h.store, "batch.started")], [2, was, batches]);
  assert.deepEqual((await h.queue.undoLook("s/a")).also, ["s/b"]);
});

test("the changes' own checks run side by side and beside the suites, at most three at once, and a red one still stops the batch", async (t) => {
  // In a batch each waits up to ten seconds until three have begun, so three are seen at once only when three go side by side.
  const own = (dir: string, me: string): string => `node -e "const fs=require('fs'),at='${dir}/at',log=(c)=>fs.appendFileSync(at,c),begun=()=>fs.readFileSync(at,'utf8').split('+').length-1,end=Date.now()+10000,done=()=>{log('-');process.exit(fs.existsSync('bad.txt')?1:0)};if(/s--[a-e]$/.test(process.cwd()))process.exit(0);log('+');const look=()=>begun()>=3||Date.now()>end?setTimeout(done,200):setTimeout(look,20);look()" ${me}`;
  let at = "";
  const r = rig(t, (dir) => (at = dir, { landChecks: [NO_BAD.replace("bad.txt", "never.txt")] }), { "x.txt": "0" }, {
    ...Object.fromEntries(["a", "b", "c", "d"].map((k) => [k, write(`${k}.txt`, k)])),
    e: (cwd, turn) => (turn === 1 ? put(cwd, "bad.txt", "bad") : (rmSync(join(cwd, "bad.txt")), put(cwd, "good.txt", "ok"))),
  });
  const h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", ["a", "b", "c", "d", "e"].map((k) => task(k, [], k === "e" ? ["bad.txt", "good.txt"] : [`${k}.txt`], [own(at, k)])));
  await h.runner.untilIdle();
  writeFileSync(join(at, "at"), "");
  h.queue.resume();
  await h.runner.untilIdle();
  let now = 0, most = 0;
  for (const c of readFileSync(join(at, "at"), "utf8")) (now += c === "+" ? 1 : -1, most = Math.max(most, now));
  assert.deepEqual([most, r.main("a.txt"), r.main("bad.txt"), r.main("good.txt"), h.turns.get("e")], [3, "a", null, "ok", 2]);
});

test("a change that breaks a quick test is sent back while it waits, by a second machine, and the batch still runs its own", async (t) => {
  const r = rig(t, () => ({ landChecks: [NO_BAD], early: [{ run: NO_BAD }] }), { "x.txt": "0" }, {
    a: write("a.txt", "a"), b: write("b.txt", "b"),
    c: (cwd, turn, prompt) => {
      if (turn === 1) return put(cwd, "bad.txt", "bad");
      assert.match(prompt, /A quick test of it on what lands before it is red/);
      rmSync(join(cwd, "bad.txt"));
      put(cwd, "good.txt", "ok");
    },
  });
  const ran: string[] = [], h = r.boot(undefined, undefined, undefined, second(ran));
  h.queue.pause("wait");
  h.engine.createSwarm("s", "g", [task("a"), task("c", [], ["bad.txt", "good.txt"]), task("b", ["c"])]);
  await h.runner.untilIdle();
  assert.deepEqual([h.turns.get("a"), h.turns.get("b"), h.turns.get("c"), count(h.store, "batch.started"), count(h.store, "line.trouble")], [1, 1, 2, 0, 0]);
  const before = ran.length;
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([r.main("bad.txt"), r.main("good.txt"), blamed(h.store).length], [null, "ok", 0]);
  // What the second machine said is never taken for the batch's own check.
  assert.equal(ran.length, before);
  assert.ok(h.store.one("select 1 from results where command = ? and ok = 1", NO_BAD));
});

test("a quick test that main fails already sends nobody back, and with no second machine none is run at all", async (t) => {
  for (const far of [true, false]) {
    const r = rig(t, () => ({ early: [{ run: NO_BAD }] }), { "bad.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b") });
    const ran: string[] = [], h = r.boot(undefined, undefined, undefined, far ? second(ran) : undefined);
    await together(h, [task("a"), task("b")]);
    assert.deepEqual([h.turns.get("a"), h.turns.get("b"), count(h.store, "car.ejected"), r.main("a.txt"), ran.length > 0], [1, 1, 0, "a", far]);
  }
});

const REVERTED = (git: (...args: string[]) => string): string[] => git("ls-tree", "--name-only", "main").split("\n");

test("one live change is undone with what is built on it, the rest stays live, and a batch being tested starts over", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [{ name: "site", run: says(dir, "site"), paths: ["**"] }], landChecks: [{ run: "node -e 0", paths: ["**"] }] }), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c"), d: write("d.txt", "d") });
  const h = r.boot(), git = (...args: string[]) => execFileSync("git", args, { cwd: join(r.dir, "origin.git"), encoding: "utf8" }).trim();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c")]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual(REVERTED(git), ["a.txt", "b.txt", "c.txt", "x.txt"]);
  assert.deepEqual(await h.queue.undoLook("s/a"), { also: ["s/b"], fits: true, database: false, later: [] });
  await assert.rejects(h.queue.undo("s/a", " ", "leave"), /what is wrong/);
  h.queue.pause("hold the line");
  await h.queue.undo("s/a", "It shows the wrong total", "leave");
  await h.runner.untilIdle();
  assert.deepEqual(REVERTED(git), ["c.txt", "x.txt"], "also while the queue is paused");
  assert.deepEqual(states(h.store), { a: "reverted", b: "reverted", c: "landed" });
  assert.equal(read(r.dir), "site site");
  assert.match(h.store.one("select note from batches order by id desc limit 1")!.note, /tests passed after the undo/);
  const batch = h.store.one("select * from batches where id = 1")!, last = h.store.one("select max(id) id from batches")!.id;
  assert.throws(() => h.queue.rollBack(last, "put it back"), /is an undo/);
  h.queue.rollBack(1, "all of it");
  await h.runner.untilIdle();
  assert.deepEqual(REVERTED(git), ["x.txt"], `a later rollback of batch ${batch.id} knows what is gone already`);
});

test("an undone change goes back to its builder and lands again, and changes in a batch that was stopped for it keep their places", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: (cwd, turn) => put(cwd, "a.txt", `a${turn}`), b: write("b.txt", "b") });
  const h = r.boot();
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  h.queue.pause("gather");
  h.engine.addTasks("s", [task("b")]);
  await h.runner.untilIdle();
  h.queue.resume();
  assert.equal(h.store.one("select state from cars where task = 's/b'")!.state, "batched");
  await h.queue.undo("s/a", "Say it better", "fix");
  assert.equal(h.store.one("select state from cars where task = 's/b'")!.state, "queued");
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store), r.main("a.txt"), r.main("b.txt"), h.turns.get("a")], [{ a: "landed", b: "landed" }, "a2", "b", 2]);
});

test("a change that later work was built over, or that changed the database, is not taken out: its undo is asked for", async (t) => {
  const r = rig(t, () => ({ asks: { script: "ask.sh", classes: {}, migrations: ["db/**"], mirrors: [] } }), { "x.txt": "0", "ask.sh": "exit 0\n" }, { a: write("x.txt", "1"), b: write("x.txt", "2"), c: write("db/1.sql", "create table t (id)") });
  const h = r.boot(), asked: string[] = [], event = h.store.event;
  h.store.event = (type, ref, data) => (type === "undo.asked" && asked.push(`${ref} ${(data as any).database}`), event(type, ref, data));
  h.engine.createSwarm("s", "g", [task("a", [], ["x.txt"])]);
  await h.runner.untilIdle();
  h.engine.createSwarm("s2", "g", [{ ...task("b", [], ["x.txt"]) }]);
  await h.runner.untilIdle();
  const before = r.main("x.txt");
  assert.deepEqual(await h.queue.undoLook("s/a"), { also: [], fits: false, database: false, later: ["s2/b"] });
  await h.queue.undo("s/a", "No longer wanted", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([asked, r.main("x.txt"), states(h.store).a], [["s/a false"], before, "landed"]);
  h.engine.createSwarm("s3", "g", [task("c", [], ["db/**"])]);
  await h.runner.untilIdle();
  assert.deepEqual(await h.queue.undoLook("s3/c"), { also: [], fits: false, database: true, later: [] }, "the database stays as it is when code is undone");
});

test("an undo takes out what landed on the change since it was asked for, and one that failed goes on when the queue is resumed", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") });
  const h = r.boot(), git = (...args: string[]) => execFileSync("git", args, { cwd: join(r.dir, "origin.git"), encoding: "utf8" }).trim();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c")]);
  await h.runner.untilIdle();
  // Asked for while the batch with b was on its way out: only a was live then.
  h.store.set("undos", JSON.stringify([{ task: "s/a", out: ["s/a"], why: "wrong", after: "leave" }]));
  const take = h.repo.takeOut.bind(h.repo);
  h.repo.takeOut = async () => { throw new Error("the disk is full"); };
  h.store.tx(() => h.queue.next());
  await h.runner.untilIdle();
  assert.deepEqual([h.queue.paused !== null, states(h.store).a], [true, "landed"]);
  h.repo.takeOut = take;
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store), REVERTED(git), h.queue.paused], [{ a: "reverted", b: "reverted", c: "landed" }, ["c.txt", "x.txt"], null]);
});

test("tests that fail or never finish after an undo are told, and not taken for a pass", async (t) => {
  for (const [without, said] of [["process.exit(1)", /needs\.cjs/], ["setTimeout(() => {}, 60_000)", /never finished/]] as const) {
    const r = rig(t, () => ({ landChecks: [{ run: "node needs.cjs", paths: ["**"] }], checkMinutes: 0.03 }), { "needs.cjs": `if (!require("fs").existsSync("a.txt")) ${without};` }, { a: write("a.txt", "a") });
    const h = r.boot(), told: string[] = [], event = h.store.event;
    h.store.event = (type, ref, data) => (type === "undo.red" && told.push((data as any).why), event(type, ref, data));
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    assert.equal(r.main("a.txt"), "a");
    await h.queue.undo("s/a", "wrong", "leave");
    await h.runner.untilIdle();
    assert.equal(r.main("a.txt"), null);
    assert.match(told.join(), said);
    assert.equal(h.asked.at(-1)!.landing, true, "an undo is live and untested, so its tests give way to none");
    assert.equal(JSON.parse(h.store.one("select data from events where type = 'batch.proved' order by seq desc limit 1")!.data).ok, false);
  }
});
