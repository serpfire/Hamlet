import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { codexWorker } from "../src/codex.ts";
import type { WorkerCall } from "../src/ports.ts";

// Stands in for `codex app-server`: it says what the owner's settings hold, writes down what a thread is started with, and ends the turn.
const CLI = `#!${process.execPath}
const say = (m) => console.log(JSON.stringify(m));
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "config/read") return say({ id, result: { config: JSON.parse(process.env.THEIRS), origins: {}, layers: null } });
  if (method.startsWith("thread/")) require("fs").writeFileSync(process.env.SEEN, JSON.stringify({ method, params }));
  say({ id, result: method.startsWith("thread/") ? { thread: { id: "t1" } } : method === "initialize" ? { userAgent: "harness/0.80.0 (Mac OS 26.1.0; arm64) unknown (harness; 0.1.0)" } : { turn: { id: "u1" } } });
  if (method === "turn/start") say({ method: "turn/completed", params: { turn: { status: "completed" } } });
});
`;

async function started(t: TestContext, theirs: object, more: Partial<WorkerCall>) {
  const dir = mkdtempSync(join(tmpdir(), "codex-tools-")), seen = join(dir, "seen.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "codex"), CLI, { mode: 0o755 });
  const worker = codexWorker({ toolsUrl: (a) => `http://127.0.0.1:1/mcp/${a}`, env: () => ({ PATH: `${dir}:${process.env.PATH}`, HOME: dir, THEIRS: JSON.stringify(theirs), SEEN: seen }) });
  const call = { attempt: "a1", mode: "build", cwd: dir, prompt: "x", session: null, schema: {}, about: "test", onEvent() {}, onLimit() {}, save() {}, ...more } as unknown as WorkerCall;
  const reply = await worker.run(call, new AbortController().signal);
  return { reply, seen: () => JSON.parse(readFileSync(seen, "utf8")) };
}

const OFF = { enabled: false }, OURS = { url: "http://127.0.0.1:1/mcp/a1", default_tools_approval_mode: "approve" };
const THEIRS = { model: "their-model", mcp_servers: { mine: { url: "https://a.example" }, "with.dot": { command: "x" } } };

test("a Codex agent gets the harness's own tools and none of those in the owner's Codex settings, also when it goes on", async (t) => {
  for (const [more, method, servers] of [
    [{}, "thread/start", { mine: OFF, "with.dot": OFF, harness: OURS }],
    [{ session: "t1" }, "thread/resume", { mine: OFF, "with.dot": OFF, harness: OURS }],
    [{ mode: "review" }, "thread/start", { mine: OFF, "with.dot": OFF }],
  ] as const) {
    const { reply, seen } = await started(t, THEIRS, more as Partial<WorkerCall>), { method: how, params } = seen();
    assert.equal(reply.ok, true, reply.text);
    assert.deepEqual([how, params.config, params.model], [method, { "features.plugins": false, mcp_servers: servers }, null], "and nothing else of theirs is changed");
  }
});

test("a Codex turn says the version it ran on and the effort it was given", async (t) => {
  const { reply } = await started(t, THEIRS, { effort: "low" });
  assert.deepEqual([reply.ok, reply.version, reply.effort, reply.ran], [true, "0.80.0", "low", "their-model"]);
  const { reply: named } = await started(t, { ...THEIRS, model_reasoning_effort: "xhigh" }, { model: "ours" });
  assert.deepEqual([named.effort, named.ran], ["xhigh", "ours"], "the owner's settings hold for what is not said");
});

test("a turn does not start when Codex does not say which tools the owner has", async (t) => {
  const { reply, seen } = await started(t, { model: "their-model" }, {});
  assert.deepEqual([reply.ok, /did not say which MCP servers/.test(reply.text)], [false, true]);
  assert.throws(seen, /ENOENT/);
});
