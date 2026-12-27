import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { Bites, bitten, ofTests } from "../src/bites.ts";
import type { Checks, Once } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { SAME } from "../src/marks.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const never = new AbortController().signal, HEAD = "\n\n# From the planner\n\n";
const PASSES: Once = { passed: true, out: " Test Files  1 passed (1)\n      Tests  2 passed (2)\n", ms: 2000 };
const fails = (file: string): Once => ({ passed: false, out: ` FAIL  ${file} > adds\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n`, ms: 1000 });
/** What Vitest prints of a file whose import is not there. It counts no test at all. */
const UNLOADED: Once = { passed: false, out: " FAIL  tests/new.test.js [ tests/new.test.js ]\nError: Failed to resolve import \"../src/new.js\"\n Test Files  1 failed (1)\n      Tests  no tests\n", ms: 500 };

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (repo: string, files: Readonly<Record<string, string | null>>): void => Object.entries(files).forEach(([path, text]) => (text === null ? rmSync(join(repo, path)) : (mkdirSync(dirname(join(repo, path)), { recursive: true }), writeFileSync(join(repo, path), text))));

type Files = Readonly<Record<string, string | null>>;
type Tree = Readonly<Record<string, string>>;
const BASE: Tree = { "api/src/a.js": "old", "api/tests/a.test.js": "old test", "api/tests/gone.test.js": "goes", "api/tests/helpers/h.js": "old helper", "docs/x.md": "words" };

/** One repo with a base, made once and copied for each test. */
let made = "";
before(() => {
  made = realpathSync(mkdtempSync(join(tmpdir(), "bites-base-")));
  mkdirSync(join(made, "repo")), git(join(made, "repo"), "init", "-q", "-b", "main");
  put(join(made, "repo"), BASE);
  git(join(made, "repo"), "add", "."), git(join(made, "repo"), "commit", "-qm", "base"), git(join(made, "repo"), "update-ref", "refs/harness/base/s--a", "HEAD");
});
after(() => rmSync(made, { recursive: true, force: true, maxRetries: 3 }));

type Seen = Readonly<{ command: string; files: Readonly<Record<string, string>>; there: unknown; wait: unknown; most: unknown }>;
const LOOKED = [...Object.keys(BASE), "api/src/new.js", "api/tests/new.test.js"].filter((f) => f.startsWith("api/"));

/** The parts of Repo that are used here, without Git, for the tests that are not about it. */
function noGit() {
  const trees = new Map<string, Tree>([["base", BASE]]), open = new Set<string>();
  const change = (files: Files): { sha: string; changed: { path: string; added: number; removed: number }[] } => {
    const was = trees.get(at.base)!, sha = `change-${trees.size}`, some = Object.entries(files).filter(([path, text]) => was[path] !== (text ?? undefined));
    trees.set(sha, Object.fromEntries(Object.entries({ ...was, ...files }).filter((e): e is [string, string] => e[1] !== null)));
    const lines = (text: string | null | undefined): number => (text ? text.split("\n").length : 0);
    return { sha, changed: some.map(([path, text]) => ({ path, added: lines(text), removed: lines(was[path]) })) };
  };
  const at = { base: "base", change, left: () => [...open], rebase: (files: Tree): void => { const { sha } = change(files); at.base = sha; },
    repo: { list: async (sha: string) => Object.keys(trees.get(sha)!), at: async (name: string) => (open.add(name), name), bring: async () => "head", drop: async (name: string) => void open.delete(name),
      drawn: async (_: string, sha: string, shows: (path: string) => boolean) => JSON.stringify(Object.entries(trees.get(sha)!).filter(([path, text]) => shows(path) && trees.get(at.base)![path] !== text)) } as unknown as Repo };
  return at;
}

function rig(t: TestContext, says: (file: string, n: number) => Once, more: Readonly<{ on?: boolean; brief?: string; kind?: string; git?: boolean }> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bites-"))), repo = join(dir, "repo"), clock = { now: 1_000_000 }, plain = more.git ? null : noGit();
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  if (more.git) cpSync(join(made, "repo"), repo, { recursive: true });
  else mkdirSync(repo);
  const base = more.git ? git(repo, "rev-parse", "HEAD") : "";
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "p", repo: "repo", work: "work", allowChecks: ["npm"], tests: [{ under: "api/", run: "npm test REST" }], planning: { bites: more.on ?? true } }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => clock.now), engine = new Engine(store, project.rules), seen: Seen[] = [];
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: more.brief ?? "Do a.", deps: [], files: ["**"], checks: ["npm test"], kind: more.kind }]);
  const text = (path: string, f: string): string => (existsSync(join(path, f)) ? readFileSync(join(path, f), "utf8") : "none");
  const checks = { once: async (path: string, command: string, _s: unknown, there: any, _l: unknown, wait: unknown, most: unknown): Promise<Once> => {
    if (more.git) assert.equal(git(path, "status", "--porcelain"), "", "a second machine gets a commit that holds the same"), assert.equal(git(path, "rev-parse", "HEAD"), there.sha);
    const files = more.git ? Object.fromEntries(LOOKED.map((f) => [f, text(path, f)])) : {};
    seen.push({ command, files, there, wait, most }), clock.now += 3000;
    return says(command.split(" ").at(-1)!, seen.length);
  } } as unknown as Checks;
  const bites = new Bites(engine, project, plain?.repo ?? new Repo(project), checks), trees = join(dir, "work/trees.noindex");
  const committed = (files: Files): ReturnType<ReturnType<typeof noGit>["change"]> => {
    git(repo, "checkout", "-q", "--detach", base), put(repo, files), git(repo, "add", "-A"), git(repo, "commit", "-qm", "change");
    const sha = git(repo, "rev-parse", "HEAD");
    return { sha, changed: git(repo, "diff", "--numstat", "--no-renames", base, sha).split("\n").map((l) => l.split("\t")).map(([added, removed, path]) => ({ path, added: Number(added), removed: Number(removed) })) };
  };
  return { store, engine, seen, clock,
    /** Makes a change of these files on the base, and gives what its builder is told. */
    change: (files: Files, signal = never): Promise<string | null> => bites.objection({ task: "s/a", attempt: "s/a#1", base: plain?.base ?? base, ...(plain?.change ?? committed)(files) }, signal),
    /** The task begins anew on a main that has moved. */
    rebase: (files: Tree): void => plain!.rebase(files),
    ended: (): any[] => store.all("select data from events where type = 'bites.ended' order by seq").map((e) => JSON.parse(e.data)),
    told: (): string[] => store.all("select data from effects where kind = 'chat'").map((e) => JSON.parse(e.data).text),
    left: (): string[] => plain?.left() ?? (existsSync(trees) ? readdirSync(trees) : []) };
}
const CODE = { "api/src/a.js": "new" }, BOTH = { ...CODE, "api/tests/a.test.js": "new test" };

test("the new and changed tests run on the code without the change, with all that belongs to tests, and work whose tests all pass there goes back", async (t) => {
  const r = rig(t, () => PASSES, { git: true });
  const told = await r.change({ ...BOTH, "api/src/new.js": "new", "api/tests/new.test.js": "one\ntwo", "api/tests/helpers/h.js": "new helper", "api/tests/gone.test.js": null });
  assert.match(told!, /^Your tests prove nothing yet[^]*- api\/tests\/a\.test\.js\n- api\/tests\/new\.test\.js\n[^]*ask_lead/);
  assert.deepEqual(r.seen.map((s) => s.command), ["npm test tests/new.test.js", "npm test tests/a.test.js"], "only these files, each by itself, the new one first");
  assert.deepEqual(r.seen[0].files, { "api/src/a.js": "old", "api/src/new.js": "none", "api/tests/a.test.js": "new test", "api/tests/new.test.js": "one\ntwo", "api/tests/gone.test.js": "none", "api/tests/helpers/h.js": "new helper" });
  assert.deepEqual([r.seen[0].wait, r.seen[0].most, r.seen[1].most], [undefined, 300_000, 298_000], "it may not run for long");
  assert.deepEqual([r.left(), r.store.all("select 1 from results")], [[], []], "no copy is left, and nothing that a landing could use");
  const [{ verdict, runs, ran, ms }] = r.ended();
  assert.deepEqual([verdict, runs, ran, ms], ["back", 2, 4000, 6000]);
});

test("one test that fails without the change is enough, also one that cannot load there, and the same tests are not run again", async (t) => {
  const r = rig(t, (file) => (file.includes("new") ? UNLOADED : PASSES), { git: true }), files = { ...BOTH, "api/src/new.js": "x", "api/tests/new.test.js": "y" };
  assert.equal(await r.change(files), null);
  assert.deepEqual([r.seen.length, r.ended()[0].verdict], [1, "fails"]);
  assert.equal(await r.change({ ...files, "api/src/a.js": "newer" }), null);
  assert.deepEqual([r.seen.length, r.ended().length], [1, 1], "only the code changed since");
  const old = rig(t, (file) => fails(file));
  assert.equal(await old.change(BOTH), null);
  assert.match(old.ended()[0].why, /FAIL tests\/a\.test\.js > adds/);
});

test("nothing is held for ever: after two times it goes on, and the orchestrator hears of it once", async (t) => {
  const r = rig(t, () => PASSES);
  assert.notEqual(await r.change(BOTH), null);
  assert.notEqual(await r.change(BOTH), null);
  assert.equal(r.seen.length, 1, "the same tests say the same without a run");
  assert.equal(await r.change(BOTH), null);
  assert.equal(await r.change({ ...CODE, "api/tests/a.test.js": "another try" }), null, "other tests that prove nothing are no new reason");
  assert.deepEqual(r.ended().map((e) => e.verdict), ["back", "back", "let-through", "let-through"]);
  assert.equal(r.told().length, 1);
  assert.match(r.told()[0], /No new test of s\/a is known to fail without its change[^]*sent back for that 2 times and goes on now[^]*every one of them passes[^]*- api\/tests\/a\.test\.js[^]*not [Tt]he owner's/);
  const figures: any = bitten(r.store, 7);
  assert.deepEqual([figures.tasks_tried, figures.tasks_sent_back, figures.times_sent_back, figures.let_through, figures.test_runs, figures.middle_seconds_added_to_a_task], [1, 1, 2, 1, 2, 6]);
});

test("a task that was sent back cannot go on unseen: with its tests taken out, or one that cannot be run beside them, the orchestrator hears of it once", async (t) => {
  for (const [files, verdict, why] of [[CODE, "exempt", /no new or changed test/], [{ ...BOTH, "hooks/x.test.sh": "x" }, "unproven", /such as hooks\/x\.test\.sh/]] as const) {
    const r = rig(t, () => PASSES);
    assert.equal(await r.change(files), null);
    assert.deepEqual(r.told(), [], "nothing is said of work that was never sent back");
    assert.notEqual(await r.change(BOTH), null);
    assert.equal(await r.change(files), null), assert.equal(await r.change(files), null);
    assert.deepEqual(r.ended().map((e) => e.verdict), [verdict, "back", verdict, verdict]);
    assert.equal(r.told().length, 1);
    assert.match(r.told()[0], /sent back for that once and goes on now/), assert.match(r.told()[0], why);
  }
});

test("that tests pass is said of one base alone, and nothing runs on a clock that can stand still no longer", async (t) => {
  let there = PASSES;
  const r = rig(t, (file) => (there === PASSES ? PASSES : fails(file)));
  assert.notEqual(await r.change(BOTH), null);
  there = UNLOADED, r.rebase({ "docs/x.md": "main moved" });
  assert.equal(await r.change(BOTH), null);
  assert.deepEqual([r.seen.length, r.ended().map((e) => e.verdict)], [2, ["back", "fails"]]);
  const late = rig(t, () => PASSES);
  late.engine.clocks.set("s/a#1", { hold: () => () => {}, spent: true } as never);
  assert.equal(await late.change(BOTH), null);
  assert.deepEqual([late.seen.length, late.ended()[0].verdict, late.ended()[0].why], [0, "unproven", "its checks waited too long for room already"]);
});

test("what cannot be told goes on: a run that did not end, a broken setup, a starved machine, no test in it, an error and too long a run", async (t) => {
  const starved = "Error: [vitest-worker]: Timeout calling \"fetch\"\n Test Files  1 passed (1)\n      Tests  2 passed (2)\n     Errors  1 error\n";
  const cases: [Once | Error, RegExp][] = [
    [{ passed: null, out: "" }, /did not finish/], [{ passed: false, out: "failed to load config from vitest.config.js" }, /named no test/], [{ passed: false, out: " FAIL  tests/a.test.js > waits\nError: Test timed out in 5000ms.\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n" }, /ran out of time/],
    [{ passed: true, out: "ℹ tests 2\nℹ pass 0\nℹ fail 0\nℹ cancelled 0\nℹ skipped 2\n" }, /no test that passed/], [{ passed: false, out: starved }, /named no test/],
    [{ passed: true, out: " Test Files  1 skipped (1)\n      Tests  2 skipped (2)\n" }, /skipped/], [new Error("no room on the disk"), /no room on the disk/]];
  for (const [once, why] of cases) {
    const r = rig(t, () => { if (once instanceof Error) throw once; return once; });
    assert.equal(await r.change(BOTH), null);
    assert.deepEqual([r.ended()[0].verdict, why.test(r.ended()[0].why), r.left(), r.told()], ["unproven", true, [], []], r.ended()[0].why);
    await r.change(BOTH);
    assert.equal(r.seen.length, 2, "it is run again the next time");
  }
  const slow = rig(t, () => ({ ...PASSES, ms: 300_000 }));
  assert.equal(await slow.change({ ...BOTH, "api/tests/new.test.js": "y" }), null);
  assert.deepEqual([slow.seen.length, slow.ended()[0].verdict], [1, "unproven"]);
  const stop = new AbortController(), stopped = rig(t, () => (stop.abort(new Error("stopped")), { passed: null, out: "" }));
  await assert.rejects(stopped.change(BOTH, stop.signal), /stopped/);
  assert.deepEqual([stopped.ended(), stopped.left()], [[], []]);
});

test("only the plan and the changed files free a task from it", async (t) => {
  const same = `${HEAD}${SAME} it only moves a function`, untested = `${HEAD}Why no check here runs a test: it only moves a word`;
  /** Why it was free, "off" when nothing was looked at, or null when it was sent back. */
  const free = async (files: Readonly<Record<string, string | null>>, more: Parameters<typeof rig>[2] = {}, ready = (_: ReturnType<typeof rig>): void => {}): Promise<string | null> => {
    const r = rig(t, () => PASSES, more);
    ready(r);
    const told = await r.change(files);
    assert.equal(r.seen.length > 0, told !== null);
    return told === null ? (r.ended()[0]?.why ?? "off") : null;
  };
  assert.match((await free(BOTH, { brief: `Do a.${same}` }))!, /meant to change nothing/);
  assert.match((await free(BOTH, { brief: `Do a.${untested}` }))!, /no test can show it/);
  assert.match((await free({ "api/tests/a.test.js": "more", "docs/x.md": "more" }))!, /changes no code/);
  assert.match((await free({ "api/src/a.js": null, "docs/x.md": "gone", "api/tests/a.test.js": "less" }))!, /only takes code away/);
  assert.equal(await free({ "api/src/a.js": "", "api/tests/a.test.js": "less" }), null, "a line that goes may be the whole of a repair, so a file has to go");
  const GONE = { "docs/old.js": null, "api/tests/a.test.js": "less" }, old = (r: ReturnType<typeof rig>): void => r.rebase({ "docs/old.js": "a\nb", "api/src/b.js": "one\ntwo" });
  assert.match((await free({ ...GONE, "api/src/b.js": "" }, {}, old))!, /only takes code away/);
  for (const more of [{ "api/src/b.js": "one\ntwo\nthree" }, { "api/src/new.js": "new" }, { "api/src/new.wasm": "" }]) assert.equal(await free({ ...GONE, ...more }, {}, old), null, `one that also adds something is not free: ${Object.keys(more)[0]}`);
  assert.match((await free({ ...CODE, "api/tests/gone.test.js": null }))!, /no new or changed test/);
  assert.match((await free({ ...CODE, "api/tests/a.test.js": "" }))!, /no new or changed test/, "a test that only lost lines");
  assert.match((await free(BOTH, { kind: "pull" }))!, /finished elsewhere/);
  assert.match((await free(BOTH, {}, (r) => r.store.set("taken.s/a", "tree")))!, /finished elsewhere/);
  assert.equal(await free(BOTH, { on: false }), "off");
  assert.equal(await free(BOTH, {}, (r) => r.store.set("planning.off.bites", "owner")), "off");
  assert.equal(await free(BOTH, { brief: `Do a. ${SAME} so says the task itself` }), null, "words in the brief itself are no mark");
  assert.equal(await free(BOTH, { brief: `Do a.${untested}` }, (r) => r.store.event("planning.made", "s/a", { rules: [], by: "s/b" })), null, "nor is what another builder said when it proposed the task");
  assert.match((await free(BOTH, { brief: `Do a.${untested}` }, (r) => (r.store.event("planning.made", "s/a", { rules: [], by: "s/b" }), r.store.event("planning.untested", "s/a", { by: "orchestrator" }))))!, /no test can show it/, "until the orchestrator says so too");
});

test("work is not sent back while one of its tests was not run, and one that fails is still found", async (t) => {
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`api/tests/n${i}.test.js`, "x"]));
  for (const [files, runs, why] of [[many, 8, /8 pass without the change, and 1 more/], [{ ...BOTH, "web/x.test.js": "x" }, 1, /such as web\/x\.test\.js/], [{ ...BOTH, "hooks/x.test.sh": "x" }, 1, /such as hooks\/x\.test\.sh/], [{ "web/x.test.js": "x" }, 0, /does not say how to run web\/x/]] as const) {
    const r = rig(t, () => PASSES);
    assert.equal(await r.change({ ...CODE, ...files }), null);
    assert.deepEqual([r.seen.length, r.ended()[0].verdict, why.test(r.ended()[0].why)], [runs, "unproven", true], r.ended()[0].why);
  }
  const bad = rig(t, (file) => fails(file));
  await bad.change({ ...CODE, ...many }), assert.deepEqual([bad.seen.length, bad.ended()[0].verdict], [1, "fails"]);
});

test("the time of a task's own checks stands still meanwhile, and goes on however this ends", async (t) => {
  for (const says of [() => PASSES, () => { throw new Error("x"); }]) {
    const said: string[] = [], r = rig(t, () => (said.push("run"), says()));
    r.engine.clocks.set("s/a#1", { hold: () => (said.push("hold"), () => void said.push("go on")) } as never);
    await r.change(BOTH);
    assert.deepEqual(said, ["hold", "run", "go on"]);
  }
});

test("what belongs to the tests is told from code whose name only sounds like it", () => {
  for (const path of ["api/tests/a.test.js", "api/tests/helpers/h.js", "frontend/src/lib/__tests__/x.spec.ts", "frontend/src/__tests__/__snapshots__/a.test.js.snap", "api/vitest.pure.config.js", "pipeline/tests/fixtures/a.json"]) assert.equal(ofTests(path), true, path);
  for (const path of ["api/src/lib/ab-test.js", "api/src/lib/run-test-job.js", "api/src/latest.js", "frontend/src/views/SpeedTest.vue", "api/src/routes/test.js", "frontend/vite.config.js"]) assert.equal(ofTests(path), false, path);
});

test("a whole service: a builder whose test passes without its change is sent back once, at no cost to its turns, and lands with a better one", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bites-service-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  mkdirSync(join(dir, "home")), git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  const repo = join(dir, "repo"), says = (what: string): string => `import { test } from "node:test";\nimport { a } from "./a.mjs";\ntest("a", () => { if (${what}) throw new Error("bad"); });\n`;
  put(repo, { "a.mjs": "export const a = 1;\n" }), git(repo, "add", "."), git(repo, "commit", "--quiet", "-m", "x"), git(repo, "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node --test"], tests: [{ under: "", run: "node --test FILE" }], planning: { bites: true }, rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const prompts: string[] = [];
  const claude = { steer: async () => true, run: async (call: { mode: string; cwd: string; prompt: string }) => {
    if (call.mode === "build") prompts.push(call.prompt), put(call.cwd, { "a.mjs": "export const a = 2;\n", "a.test.mjs": says(prompts.length === 1 ? "a < 1" : "a !== 2") });
    return { ok: true, tokens: 1, turns: 1, text: "made" };
  } };
  const service = await start(join(dir, "harness.json"), { workers: { claude } }), { store } = service.engine;
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  service.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.mjs", "a.test.mjs"], checks: ["node --test a.test.mjs"] }]);
  for (let i = 0; i < 400 && store.one("select state from cars")?.state !== "landed"; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.one("select state from cars")?.state, "landed");
  assert.match(prompts[0], /run once on the code without it/);
  assert.match(prompts[1], /Your tests prove nothing yet[^]*- a\.test\.mjs/);
  assert.deepEqual([prompts.length, store.all("select json_extract(data, '$.verdict') v from events where type = 'bites.ended' order by seq").map((e) => e.v)], [2, ["back", "fails"]]);
  assert.equal(store.one("select json_extract(data, '$.why') why from events where type = 'turn.free'")!.why, "its tests passed without its change");
});
