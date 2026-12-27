import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { NoVerdict, type Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { ONCE_MS } from "../src/pause.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { rig, task, write } from "./queue-rig.ts";

const MINUTE = 60_000, project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project;
function hamlet(at = ":memory:") {
  const time = { now: new Date(2026, 11, 27, 9, 0).getTime() }, store = new Store(at, () => time.now), engine = new Engine(store, RULES);
  const queue = new Queue(engine, { project } as unknown as Repo, {} as Checks), tools = makeTools(engine, queue, project, {} as Plans, {} as Learning);
  return { time, store, queue, call: (name: string, args: object = {}, by: "owner" | "orchestrator" = "orchestrator") => callTool(tools, name, args, by) };
}
type Hamlet = ReturnType<typeof hamlet>;
const CUT = `"npm test" did not finish: killed`;
/** Landing stops by itself, by the queue's own way of giving up on a batch. */
function fails(h: Hamlet, state: string, why: string, cut = why.startsWith('"npm test" did not finish')): void {
  h.store.tx(() => {
    const id = h.store.one("insert into batches (cars, state, tries, base, head) values ('[]', ?, 2, 'b', 'h') returning id", state)!.id;
    (h.queue as any).trouble(h.store.one("select * from batches where id = ?", id), state, why, cut);
  });
}

test("a pause with minutes ends by itself, and not before", () => {
  const h = hamlet();
  assert.match(String(h.call("pause_queue", { why: "a big deploy", minutes: 30 })), /goes on by itself Sun 9:30/);
  assert.match(h.queue.paused!, /a big deploy.*ends by itself Sun 9:30/);
  h.time.now += 30 * MINUTE - 1;
  assert.deepEqual([h.queue.endPause(), h.queue.paused === null], [false, false]);
  h.time.now += 1;
  assert.deepEqual([h.queue.endPause(), h.queue.paused, h.queue.endPause()], [true, null, false]);
});

test("a pause with no minutes never ends by itself", () => {
  const h = hamlet();
  h.call("pause_queue", { why: "wait" });
  h.time.now += 1000 * 3_600_000;
  assert.deepEqual([h.queue.endPause(), h.queue.paused], [false, "wait"]);
});

test("a pause that ran out while Hamlet was down ends at its next start", (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "pause-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = hamlet(join(dir, "h.db"));
  before.call("pause_queue", { why: "a big deploy", minutes: 30 });
  before.store.close();
  const after = hamlet(join(dir, "h.db"));
  assert.deepEqual([after.queue.endPause(), after.queue.paused === null], [false, false], "its time is not over yet");
  after.time.now += 31 * MINUTE;
  assert.deepEqual([after.queue.endPause(), after.queue.paused], [true, null]);
  after.store.close();
});

test("the end of a pause lifts no other: not the owner's, not a later one and not a fault", () => {
  const later: [string, (h: Hamlet) => void][] = [
    ["The owner's", (h) => h.call("pause_queue", { why: "The owner's" }, "owner")],
    ["mine again", (h) => h.call("pause_queue", { why: "mine again" })],
    ["checking batch", (h) => fails(h, "checking", CUT)],
  ];
  for (const [words, put] of later) {
    const h = hamlet();
    h.call("pause_queue", { why: "a while", minutes: 5 });
    put(h);
    h.time.now += 60 * MINUTE;
    assert.equal(h.queue.endPause(), false, words);
    assert.ok(h.queue.paused!.startsWith(words), h.queue.paused!);
  }
  const h = hamlet();
  h.call("pause_queue", { why: "same words", minutes: 5 });
  h.call("resume_queue");
  h.store.set("queue.paused", "same words, set by an older version");
  h.time.now += 60 * MINUTE;
  assert.equal(h.queue.endPause(), false);
});

test("the orchestrator's pause never takes the place of the owner's or of a fault, and a fault takes no end", () => {
  const h = hamlet();
  h.call("pause_queue", { why: "The owner's" }, "owner");
  for (const args of [{ why: "mine" }, { why: "mine", minutes: 5 }]) assert.throws(() => h.call("pause_queue", args), /paused by [Tt]he owner: [Tt]he owner's/);
  h.call("resume_queue", {}, "owner");
  h.store.set("queue.paused", "from before the update");
  assert.throws(() => h.call("pause_queue", { why: "mine", minutes: 5 }), /paused by [Tt]he owner/, "one that nobody is known to have set is taken for the owner's");
  h.call("resume_queue", {}, "owner");
  fails(h, "checking", CUT);
  assert.throws(() => h.call("pause_queue", { why: "mine" }), /stopped by a fault/);
  assert.throws(() => h.call("pause_queue", { why: "a while", minutes: 5 }, "owner"), /would lift that too/);
  for (const minutes of [0, -1, 1441]) assert.throws(() => hamlet().call("pause_queue", { why: "w", minutes }), /1 to 1440/);
});

test("a pause with minutes is refused while a deploy that failed still has to go out", () => {
  const h = hamlet();
  fails(h, "deploying", "the deploy failed");
  h.call("pause_queue", { why: "The owner's" }, "owner");
  assert.throws(() => h.call("pause_queue", { why: "The owner's", minutes: 5 }, "owner"), /stopped on a fault/);
});

test("only a cause known to pass is resumed, and none after a push or a deploy", () => {
  const net = "git fetch --quiet origin +refs/heads/main:x (exit 128): fatal: unable to access 'https://github.com/': Could not resolve host: github.com";
  const long = `"npm test" did not finish: ${Array.from({ length: 30 }, (_, n) => `line ${n}`).join("\n")}`;
  for (const [state, why] of [["checking", CUT], ["checking", long], ["blaming", CUT], ["building", net], ["checking", "database is locked"]]) {
    const h = hamlet();
    fails(h, state, why);
    assert.match(String(h.call("resume_if_passing")), /Landing goes on/, why);
    assert.equal(h.queue.paused, null);
  }
  for (const [state, why] of [["pushing", net], ["deploying", CUT], ["reverting", net], ["checking", "no change could be shown to break npm test"], ["building", "git commit (exit 1): No space left on device"],
    ["checking", `Error: a test printed: "x" did not finish: and Could not resolve host`], ["building", "git fetch --quiet origin (exit 128): Authentication failed"]]) {
    const h = hamlet();
    fails(h, state, why);
    const was = h.queue.paused;
    assert.throws(() => h.call("resume_if_passing"), /no cause that is known to pass/, `${state}: ${why}`);
    assert.equal(h.queue.paused, was, "it stands as it was");
  }
});

test("one cause is resumed once until something lands or six hours pass, also over a restart, and another cause counts by itself", (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "pause-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = hamlet(join(dir, "h.db"));
  fails(first, "checking", CUT);
  first.call("resume_if_passing");
  first.store.close();
  const h = hamlet(join(dir, "h.db"));
  fails(h, "checking", CUT);
  assert.throws(() => h.call("resume_if_passing"), /resumed once for this cause/);
  h.call("resume_queue");
  fails(h, "checking", "database is locked");
  h.call("resume_if_passing");
  fails(h, "checking", CUT);
  h.time.now += ONCE_MS - 1;
  assert.throws(() => h.call("resume_if_passing"), /resumed once/);
  h.time.now += 1;
  h.call("resume_if_passing");
  fails(h, "checking", CUT);
  assert.throws(() => h.call("resume_if_passing"), /resumed once/);
  h.store.event("car.landed", "s/a", {});
  h.call("resume_if_passing");
  assert.equal(h.queue.paused, null);
  h.store.close();
});

test("a pause that somebody set is never resumed as passing, also when a fault stopped landing on top of it", () => {
  const h = hamlet();
  assert.throws(() => h.call("resume_if_passing"), /not paused/);
  h.call("pause_queue", { why: "checking batch 3: the owner looks at this" }, "owner");
  assert.throws(() => h.call("resume_if_passing"), /[Tt]he owner paused landing/, "words that look like a fault do not make it one");
  assert.equal(h.queue.stop, null);
  fails(h, "checking", CUT);
  fails(h, "checking", CUT);
  assert.throws(() => h.call("resume_if_passing"), /[Tt]he owner had paused landing before/);
  h.call("resume_queue", {}, "owner");
  h.call("pause_queue", { why: "mine", minutes: 5 });
  assert.throws(() => h.call("resume_if_passing"), /the orchestrator paused landing/);
});

test("after a pause ends by itself, what waited lands", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") }), h = r.boot();
  h.queue.pause("a while", "orchestrator", 1);
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  assert.equal(r.main("a.txt"), null);
  (h.store as any).now = () => 2 * MINUTE;
  assert.equal(h.queue.endPause(), true);
  await h.runner.untilIdle();
  assert.equal(r.main("a.txt"), "a");
});

test("a check that was stopped or starved passes by itself; a setup that fails, too much memory and one that cannot judge do not", () => {
  const unfinished = { command: "npm test", state: "unfinished", output: "why", reused: false } as const;
  assert.deepEqual([new NoVerdict({ ...unfinished, cut: true }).passes, new NoVerdict(unfinished).passes], [true, false]);
  const h = hamlet();
  fails(h, "checking", new NoVerdict(unfinished).message, false);
  assert.throws(() => h.call("resume_if_passing"), /no cause that is known to pass/);
});
