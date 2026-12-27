import assert from "node:assert/strict";
import { test } from "node:test";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES, shortened } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { needs } from "../src/needs.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { update, words } from "../src/updates.ts";
import { timeOf, wake } from "../src/wakes.ts";

const at = (...parts: [number, number, number, number, number]): number => new Date(...parts).getTime();

test("a time is the next one the clock shows, today or tomorrow, or the very date given", () => {
  const now = at(2026, 11, 31, 1, 0);
  assert.equal(timeOf("5:10", now), at(2026, 11, 31, 5, 10));
  assert.equal(timeOf("01:00", now), at(2027, 0, 1, 1, 0), "a time that is now is tomorrow's");
  assert.equal(timeOf("2027-01-02 09:30", now), at(2027, 0, 2, 9, 30));
  for (const [text, why] of [["soon", /HH:MM/], ["24:00", /not a time/], ["2026-02-30 10:00", /not a time/], ["2026-12-30 10:00", /passed/], ["2027-02-01 10:00", /a week/]] as const) assert.throws(() => timeOf(text, now), why);
});

test("a stopped task that waits for a time asks nothing of the owner until then, and the orchestrator is woken once", () => {
  let now = at(2026, 11, 22, 1, 0);
  const store = new Store(":memory:", () => now), engine = new Engine(store, RULES), project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [] } as unknown as Project;
  const queue = new Queue(engine, { project } as unknown as Repo, {} as Checks), tools = makeTools(engine, queue, project, {} as Plans, {} as Learning);
  engine.createSwarm("s", "g", [{ key: "a", title: "Open the list", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  engine.stop("s/a", "failed: no ready answer yet");
  assert.equal(needs(engine, queue).length, 1);
  assert.throws(() => callTool(tools, "wake_me", { when: "05:10", why: "retry", task: "s/none" }, "orchestrator"), /no task s\/none/);
  callTool(tools, "wake_me", { when: "04:00", why: "too early", task: "s/a" }, "orchestrator");
  assert.match(String(callTool(tools, "wake_me", { when: "05:10", why: "retry it", task: "s/a" }, "orchestrator")), /Tue 5:10 AM/);
  assert.deepEqual([needs(engine, queue).length, engine.attention().length], [0, 0]);
  now += 60_000;
  assert.match(words(update(engine, queue, needs(engine, queue), 0, 0)!), /nothing needs you[\s\S]*Waiting for a time: Open the list, until Tue 5:10 AM/);

  engine.createSwarm("r", "g", [{ key: "b", title: "Old try", brief: "b", deps: [], files: ["b"], checks: ["true"] }, { key: "c", title: "New try", brief: "b", deps: [], files: ["c"], checks: ["true"] }]);
  callTool(tools, "wake_me", { when: "05:05", why: "try b", task: "r/b" }, "orchestrator");
  engine.stop("r/b", "failed: broken");
  engine.drop("r/b");
  assert.doesNotMatch(words(update(engine, queue, needs(engine, queue), 0, 0)!), /Old try, until/, "a dropped task takes its wait with it");
  assert.equal(store.one("select count(*) n from wakes where task = 'r/b'")!.n, 0);

  const told: string[] = [], run = (): void => wake(store, (text) => store.tx(() => told.push(text)));
  now = at(2026, 11, 22, 5, 9);
  run();
  assert.deepEqual(told, [], "the earlier wait was replaced");
  now = at(2026, 11, 22, 6, 0);
  run(), run();
  assert.equal(told.length, 1);
  assert.match(told[0], /for s\/a: retry it$/);
  assert.equal(needs(engine, queue).length, 1, "it is the owner's again if the orchestrator does nothing");
});

test("a long ask is cut at a whole word", () => {
  assert.equal(shortened("a short ask", 90), "a short ask");
  assert.equal(shortened("say when a preset answer is old", 24), "say when a preset…");
  assert.equal(shortened("x".repeat(100), 90), `${"x".repeat(89)}…`, "one long word is cut where it must be");
});

test("the orchestrator leaves one emoji on the line of the owner's it is answering, and on nothing else", () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, RULES), tools = makeTools(engine, {} as Queue, {} as Project, {} as Plans, {} as Learning);
  const react = (emoji: string) => callTool(tools, "react", { emoji }, "orchestrator");
  const turn = (key: string, by: string, line: number) => (store.run("update effects set state = 'done'"), engine.effect(key, "chat", "orchestrator", { by, line }), store.run("update effects set state = 'started' where key = ?", key));
  turn("chat:1", "harness", 4);
  assert.throws(() => react("👀"), /not answering/);
  turn("chat:2", "owner", 7);
  for (const bad of ["On it", "👍 done", "7", ""]) assert.throws(() => react(bad), /emoji/);
  react("👀"), react("👍🏽");
  assert.deepEqual(store.all("select data from events where type = 'chat.react' order by seq").map((e) => JSON.parse(e.data)), [{ line: 7, emoji: "👀" }, { line: 7, emoji: "👍🏽" }]);
});
