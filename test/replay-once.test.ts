import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { modelsOn, onlyMadeUp } from "./made-up-claude.ts";

// The rooms and the exam's folder lie in the home folder, so these tests have one of their own.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "once-")));
process.env.HOME = dir;
delete process.env.HARNESS_HOME, delete process.env.HARNESS_SHUT, delete process.env.CLAUDE_CONFIG_DIR;
const bin = join(dir, "bin");
onlyMadeUp(bin);
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { signIn } = await import("../src/exam.ts");
const { guarded, ROOMS } = await import("../src/exec.ts");
const { ModelUses, openMeter, Spent, useFile, uses } = await import("../src/model-use.ts");
const { readProject } = await import("../src/project.ts");
const { commitsOf } = await import("../src/replay/cases.ts");
const { writeGate } = await import("../src/replay/claude-gate.ts");
const { once } = await import("../src/replay/once.ts");
const { envIn, HERE } = await import("../src/replay/version.ts");

type Files = Readonly<Record<string, string>>;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (at: string, files: Files): void => Object.entries(files).forEach(([path, text]) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text)));
const never = new AbortController().signal, SUM = "export const sum = (all) => all.reduce((n, x) => n + x);\n", RIGHT = SUM.replace("n + x", "n + x, 0");
const testOf = (body: string): string => `import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { sum } from "../src/sum.js";\ntest("it adds up", () => assert.equal(${body}));\n`;

/** Does in each room as its folder says, and answers as Claude Code does. It notes what it was told and all that it could see around it. A
    builder that `asks` puts a decision and a request before the owner, whose good night is hours old by then, and waits for both. */
const FAKE = `#!${process.execPath}
const fs = require("fs"), { execFileSync } = require("child_process"), { DatabaseSync } = require("node:sqlite"), args = process.argv.slice(2), after = (k) => args[args.indexOf(k) + 1], say = (m) => console.log(JSON.stringify(m)), here = (f) => __dirname + "/" + f;
const [at, n] = /^.*noindex.(\\d)/.exec(process.cwd()), how = JSON.parse(fs.readFileSync(here("how.json"), "utf8"))[n], build = after("--tools").includes("Write"), usage = { input_tokens: 90, output_tokens: 10 };
async function ask(db, task) {
  const w = new DatabaseSync(db), one = (sql, ...a) => w.prepare(sql).get(...a);
  w.exec("pragma busy_timeout = 5000");
  w.prepare("update settings set value = ? where key = 'owner.asleep'").run(String(Date.now() - 5 * 3600000));
  w.prepare("insert into decisions (id, task, question, options, recommended, one_way, message) values ('d1', ?, 'Which one?', ?, 'B', 0, ?)").run(task, JSON.stringify(["A", "B"]), one("insert into messages (swarm, sender, recipient, kind, body) values (?, 'orchestrator', 'owner', 'question', 'Which one?') returning id", task.split("/")[0]).id);
  w.prepare("insert into requests (line, what, how) values (1, 'Look at it', 'With your eyes')").run();
  const told = () => ({ answer: one("select answer from decisions").answer, by: one("select by from decisions").by, closed: one("select closed from requests").closed, nights: w.prepare("select type from events where type in ('owner.asleep', 'owner.awake') order by seq").all().map((e) => e.type) });
  for (let n = 0; n < 150 && (told().answer === null || told().closed === null || told().nights.length < 3); n += 1) await new Promise((r) => setTimeout(r, 100));
  fs.appendFileSync(here("answered"), JSON.stringify(told()) + "\\n");
}
process.stdin.once("data", async (d) => {
  const git = (...a) => execFileSync("git", a, { encoding: "utf8" }), db = at + "/work/harness.db", log = fs.existsSync(db) ? new DatabaseSync(db, { readOnly: true }).prepare("select type from events").all().map((e) => e.type) : null;
  fs.appendFileSync(here("seen"), JSON.stringify({ n, pid: process.pid, nice: require("os").getPriority(), build, log, cwd: process.cwd(), args, env: process.env, prompt: JSON.parse(d.toString().split("\\n")[0]).message.content, commits: git("log", "--all", "--format=%s"), names: git("for-each-ref") + git("remote", "-v") }) + "\\n");
  say({ type: "system", subtype: "init", session_id: after("--session-id"), model: "made-up-model" });
  if (how.breaks) return say({ type: "result", is_error: true, errors: ["the service is down"] });
  say({ type: "assistant", message: { id: "m1", usage, content: [{ type: "text", text: "Working." }] } });
  if (how.hangs) return void setInterval(() => {}, 1000);
  if (build && how.asks) await ask(db, new DatabaseSync(db, { readOnly: true }).prepare("select id from tasks").get().id);
  if (build) for (const [path, text] of Object.entries(how.files)) (fs.mkdirSync(require("path").dirname(path), { recursive: true }), fs.writeFileSync(path, text));
  say({ type: "result", num_turns: 1, usage: { input_tokens: 180, output_tokens: 20 }, ...(args.includes("--json-schema") ? { structured_output: { settled: [], findings: [] } } : { result: "Done." }) });
});
process.stdin.on("end", () => how.hangs || how.asks || process.exit());
`;

/** A version of Hamlet that does nothing itself, but answers and keeps its log as Hamlet does. Its work is right and stands there as a commit. By
    its folder it is "busy" for a while before it begins, "gives up" after that commit, "cannot save" its work, for a moment or for good, or says nothing more. */
const MADE = `import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { readProject } from "./project.ts";
import { Store } from "./store.ts";
const project = readProject(process.argv[2]), n = /noindex.(\\d)/.exec(project.repo)![1], how = JSON.parse(readFileSync("BIN/how.json", "utf8"))[n].hamlet, git = (...a: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: project.repo, encoding: "utf8" }).trim();
mkdirSync(project.work);
const store = new Store(project.work + "/harness.db", Date.now), times: number[] = [];
let id = "", looks = 0;
const server = createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += part;
  const { tool, args } = body === "" ? ({} as any) : JSON.parse(body);
  if (tool === "create_swarm") {
    id = args.id + "/" + args.tasks[0].key, store.event("swarm.created", args.id, {}), times.push(Date.now());
    writeFileSync(project.repo + "/src/sum.js", RIGHT), git("commit", "-qam", "done");
    store.run("insert into swarms (id, goal, state) values (?, 'g', 'done')", args.id), store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, attempt) values (?, ?, 'change', 't', 'b', '[]', '[]', 'build', 'done', 1)", id, args.id);
    store.run("insert into commits (task, base, sha) values (?, ?, ?)", id, git("rev-parse", "HEAD^"), git("rev-parse", "HEAD")), store.run("insert into effects (key, kind, ref, data, state, tokens) values ('t', 'turn', ?, '{}', 'done', 70)", id + "#1");
    for (const [type, data] of [["worker.turn", { setup: { model: "the builder" } }], ["worker.turn", { ran: "a helper" }], ["worker.review", { ran: "a reader", setup: { model: "a reader" } }]] as const) store.event(type, id + "#1", data);
    store.event("item.advised", "service", { tokens: 5 });
  }
  if (request.url !== "/api/state" || id === "") return void response.end(JSON.stringify({ tasks: [], needs: [] }));
  if (how === "silent") return void request.socket.destroy();
  looks += 1;
  const waits = how === "busy" && looks <= 14, unsaved = how === "cannot save" || (how === "saves late" && looks <= 3);
  if (waits) times[1] = Date.now();
  if (how === "busy" && looks === 16) store.event("task.done", id, {}), times.push(Date.now()), writeFileSync("BIN/times.json", JSON.stringify(times));
  response.end(JSON.stringify({ needs: unsaved ? [{ id: "save", why: "no such folder" }] : [], crowded: waits ? "the machine is full" : null, tasks: [{ id, attempt: waits ? 0 : 1, state: waits ? "open" : (how === "busy" && looks < 16) || unsaved ? "running" : how === "busy" || how === "saves late" ? "done" : "failed" }] }));
});
server.listen(0, "127.0.0.1", () => writeFileSync(process.env.HARNESS_HOME + "/" + project.name + ".url", "http://127.0.0.1:" + (server.address() as any).port + "/?key=k"));
`;

const app = join(dir, "app"), hamlet = join(dir, "clone");
let c: Parameters<typeof once>[0], project: ReturnType<typeof readProject>, commit = "", made = "", fenced = "";
before(() => {
  put(bin, { claude: FAKE });
  assert.deepEqual(modelsOn(process.env.PATH!), [bin], "only the made-up one can be started");
  // The code of a version comes from a clone of Hamlet. This one has the code as it stands here.
  for (const f of ["src", "ui", "agents", "package.json", "package-lock.json"]) cpSync(join(HERE, f), join(hamlet, f), { recursive: true });
  git(hamlet, "init", "-q"), git(hamlet, "add", "."), git(hamlet, "commit", "-qm", "the code"), (commit = git(hamlet, "rev-parse", "HEAD"));
  put(hamlet, { "src/main.ts": MADE.replaceAll("BIN", bin).replace("RIGHT", JSON.stringify(RIGHT)) }), git(hamlet, "commit", "-qam", "a made-up one"), (made = git(hamlet, "rev-parse", "HEAD"));
  git(hamlet, "checkout", "-q", "--detach", commit);
  put(join(app, "repo"), { "package.json": `{"type":"module"}`, "src/sum.js": SUM, "tests/sum.test.js": testOf("sum([1, 2]), 3") });
  const repo = join(app, "repo"), next = (words: string): string => (git(repo, "add", "."), git(repo, "commit", "-qm", words), git(repo, "rev-parse", "HEAD"));
  git(repo, "init", "-q", "-b", "main");
  const base = next("the start");
  put(repo, { "src/sum.js": RIGHT, "tests/sum.test.js": testOf("sum([]), 0") });
  const sha = next("the accepted change");
  put(app, { "harness.json": JSON.stringify({ name: "made-up", repo: "repo", work: "work", allowChecks: ["node --test"], tests: [{ under: "tests/", run: "node --test --test-reporter=spec FILE" }], reviewers: [{ name: "reader", provider: "claude", focus: "what breaks", paths: ["**"] }], planning: { cases: true }, room: { loadPerCore: 1000, freeMemory: 0 } }) });
  project = readProject(join(app, "harness.json")), git(dir, "init", "-q", "--bare", commitsOf("made-up"));
  git(repo, "push", "-q", commitsOf("made-up"), `${sha}:refs/made/a/sha`);
  c = { task: "s/old-name", title: "An empty list adds up to nothing", brief: "Adding up an empty list throws. It has to give 0.", kind: "build", files: ["src/sum.js", "tests/sum.test.js"], checks: ["node --test tests/sum.test.js"], tests: ["tests/sum.test.js"], base, sha, landed: null, trouble: false, used: { calls: 1, tokens: 1, minutes: 1 } };
  mkdirSync(join(ROOMS, "3"), { recursive: true });
  const [program, args] = guarded("true", [], join(ROOMS, "3")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  fenced = fence.status === 0 ? "" : `no fence can run here: ${fence.stderr.slice(0, 200)}`;
});

const seen = (): any[] => readFileSync(join(bin, "seen"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), of = (n: number): string => join(ROOMS, String(n)), lives = (pid: number): boolean => { try { return process.kill(pid, 0); } catch { return false; } };
/** What is done in a room: what claude does there, whether it is alone or a made-up Hamlet, how long it may take, and what is another case then. */
type How = Readonly<{ files?: Files; hangs?: true; breaks?: true; asks?: true; plain?: true; hamlet?: "busy" | "gives up" | "cannot save" | "saves late" | "silent"; mostMs?: number; of?: Partial<typeof c> }>;
/** Does the case once in each of these rooms at the same time. Gives what each showed or threw, and what they used. */
async function did(how: Readonly<Record<number, How>>, most = {}): Promise<{ got: any[]; used: number[] }> {
  put(bin, { "how.json": JSON.stringify(how), seen: "" });
  const file = useFile("made-up"), id = new ModelUses(file).allow({ kind: "replay", what: "x", run: Math.random(), most: { calls: 50, tokens: 100_000, hours: 1, ...most } }, "owner"), meter = openMeter(file, id, "replay"), gate = writeGate("made-up", meter);
  const one = async (n: number, as: How): Promise<unknown> => {
    const { plain, hangs, mostMs = 60_000 } = as;
    const found = await once({ ...c, ...as.of }, { name: "it", commit: as.hamlet ? made : commit, ...(plain ? { plain } : {}) }, n, meter, never, { project, hamlet, gate, mostMs, everyMs: 100, silentMs: ["silent", "cannot save"].includes(as.hamlet!) ? 300 : 60_000 }).catch((error: unknown) => error);
    // Every Hamlet looks through one temp folder when it starts, and falls over what another test takes away from there just then. And on a
    // busy machine a short time can be over before claude has begun.
    return typeof found === "string" && (/did not start[^]*ENOENT[^]*\/tmp\/hamlet-/.test(found) || (hangs && /no model answered|broke off/.test(found))) ? one(n, { ...as, mostMs: 3 * mostMs }) : found;
  };
  const got = await Promise.all(Object.entries(how).map(([n, as]) => one(Number(n), as)));
  const { calls, tokens } = uses(file).find((u) => u.id === id)!;
  return { got, used: [calls, tokens] };
}
const RIGHT_FILES = { "src/sum.js": RIGHT, "tests/sum.test.js": testOf("sum([]), 0") }, WRONG_FILES = { "src/sum.js": SUM.replace("=> n", "=>  n"), "tests/sum.test.js": testOf("sum([2]), 2") };

test("past work is done in its room by a version and by Claude Code alone, and the accepted tests say who solved it", async (t) => {
  if (fenced) return t.skip(fenced);
  mkdirSync(join(dir, ".harness/sign-in"), { recursive: true }), signIn(join(dir, ".harness/sign-in"));
  const kept = join(dir, ".harness/sign-in/projects", of(3).replace(/[^a-zA-Z0-9]/g, "-")), mains = new Set<string>(), before = git(join(app, "repo"), "for-each-ref");
  put(`${kept}-repo`, { "a.jsonl": "what an earlier one said" }), put(`${kept}0`, { "a.jsonl": "of another folder" });
  const looks = setInterval(() => [3, 4].map((n) => join(of(n), "origin.git/refs/heads/main")).filter((f) => existsSync(f)).forEach((f) => mains.add(readFileSync(f, "utf8").trim())), 20);
  t.after(() => clearInterval(looks));
  const { got: [right, wrong, alone, late], used } = await did({ 3: { files: RIGHT_FILES }, 4: { files: WRONG_FILES }, 5: { files: RIGHT_FILES, plain: true }, 6: { hangs: true, mostMs: 2000 } });
  assert.deepEqual([right, wrong, alone, late].filter((x) => typeof x === "string" || x instanceof Error).map(String), []);
  assert.deepEqual([right, wrong, alone, late].map(({ minutes, ...x }) => [x, minutes > 0 && minutes < 1]), [[{ solved: true, tokens: 400, ran: ["made-up-model"] }, true], [{ solved: false, tokens: 400, ran: ["made-up-model"] }, true], [{ solved: true, tokens: 200, ran: ["made-up-model"] }, true], [{ solved: false, tokens: 100, ran: [] }, true]], "one that is out of time has not solved it, and its log says nothing yet of what it used");
  assert.deepEqual(used, [6, 1100], "each call of all four is counted");

  assert.deepEqual([...mains], [c.base], "nothing landed");
  assert.equal(git(join(app, "repo"), "for-each-ref"), before, "and nothing reached the project itself");
  const all = seen(), [built, read] = all.filter((s) => s.n === "3");
  assert.deepEqual([built.build, read.build, built.log.includes("owner.asleep"), built.log.includes("queue.pause"), built.log.filter((e: string) => e === "planning.refused").length], [true, false, true, true, 2], "its owner sleeps, nothing lands, and what is wrong with the brief's form alone is let through");
  assert.deepEqual([built.nice, read.nice], [15, 15], "the daily work of this machine goes first");
  assert.ok(built.prompt.includes(c.brief) && all.find((s) => s.n === "5").prompt === c.brief, "Claude Code alone gets the bare brief");
  for (const s of all) {
    assert.ok(!s.commits.includes("accepted"), "no later commit is there");
    // The names of the test's own folders and what was handed in are not Hamlet's.
    const told = JSON.stringify([s.cwd, s.args, s.env, s.names, s.prompt.replaceAll(c.brief, "")]).replaceAll(dir, "").replaceAll("tests/sum.test.js", "").replaceAll(HERE, "");
    assert.doesNotMatch(told, /replay|exam|s\/old-name|\bcase\b(?! )/i, "nothing tells what this is");
    assert.doesNotMatch(`${s.cwd}\n${s.names}`.replaceAll(dir, ""), /test/i);
    for (const p of [join(app, "repo"), join(app, "work"), join(dir, ".harness"), of(1)]) assert.ok(s.args.join("\n").includes(`Read(/${p}/**)`), `${p} is shut to it`);
  }
  assert.deepEqual([3, 4, 5, 6].map((n) => readdirSync(of(n))), [[], [], [], []], "no room keeps anything");
  assert.deepEqual(all.filter((s) => lives(s.pid)), [], "nothing goes on");
  assert.deepEqual([existsSync(`${kept}-repo`), existsSync(`${kept}0`)], [false, true], "nor does Claude Code, or the next one would go on with it");
});

test("a run that is cut off by a limit or a service that is down is no result", async (t) => {
  if (fenced) return t.skip(fenced);
  const mute = { files: { "src/sum.js": `${RIGHT}console.log("No tests found");\n` }, plain: true } as const;
  const { got: [late, down, silent, nothing] } = await did({ 3: { hangs: true, plain: true, mostMs: 1000 }, 4: { breaks: true, plain: true }, 5: mute, 6: { ...mute, of: { tests: ["tests/none.test.js"] } } });
  assert.deepEqual([late.solved, late.tokens, down], [false, 100, "Claude Code broke off: the service is down"], "one that is out of time is a result all the same");
  assert.deepEqual([silent.solved, nothing], [false, "the accepted tests could not be run on this machine"], "tests that say nothing of the work speak against it where they pass on the accepted change, and else against this machine");
  const { got: [cut], used } = await did({ 3: { files: RIGHT_FILES } }, { calls: 1 });
  assert.ok(cut instanceof Spent && /has made its 1 calls/.test(cut.message), String(cut));
  assert.deepEqual([used, readdirSync(of(3))], [[1, 200], []]);
});

test("a version that does not start well is no result, and one that is not safe is never started", async (t) => {
  if (fenced) return t.skip(fenced);
  const as = (files: Files): string => (put(hamlet, files), git(hamlet, "commit", "-qam", "x"), git(hamlet, "rev-parse", "HEAD")), was = commit, exec = readFileSync(join(hamlet, "src/exec.ts"), "utf8");
  t.after(() => void (commit = was));
  commit = as({ "src/main.ts": `console.error("a fault at the start"), process.exit(1);` });
  assert.match((await did({ 3: {} })).got[0], /did not start: a fault at the start/);
  commit = as({ "src/exec.ts": exec.replace("export function guarded(", "export const guarded = (c: string, a: string[]) => [c, a];\nfunction was(") });
  assert.match(String((await did({ 3: {} })).got[0]), /Error: its agents could read /);
  commit = as({ "src/exec.ts": exec.replaceAll("HARNESS_SHUT", "OLD") });
  assert.match(String((await did({ 3: {} })).got[0]), /too old/);
  assert.equal(readFileSync(join(bin, "seen"), "utf8"), "", "no model was asked");
});

test("a version's owner answers what it asks, its wait for a full machine is not its own, and one that gives up or falls silent has solved nothing", async (t) => {
  if (fenced) return t.skip(fenced);
  rmSync(join(bin, "answered"), { force: true });
  const { got: [busy, gave, silent, asked] } = await did({ 3: { hamlet: "busy" }, 4: { hamlet: "gives up" }, 5: { hamlet: "silent" }, 6: { files: RIGHT_FILES, asks: true } });
  const [from, free, done] = JSON.parse(readFileSync(join(bin, "times.json"), "utf8")) as number[];
  assert.deepEqual([busy.solved, busy.tokens, busy.ran], [true, 75, ["the builder"]], `${busy}: only who built it is named`);
  assert.ok(free - from > 600 && busy.minutes * 60_000 < done - from - 0.5 * (free - from), `${busy.minutes * 60_000} of ${done - from} ms, of which ${free - from} were a wait`);
  assert.deepEqual([gave.solved, silent], [false, "it answers no more: "], "its commit would have passed");
  assert.equal(asked.solved, true, String(asked));
  assert.deepEqual(JSON.parse(readFileSync(join(bin, "answered"), "utf8")), { answer: "B", by: "owner", closed: "The owner answered it", nights: ["owner.asleep", "owner.awake", "owner.asleep"] }, "it takes what is recommended, and sleeps on");
});

test("a version that cannot save its work for a moment goes on, and one that still cannot after a while is given up", async (t) => {
  if (fenced) return t.skip(fenced);
  const { got: [late, never] } = await did({ 3: { hamlet: "saves late" }, 4: { hamlet: "cannot save" } });
  assert.deepEqual([late.solved, never], [true, "it cannot save work on this machine: no such folder"], String(late));
});

test("nothing starts where another clone near the settings shows the accepted change", async (t) => {
  if (fenced) return t.skip(fenced);
  const other = join(dir, "mirror.git"), landed = git(join(app, "repo"), "commit-tree", `${c.sha}^{tree}`, "-p", c.base, "-m", "as main has it");
  t.after(() => rmSync(other, { recursive: true, force: true }));
  git(dir, "init", "-q", "--bare", other), git(join(app, "repo"), "push", "-q", other, `${landed}:refs/heads/main`);
  const { got } = await did({ 3: { plain: true, files: RIGHT_FILES, of: { landed } }, 4: { hamlet: "busy", of: { landed } } });
  for (const error of got) assert.match(String(error), new RegExp(`its agents could read the accepted change in ${other}\\. Name that in HARNESS_SHUT`));
  assert.equal(readFileSync(join(bin, "seen"), "utf8"), "", "no model was asked");
});

test("a version finds no real claude behind the gate", () => {
  assert.deepEqual(modelsOn(envIn(of(3), "/first").PATH), [bin]);
});
