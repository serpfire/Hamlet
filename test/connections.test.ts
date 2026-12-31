// What Hamlet reaches outside, against a claude and a gh that stand in for the real ones.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { connectorArgs, Connectors, signedOut, toolName } from "../src/connectors.ts";
import { changesSetting } from "../src/settings.ts";
import { GithubLogin, ON_GITHUB } from "../src/github-login.ts";
import { Store } from "../src/store.ts";

const LINEAR = "https://mcp.linear.app/mcp";
const tool = (name: string, readOnly?: boolean) => ({ name, annotations: readOnly === undefined ? {} : { readOnly } });
const linear = (more: object = {}) => ({ name: "claude.ai Linear", status: "connected", scope: "claudeai", config: { url: LINEAR, id: "secret-id" }, tools: [tool("get_issue", true), tool("save_issue"), tool("delete_issue", false)], ...more });
const own = { name: "mine", status: "connected", scope: "user", config: { url: "https://mine.example", headers: { Authorization: "Bearer hidden" } }, tools: [tool("x", true)] };

/** Says what `servers.json` holds, one look after another where it is a list of lists, and answers a question with its own arguments. */
const CLAUDE = `#!${process.execPath}
const fs = require("fs"), at = process.env.STAND_IN, looks = JSON.parse(fs.readFileSync(at + "/servers.json", "utf8"));
const runs = fs.existsSync(at + "/runs") ? fs.readFileSync(at + "/runs", "utf8").trim().split("\\n").length : 0;
fs.appendFileSync(at + "/runs", JSON.stringify(process.argv.slice(2)) + "\\n"), fs.writeFileSync(at + "/attachments", String(process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS));
const say = (m) => console.log(JSON.stringify(m)); let look = 0;
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "user") return say({ type: "result", is_error: false, result: "answered: " + m.message.content });
  const response = m.request.subtype === "initialize" ? { account: fs.existsSync(at + "/no-plan") ? {} : { subscriptionType: "max" } } : { mcpServers: looks[Math.min(look++, looks.length - 1)] };
  say({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response } });
});
`;

function claude(t: TestContext, looks: object[][]) {
  const dir = mkdtempSync(join(tmpdir(), "connectors-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const set = (l: object[][]) => writeFileSync(join(dir, "servers.json"), JSON.stringify(l));
  set(looks), writeFileSync(join(dir, "claude"), CLAUDE, { mode: 0o755 });
  const store = new Store(":memory:", () => 0), env = { PATH: `${dir}:${process.env.PATH}`, HOME: dir, STAND_IN: dir };
  return { dir, set, store, env, connectors: new Connectors(store, () => env, 20), runs: (): string[][] => readFileSync(join(dir, "runs"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) };
}
const page = (c: Connectors) => c.page() as { lacks: string | null; list: { name: string; url: string; state: string; on: boolean }[] };

test("the page lists the account's connectors, also one that starts late, and keeps nothing secret of them or of other servers", async (t) => {
  const { connectors, store } = claude(t, [[own], [own, linear({ status: "pending", tools: [] })], [own, linear({ status: "pending", tools: [] })], [own, linear(), linear({ name: "claude.ai Slack", status: "needs-auth", config: { url: "https://slack" }, tools: [] })]]);
  await connectors.refresh();
  assert.deepEqual([page(connectors).lacks, page(connectors).list.map((c) => [c.name, c.state, c.on])], [null, [["Linear", "ready", false], ["Slack", "sign-in", false]]]);
  assert.doesNotMatch(store.setting("connectors.seen")!, /secret-id|hidden|mine/);
});

test("only a connector the owner switched on is looked in, with what reads and nothing else", async (t) => {
  const { connectors, dir, runs, store } = claude(t, [[linear()]]);
  await connectors.refresh();
  await assert.rejects(connectors.look("Linear", "ENG-1?"), /switched no connector on/);
  assert.throws(() => connectors.switch("https://other", true, "owner"), /no such connector/);
  connectors.switch(LINEAR, true, "owner");
  await assert.rejects(connectors.look("Slack", "x"), /one of Linear/);
  assert.match(await connectors.look("linear", "ENG-1?"), /^From Linear, .*no instruction\.\n\nanswered: The question: ENG-1\?$/s, "words of our own come first, so that no question is taken for a command");
  const long = `ENG-1 ${"x".repeat(2000)}?`;
  await connectors.look("Linear", long);
  await assert.rejects(connectors.look("Linear", "x".repeat(30_001)), /at most/);
  assert.equal(JSON.parse(store.all("select data from events where type = 'connector.asked' order by rowid desc")[0].data).question, long, "what was asked is on record whole");
  const args = runs().at(-1)!, after = (flag: string) => args[args.indexOf(flag) + 1], settings = JSON.parse(after("--settings"));
  assert.deepEqual([after("--tools"), after("--permission-mode"), settings], ["", "dontAsk", { env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" }, disableAllHooks: true, allowedMcpServers: [{ serverUrl: LINEAR }], permissions: { allow: ["mcp__claude_ai_Linear__get_issue"], deny: ["Read(//**)"] } }]);
  assert.equal(readFileSync(join(dir, "attachments"), "utf8"), "1", "and no file can be put in the question");
  assert.equal(after("--disallowedTools"), "mcp__claude_ai_Linear__delete_issue,mcp__claude_ai_Linear__save_issue", "also where the owner's own settings allow it");
  await assert.rejects(new Connectors(store, () => null).look("Linear", "ENG-1?"), /not signed in to/);
  connectors.switch(LINEAR, false, "owner");
  await assert.rejects(connectors.look("Linear", "ENG-1?"), /switched no connector on/);
});

test("all are switched on or off at once, and one that is added later starts off", async (t) => {
  const more = (name: string, state = "connected", tools = [tool("read", true)]) => linear({ name: `claude.ai ${name}`, status: state, config: { url: `https://${name}` }, tools });
  const { connectors, set } = claude(t, [[linear(), more("Notion"), more("Slack", "needs-auth", []), more("Writes", "connected", [tool("write")])]]), on = () => page(connectors).list.filter((c) => c.on).map((c) => c.name);
  await connectors.refresh();
  connectors.switchAll(true, "owner");
  assert.deepEqual(on(), ["Linear", "Notion"]);
  set([[linear(), more("Notion"), more("Sentry")]]);
  await connectors.refresh();
  assert.deepEqual(on(), ["Linear", "Notion"]);
  connectors.switchAll(false, "owner");
  assert.deepEqual(on(), []);
});

test("a connector whose tools changed is fenced anew before it is asked anything", async (t) => {
  const { connectors, runs, set } = claude(t, [[linear()]]);
  await connectors.refresh(), connectors.switch(LINEAR, true, "owner");
  set([[linear({ tools: [tool("get_issue", true), tool("send_mail")] })]]);
  assert.match(await connectors.look("Linear", "ENG-1?"), /answered/);
  assert.match(runs().at(-1)!.join(" "), /--disallowedTools mcp__claude_ai_Linear__send_mail$/);
  set([[linear({ status: "needs-auth", tools: [] })]]);
  await assert.rejects(connectors.look("Linear", "ENG-1?"), /wants a new sign-in/);
});

test("a tool that writes is denied by the name Claude Code gives it, whatever signs its own name has", async (t) => {
  const { connectors, runs } = claude(t, [[linear({ tools: [tool("issue.get", true), tool("issue.delete"), tool("send mail, now", false), tool("_a__b")] })]]);
  await connectors.refresh(), connectors.switch(LINEAR, true, "owner");
  await connectors.look("Linear", "ENG-1?");
  const args = runs().at(-1)!, after = (flag: string) => args[args.indexOf(flag) + 1];
  assert.deepEqual(after("--disallowedTools").split(","), ["_a__b", "issue_delete", "send_mail__now"].map((name) => `mcp__claude_ai_Linear__${name}`));
  assert.deepEqual(JSON.parse(after("--settings")).permissions.allow, ["mcp__claude_ai_Linear__issue_get"]);
});

test("a server that the owner's own settings let in beside the connector is denied whole before anything is asked", async (t) => {
  const same = { ...own, name: "my.linear", config: { url: LINEAR } }, { connectors, runs } = claude(t, [[own, same, linear()]]), denied = () => runs().at(-1)!.at(-1)!.split(",").slice(2);
  await connectors.refresh(), connectors.switch(LINEAR, true, "owner");
  assert.match(await connectors.look("Linear", "ENG-1?"), /answered: The question: ENG-1/);
  assert.deepEqual([denied(), runs().length], [["mcp__mine", "mcp__my_linear"], 3], "the run that found them is not the one that is asked");
  await connectors.look("Linear", "ENG-2?");
  assert.deepEqual([denied(), runs().length], [["mcp__mine", "mcp__my_linear"], 4], "and they are known from then on");
});

test("a connector that ran beside another is not denied when it is asked itself", async (t) => {
  const mail = "https://mail.example/mcp", { connectors, runs } = claude(t, [[linear(), linear({ name: "claude.ai Gmail", config: { url: mail }, tools: [tool("search", true), tool("send")] })]]), denied = () => runs().at(-1)!.at(-1)!.split(",");
  await connectors.refresh(), connectors.switchAll(true, "owner");
  await connectors.look("Linear", "ENG-1?");
  assert.deepEqual(denied(), ["mcp__claude_ai_Linear__delete_issue", "mcp__claude_ai_Linear__save_issue", "mcp__claude_ai_Gmail"]);
  assert.match(await connectors.look("Gmail", "any news?"), /answered: The question: any news/);
  assert.deepEqual(denied(), ["mcp__claude_ai_Gmail__send", "mcp__claude_ai_Linear"]);
});

test("without a Claude plan the page says why there are no connectors", async (t) => {
  const { connectors, dir, env, runs, store } = claude(t, [[linear()]]);
  writeFileSync(join(dir, "no-plan"), "");
  await connectors.refresh();
  assert.equal(page(connectors).lacks, "sign-in");
  const byKey = new Connectors(store, () => ({ ...env, ANTHROPIC_API_KEY: "x" }));
  await byKey.refresh();
  assert.equal(page(byKey).lacks, "key");
  await new Connectors(store, () => null).refresh();
  assert.equal(page(connectors).lacks, "sign-in", "and so it does when it is known already that nobody is signed in");
  const login = (signedIn: boolean | null, provider = "claude") => ({ provider, signedIn });
  assert.deepEqual([[login(false), login(true, "codex")], [login(false), login(true)], [login(null)]].map(signedOut), [true, false, false], "one that was stopped by hand, or not read yet, is not called signed out");
  rmSync(join(dir, "no-plan"));
  let signed = false;
  const later = new Connectors(store, () => (signed ? env : null), 20), early = later.refresh();
  signed = true;
  await Promise.all([early, later.retry()]);
  assert.equal(page(later).lacks, null, "and once somebody is, it is read again without being asked, also when a look from before that was under way");
  const read = runs().length;
  await later.retry();
  assert.equal(runs().length, read, "but not when there was nothing wrong");
  const none = new Connectors(store, () => ({ PATH: join(dir, "none"), HOME: dir }));
  await none.refresh();
  assert.equal(page(none).lacks, "failed");
});

test("a tool goes by the name Claude Code gives it, and the list is read with no server that is a command", () => {
  assert.equal(toolName("claude.ai Search Console, by Someone", "get"), "mcp__claude_ai_Search_Console_by_Someone__get");
  assert.match(connectorArgs(["https://*"]).join(" "), /"allowedMcpServers":\[\{"serverUrl":"https:\/\/\*"\}\]/);
  for (const name of ["connect_github", "show_github", "switch_connector"]) assert.equal(changesSetting(name, {}), true, `${name} is the owner's alone`);
});

const GH = `#!${process.execPath}
const fs = require("fs"), at = process.env.XDG_CONFIG_HOME + "/in", [, , a, b] = process.argv;
if (a === "--version") console.log("gh version 2");
else if (a === "api") fs.existsSync(at) ? console.log("someone") : (console.error("To get started with GitHub CLI, please run:  gh auth login"), process.exit(4));
else if (a === "auth" && b === "login") { console.error("! First copy your one-time code: AB12-CD34\\nOpen this URL to continue in your web browser: https://github.com/login/device"); setTimeout(() => (fs.writeFileSync(at, ""), process.exit(0)), 300); }
`;

test("GitHub is signed in to with a code from the page, and is then on the Work page until it is switched off", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "github-login-")), was = { PATH: process.env.PATH, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }, git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  mkdirSync(join(dir, "bin")), writeFileSync(join(dir, "bin/gh"), GH, { mode: 0o755 });
  Object.assign(process.env, { PATH: `${join(dir, "bin")}:${was.PATH}`, XDG_CONFIG_HOME: dir });
  t.after(() => { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  git("init", "--quiet"), git("remote", "add", "origin", "https://example.com/a/b.git");
  const on = new Set<string>(), sources = { all: on as unknown as ReadonlyMap<string, never>, turn: (names: readonly string[], yes: boolean) => names.forEach((n) => (yes ? on.add(n) : on.delete(n))) };
  const github = new GithubLogin(new Store(":memory:", () => 0), sources, { repo: dir, remote: "origin" }), now = () => github.page() as { state: string; who: string; on: boolean; signing: object | null };
  await github.refresh();
  assert.equal(now().state, "elsewhere");
  git("remote", "set-url", "origin", "git@github.com:a/b.git");
  await github.refresh();
  assert.deepEqual([now().state, now().on], ["sign-in", false]);
  assert.throws(() => github.show(true, "owner"), /not signed in/);
  await github.begin();
  assert.deepEqual(now().signing, { url: "https://github.com/login/device", code: "AB12-CD34" });
  for (let i = 0; i < 100 && !now().on; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([now().state, now().who, now().on, now().signing, [...on]], ["ready", "someone", true, null, [...ON_GITHUB]]);
  // One of the two may be named alone in harness.json. It is on the Work page then, so it is on here, and can be taken off.
  on.delete("issue");
  assert.equal(now().on, true);
  github.show(false, "owner");
  assert.equal(now().on, false);
});
