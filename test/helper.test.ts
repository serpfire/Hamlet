import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { chooseMind } from "../src/chosen.ts";
import { Checks } from "../src/checks.ts";
import { Engine, RULES, type ReviewResult, type TurnInput } from "../src/engine.ts";
import { callHelper, helperCases, mindNow, noteOut, switchHelper, type HelperRules } from "../src/helper.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";

const helper: HelperRules = { models: [{ model: "fable", effort: "high", level: "Week (Fable)" }, { model: "opus", effort: "max" }], after: 2, perDay: 2, stopAt: 85, stopAtOpen: 60 };
const extra = (store: Store, on: boolean | null, window = "week", at = 1): void => store.set(`limit.claude.main.${window}`, JSON.stringify({ window, blocked: false, extra: on, at }));
const levels = (store: Store, all: number, fable: number | null): void => store.set("level.claude.main", JSON.stringify({ levels: [{ name: "Session", used: 5 }, { name: "Week (all models)", used: all }, ...(fable === null ? [] : [{ name: "Week (Fable)", used: fable }])] }));
const task = (key: string) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] });

test("the helper's model is the first the plan has enough left for, and none when the builders need the rest", () => {
  let now = 1000;
  const store = new Store(":memory:", () => now), pick = () => mindNow(store, helper, "claude")?.model ?? null;
  assert.equal(pick(), null, "nobody knows how much is left");
  levels(store, 60, 0);
  assert.equal(pick(), null, "it has not said whether it can be charged past its limits");
  levels(store, 59, 60);
  assert.equal(pick(), "opus");
  extra(store, false);
  assert.equal(pick(), "fable");
  extra(store, true, "session", 2);
  assert.equal(pick(), "opus", "the newest answer counts");
  extra(store, false, "session", 3);
  levels(store, 65, 0);
  assert.deepEqual(mindNow(store, helper, "claude"), { model: "fable", effort: "high" });
  levels(store, 65, 85);
  assert.deepEqual(mindNow(store, helper, "claude"), { model: "opus", effort: "max" });
  levels(store, 65, null);
  assert.equal(pick(), "opus", "the plan has no Fable");
  levels(store, 85, 0);
  assert.equal(pick(), null);
  levels(store, 10, 0);
  noteOut(store, "claude", "fable", 90_000);
  assert.equal(pick(), "opus");
  now = 90_000_001;
  assert.equal(pick(), "fable", "its limit has come back");
});

/** Runs one task whose reviews end as `reviews` says, in order, with someone who tries it again each time it fails, up to `retries`. */
async function run(reviews: ReviewResult[], retries: number, ready: (store: Store) => void = () => {}): Promise<{ turns: string[]; engine: Engine }> {
  const store = new Store(":memory:", () => 0), engine = new Engine(store, { ...RULES, helper });
  levels(store, 10, 0);
  ready(store);
  engine.createSwarm("s", "g", [task("a")]);
  const turns: string[] = [];
  const runner = new Runner(engine, { turn: async (i: TurnInput) => (turns.push(i.attempt), { outcome: "finished", summary: `did ${i.attempt}` }), check: async () => ({ ok: true, failures: [] }), review: async () => reviews.shift() ?? { reviewed: true } });
  await runner.untilIdle();
  for (let n = 0; n < retries && engine.store.one("select state from tasks")!.state === "failed"; n += 1) (engine.retry("s/a"), await runner.untilIdle());
  return { turns, engine };
}
const stuck: ReviewResult = { reviewed: true, stuck: "A finding is still open after the fix: x" };
const state = (e: Engine): string => e.store.one("select state from tasks")!.state;
const count = (e: Engine, type: string): number => e.store.one("select count(*) n from events where type = ?", type)!.n;

test("a problem that outlasts two fixes goes to the helper by itself, once, and then to the orchestrator", async () => {
  const one = await run([stuck], 0);
  assert.deepEqual([state(one.engine), one.turns.length, count(one.engine, "helper.called")], ["failed", 1, 0], "one fix is not enough");

  const won = await run([stuck, stuck], 1);
  assert.deepEqual([state(won.engine), won.turns, count(won.engine, "task.failed")], ["done", ["s/a#1", "s/a#2", "s/a#3"], 1]);
  const [c] = helperCases(won.engine.store) as any[];
  assert.deepEqual([c.attempt, c.asked.model, c.ended.ok, c.landed], ["s/a#3", "fable", true, false]);

  const lost = await run([stuck, stuck, stuck, stuck], 2);
  assert.deepEqual([state(lost.engine), lost.turns.length, count(lost.engine, "helper.called")], ["failed", 4, 1]);

  const more = await run([stuck, stuck, { reviewed: true, send: "still wrong" }], 1);
  assert.deepEqual([state(more.engine), more.turns.slice(2)], ["done", ["s/a#3", "s/a#3"]], "its work is reviewed as any other");
});

test("no helper comes when it is off, when the plan runs low, or past the day's number", async () => {
  for (const ready of [(s: Store) => switchHelper(s, false, "owner"), (s: Store) => levels(s, 90, 0), (s: Store) => ["x#2", "y#2"].forEach((a) => s.event("helper.called", a, {}))]) {
    const { engine } = await run([stuck, stuck], 1, ready);
    assert.equal(state(engine), "failed");
    assert.equal(engine.store.one("select 1 from events where type = 'helper.called' and ref glob 's/a*'"), undefined);
  }
  const store = new Store(":memory:", () => 0);
  assert.equal(callHelper(store, null, "claude", "s/a", "s/a#3"), false, "a project without one");
});

function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "helper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(dir, "repo/x.txt"), "0");
  git(join(dir, "repo"), "add", "-A"), git(join(dir, "repo"), "commit", "-qm", "start"), git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  mkdirSync(join(dir, "work"), { recursive: true });
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["true"], models: { claude: "builder" }, rules: { helper } }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => Date.now()), engine = new Engine(store, project.rules), repo = new Repo(project);
  levels(store, 10, 0);
  return { project, store, engine, repo };
}

test("the helper runs on its own model in a fresh session, knows what was tried, and goes on with the next model when the first is not there", async (t) => {
  for (const [words, limited] of [["You've hit your Fable limit", true], ["There's an issue with the selected model (fable). It may not exist or you may not have access to it.", false]] as const) {
    const { project, store, engine, repo } = rig(t);
    engine.createSwarm("s", "g", [task("a")]);
    store.run("update attempts set state = 'failed', note = 'the date is still wrong' where id = 's/a#1'");
    store.event("turn.ended", "s/a#1:turn:1", { outcome: "finished", said: "I changed the date" });
    store.run("insert into attempts (id, task, n, provider, state) values ('s/a#2', 's/a', 2, 'claude', 'running')");
    store.event("helper.called", "s/a#2", { model: "fable" });
    const calls: WorkerCall[] = [];
    const run = async (call: WorkerCall) => {
      calls.push(call);
      call.save(`s${calls.length}`);
      if (call.model !== "fable") return { ok: true, text: "found it", tokens: 9, fresh: 4, said: 1, ran: "claude-opus-9", turns: 1 };
      if (limited) call.onLimit({ window: "seven_day_fable", used: 1, resetsAt: Date.now() / 1000 + 9999, blocked: true });
      return { ok: false, text: words, tokens: 0, turns: 0, limited };
    };
    const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
    const input = (attempt: string): TurnInput => ({ key: `${attempt}:turn:1`, attempt, task: "s/a", swarm: "s", provider: "claude", turn: 1, first: true, resumed: false, title: "a", brief: "b", files: ["a"], checks: ["true"], messages: [] });
    assert.equal((await ports.turn(input("s/a#2"), new AbortController().signal)).outcome, "finished");
    assert.deepEqual(calls.map((c) => [c.model, c.effort, c.session, c.part]), [["fable", "high", null, 0], ["opus", "max", null, 1]]);
    assert.ok(calls.every((c) => /I changed the date[\s\S]*the date is still wrong/.test(c.prompt)));
    assert.equal(engine.limited().size, 0, "the builders go on");
    assert.deepEqual(store.all("select json_extract(data, '$.ran') r, json_extract(data, '$.fresh') f from events where type = 'worker.turn' order by seq desc limit 1").map((r) => [r.r, r.f]), [["claude-opus-9", 4]]);
    const setup = (): unknown => JSON.parse(store.one("select data from events where type = 'worker.turn' order by seq desc limit 1")!.data).setup;
    assert.equal(setup(), undefined, "what a helper runs on says nothing of the builders");
    // A builder is as it was.
    await ports.turn(input("s/a#1"), new AbortController().signal);
    assert.deepEqual([calls[2].model, calls[2].effort, /take over/.test(calls[2].prompt)], ["builder", undefined, false]);
    assert.deepEqual(setup(), { provider: "claude", model: "claude-opus-9", effort: "usual", version: null });
  }
});

test("a model the orchestrator chose for a task is used from a try's first session to its last, and the builders' own goes on when it is not there", async (t) => {
  for (const there of [true, false]) {
    const { project, store, engine, repo } = rig(t);
    engine.createSwarm("s", "g", [task("a"), task("b")]);
    const calls: WorkerCall[] = [];
    const run = async (call: WorkerCall) => {
      calls.push(call), call.save(`s${calls.length}`);
      if (call.model !== "fable" || there) return { ok: true, text: "done", tokens: 9, turns: 1 };
      call.onLimit({ window: "seven_day_fable", used: 1, resetsAt: Date.now() / 1000 + 9999, blocked: true });
      return { ok: false, text: "You've hit your Fable limit", tokens: 0, turns: 0, limited: true };
    };
    const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
    const turn = (id: string, n: number) => ports.turn({ key: `${id}#1:turn:${n}`, attempt: `${id}#1`, task: id, swarm: "s", provider: "claude", turn: n, first: n === 1, resumed: false, title: "a", brief: "b", files: ["a"], checks: ["true"], messages: [] }, new AbortController().signal);
    await turn("s/b", 1);
    chooseMind(engine, project, "s/a", "fable", "xhigh", "it untangles three sign-in paths", "orchestrator");
    // Chosen while its first try goes on: that one keeps the model it began with.
    chooseMind(engine, project, "s/b", "fable", "xhigh", "it untangles three sign-in paths", "orchestrator");
    await turn("s/b", 2), await turn("s/a", 1);
    // Another choice, or none any more, changes nothing in a try that has begun.
    store.set("chosen.s/a", null);
    await turn("s/a", 2);
    assert.deepEqual(calls.map((c) => [c.model, c.effort]), [["builder", undefined], ["builder", undefined], ["fable", "xhigh"], ...(there ? [["fable", "xhigh"]] : [["builder", "xhigh"], ["builder", "xhigh"]])]);
    assert.deepEqual([engine.limited().size, store.all("select 1 from events where type = 'chosen.model-out'").length], [0, there ? 0 : 1]);
  }
});

test("how live errors are read is held to its form", (t) => {
  const { project } = rig(t), file = join(project.work, "../harness.json"), all = JSON.parse(readFileSync(file, "utf8")), good = { where: "db", question: "q", minutes: 15, days: 7 }, lookups = [{ name: "db", run: "true", about: "x", for: ["orchestrator"] }];
  const read = (liveErrors: unknown) => (writeFileSync(file, JSON.stringify({ ...all, lookups, liveErrors })), readProject(file).liveErrors);
  assert.deepEqual(read(good), good);
  assert.equal(read(null), null);
  for (const bad of [{ ...good, where: "other" }, { ...good, minutes: 1 }, { ...good, question: "" }, { ...good, days: 0 }, "often"]) assert.throws(() => read(bad), /liveErrors needs/);
  Object.assign(lookups[0], { later: 5 });
  assert.throws(() => read(good), /lookups that answer at once/);
});
