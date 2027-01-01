import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claudeWorker } from "../src/claude.ts";
import type { WorkerCall } from "../src/ports.ts";

test("a session that has answered is ended when a command it left running keeps it open, and its answer counts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-"));
  // Answers, then stays open as the real one does while a command it started in the background goes on.
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: "8 findings", num_turns: 2, usage: { output_tokens: 5 } }));\nsetInterval(() => {}, 1000);\n`);
  chmodSync(join(dir, "claude"), 0o755);
  try {
    const worker = claudeWorker({ env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" }), began = Date.now();
    const reply = await worker.run({ attempt: "s/a#1:ux", about: "Reviewer: ux", mode: "review", cwd: dir, prompt: "look", schema: {}, session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, new AbortController().signal);
    assert.deepEqual([reply.ok, reply.text, Date.now() - began < 10_000], [true, "8 findings", true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the orchestrator leaves no command running, since one would hold its answer back, and gives none over two minutes, and a builder still may", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-"));
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: [process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS ?? "may", process.env.BASH_DEFAULT_TIMEOUT_MS, process.env.BASH_MAX_TIMEOUT_MS].join(" ").trim(), num_turns: 1 }));\n`);
  chmodSync(join(dir, "claude"), 0o755);
  try {
    const worker = claudeWorker({ env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" });
    const said = async (mode: string) => (await worker.run({ attempt: `s/a#1:${mode}`, about: mode, mode, cwd: dir, prompt: "look", session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, new AbortController().signal)).text;
    assert.deepEqual([await said("orchestrate"), await said("build")], ["1 120000 120000", "may"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session has a key to GitHub's relay of its own, which ends with it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-")), open = new Set<string>(), all: string[] = [];
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: process.env.GH_TOKEN, num_turns: 1 }));\n`);
  chmodSync(join(dir, "claude"), 0o755);
  const github = { socket: join(dir, "s"), close: async () => {}, open: (attempt: string) => { const key = `${attempt} ${all.length}`; return (all.push(key), open.add(key), { env: { GH_TOKEN: key }, close: () => void open.delete(key) }); } };
  try {
    const call = (cwd: string) => claudeWorker({ github, env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" }).run({ attempt: "s/a#1", about: "x", mode: "build", cwd, prompt: "look", session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, new AbortController().signal);
    assert.deepEqual([(await call(dir)).text, (await call(dir)).text, open.size], ["s/a#1 0", "s/a#1 1", 0]);
    await assert.rejects(call(join(dir, "gone")));
    assert.deepEqual([all.length, open.size], [3, 0], "one that could not start leaves none behind");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session says which model ran, what it used afresh, and whether the plan can be charged past its limits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-"));
  const lines = [{ type: "system", subtype: "init", session_id: "x", model: "claude-fable-9", claude_code_version: "2.1.94" }, ...[{ overageStatus: "rejected", isUsingOverage: false }, { overageStatus: "allowed" }, { overageStatus: "rejected", isUsingOverage: true }, {}].map((more) => ({ type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "seven_day", ...more } })),
    { type: "result", is_error: false, result: "ok", num_turns: 1, usage: { input_tokens: 1, cache_creation_input_tokens: 20, cache_read_input_tokens: 300, output_tokens: 4000 } }];
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nfor (const l of ${JSON.stringify(lines)}) console.log(JSON.stringify(l));\n`);
  chmodSync(join(dir, "claude"), 0o755);
  try {
    const worker = claudeWorker({ effort: "high", env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" }), extra: unknown[] = [];
    const reply = await worker.run({ attempt: "s/a#1", about: "a", mode: "build", cwd: dir, prompt: "go", session: null, save: () => {}, onEvent: () => {}, onLimit: (l: { extra: unknown }) => extra.push(l.extra) } as unknown as WorkerCall, new AbortController().signal);
    assert.deepEqual([reply.ran, reply.tokens, reply.fresh, reply.said, extra], ["claude-fable-9", 4321, 4021, 4000, [false, true, true, null]]);
    assert.deepEqual([reply.effort, reply.version], ["high", "2.1.94"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("that a session says it is still there does not keep it open once it has answered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-"));
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: "done", num_turns: 1 }));\nsetInterval(() => console.log(JSON.stringify({ type: "keep_alive" })), 100);\n`);
  chmodSync(join(dir, "claude"), 0o755);
  try {
    const worker = claudeWorker({ env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" }), began = Date.now();
    const reply = await worker.run({ attempt: "s/a#1", about: "a", mode: "build", cwd: dir, prompt: "go", session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, AbortSignal.timeout(8_000));
    assert.deepEqual([reply.ok, reply.text, Date.now() - began < 6_000], [true, "done", true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a builder that is at work again after its first answer may think for long, and its new words count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-")), says = (m: object, ms: number): string => `setTimeout(() => console.log(${JSON.stringify(JSON.stringify(m))}), ${ms});`;
  const tasks = (t: object[]): object => ({ type: "system", subtype: "background_tasks_changed", tasks: t }), result = (text: string): object => ({ type: "result", is_error: false, result: text, num_turns: 1 });
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\n${[tasks([{ task_id: "b1" }]), result("waiting"), tasks([]), { type: "system", subtype: "init", session_id: "x" }, { type: "assistant", message: { content: [{ type: "text", text: "I look" }] } }, { type: "user", message: { content: [] } }].map((m, i) => says(m, i * 20 + (i > 3 ? 700 : 0))).join("\n")}\n${says(result("fixed"), 1800)}\n`);
  chmodSync(join(dir, "claude"), 0o755);
  try {
    const worker = claudeWorker({ env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" });
    const reply = await worker.run({ attempt: "s/a#1", about: "a", mode: "build", cwd: dir, prompt: "go", session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, AbortSignal.timeout(8_000));
    assert.deepEqual([reply.ok, reply.text], [true, "fixed"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
