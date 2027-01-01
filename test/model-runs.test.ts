// Runs that the owner allowed are started by Hamlet itself, within their yes, and say on the page how they go. No model is started.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { onlyMadeUp } from "./made-up-claude.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "runs-")));
process.env.HOME = dir, process.env.HARNESS_HOME = join(dir, "home");
delete process.env.HARNESS_SHUT, delete process.env.CLAUDE_CONFIG_DIR;
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
/** Tries its proof with the tool it is given, says what it was told and what the tool said, and files the proof. */
onlyMadeUp(join(dir, "bin"), `#!${process.execPath}
const { writeFileSync } = require("node:fs"), { url } = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers.harness;
const ask = async (method, params) => (await (await fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
require("node:readline").createInterface({ input: process.stdin }).once("line", async (line) => {
  if (JSON.parse(line).message.content.includes("HANG")) return writeFileSync(${JSON.stringify(join(dir, "hangs.json"))}, JSON.stringify({ pid: process.pid, signIn: process.env.CLAUDE_CONFIG_DIR, args: process.argv.join(" ") })), setInterval(() => {}, 1000);
  const proof = { command: "sh proof.sh", files: [{ path: "proof.sh", text: '! grep -q "bug" a.js' }] };
  const { tools } = await ask("tools/list"), { content } = await ask("tools/call", { name: "try_proof", arguments: proof });
  writeFileSync(${JSON.stringify(join(dir, "seen.json"))}, JSON.stringify({ url, tools: tools.map((t) => t.name), said: content[0].text, prompt: JSON.parse(line).message.content }));
  console.log(JSON.stringify({ type: "system", subtype: "init", model: "made-up", session_id: "s" }));
  console.log(JSON.stringify({ type: "result", num_turns: 1, usage: { input_tokens: 100 }, structured_output: { settled: [], findings: [{ severity: "serious", file: "a.js", line: 30, problem: "p", harm: "h", short: "s", seen: null, proof }] } }));
  process.exit(0);
});
`);
const { callTool } = await import("../src/control.ts"), { Engine } = await import("../src/engine.ts"), { Store } = await import("../src/store.ts"), { readProject } = await import("../src/project.ts");
const { commits } = await import("../src/bank/cases.ts"), { command } = await import("../src/bank.ts"), { examFolder, isHidden } = await import("../src/exam.ts");
const { besideHamlet, modelRunsPart } = await import("../src/model-runs.ts"), { ModelUses, openMeter, useFile } = await import("../src/model-use.ts"), { cleanEnv } = await import("../src/exec.ts");
type Beside = NonNullable<Parameters<typeof modelRunsPart>[1]>;
type Shown = ReturnType<InstanceType<typeof ModelUses>["list"]>[number] & Readonly<{ starts: boolean; shown?: true; now?: Readonly<{ state: string; words: string }> }>;

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const MOST = { calls: 9, tokens: 1e6, hours: 9 }, MINUTE = 60_000, settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
let many = 0;
/** Hamlet with programs that are made up: `end` ends the one that was started last. */
function rig(beside?: Beside, reviewers: readonly string[] = []) {
  writeFileSync(join(dir, `p${++many}.json`), JSON.stringify({ name: `p${many}`, repo: "app", work: "work", rules: { providers: { claude: 1, codex: 1 } }, reviewers: reviewers.map((provider, i) => ({ name: `r${i}`, provider, focus: "", paths: ["**"] })) }));
  let now = 1_000_000;
  const store = new Store(":memory:", () => now), project = readProject(join(dir, `p${many}.json`)), engine = new Engine(store, project.rules), uses = new ModelUses(useFile(project.name), store.now), began: string[] = [], stopped: string[] = [];
  let end = (_code: number | null, _out = ""): Promise<void> => settle();
  const made: Beside = (script, args) => {
    const name = [script, ...args].join(" ");
    began.push(name);
    return { ended: new Promise((resolve) => { end = (code, out = "") => (resolve({ code, out }), settle()); }), stop: () => (stopped.push(name), void end(1, "It was stopped")) };
  };
  const again = () => modelRunsPart({ uses, engine, project }, beside ?? made);
  let hamlet = again();
  const ask = (more: object = {}, kind: "reviewers" | "replay" = "reviewers"): number => uses.ask({ kind, what: "x", run: { cases: 1, hidden: false, ...more }, most: MOST });
  return { store, uses, began, stopped, ask, project, end: (code: number | null, out?: string) => end(code, out), later: (ms: number) => (now += ms), hamlet: () => hamlet, restart: async () => { await hamlet.stop!(); hamlet = again(); },
    tap: (run: number, yes = "yes", by = "owner") => callTool(hamlet.tools!, "answer_model_use", { run, yes }, by), use: (tool: string, run: number, by = "owner") => callTool(hamlet.tools!, tool, { run }, by), of: (id: number) => (hamlet.page!(new URLSearchParams()) as Shown[]).find((u) => u.id === id)! };
}

test("Allow starts the run at once, and nothing else does", async () => {
  const r = rig(), id = r.ask();
  r.hamlet().minute!();
  assert.deepEqual([r.began, r.of(id).starts], [[], true]);
  assert.throws(() => r.tap(id, "yes", "session:1"), /only [Tt]he owner/);
  assert.deepEqual(r.began, []);
  r.tap(id);
  assert.deepEqual([r.began, r.of(id).now], [[`bank.ts run --ask ${id}`], { state: "going", words: "" }]);
  r.hamlet().minute!();
  assert.equal(r.began.length, 1, "it is at work already");
  const other = r.ask({ cases: 2 }), no = r.ask({ cases: 3 }), hidden = r.ask({ hidden: true }), past = r.ask({}, "replay");
  for (const n of [other, hidden, past]) r.tap(n);
  r.tap(no, "no");
  assert.deepEqual([r.began.length, r.of(other).now], [1, { state: "waits", words: "another one is at work, and this one starts after it" }], "two would be in each other's way");
  assert.deepEqual([hidden, past].map((n) => [r.of(n).starts, r.of(n).now]), [[false, undefined], [false, undefined]], "these need a sign-in of their own, so they are started by hand");
  for (const n of [hidden, past]) assert.throws(() => r.use("go_on_model_use", n), /can't be started here/);
  r.uses.stop(id, ""), await r.end(0);
  r.hamlet().minute!();
  assert.deepEqual(r.began.slice(1), [`bank.ts run --ask ${other}`]);
});

test("one waits while the plan has too little left or work is paused, and says so", () => {
  const r = rig(), id = r.ask();
  assert.deepEqual([r.of(id).waits, r.of(id).now], [null, undefined]);
  r.store.set("limit.claude.main.seven_day", JSON.stringify({ used: 0.65, resetsAt: 9e9 }));
  assert.equal(r.of(id).waits, "your plan is 65% used, and a run begins below 60%", "said before the tap");
  r.tap(id);
  assert.ok(!("waits" in r.of(id)), "then it is said as what it does now");
  assert.deepEqual([r.began, r.of(id).now], [[], { state: "waits", words: "your plan is 65% used, and a run begins below 60%" }]);
  r.store.set("limit.claude.main.seven_day", JSON.stringify({ used: 0.2, resetsAt: 9e9 })), r.store.set("set.new-work", "off");
  r.hamlet().minute!();
  assert.deepEqual([r.began, r.of(id).now!.words], [[], "new work is paused"]);
  r.store.set("set.new-work", null), r.hamlet().minute!();
  assert.equal(r.began.length, 1);
});

test("one that can go on later does so by itself after a while, and one that stopped for another reason waits for a tap", async () => {
  const r = rig(), id = r.ask();
  r.tap(id), await r.end(75, "the plan has too little left for this now. 3 readings left. The same command goes on from here.");
  assert.deepEqual(r.of(id).now, { state: "waits", words: "the plan has too little left for this now" });
  r.later(14 * MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 1);
  r.later(MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 2);
  await r.end(1, "3 cases one after another could not be read");
  for (const again of [false, true]) {
    if (again) await r.restart();
    r.later(60 * MINUTE), r.hamlet().minute!();
    assert.deepEqual([r.began.length, r.of(id).now], [2, { state: "stopped", words: "3 cases one after another could not be read", again: true }]);
  }
  assert.throws(() => r.use("go_on_model_use", id, "orchestrator"), /[Tt]he owner/);
  r.use("go_on_model_use", id, "session:1");
  assert.deepEqual([r.began.length, r.of(id).now!.state], [3, "going"]);
  const asked = r.ask({ cases: 5 });
  assert.throws(() => r.use("go_on_model_use", asked), /can't be started here/, "it has no yes");
  assert.throws(() => r.use("go_on_model_use", 99), /can't be started here/);
  await r.end(null);
  assert.equal(r.of(id).now!.words, "it ended without a word, as a program does that is killed");
  // With all its calls made there is nothing left that it could do.
  const meter = openMeter(r.uses.file, id, "reviewers", r.store.now);
  for (let i = 0; i < MOST.calls; i += 1) meter.begin();
  await r.restart();
  assert.deepEqual(r.of(id).now, { state: "stopped", words: "it ended without a word, as a program does that is killed" });
  assert.throws(() => r.use("go_on_model_use", id), /can't be started here/);
  const spent = r.ask({ cases: 6 });
  r.uses.answer(spent, true, "owner");
  for (let i = 0; i < MOST.calls; i += 1) openMeter(r.uses.file, spent, "reviewers", r.store.now).begin();
  r.hamlet().minute!();
  assert.deepEqual([r.began.length, r.of(spent).now], [3, { state: "stopped", words: "it has made its 9 calls" }]);
});

test("one that ran out waits until its plan has room again, or until Hamlet uses another plan", async () => {
  const r = rig(), id = r.ask(), until = r.store.now() + 300 * MINUTE;
  r.tap(id), openMeter(r.uses.file, id, "reviewers", r.store.now).rest(until), await r.end(75, "the plan has nothing left for this now");
  assert.deepEqual(r.of(id).now, { state: "waits", words: "the plan has nothing left for this now", until });
  r.later(299 * MINUTE), r.hamlet().minute!(), await r.restart(), r.hamlet().minute!();
  assert.equal(r.began.length, 1, "another Hamlet knows of it too");
  r.later(MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 2);
  openMeter(r.uses.file, id, "reviewers", r.store.now).rest(until + 300 * MINUTE), await r.end(75, "the plan has nothing left for this now");
  r.store.set("plan.claude", "2"), r.later(14 * MINUTE), r.hamlet().minute!();
  assert.deepEqual([r.began.length, r.of(id).now!.until], [2, undefined]);
  r.later(MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 3);
  // What the first plan said holds nothing for the second, whatever it ends for.
  await r.end(75, "another run is at work in room 1"), r.later(15 * MINUTE);
  assert.equal(r.of(id).now!.until, undefined);
  r.hamlet().minute!();
  assert.equal(r.began.length, 4);
});

test("one whose hours end before its plan has room again says so, and doesn't promise to go on", async () => {
  const r = rig(), id = r.ask();
  r.tap(id), openMeter(r.uses.file, id, "reviewers", r.store.now).rest(r.store.now() + 9 * 60 * MINUTE), await r.end(75, "the plan has nothing left for this now");
  assert.deepEqual(r.of(id).now, { state: "stopped", words: "the plan has room again only after its hours are over, so to go on it takes a new yes: stop it, and ask for the same again" });
  r.store.set("plan.claude", "2"), r.later(15 * MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 2, "another plan may have room now");
});

test("a tap on Start again is kept where the run can't start at once, also over a restart", async () => {
  const r = rig(), id = r.ask();
  r.tap(id), await r.end(1, "nobody is signed in"), r.store.set("set.new-work", "off"), r.use("go_on_model_use", id);
  assert.deepEqual(r.of(id).now, { state: "waits", words: "new work is paused" });
  await r.restart(), r.store.set("set.new-work", null), r.hamlet().minute!();
  assert.equal(r.began.length, 2);
});

test("one at the end of its limits is left to finish what was read, and its place stays taken", async () => {
  const r = rig(), id = r.ask(), next = r.ask({ cases: 2 });
  r.tap(id), r.tap(next), openMeter(r.uses.file, id, "reviewers", r.store.now).add(MOST.tokens);
  r.hamlet().minute!();
  assert.deepEqual([r.of(id).state, r.stopped, r.began.length], ["ended", [], 1]);
  await r.end(1), r.hamlet().minute!();
  assert.deepEqual(r.began.slice(1), [`bank.ts run --ask ${next}`]);
});

test("one ends when Hamlet leaves the plan that it runs on, and goes on with the next", async () => {
  const r = rig(), id = r.ask();
  r.tap(id), r.store.set("plan.claude", ""), r.hamlet().minute!(), await settle();
  assert.deepEqual([r.stopped.length, r.of(id).now], [1, { state: "waits", words: "the plan it ran on was stopped or switched" }]);
  r.later(600 * MINUTE), r.hamlet().minute!();
  assert.equal(r.began.length, 1, "no plan is in use");
  r.store.set("plan.claude", "2"), r.hamlet().minute!(), r.hamlet().minute!();
  assert.deepEqual([r.began.length, r.stopped.length], [2, 1]);
});

test("one is held to the memory of all its agents together, and says so when that ended it", async () => {
  let given = 0, end = (_code: number): void => {};
  const r = rig((_script, _args, about) => (given = about.agents!, { ended: new Promise((resolve) => { end = (code) => resolve({ code, out: "It was stopped" }); }), stop: () => {} }), ["claude", "claude", "codex"]), id = r.ask();
  r.store.set("plan.codex", ""), r.tap(id);
  assert.deepEqual(r.of(id).now, { state: "waits", words: "codex: no plan is in use, so its work waits until you start it again" });
  r.store.set("plan.codex", null), r.hamlet().minute!();
  assert.deepEqual([given, r.of(id).now!.state], [6, "going"], "two changes at once, each with three who read it");
  r.store.event("session.too-big", "service", { what: `Reviewer test, run ${id}`, memory: 99e9 }), end(1), await settle();
  assert.deepEqual(r.of(id).now, { state: "stopped", words: "it was ended for using 99 GB, all its agents together (room.sessionGb)", again: true });
});

test("the last three of its own that ended are shown with what came of them", () => {
  const r = rig(), ended = (more: object, note: string, kind?: "replay"): number => { const id = r.ask(more, kind); r.uses.answer(id, true, "owner"), openMeter(r.uses.file, id, kind ?? "reviewers", r.store.now).end(note); return id; };
  const all = [ended({ cases: 2 }, "one"), ended({ cases: 3 }, "two"), ended({ cases: 4 }, "three"), ended({ cases: 5 }, "four"), ended({ cases: 6 }, "all of it was read"), ended({}, "five", "replay")], no = r.ask({ cases: 7 });
  r.tap(no, "no");
  assert.deepEqual([...all, no].map((id) => r.of(id).shown), [undefined, true, true, true, undefined, undefined, undefined]);
});

test("Stop ends the program, and a Hamlet that starts again takes up what it ended itself", async () => {
  const r = rig(), id = r.ask(), run = `bank.ts run --ask ${id}`;
  const old = r.hamlet();
  r.tap(id), await r.restart(), old.minute!();
  assert.deepEqual([r.began, r.stopped], [[run], [run]]);
  assert.deepEqual(r.store.all("select type from events where type glob 'model-run.*'").map((e) => e.type), ["model-run.started"], "its log is closed by then");
  r.hamlet().minute!();
  assert.deepEqual(r.began, [run, run]);
  r.use("stop_model_use", id), r.hamlet().minute!(), await settle(), r.hamlet().minute!();
  assert.deepEqual([r.began.length, r.stopped.length, r.of(id).state, r.of(id).now], [2, 2, "stopped", undefined]);
});

test("a Hamlet that stops waits for its run to end, and starts none meanwhile", async () => {
  let end = (): void => {}, began = 0, over = false;
  const r = rig(() => (began += 1, { ended: new Promise((resolve) => { end = () => resolve({ code: 1, out: "It was stopped" }); }), stop: () => {} })), id = r.ask(), next = r.ask({ cases: 2 });
  r.tap(id);
  const stops = r.hamlet().stop!() as Promise<void>;
  void stops.then(() => (over = true));
  r.tap(next), await settle();
  assert.deepEqual([began, over], [1, false]);
  end(), await stops;
  assert.deepEqual(r.store.all("select type from events where type glob 'model-run.*'").map((e) => e.type), ["model-run.started"]);
});

test("where a test gives its own agents nothing is started", () => {
  const r = rig(), id = r.ask(), part = modelRunsPart({ uses: r.uses, engine: new Engine(r.store, r.project.rules), project: r.project }, null);
  callTool(part.tools!, "answer_model_use", { run: id, yes: "yes" }, "owner"), part.minute!();
  const [shown] = part.page!(new URLSearchParams()) as Shown[];
  assert.deepEqual([r.began, shown.state, shown.starts, shown.now], [[], "yes", false, undefined]);
});

/** Hamlet's page of runs with real programs, and one past bug to read again, whose plan is this. Allow was tapped, in a Hamlet that shuts this to its agents. */
async function real(t: TestContext, name: string, plan: string, env: () => Record<string, string> = () => cleanEnv(), shut?: string) {
  const at = join(dir, name), app = join(at, "app"), file = join(at, "harness.json"), lines = (tenth: string): string => Array.from({ length: 40 }, (_, i) => (i === 9 ? tenth : `line ${i + 1}`)).join("\n");
  const commit = (text: string, words: string): string => (writeFileSync(join(app, "a.js"), text), git(app, "add", "-A"), git(app, "commit", "--quiet", "-m", words), git(app, "rev-parse", "HEAD"));
  mkdirSync(app, { recursive: true }), mkdirSync(join(at, "work")), git(app, "init", "--quiet", "--initial-branch=main");
  const base = commit(lines("old"), "start"), change = commit(lines("bug"), "adds up"), mend = commit(lines("right"), "repair");
  writeFileSync(file, JSON.stringify({ name, repo: "app", work: "work", allowChecks: ["sh"], reviewers: [{ name: "all", provider: "claude", focus: "", paths: ["**"], model: "careful" }] }));
  let n = 1;
  while (isHidden(name, `s/t${n}`)) n += 1;
  writeFileSync(join(examFolder(name, "bank"), "cases.json"), JSON.stringify([{ id: "1", group: "passed", task: `s/t${n}`, base, change, mend, about: `Add it up\n\n${plan}`, plan, lines: [{ file: "a.js", from: 10, to: 10 }], reviewers: ["all"] }]));
  git(dir, "init", "--quiet", "--bare", commits(name)), git(commits(name), "fetch", "--quiet", app, "main:refs/cases/all");
  const store = new Store(":memory:", Date.now), project = readProject(file), uses = new ModelUses(useFile(name)), part = modelRunsPart({ uses, engine: new Engine(store, project.rules), project }, besideHamlet(file, env)), said: string[] = [];
  t.after(() => part.stop!());
  assert.equal(await command([file, "ask", "--try"], (line) => void said.push(line), undefined, undefined, async (_, asked) => uses.ask(asked)), 0);
  assert.match(said[0], /^Run 1 waits for [Tt]he owner's yes on the Progress page. Hamlet starts it after that/);
  t.after(() => delete process.env.HARNESS_SHUT);
  if (shut !== undefined) process.env.HARNESS_SHUT = shut;
  callTool(part.tools!, "answer_model_use", { run: 1, yes: "yes" }, "owner");
  return { part, shown: (): Shown => (part.page!(new URLSearchParams()) as Shown[])[0] };
}
const until = async (is: () => boolean): Promise<void> => { for (let i = 0; i < 300 && !is(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50)); };

test("done when: a tap has a past bug read by a reviewer who is told the plan and tries a proof, and the page says what came of it", async (t) => {
  const { shown } = await real(t, "reads", "THE PLAN");
  await until(() => shown().state !== "yes" || shown().now!.state === "stopped");
  assert.deepEqual([shown().state, shown().shown, shown().calls, shown().tokens], ["ended", true, 1, 100], JSON.stringify(shown()));
  assert.match(shown().note, /^All of it was read\.\n.*\n {2}bugs found: 1 of 1/);
  const seen = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
  assert.deepEqual(seen.tools, ["try_proof"]);
  assert.match(seen.said, /^It fails on this change, as a proof should/);
  assert.ok(seen.prompt.includes("Add it up\n\nTHE PLAN"));
  await assert.rejects(fetch(seen.url), "the tool is gone with the run");
});

test("its agents are signed in as Hamlet is and can't read what Hamlet shuts, and Stop ends them", async (t) => {
  const { part, shown } = await real(t, "hangs", "HANG", () => ({ ...cleanEnv(), CLAUDE_CONFIG_DIR: "/the/plan/in/use" }), "/shut/by/hamlet"), file = join(dir, "hangs.json");
  await until(() => existsSync(file) || shown().now?.state !== "going");
  const { pid, signIn, args } = JSON.parse(readFileSync(file, "utf8")), runs = (): boolean => { try { return process.kill(pid, 0); } catch { return false; } };
  assert.deepEqual([signIn, args.includes("/shut/by/hamlet"), runs()], ["/the/plan/in/use", true, true]);
  callTool(part.tools!, "stop_model_use", { run: 1 }, "owner"), part.minute!();
  await until(() => !runs());
  assert.equal(runs(), false);
});
