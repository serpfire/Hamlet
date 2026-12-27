import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Checks, Once } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine } from "../src/engine.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const says = (...tests: string[]): Once => ({ passed: tests.length === 0, out: tests.map((n) => `api/tests/${n}.test.js tests only code nothing live loads (api/src/${n}.js, api/src/more.js): connect the code, or remove both\n`).join("") });
const never = new AbortController().signal, NEW = ["node new-way one", "node new-way two"], OLD = "node old-way";

/** `now` is what the script says of the batch, and `was` what it says of the base. */
function rig(t: TestContext, now: () => Once, was: () => Once = () => says(), more: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), "unused-")), clock = { now: 1_000_000 }, ran: string[] = [], open = new Set<string>();
  let n = 0;
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "repo")), execFileSync("git", ["init", "-q", join(dir, "repo")]);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "p", repo: "repo", work: "work", allowChecks: ["node"], unusedCode: "node unused.mjs", landChecks: NEW.map((run) => ({ run, paths: ["web/**"], slow: true, off: { name: "groups", run: OLD } })), ...more }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => clock.now), engine = new Engine(store, project.rules);
  const repo = { project, at: async (name: string) => (open.add(name), name), drop: async (name: string) => void open.delete(name) } as unknown as Repo;
  const checks = { once: async (path: string, command: string) => (assert.equal(command, "node unused.mjs"), ran.push(path), path === "unused-7" ? now() : was()) } as unknown as Checks;
  const queue = new Queue(engine, repo, checks), tools = makeTools(engine, queue, project, {} as any, {} as any);
  const riders = [{ task: "s/a", paths: ["api/src/a.js", "api/tests/a.test.js"] }, { task: "s/b", paths: ["api/src/b.js"] }];
  return { store, engine, queue, clock, ran, open, look: async (signal = never, key = `unused:${n += 1}`) => {
      engine.effect(key, "unused", "7"), store.run("update effects set state = 'started' where key = ?", key);
      await queue.unused.carry(key, { id: 7, base: "base", head: "head", riders }, signal);
      return store.one("select state, outcome from effects where key = ?", key)!;
    },
    tool: async (args: object = {}): Promise<any> => callTool(tools, "landing_checks", args, "orchestrator"),
    told: (): string[] => store.all("select data from effects where kind = 'chat'").map((e) => JSON.parse(e.data).text), events: (type: string): any[] => store.all("select data from events where type = ?", type).map((e) => JSON.parse(e.data)) };
}

test("a test of code that nothing uses is told to the orchestrator once, with the task it came from, and one that was there before is not", async (t) => {
  const r = rig(t, () => says("a", "old", "lost"), () => says("old"));
  await r.look();
  assert.equal(r.told().length, 1);
  assert.match(r.told()[0], /Batch 7 \(s\/a, s\/b\) landed[^]*2 tests[^]*- api\/tests\/a\.test\.js, about api\/src\/a\.js, api\/src\/more\.js: from s\/a\n- api\/tests\/lost\.test\.js[^\n]*a change in this batch took away what used it\n[^]*a warning[^]*not [Tt]he owner's/);
  assert.doesNotMatch(r.told()[0], /old\.test/);
  assert.deepEqual([r.ran, [...r.open]], [["unused-7", "unused-base-7"], []], "no copy is left");
  await r.look();
  assert.equal(r.told().length, 1, "a step that is done again tells nothing twice");
});

test("the base is only looked at when the batch has one to name, and a batch without code not at all", async (t) => {
  const clean = rig(t, () => says());
  await clean.look(), assert.deepEqual([clean.ran, clean.told()], [["unused-7"], []]);
  assert.deepEqual([["docs/a.md"], ["docs/a.md", "web/a.vue"]].map((paths) => clean.queue.unused.wants(paths)), [false, true]);
});

test("a script that is missing, breaks or never ends accuses nobody, and it is written down", async (t) => {
  const missing: Once = { passed: false, out: "Error: Cannot find module 'unused.mjs'" };
  for (const [now, was] of [[() => missing, () => says()], [() => ({ passed: null, out: "" }), () => says()], [() => { throw new Error("no room"); }, () => says()], [() => says("a"), () => missing]] as [() => Once, () => Once][]) {
    const r = rig(t, now, was);
    assert.deepEqual({ ...(await r.look()) }, { state: "done", outcome: "failed" });
    assert.deepEqual([r.told(), r.events("unused.failed").length, [...r.open]], [[], 1, []]);
  }
  const stop = new AbortController(), stopped = rig(t, () => (stop.abort(), { passed: null, out: "" }));
  assert.equal((await stopped.look(stop.signal)).state, "started", "a service that stops does it again when it is back");
  assert.deepEqual([stopped.told(), stopped.events("unused.failed")], [[], []]);
});

test("each switch works at once, stands on its own, and shows what to judge it by", async (t) => {
  const r = rig(t, () => says("a"));
  const lands = (): string[] => (r.queue as any).landChecks({ cars: JSON.stringify(["s/a"]) }).map((c: any) => c.run);
  r.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "a", deps: [], files: ["web/a.js"], checks: ["node -e 1"] }]);
  r.store.run("insert into commits (task, base, sha, small, paths) values ('s/a', '', '', 0, '[\"web/a.js\"]')");
  assert.deepEqual(lands(), NEW);
  for (const [i, ms] of [999_000, 200_000, 210_400, 190_000, 230_000, 205_000].entries()) r.store.run("insert into results (tree, command, ok, output, ms, at) values (?, ?, 1, '', ?, ?), (?, ?, 1, '', 10000, ?)", `t${i}`, NEW[0], ms, i, `t${i}`, NEW[1], i);
  r.store.run("insert into results (tree, command, ok, output, ms, at) values ('half', ?, 1, '', 1000, 99), ('half', ?, 0, '', 1000, 99)", ...NEW);
  r.store.run("insert into results (tree, command, ok, output, ms, at) values ('t', ?, 1, '', 233000, 1), ('u', ?, 0, '', 9, 2)", OLD, OLD);
  const off = await r.tool({ which: "groups", switch: "off" });
  assert.deepEqual(off.groups, { on: false, seconds_when_on: { newest_green_runs: 5, median: 215, lowest: 200, highest: 240 }, seconds_when_off: { newest_green_runs: 1, median: 233, lowest: 233, highest: 233 } });
  assert.deepEqual([lands(), (r.queue as any).commands({ id: 0, cars: JSON.stringify(["s/a"]) }), off["unused-code"].on], [[OLD, OLD], [OLD], true]);
  assert.equal((await r.tool({ which: "groups", switch: "on" })).groups.on, true), assert.deepEqual(lands(), NEW);
  await r.tool({ which: "unused-code", switch: "off" }), await r.look();
  assert.deepEqual([r.ran, r.told()], [[], []]);
  await r.tool({ which: "unused-code", switch: "on" }), await r.look();
  assert.equal(r.told().length, 1), assert.equal((await r.tool())["unused-code"].warnings_in_7_days, 1);
  for (const odd of [{ which: "groups" }, { which: "else", switch: "off" }, { which: "groups", switch: "maybe" }]) await assert.rejects(r.tool(odd));
});

test("without the settings there is no switch and no call, and odd ones are refused", async (t) => {
  const r = rig(t, () => says("a"), undefined, { unusedCode: null, landChecks: [] });
  await r.look(), assert.deepEqual(r.ran, []), await assert.rejects(r.tool());
  for (const odd of [{ unusedCode: 1 }, { landChecks: [{ run: "x", off: { name: "unused-code", run: "y" } }] }, { landChecks: [{ run: "x", off: { name: "a" } }] }]) assert.throws(() => rig(t, () => says(), undefined, odd), /unusedCode is not a command|needs in off/);
});
