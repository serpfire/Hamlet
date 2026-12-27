import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AnswerLog, clean, entries, UNKNOWN } from "../src/answers.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Looks } from "../src/look.ts";
import { Store } from "../src/store.ts";
import { answered, dismiss, show } from "../src/tour.ts";

const KEY = "sk-ant-abcdefghijklmnopqrstuv";
const looks = { missing: async () => [] } as unknown as Looks;

test("every question in the database is in the log exactly once, and only what the owner gave is the owner's", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "answers-")), log = join(dir, "log");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let at = Date.UTC(2026, 11, 23);
  const engine = new Engine(new Store(":memory:", () => (at += 1000)), RULES), { store } = engine;
  engine.createSwarm("s", "g", ["a", "b", "c"].map((key) => ({ key, title: `Task ${key}`, brief: "b", deps: [], files: [key], checks: ["true"] })));
  store.run("update tasks set attempt = 1");
  const ask = (question: string) => engine.askOwner({ about: "s/a", question, options: ["x", "y"], recommended: "x", effects: ["one", "two"], checked: "looked at the page and the code", part: "scope" });
  // Neither of these ever reached the owner, but one was answered without the owner, and that is told.
  engine.ask("s/a", "Still with the orchestrator?", ["x", "y"], "x");
  const own = engine.ask("s/a", "Settled by it?", ["x", "y"], "x");
  engine.settleChoice(own, "y", "the code says so");
  const via = (id: string, who: string) => (store.event("decision.channel", id, { via: who }), engine.answer(id, "y"));
  const rule = engine.ask("s/a", "Rule?", ["x", "y"], "x"), page = ask("Page?"), session = ask("Session?"), old = ask("Old?"), open = ask(`Open, with ${KEY}?`);
  store.run("update decisions set asks = 2 where id = ?", rule), store.tx(() => engine.leadDone(rule));
  via(page, "page"), via(session, "session"), engine.answer(old, "y");
  const q = (n: string) => ({ path: "/p", on: "h1", ask: n, answers: ["As it is", "Change it"] });
  await show(engine, looks, "s/b", "A page.", [q("Kept?"), q("Replaced?")]);
  answered(engine, "s/b", 0, "As it is");
  await show(engine, looks, "s/b", "A page.", [q("New?"), q("Kept?")]);
  await show(engine, looks, "s/c", "A page.", [q("Dismissed?")]);
  dismiss(engine, "s/c");

  const writer = new AnswerLog(store, log), read = () => readFileSync(join(log, "hamlet-answers.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const before = JSON.stringify([store.all("select * from decisions"), store.all("select * from tours")]);
  writer.tick();
  const all = read(), by = (question: string) => all.find((e) => e.question === question)!;
  const stored = [...store.all("select question from decisions where question != 'Still with the orchestrator?'").map((d) => clean(d.question)), "Kept?", "Replaced?", "New?", "Dismissed?"];
  assert.deepEqual(all.map((e) => e.question).sort(), stored.sort());
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
  assert.deepEqual(["Rule?", "Page?", "Session?", "Old?"].map((n) => [by(n).answer, by(n).given_by_owner]), [["x", false], ["y", true], ["y", false], ["y", null]]);
  assert.equal(by("Old?").answered_by, UNKNOWN);
  assert.deepEqual([by("Settled by it?").answer, by("Settled by it?").given_by_owner, by("Settled by it?").note], ["y", false, "the code says so"]);
  assert.deepEqual(["Kept?", "Replaced?", "New?", "Dismissed?"].map((n) => [by(n).answer, by(n).status]), [["As it is", "answered"], [null, "withdrawn"], [null, "open"], [null, "withdrawn"]]);
  assert.ok(by("Kept?").asked_at < by("Kept?").answered_at && by("Kept?").answered_at < by("New?").asked_at);
  assert.deepEqual(all.map((e) => e.asked_at), all.map((e) => e.asked_at).toSorted());
  assert.ok(!readFileSync(join(log, "hamlet-answers.jsonl"), "utf8").includes(KEY) && all.find((e) => e.id === open)!.status === "open");
  assert.equal(JSON.stringify([store.all("select * from decisions"), store.all("select * from tours")]), before);
  assert.equal(all.find((e) => e.id === rule)!.recommendation, "x");

  // A choice the rule took and the owner changed is the owner's from then on, and what a session adds is taken in. A bad line is left out.
  t.mock.method(console, "error", () => {});
  via(rule, "page");
  appendFileSync(join(log, "from-sessions.jsonl"), `${JSON.stringify({ id: "1", question: "In chat?", answer: "yes to both", given_by_owner: true, asked_at: "2026-12-22T00:00:00.000Z" })}\nnot json\n`);
  writer.tick();
  assert.deepEqual([read().find((e) => e.id === rule).given_by_owner, read()[0].question, read()[0].given_by_owner, read().length], [true, "In chat?", true, all.length + 1]);
  assert.deepEqual(readdirSync(log).sort(), ["README.md", "from-sessions.jsonl", "hamlet-answers.jsonl"]);
});

test("questions stored before the events kept them are still each in the log once, with no time made up", () => {
  let at = 0;
  const engine = new Engine(new Store(":memory:", () => (at += 1000)), RULES), { store } = engine, item = (ask: string, answer?: string) => ({ path: "/p", on: "h1", ask, ...(answer ? { answer } : {}) });
  engine.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  for (const [task, times] of [["s/a", 1], ["s/b", 2]] as const) {
    for (let i = 0; i < times; i += 1) store.event("tour.made", task, { questions: 2 });
    store.run("insert into tours (task, about, items, at) values (?, 'x', ?, 0)", task, JSON.stringify([item("One?", "Fine"), item("Two?")]));
    store.event("tour.answered", task, { question: 1, changes: false });
  }
  const seen = entries(store).map((e) => [e.task, e.question, e.answer, e.asked_at !== null, e.answered_at !== null, e.status]);
  assert.deepEqual(seen.sort(), [["s/a", "One?", "Fine", true, true, "answered"], ["s/a", "Two?", null, true, false, "open"], ["s/b", "One?", "Fine", false, false, "answered"], ["s/b", "Two?", null, false, false, "open"]]);
});
