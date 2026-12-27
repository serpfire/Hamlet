import assert from "node:assert/strict";
import { test } from "node:test";
import { causesOf } from "../src/causes.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import { chance, verdict } from "../src/luck.ts";
import { Store } from "../src/store.ts";

function fresh() {
  const store = new Store(":memory:", () => 0), learning = new Learning(new Engine(store, RULES)), reports: string[] = [];
  learning.onReport = (r) => void reports.push(r);
  let n = 0;
  const brief = (id: string, over: object = {}): number[] => {
    let ids: readonly number[] = [];
    learning.brief("nothing alike", (told) => (ids = told), { task: id, attempt: `${id}#1`, first: true, resumed: false, ...over });
    return [...ids];
  };
  /** A task that begins, and the lessons it is told. `trial` is its side in a trial of rules. */
  const begin = (trial?: 0 | 1): { id: string; told: number[] } => {
    const id = `s/t${(n += 1)}`;
    if (trial !== undefined) store.event("trial.entered", id, { trial: "least", has: trial, kind: "other" });
    return { id, told: brief(id) };
  };
  /** So many tasks one after another. `cost` says how often each one fails. */
  const run = (tasks: number, cost: (told: boolean, i: number) => number, id: number): void => {
    for (let i = 0; i < tasks; i += 1) {
      const t = begin(), times = cost(t.told.includes(id), i);
      for (let f = 0; f < times; f += 1) store.event("attempt.failed", `${t.id}#1`, { why: "it ran out of time" });
      store.event("task.done", t.id);
    }
  };
  const is = (id: number) => { const m = store.one("select state, tested, helped from memory where id = ?", id)!; return [m.state, m.tested, m.helped]; };
  return { store, learning, reports, begin, brief, run, is };
}
const lesson = (l: Learning, text: string, measure = "failed-attempts", planner = false): number => l.remember("lesson", text, "orchestrator", measure, null, planner);

test("luck is told from a real difference, and the same numbers always get the same verdict", () => {
  const many = Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? 1 : 0)), few = many.map((x, i) => (i % 9 === 0 ? x : 0));
  assert.equal(verdict(many, few), "better");
  assert.equal(verdict(few, many), "worse");
  assert.equal(verdict(many, many), "unsure");
  assert.equal(verdict([], []), "unsure");
  assert.equal(verdict(many, many.map((x, i) => (i === 3 ? 30 : x))), "unsure", "one task that goes very wrong proves nothing");
  assert.deepEqual(chance(many, few), chance(many, few));
  assert.deepEqual(chance([0, 0], [0, 0]), { low: 1, high: 1 });
});

test("every second task is told a lesson, evenly inside a trial of rules, and lessons that begin together are split apart", () => {
  const { learning, begin, store } = fresh();
  const a = lesson(learning, "Read the whole file before a change"), b = lesson(learning, "Wait for nothing that can run alone", "red-checks");
  const tasks = Array.from({ length: 120 }, (_, i) => { const trial = ([1, 0, undefined] as const)[i % 3]; return { trial, ...begin(trial) }; });
  for (const id of [a, b]) for (const side of [1, 0, undefined]) assert.equal(tasks.filter((t) => t.trial === side && t.told.includes(id)).length, 20);
  const both = tasks.filter((t) => t.told.includes(a) && t.told.includes(b)).length;
  assert.ok(both > 15 && both < 45, `${both} of 120 are told both`);
  assert.equal(store.all("select 1 from events where type = 'lesson.split'").length, 120);
});

test("a task keeps its side, one that had begun before stays out, and what is kept from a task stays unseen in a search", () => {
  const { learning, begin, brief, store } = fresh();
  const early = begin(), id = lesson(learning, "Parquet readers close their files");
  assert.deepEqual([brief(early.id, { first: false }), brief(early.id, { attempt: `${early.id}#2` }), brief(early.id, { resumed: true })], [[], [], []]);
  const some = [begin(), begin()], told = some.find((t) => t.told.includes(id))!, not = some.find((t) => !t.told.includes(id))!;
  assert.deepEqual([brief(told.id, { attempt: `${told.id}#2`, first: false }), brief(not.id, { attempt: `${not.id}#2`, first: false })], [[id], []]);
  assert.deepEqual([told, not].map((t) => learning.search("parquet readers close files", `${t.id}#1`).length), [1, 0]);
  assert.doesNotMatch(learning.brief("parquet readers close files"), /Parquet/, "the planner would write it into briefs of both sides");
  learning.tests.switch(false, "owner");
  assert.deepEqual([brief(told.id), brief(not.id), begin().told], [[id], [id], [id]], "with the tests off every builder is told");
  assert.equal(store.all("select 1 from events where type = 'lesson.split'").length, 2);
  learning.tests.switch(true, "owner");
  assert.deepEqual(brief(not.id), []);
});

test("a lesson is judged at 100 tasks a side, and only a clear difference keeps it", () => {
  const r = fresh(), good = lesson(r.learning, "Stop early when stuck");
  r.run(190, (told, i) => (told ? 0 : 1 + (i % 2)), good), r.learning.look();
  assert.deepEqual(r.is(good), ["active", "on", null], "too few to look at");
  r.run(14, (told, i) => (told ? 0 : 1 + (i % 2)), good), r.learning.look();
  assert.deepEqual(r.is(good), ["active", "better", 1]);
  assert.match(r.reports.at(-1)!, /Kept, it helps: "Stop early when stuck" \(failed-attempts: 0\.00 a task in 100 with it, 1\.\d\d in 100 without\)/);
  const bad = lesson(r.learning, "Always start again from nothing");
  r.run(204, (told) => (told ? 1 : 0), bad), r.learning.look();
  assert.deepEqual(r.is(bad), ["retired", "worse", 0]);
});

test("what cannot be told at 100 goes on to 200, and is not kept without a clear difference", () => {
  const r = fresh(), id = lesson(r.learning, "Name things well"), same = (): number => 1;
  const looks = (): number => r.store.all("select 1 from events where type = 'lesson.judged'").length;
  r.run(204, same, id), r.learning.look();
  assert.deepEqual(r.is(id), ["active", "on", null]);
  assert.match(r.reports.at(-1)!, /Can't tell yet, so the test goes on to 200 tasks a side: "Name things well"[\s\S]*Lessons in a test:\n- failed-attempts: "Name things well"/);
  r.run(20, same, id), r.learning.look();
  assert.equal(looks(), 1, "it is not looked at again before it has 200");
  r.run(184, same, id), r.learning.look();
  assert.deepEqual([r.is(id), looks()], [["retired", "unsure", 0], 2]);
  assert.match(r.store.one("select why from memory where id = ?", id)!.why, /^no clear difference: failed-attempts/);
});

test("a lesson that no split of tasks can show is not tested, so nothing retires it, and one for the planner is told to no builder", () => {
  const r = fresh();
  const id = lesson(r.learning, "Give a task a dependency only when it needs one", "failed-attempts", true), plans = lesson(r.learning, "Say which file holds the list", "plan-gaps"), queue = lesson(r.learning, "Batches wait for nothing", "queue-trouble");
  assert.equal(r.store.one("select planner from memory where id = ?", plans)!.planner, 1);
  assert.deepEqual(r.begin().told, [queue], "every builder is told the one that is for builders");
  const brief = r.learning.brief("anything");
  assert.match(brief, /Give a task a dependency/), assert.match(brief, /Say which file/);
  r.run(420, () => 1, 0), r.learning.look();
  assert.deepEqual([id, plans, queue].map(r.is), Array(3).fill(["active", null, null]));
  assert.equal(r.store.all("select 1 from events where type = 'lesson.judged'").length, 0);
});

test("the lessons that were kept on 20 tasks are tested again, once, as are those an older Hamlet saves later, but for those that no split can show", () => {
  const { store, learning, is } = fresh(), old = lesson(learning, "An older lesson"), gone = lesson(learning, "One that was dropped before"), queue = lesson(learning, "Batches wait for nothing", "queue-trouble");
  store.run("update memory set tested = null, helped = 1, before = 1, after = 0.9"), learning.retire(gone, "no use");
  learning.tests.again();
  assert.deepEqual([is(old), is(gone), is(queue)], [["active", "on", 1], ["retired", null, 1], ["active", null, 1]], "an older Hamlet still reads it as kept");
  store.run("update memory set tested = 'better' where id = ?", old), learning.tests.again();
  assert.equal(is(old)[1], "better");
  const later = lesson(learning, "Saved by an older Hamlet in between"), plans = lesson(learning, "Say which file holds the list", "plan-gaps");
  store.run("update memory set tested = null, planner = 0 where id in (?, ?)", later, plans), learning.tests.again();
  assert.deepEqual([is(later)[1], is(plans)[1], store.one("select planner from memory where id = ?", plans)!.planner], ["on", null, 1]);
});

test("looking for events by type and part of a ref never takes the index that is for all of one type", () => {
  const plan = (sql: string): string => fresh().store.all(`explain query plan ${sql}`).map((r) => r.detail).join();
  assert.match(plan("select 1 from events where type = 'checks.ended' and ref glob 's/a#1:check:*' order by seq desc limit 1"), /events_of/);
  assert.match(plan("select 1 from events where seq > 0 and type = 'task.done' and seq > 5"), /events_by/);
});

test("one brought back is tested if it never was, and one that a test retired is not tested again", () => {
  const { store, learning, is } = fresh(), id = lesson(learning, "Read the plan first");
  store.run("update memory set tested = null"), learning.retire(id, "it did not help"), learning.restore(id);
  assert.deepEqual(is(id), ["active", "on", null]);
  store.run("update memory set tested = 'unsure', helped = 0"), learning.retire(id, "no clear difference"), learning.restore(id);
  assert.deepEqual(is(id), ["active", "unsure", 0]);
});

test("switching the tests off and on starts them over, since every builder was told meanwhile", () => {
  const { store, learning, begin } = fresh(), id = lesson(learning, "Read the plan first"), tasks = [begin(), begin()];
  const done = (): number => { const { told, not } = learning.tests.finished(id); return told.length + not.length; };
  learning.tests.switch(false, "owner"), learning.tests.switch(true, "owner");
  tasks.forEach((t) => store.event("task.done", t.id));
  assert.equal(done(), 0, "one of them may have been told what it was not to be told");
  store.event("task.done", begin().id);
  assert.equal(done(), 1);
  learning.tests.switch(true, "owner");
  assert.equal(done(), 1, "on when it is on changes nothing");
});

test("causes are put together whatever file or number they name, the most common first", () => {
  const event = (type: string, ref: string, data: object) => ({ type, ref, data: JSON.stringify(data) });
  const got = causesOf([
    event("attempt.failed", "s/a#1", { why: "the work it builds on (ab12) no longer fits on main: src/a.ts" }), event("attempt.failed", "s/b#1", { why: "it ran out of time" }),
    event("attempt.failed", "s/c#1", { why: "the work it builds on (9f3) no longer fits on main: src/b.ts" }), event("attempt.failed", "s/d#1", {}),
  ]);
  assert.deepEqual(got.map((c) => [c.name, c.times]), [["work it builds on no longer fits on", 2], ["it ran out of time", 1], ["no reason given", 1]]);
  assert.equal(got[0].examples[1], "s/c#1: the work it builds on (9f3) no longer fits on main: src/b.ts");
  const found = causesOf(Array.from({ length: 5 }, (_, i) => event("finding.raised", `s/${i}`, { reviewer: "ux", file: "a.vue", problem: "x".repeat(400) })));
  assert.deepEqual([found[0].name, found[0].times, found[0].examples.length], ["found by the ux reviewer", 5, 3]);
  assert.match(found[0].examples[0], /^s\/0: a\.vue: x+$/);
});
