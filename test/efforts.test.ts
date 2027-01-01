// The effort builders think with by the project's settings: checked, handed to the worker, below a choice for one task, and found in the log as a switch.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Checks } from "../src/checks.ts";
import { chooseMind } from "../src/chosen.ts";
import { Engine } from "../src/engine.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { switches } from "../src/setups.ts";
import { Store } from "../src/store.ts";

function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "efforts-")), git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo"), mkdirSync(join(dir, "work"));
  git(join(dir, "repo"), "commit", "-q", "--allow-empty", "-m", "start"), git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  const read = (more: object = {}) => (writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["true"], models: { claude: "builder" }, ...more })), readProject(join(dir, "harness.json")));
  let now = 0;
  const store = new Store(":memory:", () => (now += 1)), calls: WorkerCall[] = [];
  /** One first turn of a task, on what these settings say. The worker tells what it was given, as the real ones do, or nothing. */
  const turn = async (id: string, more: object = {}, tells = true, choose?: (engine: Engine, project: ReturnType<typeof read>) => void): Promise<string | undefined> => {
    const project = read(more), engine = new Engine(store, project.rules), repo = new Repo(project);
    engine.createSwarm(id, "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
    choose?.(engine, project);
    const run = async (call: WorkerCall) => (calls.push(call), { ok: true, text: "done", tokens: 9, turns: 1, ran: "model-a", ...(tells && call.effort ? { effort: call.effort } : {}) });
    const ports = makePorts({ engine, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
    await ports.turn({ key: `${id}/a#1:turn:1`, attempt: `${id}/a#1`, task: `${id}/a`, swarm: id, provider: "claude", turn: 1, first: true, resumed: false, title: "a", brief: "b", files: ["a"], checks: ["true"], messages: [] }, new AbortController().signal);
    return JSON.parse(store.one("select data from events where type = 'worker.turn' order by seq desc limit 1")!.data).setup?.effort;
  };
  return { read, store, calls, turn };
}

test("a wrong effort or provider stops the service with its name, and left out there is none", (t) => {
  const { read } = rig(t);
  assert.deepEqual(read().efforts, {});
  assert.deepEqual(read({ efforts: { claude: "low", codex: "max" } }).efforts, { claude: "low", codex: "max" });
  for (const efforts of [{ claude: "huge" }, { claude: null }, { orchestrator: "low" }, ["low"], "low", null]) assert.throws(() => read({ efforts }), /efforts: .* needs a provider, claude or codex, and one of low, medium, high, xhigh, max/, JSON.stringify(efforts));
});

test("builders are given it and the log keeps it, a choice for one task goes first, and nothing changes without the setting", async (t) => {
  const { calls, turn } = rig(t), low = { efforts: { claude: "low" } };
  assert.equal(await turn("s1"), "usual");
  assert.ok(!("effort" in calls[0]), "the worker is told nothing, as before");
  assert.equal(await turn("s2", { efforts: { codex: "low" } }), "usual", "another provider's says nothing here");
  assert.deepEqual([await turn("s3", low), await turn("s4", low, false)], ["low", "low"]);
  const chosen = await turn("s5", low, true, (engine, project) => chooseMind(engine, project, "s5/a", "builder", "high", "it untangles three sign-in paths", "orchestrator"));
  assert.deepEqual([calls.map((c) => c.effort), chosen], [[undefined, undefined, "low", "low", "high"], undefined]);
});

test("a change of it is a switch by itself, as a change of the model is", async (t) => {
  const { store, turn } = rig(t);
  await turn("s1");
  for (const id of ["s2", "s3", "s4"]) await turn(id, { efforts: { claude: "low" } });
  assert.deepEqual(switches(store).map((s) => s.title), ["Builders on Claude: low effort, before usual"]);
});
