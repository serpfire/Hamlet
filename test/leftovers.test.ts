import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, Refused, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";

const project = { allowChecks: ["true"], quickChecks: ["true"], track: null } as unknown as Project, DAY = 86_400_000;
type Found = { id: number; on_what_landed: boolean; file_changed_since: number };
type List = { in_all: number; areas: { area: string; findings: number; called_serious: number; worst: string }[]; failures_that_repeat: { name: string; times: number; task?: string }[]; findings: Found[] };
function hamlet() {
  const time = { now: 100 * DAY }, store = new Store(":memory:", () => time.now), engine = new Engine(store, { ...RULES, slots: 0 }), tools = makeTools(engine, {} as Queue, project, {} as Plans, {} as Learning);
  engine.createSwarm("s", "g", ["a", "b", "c"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  const land = (id: string, batch: number | null, paths: string[], state = "landed") => (store.run("update tasks set state = 'done' where id = ?", id), store.run("insert into commits (task, base, sha, paths) values (?, 'b', ?, ?)", id, `sha-${id}`, JSON.stringify(paths)), store.run("insert into cars (task, sha, state, batch) values (?, ?, ?, ?)", id, `sha-${id}`, state, batch));
  const find = (task: string, file: string, more: { severity?: string; state?: string; shadow?: number; sha?: string } = {}): number =>
    store.one("insert into findings (task, sha, reviewer, shadow, severity, file, line, problem, harm, state) values (?, ?, 'general', ?, ?, ?, 7, ?, 'It confuses.', ?) returning id", task, more.sha ?? `sha-${task}`, more.shadow ?? 0, more.severity ?? "minor", file, `wrong in ${file}`, more.state ?? "minor")!.id;
  const call = (name: string, args: object = {}) => callTool(tools, name, args, "orchestrator") as any;
  return { time, store, engine, land, find, call, list: (area?: string) => call("minor_findings", area ? { area } : {}) as List };
}

test("only findings nobody mended, on changes that landed, are listed, by area with the worst first", () => {
  const h = hamlet();
  h.land("s/a", 1, ["api/src/lib/x.js"]), h.land("s/b", 2, ["api/src/lib/x.js"]), h.land("s/c", 3, ["z"], "queued");
  const old = h.find("s/a", "api/src/lib/deep/x.js", { sha: "earlier" }), touched = h.find("s/a", "api/src/lib/x.js"), fresh = h.find("s/b", "api/src/lib/x.js"), bad = h.find("s/b", "api/src/lib/y.js", { severity: "serious" });
  for (let i = 0; i < 5; i += 1) h.find("s/a", "ui/a.js");
  h.find("s/c", "ui/a.js"), h.find("s/a", "ui/a.js", { shadow: 1 });
  for (const state of ["proven", "unproven", "false", "fixed", "answered"]) h.find("s/a", "ui/a.js", { state });
  const before = JSON.stringify(h.store.all("select * from findings")), all = h.list();
  assert.deepEqual([all.in_all, all.areas.map((a) => [a.area, a.findings, a.called_serious])], [9, [["api/src/lib", 4, 1], ["ui", 5, 0]]]);
  assert.match(all.areas[0].worst, new RegExp(`^${bad}: wrong in api/src/lib/y\\.js`));
  assert.deepEqual(h.list("api/src/lib").findings.map((f) => [f.id, f.on_what_landed, f.file_changed_since]), [[bad, true, 0], [fresh, true, 0], [touched, true, 1], [old, false, 0]]);
  assert.throws(() => h.list("nowhere"), /nothing is open in nowhere\. Areas: api\/src\/lib, ui/);
  assert.equal(JSON.stringify(h.store.all("select * from findings")), before, "reading changes nothing");
});

test("one group becomes one task, once, and never a second beside it, across areas or in bulk", async () => {
  const h = hamlet(), take = (findings: number[]) => h.call("quick_change", { ask: "Mend these", findings });
  h.land("s/a", 1, []);
  const [one, two, three] = [1, 2, 3].map(() => h.find("s/a", "ui/a.js")), other = h.find("s/a", "api/b.js"), many = Array.from({ length: 9 }, () => h.find("s/a", "docs/a.md")), done = h.find("s/a", "ui/a.js", { state: "fixed" });
  const refused = (findings: number[], why: RegExp) => assert.throws(() => take(findings), why);
  refused([one, other], /2 areas/), refused(many, /8 findings at most/), refused([one, done], /not open/), refused([999], /not open/);
  assert.equal(h.store.one("select count(*) n from swarms where id like 'quick-%'")!.n, 0, "a refusal starts nothing");
  assert.match(await take([one, two]), /^quick-1\/change/);
  assert.match(h.store.one("select brief from tasks where id = 'quick-1/change'")!.brief, /^Mend these\n\nReviewers noted[^]*\[finding 1\] ui\/a\.js:7 wrong in ui\/a\.js It confuses\.\n- \[finding 2\]/);
  refused([three], /quick-1\/change mends leftovers now/);
  h.store.run("update tasks set state = 'done' where id = 'quick-1/change'");
  refused([one], /not open/);
  assert.match(await take([three]), /^quick-2\/change/);
  // When its task is dropped, a finding is open again.
  h.store.run("update tasks set state = 'dropped' where id = 'quick-2/change'");
  assert.match(await take([three]), /^quick-3\/change/);
});

test("a failure that keeps coming back is listed with its task, and counts anew once that has landed", async () => {
  const h = hamlet(), fail = (n: number, why = "it ran out of time") => { for (let i = 0; i < n; i += 1) h.store.event("attempt.failed", `s/a#${i}`, { why: `${why}: file ${i}` }); };
  fail(2), fail(3, "its worktree could not be made");
  h.time.now += 8 * DAY;
  fail(2);
  assert.deepEqual(h.list().failures_that_repeat, [], "twice, or last week, is not again and again");
  fail(1);
  const [{ name, times }] = h.list().failures_that_repeat;
  assert.deepEqual([name, times], ["attempt.failed: it ran out of time", 3]);
  assert.throws(() => h.call("quick_change", { ask: "x", failure: name, findings: [1] }), /not both/);
  assert.throws(() => h.call("quick_change", { ask: "x", failure: "something" }), /no failure that repeats/);
  const id = (await h.call("quick_change", { ask: "Give it time", failure: name })) as string;
  assert.match(h.store.one("select brief from tasks where id = ?", id)!.brief, /came back 3 times in 7 days[^]*Find its one cause/);
  assert.equal(h.list().failures_that_repeat[0].task, id);
  assert.throws(() => h.call("quick_change", { ask: "x", findings: [1] }), /mends leftovers now/, "one at a time, whichever kind it is");
  h.land(id, null, [], "queued");
  for (const state of ["queued", "held", "batched", "ejected"]) {
    h.store.run("update cars set state = ? where task = ?", state, id);
    assert.throws(() => h.call("quick_change", { ask: "x", failure: name }), /has not landed/, state);
  }
  h.time.now += 1, h.store.run("update cars set state = 'landed' where task = ?", id), h.store.event("car.landed", id, {}), h.time.now += 1;
  assert.deepEqual(h.list().failures_that_repeat, []);
  fail(3);
  assert.deepEqual(h.list().failures_that_repeat.map((f) => [f.times, f.task]), [[3, undefined]], "it did not help, so it may be taken on again");
  // One that ends with nothing to land, or is dropped, does not keep the failure for ever.
  const again = (await h.call("quick_change", { ask: "Again", failure: name })) as string;
  h.time.now += 1, h.store.run("update tasks set state = 'done' where id = ?", again), h.store.event("task.done", again, {}), h.time.now += 1;
  assert.deepEqual(h.list().failures_that_repeat, []);
  fail(3);
  const third = (await h.call("quick_change", { ask: "Third", failure: name })) as string;
  h.store.run("update tasks set state = 'dropped' where id = ?", third);
  assert.equal(h.list().failures_that_repeat[0].task, undefined);
});

test("two that ask at once start one task, a planner's refusal marks nothing, and a finding that names a pull request is no claim to bring it", async () => {
  const h = hamlet();
  h.land("s/a", 1, []);
  const one = h.find("s/a", "ui/a.js"), two = h.find("s/a", "ui/a.js");
  h.store.run("update findings set problem = 'As in PR 123, it blinks' where id = ?", two);
  let refuse = false;
  const planning = { take: async (tasks: object[]) => (await new Promise((r) => setTimeout(r, 5)), refuse ? Promise.reject(new Refused(["no cases"])) : tasks), made: () => {} }, sources = { all: new Map([["pull", {}]]), mayStart: async () => {} };
  const tools = makeTools(h.engine, {} as Queue, project, {} as Plans, {} as Learning, undefined, sources as never, undefined, undefined, undefined, undefined, undefined, planning as never), take = () => callTool(tools, "quick_change", { ask: "Mend", findings: [one, two] }, "orchestrator") as Promise<string>;
  const count = (): number => h.store.one("select count(*) n from swarms where id like 'quick-%'")!.n, marked = (): number => h.store.one("select count(*) n from findings where taken is not null")!.n;
  refuse = true;
  await assert.rejects(take(), /no cases/);
  assert.deepEqual([count(), marked()], [0, 0]);
  refuse = false;
  const ended = await Promise.allSettled([take(), take()]);
  assert.deepEqual([ended.map((e) => e.status).sort(), count(), marked()], [["fulfilled", "rejected"], 1, 2]);
});
