import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, Refused, RULES } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import { Progress } from "../src/progress.ts";
import { Store } from "../src/store.ts";

const MIN = 60_000;

function fresh() {
  let now = 0;
  const store = new Store(":memory:", () => now), learning = new Learning(new Engine(store, RULES)), progress = new Progress(store, learning);
  /** Some tasks that finish, a minute each, with red checks spread among them. */
  const round = (tasks: number, red: number): void => {
    for (let i = 0; i < tasks; i += 1) {
      now += MIN;
      if (i < red) store.event("checks.ended", `s/t${i}#1`, { ok: false });
      store.event("task.done", `s/t${i}`);
    }
  };
  const page = () => progress.page() as any;
  return { store, learning, progress, round, page, pass: (ms: number) => void (now += ms), at: () => new Date(now).toISOString() };
}

test("a change is set beside as many tasks before it, and not before a hundred have finished since", () => {
  const { progress, round, page, pass } = fresh();
  round(20, 0), round(100, 60), pass(MIN);
  progress.record({ title: "Stop sooner", measure: "red-checks", system: "building" });
  round(99, 10);
  assert.deepEqual(page().changes[0].result, { state: "early", tasks: 99 });
  progress.record({ title: "Another" }), round(1, 0);
  const guards = [["Failed tries", "in 100 tasks"], ["Changes sent back", "in 100 tasks"], ["Builder time", "a task"]].map(([name, unit]) => ({ name, before: 0, after: 0, unit, worse: false }));
  const result = { state: "better", before: 60, after: 10, what: "failed checks", unit: "in 100 tasks", tasks: 100, others: 1, guards, bugs: "unknown" };
  assert.deepEqual(page().changes[1].result, result);
  round(100, 100);
  assert.deepEqual(page().changes[1].result, result, "what comes later does not change it");
});

test("a difference that luck explains is not called one, and is looked at once more at 200", () => {
  const { progress, round, page, pass } = fresh();
  const mixed = (n: number): void => { for (let i = 0; i < n; i += 1) round(10, 3); };
  mixed(20), pass(MIN), progress.record({ title: "a", measure: "red-checks" }), mixed(10);
  assert.deepEqual([page().changes[0].result.state, page().changes[0].result.tasks], ["unsure", 100]);
  mixed(10);
  assert.deepEqual([page().changes[0].result.state, page().changes[0].result.tasks], ["flat", 200]);
});

test("a change with too few tasks before it for a second look gets its answer at the first", () => {
  const { progress, round, page, pass } = fresh();
  round(150, 40), pass(MIN), progress.record({ title: "a", measure: "red-checks" }), round(100, 1);
  const { state, tasks } = page().changes[0].result;
  assert.deepEqual([state, tasks], ["flat", 100]);
});

test("a change that lowers its number and makes something else worse is not called better", () => {
  const { store, progress, round, page, pass } = fresh();
  const failing = (tasks: number, failed: number): void => { for (let i = 0; i < tasks; i += 1) { if (i < failed) store.event("attempt.failed", `s/t${i}#1`, { why: "x" }); round(1, 0); } };
  round(100, 60), pass(MIN), progress.record({ title: "Give up sooner", measure: "red-checks", promise: 50 }), failing(100, 70);
  const { state, guards, promised, least } = page().changes[0].result;
  assert.deepEqual([state, promised, least], ["mixed", 50, undefined]);
  assert.deepEqual(guards.filter((g: any) => g.worse), [{ name: "Failed tries", before: 0, after: 70, unit: "in 100 tasks", worse: true }]);
});

/** A change that lowered a number from 3 a task to none, a hundred tasks before it and a hundred after, and what is said of it once an audit counted the bugs that these tasks brought. */
function watched(measure: string, type: string, data: object, before = 3, after = 0) {
  const { store, learning, progress, page, pass, at } = fresh(), HOUR = 60 * MIN;
  const tasks = (from: number, n: number): void => { for (let i = 0; i < 100; i += 1) { pass(MIN); for (let k = 0; k < n; k += 1) store.event(type, `s/t${from + i}`, data); store.event("task.done", `s/t${from + i}`); } };
  tasks(0, before), pass(MIN), progress.record({ title: "a", measure }), tasks(100, after);
  const state = (hours: number, bugs: readonly string[], from = 0, by = progress): unknown[] => {
    by.escaped = () => ({ from, to: 201 * MIN + hours * HOUR, bugs });
    const { result } = (by.page() as any).changes[0];
    return [result.state, result.bugs, result.guards.find((g: any) => /Bugs/.test(g.name))?.worse];
  };
  return { store, progress, page, pass, at, state, HOUR, again: () => new Progress(store, learning) };
}
const FOUND = ["review-problems", "finding.raised", { state: "proven" }] as const, MANY = Array.from({ length: 20 }, (_, i) => `s/t${100 + i}`);

test("a review that finds less is only called better once no more bugs got past it", () => {
  const { page, state } = watched(...FOUND);
  assert.deepEqual([page().changes[0].result.state, page().changes[0].result.bugs], ["fewer", "unknown"], "no audit can say");
  assert.deepEqual(state(71, []), ["fewer", "later", undefined], "the last tasks are still watched, and a mend can be on its way");
  assert.deepEqual(state(73, [], 5 * MIN), ["fewer", "unknown", undefined], "the audit does not go back to the tasks before");
  assert.deepEqual(state(73, ["s/t3", "s/t150"]), ["better", undefined, false], "as many as before");
  assert.equal(page().systems.find((s: any) => s.key === "reviewing").state, "fewer", "the system says no more than that either");
  assert.deepEqual(watched(...FOUND).state(73, ["s/t3", "s/t150", "s/t150"]), ["mixed", undefined, true], "one more than before");
  assert.equal(watched(...FOUND, 0, 3).page().changes[0].result.state, "more", "finding more is no worse");
});

test("bugs that got past review are a cost of any other change, and what they said stays once an audit no longer reaches back", () => {
  const { state, again } = watched("red-checks", "checks.ended", { ok: false });
  assert.deepEqual(state(71, MANY), ["better", "later", undefined]);
  assert.deepEqual(state(73, MANY), ["mixed", undefined, true]);
  for (const by of [undefined, again()]) assert.deepEqual(state(1000, [], 1000 * MIN, by), ["mixed", undefined, true], "also after a restart");
});

test("bugs are waited for from when the last task went live, and not for one that was taken out of the line", () => {
  const { store, state, pass, HOUR, again } = watched(...FOUND), car = (task: string, is: string, was = "done"): void => void (store.run("insert or ignore into swarms (id, goal, state) values ('s', 'g', 'running')"), store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, 's', ?, 't', 'b', '[]', '[]', 'code', ?)", task, task, was), store.run("insert into cars (task, sha, state) values (?, 'x', ?)", task, is));
  car("s/t150", "held"), car("s/t151", "removed"), car("s/t152", "ejected", "dropped"), car("s/t99", "queued");
  assert.deepEqual(state(500, []), ["fewer", "later", undefined], "one waits for an answer");
  // One that is on main and not live yet counts from then, and one from before the change is waited for as well.
  pass(400 * HOUR), store.event("car.live", "s/t150"), store.run("update cars set state = 'landed'");
  pass(100 * HOUR), store.event("car.landed", "s/t99");
  assert.deepEqual(state(571, []), ["fewer", "later", undefined]);
  // Where nothing can be written the page still answers, and it is written down once it can be.
  const kept = (): number => store.one("select count(*) n from events where type = 'change.watched'")!.n, says = console.error;
  store.run("pragma query_only = on"), console.error = () => {};
  try { assert.deepEqual(state(573, []), ["better", undefined, false]); } finally { store.run("pragma query_only = off"), console.error = says; }
  assert.equal(kept(), 0);
  assert.deepEqual([state(573, []), kept(), state(5000, [], 5000 * MIN, again())], [["better", undefined, false], 1, ["better", undefined, false]]);
});

test("a change that is written down again with another time counts the bugs anew", () => {
  const { progress, store, state } = watched("red-checks", "checks.ended", { ok: false }), at = (task: number): string => new Date((task + 0.5) * MIN).toISOString();
  store.run("insert into improvements (id, title, why, at, state) values (1, 'a', 'b', 0, 'accepted')"), store.run("update changes set improvement = 1");
  assert.deepEqual(state(73, MANY), ["mixed", undefined, true]);
  // Twenty of the hundred tasks after it are now before it, and they are the ones with the bugs.
  for (let i = 0; i < 20; i += 1) store.event("task.done", `s/u${i}`);
  progress.record({ title: "a", measure: "red-checks", improvement: 1, live: at(120) });
  assert.equal(state(73, MANY)[2], false);
});

test("a change that cannot be told says how much it would have taken", () => {
  const { progress, round, page, pass } = fresh();
  for (let i = 0; i < 20; i += 1) round(10, 3);
  pass(MIN), progress.record({ title: "a", measure: "red-checks", promise: 10 });
  for (let i = 0; i < 20; i += 1) round(10, 3);
  const { state, least, promised } = page().changes[0].result;
  assert.deepEqual([state, promised], ["flat", 10]);
  assert.ok(least > 30 && least < 90, `${least}`);
});

test("a promise is a whole percentage of a measure", () => {
  const { progress } = fresh();
  for (const promise of [0, 101, 2.5]) assert.throws(() => progress.record({ title: "a", measure: "red-checks", promise }), /promise is/);
  assert.throws(() => progress.record({ title: "a", promise: 5 }), /needs the measure/);
});

test("a switch of the builders' model shows as a change of its own, counts beside others, and cannot be taken back here", () => {
  const { store, progress, round, page, pass } = fresh();
  const turn = (model: string): void => store.event("worker.turn", "s/t#1", { setup: { provider: "claude", model, effort: "high", version: "2.1.0" } });
  turn("opus-1"), round(100, 5), pass(MIN), progress.record({ title: "Stop sooner", measure: "red-checks" }), round(10, 0);
  for (let i = 0; i < 3; i += 1) turn("opus-2");
  round(90, 5);
  const [found, change] = page().changes;
  assert.deepEqual([found.title, found.found, found.system, change.found, change.result.others], ["Builders on Claude: opus-2, before opus-1", true, "building", false, 1]);
  assert.throws(() => progress.undo(found.id, "worse"), /where it was made/);
});

test("a change with too little before it, or with no measure, says that it is not measured", () => {
  const { progress, round, page } = fresh();
  round(50, 1);
  progress.record({ title: "a", measure: "red-checks" }), progress.record({ title: "b" });
  round(100, 0);
  assert.deepEqual(page().changes.map((c: any) => c.result.state), ["none", "none"]);
});

test("a lesson shows how far its test is, and what the test found", () => {
  const { store, learning, round, page } = fresh();
  round(100, 0);
  const id = learning.remember("lesson", "Stop when stuck", "orchestrator", "red-checks"), old = learning.remember("lesson", "Older words", "orchestrator", "sent-back");
  store.run("update memory set tested = null, helped = 0, state = 'retired' where id = ?", old);
  store.event("lesson.split", "s/x", { group: "g", with: [id], without: [] }), store.event("task.done", "s/x");
  const of = (i: number) => page().lessons.find((l: any) => l.id === i);
  assert.deepEqual([of(id).state, of(id).has, of(id).not, of(old).state, of(old).before], ["test", 1, 0, "dropped", undefined]);
  const found = (tested: string, was: string): string => {
    store.run("update memory set figures = ?, tested = ?, state = ? where id = ?", JSON.stringify({ state: tested === "on" ? "unsure" : tested, each: 100, with: 0.2, without: 0.5 }), tested, was, id);
    return of(id).state;
  };
  assert.deepEqual([found("on", "active"), found("better", "active"), found("worse", "retired"), found("unsure", "retired")], ["unsure", "kept", "dropped", "flat"]);
  assert.deepEqual([found("worse", "active"), found("on", "retired")], ["worse", "dropped"], "brought back it still made things worse, and one taken away in its test was never judged"), found("unsure", "retired");
  assert.deepEqual([of(id).before, of(id).after, of(id).unit], [50, 20, "in 100 tasks"]);
  store.run("update memory set measure = 'agent-minutes' where id = ?", id);
  assert.equal(`${of(id).what} ${of(id).unit}`, "builder minutes a task");
  assert.equal(of(learning.remember("lesson", "Batches wait for nothing", "orchestrator", "queue-trouble")).state, "none", "one that cannot be tested is not called kept");
});

test("changes that went live together are named beside each other", () => {
  const { progress, page, pass } = fresh();
  pass(100 * MIN);
  progress.record({ title: "a", measure: "red-checks" }), progress.record({ title: "b", measure: "red-checks" });
  pass(10 * MIN), progress.record({ title: "c", measure: "red-checks" });
  assert.deepEqual(page().changes.map((c: any) => [c.title.toLowerCase(), c.beside.map((b: any) => b.title)]), [["c", []], ["a", ["B"]], ["b", ["A"]]]);
});

test("a built suggestion shows once: by its mark, and by what was written down once it is", () => {
  const { learning, progress, page, at, pass } = fresh();
  pass(MIN);
  const id = learning.suggest("BUILD FIRST: shorter words", "too long");
  learning.settle(id, "accepted", "orchestrator", "yes"), learning.settle(id, "built", "orchestrator", "commit 1");
  assert.deepEqual(page().changes.map((c: any) => [c.id, c.title, c.marked]), [[`idea-${id}`, "Shorter words", true]]);
  progress.record({ title: "Shorter words", improvement: id, live: at() }), progress.record({ title: "Short words", improvement: id, live: at() });
  assert.deepEqual(page().changes.map((c: any) => [c.id, c.title, c.marked]), [["change-1", "Short words", false]]);
});

test("an improvement keeps its number once it is live, whoever wrote it down, and a change that is none has no number", () => {
  const { learning, progress, page, at, pass } = fresh();
  pass(MIN);
  const [a, b] = ["One thing to do", "Another matter"].map((t) => learning.suggest(t, "why"));
  [a, b].forEach((i) => (learning.settle(i, "accepted", "orchestrator", "yes"), learning.settle(i, "built", "orchestrator", "commit")));
  progress.record({ title: "One thing", improvement: a, live: at() }), progress.record({ title: "Something else", live: at() });
  assert.deepEqual(Object.fromEntries(page().changes.map((c: any) => [c.title, c.improvement])), { "One thing": a, "Another matter": b, "Something else": undefined });
});

test("each improvement stands under a part of Hamlet: the one it was given, or else one by its words", () => {
  const { learning, progress, page } = fresh();
  const given = learning.suggest("Look at the tracker", "why", false, "room"), other = learning.suggest("Ask for looks at a screen only when it can alter", "why"), asked = progress.ask("Be nicer");
  [given, other].forEach((i) => learning.settle(i, "accepted", "orchestrator", "yes"));
  const parts = (): object => Object.fromEntries(page().waiting.map((i: any) => [i.id, i.part]));
  assert.deepEqual(parts(), { [given]: "room", [other]: "screens", [asked]: "hamlet" }, "what has no word of any part still has a place");
  learning.group([other, asked], "building");
  assert.deepEqual(parts(), { [given]: "room", [other]: "building", [asked]: "building" });
  assert.throws(() => learning.group([given, 99], "live"), /no improvement/);
  assert.throws(() => learning.suggest("a", "b", false, "toString"), /part is one of/);
  assert.equal((parts() as any)[given], "room", "all or none");
  assert.ok(page().waiting.every((i: any) => page().parts[i.part]), "each part has a name on the page");
});

test("what does not fit is refused by name", () => {
  const { progress } = fresh();
  assert.throws(() => progress.record({ title: "a", system: "x", measure: "y", problem: "z", live: "noon", improvement: 9 }), (e: Refused) => e.problems.length === 5);
  assert.throws(() => progress.record({ title: "a", live: "2999-01-01T00:00:00Z" }), /has been/);
});

test("what the owner asks for or moves is built next, and what is built cannot be moved", () => {
  const { learning, progress, page } = fresh();
  const [a, b] = ["One thing to do", "Another matter"].map((t) => learning.suggest(t, "why"));
  [a, b].forEach((i) => learning.settle(i, "accepted", "orchestrator", "yes"));
  const asked = progress.ask("Show the weather\nin every city");
  const order = (): number[] => page().waiting.map((i: any) => i.id);
  assert.deepEqual(order(), [asked, a, b]);
  progress.top(b);
  assert.deepEqual([order(), learning.improvements("accepted").map((i) => i.id)], [[b, asked, a], [b, asked, a]], "the session that builds them reads the same order");
  learning.settle(b, "built", "orchestrator", "commit");
  assert.throws(() => progress.top(b), /not waiting/);
  assert.throws(() => progress.ask("  "), Refused);
});

test("a change that is to be taken back goes to the top, is asked for once, and says when it is out", () => {
  const { learning, progress, page, pass } = fresh();
  pass(MIN);
  const idea = learning.suggest("Louder bells", "quiet");
  learning.settle(idea, "accepted", "orchestrator", "yes"), learning.settle(idea, "built", "orchestrator", "commit 7");
  assert.throws(() => progress.undo("change-9", "bad"), /no change/);
  const asked = progress.undo(`idea-${idea}`, "too loud"), [first] = page().waiting;
  assert.deepEqual([first.id, first.title], [asked, "Take back: Louder bells"]);
  assert.match(first.why, /too loud\nWhere it is: commit 7/);
  assert.deepEqual(page().changes.map((c: any) => [c.id, c.result.state]), [["change-1", "undoing"]]);
  assert.throws(() => progress.undo("change-1", "again"), /already/);
  learning.settle(asked, "built", "orchestrator", "commit 8");
  assert.deepEqual(page().changes.map((c: any) => [c.id, c.result.state]), [["change-1", "undone"]], "taking it back is no change of its own");
});

test("what went live since the last visit is new for the whole of this visit", () => {
  const { progress, page, pass } = fresh();
  pass(100 * MIN), progress.record({ title: "a" });
  assert.equal(page().changes[0].fresh, false, "on a first visit nothing is");
  progress.seen(), pass(100 * MIN), progress.record({ title: "b" });
  const news = () => page().changes.map((c: any) => c.fresh);
  progress.seen();
  assert.deepEqual(news(), [true, false]);
  pass(5 * MIN), progress.seen();
  assert.deepEqual(news(), [true, false], "coming back at once is the same visit");
  pass(60 * MIN), progress.seen();
  assert.deepEqual(news(), [false, false]);
});

test("a system sets its last hundred tasks beside the hundred before, and the biggest problem names what is tried", () => {
  const { store, progress, page, round } = fresh();
  round(100, 80);
  assert.equal(page().systems[0].state, "early");
  round(100, 20);
  const checks = page().systems[0].lines.find((l: any) => l.name === "Failed checks");
  assert.deepEqual([checks.before, checks.after, checks.state, checks.unit], [80, 20, "better", "in 100 tasks"]);
  assert.equal(page().systems[0].state, "unsure", "with none on either side nothing can be told");
  assert.equal(page().problem, null);
  ["A finding is still open after the fix:\n- x", "2 findings are still open after the fix:\n- y", "it ran out of time", "odd"].forEach((why) => store.event("attempt.failed", "s/a#1", { why }));
  progress.record({ title: "Stronger help", problem: "fixes" });
  assert.deepEqual(page().problem, { key: "fixes", name: "Fixes that don't settle what the review found", times: 2, of: 4, days: 3, trying: { id: "change-1", title: "Stronger help" } });
});
