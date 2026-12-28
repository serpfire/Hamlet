import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claudeArgs } from "../src/claude.ts";
import { Plans } from "../src/plans.ts";
import { hasClaude, inFence } from "./claude-stub.ts";

test("with an API key, the key stays from an agent's commands, which change any file of the project and leave none behind", { skip: process.platform !== "linux" ? "this is the way of Linux" : !hasClaude && "claude is not installed here" }, async (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "linux-"))), key = "sk-ant-of-the-owner", plans = new Plans({} as never, { room: {}, rules: { providers: { claude: 1 } }, apiKeys: ["claude"] } as never, () => key);
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
  spawnSync("git", ["init", "-q"], { cwd }), writeFileSync(join(cwd, "package.json"), "{}");
  const args = claudeArgs({ attempt: "s/a#1", mode: "build", cwd, prompt: "", session: null } as never, false, { toolsUrl: () => "http://127.0.0.1:9/none" });
  const { said, all } = await inFence(args, cwd, plans.envNow("claude"), 'echo "[$ANTHROPIC_API_KEY]"; cat /proc/[0-9]*/environ 2>/dev/null | tr "\\0" "\\n" | grep -q "^ANTHROPIC_API_KEY=" && echo OPEN; echo "{ }" > package.json && echo changed');
  assert.match(said, /^\[\]\nchanged$/m, all.slice(-1500));
  assert.doesNotMatch(said, /OPEN|stub|sk-ant/);
  assert.deepEqual(readdirSync(cwd).filter((f) => f !== ".claude").sort(), [".git", "package.json"]);
});
