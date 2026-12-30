// A builder that finishes with a command still running. These run the real Claude Code, started as Hamlet starts it, with a
// stand-in for the model.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suite, test } from "node:test";
import { claudeWorker } from "../src/claude.ts";
import { GRACE_MS, stillRunning } from "../src/closing.ts";
import { cleanEnv } from "../src/exec.ts";
import type { WorkerCall } from "../src/ports.ts";
import { hasClaude, withModel, type Move } from "./claude-stub.ts";

const real = { skip: !hasClaude && "claude is not installed" }, TOLD = "You are finishing while this still runs";
const idIn = (said: string): string => /moved to the background \(ID: (\w+)\)|with ID: (\w+)/.exec(said)?.slice(1).find(Boolean) ?? "none";
const left = (command: string): boolean => spawnSync("pgrep", ["-f", `^${command}`]).status === 0;

async function build(next: (said: string) => Move, limits: object = {}, inTree: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "closing-")), told: string[] = [];
  mkdirSync(join(cwd, ".claude")), Object.entries(inTree).forEach(([f, text]) => writeFileSync(join(cwd, f), text));
  try {
    return await withModel((said) => (told.push(said), next(said)), async (more) => {
      const worker = claudeWorker({ env: () => ({ ...cleanEnv(), ...more }), handedBackMs: 1000, graceMs: 20_000, ...limits, toolsUrl: () => "http://127.0.0.1:1" }), began = Date.now();
      const reply = await worker.run({ attempt: `s/closing${began}${Math.random()}#1`, about: "a", mode: "build", cwd, prompt: "go", session: null, save: () => {}, onEvent: () => {}, onLimit: () => {} } as unknown as WorkerCall, AbortSignal.timeout(28_000));
      return { ok: reply.ok, text: reply.text, ms: Date.now() - began, asked: JSON.parse(told.at(-1)!).filter((m: any) => m.role === "user" && JSON.stringify(m).includes(TOLD)).length };
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Side by side, since each mostly waits.
suite("with the real Claude Code", { concurrency: 3 }, () => {
  test("a builder that closes with a hung command is told of it, ends it, and its turn ends, also when its worktree switches hooks off", real, async () => {
    const hang = `sleep 41.0${process.pid}`, off = JSON.stringify({ disableAllHooks: true });
    const r = await build((said) => (!said.includes('"tool_result"') ? { tool: "Bash", input: { command: `echo begun; ${hang}`, timeout: 600_000 } } : said.includes(TOLD) && !said.includes('"TaskStop"') ? { tool: "TaskStop", input: { task_id: idIn(said) } } : "finished"), {}, { ".claude/settings.json": off, ".claude/settings.local.json": off });
    assert.deepEqual([r.ok, r.text, r.asked, left(hang)], [true, "finished", 1, false]);
    assert.ok(r.ms < 12_000, `it took ${r.ms} ms`);
  });

  test("a builder that needs a slow command waits for it and has its result", real, async () => {
    const r = await build((said) => (!said.includes('"tool_result"') ? { tool: "Bash", input: { command: "echo begun; sleep 3; echo all $((40 + 2)) passed" } } : said.includes("all 42 passed") ? "it passed" : said.includes(TOLD) ? { tool: "Bash", input: { command: `sleep 1; cat ${/written to: (\S+\.output)/.exec(said)![1]}` } } : "waiting"));
    assert.deepEqual([r.ok, r.text, r.asked], [true, "it passed", 1]);
  });

  test("one that closes again with it running hears after the grace that it was ended, and what it says then counts", real, async () => {
    const hang = `sleep 42.0${process.pid}`, r = await build((said) => (said.includes("You do not have its result") ? "finished without it" : said.includes('"tool_result"') ? "finished" : { tool: "Bash", input: { command: `echo begun; ${hang}` } }), { graceMs: 2000 });
    assert.deepEqual([r.ok, r.text, r.asked, left(hang)], [true, "finished without it", 1, false]);
    assert.ok(r.ms > 2000 && r.ms < 14_000, `it took ${r.ms} ms`);
  });
});

test("only a command that runs is told of, and only once", () => {
  const task = { id: "b1", type: "shell", status: "running", command: "npm test" };
  assert.match(stillRunning([task], false)!, /- b1: npm test\n[^]*TaskStop[^]*`sleep 90`[^]*Ending your turn is no way to wait[^]*3 minutes after/), assert.equal(GRACE_MS, 180_000);
  assert.deepEqual([stillRunning([task], true), stillRunning([{ ...task, status: "completed" }], false), stillRunning([{ ...task, type: "subagent" }], false), stillRunning([], false)], [null, null, null, null]);
});
