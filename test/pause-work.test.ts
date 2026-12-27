// "Pause all new work": nothing new starts, whatever asks for it, and all that is under way goes on.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { PlanReader } from "../src/plan-reader.ts";
import type { Planning } from "../src/planning.ts";
import type { Queue } from "../src/queue.ts";
import { Settings } from "../src/settings.ts";
import { rig, states, task as queued, write } from "./queue-rig.ts";
import type { Repo } from "../src/repo.ts";
import type { Reviews } from "../src/review.ts";
import { Sources } from "../src/sources.ts";
import { spare } from "../src/spare.ts";
import { Store } from "../src/store.ts";
import { whatsStuck } from "../src/stuck.ts";
import { status } from "../src/updates.ts";

const HOUR = 3_600_000, task = (key: string, deps: string[] = []) => ({ key, title: key, brief: "b", deps, files: [key], checks: ["true"] });
function hamlet(at = ":memory:") {
  const time = { now: 1_000_000 }, store = new Store(at, () => time.now), engine = new Engine(store, { ...RULES, slots: 2 });
  engine.reviews = true;
  const turn = (outcome: "finished" | "error" = "finished") => { const e = engine.claim()!; assert.equal(e.kind, "turn"); engine.turnEnded(e.key, { outcome, summary: "s" }); };
  const check = (ok = true) => { const e = engine.claim()!; assert.equal(e.kind, "check"); engine.checked(e.key, { ok, failures: ok ? [] : ["red"] }); };
  const review = (stuck?: string) => { const e = engine.claim()!; assert.equal(e.kind, "review"); engine.reviewed(e.key, { reviewed: true, ...(stuck ? { stuck } : {}) }); };
  return { time, store, engine, turn, check, review, pause: (on = true) => (store.set("set.new-work", on ? "off" : null), store.tx(() => engine.schedule())), state: (id: string) => ({ ...store.one("select state, attempt from tasks where id = ?", id)! }) };
}

test("what is at work goes through its checks and review and is done, and what waits on it does not start", () => {
  const h = hamlet();
  h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  h.pause();
  h.turn(), h.check(false), h.turn(), h.check(), h.review();
  assert.deepEqual([h.state("s/a"), h.state("s/b"), h.engine.claim()], [{ state: "done", attempt: 1 }, { state: "open", attempt: 0 }, undefined]);
  assert.match(h.engine.explain("s/b"), /paused all new work/);
  h.store.tx(() => h.engine.sendBack("s/a", "it broke main"));
  assert.equal(h.engine.claim()?.kind, "turn", "what landing sends back is work already begun");
  h.pause(false);
  assert.equal(h.state("s/b").state, "open", "its work went back, so it waits for that");
});

test("no new try starts: not a retry, not the next one after a failure, not a new swarm", () => {
  const h = hamlet();
  h.engine.createSwarm("s", "g", [task("a"), task("b")]);
  h.pause();
  h.turn("error");
  h.engine.stop("s/b", "x"), h.engine.retry("s/b");
  h.engine.createSwarm("t", "g", [task("c")]), h.engine.quick("small", ["true"]);
  assert.deepEqual(["s/a", "s/b", "t/c", "quick-1/change"].map((id) => h.state(id).state), ["open", "open", "open", "open"]);
  h.pause(false);
  assert.equal(h.store.one("select count(*) n from tasks where state = 'running'")!.n, 2, "and it all goes on again");
});

test("a helper that was called waits too, and comes once work goes on", () => {
  const h = hamlet();
  h.engine.createSwarm("s", "g", [task("a")]);
  h.store.event("helper.called", "s/a#2", {});
  h.pause();
  h.turn("error");
  assert.deepEqual(h.state("s/a"), { state: "open", attempt: 1 });
  h.pause(false);
  assert.deepEqual(h.state("s/a"), { state: "running", attempt: 2 });
});

test("the orchestrator is not asked to fill free places, and no plan is read", async () => {
  const h = hamlet();
  assert.equal(spare(h.engine), 2);
  let asked = 0;
  const project = { planning: { reader: { files: 1, waiting: 1, minutes: 1 } }, rules: RULES, models: {} };
  const reader = new PlanReader(h.engine, { on: () => true, weight: () => (asked += 1, null) } as unknown as Planning, { project } as unknown as Repo, {} as Reviews);
  h.engine.createSwarm("s", "g", [task("a")], true);
  h.store.event("planning.made", "s/a");
  h.pause();
  await reader.next();
  assert.deepEqual([spare(h.engine), asked], [0, 0]);
  h.pause(false);
  await reader.next();
  assert.deepEqual([spare(h.engine), asked], [2, 1]);
});

test("nothing is taken in, since a red check would put a builder on it", async () => {
  const h = hamlet(), sources = new Sources(h.engine, {} as Queue, { project: { sources: [], takes: [] } } as unknown as Repo);
  h.pause();
  await assert.rejects(sources.take("7"), /paused all new work/);
  await assert.rejects(sources.takeCommit("a".repeat(40), "t"), /paused all new work/);
});

test("it holds over a restart, and what was cut off goes on", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pause-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = hamlet(join(dir, "h.db"));
  before.engine.createSwarm("s", "g", [task("a"), task("b", ["a"]), task("c", ["a"])]);
  before.engine.claim();
  before.pause();
  before.store.close();
  const h = hamlet(join(dir, "h.db"));
  assert.equal(h.engine.recover(), 1);
  h.turn(), h.check(), h.review();
  assert.deepEqual(["s/a", "s/b", "s/c"].map((id) => h.state(id).state), ["done", "open", "open"]);
  h.store.close();
});

test("what waits is told as waiting on the owner, and the start page says that new work is paused", () => {
  const h = hamlet();
  h.pause();
  h.engine.createSwarm("s", "g", [task("a")]);
  h.time.now += 3 * HOUR;
  const queue = { paused: null, stop: null, attention: () => [] } as unknown as Queue;
  const [row] = whatsStuck(h.engine, queue);
  assert.deepEqual([row.ref, row.class, row.on], ["s/a", "wait", "The owner"]);
  assert.equal(status(h.engine, queue), "New work is paused.");
});

test("a pause that comes while a pull request is fetched still keeps it out, and nothing of it stays behind", async () => {
  const h = hamlet(), closed: string[] = [], sources = new Sources(h.engine, {} as Queue, { project: { sources: [], takes: [] }, close: async (t: string) => void closed.push(t) } as unknown as Repo);
  h.store.set("taken.pull-7/change", "x");
  h.pause();
  await assert.rejects((sources as any).adopt("pull-7", "g", task("change")), /paused all new work/);
  assert.deepEqual([h.store.all("select id from swarms"), closed, h.store.setting("taken.pull-7/change")], [[], ["pull-7/change"], null]);
  // Two calls for the same change: the second is refused, and the first keeps all it has.
  h.pause(false), h.store.set("taken.pull-7/change", "x"), h.engine.adopt("pull-7", "g", task("change"));
  await assert.rejects((sources as any).adopt("pull-7", "g", task("change")));
  assert.deepEqual([closed.length, h.store.setting("taken.pull-7/change")], [1, "x"]);
});

test("words about work that is over wait while new work is paused, and work on its way to being live is sent back as ever", async (t) => {
  const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "1"), b: write("b.txt", "1") }), h = r.boot(), { store, engine, queue } = h;
  const settings = new Settings(engine, queue);
  engine.createSwarm("s", "g", [queued("a"), queued("b")]);
  await h.runner.untilIdle();
  assert.deepEqual(states(store), { a: "landed", b: "landed" });
  settings.set("new-work", "off", "owner");
  assert.match(queue.sendBack("s/a", "make it blue"), /once that is lifted/);
  store.run("update cars set state = 'queued' where task = 's/b'");
  assert.match(queue.sendBack("s/b", "red"), /back with its agent/);
  queue.wake();
  const now = () => store.all("select id, state from tasks order by id").map((x) => `${x.id} ${x.state}`);
  assert.deepEqual(now(), ["s/a done", "s/b running"]);
  settings.set("new-work", "on", "owner");
  assert.deepEqual(now(), ["s/a running", "s/b running"]);
  assert.match(engine.turnInput(store.one("select * from effects where ref = 's/a#1' and state = 'pending'")!).messages.map((m) => m.body).join(), /make it blue/);
});
