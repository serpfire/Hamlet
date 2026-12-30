// Stands between Claude Code and a tool server, and lets through only the tools it is started with: only-tools.ts <names> <command...>.
// context-mode's page reader has the web, and the same server can run commands. A rule of Claude Code's refuses those too, but this
// holds whatever the rules say: the server is never asked.
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const [names, command, ...args] = process.argv.slice(2), may = new Set(names.split(","));
const server = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] }), lists = new Set<unknown>();
const say = (message: object): void => void process.stdout.write(`${JSON.stringify(message)}\n`);

/** Messages end at a line feed alone. Node's readline also cuts at U+2028 and U+2029, which stand unescaped in the text of many pages. */
function lines(from: Readable, each: (line: string) => void, over = (): void => {}): void {
  const text = new StringDecoder("utf8");
  let had = "";
  from.on("data", (d: Buffer) => {
    const all = (had + text.write(d)).split("\n");
    had = all.pop()!;
    all.filter((l) => l.trim() !== "").forEach(each);
  }).on("end", over);
}

lines(process.stdin, (line) => {
  let m: any;
  try {
    m = JSON.parse(line);
  } catch {
    return say({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "that is no JSON" } });
  }
  // A list of messages in one line could hide a call.
  if (Array.isArray(m) || m === null || typeof m !== "object") return say({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "one message a line" } });
  if (m.method === "tools/call" && !may.has(m.params?.name)) return say({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `Hamlet: ${m.params?.name} is not given here` } });
  if (m.method === "tools/list") lists.add(m.id);
  // Written out anew, so that the server reads the very message that was looked at.
  server.stdin.write(`${JSON.stringify(m)}\n`);
}, () => server.stdin.end());

lines(server.stdout, (line) => {
  let m: any = null;
  try {
    m = JSON.parse(line);
  } catch {
    return void console.error(line);
  }
  if (m === null || typeof m !== "object") return void console.error(line);
  if (lists.delete(m.id) && Array.isArray(m.result?.tools)) return say({ ...m, result: { ...m.result, tools: m.result.tools.filter((t: { name: string }) => may.has(t.name)) } });
  process.stdout.write(`${line}\n`);
});
server.stdin.on("error", () => {});
server.on("error", (error) => (console.error(error.message), process.exit(1)));
server.on("exit", (code) => process.exit(code ?? 1));
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(s, () => server.kill(s));
