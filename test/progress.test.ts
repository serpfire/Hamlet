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
  const result = { state: "better", before: 60, after: 10, what: "failed checks", unit: "in 100 tasks", tasks: 100, others: 1 };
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
