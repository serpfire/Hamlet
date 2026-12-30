import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HEAD, NO_TEST, SAME } from "../src/marks.ts";
import { Clock, waiting } from "../src/clock.ts";
import { Engine, Refused, RULES, retryHelps, type Ports, type Rules, type TurnInput, type TurnResult } from "../src/engine.ts";
import type { TaskPlan } from "../src/plan.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";

const task = (key: string, deps: string[] = [], more: Partial<TaskPlan> = {}): TaskPlan => ({ key, title: key, brief: `do ${key}`, deps, files: [`src/${key}.ts`], checks: ["true"], ...more });
const done: TurnResult = { outcome: "finished", summary: "built" };
const pass = async () => ({ ok: true, failures: [] });
const engineAt = (path = ":memory:", rules: Partial<Rules> = {}) => new Engine(new Store(path, () => 0), { ...RULES, ...rules });
const state = (e: Engine, id: string) => e.store.one("select state from tasks where id = ?", id)!.state;

test("everything ready starts at once, and dependents get the results they build on", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a"), task("b"), task("c", ["a", "b"])]);
  let together = 0, most = 0, brief = "";
  const turn = async (i: TurnInput) => {
    most = Math.max(most, ++together);
    await new Promise((r) => setTimeout(r, 5));
    together -= 1;
    if (i.task === "s/c") brief = i.brief;
    return { ...done, summary: `${i.task} result` };
  };
  await new Runner(e, { turn, check: pass }).untilIdle();
  assert.equal(most, 2);
  assert.match(brief, /s\/a: s\/a result[\s\S]*s\/b: s\/b result/);
  assert.equal(e.store.one("select state from swarms")!.state, "done");
});

test("limits hold, and the longest chain goes first", async () => {
  const e = engineAt(":memory:", { slots: 1 });
  e.createSwarm("s", "goal", [task("a"), task("m"), task("n", ["m"])]);
  const order: string[] = [];
  await new Runner(e, { turn: async (i) => (order.push(i.task), done), check: pass }).untilIdle();
  assert.deepEqual(order, ["s/m", "s/a", "s/n"]);
});

test("failed checks come back together in one message, on the same attempt", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a")]);
  const seen: string[] = [];
  let checks = 0;
  const ports: Ports = {
    turn: async (i) => (seen.push(i.messages.map((m) => m.body).join("|")), done),
    check: async () => (++checks === 1 ? { ok: false, failures: ["lint", "unit"] } : { ok: true, failures: [] }),
  };
  await new Runner(e, ports).untilIdle();
  assert.deepEqual(seen, ["", "These checks failed:\nlint\nunit"]);
  assert.equal(e.store.one("select attempt from tasks")!.attempt, 1);
});

test("two agents settle a question by message, and the asker holds no slot while it waits", async () => {
  const e = engineAt(":memory:", { slots: 1 });
  e.createSwarm("s", "goal", [task("a"), task("b", ["a"])]);
  let answer = "";
  const turn = async (i: TurnInput): Promise<TurnResult> => {
    if (i.task === "s/a" && !i.first) return e.send("s/a", "s/b", "answer", "use UTC", i.messages[0].id), { outcome: "finished", summary: "" };
    if (i.task === "s/b" && i.first) return e.send("s/b", "s/a", "question", "which zone?"), { outcome: "waiting", summary: "" };
    if (i.task === "s/b") answer = i.messages[0].body;
    return done;
  };
  await new Runner(e, { turn, check: pass }).untilIdle();
  assert.equal(answer, "use UTC");
  assert.equal(state(e, "s/a"), "done");
  assert.equal(state(e, "s/b"), "done");
});

const settled = { question: "Should the old column go?\n\nNothing reads it.", options: ["Keep it", "Remove it"], recommended: "Keep it", effects: ["Nothing changes", "Its old figures are gone for good"], checked: "Counted 120 rows that still hold a figure.", part: "data" };
/** The orchestrator, as a script: each line it is given goes to `act`. */
const lead = (e: Engine, act: (data: any) => void) => ({ chat: async (effect: any) => {
  const data = JSON.parse(effect.data);
  act(data);
  e.finish(effect.key, () => data.decision !== undefined && e.leadDone(data.decision));
} });

test("a builder's choice goes to the orchestrator, which answers it or puts it to the owner, while other work goes on", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a"), task("b"), task("c", ["b"])]);
  const told: string[] = [];
  const turn = async (i: TurnInput): Promise<TurnResult> => {
    if (i.first && i.task === "s/a") return e.ask("s/a", "drop the column?", ["keep", "drop"], "drop", ["migration"]), { outcome: "waiting", summary: "" };
    if (i.first && i.task === "s/b") return e.ask("s/b", "tabs?", ["tabs", "list"], "tabs"), { outcome: "waiting", summary: "" };
    told.push(...i.messages.map((m) => `${i.task} ${m.from} ${m.body}`));
    return done;
  };
  const runner = new Runner(e, { turn, check: pass }, lead(e, (d) => {
    if (d.decision === "s/b?1") e.settleChoice("s/b?1", "list", "the old page is a list");
    if (d.decision === "s/a?1") e.askOwner({ about: "s/a?1", ...settled });
  }));
  await runner.untilIdle();
  assert.deepEqual(told, ["s/b orchestrator tabs?\nAnswer: list\nWhy: the old page is a list"]);
  assert.equal(state(e, "s/c"), "done");
  assert.match(e.explain("s/a"), /^waiting for [Tt]he owner: Should the old column go\?/);
  assert.deepEqual(e.attention().map((a) => a.ref), ["s/a?1"]);
  assert.throws(() => e.settleChoice("s/a?1", "keep", "x"), /only [Tt]he owner answers it/);
  e.answer("s/a?1", "Keep it");
  await runner.untilIdle();
  assert.equal(state(e, "s/a"), "done");
  assert.match(told[1], /^s\/a owner Should the old column go[\s\S]*Answer: Keep it$/);
  assert.deepEqual(e.attention(), []);
});

test("nothing reaches the owner before the homework is in it", () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a")]);
  for (const [change, why] of [[{ checked: "yes" }, /do that first/], [{ checked: "I haven't checked who reads it, but it looks unused." }, /not checked yet/], [{ effects: ["one"] }, /what each option does/], [{ part: "polish" }, /yours to settle/], [{ covers: ["s/a"] }, /go is the option/], [{ recommended: "Maybe" }, /recommended one among them/]] as const)
    assert.throws(() => e.askOwner({ about: "s/a", ...settled, ...change }), why);
  const id = e.askOwner({ about: "s/a", ...settled });
  assert.equal(e.store.one("select stage from decisions where id = ?", id)!.stage, "owner");
  // What the orchestrator asked for itself comes back to it, and not to the task's agent.
  e.answer(id, "Remove it");
  assert.match(JSON.parse(e.store.one("select data from effects where kind = 'chat'")!.data).text, /[Tt]he owner answered what you asked about s\/a[\s\S]*Answer: Remove it/);
  assert.equal(e.store.one("select count(*) n from messages where recipient = 's/a'")!.n, 0);
});

test("a choice the orchestrator leaves open is put to it once more, and then nobody waits for ever", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a"), task("b")]);
  const asked: string[] = [];
  const turn = async (i: TurnInput): Promise<TurnResult> => (i.first ? (e.ask(i.task, "tabs?", ["tabs", "list"], "tabs", i.task === "s/b" ? ["billing"] : []), { outcome: "waiting", summary: "" }) : done);
  await new Runner(e, { turn, check: pass }, lead(e, (d) => asked.push(d.decision))).untilIdle();
  assert.deepEqual(asked.sort(), ["s/a?1", "s/a?1", "s/b?1", "s/b?1"]);
  assert.deepEqual([state(e, "s/a"), state(e, "s/b")], ["done", "waiting"]);
  assert.deepEqual(e.store.all("select by, stage from decisions order by id").map((d) => [d.by, d.stage]), [["rule", "lead"], [null, "owner"]], "one its agent said touches billing is not taken without the owner");
});

test("questions go when their work is dropped", () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a")]);
  e.askOwner({ about: "s/a", ...settled });
  e.stop("s/a", "no longer wanted"), e.drop("s/a");
  assert.deepEqual(e.attention(), []);
  assert.throws(() => e.answer("s/a?1", "Keep it"), /its task was dropped/);
});

test("changing an answer after the work is done files follow-up work", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [{ ...task("a"), brief: `Do a.${HEAD}Out of scope: b\n\n${SAME} it moves a\n\n${NO_TEST} it moves a` }]);
  const turn = async (i: TurnInput): Promise<TurnResult> => (i.first && i.task === "s/a" ? (e.ask("s/a", `tabs?${HEAD}${NO_TEST} so says its builder`, ["tabs", "list"], "tabs"), { outcome: "waiting", summary: "" }) : done);
  const runner = new Runner(e, { turn, check: pass }, lead(e, (d) => d.decision && e.settleChoice(d.decision, "tabs", "as elsewhere")));
  await runner.untilIdle();
  e.answer("s/a?1", "> list");
  await runner.untilIdle();
  assert.equal(state(e, "s/redo-1"), "done");
  assert.match(e.store.one("select brief from tasks where key = 'redo-1'")!.brief, /^Do a\.\n\nThis was built on[^]*Answer: > list\n\n# From the planner\n\nOut of scope: b$/, "what freed the first work from proving itself does not free this one");
});

test("a finished screen waits for the owner's look without holding a place, and goes on when nothing on it is open", async () => {
  const e = engineAt(":memory:", { slots: 1 });
  let open = true, turns = 0;
  e.awaitsLook = (t) => t === "s/a" && open;
  e.createSwarm("s", "goal", [task("a"), task("b")]);
  const runner = new Runner(e, { turn: async (i) => ((turns += i.task === "s/a" ? 1 : 0), done), check: async () => ({ ok: true, failures: [], screen: true }) });
  await runner.untilIdle();
  assert.deepEqual([state(e, "s/a"), state(e, "s/b"), e.explain("s/a")], ["waiting", "done", "built and checked, and waiting for the owner to look at its screen"]);
  // A comment wakes its agent, and the screen waits again after the change.
  e.send("owner", "s/a", "note", "make it calmer");
  await runner.untilIdle();
  assert.deepEqual([state(e, "s/a"), turns], ["waiting", 2]);
  e.store.tx(() => e.looked("s/a"));
  assert.equal(state(e, "s/a"), "waiting", "something on it is still open");
  open = false;
  e.store.tx(() => e.lookedAll());
  await runner.untilIdle();
  assert.deepEqual([state(e, "s/a"), turns], ["done", 2], "no turn is spent on it");
});

test("a worker that throws, hangs or waits for nothing is retried, then put in front of someone; other work goes on", async () => {
  const e = engineAt(":memory:", { turnMs: 20 });
  e.createSwarm("s", "goal", [task("hang"), task("quiet"), task("throw"), task("ok")]);
  const turn = async (i: TurnInput): Promise<TurnResult> => {
    if (i.task === "s/hang") return new Promise(() => {});
    if (i.task === "s/throw") throw new Error("boom");
    return i.task === "s/quiet" ? { outcome: "waiting", summary: "" } : done;
  };
  const alive = setInterval(() => {}, 1000);
  await new Runner(e, { turn, check: pass }).untilIdle();
  clearInterval(alive);
  assert.equal(state(e, "s/ok"), "done");
  assert.deepEqual(e.attention().map((a) => a.what), ["failed: it ran out of time", "failed: it stopped to wait, but had asked nothing", "failed: boom"]);
  assert.equal(e.store.one("select count(*) n from attempts where task = 's/throw'")!.n, 3);
  e.retry("s/throw");
  await new Runner(e, { turn: async () => done, check: pass }).untilIdle();
  assert.equal(state(e, "s/throw"), "done");
});

test("time spent waiting for room is not the work's own, a run that hangs once it has room still ends, and no wait goes on for ever", async () => {
  const alive = setInterval(() => {}, 1000), after = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), never = () => new Promise<never>(() => {});
  const ends = async (step: (signal: AbortSignal) => Promise<unknown>) => {
    const e = engineAt(":memory:", { turnMs: 100, attempts: 1 }), began = Date.now();
    e.createSwarm("s", "goal", [task("a")]);
    await new Runner(e, { turn: async (_, signal) => (await step(signal), done), check: pass }).untilIdle();
    return { why: e.attention().map((a) => a.what)[0] ?? "done", ms: Date.now() - began };
  };
  assert.equal((await ends((s) => waiting(s, () => after(250)))).why, "done");
  assert.equal((await ends(async (s) => (await waiting(s, () => after(150)), await never()))).why, "failed: it ran out of time");
  const { why, ms } = await ends((s) => waiting(s, never));
  assert.match(why, /^failed: it ran out of time, after it had waited \d+ minutes for room on the machine$/);
  assert.ok(ms >= 450 && ms < 2000, `four times its own time to wait, and then its own: ${ms}`);
  clearInterval(alive);
});

test("a clock stands still for all its waits together, also when they overlap, and no longer than it may", async () => {
  const after = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), clock = new Clock(60, 200);
  const one = clock.hold(), two = clock.hold();
  await after(80);
  one();
  await after(40);
  assert.deepEqual([clock.signal.aborted, clock.spent], [false, false], "the second still waits");
  two();
  const three = clock.hold();
  await after(130);
  assert.equal(clock.spent, true, "120 and then 80 more is all it may");
  three();
  await after(80);
  assert.equal(clock.signal.aborted, true);
  clock.stop();
});

test("a review's blockers go back to the builder; a review that failed is never a pass", async () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a")]);
  const seen: string[] = [];
  let n = 0;
  const review: Ports["review"] = async () => {
    n += 1;
    if (n === 1) throw new Error("reviewer crashed");
    return n === 2 ? { reviewed: true, send: "off by one in src/a.ts" } : { reviewed: true };
  };
  await new Runner(e, { turn: async (i) => (seen.push(i.messages.map((m) => m.body).join()), done), check: pass, review }).untilIdle();
  assert.deepEqual(seen, ["", "off by one in src/a.ts"]);
  assert.equal(n, 3);
  assert.equal(state(e, "s/a"), "done");
});

test("The owner's words that come while work is checked or reviewed are read before it is done", async () => {
  for (const during of ["check", "review"]) {
    const e = engineAt(), seen: string[] = [];
    e.createSwarm("s", "goal", [task("a")]);
    let said = false;
    const say = (at: string): void => void (at === during && !said && ((said = true), e.send("owner", "s/a", "note", "send only the chart")));
    await new Runner(e, { turn: async (i) => (seen.push(i.messages.map((m) => m.body).join()), done), check: async (...a) => (say("check"), pass(...a)), review: async () => (say("review"), { reviewed: true }) }).untilIdle();
    assert.deepEqual([seen, state(e, "s/a")], [["", "send only the chart"], "done"], during);
  }
});

test("work found along the way must fit the graph", () => {
  const e = engineAt();
  e.createSwarm("s", "goal", [task("a")]);
  assert.throws(() => e.addTasks("s", [task("b", [], { files: ["src/a.ts"] })]), Refused);
  e.addTasks("s", [task("b", ["a"], { files: ["src/a.ts"] })]);
  assert.equal(e.explain("s/b"), "waiting for s/a");
});

// The stage's proof: kill the service at every point it touches the store or the outside world, restart it, and the
// run must end the same. The outside world outlives the crash, as a worker's session file does.
class Crash extends Error {}

type World = { turns: Map<string, number>; sent: Set<string> };

async function runWithCrash(path: string, crashAt: number): Promise<{ outcome: unknown; steps: number; world: World }> {
  const world: World = { turns: new Map(), sent: new Set() };
  let step = 0;
  // Once it crashes the process is gone: nothing it still had running can write again until the next boot.
  let dead = false;
  const point = (): void => {
    if (!dead && ++step === crashAt) dead = true;
    if (dead) throw new Crash(`step ${step}`);
  };
  const boot = (): { engine: Engine; runner: Runner } => {
    const store = new Store(path, () => 0);
    const tx = store.tx.bind(store);
    store.tx = (work) => {
      point();
      const value = tx(() => {
        const inner = work();
        point();
        return inner;
      });
      point();
      return value;
    };
    const engine = new Engine(store, { ...RULES, slots: 3 });
    const once = (key: string, act: () => void): void => {
      if (world.sent.has(key)) return;
      act();
      world.sent.add(key);
    };
    const turn = async (i: TurnInput): Promise<TurnResult> => {
      const id = `${i.attempt}:${i.turn}:${i.messages.map((m) => m.id).join()}`;
      if (!i.resumed) world.turns.set(id, (world.turns.get(id) ?? 0) + 1);
      if (i.task === "s/b" && i.first) {
        // A restarted turn looks at what it already sent, as a resumed session does.
        if (!engine.store.one("select 1 from messages where sender = 's/b' and kind = 'question'")) once(`${id}:q`, () => engine.send("s/b", "s/a", "question", "which zone?"));
        return { outcome: "waiting", summary: "" };
      }
      const question = i.messages.find((m) => m.kind === "question");
      if (question && !engine.store.one("select 1 from messages where reply_to = ?", question.id)) engine.send(i.task, question.from, "answer", "UTC", question.id);
      if (i.task === "s/c" && i.first) {
        if (!engine.store.one("select 1 from decisions where task = 's/c'")) engine.ask("s/c", "tabs?", ["tabs", "list"], "tabs");
        return { outcome: "finished", summary: "s/c built" };
      }
      return { outcome: "finished", summary: `${i.task} built` };
    };
    const check: Ports["check"] = async (i) => (i.key === "s/d#1:check:1" ? { ok: false, failures: ["unit"] } : { ok: true, failures: [] });
    const chat = async (effect: any) => engine.finish(effect.key, () => { const { decision } = JSON.parse(effect.data); if (decision) engine.leadDone(decision); });
    return { engine, runner: new Runner(engine, { turn, check }, { chat }) };
  };
  for (;;) {
    let up: ReturnType<typeof boot> | null = null;
    try {
      up = boot();
      if (!up.engine.store.one("select 1 from swarms")) up.engine.createSwarm("s", "goal", [task("a"), task("b", ["a"]), task("c", ["a"]), task("d", ["b", "c"])]);
      up.engine.recover();
      await up.runner.untilIdle();
      const outcome = up.engine.outcome();
      up.engine.store.close();
      return { outcome, steps: step, world };
    } catch (error) {
      if (!(error instanceof Crash)) throw error;
      up?.runner.halt();
      await new Promise((r) => setImmediate(r));
      up?.engine.store.close();
      dead = false;
    }
  }
}

test("stopped at any step and restarted, a run ends exactly the same", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "harness-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clean = await runWithCrash(join(dir, "clean.db"), 0);
  assert.equal((clean.outcome as any).swarms[0].state, "done");
  assert.ok(clean.steps > 50, `only ${clean.steps} steps`);
  for (let at = 1; at <= clean.steps; at += 1) {
    const crashed = await runWithCrash(join(dir, `${at}.db`), at);
    assert.deepEqual(crashed.outcome, clean.outcome, `stopped at step ${at}`);
    for (const [turn, n] of crashed.world.turns) assert.equal(n, 1, `stopped at step ${at}: ${turn} was started afresh ${n} times`);
  }
  t.diagnostic(`${clean.steps} stopping points, all the same`);
});

test("an agent gets a file it turns out to need, unless one that could run beside it may change that file", () => {
  const e = new Engine(new Store(":memory:", () => 0), RULES);
  e.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.ts"], checks: ["true"] }, { key: "b", title: "b", brief: "b", deps: [], files: ["b.ts"], checks: ["true"] }, { key: "c", title: "c", brief: "b", deps: ["a"], files: ["c.ts"], checks: ["true"] }]);
  e.takeFiles("s/a", ["list.json", "c.ts"], "a list names every route");
  assert.deepEqual(JSON.parse(e.store.one("select files from tasks where id = 's/a'")!.files), ["a.ts", "list.json", "c.ts"]);
  assert.throws(() => e.takeFiles("s/a", ["b.ts"], "x"), /both may change b\.ts/);
  assert.throws(() => e.takeFiles("s/a", ["../x"], "x"), /not a path inside the repo/);
  assert.equal(JSON.parse(e.store.one("select files from tasks where id = 's/a'")!.files).length, 3);
});

test("what an agent says cannot be done goes to the orchestrator at once, and is not tried again as it is", async () => {
  const e = new Engine(new Store(":memory:", () => 0), RULES);
  e.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  let turns = 0;
  await new Runner(e, { turn: async () => ((turns += 1), { outcome: "blocked", summary: "there is no sign-in" }), check: async () => ({ ok: true, failures: [] }) }).untilIdle();
  assert.deepEqual([turns, e.store.one("select state from tasks")!.state], [1, "failed"]);
});

/** The orchestrator's line in a real file, with a clock that moves on, so it can be opened again as after a restart. */
function lineAt(path: string) {
  const store = new Store(path, () => Date.now()), e = new Engine(store, RULES);
  const due = (what: string): void => e.toLead({ by: "harness", text: `[harness] It is past Fri 12:40 PM, when you asked to be woken for s/a: ${what}` });
  const say = (by: string, text: string): void => e.store.tx(() => e.toLead({ by, text }));
  /** The next line it is given, which is then answered. Effects of other kinds are taken and left going. */
  const next = (): string | null => {
    for (let row = e.claim(); row !== undefined; row = e.claim()) {
      if (row.kind !== "chat") continue;
      const { text, question, decision } = JSON.parse(row.data);
      if (decision !== undefined) e.settleChoice(decision, "tabs", "the plan says so");
      e.finish(row.key, () => (question === undefined ? decision !== undefined && e.leadDone(decision) : e.answerLead(question, `The answer to ${/\] (.*)/.exec(text)![1]}`)));
      const until = Date.now() + 2;
      while (Date.now() < until);
      return text;
    }
    return null;
  };
  return { e, store, due: (what: string) => store.tx(() => due(what)), say, next };
}
const inFile = (t: { after: (f: () => void) => void }): string => {
  const dir = mkdtempSync(join(tmpdir(), "line-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "h.db");
};

test("The owner's lines go first, then builders', waits that are due are read together, and lines that waited before a restart go in that order", (t) => {
  const path = inFile(t), before = lineAt(path);
  before.e.createSwarm("s", "g", ["a", "b", "c", "d"].map((k) => task(k)));
  before.say("harness", "[harness] A batch landed");
  before.due("look at one");
  before.e.askLead("s/a", "Name of a?");
  before.due("look at two");
  before.say("session", "[session] It is mended");
  before.e.askLead("s/b", "Name of b?");
  before.e.ask("s/c", "Tabs or list?", ["tabs", "list"], "tabs");
  before.e.askLead("s/d", "Name of d?");
  before.say("owner", "How is it going?");
  before.store.close();

  const { e, store, next } = lineAt(path), given: string[] = [];
  e.recover();
  for (let line = next(); line !== null; line = next()) given.push(line);
  const short = given.map((l) => ["How is it", "Name of a", "Name of b", "Tabs or list", "Name of d", "A batch landed", "It is mended", "look at one", "look at two"].filter((w) => l.includes(w)).join(" + "));
  assert.deepEqual(short, ["How is it", "Name of a", "Name of b", "Tabs or list", "A batch landed", "Name of d", "look at one + look at two", "It is mended"]);
  // Each builder has the answer to its own question, and to no other.
  const answers = store.all("select m.recipient, q.sender, q.body asked, m.body from messages m join messages q on q.id = m.reply_to where m.kind = 'answer' order by m.recipient");
  assert.deepEqual(answers.map((a) => [a.recipient, a.sender, a.body.split("\n")[0]]), [["s/a", "s/a", "The answer to Name of a?"], ["s/b", "s/b", "The answer to Name of b?"], ["s/c", "s/c", "Tabs or list?"], ["s/d", "s/d", "The answer to Name of d?"]]);
  assert.equal(store.one("select count(*) n from effects where kind = 'chat' and state != 'done'")!.n, 0, "none is left behind");
  assert.equal(store.one("select count(*) n from effects where kind = 'chat' and began is null")!.n, 0, "each shows as read");
  store.close();
});

test("waits that were read together are all there again when that turn is cut off, and later ones join them", (t) => {
  const path = inFile(t), before = lineAt(path);
  before.due("one"), before.due("two");
  const cut = before.e.claim()!;
  assert.match(JSON.parse(cut.data).text, /: one\n\n\[harness\] It is past .*: two$/);
  before.store.close();

  const { e, store, due, say, next } = lineAt(path);
  e.recover();
  due("three");
  // Words that only quote one are a line of their own.
  say("session", "[session] It is past Fri 12:40 PM, when you asked to be woken: mine");
  const again = next()!;
  assert.deepEqual(["one", "two", "three", "mine"].map((w) => again.includes(`: ${w}`)), [true, true, true, false]);
  assert.match(next()!, /: mine$/);
  assert.equal(next(), null);
  store.close();
});

test("a stream of questions keeps no other line waiting for ever, and the owner's still go before both", (t) => {
  const { e, store, say, next } = lineAt(inFile(t));
  e.createSwarm("s", "g", [task("a")]);
  say("harness", "[harness] old"), say("harness", "[harness] older no more");
  const given: string[] = [];
  for (let n = 1; n <= 9; n += 1) {
    // There is always one more question in line.
    e.askLead("s/a", `Question ${n}?`);
    if (n === 4) say("owner", "Mine");
    given.push(next()!.replace(/^\[question \d+ from the agent on s\/a\] (Question \d+)[\s\S]*$/, "$1"));
  }
  assert.deepEqual(given, ["Question 1", "Question 2", "Question 3", "Mine", "[harness] old", "Question 4", "Question 5", "Question 6", "[harness] older no more"]);
  store.close();
});

test("a builder asks the orchestrator and has its answer in the same turn, or is woken with it, at no cost in attempts", async () => {
  const e = new Engine(new Store(":memory:", () => 0), RULES);
  e.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const mail: string[] = [];
  await new Runner(e, {
    turn: async (i) => {
      mail.push(i.messages.map((m) => `${m.from}: ${m.body}`).join());
      if (i.turn === 1) return (e.askLead("s/a", "Which name?"), { outcome: "waiting", summary: "" });
      return { outcome: "finished", summary: "" };
    }, check: async () => ({ ok: true, failures: [] }),
  }, { chat: async (effect: any) => { const { question, text } = JSON.parse(effect.data); assert.match(text, /from the agent on s\/a\] Which name\?/); e.finish(effect.key, () => e.answerLead(question, "Use b.")); } } as any).untilIdle();
  assert.deepEqual([mail, { ...e.store.one("select state, attempt from tasks") }], [["", "orchestrator: Use b."], { state: "done", attempt: 1 }]);
  // Said twice, it is given once.
  e.store.tx(() => e.answerLead(e.store.one("select id from messages where kind = 'question'")!.id, "Use c."));
  assert.equal(e.store.one("select count(*) n from messages where kind = 'answer'")!.n, 1);
});

test("a turn spent waiting for an answer is not taken from the work, and nobody can ask without end", async () => {
  const run = async (asks: number) => {
    const e = engineAt(":memory:", { turns: 2 });
    e.createSwarm("s", "g", [task("a")]);
    let turns = 0, checks = 0;
    await new Runner(e, {
      turn: async () => (++turns <= asks ? (e.askLead("s/a", `Question ${turns}?`), { outcome: "waiting", summary: "" }) : done),
      check: async () => ({ ok: ++checks > 1, failures: ["not yet"] }),
    }, { chat: async (effect: any) => { const { question } = JSON.parse(effect.data); e.finish(effect.key, () => question && e.answerLead(question, "Go on.")); } } as any).untilIdle();
    return [turns, state(e, "s/a")];
  };
  assert.deepEqual(await run(2), [4, "done"]);
  assert.deepEqual(await run(99), [4, "failed"]);
});

test("a task is changed while it is built: its agent is told, its new check is the one that runs, and what it builds on stays", async () => {
  const e = new Engine(new Store(":memory:", () => 0), RULES), ran: string[] = [], told: string[] = [];
  e.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["old"] }, { key: "b", title: "b", brief: "b", deps: [], files: ["b"], checks: ["true"] }]);
  await new Runner(e, {
    turn: async (i) => {
      if (i.task === "s/a" && i.turn === 1) {
        e.edit("s/a", { files: ["a", "c"], checks: ["new"] });
        assert.throws(() => e.edit("s/a", { files: ["b"] }), /both may change b/);
        assert.throws(() => e.edit("s/a", { deps: ["b"] }), /stop it first/);
      }
      if (i.task === "s/a") told.push(...i.messages.map((m) => m.body));
      return { outcome: "finished", summary: "" };
    }, check: async (i) => (i.task === "s/a" && ran.push(...i.checks), { ok: true, failures: [] }),
  }).untilIdle();
  assert.deepEqual(ran, ["new"]);
  assert.match(told.join(), /- c[\s\S]*Checks that must pass:\n- new/);
  assert.equal(e.store.one("select attempt from tasks where key = 'a'")!.attempt, 1);
});

test("a turn lost to a fault from outside or a rollback is not counted, up to as many again", async () => {
  const run = async (free: boolean) => {
    const e = engineAt(":memory:", { turns: 2 });
    e.createSwarm("s", "goal", [task("a")]);
    let turns = 0;
    await new Runner(e, { turn: async () => ((turns += 1), done), check: async () => ({ ok: false, failures: ["504"], ...(free ? { free } : {}) }) }).untilIdle();
    assert.equal(state(e, "s/a"), "failed");
    return turns;
  };
  assert.deepEqual([await run(false), await run(true)], [2, 4]);

  const e = engineAt(":memory:", { turns: 1 });
  e.createSwarm("s", "goal", [task("a")]);
  const runner = new Runner(e, { turn: async () => done, check: pass });
  await runner.untilIdle();
  e.store.tx(() => e.sendBack("s/a", "It was taken back out of main", "a rollback"));
  await runner.untilIdle();
  assert.equal(state(e, "s/a"), "done");
  e.store.tx(() => e.sendBack("s/a", "its test is red"));
  assert.equal(state(e, "s/a"), "failed");
});

test("work that fails as before with nothing changed goes to the orchestrator, and spends no more turns", async () => {
  const run = async (check: (n: number, e: Engine) => object) => {
    const e = new Engine(new Store(":memory:", () => 0), { ...RULES, turns: 5 });
    e.createSwarm("s", "g", [task("a")]);
    let turns = 0, checks = 0;
    await new Runner(e, { turn: async () => ((turns += 1), done), check: async () => ({ ok: false, failures: ["look again", "x"], ...check((checks += 1), e) }) }).untilIdle();
    assert.equal(state(e, "s/a"), "failed");
    return [turns, retryHelps(e.store.one("select note from attempts")!.note)];
  };
  assert.deepEqual(await run(() => ({ tree: "t1" })), [2, false]);
  assert.deepEqual(await run((n) => ({ tree: `t${n}` })), [5, true], "the work changed");
  assert.deepEqual(await run((n) => ({ tree: "t1", failures: [`${n}`] })), [5, true], "it failed in another way");
  assert.deepEqual(await run(() => ({})), [5, true], "the machine and not the code");
  assert.deepEqual(await run((n, e) => (n === 2 && e.send("orchestrator", "s/a", "note", "Try this."), { tree: "t1" })), [3, false], "it has not read a word meant for it");
  assert.deepEqual((await run(() => ({ tree: "t1", free: true })))[0], 10, "a fault from outside");
});

test("a task whose change has landed is done, whichever came first", async () => {
  const e = engineAt(":memory:", { turns: 1 });
  e.createSwarm("s", "goal", [task("a"), task("b")]);
  const car = (id: string, to: string) => e.store.run("insert into cars (task, sha, state) values (?, 'c', ?)", id, to);
  e.stop("s/a", "used up");
  car("s/a", "batched");
  assert.equal(state(e, "s/a"), "failed");
  e.store.tx(() => e.landed("s/a"));
  assert.equal(state(e, "s/a"), "done");
  car("s/b", "landed");
  e.stop("s/b", "used up");
  assert.equal(state(e, "s/b"), "done");
  assert.equal(e.store.one("select state from swarms")!.state, "done");
});
