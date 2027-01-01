import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { callTool } from "../src/control.ts";
import { Later, metered, ModelUses, modelUseTools, openMeter, Spent, type Plan } from "../src/model-use.ts";
import type { Worker, WorkerCall } from "../src/ports.ts";

const HOUR = 3_600_000;
const plan: Plan = { kind: "reviewers", what: "Two changes, read once.", run: { cases: 2 }, most: { calls: 2, tokens: 1000, hours: 1 } };
function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "use-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = 1000;
  const file = join(dir, "home/t.model-use.jsonl"), clock = (): number => now;
  return { file, clock, uses: new ModelUses(file, clock), later: (ms: number) => (now += ms) };
}
const call = { attempt: "a", cwd: "/", prompt: "p", session: null, save: () => {}, mode: "review", onEvent: () => {}, onLimit: () => {}, about: "x" } as WorkerCall;
const worker = (run: Worker["run"]): Record<string, Worker> => ({ claude: { run, steer: async () => false } });
const reply = { ok: true, text: "", tokens: 300, turns: 1 };

test("nothing starts without the owner's own yes, and what starts is what the owner said yes to", (t) => {
  const { file, clock, uses } = rig(t), id = uses.ask(plan);
  assert.equal(uses.ask(plan), id, "asked twice, it is one run");
  assert.throws(() => openMeter(file, id, "reviewers", clock), /waits for [Tt]he owner's yes/);
  for (const by of ["orchestrator", "session:1", "relay:1"]) assert.throws(() => uses.answer(id, true, by), /only [Tt]he owner/);
  uses.answer(id, true, "owner");
  assert.throws(() => openMeter(file, id, "search", clock), Spent);
  assert.throws(() => openMeter(file, id + 1, "reviewers", clock), Spent);
  assert.deepEqual(openMeter(file, id, "reviewers", clock).plan, plan);
  for (const other of [{ ...plan, run: { cases: 9 } }, { ...plan, most: { ...plan.most, tokens: 9999 } }]) assert.throws(() => openMeter(file, uses.ask(other), "reviewers", clock), /waits for [Tt]he owner's yes/);
  assert.throws(() => uses.answer(id, false, "owner"), /does not wait/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("a session may ask through the page's door and never answer", (t) => {
  const { uses } = rig(t), tools = modelUseTools(uses), asked = { kind: "ideas", what: "One look.", run: "{}", calls: 1, tokens: 10, hours: 1 };
  assert.equal(callTool(tools, "ask_model_use", asked, "session:1"), "1");
  assert.throws(() => callTool(tools, "ask_model_use", { ...asked, tokens: 0 }, "session:1"), /most.tokens/);
  assert.throws(() => callTool(tools, "ask_model_use", { ...asked, run: "{" }, "session:1"), /not JSON/);
  assert.throws(() => callTool(tools, "answer_model_use", { run: 1, yes: "yes" }, "session:1"), /only [Tt]he owner/);
  assert.throws(() => callTool(tools, "answer_model_use", { run: 1, yes: "yes" }, "relay:1"), /only [Tt]he owner/);
  callTool(tools, "answer_model_use", { run: 1, yes: "yes" }, "owner");
  assert.equal(uses.list()[0].state, "yes");
});

test("calls, tokens, hours and a stop each end it, also for another program on the same run", async (t) => {
  const { file, clock, uses, later } = rig(t), id = uses.allow(plan, "owner"), one = openMeter(file, id, "reviewers", clock), two = openMeter(file, id, "reviewers", clock);
  one.begin(), two.begin();
  assert.throws(() => one.begin(), /made its 2 calls/);
  one.add(400), two.add(600);
  assert.throws(() => one.left(), /used its 1000 tokens/);
  assert.deepEqual([uses.list()[0].calls, uses.list()[0].tokens], [2, 1000]);
  const meter = openMeter(file, uses.allow({ ...plan, run: "next" }, "owner"), "reviewers", clock);
  later(2 * HOUR);
  assert.throws(() => meter.begin(), /had its 1 hours/);
  const third = uses.allow({ ...plan, run: "last" }, "owner"), held = openMeter(file, third, "reviewers", clock);
  uses.stop(third, "enough");
  assert.throws(() => held.begin(), /stopped, enough/);
});

test("a run that has had its hours, tokens or calls is not given again: the same plan waits for a new yes", (t) => {
  const { file, clock, uses, later } = rig(t), yes = (): number => { const id = uses.ask(plan); uses.answer(id, true, "owner"); return id; }, state = (id: number) => uses.list().find((u) => u.id === id)!;
  const first = yes(), meter = openMeter(file, first, "reviewers", clock);
  assert.equal(uses.ask(plan), first, "while it can be used it is the same one");
  later(HOUR + 1);
  assert.deepEqual([state(first).state, state(first).note], ["ended", "it has had its 1 hours"]);
  assert.equal(state(first).over, state(first).began! + HOUR);
  assert.throws(() => uses.stop(first, ""), /is over/);
  const second = yes(), other = openMeter(file, second, "reviewers", clock);
  assert.notEqual(second, first);
  other.add(1000);
  const met = clock();
  later(5);
  assert.deepEqual([state(second).state, state(second).over], ["ended", met]);
  const third = yes(), last = openMeter(file, third, "reviewers", clock);
  last.begin(), last.begin();
  // Its last call may still be at work, so it is not over yet.
  assert.deepEqual([state(third).state, uses.ask(plan)], ["yes", third + 1]);
  meter.end("done");
  assert.equal(state(first).note, "done");
});

test("what came of a run is kept whole, since the page shows it", (t) => {
  const { file, clock, uses } = rig(t), came = "All of it was read.\n".padEnd(900, "x");
  openMeter(file, uses.allow(plan, "owner"), "reviewers", clock).end(came);
  assert.equal(uses.list()[0].note, came);
});

test("a call that goes over is ended while it runs, and each step counts once", async (t) => {
  const { file, clock, uses } = rig(t), meter = openMeter(file, uses.allow(plan, "owner"), "reviewers", clock);
  const { claude } = metered(worker((c, signal) => new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve({ ...reply, ok: false, tokens: 1200 }));
    // The same step is told twice, then one that goes over.
    c.onContext!(500, null), c.onContext!(500, null), c.onContext!(700, null);
  })), meter);
  await assert.rejects(claude.run(call, new AbortController().signal), /used its 1000 tokens/);
  assert.equal(uses.list()[0].tokens, 1200);
  await assert.rejects(claude.run(call, new AbortController().signal), Spent);
});

test("what the steps did not say is added at the end, and a plan with little left stops the next call", async (t) => {
  const { file, clock, uses } = rig(t), meter = openMeter(file, uses.allow(plan, "owner"), "reviewers", clock);
  const { claude } = metered(worker(async (c) => (c.onContext!(100, null), c.onLimit({ window: "week", used: 0.75, resetsAt: null, blocked: false }), reply)), meter);
  assert.equal((await claude.run(call, new AbortController().signal)).tokens, 300);
  assert.equal(uses.list()[0].tokens, 300);
  await assert.rejects(claude.run(call, new AbortController().signal), (error) => error instanceof Later && /too little left/.test(error.message), "so that Hamlet starts it again");
  assert.equal(uses.list()[0].rests!.until, clock() + 1_800_000, "nobody said until when");
});

test("a call that says nothing as it goes on ends soon after somebody stopped its run", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { file, clock, uses } = rig(t), id = uses.allow(plan, "owner"), meter = openMeter(file, id, "reviewers", clock);
  const { claude } = metered(worker((_, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)))), meter), going = claude.run(call, new AbortController().signal);
  t.mock.timers.tick(5000), uses.stop(id, "enough"), t.mock.timers.tick(5000);
  await assert.rejects(going, /is over: stopped, enough/);
});

test("a run keeps until when its plan has too little left", async (t) => {
  const { file, clock, uses } = rig(t), meter = openMeter(file, uses.allow(plan, "owner"), "reviewers", clock);
  const { claude } = metered(worker(async (c) => (c.onLimit({ window: "week", used: 1, resetsAt: 5000, blocked: true }), c.onLimit({ window: "day", used: 0.9, resetsAt: 6000, blocked: false }), reply)), meter);
  await claude.run(call, new AbortController().signal);
  assert.deepEqual([uses.list()[0].state, uses.list()[0].rests], ["yes", { at: clock(), until: 6_000_000 }]);
});

test("only the service and the gate make a worker, so no command of the loop gets past it", () => {
  const src = join(import.meta.dirname, "../src"), makes = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && /\b(claudeWorker|codexWorker)\(/.test(readFileSync(join(src, f), "utf8")));
  assert.deepEqual(makes.sort(), ["claude.ts", "codex.ts", "model-use.ts", "service.ts"]);
});
