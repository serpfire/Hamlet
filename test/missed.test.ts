import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import type { Checks, Once } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { checkBrief, checkFlags, learned, markCheck, Missed, tell } from "../src/missed.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const never = new AbortController().signal, TEST = "api/tests/sum.test.js";
const PASSES: Once = { passed: true, out: " Test Files  1 passed (1)\n      Tests  1 passed (1)\n", ms: 10 };
const FAILS: Once = { passed: false, out: " FAIL  tests/sum.test.js > adds each day once\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n", ms: 10 };
const UNLOADED: Once = { passed: false, out: " FAIL  tests/sum.test.js [ tests/sum.test.js ]\nError: Failed to resolve import \"../src/new.js\"\n Test Files  1 failed (1)\n      Tests  no tests\n", ms: 10 };
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (repo: string, files: Readonly<Record<string, string>>): void => Object.entries(files).forEach(([path, text]) => (mkdirSync(dirname(join(repo, path)), { recursive: true }), writeFileSync(join(repo, path), text)));
const commit = (repo: string, message: string, files: Readonly<Record<string, string>>): string => (put(repo, files), git(repo, "add", "-A"), git(repo, "commit", "-qm", message), git(repo, "rev-parse", "HEAD"));

/** Old code nobody of Hamlet wrote, then the change that brought the bug, then other work. */
const WRONG = "bug 1\nbug 2\nbug 3\nbug 4\n", REPAIR = { "api/src/sum.js": "old 1\nold 2\ngood 1\ngood 2\ngood 3\ngood 4\n", [TEST]: "a test" };
let made = "", brought = "";
before(() => {
  made = realpathSync(mkdtempSync(join(tmpdir(), "missed-base-"))), git(made, "init", "-q", "-b", "main");
  commit(made, "By hand", { "api/src/sum.js": "old 1\nold 2\n" });
  brought = commit(made, "Totals for a month\n\nTask: month/totals", { "api/src/sum.js": `old 1\nold 2\n${WRONG}` });
  commit(made, "Another page\n\nTask: other/page", { "api/src/other.js": "other\n" });
});
after(() => rmSync(made, { recursive: true, force: true, maxRetries: 3 }));

/** The parts of Repo that are used here, without Git, for the tests that are not about it. The change is the repair above. */
function noGit(root: string): Repo {
  const gone = WRONG.trim().split("\n"), sha = "b".repeat(40);
  const folder = async (name: string, at: string): Promise<string> => { const path = join(root, name); put(path, { "api/src/sum.js": at === "repair" ? "good" : "bug", [TEST]: "a test" }); return path; };
  return { git: async (_: string, what: string) => (what === "blame" ? gone.map((l, i) => `${sha} ${i + 3} ${i + 3} 1\nauthor t\n\t${l}`).join("\n") : `diff --git a/api/src/sum.js b/api/src/sum.js\n--- a/api/src/sum.js\n+++ b/api/src/sum.js\n@@ -3,4 +3,4 @@\n${gone.map((l) => `-${l}`).join("\n")}\n+good\n`),
    commitOf: async () => ({ sha, at: 0, words: "Totals for a month\n\nTask: month/totals\n" }), list: async () => [TEST], at: folder, bring: async () => "head", drop: async (path: string) => rmSync(path, { recursive: true }) } as unknown as Repo;
}

/** `says` answers a run by whether the bug's lines are there. */
function rig(t: TestContext, { says = (wrong) => (wrong ? FAILS : PASSES), brief = "THE FAULT. The total counts a day twice.", most = 5, tasks = ["a"], real = false }: { real?: boolean;  says?: (wrong: boolean) => Once; brief?: string; most?: number; tasks?: string[] } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "missed-"))), repo = join(dir, "repo"), clock = { now: 1_000_000 }, ran: string[] = [];
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  if (real) cpSync(made, repo, { recursive: true });
  else mkdirSync(repo);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "p", repo: "repo", work: "work", allowChecks: ["npm"], tests: [{ under: "api/", run: "npm test REST" }], planning: { missed: most } }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => clock.now), engine = new Engine(store, project.rules), base = real ? git(repo, "rev-parse", "HEAD") : "base";
  engine.createSwarm("s", "g", tasks.map((key) => ({ key, title: "Totals add up", brief, deps: [], files: [`${key}/**`], checks: ["npm test"] })));
  const checks = { once: async (path: string, command: string): Promise<Once> => {
    const wrong = readFileSync(join(path, "api/src/sum.js"), "utf8").includes("bug");
    assert.ok(existsSync(join(path, TEST)), "the test comes along");
    return ran.push(`${command} ${wrong ? "then" : "now"}`), says(wrong);
  } } as unknown as Checks;
  const trees = join(dir, "work/trees.noindex"), missed = new Missed(engine, project, real ? new Repo(project) : noGit(trees), checks);
  const work = (files: Readonly<Record<string, string>> = REPAIR, task = "s/a") => { if (real) git(repo, "checkout", "-q", "--detach", base); const sha = real ? commit(repo, "repair", files) : "repair"; return { task, attempt: `${task}#1`, base, sha, changed: Object.keys(files).map((path) => ({ path })) }; };
  return { store, engine, clock, missed, ran, work, ended: (task = "s/a"): any => { const e = store.one("select data from events where type = 'missed.ended' and ref = ?", task); return e && JSON.parse(e.data); },
    lead: (): string[] => store.all("select data from effects where kind = 'chat'").map((e) => JSON.parse(e.data).text), left: (): string[] => (existsSync(trees) ? readdirSync(trees) : []) };
}
const SAID = { file: TEST, claim: "Each day counts once.", passed: "Its test had one day.", kind: "another-way", question: "Does the total stay when a day comes twice?" };

test("a repair is traced to the change that brought the bug, and its test is run on that change and on the repair", async (t) => {
  const r = rig(t, { real: true }), work = r.work(), asked = await r.missed.ask(work);
  assert.ok(asked!.includes(`"Totals for a month" (commit ${brought.slice(0, 12)}, task month/totals)`), asked!);
  assert.equal(await r.missed.ask(work), null, "once a task");
  r.store.event("worker.turn", "s/a#1", { tokens: 900, fresh: 90, ms: 60_000 }), r.store.event("worker.turn", "s/a#1", { tokens: 5, ms: 5 });
  tell(r.store, "s/a", SAID);
  assert.equal(await r.missed.prove(work, never), null);
  assert.deepEqual(r.ran, ["npm test tests/sum.test.js then", "npm test tests/sum.test.js now"]);
  assert.deepEqual([r.ended().verdict, r.ended().by, r.ended().from, r.ended().kind, r.left()], ["proven", brought, "month/totals", "another-way", []]);
  await r.missed.prove(work, never);
  assert.equal(r.ran.length, 2, "it is settled");
  assert.throws(() => tell(r.store, "s/a", SAID), /settled/);
  const got: any = learned(r.store, 7);
  assert.deepEqual([got.asked, got.proven, got.questions[0].times, got.questions[0].bugs[0].brought_by], [1, 1, 1, "month/totals"]);
  assert.deepEqual(got.cost, { turns: 1, tokens: 900, new_tokens: 90, builder_minutes: 1, test_minutes: 0 }, "the one turn that came of asking");
});

test("a test that does not show the bug goes back once, and then the repair goes on without one", async (t) => {
  for (const [says, why] of [[() => PASSES, /passes on the change that brought the bug/], [() => FAILS, /fails on your repair too/], [() => UNLOADED, /stops on something that is not there/], [() => ({ passed: null, out: "" }), /did not finish/]] as const) {
    const r = rig(t, { says }), work = r.work();
    await r.missed.ask(work), tell(r.store, "s/a", SAID);
    assert.match((await r.missed.prove(work, never))!, why);
    assert.equal(await r.missed.prove(work, never), null);
    assert.deepEqual([r.ended().verdict, r.left()], ["unproven", []]);
    assert.match(r.ended().because, why);
  }
});

test("a builder that says nothing, or that no test can show it, holds nothing up", async (t) => {
  const r = rig(t), work = r.work();
  await r.missed.ask(work);
  assert.throws(() => tell(r.store, "s/a", { kind: "other" }), /say in why/);
  assert.throws(() => tell(r.store, "s/a", { ...SAID, kind: "toString" }), /kind is one of/);
  tell(r.store, "s/a", { kind: "other", why: "only the live store does this" });
  assert.equal(await r.missed.prove(work, never), null);
  const quiet = rig(t), same = quiet.work();
  await quiet.missed.ask(same);
  assert.equal(await quiet.missed.prove(same, never), null);
  assert.deepEqual([r.ended().verdict, quiet.ended().verdict, r.ran, quiet.ran], ["none", "silent", [], []]);
});

test("work that repairs nothing, or no change of Hamlet's, is not asked", async (t) => {
  const plain = rig(t, { brief: "Show totals by week." }), seen = rig(t, { brief: "Mend the bug.\nFindings 101 and 102." }), r = rig(t, { real: true });
  assert.equal(await plain.missed.ask(plain.work()), null);
  assert.equal(await seen.missed.ask(seen.work()), null, "a review had found it");
  assert.equal(await r.missed.ask(r.work({ "api/src/sum.js": `old 1\nold 2\n${WRONG}more\n` })), null, "it only adds");
  assert.equal(await r.missed.ask(r.work({ "api/src/sum.js": `new\nold 2\nbug 1\nbug 2\n` })), null, "two of its lines are too few");
  assert.equal(await r.missed.ask(r.work({ "api/src/sum.js": `old 1\nold 2\n  bug 1\n  bug 2\n  bug 3\n  bug 4\n` })), null, "moved lines are not replaced");
  assert.throws(() => tell(r.store, "s/a", SAID), /nobody asked/);
  assert.equal(r.store.one("select 1 from events where type like 'missed.%'"), undefined);
});

test("only so many repairs a day are asked", async (t) => {
  const r = rig(t, { most: 1, tasks: ["a", "b"] });
  assert.notEqual(await r.missed.ask(r.work()), null);
  assert.equal(await r.missed.ask(r.work(REPAIR, "s/b")), null);
  r.clock.now += 86_400_000;
  assert.notEqual(await r.missed.ask(r.work(REPAIR, "s/b")), null);
});

test("five proven bugs of one kind reach the orchestrator once, and the check built for them waits for the owner", async (t) => {
  const tasks = ["a", "b", "c", "d", "e", "f"], r = rig(t, { most: 9, tasks });
  for (const key of tasks) {
    const work = r.work(REPAIR, `s/${key}`);
    await r.missed.ask(work), tell(r.store, `s/${key}`, SAID), await r.missed.prove(work, never);
    assert.equal(r.lead().length, key < "e" ? 0 : 1, key);
  }
  assert.match(r.lead()[0], /5 proven[^]*Repaired by s\/a[^]*build_check/);
  assert.throws(() => checkBrief(r.store, "fail-late", "x"), /often enough/);
  assert.match(checkBrief(r.store, "another-way", "Run each list twice."), /^Run each list twice\.[^]*Repaired by s\/e[^]*of the 5 bugs/);
  assert.deepEqual(checkFlags(r.store, "s/a"), []);
  markCheck(r.store, "s/a", "another-way");
  assert.deepEqual(checkFlags(r.store, "s/a").map((f) => [f.part, f.clear]), [["scope", false]]);
});
