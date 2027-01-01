// What Hamlet built to itself goes in with the owner's second tap and is live with the next start, and every way in which it must not.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { put } from "./queue-rig.ts";
import { check, commit, git, hangs, MOST, OUT, printed, rig, SelfBuild, skip, tested, two, wait } from "./self-build-rig.ts";

describe("putting a build of Hamlet in", { concurrency: 8 }, () => {
test("one tap builds it, what is installed stays as it is until the second, and the next start finds it live", { skip }, async () => {
  const r = rig([tested], [], OUT), was = r.head();
  r.store.event("idea.written", String(r.id), { measure: "red-checks", percent: 30, worse: "time", part: null, seqs: [] });
  assert.deepEqual(await r.self.page(new URLSearchParams()), { here: true, most: MOST });
  r.tap("build_here");
  assert.deepEqual([r.stage(), r.uses.list().map((u) => [u.kind, u.state, u.most])], [["handed", ""], [["self-build", "yes", MOST]]]);
  await r.self.minute();
  const [stage, built] = r.stage(), [build, reading] = r.calls;
  assert.deepEqual([stage, r.head(), git(r.app, "status", "--porcelain"), readFileSync(join(r.app, "src/a.ts"), "utf8")], ["ready", was, "", "export const a: number = 1;\n"]);
  assert.deepEqual(r.calls.map((c) => [c.mode, c.alone, c.session, c.cwd.startsWith(join(r.dir, "work/self/trees.noindex/"))]), [["build", true, null, true], ["review", true, null, true]]);
  assert.match(build.prompt, /One is too few[\s\S]*lower "red-checks" by 30%[\s\S]*Do not commit or push/);
  assert.match(reading.prompt, /loosened guard[\s\S]*\+export const a: number = 2;/);
  const { files, notHere, holds, loosens, refused, said, title } = await r.page();
  assert.deepEqual([files.map((f: any) => f.path), notHere, holds, loosens, refused, said, title], [["src/a.ts", "test/two.test.ts"], ["test/out.test.ts", "test/part.test.ts"], [], null, null, "Hamlet has two now.", "Have two"]);
  assert.deepEqual(r.uses.list().map((u) => [u.state, u.calls, u.tokens]), [["ended", 2, 2000]]);

  await r.tap("put_in_build");
  assert.deepEqual([r.restarts(), r.stage(), r.head(), git(r.app, "rev-parse", "HEAD^"), git(r.app, "branch", "--show-current"), git(r.app, "status", "--porcelain")], [1, ["in", built], built, was, "main", ""]);
  assert.match(printed.filter((l) => l.includes(r.app)).join(), new RegExp(`go back.*reset --keep ${was}`));
  assert.ok((await r.page()).back.includes(was));
  await assert.rejects(r.tap("put_in_build"), /no build of Hamlet's own that is ready/);
  const next = SelfBuild.of(r.loop, r.app, () => {})!;
  await next.arrived(), await next.arrived();
  const { changes, waiting } = r.progress.page() as any;
  assert.deepEqual([changes.map((c: any) => [c.improvement, c.proof, c.does, c.why]), waiting], [[[r.id, built, "Hamlet has two now.", "One is too few"]], []]);
  assert.deepEqual({ ...r.store.one("select measure, promised from changes") }, { measure: "red-checks", promised: 30 });

  // By the way back it is out again, and by hand it can come in once more. What Git cannot say is concluded from nothing.
  const state = async (): Promise<string> => { await next.arrived(); return (r.progress.page() as any).changes[0].result.state; }, before = await state();
  renameSync(join(r.app, ".git/HEAD"), join(r.app, ".git/gone")), assert.equal(await state(), before);
  renameSync(join(r.app, ".git/gone"), join(r.app, ".git/HEAD"));
  git(r.app, "reset", "--quiet", "--keep", was), assert.equal(await state(), "undone");
  git(r.app, "merge", "--quiet", "--ff-only", built), assert.equal(await state(), before);
  assert.equal((r.progress.page() as any).changes.length, 1);
});

test("what holds agents in or measures results needs the second tap, and so does what its reader calls a loosened guard", { skip }, async () => {
  const r = rig([(c) => (two(c), put(c.cwd, "src/exec.ts", "export const open = true;\n")), two], [{ loosens: null }, { loosens: "Agents may now read more." }]);
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual((await r.page()).holds.map((h: any) => h.file), ["src/exec.ts"]);
  await assert.rejects(r.tap("put_in_build"), /needs the second button/);
  await assert.rejects(r.tap("put_in_build", { guards: "no" }), /needs the second button/);
  assert.equal(r.restarts(), 0);
  // Built again it is another build, and the one before is in nobody's way.
  r.tap("build_here"), await r.self.minute();
  assert.deepEqual([(await r.page()).holds, (await r.page()).loosens], [[], "Agents may now read more."]);
  await assert.rejects(r.tap("put_in_build"), /Agents may now read more/);
  // Declined while it is being put in, it stays out.
  const going = r.tap("put_in_build", { guards: "yes" });
  r.store.run("update improvements set state = 'declined'");
  await assert.rejects(going, /not wanted any more/);
  assert.equal(r.restarts(), 0);
  r.store.run("update improvements set state = 'accepted'");
  await r.tap("put_in_build", { guards: "yes" });
  assert.equal(r.restarts(), 1);
});

test("unsaved edits, a landing batch and a failing test leave what is installed as it was, with the reason", { skip }, async () => {
  const r = rig([(c) => (two(c), put(c.cwd, "src/a.ts", "export const a: number = 7;\n"), put(c.cwd, "test/two.test.ts", check("two", "a === 7")))], [], { ...OUT, "test/red.test.ts": check("red", "a < 0") }), was = r.head();
  r.tap("build_here"), await r.self.minute();
  writeFileSync(join(r.app, "package.json"), '{ "type": "module", "mine": 1 }\n');
  await assert.rejects(r.tap("put_in_build"), /not saved in Git: package\.json/);
  git(r.app, "checkout", "-q", "package.json");
  r.store.run("insert into batches (cars, state) values ('[]', 'checking')");
  await assert.rejects(r.tap("put_in_build"), /landing now/);
  r.store.run("update batches set state = 'done'");
  // They could not run in the fence, with or without the change. Outside they show what the change broke, and what was broken before.
  await assert.rejects(r.tap("put_in_build"), /these tests fail with it here.*out\.test\.ts, test\/part\.test\.ts, test\/red\.test\.ts\. Without it too, [^:]*: test\/red\.test\.ts$/);
  assert.deepEqual([r.head(), git(r.app, "status", "--porcelain"), r.restarts(), r.stage()[0]], [was, "", 0, "ready"]);
  assert.match((await r.page()).refused, /out\.test\.ts/);
});

test("it goes on the newest version that is installed, or says that it no longer fits", { skip }, async () => {
  const r = rig([two, two]);
  r.tap("build_here"), await r.self.minute();
  const newer = commit(r.app, { "src/b.ts": "export {};\n" });
  await r.tap("put_in_build");
  assert.deepEqual([git(r.app, "rev-parse", "HEAD^"), git(r.app, "log", "-1", "--format=%s"), readFileSync(join(r.app, "src/a.ts"), "utf8"), existsSync(join(r.app, "src/b.ts"))], [newer, "Have two", "export const a: number = 2;\n", true]);
  await SelfBuild.of(r.loop, r.app, () => {})!.arrived();
  assert.equal((r.progress.page() as any).changes[0].proof, r.head());

  const s = rig([two]);
  s.tap("build_here"), await s.self.minute();
  const other = commit(s.app, { "src/a.ts": "export const a: number = 3;\n" });
  await assert.rejects(s.tap("put_in_build"), /no longer fits.*src\/a\.ts/);
  assert.equal(s.head(), other);
});

test("a change to the packages is not put in by itself, and one put in by hand is found live", { skip }, async () => {
  const r = rig([(c) => (two(c), put(c.cwd, "package-lock.json", '{ "x": 1 }\n'))]), was = r.head();
  r.tap("build_here"), await r.self.minute();
  await assert.rejects(r.tap("put_in_build", { guards: "yes" }), /Stop Hamlet and run: .*npm install/);
  assert.deepEqual([r.head(), r.restarts()], [was, 0]);
  const { refused, back } = await r.page(), line = /run: (.*?) && cd /.exec(refused)![1];
  assert.equal(back, null);
  execFileSync("sh", ["-c", line], { stdio: "ignore" });
  assert.ok((await r.page()).back.includes(was));
  await r.self.arrived();
  assert.deepEqual((r.progress.page() as any).changes.map((c: any) => c.improvement), [r.id]);
});

test("two taps at once put it in once, and nothing goes in while another one is built", { skip }, async () => {
  const r = rig([two, hangs]);
  r.tap("build_here"), await r.self.minute();
  const other = r.learning.suggest("Have three", "Two are too few");
  r.learning.settle(other, "accepted", "owner", "yes");
  r.tap("build_here", { improvement: other });
  const building = r.self.minute();
  await wait(() => r.calls.length === 3);
  await assert.rejects(r.tap("put_in_build"), new RegExp(`improvement ${other} is being built now`));
  r.progress.builds.withdraw(other, "owner"), await r.self.minute(), await building;
  const [one, second] = await Promise.allSettled([r.tap("put_in_build"), r.tap("put_in_build")]);
  assert.deepEqual([one.status, second.status, r.restarts()], ["fulfilled", "rejected", 1]);
  assert.match(String((second as PromiseRejectedResult).reason), /is being put in now/);
  assert.throws(() => r.tap("build_here", { improvement: other }), /is being put in now/);
});

test("the install is looked at again right before the change goes in", { skip }, async () => {
  const r = rig([two], [], OUT);
  r.tap("build_here"), await r.self.minute();
  const during = async (what: () => void): Promise<unknown> => { const going = r.tap("put_in_build"); await wait(r.testing), what(); return going; };
  let newer = "";
  await assert.rejects(during(() => (newer = commit(r.app, { "src/b.ts": "export {};\n" }))), /changed meanwhile/);
  await assert.rejects(during(() => writeFileSync(join(r.app, "src/b.ts"), "mine\n")), /not saved in Git: src\/b\.ts/);
  assert.deepEqual([r.head(), readFileSync(join(r.app, "src/b.ts"), "utf8"), r.restarts()], [newer, "mine\n", 0]);
  git(r.app, "checkout", "-q", "src/b.ts");
  // Stopped in the middle of it, Hamlet stays off and as it was.
  await assert.rejects(during(() => void r.self.stop()), /Hamlet was stopped/);
  assert.deepEqual([r.head(), r.restarts()], [newer, 0]);
});

test("a file that gets in the way only while the tests run is kept too", { skip }, async () => {
  const r = rig([tested], [], OUT), was = r.head(), mine = join(r.app, "test/two.test.ts");
  r.tap("build_here"), await r.self.minute();
  writeFileSync(join(r.app, ".git/info/exclude"), "test/two.test.ts\n");
  const going = r.tap("put_in_build");
  await wait(r.testing), writeFileSync(mine, "mine\n");
  await assert.rejects(going, /files of its own.*test\/two\.test\.ts/);
  assert.deepEqual([readFileSync(mine, "utf8"), r.head(), r.restarts()], ["mine\n", was, 0]);
});

test("whoever stops Hamlet right then finds it as it was, or with the change in, and off", { skip }, async (t) => {
  const r = rig([two]), was = r.head();
  r.tap("build_here"), await r.self.minute();
  const going = r.tap("put_in_build");
  void r.self.stop();
  await assert.rejects(going, /Hamlet was stopped/);
  assert.deepEqual([r.head(), r.restarts()], [was, 0]);
  // From here on nothing can hold it up any more, and it is not started again all the same.
  const next = SelfBuild.of(r.loop, r.app, () => assert.fail("started again"))!, event = r.store.event.bind(r.store);
  t.mock.method(r.store, "event", (...what: Parameters<typeof event>) => (event(...what), what[0] === "self-build.placed" && void next.stop()));
  assert.doesNotMatch(await next.put(r.id, false, "owner"), /starts again now/);
  assert.deepEqual([r.head(), r.stage()[0]], [r.stage()[1], "in"]);
});

test("on a newer install the change's own tests run once more", { skip }, async () => {
  const r = rig([(c) => (two(c), put(c.cwd, "test/two.test.ts", check("two", 'a === 2 && !existsSync("src/b.ts")')))]);
  r.tap("build_here"), await r.self.minute();
  const newer = commit(r.app, { "src/b.ts": "export {};\n" });
  await assert.rejects(r.tap("put_in_build"), /these tests fail with it here: test\/two\.test\.ts$/);
  assert.deepEqual([r.head(), r.restarts()], [newer, 0]);
});

test("a file in the way that Git does not know is named and kept, and there is a way back only once the change is in", { skip }, async () => {
  const r = rig([tested]), was = r.head(), mine = join(r.app, "test/two.test.ts");
  r.tap("build_here"), await r.self.minute();
  // Git would write over one that it is told to ignore, without a word.
  writeFileSync(mine, "mine\n"), writeFileSync(join(r.app, ".git/info/exclude"), "test/two.test.ts\n");
  await assert.rejects(r.tap("put_in_build"), /files of its own.*test\/two\.test\.ts/);
  assert.deepEqual([readFileSync(mine, "utf8"), r.head(), (await r.page()).back], ["mine\n", was, null]);
  rmSync(mine);
  // A merge that Git refuses says why on the page, and shows no way back from what never went in.
  writeFileSync(join(r.app, ".git/index.lock"), "");
  await assert.rejects(r.tap("put_in_build"), /Git could not put it in: .*index\.lock/);
  const { refused, back } = await r.page();
  assert.deepEqual([/index\.lock/.test(refused), back, r.head(), r.stage()[0], r.restarts()], [true, null, was, "ready", 0]);
  rmSync(join(r.app, ".git/index.lock"));
  await r.tap("put_in_build");
  assert.deepEqual([(await r.page()).back.includes(`reset --keep ${was}`), (await r.page()).after], [true, 0]);
  // Going back to before it would take what came later too.
  commit(r.app, { "src/b.ts": "export {};\n" });
  assert.equal((await r.page()).after, 1);
  git(r.app, "reset", "-q", "--hard", was);
  assert.equal((await r.page()).back, null);
  await SelfBuild.of(r.loop, r.app, null)!.arrived();
  assert.deepEqual([r.stage(), (r.progress.page() as any).changes], [["stopped", "It was put in, and what is installed now is without it"], []]);
});

test("one that takes another back is no change of its own", { skip }, async () => {
  const r = rig([two]), old = r.progress.record({ title: "Have one" }), undo = r.progress.undo(`change-${old}`, "One was better");
  r.tap("build_here", { improvement: undo }), await r.self.minute(), await r.tap("put_in_build", { improvement: undo });
  await SelfBuild.of(r.loop, r.app, null)!.arrived();
  assert.deepEqual((r.progress.page() as any).changes.map((c: any) => [c.id, c.result.state]), [[`change-${old}`, "undone"]]);
});

test("where nothing starts Hamlet again it says so, goes on, and can build the next one", { skip }, async () => {
  const r = rig([two, () => "Hamlet does this already."]), alone = SelfBuild.of(r.loop, r.app)!, again = async (self: typeof r.self): Promise<boolean> => ((await self.page(new URLSearchParams({ build: String(r.id) }))) as any).build.again;
  // start.sh says that it does.
  process.env.HARNESS_AGAIN = "1";
  const told = SelfBuild.of(r.loop, r.app)!;
  delete process.env.HARNESS_AGAIN;
  r.tap("build_here"), await alone.minute();
  assert.deepEqual([await again(alone), await again(told)], [false, true]);
  assert.match(await alone.put(r.id, false, "owner"), /Start Hamlet again by hand/);
  assert.deepEqual([r.stage()[0], r.head(), readFileSync(join(r.app, "src/a.ts"), "utf8")], ["in", r.stage()[1], "export const a: number = 2;\n"]);
  assert.match(printed.filter((l) => l.includes(r.app)).join(), /Start Hamlet again by hand[\s\S]*reset --keep/);
  const other = r.learning.suggest("Have three", "Two are too few");
  r.learning.settle(other, "accepted", "owner", "yes");
  alone.hand(other, "owner"), await alone.minute();
  assert.equal(r.progress.builds.stages().get(other)!.stage, "stopped");
});
});
