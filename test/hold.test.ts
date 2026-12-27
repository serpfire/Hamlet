import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { HOLD_MS, held, hold, letGoWhenOver } from "../src/hold.ts";
import type { WorkerCall } from "../src/ports.ts";
import { Store } from "../src/store.ts";

test("a hold lets the turn that is going end and no other begin, keeps nothing else back, and ends with its time and at a start", () => {
  let now = 1000;
  const store = new Store(":memory:", () => now), engine = new Engine(store, RULES);
  const line = (n: number, by: string): void => engine.effect(`chat:${n}`, "chat", "orchestrator", { by, text: "x" });
  const wentOn = (): number => store.one("select count(*) n from events where type = 'lead.let-go'")!.n;
  line(1, "harness"), line(2, "session");
  assert.equal(engine.claim()!.key, "chat:1");
  assert.equal(hold(store), true);
  assert.equal(store.one("select state from effects where key = 'chat:1'")!.state, "started");
  engine.finish("chat:1", () => {});
  engine.effect("land:1", "land", "1");
  assert.equal(engine.claim()!.key, "land:1", "the queue goes on");
  assert.equal(engine.claim(), undefined);
  now += HOLD_MS - 1, letGoWhenOver(store);
  assert.deepEqual([held(store), wentOn(), engine.claim()], [true, 0, undefined]);
  now += 1, letGoWhenOver(store), letGoWhenOver(store);
  assert.deepEqual([wentOn(), engine.claim()!.key], [1, "chat:2"]);

  // A start ends it, and the turn it cut off is begun again as one that was begun before.
  assert.equal(hold(store), true);
  engine.finish("land:1", () => {});
  engine.recover();
  assert.equal(held(store), false);
  assert.deepEqual([engine.claim()].map((e) => [e!.key, e!.starts]), [["chat:2", 2]]);

  // While the owner waits, in line or being answered, there is none.
  line(3, "owner");
  assert.deepEqual([hold(store), held(store)], [false, false]);
  engine.finish("chat:2", () => {}), engine.claim();
  assert.equal(hold(store), false);
  engine.finish("chat:3", () => {});
  assert.equal(hold(store), true);
});

test("The owner's line ends the hold, and a turn a restart cut off is told so", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hold-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git");
  git(dir, "clone", "--quiet", "origin.git", "repo");
  writeFileSync(join(dir, "repo/x.txt"), "0");
  git(join(dir, "repo"), "add", "."), git(join(dir, "repo"), "commit", "--quiet", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const lines: string[] = [];
  let end: () => void = () => {};
  const claude = {
    run: (call: WorkerCall, signal: AbortSignal) => new Promise<{ ok: boolean; tokens: number; turns: number; text: string }>((resolve, reject) => {
      lines.push(call.prompt);
      end = () => resolve({ ok: true, tokens: 1, turns: 1, text: "ok" });
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
    steer: async () => false,
  };
  let service = await start(join(dir, "harness.json"), { workers: { claude } });
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const post = async (path: string, body: object): Promise<[number, string]> => {
    const door = new URL(service.url), r = await fetch(`${door.origin}${path}`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `harness=${door.searchParams.get("key")}` }, body: JSON.stringify(body) });
    return [r.status, await r.text()];
  };
  const say = (text: string, from?: string) => post("/api/chat", { text, from }), act = (tool: string) => post("/api/do", { from: "session", tool, args: {} });
  const until = async (is: () => boolean, ms = 10_000) => { for (let i = 0; i < ms / 50 && !is(); i += 1) await new Promise((r) => setTimeout(r, 50)); assert.ok(is()); };
  const still = async (n: number) => { await new Promise((r) => setTimeout(r, 400)); assert.equal(lines.length, n); };
  const last = (): string => lines.at(-1)!.split("\n").at(-1)!;

  await say("one", "session"), await until(() => lines.length === 1);
  assert.deepEqual(await act("hold_orchestrator"), [200, '{"result":"held"}']);
  await say("two", "session"), end(), await still(1);
  await say("Are you there?"), await until(() => lines.length === 2);
  assert.equal(last(), "Are you there?");
  const refused = await act("hold_orchestrator");
  assert.deepEqual([refused[0], refused[1].includes("The owner waits for an answer")], [400, true]);
  end(), await until(() => lines.length === 3);
  assert.equal(last(), "[session] two");
  assert.ok(lines.every((l) => !l.includes("was cut off")));

  // Released, and run out: the next line goes on by itself both times.
  await act("hold_orchestrator"), await say("three", "session"), end(), await still(3);
  await act("release_orchestrator"), await until(() => lines.length === 4);
  await act("hold_orchestrator"), await say("four", "session"), end(), await still(4);
  service.engine.store.set("lead.held", "1"), await until(() => lines.length === 5, 15_000);

  // A restart in the middle of a turn.
  await service.stop();
  service = await start(join(dir, "harness.json"), { workers: { claude } });
  await until(() => lines.length === 6);
  assert.match(lines[5], /was cut off before it ended[\s\S]*Do not start, send or change anything a second time[\s\S]*\[session\] four$/);
  await say("five", "session"), end(), await until(() => lines.length === 7);
  assert.doesNotMatch(lines[6], /was cut off/);
});

test("the orchestrator, its builders and its reviewers have no way to hold it", async () => {
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  const tools = (makeTools as (...args: any[]) => ReturnType<typeof makeTools>)(engine, {}, { allowChecks: [], decided: [], tests: [], track: null }, {}, {});
  const names = toolList(tools).map((x: any) => x.name);
  for (const name of ["hold_orchestrator", "release_orchestrator"]) {
    assert.ok(name in tools && !names.includes(name));
    assert.throws(() => callTool(tools, name, {}, "orchestrator"), /only [Tt]he owner can use/);
  }
  const agents = new AgentTools(engine, Buffer.from("k"), async () => []);
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.txt"], checks: ["x"] }]);
  for (const who of ["s/a#1", "s/a#1:security"]) {
    const answer = JSON.stringify(await agents.handle(who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hold_orchestrator", arguments: {} } }));
    assert.match(answer, /no tool hold_orchestrator/);
  }
  assert.equal(held(engine.store), false);
});
