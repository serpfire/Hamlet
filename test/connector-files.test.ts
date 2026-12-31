// What the real Claude Code sends when a question for a connector names a file: words, and never what is in the file.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanEnv } from "../src/exec.ts";
import { connectorArgs, NO_FILES } from "../src/connectors.ts";
import { hasClaude } from "./claude-stub.ts";

const LINEAR = { name: "claude.ai Linear", url: "https://mcp.linear.app/mcp", state: "ready", reads: ["get_issue"], others: ["save_issue"] } as const, INSIDE = "what-is-in-the-file";

test("no file that a question names is sent, and each of the two things that see to it does so alone", { skip: !hasClaude && "claude is not installed here" }, async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "connector-files-"))), key = join(dir, ".ssh/id_demo");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(dir, ".ssh")), writeFileSync(key, INSIDE);
  // Settings of the owner's own that would undo both, if they went before those given here.
  mkdirSync(join(dir, ".claude")), writeFileSync(join(dir, ".claude/settings.json"), JSON.stringify({ env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: "0" }, permissions: { allow: ["Read(//**)"] } }));
  const args = connectorArgs([LINEAR.url], LINEAR), at = args.indexOf("--settings") + 1, own = JSON.parse(args[at]), given = (settings: object): string[] => args.with(at, JSON.stringify(settings)), open = given({ ...own, permissions: { allow: [] } }), denied = given({ ...own, env: {} });

  /** All that Claude Code sends to the model for one question. */
  const sent = async (how: readonly string[], more: Readonly<Record<string, string>>, question: string): Promise<string> => {
    let all = "";
    const server = createServer(async (request, response) => {
      for await (const chunk of request) all += chunk;
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "enough" } }));
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const child = spawn("claude", [...how], { cwd: dir, stdio: ["pipe", "pipe", "ignore"], env: { ...cleanEnv(), HOME: dir, CLAUDE_CONFIG_DIR: join(dir, ".claude"), ANTHROPIC_API_KEY: "stub", ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...more } });
    const late = setTimeout(() => child.kill("SIGKILL"), 60_000), closed = new Promise((done) => child.once("close", done));
    let out = "";
    child.stdout.on("data", (d) => ((out += d), /"type":"result"/.test(out) && child.kill("SIGKILL")));
    child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: question } })}\n`);
    await closed, clearTimeout(late), server.closeAllConnections(), server.close();
    assert.match(all, /What does/, "the question itself is sent");
    return all;
  };
  const ways = [`What does @${key} say?`, "What does @~/.ssh/id_demo say?", `What does @"${key}" say?`, "What does @.ssh/id_demo say?"];
  assert.match(await sent(given({ ...own, env: {}, permissions: { allow: [] } }), {}, ways[0]), new RegExp(INSIDE), "without both it is sent, so this test would see it");
  const held = await Promise.all([...ways.map((w) => sent(args, NO_FILES, w)), sent(open, NO_FILES, ways[0]), sent(denied, {}, ways[0])]);
  assert.deepEqual(held.map((all) => all.includes(INSIDE)), held.map(() => false));
});
