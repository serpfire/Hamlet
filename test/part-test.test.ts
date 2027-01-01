// A part of Hamlet left out of every second task, or a new one added to it: who may start that, who is on which side, and what may be said in the end.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Escaped } from "../src/audit/run.ts";
import { Bites } from "../src/bites.ts";
import { Checks } from "../src/checks.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import { hardWords, HOW_TO_TRY } from "../src/hard.ts";
import { ideaOf } from "../src/loop.ts";
import { chance, LUCK } from "../src/luck.ts";
import { SAME, under } from "../src/marks.ts";
import { leftOut, partOn, PartTests, told } from "../src/part-test.ts";
import { PlanReader } from "../src/plan-reader.ts";
import { PLAN_RULES, type Planning, ruleOn, type PlanRule } from "../src/planning.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject, type Project } from "../src/project.ts";
import type { Repo } from "../src/repo.ts";
import type { Reviews } from "../src/review.ts";
import { Store } from "../src/store.ts";

const DAY = 86_400_000;
const project = { planning: Object.fromEntries(PLAN_RULES.map((r) => [r, true])), reviewers: [{ name: "security", focus: "What a stranger could do." }, { name: "ux", focus: "What people see." }] } as unknown as Project;

function fresh() {
  let now = 1000, n = 0, bugs: Escaped | null = null;
  const store = new Store(":memory:", () => now), engine = new Engine(store, RULES), learning = new Learning(engine);
  const planning = { switch: (rule: string, on: boolean, by: string): void => (store.set(`planning.off.${rule}`, on ? null : by), store.event("planning.switched", rule, { on, by })) };
  const given = { store, project, ideaOf, planning, perTask: (measure: string, since: number) => learning.perTask(measure, since), escaped: () => bugs }, tests = new PartTests(given);
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')");
  const add = (kind: "" | "quick" = ""): string => {
    const key = `t${(n += 1)}`, id = `s/${key}`;
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, 's', ?, ?, 'b', '[]', '[]', ?, 'open')", id, key, key, kind || "build");
    return id;
  };
  const red = (task: string, times = 1): void => { for (let i = 0; i < times; i += 1) store.event("checks.ended", `${task}#1:check:1`, { ok: false }); };
  /** So many tasks on which the part would act, one after another. `cost` gives the red checks of each. */
  const run = (part: string, tasks: number, cost: (has: boolean, i: number) => number, more: (task: string, has: boolean) => void = () => {}): void => {
    for (let i = 0; i < tasks; i += 1) {
      const task = add(), has = part.startsWith("idea:") ? partOn(store, part, task) : !leftOut(store, part, task);
      red(task, cost(has, i)), more(task, has), store.event("task.done", task);
    }
  };
  /** An idea as the finder leaves it, and built. */
  const idea = (over: object = {}, built = true): string => {
    const id = learning.suggest(`Idea ${(n += 1)}`, "why"), part = `idea:${id}`;
    store.event("idea.written", String(id), { measure: "red-checks", percent: 40, worse: "It takes longer.", part, seqs: [1], ...over });
    if (built) learning.settle(id, "built", "owner");
    return part;
  };
  const all = (type: string): any[] => store.all("select ref, data from events where type = ? order by seq", type).map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));
  const end = (part: string) => tests.results().find((r) => r.part === part);
  return { store, engine, learning, tests, given, add, red, run, idea, all, end, pass: (ms: number) => void (now += ms), at: () => now, escaped: (e: Escaped | null) => void (bugs = e) };
}
const often = (i: number): number => (i % 2 === 0 ? 2 : 1), seldom = (i: number): number => (i % 10 === 0 ? 1 : 0);

test("a task joins where the part would act and keeps its side, also for a new class on the same store, and one from before the test stays out", () => {
  const { store, tests, given, add, all } = fresh(), early = add();
  store.event("task.started", early);
  tests.start("near", "owner");
  const side = new Map(Array.from({ length: 20 }, () => add()).map((task) => [task, leftOut(store, "near", task)]));
  assert.equal([...side.values()].filter(Boolean).length, 10);
  new PartTests(given).judge();
  assert.equal(new PartTests(given).running().length, 1);
  for (const [task, out] of side) assert.equal(leftOut(store, "near", task), out), assert.equal(ruleOn(project, store, "near", task), !out);
  assert.deepEqual([leftOut(store, "near", early), leftOut(store, "near", "no/task"), leftOut(store, "hard", add())], [false, false, false]);
  assert.equal(all("part.side").length, 20, "each side is written down once, and none for the others");
  tests.stop("near", "relay:1");
  assert.ok([...side.keys()].every((task) => !leftOut(store, "near", task)), "a test that was stopped leaves the part on for all");
  tests.start("near", "owner");
  for (const task of side.keys()) leftOut(store, "near", task);
  assert.equal(all("part.side").length, 40, "a second test splits anew");
});

test("the sides are even within a trial of rules and for quick work, and tests that run at once do not line up with each other or with a lesson's", () => {
  const { store, learning, tests, add, idea } = fresh(), lesson = learning.remember("lesson", "Read the whole file before a change", "orchestrator", "failed-attempts", null, false), mine = idea({ measure: "agent-minutes" });
  for (const part of ["near", "reviewer:ux", mine]) tests.start(part, "owner");
  const tasks = Array.from({ length: 400 }, (_, i) => {
    const kind = i % 4 === 0 ? "quick" : "", id = add(kind), trial = ([1, 0, undefined] as const)[i % 3];
    if (trial !== undefined) store.event("trial.entered", id, { trial: "least", has: trial, kind: "other" });
    let had: readonly number[] = [];
    learning.brief("nothing alike", (ids) => (had = ids), { task: id, attempt: `${id}#1`, first: true, resumed: false });
    return { group: `${kind} ${trial}`, sides: [leftOut(store, "near", id), leftOut(store, "reviewer:ux", id), partOn(store, mine, id), had.includes(lesson)] };
  });
  for (const group of new Set(tasks.map((t) => t.group))) for (const i of [0, 1, 2, 3]) {
    const of = tasks.filter((t) => t.group === group), on = of.filter((t) => t.sides[i]).length;
    assert.ok(Math.abs(2 * on - of.length) <= 1, `${group}: ${on} of ${of.length}`);
  }
  for (const [i, j] of [[0, 1], [0, 2], [1, 2], [0, 3], [1, 3], [2, 3]]) {
    const both = tasks.filter((t) => t.sides[i] === t.sides[j]).length;
    assert.ok(both > 150 && both < 250, `${i} and ${j} agree on ${both} of 400`);
  }
});

test("while no test runs a planning rule is asked the same with a task as without one", () => {
  const { store, add, all } = fresh(), task = add();
  for (const rule of PLAN_RULES) {
    assert.deepEqual([ruleOn(project, store, rule, task), ruleOn(project, store, rule)], [true, true], rule);
    assert.equal(ruleOn({ planning: {} } as Project, store, rule, task), false);
    store.set(`planning.off.${rule}`, "owner");
    assert.deepEqual([ruleOn(project, store, rule, task), ruleOn(project, store, rule)], [false, false], rule);
  }
  assert.equal(all("part.side").length, 0);
});

test("only the owner's own tap starts a test and keeps its result", () => {
  const { store, tests, run } = fresh();
  for (const by of ["orchestrator", "session:1", "relay:1", "owner "]) assert.throws(() => tests.start("near", by), /only [Tt]he owner starts/);
  tests.start("near", "owner");
  assert.throws(() => tests.keep("near", "owner"), /has come to its end/);
  run("near", 400, () => 0), tests.judge(), tests.judge();
  for (const by of ["orchestrator", "session:1", "relay:1"]) assert.throws(() => tests.keep("near", by), /only [Tt]he owner keeps/);
  assert.equal(ruleOn(project, store, "near"), true, "until it is kept the rule is on for all");
  tests.keep("near", "owner");
  assert.equal(ruleOn(project, store, "near"), false);
  assert.throws(() => tests.start("near", "owner"), /it is not on/);
  assert.throws(() => tests.stop("near", "relay:1"), /only [Tt]he owner takes back/);
  tests.stop("near", "owner");
  assert.equal(ruleOn(project, store, "near"), true);
});

test("a part that acts before a task has its number is not tested, and one place has one test at a time", () => {
  const { tests, idea } = fresh(), no = (part: string, why: RegExp): void => assert.throws(() => tests.start(part, "owner"), why, part);
  for (const rule of ["tests", "lists", "cases", "scope"]) no(rule, /before a task has its number/);
  no("gaps", /it only counts/), no("reviewer:nobody", /no reviewer has that name/), no("spelling", /a part is a planning rule/), no("constructor", /a part is/);
  tests.start("near", "owner");
  no("near", /in a test already/), no("bites", /near is in a test at the same place/), no("base", /same place/);
  tests.start("reviewer:ux", "owner");
  no("reviewer:security", /same place/), no("seen", /same place/), no("before", /same place/);
  tests.start("hard", "owner"), no("reader", /3 tests run already/);
  tests.stop("near", "orchestrator"), tests.start("reader", "owner");
  no(idea(), /3 tests run already/);
  assert.deepEqual(tests.running().map((t) => [t.part, t.place]), [["reviewer:ux", "review"], ["hard", "build"], ["reader", "plan"]]);
});

test("a reviewer is never left out when it is the only one who reads the code, also when the others were left out before", async () => {
  const start = (reviewers: object[], off: string[] = []) => { const r = fresh(), tests = new PartTests({ ...r.given, project: { ...project, reviewers } as unknown as Project }); off.forEach((name) => r.store.set(`part.off.reviewer:${name}`, "owner")); return { ...r, tests }; };
  const two = [{ name: "security" }, { name: "ux" }];
  for (const [reviewers, off] of [[[{ name: "security" }], []], [[{ name: "security" }, { name: "ux", pictures: true }], []], [[{ name: "security" }, { name: "ux", shadow: true }], []], [two, ["ux"]]] as const) assert.throws(() => start([...reviewers], [...off]).tests.start("reviewer:security", "owner"), /reviewer:security cannot be tested: no other reviewer reads the code, so every second task would land unread/);
  start(two).tests.start("reviewer:security", "owner"), start([{ name: "security" }, { name: "ux", pictures: true }]).tests.start("reviewer:ux", "owner");
  // The other one was kept out after this test began.
  const r = start(two);
  r.tests.start("reviewer:security", "owner"), r.run("reviewer:security", 400, () => 0), r.tests.judge(), r.tests.judge(), r.store.set("part.off.reviewer:ux", "owner");
  assert.throws(() => r.tests.keep("reviewer:security", "owner"), /cannot be left out: no other reviewer reads the code/);
});

test("a removal that brings clearly more red checks ends worse, cannot be kept, and leaves the part on for all", () => {
  const r = fresh();
  for (const model of ["an-older-one", "a-builder", null]) r.store.event("worker.turn", "s/x#1", { setup: { model } });
  r.tests.start("near", "owner");
  r.run("near", 199, (has, i) => (has ? seldom(i) : often(i))), r.tests.judge();
  assert.deepEqual([r.all("part.judged").length, r.all("part.ended").length], [0, 0], "it isn't looked at before it has 100 on each side");
  r.run("near", 3, (has, i) => (has ? seldom(i) : often(i))), r.tests.judge();
  const end = r.end("near")!;
  assert.deepEqual([end.state, end.each, end.kept, end.model, end.main, end.bugs], ["worse", 100, false, "a-builder", null, "later"]);
  assert.match(told(end).join("\n"), /^Went up without it: red checks: 0\.\d\d a task with it, 1\.\d\d without\.\nThere were too few to show a rise in failed tries, changes sent back, builds sent back by a review\.\n/);
  assert.throws(() => r.tests.keep("near", "owner"), /made things worse/);
  assert.ok(ruleOn(project, r.store, "near", r.add()) && ruleOn(project, r.store, "near", r.add()));
});

test("a removal that shows no harm is never called better or safe, says what rise would have shown, and what the part itself used", () => {
  const r = fresh(), used = (task: string, has: boolean): void => { if (has) r.store.event("worker.review", `${task}#1`, { reviewer: "ux", tokens: 1_000_000, ms: 60_000 }); };
  // What it used before the test counts for nothing, not even on the first two tasks that then join, one on each side.
  for (const early of ["s/early", "s/t1", "s/t2"]) r.store.event("worker.review", `${early}#1`, { reviewer: "ux", tokens: 9_000_000, ms: 9_000_000 });
  r.tests.start("reviewer:ux", "owner");
  // It even looks better without it. A split of tasks is no proof of that, and nobody promised it.
  const cost = (has: boolean, i: number): number => (has ? often(i) : seldom(i));
  r.run("reviewer:ux", 200, cost, used), r.tests.judge(), r.tests.judge();
  assert.deepEqual([r.end("reviewer:ux"), r.all("part.judged").length], [undefined, 1], "at 100 it goes on, and is not looked at again before 200");
  assert.equal(r.tests.sides(r.tests.running()[0]).aim, 200);
  r.run("reviewer:ux", 220, cost, used), r.tests.judge();
  const end = r.end("reviewer:ux")!, words = told(end).join("\n");
  assert.deepEqual([end.state, end.each, end.saved], ["no harm seen", 200, { tokens: 200_000_000, minutes: 200 }]);
  assert.match(words, /^No harm was seen in 200 tasks a side\. The smallest rise that would most likely have been seen is about 41% in red checks\. A smaller one can be there\. There were too few to show a rise in failed tries/);
  assert.match(words, /What it used on the 200 tasks that had it: 200\.0 million tokens and 200 minutes/);
  assert.doesNotMatch(words, /safe|better/i);
  r.tests.keep("reviewer:ux", "owner");
  assert.equal(leftOut(r.store, "reviewer:ux", r.add()), true);
  assert.equal(r.end("reviewer:ux")!.kept, true);
});

/** Red checks on so many of 200 tasks a side, spread evenly. */
const on = (withIt: number, without: number) => { const n = { true: 0, false: 0 }; return (has: boolean): number => ((n[`${has}`]++ * (has ? withIt : without)) % 200 < (has ? withIt : without) ? 1 : 0); };
const ones = (n: number): number[] => Array.from({ length: 200 }, (_, i) => (i < n ? 1 : 0));

test("each guard has its share of the luck that one measure is given, and the rise that would have shown is worked out with the same", () => {
  const p = chance(ones(20), ones(36)).high;
  assert.ok(p > LUCK / 3 && p < LUCK, `alone it would count as harm: ${p}`);
  const out = fresh(), added = fresh(), part = added.idea({ measure: "agent-minutes" }), cost = on(20, 36);
  out.tests.start("near", "owner"), out.run("near", 200, cost), out.tests.judge(), out.run("near", 200, cost), out.tests.judge();
  const end = out.end("near")!, guard = (e: typeof end, name: string) => e.guards.find((g) => g.measure === name)!;
  assert.deepEqual([end.state, guard(end, "red-checks").state, guard(end, "red-checks").with, guard(end, "red-checks").without], ["no harm seen", "unsure", 0.1, 0.18]);
  // By hand: 56 of 400 is a spread of 0.1241, and the bar lies at 2.432 of these with 0.84 on top, so 0.4060 each way: 2 x 0.4060 / (1 - 0.4060).
  assert.ok(Math.abs(guard(end, "red-checks").rise! - 1.3672) < 0.002, String(guard(end, "red-checks").rise));
  assert.equal(guard(end, "failed-attempts").rise, null);
  added.tests.start(part, "owner");
  const more = on(36, 20);
  for (let i = 0; i < 2; i += 1) added.run(part, 200, more), added.tests.judge();
  assert.deepEqual([added.end(part)!.state, guard(added.end(part)!, "red-checks").state], ["unsure", "unsure"]);
  // An idea that is to lower one of the four has three guards left, and each of these a larger share.
  const three = fresh(), mine = three.idea({ measure: "failed-attempts" });
  three.tests.start(mine, "owner");
  for (let i = 0; i < 2; i += 1) three.run(mine, 200, on(20, 20)), three.tests.judge();
  assert.ok(Math.abs(guard(three.end(mine)!, "red-checks").rise! - 1.8135) < 0.002, String(guard(three.end(mine)!, "red-checks").rise));
});

test("an idea is judged by what was written down before it was built, and never by what is said at its start", () => {
  const r = fresh(), no = (part: string, why: RegExp): void => assert.throws(() => r.tests.start(part, "owner"), why, part);
  const bare = `idea:${r.learning.suggest("No figures", "why")}`, open = r.idea({}, false), out = r.idea({ part: "near" }), none = r.idea({ part: null }), late = r.idea();
  r.store.event("idea.written", late.slice(5), { measure: "failed-attempts", percent: 1, worse: "x", part: late, seqs: [1] });
  no(bare, /nothing was written down/), no("idea:999", /nothing was written down/), no("idea:near", /nothing was written down/), no(open, /not built yet/), no(out, /it takes out near, so test that/), no(none, /no part of its own/), no(late, /only after it was built/);
  no(r.idea({ measure: "queue-trouble" }), /no split of tasks can show/);
  const good = r.idea();
  (r.tests.start as (...all: unknown[]) => void)(good, "owner", { measure: "agent-minutes", percent: 1 });
  assert.deepEqual(r.all("part.testing"), [{ ref: good, by: "owner", place: "check", measure: "red-checks", percent: 40 }]);
  assert.equal(partOn(r.store, late, r.add()), false, "an idea that is in no test is on for nobody");
  // Written anew while the test runs, it counts for nothing: the test ends.
  r.store.event("idea.written", good.slice(5), { measure: "failed-attempts", percent: 1, worse: "x", part: good, seqs: [1] }), r.tests.judge();
  assert.deepEqual([r.end(good)!.state, r.end(good)!.main], ["stopped", null]);
});

test("an idea ends better, at a cost, worse, or unsure, and is on for all once the owner keeps it", () => {
  const ends = (cost: (has: boolean, i: number) => number, more?: (r: ReturnType<typeof fresh>, task: string, has: boolean) => void) => {
    const r = fresh(), part = r.idea();
    r.tests.start(part, "owner");
    for (let n = 0; n < 2; n += 1) r.run(part, 202, cost, (task, has) => more?.(r, task, has)), r.tests.judge();
    return { ...r, part, end: r.end(part)! };
  };
  const good = ends((has, i) => (has ? seldom(i) : often(i))), fails = (r: ReturnType<typeof fresh>, task: string, has: boolean): void => { if (has) r.store.event("attempt.failed", `${task}#1`, { why: "it ran out of time" }); };
  assert.deepEqual([good.end.state, good.end.each, good.end.main!.measure, good.end.percent, good.end.saved], ["better", 100, "red-checks", 40, null]);
  assert.match(told(good.end)[0], /^red checks: 0\.\d+ a task with it, 1\.\d+ without, \d+% lower\. Promised: 40% lower\.$/);
  assert.equal(partOn(good.store, good.part, good.add()), false, "after the test it is off for all");
  good.tests.keep(good.part, "owner");
  assert.equal(partOn(good.store, good.part, good.add()), true);
  assert.throws(() => good.tests.start(good.part, "owner"), /on for every task already/);
  good.tests.stop(good.part, "owner");
  assert.equal(partOn(good.store, good.part, good.add()), false);
  const less = ends((_, i) => 3 + (i % 3) + (_ ? 0 : 1));
  assert.deepEqual([less.end.state, less.end.percent], ["better, but less than promised", 40]);
  assert.match(told(less.end)[0], /^red checks: 4\.\d\d a task with it, [45]\.\d\d without, (?:19|20)% lower\. Promised: 40% lower\.$/);
  assert.equal(ends((has) => (has ? 3 : 5)).end.state, "better", "what fell by just the 40% that were promised kept its promise");
  less.tests.keep(less.part, "owner");
  assert.equal(partOn(less.store, less.part, less.add()), true);
  const cost = ends((has, i) => (has ? seldom(i) : often(i)), fails);
  assert.deepEqual([cost.end.state, cost.end.guards.filter((g) => g.state === "worse").map((g) => g.measure)], ["mixed", ["failed-attempts"]]);
  assert.match(told(cost.end)[1], /^Went up with it: failed tries: 1\.00 a task with it, 0\.00 without\.$/);
  const bad = ends((has, i) => (has ? often(i) : seldom(i)));
  assert.equal(bad.end.state, "worse");
  assert.throws(() => bad.tests.keep(bad.part, "owner"), /made things worse/);
  const same = ends((_, i) => seldom(i >> 1));
  assert.deepEqual([same.end.state, same.end.each], ["unsure", 200]);
});

test("a rule that is switched while its test runs ends it, since both sides were alike meanwhile", () => {
  const { tests, given, end, run } = fresh();
  tests.start("hard", "owner"), run("hard", 10, () => 0), given.planning.switch("hard", false, "orchestrator");
  given.planning.switch("hard", true, "orchestrator"), tests.judge();
  assert.deepEqual([end("hard")!.state, tests.running().length], ["stopped", 0]);
  assert.match(told(end("hard")!)[0], /switched off and on again while it ran\.$/);
});

test("bugs that got past review are added when they can be known, and are said to be missing until then", () => {
  const r = fresh(), live: string[] = [], without: string[] = [];
  r.pass(DAY), r.tests.start("seen", "owner");
  r.run("seen", 400, () => 0, (task, has) => { live.push(task), r.store.event("car.live", task); if (!has) without.push(task); }), r.tests.judge(), r.tests.judge();
  const from = r.at() - DAY;
  assert.deepEqual([r.end("seen")!.state, r.end("seen")!.bugs], ["no harm seen", "later"]);
  assert.match(told(r.end("seen")!).at(-1)!, /not in yet/);
  r.pass(2 * DAY), r.escaped({ from, to: r.at(), bugs: without.slice(0, 40) }), r.tests.judge();
  assert.equal(r.end("seen")!.bugs, "later", "a mend can still be on its way");
  r.pass(DAY + 1), r.escaped({ from, to: r.at(), bugs: without.slice(0, 40) }), r.tests.judge();
  assert.deepEqual([r.end("seen")!.bugs, r.end("seen")!.state], [{ test: r.end("seen")!.test, state: "worse", with: 0, without: 40 }, "worse"], "they are harm like any other");
  assert.match(told(r.end("seen")!).at(-1)!, /0 with it, 40 without\. That is more than luck/);
  assert.throws(() => r.tests.keep("seen", "owner"), /made things worse/);
  assert.doesNotMatch(told(r.end("seen")!).join("\n"), /No harm/);
  // As with the other guards, luck has only a share of its bar here.
  const few = fresh(), some: string[] = [], rest: string[] = [];
  few.pass(DAY), few.tests.start("seen", "owner"), few.run("seen", 400, () => 0, (task, has) => (few.store.event("car.live", task), (has ? some : rest).push(task))), few.tests.judge(), few.tests.judge();
  few.pass(3 * DAY + 1), few.escaped({ from: few.at() - 4 * DAY, to: few.at(), bugs: [...some.slice(0, 20), ...rest.slice(0, 36)] }), few.tests.judge();
  assert.deepEqual([few.end("seen")!.bugs, few.end("seen")!.state], [{ test: few.end("seen")!.test, state: "unsure", with: 20, without: 36 }, "no harm seen"]);
  const old = fresh();
  old.tests.start("seen", "owner"), old.run("seen", 400, () => 0), old.tests.judge(), old.tests.judge(), old.pass(31 * DAY), old.tests.judge();
  assert.equal(old.end("seen")!.bugs, "unknown");
});

test("what a test leaves out is not done for that task, and is done for the others", async (t) => {
  const r = fresh(), dir = mkdtempSync(join(tmpdir(), "part-")), signal = new AbortController().signal, asked: string[] = [];
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", planning: { bites: true, hard: true, reader: { files: 3, waiting: 2, minutes: 1 } }, reviewers: ["security", "ux"].map((name) => ({ name, provider: "claude", paths: ["**"], focus: "x" })) }));
  const real = readProject(join(dir, "harness.json")), repo = { project: real, list: async () => [], at: async () => dir, drop: async () => {}, upstreamNow: async () => "main" } as unknown as Repo, checks = new Checks(r.store, repo);
  const tests = new PartTests({ ...r.given, project: real }), sides = (part: string): string[] => r.all("part.side").filter((e) => e.part === part && e.has).map((e) => e.ref).sort();
  for (const part of ["bites", "reader", "reviewer:ux"]) tests.start(part, "owner");
  const tasks = Array.from({ length: 10 }, () => r.add()), bites = new Bites(r.engine, real, repo, checks);
  for (const task of tasks) r.store.event("planning.made", task), await bites.objection({ task, attempt: `${task}#1`, base: "b", sha: "s", changed: [] }, signal);
  assert.deepEqual([r.all("bites.ended").map((e) => e.ref).sort(), sides("bites").length], [sides("bites"), 5]);
  const reader = new PlanReader(r.engine, { on: () => true, weight: () => "large" } as unknown as Planning, repo, { readAt: async () => ({ value: { problems: [] }, tokens: 1 }) } as unknown as Reviews);
  for (let i = 0; i < 12; i += 1) await reader.next();
  assert.deepEqual([r.all("planning.read").map((e) => e.ref).sort(), sides("reader").length], [sides("reader"), 5], "a plan that is left out holds up none behind it");
  const run = async (call: WorkerCall) => (asked.push(call.attempt), { ok: true, text: JSON.stringify({ findings: [] }), tokens: 1, turns: 1 });
  const { reviews } = makePorts({ engine: r.engine, project: real, repo, checks, workers: { claude: { run, steer: async () => false } } });
  for (const task of tasks) await reviews.first(`${task}#1`, "s", "about", [{ path: "a.ts", patch: "+x", added: 1, removed: 0 }] as never, false, dir, signal);
  assert.equal(asked.filter((a) => a.endsWith(":security")).length, 10);
  assert.deepEqual(asked.filter((a) => a.endsWith(":ux")).sort(), sides("reviewer:ux").map((task) => `${task}#1:ux`));
});

/** Eight tasks that go through the real steps of a build, with a stand-in for the repository and for every agent. `brief` is what each was planned with. */
async function built(t: TestContext, parts: readonly string[], planning: object, brief: string, over: Readonly<{ red?: string; reviewers?: object[]; findings?: (again: boolean) => object; git?: (what: string) => string | null; /** The reviewers as they were when the test began. */ before?: object[] }> = {}) {
  const r = fresh(), dir = mkdtempSync(join(tmpdir(), "hooks-")), signal = new AbortController().signal, prompts = new Map<string, string[]>();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (reviewers: object[]) => (writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", planning, reviewers: reviewers.map((x) => ({ provider: "claude", paths: ["**"], focus: "x", ...x })) })), readProject(join(dir, "harness.json"))), before = over.before && read(over.before);
  const real = read(over.reviewers ?? [{ name: "security" }]), changed = [{ path: "ui/a.js", patch: "+x\n", added: 1, removed: 0 }];
  const repo = { project: real, git: async (_: string, what: string) => over.git?.(what) ?? dir, commitOf: async () => ({ sha: "c", at: 0, words: "A page\n\nTask: old/page" }), open: async () => ({ path: dir, base: "b" }), tree: () => dir, at: async () => dir, drop: async () => {}, list: async () => ["ui/a.js", "test/a.test.ts"], strays: async () => [], marked: async () => [], seal: async () => "sha", diff: async () => changed, changed: async () => ["ui/a.js"], clashes: async () => [], treeOf: async () => "tree", fetchMain: async () => "m", stacked: async () => null, drawsTheSame: async () => true, drawn: async () => "k" } as unknown as Repo;
  const red = { command: "node --test test/a.test.ts", state: "red", output: over.red ?? "" }, checks = { lists: { files: [], write: async () => ({ files: [] }) }, whileBuilding: async () => (over.red ? [red] : []), tooSlow: async () => [], once: async () => ({ passed: false, out: over.red ?? "" }) } as unknown as Checks;
  const run = async (call: WorkerCall) => {
    const who = `${call.attempt.split("#")[0]} ${call.mode === "build" ? "builder" : call.attempt.includes(":judge") ? "second" : call.attempt.split(":").at(-1)}`, before = prompts.get(who) ?? [];
    prompts.set(who, [...before, call.prompt]);
    return { ok: true, text: call.mode === "build" ? "made" : JSON.stringify(who.endsWith("second") ? { ok: true, why: "y" } : over.findings?.(before.length > 0) ?? { findings: [] }), tokens: 1, turns: 1 };
  };
  const ports = makePorts({ engine: r.engine, project: real, repo, checks, workers: { claude: { run, steer: async () => false } } }), tests = new PartTests({ ...r.given, project: before ?? real });
  for (const part of parts) tests.start(part, "owner");
  const tasks = Array.from({ length: 8 }, () => r.add()), checked = new Map<string, string[]>();
  for (const task of tasks) {
    const attempt = `${task}#1`, job = { key: `${attempt}:x`, task, attempt, checks: [red.command] };
    r.store.run("update tasks set brief = ?, attempt = 1 where id = ?", brief, task), r.store.run("insert into attempts (id, task, n, provider, state) values (?, ?, 1, 'claude', 'running')", attempt, task);
    await ports.turn({ ...job, swarm: "s", provider: "claude", turn: 1, first: true, resumed: false, title: "t", brief, files: ["ui/a.js"], messages: [] }, signal);
    checked.set(task, (await ports.check(job, signal)).failures as string[]);
    if (over.findings === undefined) continue;
    r.store.run("insert into looks (task, look, tree, path, size, file, problems, blocks, at) values (?, 1, 'tree', '/', 's', 'a.png', '[]', '[]', 1)", task);
    // What is asked once a task is done by now.
    await ports.check(job, signal), await ports.review!(job, signal);
    r.store.run("update findings set answer = 'it is not so' where task = ? and state = 'unproven'", task), await ports.review!(job, signal);
  }
  /** The tasks that had a part, and those of which something holds. */
  const had = (part: string): string[] => r.all("part.side").filter((e) => e.part === part && e.has).map((e) => e.ref).sort(), which = (holds: (task: string) => boolean): string[] => tasks.filter(holds).sort();
  const same = (part: string, what: Readonly<Record<string, (task: string) => boolean>>): void => { assert.equal(had(part).length, 4, part); for (const [name, holds] of Object.entries(what)) assert.deepEqual(which(holds), had(part), `${part}: ${name}`); };
  const wrote = (type: string) => (task: string): boolean => r.all(type).some((e) => e.ref.split("#")[0] === task), asked = (who: string, n: number, words: string) => (task: string): boolean => prompts.get(`${task} ${who}`)![n].includes(words);
  return { ...r, tests, tasks, checked, same, wrote, asked, prompts };
}

test("a task that goes without its hard cases, or without what people would see, meets neither in its brief, its checks or its reviews", async (t) => {
  const words = hardWords(["part: the save fails halfway, and nothing is lost"]), one = { file: "ui/a.js", line: 1, harm: "h", proof: null, short: "s" };
  const r = await built(t, ["hard", "seen"], { hard: true, seen: true }, `Do it.${under(["What else uses the part you change.", words, "Not verified."])}`, { findings: (again) => (again ? { settled: [], findings: [{ ...one, severity: "minor", problem: "gone", seen: "The row is gone." }] } : { findings: [{ ...one, severity: "serious", problem: "twice", seen: null }, { ...one, severity: "minor", problem: "wrong", seen: "The total is wrong." }] }) });
  const state = (problem: string) => (task: string): string => r.store.one("select state from findings where task = ? and problem = ?", task, problem)!.state;
  r.same("hard", {
    "its builder reads them": r.asked("builder", 0, words), "and how to try them": r.asked("builder", 0, HOW_TO_TRY),
    "it comes back when none was tried": (task) => /nobody has tried yet/.test(r.checked.get(task)!.join()), "which is written down": r.wrote("hard.missing"),
    "its reviewer reads them": r.asked("security", 0, words), "is told to judge them": r.asked("security", 0, "Judge whether that shows each case holds"), "and reads what was tried": r.asked("security", 0, "# What its builder tried"),
    "so at the second look": r.asked("security", 1, words), "with what was tried": r.asked("security", 1, "# What its builder tried"), "and so does a second reader": r.asked("second", 0, words),
  });
  // All else of the plan is there for the others.
  for (const who of ["builder", "security", "second"]) r.same("hard", { [`${who} of the rest`]: (task) => !r.asked(who, 0, "Do it.\n\n# From the planner\n\nWhat else uses the part you change.\n\nNot verified.")(task) });
  r.same("seen", { "it is written down": r.wrote("finding.weighed"), "what people see goes back": (task) => state("wrong")(task) !== "minor", "also what a mend brought": (task) => state("gone")(task) === "unproven" });
  assert.equal(r.all("finding.weighed").length, 8, "at both looks");
});

test("nearby tests, failures from before and new tests that prove nothing are left out for one side alone", async (t) => {
  const near = await built(t, ["near"], { near: "node --test" }, "Do it.");
  near.same("near", { "they are run": near.wrote("near.ended") });
  const red = " FAIL  test/a.test.ts > adds\n Test Files  1 failed (9)\n      Tests  1 failed (9)\n", base = await built(t, ["base"], { base: true }, "Do it.", { red });
  base.same("base", { "it is written down": base.wrote("check.known"), "it does not come back for that": (task) => base.checked.get(task)!.length === 0 });
  const bites = await built(t, ["bites"], { bites: true }, `Do it.${under([`${SAME} it is a move`])}`, { findings: () => ({ settled: [], findings: [] }) });
  bites.same("bites", { "its builder is told": bites.asked("builder", 0, "Write tests that fail without your change"), "they are looked at": bites.wrote("bites.ended"), "its reviewer looks for what did change": bites.asked("security", 0, "stands why nobody should notice this work") });
  // Its one line stands in for what a repair took away, and the stand-in for Git says that one change wrote it.
  const gone = ["one", "two", "three"], was = "c".repeat(40), missed = await built(t, ["missed"], { missed: 20 }, "THE FAULT. It is wrong.", { git: (what) => (what === "diff" ? `diff --git a/ui/a.js b/ui/a.js\n--- a/ui/a.js\n+++ b/ui/a.js\n@@ -1,3 +1 @@\n${gone.map((l) => `-${l}`).join("\n")}\n+x\n` : what === "blame" ? gone.map((l, i) => `${was} ${i + 1} ${i + 1} 1\n\t${l}`).join("\n") : null) });
  missed.same("missed", { "its builder is asked for a test": (task) => /work it backwards/.test(missed.checked.get(task)!.join()), "which is written down": missed.wrote("missed.asked") });
});

test("a reviewer reads a change that nobody else would read, though a test leaves it out", async (t) => {
  const r = await built(t, ["reviewer:security"], {}, "Do it.", { reviewers: [{ name: "security" }, { name: "docs", paths: ["docs/**"] }], findings: () => ({ settled: [], findings: [] }) });
  assert.ok(r.tasks.every((task) => r.prompts.has(`${task} security`)));
  assert.equal(r.all("part.side").length, 0, "so such a task is not in the test");
  const two = await built(t, ["reviewer:security"], {}, "Do it.", { reviewers: [{ name: "security" }, { name: "ux" }], findings: () => ({ settled: [], findings: [] }) });
  two.same("reviewer:security", { "it reads the change": (task) => two.prompts.has(`${task} security`) });
  assert.ok(two.tasks.every((task) => two.prompts.has(`${task} ux`)));
  // One in the shadow does not count, and neither does one that sees pictures alone.
  for (const only of ["shadow", "pictures"]) {
    const last = await built(t, ["reviewer:security"], {}, "Do it.", { before: [{ name: "security" }, { name: "ux" }], reviewers: [{ name: "security" }, { name: "ux", [only]: true }], findings: () => ({ settled: [], findings: [] }) });
    assert.ok(last.tasks.every((task) => ["security", "ux"].every((who) => last.prompts.has(`${task} ${who}`))), only);
  }
});

test("a task whose brief was changed while it was built was told its hard cases again, so it does not count on either side", () => {
  const { tests, store, add } = fresh();
  tests.start("hard", "owner");
  const tasks = Array.from({ length: 8 }, () => add()), out = new Map(tasks.map((task) => [task, leftOut(store, "hard", task)])), pair = [false, true].map((o) => tasks.find((task) => out.get(task) === o)!);
  for (const task of pair) store.event("task.edited", task, { brief: "b" });
  store.event("task.edited", tasks.find((task) => !pair.includes(task))!, { files: ["a"] });
  for (const task of tasks) store.event("task.done", task);
  assert.deepEqual([tests.sides(tests.running()[0]).has, tests.sides(tests.running()[0]).not], [3, 3]);
});

test("with an empty log there is nothing to judge or to show", () => {
  const { tests, store } = fresh();
  tests.judge();
  assert.deepEqual([tests.running(), tests.results()], [[], []]);
  assert.ok(PLAN_RULES.every((rule: PlanRule) => ruleOn(project, store, rule, "s/none")));
});
