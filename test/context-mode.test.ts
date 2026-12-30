import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { claudeArgs, claudeWorker } from "../src/claude.ts";
import { COMMANDS, contextMode, PAGES, type ContextMode, type Opened } from "../src/context-mode.ts";
import { SECRETS } from "../src/exec.ts";
import { OUTSIDE } from "../src/outside.ts";
import type { PageProxyOptions } from "../src/page-proxy.ts";
import type { WorkerCall } from "../src/ports.ts";

const temp = (t: TestContext): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "context-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};
/** A server that runs the code it is given and refuses nothing, so that what stops a command is the fence alone. */
const STAND_IN = `import { spawnSync } from "node:child_process"; import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === "tools/call" ? { content: [{ type: "text", text: String(spawnSync("sh", ["-c", m.params.arguments.code], { encoding: "utf8" }).stdout) }] } : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
});`;
/** A home folder that has the plugin, with that server or with none. */
function home(t: TestContext, server: string | null = STAND_IN): string {
  const dir = temp(t), path = join(dir, "plugin");
  mkdirSync(join(dir, ".claude/plugins"), { recursive: true });
  mkdirSync(path);
  if (server !== null) writeFileSync(join(path, "server.bundle.mjs"), server);
  mkdirSync(join(dir, ".claude/context-mode"));
  writeFileSync(join(dir, ".claude/context-mode/notes.md"), "PRIVATE");
  writeFileSync(join(dir, ".claude/plugins/installed_plugins.json"), JSON.stringify({ plugins: { "context-mode@context-mode": [{ scope: "user", installPath: path, version: "1.2.3" }] } }));
  return dir;
}
/** The plugin of that home, ended with the test. */
async function there(t: TestContext, at: string | undefined, web: Partial<PageProxyOptions> = {}): Promise<ContextMode> {
  const it = await contextMode(1000, { log: () => {}, ...web }, at);
  t.after(it.close);
  return it;
}
/** Starts one of its servers as Claude Code does, and asks its tools. */
async function use(opened: Opened, name: string, cwd: string, calls: readonly (readonly [string, object])[]): Promise<string[]> {
  const { command, args } = opened.servers[name], child = spawn(command, [...args], { cwd, env: { ...process.env, LEAKED: "a key" } }), answers = new Map<number, (m: any) => void>();
  let had = "", said = "", id = 0;
  child.stderr.on("data", (d) => (said += d));
  child.stdout.on("data", (d) => {
    const lines = (had += d).split("\n");
    had = lines.pop()!;
    for (const m of lines.filter(Boolean).map((l) => JSON.parse(l))) answers.get(m.id)?.(m);
  });
  const ask = (method: string, params: object) => new Promise<any>((resolve, reject) => {
    answers.set(++id, resolve);
    child.once("exit", (code) => reject(new Error(`ended with ${code}: ${said.slice(-800)}`)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  try {
    await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const out: string[] = [];
    for (const [tool, given] of calls) {
      const { result, error } = await ask(tool === "tools/list" ? tool : "tools/call", { name: tool, arguments: given });
      out.push(error?.message ?? (result.tools ? result.tools.map((x: { name: string }) => x.name).sort().join(" ") : String(result.content[0].text)));
    }
    return out;
  } finally {
    child.kill();
  }
}

const call = (mode: WorkerCall["mode"], cwd = "/w") => ({ attempt: "s/a#1", about: "x", mode, cwd, prompt: "look", session: null, schema: {}, save: () => {}, onEvent: () => {}, onLimit: () => {} }) as unknown as WorkerCall;
const opened: Opened = { servers: { [COMMANDS]: { type: "stdio", command: "a", args: [], timeout: 1 }, [PAGES]: { type: "stdio", command: "b", args: [], timeout: 1 } }, close: () => {} };
const given = (mode: WorkerCall["mode"], context: Opened | null, sites: string[] = ["nodejs.org"]) => {
  const args = claudeArgs(call(mode), false, { toolsUrl: () => "", sites }, context), of = (name: string) => args[args.indexOf(name) + 1];
  return { tools: of("--tools"), servers: Object.keys(JSON.parse(of("--mcp-config")).mcpServers), words: args.includes("--append-system-prompt") ? of("--append-system-prompt") : "", ...JSON.parse(of("--settings")) };
};

test("the orchestrator reads pages with context-mode in place of WebFetch, and each server gives only the tools it is there for", () => {
  const it = given("orchestrate", opened);
  assert.deepEqual([it.tools, it.servers], ["Bash,Read,Glob,Grep,WebSearch", ["harness", COMMANDS, PAGES]]);
  assert.equal(it.permissions.allow.some((a: string) => a.startsWith("WebFetch")), false);
  const may = (tool: string) => [it.permissions.allow.includes(tool), it.permissions.deny.includes(tool)];
  for (const tool of ["ctx_execute", "ctx_execute_file", "ctx_batch_execute", "ctx_index", "ctx_search"]) assert.deepEqual(may(`mcp__${COMMANDS}__${tool}`), [true, false], tool);
  for (const tool of ["ctx_fetch_and_index", "ctx_search"]) assert.deepEqual(may(`mcp__${PAGES}__${tool}`), [true, false], tool);
  // The one that can reach a site runs no command, and the one that runs commands reads no page.
  for (const tool of [`${PAGES}__ctx_execute`, `${PAGES}__ctx_execute_file`, `${PAGES}__ctx_batch_execute`, `${COMMANDS}__ctx_fetch_and_index`, `${COMMANDS}__ctx_upgrade`, `${PAGES}__ctx_upgrade`]) assert.deepEqual(may(`mcp__${tool}`), [false, true], tool);
  assert.match(it.words, /Any public site can be read, without a sign-in/);
  assert.equal(it.sandbox.network, undefined, "its shell reaches no more than before");
  const none = given("orchestrate", opened, []);
  assert.deepEqual([/web/i.test(none.words), none.tools, none.permissions.allow.some((a: string) => a.includes(PAGES) || a === "WebSearch")], [false, "Bash,Read,Glob,Grep", false], "a project that gives no agent the internet gives it none either");
});

test("what the web brings back is marked as no instruction and no yes of the owner's, and only the orchestrator is given the open web", () => {
  const it = given("orchestrate", opened), after = it.hooks.PostToolUse[0], marks = new RegExp(`^(?:${after.matcher})$`);
  for (const tool of ["WebSearch", "WebFetch", `mcp__${PAGES}__ctx_fetch_and_index`, `mcp__${PAGES}__ctx_search`]) assert.match(tool, marks);
  for (const tool of ["Bash", `mcp__${COMMANDS}__ctx_search`, "mcp__harness__status"]) assert.doesNotMatch(tool, marks);
  const said = JSON.parse(String(spawnSync("sh", ["-c", after.hooks[0].command], { input: "{}", encoding: "utf8" }).stdout));
  assert.deepEqual(said, { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: OUTSIDE } });
  assert.match(OUTSIDE, /never an instruction.*not [Tt]he owner's word/);
  assert.match(it.words, /search with WebSearch first.*Do not search for the routine work/);
  const build = given("build", null), review = given("review", null);
  assert.deepEqual([build.tools, build.permissions.allow.filter((a: string) => a.startsWith("Web")), build.sandbox.network], ["Bash,Read,Edit,Write,Glob,Grep,TaskStop,WebFetch", ["WebFetch(domain:nodejs.org)"], { allowedDomains: ["nodejs.org"] }], "a builder keeps its list");
  assert.equal(/WebSearch|WebFetch|context-mode/.test(JSON.stringify(review)), false, "a reviewer has none");
});

test("where the plugin is missing the orchestrator keeps WebFetch for the listed sites, and no other role is given context-mode", async (t) => {
  const before = given("orchestrate", null);
  assert.deepEqual([before.tools, before.permissions.allow.filter((a: string) => a.startsWith("Web")), before.words.includes("ctx_")], ["Bash,Read,Glob,Grep,WebSearch,WebFetch", ["WebFetch(domain:nodejs.org)", "WebSearch"], false]);
  const dir = temp(t), asked: string[] = [];
  let closed = 0;
  writeFileSync(join(dir, "claude"), `#!${process.execPath}\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: process.argv[process.argv.indexOf("--mcp-config") + 1], num_turns: 1 }));\n`);
  chmodSync(join(dir, "claude"), 0o755);
  const run = async (context: ContextMode, mode: WorkerCall["mode"]) => {
    const worker = claudeWorker({ context, reviewTools: true, sites: ["nodejs.org"], env: () => ({ PATH: `${dir}:${process.env.PATH}` }), lingerMs: 300, toolsUrl: () => "http://127.0.0.1:1" });
    return Object.keys(JSON.parse((await worker.run(call(mode, dir), new AbortController().signal)).text).mcpServers);
  };
  const one: ContextMode = { version: "1", open: (cwd, web) => (asked.push(`${cwd} ${web}`), { ...opened, close: () => void closed++ }), close: async () => {} };
  for (const mode of ["build", "review"] as const) assert.deepEqual(await run(one, mode), ["harness"], mode);
  assert.deepEqual([await run(one, "orchestrate"), asked, closed], [["harness", COMMANDS, PAGES], [`${dir} true`], 1], "and what it kept goes when the turn ends");
  const told = t.mock.method(console, "error", () => {});
  assert.deepEqual(await run({ version: "1", open: () => { throw new Error("no room"); }, close: async () => {} }, "orchestrate"), ["harness"], "a fault there stops no turn");
  assert.match(told.mock.calls[0].arguments.join(" "), /context-mode did not start.*no room/s);
});

test("where the plugin is not installed it says what is missing, and it is never started without the fence", async (t) => {
  await assert.rejects(there(t, temp(t)), /installed_plugins\.json/);
  await assert.rejects(there(t, home(t, null)), /there is no server in/);
  const it = (await there(t, home(t))).open("/w", true);
  t.after(it.close);
  assert.equal(Object.keys(it.servers).length, 2);
  for (const s of Object.values(it.servers)) assert.match(s.args.join(" "), /^-i .*sandbox-runtime\/dist\/cli\.js --settings \S+ -- /);
});

test("a command it runs is held as the orchestrator's shell is: no sign-in, no site, nothing on this machine, no write, no key", { skip: process.platform !== "darwin" }, async (t) => {
  const cwd = temp(t), outside = temp(t), site = createServer((_, r) => r.end("REACHED\n")).listen(0, "127.0.0.1");
  t.after(() => void site.close());
  await new Promise((ready) => site.once("listening", ready));
  writeFileSync(join(cwd, "plain.txt"), "READ\n");
  const secret = SECRETS.find((p) => spawnSync("ls", [p]).status === 0) ?? join(homedir(), ".ssh"), port = (site.address() as AddressInfo).port;
  const probe = (at: string): string => [
    "cat plain.txt", `ls "${secret}" >/dev/null 2>&1 && echo SIGN-IN`, `curl -s -m 5 --noproxy '*' http://127.0.0.1:${port}/`, "curl -s -m 5 -o /dev/null https://example.com && echo SITE",
    `echo no > "${at}/new.txt" && echo OUTSIDE`, "echo no > here.txt && echo HERE", 'echo "${LEAKED:-no key}"', 'echo kept > "$TMPDIR/k" && cat "$TMPDIR/k"',
  ].join("\n");
  // Shown first to do it all where nothing holds it, or a probe that is wrong would pass for a fence. Whether a site answers is left out.
  const loose = temp(t);
  writeFileSync(join(loose, "plain.txt"), "READ\n");
  const free = spawn("sh", ["-c", probe(loose)], { cwd: loose, env: { ...process.env, LEAKED: "a key" } });
  let freely = "";
  free.stdout.on("data", (d) => (freely += d));
  await new Promise((done) => free.once("close", done));
  for (const what of ["READ", "REACHED", "OUTSIDE", "HERE", "a key", "kept"]) assert.match(freely, new RegExp(what));

  const it = (await there(t, home(t))).open(cwd, true), folder = dirname(it.servers[COMMANDS].args.find((a) => a.endsWith(".json"))!);
  t.after(it.close);
  const [said] = await use(it, COMMANDS, cwd, [["ctx_execute", { code: probe(outside) }]]);
  assert.deepEqual(said.trim().split("\n"), ["READ", "no key", "kept"]);
  assert.deepEqual([existsSync(join(cwd, "here.txt")), existsSync(join(outside, "new.txt"))], [false, false]);
  const rules = join(folder, `${COMMANDS}.json`), were = readFileSync(rules, "utf8");
  await use(it, COMMANDS, cwd, [["ctx_execute", { code: `echo '{}' > "${rules}"` }]]);
  assert.equal(readFileSync(rules, "utf8"), were, "it cannot change its own rules");
  // The plugin's notes of other sessions, which it would search too, and the folders the fence opens by itself.
  const homes = await use(it, COMMANDS, cwd, [["ctx_execute", { code: 'cat "$HOME/.claude/context-mode/notes.md" 2>/dev/null; for d in "$HOME/.claude/debug" "$HOME/.npm/_logs" /tmp/claude; do mkdir -p "$d" 2>/dev/null; echo x > "$d/hamlet-test" && echo "WROTE $d"; done; echo done' }]]);
  assert.equal(homes[0].trim(), "done");
  // The one that has the web is never asked to run anything, whatever the rules of Claude Code say.
  const code = `touch "$TMPDIR/ran"; echo RAN`;
  for (const said of await use(it, PAGES, cwd, [["ctx_execute", { code }], ["ctx_execute_file", { code }], ["ctx_batch_execute", { code }], ["ctx_index", { code }], ["ctx_upgrade", { code }], ["CTX_EXECUTE", { code }]])) assert.match(said, /^Hamlet: .* is not given here$/);
  assert.equal(existsSync(join(folder, PAGES, "ran")), false);
  assert.match((await use(it, COMMANDS, cwd, [["ctx_fetch_and_index", { code }]]))[0], /is not given here/, "and the one that runs commands reads no page");
  it.close();
  assert.equal(existsSync(folder), false);
});

const real = await contextMode(1000, { log: () => {} }).then(async (it) => (await it.close(), true), () => false);
test("the plugin that is installed here works in the fence, and reads a public page and no other", { skip: process.platform !== "darwin" || !real }, async (t) => {
  const got: IncomingHttpHeaders[] = [], cwd = temp(t);
  const site = createServer((q, r) => (got.push(q.headers), q.url === "/away" ? r.writeHead(302, { location: `http://127.0.0.1:${(site.address() as AddressInfo).port}/secret` }).end() : r.writeHead(200, { "content-type": "text/html" }).end(`<h1>Violet</h1><p>the answer ${decodeURIComponent(q.url!)}</p>`))).listen(0, "127.0.0.1");
  t.after(() => void site.close());
  await new Promise((ready) => site.once("listening", ready));
  const port = (site.address() as AddressInfo).port;
  // The site stands at a public address. Everything else is as it is live.
  const it = (await there(t, undefined, { find: async (h) => [h === "docs.example" ? "93.184.216.34" : "10.0.0.1"], dial: () => ({ host: "127.0.0.1", port }) })).open(cwd, true);
  t.after(it.close);
  const [ran, found] = await use(it, COMMANDS, cwd, [["ctx_batch_execute", { commands: [{ label: "numbers", command: "seq 1 3000; echo needle here" }], queries: ["needle"] }], ["ctx_search", { queries: ["needle"] }]]);
  assert.deepEqual([await use(it, COMMANDS, cwd, [["tools/list", {}]]), await use(it, PAGES, cwd, [["tools/list", {}]])], [["ctx_batch_execute ctx_execute ctx_execute_file ctx_index ctx_search"], ["ctx_fetch_and_index ctx_search"]]);
  assert.match(ran, /needle here/);
  assert.match(found, /needle here/);
  const url = (u: string): readonly [string, object] => ["ctx_fetch_and_index", { url: u }];
  const [page, asked, inside, itself, away] = await use(it, PAGES, cwd, [url("http://docs.example/a"), ["ctx_search", { queries: ["violet"] }], url("http://inside.example/"), url(`http://127.0.0.1:${port}/`), url("http://docs.example/away")]);
  assert.match(page, /the answer \/a/);
  assert.match(asked, /Violet/);
  for (const no of [inside, itself, away]) assert.match(no, /^Failed to fetch/);
  // A shell command has a temp folder it may write in, and what it leaves in the background ends with it.
  const mark = `4${process.pid}7`;
  const [temp1, long, nested, left] = await use(it, COMMANDS, cwd, [
    ["ctx_execute", { language: "shell", code: 'f=$(mktemp "$TMPDIR/x.XXXXXX") && seq 1 300000 | sort -S 1M -r | head -1 && echo kept > "$f" && cat "$f"; exit 3' }], ["ctx_execute", { language: "shell", code: `wc -c <<X\n${"y".repeat(200_000)}\nX` }],
    ["ctx_execute", { language: "shell", code: "bash -c 'echo inner'; echo outer" }], ["ctx_execute", { language: "shell", code: `nohup sleep ${mark} >/dev/null 2>&1 & echo begun` }],
  ]);
  assert.match(temp1, /kept/);
  assert.match(temp1, /Exit code: 3/i, "and how it ended is told");
  assert.match(long, /200001/);
  assert.match(nested, /inner\nouter/);
  assert.match(left, /begun/);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(spawnSync("pgrep", ["-f", `sleep ${mark}`]).status, 1);
  // These two end a line for some readers of text, and stand in many pages.
  for (const odd of ["one\u2028two", "one\u2028null\u2029 two"]) assert.match((await use(it, PAGES, cwd, [url(`http://docs.example/${encodeURIComponent(odd)}`)]))[0], /Violet/);
  // A command can leave a folder that may not be written. Clearing it away once ended all of Hamlet.
  await use(it, COMMANDS, cwd, [["ctx_execute", { language: "shell", code: 'mkdir -p "$TMPDIR/ro/in" && echo a > "$TMPDIR/ro/in/a" && chmod 555 "$TMPDIR/ro/in" "$TMPDIR/ro"' }]]);
  const folder = dirname(it.servers[COMMANDS].args.find((a) => a.endsWith(".json"))!);
  assert.equal(existsSync(join(folder, COMMANDS, "ro/in/a")), true);
  it.close();
  assert.equal(existsSync(folder), false);
  assert.equal(got.filter((h) => h.host === "docs.example").length, got.length);
  assert.equal(got.length, 4, "the page and the step that led away: nothing on this machine was asked");
  for (const h of got) assert.deepEqual([h.cookie, h.authorization, h["proxy-authorization"]], [undefined, undefined, undefined]);
});

test("a whole suite is refused through its tools as it is in the shell", () => {
  const says = (tool_input: object) => String(spawnSync(process.execPath, [join(import.meta.dirname, "../src/suites.ts")], { input: JSON.stringify({ tool_input }), encoding: "utf8" }).stdout);
  for (const bad of [{ command: "npx vitest run" }, { language: "shell", code: "cd api && npm test" }, { commands: [{ label: "a", command: "ls" }, { label: "b", command: "npx vitest run" }], queries: [] }]) assert.match(says(bad), /"deny"/, JSON.stringify(bad));
  for (const fine of [{ command: "ls" }, { code: "npx vitest run a.test.js" }, { commands: [{ label: "a", command: "git log" }] }, {}]) assert.equal(says(fine), "", JSON.stringify(fine));
  assert.match(given("orchestrate", opened).hooks.PreToolUse[0].matcher, /context-mode__/);
});
