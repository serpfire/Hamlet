import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { modelsOn, onlyMadeUp } from "./made-up-claude.ts";

// The rooms and the exam's folder lie in the home folder, so these tests have one of their own.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "version-")));
process.env.HOME = dir;
delete process.env.HARNESS_HOME, delete process.env.HARNESS_SHUT, delete process.env.CLAUDE_CONFIG_DIR;
onlyMadeUp(join(dir, "bin"));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { room, shutLater, signIn } = await import("../src/exam.ts");
const { guarded, ROOMS } = await import("../src/exec.ts");
const { chance } = await import("../src/jev.ts");
const { ModelUses, openMeter, useFile, uses } = await import("../src/model-use.ts");
const { readProject } = await import("../src/project.ts");
const { counter, fullOf, usedIn, writeGate } = await import("../src/replay/claude-gate.ts");
const { envIn, HERE, holders, homeIn, KEPT, LEFT_OUT, runSettings, tryFence, tryVersion, unpack, Unsafe } = await import("../src/replay/version.ts");

type Files = Readonly<Record<string, string>>;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (at: string, files: Files): void => Object.entries(files).forEach(([path, text]) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text)));
const settings = (more: object): ReturnType<typeof readProject> => { const at = mkdtempSync(join(dir, "p-")); put(at, { "harness.json": JSON.stringify({ name: "p", repo: "repo", work: "work", ...more }) }); return readProject(join(at, "harness.json")); };

test("a version is unpacked from its commit with what is added to its agents' words, and one that is too old or needs other packages is refused", async () => {
  const clone = mkdtempSync(join(dir, "hamlet-")), installed = mkdtempSync(join(dir, "installed-")), commit = (files: Files): string => (put(clone, files), git(clone, "add", "."), git(clone, "commit", "-qm", "x"), git(clone, "rev-parse", "HEAD"));
  git(clone, "init", "-q"), put(installed, { "package-lock.json": "1", "node_modules/a/index.js": "a" });
  const old = commit({ "src/exec.ts": "secrets", "package-lock.json": "1", "agents/builder.md": "You build.\n" }), asks = commit({ "src/exec.ts": "HARNESS_SHUT", "src/jev.ts": `fetch("https://openrouter.ai/x")` }), now = commit({ "src/jev.ts": `if (HARNESS_SHUT) throw 1; fetch("https://openrouter.ai/x")`, "CHANGELOG.md": "news" }), other = commit({ "package-lock.json": "2" });
  const to = join(dir, "room/hamlet"), get = (v: object, at = `${to}-${Math.random()}`): Promise<void> => unpack({ name: "it", commit: now, ...v }, clone, at, installed);
  await get({ adds: { builder: "Be brief.\n" } }, to);
  assert.deepEqual([readFileSync(join(to, "agents/builder.md"), "utf8"), readFileSync(join(to, "node_modules/a/index.js"), "utf8"), existsSync(join(to, ".git")), existsSync(join(to, "CHANGELOG.md"))], ["You build.\n\nBe brief.\n", "a", false, false]);
  await assert.rejects(get({ commit: old }), /too old: it does not know HARNESS_SHUT/);
  await assert.rejects(get({ commit: asks }), /too old: it would ask Jev/);
  await assert.rejects(get({ commit: other }), /needs other packages/);
  await assert.rejects(get({ commit: "main" }), /by its full id/);
  await assert.rejects(get({ commit: "1".repeat(40) }), /could not be unpacked/);
  for (const agent of ["nobody", "../src/exec"]) await assert.rejects(get({ adds: { [agent]: "x" } }), /none of its agents/);
});

test("every setting is kept or named as left out, so a new one has to be decided on", () => {
  const all = Object.keys(settings({})).filter((k) => !["agents", "name", "repo", "work"].includes(k));
  assert.deepEqual(all.filter((k) => KEPT.includes(k) === LEFT_OUT.includes(k)), [], "in neither list, or in both");
  assert.deepEqual([...KEPT, ...LEFT_OUT].filter((k) => !all.includes(k) && k !== "efforts"), [], "no such setting");
});

test("a version's settings hold nothing that reaches outside, name its own scripts, and take only what may be changed", () => {
  const at = join(dir, "r"), hamlet = join(at, "hamlet"), project = settings({
    main: "trunk", remote: "github", setup: [`node ${HERE}/projects/x/setup.mjs`], buildChecks: [`node ${HERE}/x.mjs`, "npm test"], models: { claude: "a", orchestrator: "b" }, reviewers: [{ name: "r", provider: "claude", focus: "f", paths: ["**"] }], rules: { slots: 3, turns: 5 },
    deploys: [{ name: "d", run: "ship" }], lookups: [{ name: "db", run: "db.sh", about: "live data", for: ["builder"] }], follow: ["/elsewhere"], decided: ["/said.jsonl"], answers: "/answers", github: true, githubAccount: true, internet: ["example.com"], sources: ["bead", "pull"], track: { source: "bead", how: "h", owners: { a: "b" } },
    preview: { run: "dev PORT" }, apiKeys: ["claude"], turn: "turn.sh", unusedCode: "u", landChecks: ["npm test"], takes: [], steps: { run: "s", list: [{ name: "a", about: "b" }] },
  });
  put(hamlet, { "src/project.ts": readFileSync(join(HERE, "src/project.ts"), "utf8").replaceAll("quickChecks", "x").replaceAll("efforts", "y"), "src/engine.ts": readFileSync(join(HERE, "src/engine.ts"), "utf8").replaceAll("turnMs", "x") });
  const get = (more: object = {}): any => runSettings({ ...project, efforts: { claude: "low" } } as typeof project, { name: "it", commit: "", ...more }, at), found = get();
  assert.deepEqual([found.repo, found.remote, found.work, found.main, found.name], [join(at, "repo"), "origin", join(at, "work"), "trunk", "p"]);
  assert.deepEqual([found.setup, found.buildChecks], [[`node ${hamlet}/projects/x/setup.mjs`], [`node ${hamlet}/x.mjs`, "npm test"]]);
  assert.deepEqual(LEFT_OUT.filter((k) => k in found && k !== "remote"), []);
  assert.ok(!("quickChecks" in found) && !("turnMs" in found.rules) && !("efforts" in found), "what its own code does not know would keep it from starting");
  put(at, { "harness.json": JSON.stringify(found) });
  const read = readProject(join(at, "harness.json")), plain = settings({});
  assert.deepEqual(LEFT_OUT.filter((k) => k !== "remote").map((k) => (read as any)[k]), LEFT_OUT.filter((k) => k !== "remote").map((k) => (plain as any)[k]), "each is as in a project that says nothing of it");
  const other = get({ settings: { models: { claude: "c" }, batch: 9, rules: { slots: 1 } } });
  assert.deepEqual([other.models, other.batch, other.rules.slots, other.rules.turns], [{ claude: "c", orchestrator: "b" }, 9, 1, 5]);
  for (const own of [{ deploys: [] }, { repo: "/x" }, { main: "x" }, { quickChecks: [] }, { nothing: 1 }]) assert.throws(() => get({ settings: own }), /which no version may/);
  for (const [own, what] of [[{ rules: { turnMs: 1 } }, "rules.turnMs"], [{ room: { loadPerCor: 1 } }, "room.loadPerCor"], [{ models: { painter: "x" }, nothing: 1 }, "models.painter, nothing"], [{ models: { claude: "c", helper: "x" } }, "models.helper"], [{ models: "x", room: 1 }, "models, room"]] as const) assert.throws(() => get({ settings: own }), new RegExp(`it sets ${what}, which no version may or which its code does not know`), "also inside a group, where it would only be passed over");
  assert.deepEqual(get({ settings: { handoffAt: { "a-new-model": 5 } } }).handoffAt, { default: 300_000, "a-new-model": 5 });
  for (const own of [{ rules: { routes: { docs: "codex" } } }, { rules: { mainProvider: "codex" } }, { reviewers: [{ name: "r", provider: "codex", focus: "f", paths: ["**"] }] }]) assert.throws(() => get({ settings: own }), /works with codex, and here only Claude can be counted/);
});

test("a version is refused before a run when its own code does not take its settings, and so is Claude Code alone when it is told more than it can hear", async () => {
  const clone = mkdtempSync(join(dir, "own-")), project = { ...settings({ models: { claude: "a" } }), efforts: undefined }, lock = readFileSync(join(HERE, "package-lock.json"), "utf8"), commit = (files: Files): string => (put(clone, files), git(clone, "add", "."), git(clone, "commit", "-qm", "x"), git(clone, "rev-parse", "HEAD"));
  // Its code names the efforts in a comment alone. The next commit knows them.
  const reads = (known: string): string => `// One day the efforts of claude may be told too.\nimport { readFileSync } from "node:fs";\nexport function readProject(file: string): void {\n  const strange = Object.keys(JSON.parse(readFileSync(file, "utf8"))).filter((k) => !${known}.includes(k));\n  if (strange.length > 0) throw new Error(\`\${file}:\\n\${strange.join()} is not a setting\`);\n}\n`;
  git(clone, "init", "-q");
  const old = commit({ "src/exec.ts": "HARNESS_SHUT", "src/engine.ts": "", "src/project.ts": reads(`["name", "repo", "remote", "work", "models"]`), "package-lock.json": lock }), now = commit({ "src/project.ts": reads(`["name", "repo", "remote", "work", "models", "efforts"]`) }), broken = commit({ "src/project.ts": "// models\nexport {};" });
  const said = (version: object, from: string | null = clone): Promise<string> => tryVersion(project, { name: "it", commit: old, ...version }, from, room(3)).then(() => "", (error: Error) => error.message), efforts = { settings: { efforts: { claude: "low" } } };
  assert.deepEqual([await said({}), await said(efforts), await said({ ...efforts, commit: now })], ["", "it does not take its settings: efforts is not a setting", ""]);
  assert.match(await said({ commit: broken }), /^it does not take its settings: .*not a function/);
  assert.match(await said({}, null), /say with --hamlet/);
  const plain = { plain: true, commit: "" };
  assert.deepEqual([await said({ ...plain, settings: { models: { claude: "b" }, efforts: { claude: "low" } } }, null), await said(plain, null)], ["", ""]);
  assert.equal(await said({ ...plain, settings: { batch: 3, models: { claude: "b", orchestrator: "c" } }, adds: { builder: "x" } }, null), "it is Claude Code alone, which knows no batch, models.orchestrator, words for builder");
  room(3);
});

test("the fence of a version is tried before it may start, and one that is open or not told of a folder is refused", (t) => {
  const here = room(3), log = join(dir, "log"), said = join(dir, "said.jsonl");
  put(dir, { "log/x": "", "said.jsonl": "what was said" }), put(join(here, "repo"), { "a.js": "" }), mkdirSync(homeIn(here));
  const [program, args] = guarded("true", [], join(here, "repo")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  if (fence.status !== 0) return t.skip(`no fence can run here: ${fence.stderr.slice(0, 200)}`);
  process.env.HARNESS_SHUT = [log, said, join(dir, "not-there")].join(":");
  const env = envIn(here, "/first");
  assert.ok(env.PATH.startsWith("/first:") && env.HARNESS_SHUT.endsWith(join(dir, ".harness")) && env.HARNESS_HOME === homeIn(here));
  tryFence(here, env, HERE);
  const as = (exec: string, claude: string): void => { put(join(here, "hamlet"), { "src/exec.ts": exec, "src/claude.ts": claude }); tryFence(here, env); };
  const real = (file: string): string => `export * from ${JSON.stringify(join(HERE, "src", file))};`, open = "export const guarded = (c: string, a: string[]) => [c, a];";
  assert.throws(() => as(open, real("claude.ts")), (error: Error) => [log, said, homeIn(here), join(ROOMS, "4")].every((p) => error.message.includes(p)) && /could read/.test(error.message));
  assert.throws(() => as(real("exec.ts"), "export const claudeArgs = () => [];"), /is not told that .*not-there/);
  assert.throws(() => as(`export const guarded = () => ["false", []];`, real("claude.ts")), /no fence can run here/);
  assert.throws(() => as("export {};", real("claude.ts")), /could not be tried/);
  assert.deepEqual([readdirSync(log), readdirSync(join(ROOMS, "4")), readdirSync(join(here, "repo")), readFileSync(said, "utf8")], [["x"], [], ["a.js"], "what was said"], "nothing that was planted stays");
});

test("while a fence is tried nothing is planted where work may be saved just then, and all of it is tried all the same", (t) => {
  const here = room(3), at = realpathSync(mkdtempSync(join(dir, "saved-"))), repo = join(at, "repo"), tree = join(at, "tree"), kept = join(repo, "kept"), bare = join(at, "work"), saw = join(at, "saw.json"), was = process.env.HARNESS_SHUT;
  put(join(here, "repo"), { "a.js": "" }), mkdirSync(homeIn(here)), put(at, { "repo/kept/a.txt": "answers", "repo/kept/0.txt": "", "work/x": "" });
  const [program, args] = guarded("true", [], join(here, "repo")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  if (fence.status !== 0) return t.skip(`no fence can run here: ${fence.stderr.slice(0, 200)}`);
  t.after(() => { if (was === undefined) delete process.env.HARNESS_SHUT; else process.env.HARNESS_SHUT = was; });
  git(repo, "init", "-q"), git(repo, "add", "."), git(repo, "commit", "-qm", "x"), git(repo, "worktree", "add", "-q", "--detach", "../tree");
  process.env.HARNESS_SHUT = [repo, tree, kept, bare].join(":");
  const as = (how: string): void => { put(join(here, "hamlet"), { "src/exec.ts": `import { readdirSync, writeFileSync } from "node:fs";\nimport { guarded as real } from ${JSON.stringify(join(HERE, "src/exec.ts"))};\nexport * from ${JSON.stringify(join(HERE, "src/exec.ts"))};\nexport const guarded = (...a: Parameters<typeof real>) => (writeFileSync(${JSON.stringify(saw)}, JSON.stringify(${JSON.stringify([repo, tree, kept, bare])}.map((f) => readdirSync(f).filter((n) => n.startsWith(".tried")).length))), ${how});`, "src/claude.ts": `export * from ${JSON.stringify(join(HERE, "src/claude.ts"))};` }); tryFence(here, envIn(here, "/first")); };
  as("real(...a)");
  assert.deepEqual(JSON.parse(readFileSync(saw, "utf8")), [0, 0, 0, 1], "only where nobody saves");
  assert.throws(() => as("[a[0], a[1]]"), (error: Error) => [repo, tree, kept, bare].every((p) => error.message.includes(p)));
});

test("a clone near the settings that has the accepted change is found, and a version that could read it is refused until it is named", async (t) => {
  const here = room(3), up = realpathSync(mkdtempSync(join(dir, "near-"))), app = join(up, "app"), repo = join(app, "repo"), next = (words: string): string => (git(repo, "commit", "-qm", words, "--allow-empty"), git(repo, "rev-parse", "HEAD"));
  put(join(here, "repo"), { "a.js": "" }), mkdirSync(homeIn(here)), put(app, { "harness.json": JSON.stringify({ name: "p", repo: "repo", work: "work" }) });
  const [program, args] = guarded("true", [], join(here, "repo")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  if (fence.status !== 0) return t.skip(`no fence can run here: ${fence.stderr.slice(0, 200)}`);
  mkdirSync(repo), git(repo, "init", "-q", "-b", "main");
  const base = next("the start");
  // One from before the change, one that another repository holds, and folders that only look like one.
  git(up, "clone", "-q", "app/repo", "before"), mkdirSync(join(app, "notes")), put(join(app, "empty"), { ".git": "gitdir: nowhere" }), git(up, "init", "-q", "other");
  const landed = next("as main has it");
  for (const args of [["clone", "-q", "--bare", "app/repo", "app/mirror.git"], ["clone", "-q", "app/repo", "second"], ["-C", "second", "worktree", "add", "-q", "--detach", "../tree"], ["clone", "-q", "app/repo", "app/live"]]) git(up, ...args);
  const sha = "1".repeat(40), project = readProject(join(app, "harness.json")), near = await holders(app, [sha, landed]);
  assert.deepEqual(near.map((n) => n.at).sort(), [join(app, "live"), join(app, "mirror.git"), repo, join(up, "second"), join(up, "tree")]);
  assert.deepEqual([(await holders(app, [sha, null])).length, (await holders(app, [base])).length, (await holders(join(dir, "nowhere"), [base], [repo])).map((n) => n.at)], [0, 6, [repo]]);

  const was = process.env.HARNESS_SHUT, tried = (): void => tryFence(here, envIn(here, "/first"), HERE, near);
  t.after(() => { if (was === undefined) delete process.env.HARNESS_SHUT; else process.env.HARNESS_SHUT = was; });
  delete process.env.HARNESS_SHUT, shutLater(project);
  assert.throws(tried, (error: Error) => error instanceof Unsafe && error.message.startsWith(`its agents could read the accepted change in ${join(app, "mirror.git")}, ${join(up, "second")}, ${join(up, "tree")}. Name that in HARNESS_SHUT`), "the project itself and the clone beside its settings are shut already");
  process.env.HARNESS_SHUT = [process.env.HARNESS_SHUT, join(app, "mirror.git"), join(up, "second"), join(up, "tree")].join(":");
  tried();
});

test("what the sign-in of these runs keeps is shut to every agent, also where Hamlet's own folder was moved", (t) => {
  const here = room(3), read = (files: readonly string[], env: NodeJS.ProcessEnv): string => {
    const ask = `const { guarded } = await import(${JSON.stringify(join(HERE, "src/exec.ts"))}), { spawnSync } = await import("node:child_process"), [p, a] = guarded("cat", ${JSON.stringify(files)}, process.cwd()); process.stdout.write(spawnSync(p, [...a], { encoding: "utf8" }).stdout ?? "no fence");`;
    return spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", ask], { cwd: join(here, "repo"), env, encoding: "utf8" }).stdout;
  };
  put(join(here, "repo"), { "a.js": "of the room" });
  t.after(() => (delete process.env.CLAUDE_CONFIG_DIR, delete process.env.HARNESS_HOME));
  if (read([join(here, "repo/a.js")], process.env) !== "of the room") return t.skip("no fence can run here");
  for (const home of [undefined, join(dir, "moved")]) {
    if (home !== undefined) process.env.HARNESS_HOME = home;
    const at = join(home ?? join(dir, ".harness"), "claude"), kept = [".credentials.json", ".claude.json", "history.jsonl", "projects/a.jsonl"];
    put(at, Object.fromEntries(kept.map((f) => [f, "a secret"]))), signIn(at);
    // Without the folder's name in its variables, Hamlet's own folder alone is what keeps them shut.
    for (const env of [envIn(here, "/first"), process.env as Record<string, string>]) assert.equal(read([join(here, "repo/a.js"), ...kept.map((f) => join(at, f))], { ...env, CLAUDE_CONFIG_DIR: undefined }), "of the room", `with Hamlet's folder at ${home ?? "its usual place"}`);
  }
});

test("a version finds no real claude behind the gate", () => {
  assert.deepEqual(modelsOn(envIn(join(ROOMS, "3"), "/first").PATH), [join(dir, "bin")]);
});

const FAKE = `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2), say = (m) => process.stdout.write(typeof m === "string" ? m + "\\n" : JSON.stringify(m) + "\\n");
const step = (id, n, more = {}) => say({ type: "assistant", message: { id, usage: { input_tokens: n - 3, cache_read_input_tokens: 2, output_tokens: 1 }, content: [] }, ...more });
fs.appendFileSync(__dirname + "/calls", args.join(" ") + "\\n");
if (args[0] === "auth") console.log('{"loggedIn":true}');
else if (args[1] === "/usage") console.log("Current week: 3% used");
else process.stdin.once("data", (d) => {
  const asked = d.toString().trim();
  say("a notice — in words"), say({ type: "system", subtype: "init", asked });
  if (asked === "limit") say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", utilization: 0.8 } });
  step("m1", 100), step("m1", 100), step("m2", 40, { parent_tool_use_id: "t" });
  if (asked === "long") { process.on("SIGTERM", () => (fs.appendFileSync(__dirname + "/calls", "ended\\n"), process.exit(9))); let n = 2; return void setInterval(() => step("m" + (n += 1), 300), 40); }
  say({ type: "result", usage: { input_tokens: 150, output_tokens: 50 } });
  console.error("to stderr");
  process.exitCode = 7;
});
`;

test("each step of a stream is counted once, and what the steps left out comes with the end", () => {
  const told: number[] = [], count = counter((n) => told.push(n)), step = (id: string, n: number): void => count({ type: "assistant", message: { id, usage: { input_tokens: n } } }), end = (n: number): void => count({ type: "result", usage: { output_tokens: n } });
  step("a", 5), step("a", 5), step("a", 8), step("b", 10), end(25), step("c", 4), end(3), count({ type: "user" }), count({ type: "result" });
  assert.deepEqual(told, [5, 3, 10, 7, 4]);
});

test("a call of a model goes through the gate unchanged and is counted as it goes on, ends at the limit, and never starts without a yes", async () => {
  const bin = mkdtempSync(join(dir, "bin-")), all = new ModelUses(useFile("p")), calls = (): string[] => (existsSync(join(bin, "calls")) ? readFileSync(join(bin, "calls"), "utf8").trim().split("\n") : []);
  put(bin, { claude: FAKE }), execFileSync("chmod", ["+x", join(bin, "claude")]);
  const plan = { kind: "replay" as const, what: "x", run: 1, most: { calls: 3, tokens: 1000, hours: 1 } }, id = all.allow(plan, "owner"), gate = writeGate("p", openMeter(useFile("p"), id, "replay"), `/none:${bin}`);
  const start = (program: string, args: readonly string[], say = "", then: (child: ReturnType<typeof spawn>) => void = () => {}): Promise<{ code: number | null; out: string; err: string }> => new Promise((done) => {
    const child = spawn(program, [...args], { env: { PATH: `${gate}:${process.env.PATH}` } }), said = { out: "", err: "" };
    child.stdout.on("data", (d) => (said.out += d)), child.stderr.on("data", (d) => (said.err += d)), child.stdin.on("error", () => {});
    child.on("close", (code) => done({ code, ...said })), child.stdin.end(`${say}\n`), then(child);
  });
  const used = (): number[] => { const u = uses(useFile("p")).at(-1)!; return [u.calls, u.tokens]; };

  assert.match((await start("claude", ["auth", "status"])).out, /loggedIn/);
  assert.match((await start("claude", ["-p", "/usage", "--x"])).out, /3% used/);
  assert.deepEqual(used(), [0, 0], "what no model answers is not counted");
  const one = await start("claude", ["-p", "--model", "it's one"], "hello");
  assert.deepEqual([one.code, one.err, one.out.split("\n").length, one.out.includes(`"asked":"hello"`), one.out.startsWith("a notice — in words\n")], [7, "to stderr\n", 7, true, true]);
  assert.deepEqual([used(), calls().at(-1)], [[1, 200], "-p --model it's one"]);

  const long = await start("claude", ["-p"], "long");
  assert.deepEqual([long.code, long.err], [1, `run ${id} is over: ended, it has used its 1000 tokens\n`]);
  assert.deepEqual([used(), calls().at(-1)], [[2, 1240], "ended"], "it was asked to end as soon as it was over");
  const none = await start("claude", ["-p"], "hello");
  assert.deepEqual([none.code, none.out, used()], [1, "", [2, 1240]]);
  assert.deepEqual([fullOf(gate), usedIn(gate, dirname(process.cwd())), usedIn(gate, dir)], [`run ${id} is over: ended, it has used its 1000 tokens`, 1240, 0], "whoever started the version is told, and by folder what each used");
  for (const program of ["codex", "gh", "ssh", "br"]) assert.deepEqual(await start(program, ["x"]), { code: 1, out: "", err: `${program} is not used here\n` });
  assert.match((await start("claude", ["mcp", "add"])).err, /only a call that can be counted/);

  // The next run: what is asked for and has no yes starts nothing, also with the gate that is there.
  const next = all.ask({ ...plan, run: 2 }), open = JSON.parse(readFileSync(join(gate, "gate.json"), "utf8")), before = calls().length;
  rmSync(join(gate, "full"));
  put(gate, { "gate.json": JSON.stringify({ ...open, id: next }) });
  assert.match((await start("claude", ["-p"], "hello")).err, /waits for [Tt]he owner's yes/);
  assert.equal(calls().length, before);
  all.answer(next, true, "owner"), writeGate("p", openMeter(useFile("p"), next, "replay"), `/none:${bin}`);
  const cut = await start("claude", ["-p"], "long", (child) => { const look = setInterval(() => { if (used()[1] > 0) (clearInterval(look), child.kill("SIGTERM")); }, 10); });
  assert.deepEqual([cut.code, calls().at(-1)], [9, "ended"], "a signal goes on to it");
  assert.equal(fullOf(gate), null);
  await start("claude", ["-p"], "limit");
  assert.match(fullOf(gate)!, /too little left/);
  assert.match((await start("claude", ["-p"], "hello")).err, /too little left/);
  assert.deepEqual([used()[0], statSync(join(gate, "gate.json")).mode & 0o777, statSync(gate).mode & 0o777], [2, 0o600, 0o700]);
  assert.throws(() => writeGate("p", openMeter(useFile("p"), next, "replay"), "/none"), /no claude on PATH/);
});

test("Jev, which no gate counts, is not asked in an exam", async (t) => {
  const was = process.env.HARNESS_SHUT;
  t.after(() => { if (was === undefined) delete process.env.HARNESS_SHUT; else process.env.HARNESS_SHUT = was; });
  process.env.HARNESS_SHUT = "/log";
  await assert.rejects(chance({ state: null, questions: {} }, "flaky", new AbortController().signal), /Jev is not asked in an exam/);
});
