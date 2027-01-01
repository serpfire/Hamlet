// A proof that fails on a change is run on the code from before it too: what is said of each outcome, who is told, what it costs, and that a review goes on the same without it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { Checks } from "../src/checks.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Place } from "../src/far.ts";
import type { Worker, WorkerCall } from "../src/ports.ts";
import { type Before, PASSED } from "../src/proof-before.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { type Proof, type Raised, Reviews } from "../src/review.ts";
import { Store } from "../src/store.ts";
import type { Enter } from "../src/zone.ts";

const go = new AbortController().signal;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tests = (body: string, name = "proof.test.js", how = "node"): Proof => ({ command: `${how} ${name}`, files: [{ path: name, text: `const { test } = require("node:test"), assert = require("node:assert/strict"), a = require("./a.js");\n// It asks for a third.\ntest("a proof", () => { ${body} });\n` }] });
/** Three commits: main, other work on it that has not landed and brings a fault of its own, and the change under review on top of that. The change has an option
    that it ignores, and sorts all the other way round. */
let made = "", change = "";
before(() => {
  made = mkdtempSync(join(tmpdir(), "before-start-"));
  const repo = join(made, "repo"), commit = (files: Record<string, string | null>): string => (Object.entries(files).forEach(([f, text]) => (text === null ? rmSync(join(repo, f)) : writeFileSync(join(repo, f), text))), git(repo, "add", "-A"), git(repo, "commit", "-qm", "c"), git(repo, "rev-parse", "HEAD"));
  git(made, "init", "-q", "-b", "main", "repo");
  const was = "exports.sum = (a, b) => a + b;\nexports.half = (n) => n / 2;\nexports.rows = (l, { grouped }) => (grouped ? [l] : l);\nexports.sort = (l) => [...l].sort();\nexports.round = (n) => n;\n", other = was.replace("n / 2", "n / 3");
  commit({ "a.js": was, "page.js": "exports.page = (limit) => limit;\n", "old.test.js": "", "check.cjs": "", "kept.test.js": tests("assert.ok(a.half);").files[0].text });
  git(repo, "checkout", "-q", "--detach"), commit({ "a.js": other });
  const now = other.replace("a + b", "a - b").replace("{ grouped }", "{ grouped, limit }").replace("].sort()", "].sort((x, y) => y - x)").replace("=> n;", "=> Math.round(n);");
  change = commit({ "a.js": `// Adds up, and gives a third.\n${now}exports.third = (n) => n / 4;\n`, "fresh.js": "exports.tax = (n) => n;\n", "old.test.js": null, "check.cjs": "process.exit(1);", "kept.test.js": tests("assert.ok(a.half);").files[0].text + 'test("half", () => assert.equal(a.half(4), 2));\n' });
  git(repo, "checkout", "-q", "main");
});
after(() => rmSync(made, { recursive: true, force: true }));

const ON = { planning: { before: true } }, NO_JUDGE = async (): Promise<number> => 0;
/** A review of that change, with the answers that are given in place of its reviewers'. `runs` has each command that took room, and the folder it ran in. */
function rig(t: TestContext, reviewers: readonly string[], say: (who: string, prompt: string, call: string) => object | Promise<object>, more: object = ON) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "before-"))), runs: string[] = [], store = new Store(":memory:", Date.now);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(made, dir, { recursive: true });
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], reviewers: reviewers.map((name) => ({ name, provider: "claude", focus: "", paths: ["**"] })), ...more }));
  const project = readProject(join(dir, "harness.json")), engine = new Engine(store, RULES), repo = new Repo(project), enter: Enter = async (_width, _landing, _signal, what, who) => (runs.push(`${who}: ${what}`), () => {});
  const worker: Worker = { steer: async () => false, run: async (call: WorkerCall) => ({ ok: true, tokens: 1, turns: 1, text: JSON.stringify(await say(call.attempt.split(":").at(-1)!, call.prompt, call.attempt)) }) };
  const checks = new Checks(store, repo, NO_JUDGE, enter), reviews = new Reviews(engine, repo, checks, { claude: worker }, () => () => {});
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "do a", deps: [], files: ["a.js"], checks: ["node -e 1"] }]);
  store.run("insert into commits (task, base, sha, small, paths) values ('s/a', ?, ?, 0, '[\"a.js\"]')", `${change}^`, change);
  const review = () => reviews.review({ key: "k", task: "s/a", attempt: "s/a#1" }, go), events = (): any[] => store.all("select data from events where type = 'proof.before' order by seq").map((e) => JSON.parse(e.data));
  return { store, engine, repo, checks, reviews, runs, review, events, found: (): any[] => store.all("select reviewer, state, before from findings order by id") };
}
const raised = (proof: Proof | null, more: Partial<Raised> = {}): object => ({ settled: [], findings: [{ severity: "serious", file: "a.js", line: 1, problem: "p", harm: "h", proof, ...more }] });
const script = (text: string): Proof => ({ command: "node proof.cjs", files: [{ path: "proof.cjs", text }] });
const BROKE = tests("assert.equal(a.sum(1, 2), 3);"), WAS_THERE = tests('assert.equal(a.half(4), 2, "a third of it is gone");');

/** Proofs that fail on the change, with what comes of each, and how often it runs. A new one that is ignored, two faults that print the same word and a fault that is older all fail on the code from before too, and no run can tell them apart. */
const PROOFS: Readonly<Record<string, readonly [Proof, Before["found"], RegExp, number]>> = {
  "what the change broke": [BROKE, "passes", /^$/, 3],
  "what the change was meant to change": [tests("assert.equal(a.round(1.5), 1.5);"), "passes", /^$/, 3],
  "a fault from before": [WAS_THERE, "fails", /^AssertionError \[ERR_ASSERTION\]: a third of it is gone$/, 2],
  "a new option that is ignored, with a name that stands elsewhere": [tests("assert.equal(a.rows([3, 1, 2], { grouped: true, limit: 2 })[0].length, 2);"), "fails", /strictly equal: 3 !== 2$/, 2],
  "another fault that prints true or false": [tests("assert.equal(a.sort([2, 10, 1])[0] < a.sort([2, 10, 1])[1] && a.sort([2, 10, 1])[1] < a.sort([2, 10, 1])[2], true);"), "fails", /strictly equal: false !== true$/, 2],
  "a new function": [tests("assert.equal(a.third(9), 3);"), "fails", /^TypeError.*: a\.third is not a function$/, 2],
  "a new file": [tests('assert.equal(require("./fresh.js").tax(1), 2);'), "fails", /^Error: Cannot find module '\.\/fresh\.js'/, 2],
  "a new function, in a proof that hides every error": [tests('let ok = false; try { ok = a.third(9) === 3; } catch {} if (!ok) throw new Error("wrong");'), "fails", /^Error: wrong$/, 2],
  "a proof that says nothing": [script("process.exit(1);"), "fails", /^$/, 2],
  "a test that the change put into an old file": [{ command: "node --test kept.test.js", files: [] }, "unclear", /^what failed is not a test that the proof brings$/, 1],
  "the same, beside a proof of its own": [{ ...BROKE, command: "node --test proof.test.js kept.test.js" }, "unclear", /^what failed is not a test that the proof brings$/, 1],
  "a script of the repo that the change edited": [{ command: "node check.cjs", files: [] }, "unclear", /^what failed is not a test that the proof brings$/, 1],
  "a proof in the place of a test that the change took out": [tests("assert.equal(a.sum(1, 2), 3);", "old.test.js"), "unclear", /^on the code from before, one of its files is there already/, 1],
};

// Each has a repo of its own, and waits for Git most of the time, so they run side by side.
describe("a proof on the code from before", { concurrency: 4 }, () => {
  test("what a proof does on the code from before is kept with its finding, which stands all the same, and only that it passed is told to its builder", async (t) => {
    const names = Object.keys(PROOFS), r = rig(t, names, (who) => raised(PROOFS[who][0], { problem: who }));
    const { send } = await r.review(), got = new Map(r.found().map((f) => [f.reviewer, f])), events = r.events();
    for (const [name, [, found]] of Object.entries(PROOFS)) assert.deepEqual([got.get(name).state, got.get(name).before], ["proven", found], `${name}: ${events.map((e) => e.error ?? e.why).join(" | ")}`);
    for (const [name, [, found, why]] of Object.entries(PROOFS)) assert.ok(events.some((e) => e.found === found && why.test(e.why)), `${name}: ${events.map((e) => e.why).join(" | ")}`);
    assert.deepEqual([r.runs.length, events.length], [Object.values(PROOFS).reduce((n, [, , , runs]) => n + runs, 0), names.length]);
    assert.deepEqual(r.store.all("select json_extract(data, '$.before') was from events where type = 'finding.raised' order by seq").map((e) => e.was), r.found().map((f) => f.before), "how each finding ended can be read beside it");
    const parts = send!.split("[finding ").slice(1);
    assert.deepEqual(parts.filter((p) => p.includes("code from before")).map((p) => p.split("\n")[1]), names.filter((n) => PROOFS[n][1] === "passes"));
    assert.equal(send!.split(PASSED).length, 3);
  });

  test("only a proof that fails is run again. One that was tried is not run there again when it is filed, and each try is", async (t) => {
    const PASSES = tests("assert.equal(a.sum(2, 0), 2);"), r = rig(t, ["tries", "passes", "minor", "none"], async (who) => {
      if (who === "tries") {
        assert.match(await r.reviews.tryProof("s/a#1:tries", BROKE, go), /^It fails on this change[^\n]* On the code from before this change the proof passed, in one run, [^\n]*Unless that was chance[^\n]* or because it was meant to\.\n/);
        assert.match(await r.reviews.tryProof("s/a#1:tries", PASSES, go), /^It passes on this change, so it proves nothing\.\n/);
        assert.match(await r.reviews.tryProof("s/a#1:tries", WAS_THERE, go), /cannot be told: on the code from before it fails too \(Assert[^\n]*a third of it is gone\)\. So does a proof of anything new or left out, [^\n]*file a real finding all the same\.\n/);
        assert.equal(r.runs.filter((x) => x.includes("try-")).length, 6);
      }
      return who === "none" ? raised(null) : raised(who === "passes" ? PASSES : BROKE, who === "minor" ? { severity: "minor" } : {});
    });
    await r.review();
    assert.deepEqual(r.found().map((f) => [f.reviewer, f.state, f.before]), [["tries", "proven", "passes"], ["passes", "false", null], ["minor", "minor", null], ["none", "unproven", null]]);
    assert.deepEqual([r.runs.length, r.events().map((e) => e.found)], [8, ["passes", "fails"]], "one more for each of the two that are filed");
    const again = new Reviews(r.engine, r.repo, r.checks, {}, () => () => {});
    assert.match(await again.tryProof("s/a#2:tries", BROKE, go), /proof passed, in one run/);
    assert.deepEqual([r.runs.length, r.events().length], [11, 3], "a pass by luck is not given out a second time as if it had been seen twice");
  });

  test("a proof that fails on the change only now and then says nothing of the change, and one that did so once is not told as more when it is filed", async (t) => {
    const r = rig(t, ["one"], () => raised(BROKE)), real = r.checks.once.bind(r.checks);
    // The machine is busy for the first run alone, and a wait in the proof runs out. Vitest's helpers say no more than the error they waited on.
    let n = 0;
    r.checks.once = (async (...args: Parameters<typeof real>) => (r.runs.push("x"), { passed: ++n > 1, out: "Error: not yet", on: "here" })) as typeof real;
    assert.match(await r.reviews.tryProof("s/a#1:one", BROKE, go), /cannot be told: it failed on this change once and then passed, so it may fail by chance\.\n/);
    assert.equal(n, 3);
    r.checks.once = real;
    assert.match(await r.reviews.tryProof("s/a#1:one", BROKE, go), /proof passed, in one run/);
    assert.equal((await r.review()).send!.includes(PASSED), false);
    assert.deepEqual([r.found().map((f) => [f.state, f.before]), r.events().map((e) => e.found)], [[["proven", "unclear"]], ["unclear", "passes"]]);
  });

  test("its builder, a second reader and its own reviewer are told that it passed there, and a fix is judged by the proof on the change alone", async (t) => {
    const told: string[] = [], r = rig(t, ["first", "other"], (who, prompt) => (told.push(prompt), who.startsWith("judge") ? { ok: false, why: "a.js:3" } : told.length > 2 ? { settled: [], findings: [] } : who === "first" ? raised(BROKE) : { findings: [] }));
    assert.ok((await r.review()).send!.includes(PASSED));
    const { id } = r.store.one("select id from findings")!, tools = new AgentTools(r.engine, Buffer.from("k"), () => []);
    r.store.run("update tasks set state = 'running', attempt = 1 where id = 's/a'");
    const read = ((await tools.handle("s/a#1", { id: 1, method: "tools/call", params: { name: "read_finding", arguments: { id } } })) as any).result.content[0].text;
    assert.equal(read.split(PASSED).length, 2), assert.ok(read.endsWith(PASSED));
    r.store.run("update findings set answer = 'it was meant to'");
    assert.match((await r.review()).stuck!, /its proof still fails; a second reviewer agrees: a\.js:3/, "what it did there settles nothing by itself");
    assert.deepEqual([told.length, told.slice(2).every((p) => p.includes(PASSED)), r.events().length], [4, true, 1], "a proof that is run again after a fix is not run on the code from before again");
  });

  test("whatever goes wrong there, a review ends as it does without it", async (t) => {
    const broken: Record<string, () => object> = { full: () => ({ passed: null, out: "", noRoom: true }), late: () => ({ passed: false, out: "Error: Test timed out in 5000ms." }), none: () => ({ passed: true, out: "      Tests  3 skipped (3)" }), new: () => ({ passed: false, out: " FAIL  proof.test.js [ proof.test.js ]\nError: Cannot find module './new.js'\n\n Test Files  1 failed (1)\n      Tests  no tests" }), disk: () => { throw new Error("the disk is full"); } };
    const r = rig(t, Object.keys(broken), (who) => raised(tests(`assert.equal(a.sum(1, 2), 3, "${who}");`))), seen = new Set<string>(), real = r.checks.once.bind(r.checks);
    r.checks.once = (async (...args: Parameters<typeof real>) => (seen.has(args[0]) ? broken[args[0].split("-").at(-2)!]() : (seen.add(args[0]), real(...args)))) as typeof real;
    await r.review();
    assert.deepEqual(r.found().map((f) => [f.reviewer, f.state, f.before]), Object.keys(broken).map((who) => [who, "proven", who === "new" ? "fails" : "unclear"]));
    assert.deepEqual(r.events().map((e) => e.why).sort(), ["Error: Cannot find module './new.js'", "it could not be run again", "on the code from before, every test in it was skipped", "on the code from before, it did not finish", "on the code from before, it only ran out of time, as it may on a busy machine"]);
    assert.deepEqual(r.events().flatMap((e) => e.error ?? []), ["the disk is full"]);
    assert.match(await r.reviews.tryProof("s/a#1:new", tests("assert.equal(a.sum(1, 1), 3);"), go, git(r.repo.project.repo, "rev-parse", "main")), /^It fails on this change[^\n]*cannot be told: it could not be run again\.\n/, "a first commit has nothing before it");
    // One that only ran out of time on the change is not run again, since a busy machine brings that about too.
    let n = 0;
    r.checks.once = (async () => (n += 1, broken.late())) as unknown as typeof real;
    assert.match(await r.reviews.tryProof("s/a#1:slow", BROKE, go), /cannot be told: on this change, it only ran out of time/), assert.equal(n, 1);
    // A review that is stopped keeps nothing of a run it cut short, so the next one makes it.
    const stop = new AbortController(), had = r.events().length;
    seen.clear(), broken.cut = () => (stop.abort(), { passed: null, out: "" });
    r.checks.once = (async (...args: Parameters<typeof real>) => (seen.has(args[0]) ? broken.cut() : (seen.add(args[0]), real(...args)))) as typeof real;
    await r.reviews.tryProof("s/a#1:cut", BROKE, stop.signal);
    assert.equal(r.events().length, had);
  });

  test("with the rule on a builder reads what it read without it, and one line more", async (t) => {
    const say = (): object => raised(BROKE), on = rig(t, ["one"], say), not = rig(t, ["one"], say, {}), off = rig(t, ["one"], say);
    off.store.set("planning.off.before", "owner");
    const [sent, plain, same] = await Promise.all([on, not, off].map(async (r) => (await r.review()).send!));
    assert.equal(sent, `${plain}\n${PASSED}`);
    assert.equal(same, plain);
    assert.deepEqual([not, off].map((r) => [r.runs.length, r.events().length, r.found()[0].before]), [[1, 0, null], [1, 0, null]]);
  });

  test("a proof of several commands is taken as a whole, and only those that failed on the change run again", async (t) => {
    const two = (one: string, other: string): Proof => ({ command: "node one.test.js two.test.js ok.test.js", files: [...tests(one, "one.test.js").files, ...tests(other, "two.test.js").files, ...tests("", "ok.test.js").files] });
    const broke = "assert.equal(a.sum(1, 2), 3);", was = "assert.equal(a.half(4), 2);";
    const r = rig(t, ["both", "mixed"], (who) => raised(two(broke, who === "both" ? broke : was)), { ...ON, tests: [{ under: "", run: "node REST" }] });
    await r.review();
    assert.deepEqual(r.found().map((f) => [f.reviewer, f.before]), [["both", "passes"], ["mixed", "fails"]], "where one part of it fails there too, it does not pass there");
    assert.deepEqual([r.runs.length, r.runs.filter((x) => x.includes("ok.test.js")).length], [12, 2]);
  });

  test("all runs of a proof are made on the same machine, or the later ones are not made", async (t) => {
    const r = rig(t, ["one"], () => raised(BROKE)), on: string[] = [];
    const place = (name: string, takes = (): boolean => true): Place => ({ name, enter: async () => () => {}, takes, setUp: async () => null, run: async (_command, _path, sha) => (on.push(`${name} ${sha === change}`), { code: sha === change ? 1 : 0, out: "Error: no", stdout: "", ms: 1, stopped: false }) });
    // The one that would be asked first takes a command only once another has run.
    const checks = new Checks(r.store, r.repo, NO_JUDGE, async () => () => {}, [place("mac", () => on.length > 0), place("old")]), there = { sha: change, files: [] };
    assert.deepEqual([(await checks.once("/x", "node x", go, { ...there, on: "old" })).on, (await checks.once("/x", "node x", go, there)).on], ["old", "mac"]);
    const gone = await checks.once("/x", "node x", go, { ...there, on: "away" });
    assert.deepEqual([gone.passed, gone.noRoom, gone.out], [null, true, "away does not answer"]);
    on.length = 0, await new Reviews(r.engine, r.repo, checks, {}, () => () => {}).tryProof("s/a#1:one", BROKE, go);
    assert.deepEqual(on, ["old true", "old false", "old true"]);
  });
});
