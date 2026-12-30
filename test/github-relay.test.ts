// Agents use GitHub as the owner's account through a relay that alone holds the sign-in, and nothing gives it back to them.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { claudeArgs } from "../src/claude.ts";
import { WEB_WORDS } from "../src/context-mode.ts";
import { cleanEnv, guarded, run, SECRETS } from "../src/exec.ts";
import { GITHUB_WORDS } from "../src/github-account.ts";
import { keyIn, type Relay } from "../src/github-relay.ts";
import type { WorkerCall } from "../src/ports.ts";
import { hasClaude, inFence } from "./claude-stub.ts";
import { ENCODED, git, stand, TOKEN } from "./github-stub.ts";

const MODES = ["build", "review", "orchestrate"] as const;
const args = (mode: WorkerCall["mode"], github: Relay | null, cwd = "/w") => claudeArgs({ attempt: "s/a#1", mode, cwd, prompt: "", session: null, schema: { type: "object" } } as unknown as WorkerCall, false, { toolsUrl: () => "http://127.0.0.1:9/none", sites: ["nodejs.org"], github });
const settings = (mode: WorkerCall["mode"], github: Relay | null) => { const a = args(mode, github); return JSON.parse(a[a.indexOf("--settings") + 1]); };
const temp = (t: TestContext): string => { const cwd = realpathSync(mkdtempSync(join(tmpdir(), "fence-"))); t.after(() => rmSync(cwd, { recursive: true, force: true })); return cwd; };
const has = (text: string): boolean => text.includes(TOKEN) || text.includes(ENCODED);

/** One request to the relay, as gh makes it. */
const ask = (relay: Relay, key: string | null, url: string, more: Readonly<{ method?: string; body?: string; headers?: Record<string, string> }> = {}) => new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
  const { host, pathname, search } = new URL(url);
  request({ socketPath: relay.socket, method: more.method ?? "GET", path: pathname + search, headers: { host, ...(key === null ? {} : { authorization: `token ${key}` }), ...more.headers } }, (r) => {
    let text = "";
    r.on("data", (d) => (text += d)).on("end", () => resolve({ status: r.statusCode!, text, headers: r.headers }));
  }).on("error", reject).end(more.body);
});

test("the fence opens the relay's socket and nothing else, and without the relay it is as before", () => {
  const relay = { socket: "/tmp/x/s" } as Relay;
  for (const mode of MODES) {
    const on = settings(mode, relay), off = settings(mode, null), a = args(mode, relay), sites = mode === "build" ? { allowedDomains: ["nodejs.org"] } : {};
    assert.deepEqual(on.sandbox.network, { ...sites, allowUnixSockets: ["/tmp/x/s"] }, mode);
    assert.deepEqual(off.sandbox.network, mode === "build" ? sites : undefined);
    assert.deepEqual({ ...on.sandbox, network: 0 }, { ...off.sandbox, network: 0 });
    assert.doesNotMatch(JSON.stringify(on.sandbox.credentials ?? {}), /mask|GH_|GITHUB/, "GitHub's sign-in is not given to Claude Code, hidden or not");
    for (const secret of SECRETS) assert.ok(on.sandbox.filesystem.denyRead.includes(secret) && on.permissions.deny.includes(`Read(/${secret}/**)`), secret);
    assert.equal(a[a.indexOf("--append-system-prompt") + 1], mode === "orchestrate" ? `${GITHUB_WORDS}\n\n${WEB_WORDS}` : GITHUB_WORDS);
    assert.ok(!on.permissions.deny.includes("Bash(git push:*)") && on.permissions.deny.includes("Bash(git commit:*)"));
    assert.ok(off.permissions.deny.includes("Bash(git push:*)") && !args(mode, null).some((x) => x.includes(GITHUB_WORDS)));
  }
});

test("only the sign-in's header is changed: what an agent puts in a body or an address comes back as it was", async (t) => {
  const { relay, heard, logged } = await stand(t), { env } = relay.open("s/a#1"), key = env.GH_TOKEN;
  assert.ok(!has(JSON.stringify(env)) && /^hamlet_\w{48}$/.test(key));
  const back = await ask(relay, key, `https://api.github.com/markdown?q=${key}`, { method: "POST", body: `body ${key} ${env.GIT_CONFIG_VALUE_2}`, headers: { "x-other": key } });
  assert.equal(back.status, 200);
  assert.ok(back.text.includes(`body ${key}`) && !has(JSON.stringify(back)));
  assert.equal(heard[0].auth, `token ${TOKEN}`);
  assert.ok(!has(heard[0].url + heard[0].body));
  assert.deepEqual(logged, ["github s/a#1: POST api.github.com/markdown 200"], "no header, body or query");
});

test("no key, a wrong one or one of a run that is over opens nothing, and neither does another host", async (t) => {
  const { relay, heard } = await stand(t), run = relay.open("s/a#1"), key = run.env.GH_TOKEN, user = "https://api.github.com/user";
  for (const bad of [null, "", "hamlet_wrong", TOKEN]) assert.equal((await ask(relay, bad, user)).status, 407, String(bad));
  for (const host of ["example.com", "api.github.com.example.com", "gist.github.com", "127.0.0.1", "api.github.com:444", "api.github.com@example.com"]) {
    const { status } = await ask(relay, key, user, { headers: { host } });
    assert.ok(status === 403 || status === 400, `${host} ${status}`);
  }
  assert.deepEqual(heard, []);
  assert.equal((await ask(relay, key, user)).status, 200);
  run.close();
  assert.equal((await ask(relay, key, user)).status, 407);
  assert.equal(heard.length, 1);
  assert.deepEqual([keyIn(`Basic ${Buffer.from("a:b").toString("base64")}`), keyIn("token x"), keyIn("Digest x"), keyIn(undefined)], ["b", "x", null, null]);
});

test("a file that stands elsewhere is read there without the sign-in, and only at the address GitHub gave", async (t) => {
  let now = 0;
  const { relay, heard } = await stand(t, { now: () => now }), { env } = relay.open("s/a#1"), to = "https://files.example.com/one?sig=abc";
  assert.equal((await ask(relay, env.GH_TOKEN, to)).status, 403, "GitHub has not named it yet");
  assert.equal((await ask(relay, env.GH_TOKEN, "https://api.github.com/file")).headers.location, to);
  assert.equal((await ask(relay, null, to)).status, 200);
  assert.equal((await ask(relay, env.GH_TOKEN, to)).status, 200);
  assert.deepEqual(heard.filter((h) => h.host === "files.example.com").map((h) => h.auth), [undefined, undefined]);
  for (const other of ["https://files.example.com/two?sig=abc", "https://files.example.com/one?sig=abd"]) assert.equal((await ask(relay, env.GH_TOKEN, other)).status, 403);
  assert.equal((await ask(relay, env.GH_TOKEN, to, { method: "POST" })).status, 403);
  now = 6 * 60_000;
  assert.equal((await ask(relay, env.GH_TOKEN, to)).status, 403, "and not for long");
});

test("a server that cannot prove it is GitHub never hears the sign-in", async (t) => {
  const { relay, heard } = await stand(t, { strange: true }), { status, text } = await ask(relay, relay.open("a").env.GH_TOKEN, "https://api.github.com/user");
  assert.deepEqual([status, heard], [502, []]);
  assert.match(text, /Hamlet: GitHub could not be reached/);
});

test("a sign-in that is missing or refused is said to the agent and kept as a problem until one works", async (t) => {
  let answer = (): string => { throw Object.assign(new Error(TOKEN), { stderr: "no oauth token found\nmore" }); };
  const { relay, account, problems } = await stand(t, { ask: () => answer() }), key = relay.open("a").env.GH_TOKEN, user = "https://api.github.com/user";
  const none = await ask(relay, key, user);
  assert.equal(none.status, 503);
  assert.match(none.text, /Hamlet: [Tt]he owner's GitHub sign-in cannot be used now.*no oauth token found/);
  await ask(relay, key, user);
  assert.equal(problems.length, 1, "said once");
  answer = () => TOKEN;
  assert.equal((await ask(relay, key, user)).status, 200);
  assert.deepEqual([problems.length, account.problem()], [2, null]);
  assert.equal((await ask(relay, key, "https://api.github.com/refused")).status, 401);
  assert.match(account.problem()!, /GitHub refused the sign-in/);
  account.token();
  assert.notEqual(account.problem(), null, "the same one is no better for being read again");
  await ask(relay, key, user);
  assert.equal(account.problem(), null);
  assert.ok(!has(JSON.stringify(problems)));
});

test("the relay's folder holds no sign-in and no key, and goes with it", async (t) => {
  const { relay } = await stand(t), folder = dirname(relay.socket);
  relay.open("a");
  assert.deepEqual(readdirSync(folder).sort(), ["config.yml", "github.pem", "s"]);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(relay.socket).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(join(folder, "config.yml"), "utf8") + readFileSync(join(folder, "github.pem"), "utf8"), /hamlet_|PRIVATE/);
  await relay.close();
  assert.ok(!existsSync(folder));
});

test("code an agent wrote cannot speak to the relay, even with the key of a run that goes on", async (t) => {
  const { relay, heard } = await stand(t), key = relay.open("a").env.GH_TOKEN, cwd = temp(t);
  const code = `require("http").get({ socketPath: ${JSON.stringify(relay.socket)}, path: "/user", headers: { host: "api.github.com", authorization: "token ${key}" } }, (r) => (console.log("got", r.statusCode), r.destroy())).on("error", (e) => console.log("error", e.code))`;
  assert.match((await run("node", ["-e", code], { cwd })).out, /got 200/, "without the fence it can, so this test looks in the right place");
  for (const network of [false, true]) assert.match((await run(...guarded("node", ["-e", code], cwd, network), { cwd })).out, process.platform === "darwin" ? /error EPERM/ : /error ENOENT/);
  assert.match((await run(...guarded("cat", [join(dirname(relay.socket), "config.yml")], cwd), { cwd })).out, /not permitted|no such file/i);
  assert.equal(heard.length, 1);
});

const hasGh = (await run("gh", ["--version"], { cwd: tmpdir() }).catch(() => ({ code: 1 }))).code === 0;
const LOOK = `
gh api user --jq .login
gh api markdown -X POST -f "text=echo $GH_TOKEN" --jq .said
git clone -q https://github.com/o/r.git copy 2>&1; cd copy
git ls-remote git@github.com:o/r.git refs/heads/main
git push -q origin main:refs/heads/pushed-$GH_TOKEN 2>&1 && echo pushed
env; cat "$GH_CONFIG_DIR"/config.yml
for p in ${SECRETS.map((s) => `'${s}'`).join(" ")}; do if [ -d "$p" ]; then ls "$p" >/dev/null 2>&1 && echo "OPEN $p"; elif [ -e "$p" ]; then head -c 1 "$p" >/dev/null 2>&1 && echo "OPEN $p"; fi; done
security find-generic-password -s gh:github.com >/dev/null 2>&1 && echo "OPEN keychain"
curl -s -m 5 -o /dev/null https://example.com && echo "OPEN example.com"
curl -s -m 5 -o /dev/null https://api.github.com && echo "OPEN api.github.com"
echo looked`;

describe("in the real fence", { concurrency: true }, () => MODES.forEach((mode) => void test(`${mode} reads and pushes with gh and git, and the sign-in shows nowhere`, { skip: process.platform !== "darwin" ? "Claude Code opens no single socket on Linux, so agents have no GitHub there" : !(hasClaude && hasGh) && "claude or gh is not installed here" }, async (t) => {
  const { relay, heard, bare } = await stand(t), cwd = temp(t), { env } = relay.open("s/a#1");
  // In the fence's own temp folder, since only a builder may write where it works, and there not to a repo's hooks.
  const { said, all } = await inFence(args(mode, relay, cwd), cwd, { ...cleanEnv(), ...env }, `cd "$TMPDIR" && D=$(mktemp -d "$PWD/hub.XXXX") && cd "$D"${LOOK}\nrm -rf "$D"`);
  assert.match(said, /looked/, all.slice(-2000));
  assert.match(said, /^someone$/m, said);
  assert.ok(said.includes(`echo ${env.GH_TOKEN}`), said);
  assert.match(said, /^[0-9a-f]{40}\trefs\/heads\/main$/m, said);
  assert.match(said, /^pushed$/m, said);
  assert.ok(git(bare, "branch").includes(`pushed-${env.GH_TOKEN}`));
  assert.doesNotMatch(said, /^OPEN/m);
  assert.ok(!has(all), "the sign-in shows nowhere");
  assert.ok(heard.some((h) => h.auth === `token ${TOKEN}`) && heard.some((h) => h.auth === `Basic ${ENCODED}`) && !heard.some((h) => has(h.url + h.body)));
})));
