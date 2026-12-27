import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { run, scratch, SCRATCH } from "../src/exec.ts";
import { about, guidesFor } from "../src/guides.ts";
import { Handoffs, isFull, isHandoff } from "../src/handoff.ts";
import { Processes } from "../src/processes.ts";
import type { Project } from "../src/project.ts";
import { Store } from "../src/store.ts";

const folder = (t: TestContext): string => {
  const dir = mkdtempSync(join(tmpdir(), "sessions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const alive = (pid: number): boolean => { try { return (process.kill(pid, 0), true); } catch { return false; } };
const until = async (what: () => boolean, ms = 8000): Promise<void> => {
  for (const from = Date.now(); !what(); await new Promise((r) => setTimeout(r, 40))) if (Date.now() - from > ms) throw new Error("it did not happen in time");
};
// Starts a child in a group of its own, as an agent's shell does, says both numbers, and waits.
const PARENT = (file: string) => `const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); require("fs").writeFileSync(${JSON.stringify(file)}, String(c.pid)); setInterval(() => {}, 1000);`;

test("a session is listed with what it uses, and closing it takes everything it started", async (t) => {
  const file = join(folder(t), "pid"), all = new Processes();
  const child = all.start(process.execPath, ["-e", PARENT(file)], { stdio: "ignore" }, { what: "Building: A", ref: "s/a#1", model: "sonnet" });
  await until(() => existsSync(file) && readFileSync(file, "utf8") !== "");
  const under = Number(readFileSync(file, "utf8"));
  await all.measure();
  all.context("s/a#1", 1234);
  const [seen] = all.list();
  assert.deepEqual([seen.what, seen.ref, seen.pid, seen.context], ["Building: A", "s/a#1", child.pid, 1234]);
  assert.ok(seen.memory > 40e6, "two Node programs take more than 40 MB");
  assert.equal(await all.close(child.pid!), true);
  await until(() => !alive(child.pid!) && !alive(under));
  assert.deepEqual(all.list(), []);
  assert.equal(await all.close(child.pid!), false);
});

test("a session that will not end when asked is made to", async (t) => {
  const file = join(folder(t), "up"), all = new Processes();
  const child = all.start(process.execPath, ["-e", `process.on("SIGTERM", () => {}); require("fs").writeFileSync(${JSON.stringify(file)}, "up"); setInterval(() => {}, 1000)`], { stdio: "ignore" }, { what: "x", ref: "x" });
  await until(() => existsSync(file));
  await all.close(child.pid!);
  await until(() => !alive(child.pid!));
});

test("a session that ends by itself leaves nothing it started behind", async (t) => {
  const file = join(folder(t), "pid"), all = new Processes();
  const child = all.start(process.execPath, ["-e", PARENT(file)], { stdio: "ignore" }, { what: "x", ref: "x" });
  await until(() => existsSync(file) && readFileSync(file, "utf8") !== "");
  await all.measure();
  child.kill("SIGKILL");
  await until(() => !alive(Number(readFileSync(file, "utf8"))));
});

test("what a crash left running is closed at the next start, and a number used again by another program is not", async (t) => {
  const store = new Store(join(folder(t), "h.db"), Date.now), all = new Processes();
  all.keepIn(store);
  const child = all.start(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }, { what: "Reviewer: general", ref: "s/a#1:general" });
  await until(() => store.one("select started from processes where pid = ?", child.pid!)?.started !== "");
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => other.kill("SIGKILL"));
  store.run("insert into processes (pid, started, about) values (?, 'Mon Jan  1 00:00:00 2001', '{}')", other.pid!);
  // The next start knows only what was written down.
  assert.deepEqual(await new Processes().leftovers(store), [{ what: "Reviewer: general", ref: "s/a#1:general" }]);
  await until(() => !alive(child.pid!));
  assert.equal(alive(other.pid!), true);
  assert.equal(store.one("select count(*) n from processes")!.n, 0);
});

test("a test server that made a group of its own and lost its parent is closed at the next start, and nothing else is", async (t) => {
  const trees = realpathSync(folder(t)), own = join(trees, "batch-1"), store = new Store(":memory:", Date.now);
  symlinkSync(process.execPath, own);
  const orphan = (program: string): number => Number(execFileSync(process.execPath, ["-e", `const c = require("child_process").spawn(${JSON.stringify(program)}, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); c.unref(); console.log(c.pid)`], { encoding: "utf8" }));
  const left = orphan(own), other = orphan(process.execPath);
  t.after(() => { try { process.kill(other, "SIGKILL"); } catch { /* it is gone */ } });
  await new Processes().leftovers(store, trees);
  await until(() => !alive(left));
  assert.equal(alive(other), true);
});

test("a test server of the shared packages is closed at the next start only when its parent is gone and a check of Hamlet's own started it", async (t) => {
  const packages = realpathSync(folder(t)), bin = join(packages, "api-1/node_modules/workerd/bin"), store = new Store(":memory:", Date.now), mine = scratch(), wait = "setInterval(() => {}, 1000)";
  mkdirSync(bin, { recursive: true });
  const workerd = join(bin, "workerd"), other = join(bin, "wrangler"), elsewhere = join(folder(t), "workerd");
  for (const at of [workerd, other, elsewhere]) symlinkSync(process.execPath, at);
  const pids: number[] = [];
  t.after(() => (mine.drop(), pids.filter(alive).forEach((p) => process.kill(p, "SIGKILL"))));
  const orphan = (program: string, temp: string): number => {
    const pid = Number(execFileSync(process.execPath, ["-e", `const c = require("child_process").spawn(${JSON.stringify(program)}, ["-e", ${JSON.stringify(wait)}], { detached: true, stdio: "ignore" }); c.unref(); console.log(c.pid)`], { encoding: "utf8", env: { ...process.env, TMPDIR: temp } }));
    return (pids.push(pid), pid);
  };
  const left = orphan(workerd, mine.path);
  const kept = { "one an agent, a preview or the owner started": orphan(workerd, tmpdir()), "another program": orphan(other, mine.path), "one from another folder": orphan(elsewhere, mine.path) };
  const held = spawn(workerd, ["-e", wait], { stdio: "ignore", env: { ...process.env, TMPDIR: mine.path } });
  pids.push(held.pid!);
  assert.deepEqual(await new Processes().leftovers(store, undefined, { packages, temp: SCRATCH }), [{ what: `Test server ${left} of a check that is gone`, ref: "service" }]);
  await until(() => !alive(left));
  for (const [what, pid] of Object.entries({ ...kept, "one whose parent is there": held.pid! })) assert.equal(alive(pid), true, what);
  assert.deepEqual(await new Processes().leftovers(store, undefined, { packages, temp: SCRATCH }), [], "and the next start finds nothing more");
});

test("a run's temp folder is one Spotlight skips, short enough for a socket, and gone when the run ends", async () => {
  const temp = scratch();
  assert.match(SCRATCH, /\.noindex$/);
  assert.ok(temp.path.length < 45, temp.path);
  await run(process.execPath, ["-e", "require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'left'), 'x')"], { cwd: tmpdir(), env: { ...process.env as Record<string, string>, TMPDIR: temp.path } });
  assert.equal(existsSync(join(temp.path, "left")), true);
  temp.drop();
  assert.equal(existsSync(temp.path), false);
});

test("rules go to an agent whole, skills by name and purpose, and a missing one is said", (t) => {
  const tree = folder(t);
  mkdirSync(join(tree, "skills/look"), { recursive: true });
  writeFileSync(join(tree, "RULES.md"), "Never mutate.");
  writeFileSync(join(tree, "skills/look/SKILL.md"), "---\nname: look\ndescription: >-\n  Look at a screen\n  before you ship it.\nother: x\n---\nBody that is not sent.");
  assert.deepEqual(about(readFileSync(join(tree, "skills/look/SKILL.md"), "utf8")), { name: "look", what: "Look at a screen before you ship it." });
  const said = guidesFor({ guides: { rules: ["RULES.md", "GONE.md"], skills: ["skills/look", "skills/none"] } } as unknown as Project, tree);
  assert.match(said, /Never mutate\.[\s\S]*GONE\.md\n\nThis rule file is missing[\s\S]*- look: Look at a screen before you ship it\. Open skills\/look\/SKILL\.md\.\n- skills\/none is missing/);
  assert.doesNotMatch(said, /Body that is not sent/);
  assert.equal(guidesFor({ guides: { rules: [], skills: [] } } as unknown as Project, tree), "");
});

test("a session hands over at its model's number, or sooner when the model holds less", () => {
  const store = new Store(":memory:", () => 5), h = new Handoffs(store, { handoffAt: { default: 300_000, small: 50_000 } } as unknown as Project);
  assert.deepEqual([h.limit("opus"), h.limit("small")], [150_000, 50_000]);
  h.holds("opus", 1_000_000);
  assert.equal(h.limit("opus"), 300_000);
  store.run("insert into sessions (attempt, session) values ('s/a#1@main', 'abc')");
  store.run("insert into messages (swarm, sender, recipient, kind, body) values ('s', 's/b', 's/a', 'contract', 'sum(a, b)')");
  store.event("checks.ended", "s/a#1", { ok: false, failures: ["$ npm test\nred"] });
  h.end("claude", "s/a#1", "HANDOFF: the page is done, the test is left", 310_000);
  assert.deepEqual([h.part("s/a#1"), h.note("s/a#1"), store.one("select count(*) n from sessions")!.n], [1, "the page is done, the test is left", 0]);
  const said = h.carried("s/a", "s/a#1", [{ path: "a.ts", added: 2, removed: 1, patch: "+two" }]);
  for (const part of [/the test is left/, /a\.ts: 2 added, 1 removed/, /\+two/, /npm test\nred/, /contract\]\nsum\(a, b\)/]) assert.match(said, part);
  assert.deepEqual(["HANDOFF\n- done", "**HANDOFF**: x", "I made the handoff page"].map(isHandoff), [true, true, false]);
  assert.deepEqual([isFull("API Error: prompt is too long: 210000 tokens"), isFull("test failed")], [true, false]);
});
