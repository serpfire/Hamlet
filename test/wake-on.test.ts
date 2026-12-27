import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";
import type { Stuck } from "../src/stuck.ts";
import { isDue, wake } from "../src/wakes.ts";

const MINUTE = 60_000, project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [] } as unknown as Project;

function hamlet() {
  const time = { now: new Date(2026, 11, 27, 9, 0).getTime() }, store = new Store(":memory:", () => time.now), engine = new Engine(store, { ...RULES, slots: 0 });
  engine.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  const tools = makeTools(engine, new Queue(engine, { project } as never, {} as never), project, {} as Plans, {} as Learning);
  const told: string[] = [], look = (): string[] => (wake(store, (text) => told.push(text)), told.splice(0));
  const set = (args: object): string => String(callTool(tools, "wake_me", { why: "go on with it", ...args }, "orchestrator"));
  const at = (ms: number): string => new Date(time.now + ms).toTimeString().slice(0, 5);
  return { time, store, engine, tools, look, set, at, stuck: () => callTool(tools, "whats_stuck", {}, "orchestrator") as Stuck[] };
}

test("each kind of event wakes once, for its own task alone, and only when it comes after the wait was set", () => {
  const cases: [string, string, string][] = [["landed", "car.landed", "s/a"], ["failed", "task.failed", "s/a"], ["handed-in", "task.done", "s/a"], ["answered", "decision.answered", "s/a?1"], ["main-red", "main.red", "abc123"]];
  for (const [on, type, ref] of cases) {
    const h = hamlet();
    if (on === "answered") h.store.run("insert into decisions (id, task, question, options, recommended, one_way, message) values ('s/a?1', 's/a', 'q', '[]', '', 1, 0)");
    h.store.event(type, ref, {});
    assert.match(h.set({ when: "18:00", on: [on], ...(on === "main-red" ? {} : { task: "s/a" }) }), /^You will be woken as soon as .*, and at the latest Sun 6:00 PM\.$/, on);
    assert.deepEqual(h.look(), [], `${on}: what came before does not count`);
    if (on !== "main-red") (h.store.event(type, ref.replace("s/a", "s/b"), {}), assert.deepEqual(h.look(), [], `${on}: another task`));
    h.store.event(type, ref, {});
    const [text, ...more] = h.look();
    assert.match(text, /^You asked to be woken when this happened: [^]*: go on with it$/, on);
    assert.ok(isDue({ by: "harness", text: `[harness] ${text}` }), "it joins the other reminders in one turn");
    assert.deepEqual([more, h.look(), h.store.one("select count(*) n from wakes")!.n], [[], [], 0], on);
  }
});

test("the time is the backup, and an event that came while Hamlet was down is told at its next look", () => {
  const h = hamlet();
  h.set({ when: "09:30", on: ["landed", "failed"], task: "s/a" });
  h.time.now += 31 * MINUTE;
  assert.match(h.look()[0], /^It is past Sun 9:30 AM, when you asked to be woken for s\/a/);
  h.set({ when: "18:00", on: ["landed"], task: "s/b" });
  h.store.event("car.landed", "s/b", {});
  h.time.now += 24 * 60 * MINUTE;
  assert.match(h.look()[0], /s\/b has landed/, "the event is told rather than the time");
});

test("what cannot happen any more, or is no event, is refused", () => {
  const h = hamlet(), refused = (args: object, why: RegExp) => assert.throws(() => h.set({ when: "18:00", ...args }), why);
  refused({ on: ["shipped"], task: "s/a" }, /on takes landed, failed/);
  refused({ on: ["landed"] }, /name the task/);
  refused({ on: ["answered"], task: "s/a" }, /no open question/);
  h.store.run("update tasks set state = 'failed' where id = 's/a'");
  refused({ on: ["failed"], task: "s/a" }, /s\/a has failed already/);
  h.store.set("main.red", '["npm test"]');
  refused({ on: ["main-red"] }, /already/);
  assert.throws(() => callTool(h.tools, "wake_me", { why: "x", on: ["main-red"] }, "orchestrator"), /when is missing/, "it always has a backup");
  assert.equal(h.store.one("select count(*) n from wakes")!.n, 0);
});

test("a reminder set again with nothing changed waits twice as long each time, and from the third on is listed as stuck", () => {
  const h = hamlet(), gaps: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const said = h.set({ when: h.at(20 * MINUTE), task: "s/a" }), { at } = h.store.one("select at from wakes")!;
    assert.equal(/later than you asked/.test(said), i > 0);
    gaps.push((at - h.time.now) / MINUTE);
    const row = h.stuck().find((s) => s.ref === "s/a");
    assert.equal(row?.class === "look" && /set a reminder for this/.test(row.what), i >= 2, `round ${i}`);
    h.time.now = at;
    assert.equal(h.look().length, 1);
  }
  assert.deepEqual(gaps, [20, 40, 80, 160, 320, 640, 720], "up to twelve hours");
  // A step of the task is a change, and what an agent says or who looked is none.
  h.store.event("worker.said", "s/a#1", {}), h.store.event("act.done", "s/a", {});
  assert.match(h.set({ when: h.at(20 * MINUTE), task: "s/a" }), /later than you asked/);
  h.time.now += 13 * 60 * MINUTE, h.look();
  assert.match(h.set({ when: h.at(13 * 60 * MINUTE), task: "s/a" }), new RegExp(`at the latest|woken`), "a longer wait than that is kept as asked");
  assert.equal(h.store.one("select at from wakes")!.at, h.time.now + 13 * 60 * MINUTE);
  h.time.now += 13 * 60 * MINUTE, h.look();
  h.store.event("attempt.started", "s/a#2", {});
  assert.doesNotMatch(h.set({ when: h.at(20 * MINUTE), task: "s/a" }), /later/);
});

test("a wait that is replaced before its time, or one with other words and no task, is not held back", () => {
  const h = hamlet();
  h.set({ when: h.at(60 * MINUTE), task: "s/a" });
  assert.doesNotMatch(h.set({ when: h.at(10 * MINUTE), task: "s/a" }), /later/);
  h.set({ when: h.at(30 * MINUTE), why: "read the 9 AM queue" });
  h.time.now += 31 * MINUTE, h.look();
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), why: "ask for the token" }), /later/);
  assert.match(h.set({ when: h.at(30 * MINUTE), why: "Read the 10 AM queue" }), /later/, "the same words but for the hour");
  h.time.now += 61 * MINUTE, h.look();
  h.set({ when: h.at(30 * MINUTE), why: "See whether PR 412 is merged" });
  h.time.now += 31 * MINUTE, h.look();
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), why: "See whether PR 977 is merged" }), /later/, "another number is another thing");
  const long = `${"Look at the release notes and the open questions about it first. ".repeat(4)}It is PR `;
  for (const [one, two] of [[`${long}412`, `${long}977`], ["10:30", "6 PM"], ["проверить отчёт", "спросить о ключе"]]) {
    h.set({ when: h.at(30 * MINUTE), why: one }), h.time.now += 31 * MINUTE, h.look();
    assert.doesNotMatch(h.set({ when: h.at(10 * MINUTE), why: two }), /later/, two), h.time.now += 11 * MINUTE, h.look();
  }
  h.time.now += 25 * 60 * MINUTE, h.look();
  h.time.now += 25 * 60 * MINUTE;
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), why: "See whether PR 977 is merged" }), /later/, "a day later it is a new wait");
});

test("what it waited for ends the count, with a task and without, and so does an answer to the task's question", () => {
  const h = hamlet();
  for (let i = 0; i < 2; i += 1) (h.set({ when: h.at(30 * MINUTE), why: "main", on: ["main-red"] }), h.time.now += 120 * MINUTE, h.look());
  h.set({ when: h.at(30 * MINUTE), why: "main", on: ["main-red"] }), h.store.event("main.red", "abc", {});
  assert.match(h.look()[0], /main fails/);
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), why: "main", on: ["main-red"] }), /later/);
  h.set({ when: h.at(30 * MINUTE), task: "s/a" }), h.time.now += 31 * MINUTE, h.look();
  h.store.event("decision.changed", "s/a?1", {});
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), task: "s/a" }), /later/);
});

test("an answer that is changed counts as one, a wait set by an older Hamlet goes by its time, and status says what each waits for", () => {
  const h = hamlet();
  h.store.run("insert into decisions (id, task, question, options, recommended, one_way, message) values ('s/a?1', 's/a', 'q', '[]', '', 1, 0)");
  h.set({ when: "18:00", on: ["answered"], task: "s/a" });
  assert.deepEqual((callTool(h.tools, "status", {}, "orchestrator") as any).wakes[0].on, ["answered"]);
  h.store.event("decision.changed", "s/a?1", {});
  assert.equal(h.look().length, 1);
  h.store.run("insert into wakes (at, why, task) values (?, 'old', 's/b')", h.time.now - 1);
  assert.match(h.look()[0], /It is past/);
  assert.doesNotMatch(h.set({ when: h.at(30 * MINUTE), why: "old", task: "s/b" }), /later/, "nothing is held against it");
});
