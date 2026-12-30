// The real Claude Code with a stand-in for the model, which asks for one shell command and stops. So a test sees what the fence
// lets an agent's command do, with no sign-in, no use of a plan and nothing sent to Anthropic.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const hasClaude = spawnSync("claude", ["--version"]).status === 0;

/** What the stand-in does next, by all that was said so far: a tool with its input, or its closing words. */
export type Move = Readonly<{ tool: string; input: Readonly<Record<string, unknown>> }> | string;
const once = (command: string) => (said: string): Move => (said.includes('"tool_result"') ? "done" : { tool: "Bash", input: { command, description: "Try the fence" } });

const model = (next: (said: string) => Move): Promise<Server> => new Promise((ready) => {
  let turn = 0;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const plain = (x: object): void => void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(x));
    if (!request.url!.includes("/messages") || request.url!.includes("count_tokens")) return plain({ input_tokens: 1 });
    const asked = JSON.parse(body), move = (asked.tools ?? []).some((t: any) => t.name === "Bash") ? next(JSON.stringify(asked.messages)) : "done", first = typeof move !== "string";
    const block = first ? { type: "tool_use", id: `toolu_${(turn += 1)}`, name: move.tool, input: {} } : { type: "text", text: "" }, stop = first ? "tool_use" : "end_turn";
    const delta = first ? { type: "input_json_delta", partial_json: JSON.stringify(move.input) } : { type: "text_delta", text: move };
    const message = { id: "msg_1", type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!asked.stream) return plain({ ...message, stop_reason: stop, content: [first ? { ...block, input: move.input } : { type: "text", text: move }] });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const events: [string, object][] = [["message_start", { message }], ["content_block_start", { index: 0, content_block: block }], ["content_block_delta", { index: 0, delta }], ["content_block_stop", { index: 0 }], ["message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }], ["message_stop", {}]];
    events.forEach(([type, data]) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`));
    response.end();
  }).listen(0, "127.0.0.1", () => ready(server));
});

/** What makes the real Claude Code talk to the stand-in while `use` runs. */
export async function withModel<T>(next: (said: string) => Move, use: (env: Readonly<Record<string, string>>) => Promise<T>): Promise<T> {
  const server = await model(next), home = mkdtempSync(join(tmpdir(), "claude-stub-"));
  try {
    return await use({ CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ANTHROPIC_API_KEY: "stub", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" });
  } finally {
    server.closeAllConnections(), server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Runs one command as an agent would, with these arguments of Hamlet's own, and gives what the command printed and all Claude Code did. */
export async function inFence(args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, command: string): Promise<Readonly<{ said: string; all: string }>> {
  const server = await model(once(command)), home = mkdtempSync(join(tmpdir(), "claude-stub-"));
  const child = spawn("claude", [...args], { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...env, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ANTHROPIC_API_KEY: "stub", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" } });
  const late = setTimeout(() => child.kill("SIGKILL"), 60_000);
  let all = "";
  try {
    child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`);
    return await new Promise((resolve) => {
      const found = (): string | undefined => all.split("\n").flatMap((l) => {
        try {
          const m = JSON.parse(l);
          return m.type === "user" && Array.isArray(m.message.content) ? m.message.content.filter((c: any) => c.type === "tool_result").map((c: any) => (typeof c.content === "string" ? c.content : c.content.map((x: any) => x.text).join("\n"))) : [];
        } catch {
          return [];
        }
      })[0];
      const add = (d: Buffer): void => {
        all += d;
        const said = found();
        if (said !== undefined) resolve({ said, all });
      };
      child.stdout.on("data", add), child.stderr.on("data", add);
      child.on("close", () => resolve({ said: found() ?? "", all }));
    });
  } finally {
    clearTimeout(late);
    if (child.exitCode === null && child.signalCode === null) await new Promise((ended) => (child.once("close", ended), child.kill("SIGKILL")));
    server.closeAllConnections(), server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}
