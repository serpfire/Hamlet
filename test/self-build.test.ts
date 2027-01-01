// Hamlet builds a change to itself, in a made-up clone and with made-up agents: from the owner's tap to a commit that is ready, and how it ends before that.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { callTool } from "../src/control.ts";
import { RULES } from "../src/engine.ts";
import type { Loop } from "../src/loop.ts";
import { openMeter } from "../src/model-use.ts";
import type { WorkerCall } from "../src/ports.ts";
import { put } from "./queue-rig.ts";
import { git, hangs, HOLDS, MADE, MOST, OUT, printed, rig, SelfBuild, skip, TOP, touches, two, worse } from "./self-build-rig.ts";

describe("a build of Hamlet by Hamlet", { concurrency: 8 }, () => {
test("there is no button without a clone of its own", () => {
  const dir = mkdtempSync(join(TOP, "n-")), loop = { project: { work: dir } } as unknown as Loop;
  mkdirSync(join(dir, "bare")), cpSync(MADE, join(dir, "app"), { recursive: true });
  git(join(dir, "app"), "worktree", "add", "-q", "--detach", join(dir, "second"));
  assert.deepEqual(["bare", "app/src", "second", "app"].map((f) => SelfBuild.of(loop, join(dir, f)) !== null), [false, false, false, true]);
});

test("there is no button where newer code was copied over an old clone, or a build would start from the old code", () => {
  const app = join(mkdtempSync(join(TOP, "n-")), "app"), loop = { project: { work: app } } as unknown as Loop, is = (): boolean => SelfBuild.of(loop, app) !== null;
  cpSync(MADE, app, { recursive: true });
  put(app, "src/self-build.ts", "export const mine = 1;\n"), assert.equal(is(), true, "a clone with edits that are not saved is a clone all the same");
  git(app, "rm", "-q", "--cached", "src/self-build.ts"), git(app, "commit", "-qm", "as it was before"), assert.equal(is(), false);
  assert.match(printed.filter((l) => l.includes(app)).join(), /builds no change to itself here: the code in .* is newer than the last commit/);
  git(app, "add", "-A"), git(app, "commit", "-qm", "x"), assert.equal(is(), true);
  writeFileSync(join(app, ".git/HEAD"), "nothing"), assert.equal(is(), true, "a Git that says nothing is no old clone, and a build says what is wrong with it");
});

test("only the owner's own hand builds, puts in and keeps", async () => {
  const r = rig([]);
  for (const by of ["session:1", "relay:1", "orchestrator"]) {
    assert.throws(() => r.tap("build_here", {}, by), /only [Tt]he owner/);
    await assert.rejects(async () => r.tap("put_in_build", { guards: "yes" }, by), /only [Tt]he owner/);
    assert.throws(() => callTool(r.tools, "keep_change", { change: "change-1" }, by), /only [Tt]he owner/);
  }
  assert.deepEqual([r.stage(), r.uses.list()], [[], []]);
  // Handed out for another way of building, it has no yes to use a model here.
  const other = rig([two]);
  other.store.set("builds.seen", "1"), other.progress.builds.hand(other.id, "owner"), await other.self.minute();
  assert.deepEqual([other.calls, ...other.stage()], [[], "stopped", "it was not handed out with the button that lets it use a model here"]);
  // What another session says of a build is no build of Hamlet's own.
  r.tap("build_here"), r.progress.builds.take();
  r.progress.builds.tell(r.id, r.progress.builds.stages().get(r.id)!.run, "ready", r.head());
  await assert.rejects(r.tap("put_in_build"), /no build of Hamlet's own/);
  assert.deepEqual(await r.page(), { title: "Have two", why: "One is too few" });
  assert.match(((await r.self.page(new URLSearchParams("build=9"))) as any).build.title, /no improvement (9)/);
});

test("every file on that list is there, and a folder holds all that is in it", () => {
  const top = join(import.meta.dirname, ".."), later = ["src/bank/", "src/replay/", "src/part-test.ts"];
  const gone = Object.values(HOLDS).flat().filter((f) => !later.includes(f) && ![f, `public/files/${f}`].some((p) => existsSync(join(top, p))));
  assert.deepEqual(gone, []);
  assert.deepEqual(touches(["src/audit/rules/quality.ts", "src/exec.ts", "src/exec.ts.md", "ui/app.js", "public/files/start.sh", "agents/builder.md", "src/service.ts", "src/main.ts", "src/review.ts", "src/repo.ts", "src/github-relay.ts"]).map((h) => h.file), ["src/audit/rules/quality.ts", "src/exec.ts", "public/files/start.sh", "agents/builder.md", "src/service.ts", "src/main.ts", "src/review.ts", "src/repo.ts", "src/github-relay.ts"]);
  assert.deepEqual(touches(["src/purpose.ts", "src/model-runs.ts"]).map((h) => h.does), ["what agents are allowed, and who reads their work", "what may be used, and only with a yes"]);
});

test("what fails goes back to the same session twice, and then it is over", { skip }, async () => {
  const bad = ({ cwd }: WorkerCall): void => put(cwd, "src/a.ts", "export const a: number = -1;\n");
  const r = rig([bad, bad, bad, two]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual(r.calls.map((c) => [c.mode, c.session]), [["build", null], ["build", "s1"], ["build", "s1"]]);
  assert.match(r.calls[1].prompt, /does not stand yet[\s\S]*test\/a\.test\.ts fails with your change and passes without it/);
  assert.deepEqual([r.stage()[0], r.uses.list().map((u) => u.state)], ["stopped", ["stopped"]]);
  assert.match(r.stage()[1], /not get right in 3 tries.*test\/a\.test\.ts/);
  // The same with what its reader finds. After two readings nobody would read a third version.
  const s = rig([two, (c) => put(c.cwd, "src/a.ts", "export const a: number = 2; // b\n"), two], [{ findings: [worse] }, { findings: [worse] }]);
  s.tap("build_here"), await s.self.minute();
  assert.deepEqual([s.calls.map((c) => c.mode), s.stage()[0]], [["build", "review", "build", "review"], "stopped"]);
  assert.match(s.calls[2].prompt, /src\/a\.ts:1: It is wrong\. It breaks\./);
  assert.match(s.stage()[1], /in 2 tries.*It is wrong/);
});

test("it ends at its limits, when it is taken back, and when Hamlet stops, and is never built twice", { skip }, async () => {
  const over = rig([(c) => (two(c), c.onContext!(MOST.tokens + 1, null))]);
  over.tap("build_here"), await over.self.minute();
  assert.deepEqual([over.calls.length, over.stage()[0]], [1, "stopped"]);
  assert.match(over.stage()[1], /used its 3000000 tokens/);
  const none = rig([() => "Hamlet does this already."]);
  none.tap("build_here"), await none.self.minute();
  assert.deepEqual([none.calls.length, none.stage()], [1, ["stopped", "it changed nothing. It says: Hamlet does this already."]]);

  const back = rig([hangs]), going = (back.tap("build_here"), back.self.minute());
  while (back.calls.length === 0) await new Promise((ok) => setTimeout(ok, 10));
  back.progress.builds.withdraw(back.id, "owner");
  await back.self.minute(), await going;
  assert.deepEqual([back.stage()[0], back.uses.list()[0].state], ["withdrawn", "stopped"]);

  const ends = rig([hangs, hangs]), first = (ends.tap("build_here"), ends.self.minute());
  while (ends.calls.length === 0) await new Promise((ok) => setTimeout(ok, 10));
  await ends.self.stop(), await first;
  assert.deepEqual(ends.stage(), ["stopped", "Hamlet was stopped while it was built"]);
  // One that was cut off without a word, as by a power cut: the next start ends it, and builds nothing by itself.
  const cut = rig([hangs]);
  cut.tap("build_here"), void cut.self.minute();
  while (cut.calls.length === 0) await new Promise((ok) => setTimeout(ok, 10));
  const next = SelfBuild.of(cut.loop, cut.app, () => {})!;
  await next.arrived(), await next.minute();
  assert.deepEqual([cut.stage(), cut.calls.length, cut.uses.list()[0].state], [["stopped", "Hamlet started again while it was built"], 1, "stopped"]);
  await cut.self.stop();
});

test("what any reader says of a loosened guard stays with the build, and is told to the builder and to the next reader", { skip }, async () => {
  const r = rig([two, (c) => put(c.cwd, "src/a.ts", "export const a: number = 2; // b\n")], [{ findings: [worse], loosens: "Agents may now read more." }, { loosens: null }]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.stage()[0], (await r.page()).loosens], ["ready", "Agents may now read more."]);
  for (const n of [2, 3]) assert.match(r.calls[n].prompt, /Agents may now read more\./, r.calls[n].mode);
  await assert.rejects(r.tap("put_in_build"), /Agents may now read more.*needs the second button/);
  // What the next one sees comes to it.
  const s = rig([two, (c) => put(c.cwd, "src/a.ts", "export const a: number = 2; // b\n")], [{ findings: [worse], loosens: "Agents may now read more." }, { loosens: "A test is gone." }]);
  s.tap("build_here"), await s.self.minute();
  assert.equal((await s.page()).loosens, "Agents may now read more. A test is gone.");
});

test("a change that is too long for one reader is not read at all, and a test that fails once is run again", { skip }, async () => {
  const r = rig([({ cwd }) => put(cwd, "src/long.ts", `// ${"x".repeat(200_000)}\n`)]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.calls.length, r.stage()[0]], [1, "stopped"]);
  assert.match(r.stage()[1], /too long for one reader/);
  const once = 'import assert from "node:assert/strict";\nimport { existsSync, writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("once", () => { const had = existsSync("had"); writeFileSync("had", ""); assert.ok(had); });\n', s = rig([two], [], { "test/once.test.ts": once });
  s.tap("build_here"), await s.self.minute();
  assert.deepEqual([s.stage()[0], (await s.page()).notHere], ["ready", []]);
});

test("a build waits while the plan has too little left or new work is paused, and says so", async () => {
  const r = rig([() => "Hamlet does this already."]), waits = async (): Promise<string | undefined> => ((await r.self.page(new URLSearchParams())) as any).waits, level = (...levels: [string, number][]): void => r.store.set("level.claude.main", JSON.stringify({ levels: levels.map(([name, used]) => ({ name, used })) }));
  const limit = (more: object): void => r.store.set("limit.claude.main.five_hour", JSON.stringify({ window: "five_hour", plan: "main", used: 0.1, blocked: false, ...more })), soon = r.store.now() / 1000 + 3600;
  r.tap("build_here");
  const held = async (why: RegExp): Promise<void> => { await r.self.minute(); assert.deepEqual([r.stage()[0], r.calls.length], ["handed", 0]); assert.match((await waits())!, why); };
  r.store.set("set.new-work", "off"), await held(/new work is paused/);
  r.store.set("set.new-work", null), level(["Current session", 65]), await held(/your plan is 65% used/);
  level(["Current session", 5]), limit({ used: 0.65, resetsAt: soon }), await held(/your plan is 65% used/);
  limit({ used: 1, resetsAt: soon, blocked: true }), await held(/run out until/);
  r.store.set("plan.claude", ""), await held(/no plan is in use/);
  // What came back since, and the share of one other model, hold nothing up.
  r.store.set("plan.claude", null), limit({ used: 1, resetsAt: 1, blocked: true }), level(["Current session", 5], ["Current week (Other)", 95]);
  assert.equal(await waits(), undefined);
  await r.self.minute();
  assert.deepEqual([r.calls.length, r.stage()[0]], [1, "stopped"]);
});

test("when the plan runs out in the middle it says what to do, and the next one waits for it", { skip }, async () => {
  const limit = (used: number, blocked = false) => ({ window: "five_hour", used, resetsAt: 9e9, blocked }), r = rig([(c) => (two(c), c.onLimit(limit(0.71))), two]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.calls.length, ...r.stage()], [1, "stopped", "your plan ran low while it was built. Build it again when your plan has room"]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.calls.length, r.stage()[0]], [1, "handed"]);
});

test("a week of its own that the builder's model has used up holds the next build too, and that of another model does not", { skip }, async () => {
  const limit = (window: string, used: number) => ({ window, used, resetsAt: 9e9, blocked: false }), r = rig([(c) => (two(c), c.onLimit(limit("five_hour", 0.05)), c.onLimit(limit("seven_day_own", 0.8))), two]);
  r.store.set("limit.claude.main.seven_day_other", JSON.stringify(limit("seven_day_other", 0.95)));
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.calls.length, r.stage()[0]], [1, "stopped"]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.calls.length, r.stage()[0], ((await r.self.page(new URLSearchParams())) as any).waits], [1, "handed", "your plan's share for the model that builds is 80% used, and a build begins below 60%"]);
  // On another model that week says nothing.
  Object.assign(r.loop.project.models, { claude: "another-model" });
  assert.equal(((await r.self.page(new URLSearchParams())) as any).waits, undefined);
});

test("its fifth call is its last", { skip }, async () => {
  const r = rig([two, two], [{ findings: [worse] }]);
  r.tap("build_here");
  const meter = openMeter(r.uses.file, r.uses.list()[0].id, "self-build", r.store.now);
  for (let n = 0; n < 3; n += 1) meter.begin();
  await r.self.minute();
  assert.deepEqual([r.calls.map((c) => c.mode), r.stage()[0]], [["build", "review"], "stopped"]);
  assert.match(r.stage()[1], /has made its 5 calls/);
});
});

/** Time that passes faster: a limit of so many milliseconds comes after far fewer. It counts for the whole process, so these stand alone. */
const faster = (t: TestContext, by: Readonly<Record<number, number>>): number[] => {
  const real = AbortSignal.timeout.bind(AbortSignal), asked: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => (asked.push(ms), real(by[ms] ?? ms)));
  return asked;
};

test("a build has two hours, and one turn of its agent has the usual limit", { timeout: 5000 }, async (t) => {
  faster(t, { [MOST.hours * 3_600_000]: 100 });
  const r = rig([hangs]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([r.stage(), r.uses.list()[0].state], [["stopped", "it was not done in 2 hours"], "stopped"]);
  // When they are over before it begins, it does not begin.
  t.mock.restoreAll(), faster(t, { [MOST.hours * 3_600_000]: 0 });
  const none = rig([hangs]);
  none.tap("build_here"), await none.self.minute();
  assert.deepEqual([none.stage(), none.calls.length], [["stopped", "it was not done in 2 hours"], 0]);
  t.mock.restoreAll(), faster(t, { [RULES.turnMs]: 100 });
  const s = rig([hangs]);
  s.tap("build_here"), await s.self.minute();
  assert.deepEqual(s.stage(), ["stopped", "its builder took longer than 30 minutes"]);
});

test("a test file has the time that the list of slow ones gives it, and one that takes longer is not said to fail", { skip }, async (t) => {
  // 300 seconds on the list, half more as npm test allows, and three times that at the lowest priority.
  const slow = 1_350_000, more = 4_050_000, asked = faster(t, { [slow]: 1500, [more]: 1500 }), waits = (when: string): string => `import { test } from "node:test";\nimport { a } from "../src/a.ts";\ntest("slow", () => ${when} ? new Promise((ok) => setTimeout(ok, 60_000)) : undefined);\n`, list = (seconds: number): string => JSON.stringify({ limitSeconds: 10, slow: { "test/slow.test.ts": seconds, "test/part.test.ts": seconds } }), limits = { "test/limits.json": list(300) };
  const built = async (): Promise<void> => {
    // More time in the change itself gives it none.
    const r = rig([(c) => (two(c), put(c.cwd, "test/limits.json", list(900))), (c) => put(c.cwd, "src/a.ts", "export const a: number = 3;\n")], [], { ...limits, "test/slow.test.ts": waits("a === 2") });
    r.tap("build_here"), await r.self.minute();
    assert.deepEqual([r.stage()[0], r.calls.map((c) => c.mode)], ["ready", ["build", "build", "review"]]);
    assert.match(r.calls[1].prompt, /test\/slow\.test\.ts took longer than 22 minutes with your change, and not without it/);
    assert.doesNotMatch(r.calls[1].prompt, /slow\.test\.ts fails/);
  };
  const placed = async (): Promise<void> => {
    const r = rig([two], [], { ...limits, "test/part.test.ts": OUT["test/part.test.ts"].replace("assert.ok(a < 5)", "a < 2 || new Promise((ok) => setTimeout(ok, 60_000))") });
    r.tap("build_here"), await r.self.minute();
    await assert.rejects(r.tap("put_in_build"), (error: Error) => /these took too long with it here: test\/part\.test\.ts$/.test(error.message) && !/fail/.test(error.message));
    assert.match((await r.page()).refused, /longer than 22 minutes/);
  };
  await Promise.all([built(), placed()]);
  assert.deepEqual([300_000, slow, more].map((ms) => asked.includes(ms)), [true, true, false]);
});
