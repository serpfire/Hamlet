import assert from "node:assert/strict";
import { test } from "node:test";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import type { Stuck } from "../src/stuck.ts";
import { wakeAt } from "../src/wakes.ts";

const MINUTE = 60_000, project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project;
const task = (key: string, deps: string[] = []) => ({ key, title: key, brief: "b", deps, files: [`${key}.ts`], checks: ["true"] });

function hamlet(keys: ReturnType<typeof task>[] = []) {
  const time = { now: new Date(2026, 11, 27, 9, 0).getTime() }, store = new Store(":memory:", () => time.now);
  const engine = new Engine(store, { ...RULES, slots: 0, oneWay: { touches: [], paths: ["migrations/**"] } });
  const queue = new Queue(engine, { project } as unknown as Repo, {} as Checks), tools = makeTools(engine, queue, project, {} as Plans, {} as Learning);
  if (keys.length > 0) engine.createSwarm("s", "g", keys);
  const list = () => callTool(tools, "whats_stuck", {}, "orchestrator") as Stuck[], of = (ref: string) => list().find((s) => s.ref === ref);
  /** Puts a task at a step, as of now. */
  const at = (id: string, state: string, step: string): void => (store.run("update tasks set state = ?, attempt = 1 where id = ?", state, id), store.event(step, id, {}));
  /** A finished change that stands in line. */
  const car = (id: string, state: string, paths: string[] = [`${id}.ts`], note = ""): void => {
    at(id, "done", "car.joined");
    store.run("insert into commits (task, base, sha, paths) values (?, 'b', ?, ?)", id, `sha-${id}`, JSON.stringify(paths));
    store.run("insert into cars (task, sha, state, note) values (?, ?, ?, ?)", id, `sha-${id}`, state, note);
  };
  return { time, store, engine, queue, tools, list, of, at, car };
}

test("nothing is stuck while each step is within its time, and an empty list says so", () => {
  const h = hamlet([task("a"), task("b"), task("c", ["a"]), task("d")]);
  h.at("s/b", "checking", "task.done");
  h.car("s/d", "queued");
  h.time.now += 60 * MINUTE;
  assert.deepEqual(h.list(), []);
});

test("work that stands too long at a step is listed with how long, its last step and what to do", () => {
  const h = hamlet([task("a"), task("b"), task("d")]);
  h.at("s/b", "checking", "attempt.checking");
  h.car("s/d", "queued");
  h.store.run("insert into batches (cars, state) values ('[]', 'checking')");
  h.store.event("batch.moved", "1", { state: "checking" });
  h.time.now += 150 * MINUTE;
  // What an agent says is no step.
  h.store.event("worker.said", "s/b#1", { text: "still at it" });
  assert.deepEqual(h.list().map((s) => [s.ref, s.class, s.waited, s.last_step, s.last_step_at]).sort(), [
    ["1", "look", "2.5 h", "batch.moved", "Sun 9:00 AM"], ["s/a", "wait", "2.5 h", "task.ready", "Sun 9:00 AM"], ["s/b", "look", "2.5 h", "attempt.checking", "Sun 9:00 AM"], ["s/d", "wait", "2.5 h", "car.joined", "Sun 9:00 AM"]].sort());
  assert.match(h.of("1")!.next, /^stop_run with batch 1/);
});

test("a task whose need failed, or a change that waits for one that left the line, names what to settle", () => {
  const h = hamlet([task("a"), task("b", ["a"]), task("c"), task("d", ["c"])]);
  h.at("s/a", "failed", "task.failed");
  h.store.run("insert into attempts (id, task, n, provider, state, note) values ('s/a#1', 's/a', 1, 'claude', 'failed', 'boom')");
  h.car("s/c", "removed");
  h.car("s/d", "queued");
  h.time.now += 100 * MINUTE;
  assert.match(h.of("s/a")!.what, /failed: boom/);
  assert.deepEqual([h.of("s/b")!.class, h.of("s/d")!.class], ["look", "look"]);
  assert.match(h.of("s/b")!.what, /needs s\/a, which failed/);
  assert.match(h.of("s/d")!.what, /cannot land before s\/c/);
  wakeAt(h.store, "18:00", "the data is there", "s/a");
  assert.deepEqual([h.of("s/a")!.class, h.of("s/a")!.next], ["wait", "nothing: you are woken Sun 6:00 PM"]);
});

test("what is the owner's waits on the owner, and nothing suggests to clear or release it", () => {
  const h = hamlet([task("a"), task("b"), task("c")]);
  h.car("s/a", "held", ["migrations/1.sql"], "it is a file you asked to approve changes to");
  h.car("s/b", "queued", ["b.ts"]);
  h.queue.hold("s/b", "after the demo", "orchestrator");
  h.at("s/c", "waiting", "decision.open");
  h.store.run("insert into decisions (id, task, question, options, recommended, one_way, message, stage) values ('s/c?1', 's/c', 'Blue or red?', '[\"blue\",\"red\"]', 'blue', 1, 0, 'owner')");
  h.queue.pause("not tonight", "owner");
  for (const ref of ["s/a", "s/c?1", "queue"]) {
    const found = h.of(ref)!;
    assert.deepEqual([found.class, found.on], ["wait", "The owner"], ref);
    assert.doesNotMatch(found.next, /release|clear|resume|settle|requeue/, ref);
  }
  assert.deepEqual([h.of("s/b")!.class, h.of("s/b")!.on], ["look", undefined]);
  assert.match(h.of("s/b")!.next, /^release_change/);
});

test("a standstill says what fits who stopped it: wait for its end, go on, or read first", () => {
  const h = hamlet(), stop = (why: string): void => h.store.tx(() => (h.store.run("insert into batches (cars, state, tries) values ('[]', 'checking', 2)"), (h.queue as any).trouble(h.store.one("select * from batches order by id desc limit 1"), "checking", why, true)));
  h.queue.pause("a while", "orchestrator", 30);
  assert.deepEqual([h.of("queue")!.class, h.of("queue")!.next], ["wait", "nothing: it ends by itself Sun 9:30 AM"]);
  h.queue.resume();
  h.queue.pause("a while", "orchestrator");
  assert.match(h.of("queue")!.next, /^resume_queue, once/);
  h.queue.resume();
  stop(`"npm test" did not finish: killed`);
  assert.deepEqual([h.of("queue")!.class, h.of("queue")!.next], ["run", "resume_if_passing"]);
  h.queue.resumeIfPassing();
  stop(`"npm test" did not finish: killed`);
  assert.equal(h.of("queue")!.class, "look", "it did not pass by itself the first time");
});

test("it holds all that attention holds, and an agent that waits for an answer is written to", () => {
  const h = hamlet([task("a"), task("b")]);
  h.at("s/a", "waiting", "turn.ended");
  h.store.run("insert into messages (swarm, sender, recipient, kind, body) values ('s', 's/a', 'orchestrator', 'question', 'which one?')");
  h.car("s/b", "ejected");
  h.store.run("update cars set ejects = 4");
  h.store.set("main.red", '["npm test"]');
  h.queue.freeze("a demo", "orchestrator");
  h.time.now += 40 * MINUTE;
  const refs = h.list().map((s) => s.ref), known = [...h.engine.attention(), ...h.queue.attention()];
  assert.deepEqual(known.filter((a) => !refs.includes(a.ref)), []);
  assert.ok(known.length > 2 && !toolList(h.tools).some((t: any) => t.name === "attention"), "one list, and not two");
  assert.deepEqual([h.of("s/a")!.class, h.list()[0].ref], ["agent", "s/a"], "what can be done now stands first");
  assert.match(h.of("s/a")!.next, /^message_task/);
});

test("every next step names a tool the orchestrator really has, or says that nothing is to be done", async () => {
  const h = hamlet([task("a")]), names = new Set([...toolList(h.tools).map((t: any) => t.name as string), "run_test"]);
  const { readFileSync } = await import("node:fs");
  const said = ["engine", "queue", "stuck"].flatMap((f) => [...readFileSync(new URL(`../src/${f}.ts`, import.meta.url), "utf8").matchAll(/next: ["`]([^"`]+)["`]/g)].map((m) => m[1]));
  assert.ok(said.length > 20, `${said.length} found`);
  for (const next of said.filter((n) => !n.startsWith("nothing"))) assert.ok(names.has(next.split(/[ ,]/)[0]), next);
  for (const word of said.flatMap((n) => n.match(/\b[a-z]+_[a-z_]+\b/g) ?? [])) assert.ok(names.has(word), word);
});

test("what the owner held, froze or paused by hand waits on the owner too, and so does one that nobody is known to have stopped", () => {
  const h = hamlet([task("a"), task("b"), task("c")]), call = (name: string, args: object, by: "owner" | "orchestrator") => callTool(h.tools, name, args, by);
  const all = (by: "owner" | "orchestrator"): (string | undefined)[] => {
    h.car("s/a", "queued");
    call("hold_change", { task: "s/a", why: "a look first" }, by);
    call("freeze_deploys", { why: "a demo" }, by);
    call("pause_swarm", { swarm: "s" }, by);
    h.time.now += 130 * MINUTE;
    return ["s/a", "queue", "s/b"].map((ref) => h.of(ref)!.on);
  };
  assert.deepEqual(all("owner"), ["The owner", "The owner", "The owner"]);
  for (const s of h.list()) assert.doesNotMatch(s.next, /release_change|unfreeze|resume/, s.ref);
  h.store.run("delete from cars");
  h.store.run("delete from commits");
  h.engine.resume("s");
  h.store.set("deploy.frozen", null);
  assert.deepEqual(all("orchestrator"), [undefined, undefined, undefined]);
  h.store.run("update events set data = '{}' where type in ('queue.hold', 'queue.freeze', 'swarm.paused')");
  assert.deepEqual(["s/a", "queue", "s/b"].map((ref) => h.of(ref)!.on), ["The owner", "The owner", "The owner"], "stopped by an older version");
});

test("a pause and a freeze each show their own age, whatever else happens in the queue", () => {
  const h = hamlet();
  h.queue.freeze("a demo", "orchestrator");
  h.time.now += 180 * MINUTE;
  h.queue.pause("a while", "orchestrator");
  h.time.now += MINUTE;
  h.store.event("line.tested", "queue", {});
  assert.deepEqual(h.list().map((s) => [s.waited, s.last_step]).sort(), [["1 min", "queue.pause"], ["3.0 h", "queue.freeze"]]);
});

test("work that gave way to a change that will not land is told a step that can be taken", () => {
  for (const [state, next] of [["removed", /^requeue_change for s\/b, or send_back/], ["reverted", /^send_back for s\/c/]] as const) {
    const h = hamlet([task("b"), task("c", ["b"])]);
    h.car("s/b", state);
    h.at("s/c", "done", "task.done");
    h.store.set("nothing.s/c", JSON.stringify({ on: ["s/b"], sha: null, paths: "[]" }));
    assert.match(h.of("s/c")!.next, next);
  }
});

test("a draft swarm waits for the owner to read it, and is not one to resume", () => {
  const h = hamlet([]);
  h.engine.createSwarm("d", "g", [task("a")], true);
  h.time.now += 200 * MINUTE;
  assert.deepEqual([h.of("d/a")!.class, h.of("d/a")!.on, h.of("d/a")!.waited], ["wait", "The owner", "3.3 h"]);
  assert.doesNotMatch(h.of("d/a")!.next, /resume/);
});

test("a change that is up as a pull request waits for its merge", () => {
  const h = hamlet([task("a")]);
  h.car("s/a", "queued");
  h.queue.hold("s/a", "going up as a pull request");
  h.store.set("pull.s/a", "12");
  assert.match(h.of("s/a")!.next, /pull request 12 is merged on GitHub/);
});
