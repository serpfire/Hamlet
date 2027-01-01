// Which past changes become cases of the reviewers' bank, from made-up records and a made-up app.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { command } from "../src/bank.ts";
import { type Case, cases, commits, pick } from "../src/bank/cases.ts";
import { chosen } from "../src/bank/rounds.ts";
import { examFolder, isHidden } from "../src/exam.ts";
import { hardWords } from "../src/hard.ts";
import { under } from "../src/marks.ts";
import { readProject, type Project } from "../src/project.ts";
import { Store } from "../src/store.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, T0 = Date.parse("2026-01-01T00:00:00Z"), SALT = "made up for the tests", WAS = process.env.HARNESS_HOME;
const numbered = (n: number, word: string): string => Array.from({ length: n }, (_, i) => `${word} ${i + 1}\n`).join("");
let made = "";
const git = (cwd: string, at: number, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() } }).trim();
/** An app with one commit, made once and copied for each test. */
before(() => {
  made = mkdtempSync(join(tmpdir(), "bank-start-"));
  mkdirSync(join(made, "repo/src"), { recursive: true }), git(join(made, "repo"), T0, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(made, "repo/src/a.js"), numbered(20, "line")), git(join(made, "repo"), T0 - HOUR, "add", "-A"), git(join(made, "repo"), T0 - HOUR, "commit", "--quiet", "-m", "start");
});
after(() => rmSync(made, { recursive: true, force: true }));

const ALL = { name: "all", provider: "claude", focus: "", paths: ["**"] }, API = { name: "api", provider: "claude", focus: "", paths: ["api/**"] }, DRAWN = { name: "drawn", provider: "claude", focus: "", paths: ["**"], pictures: true };
function rig(t: TestContext, reviewers: readonly object[] = [ALL, API, DRAWN]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bank-"))), app = join(dir, "repo");
  t.after(() => { WAS === undefined ? delete process.env.HARNESS_HOME : (process.env.HARNESS_HOME = WAS); rmSync(dir, { recursive: true, force: true }); });
  process.env.HARNESS_HOME = join(dir, "home");
  cpSync(made, dir, { recursive: true });
  writeFileSync(join(examFolder("t", "."), "salt"), SALT);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", reviewers }));
  const project = readProject(join(dir, "harness.json"));
  let now = T0;
  const store = new Store(":memory:", () => now), on = (at: number, type: string, ref: string, data: object = {}): void => { now = T0 + at; store.event(type, ref, data); };
  const write = (files: Readonly<Record<string, string>>): void => { for (const [f, text] of Object.entries(files)) mkdirSync(dirname(join(app, f)), { recursive: true }), writeFileSync(join(app, f), text); };
  const commit = (at: number, task: string, files: Readonly<Record<string, string>>): string => (write(files), git(app, T0 + at, "add", "-A"), git(app, T0 + at, "commit", "--quiet", "-m", `${task} does this\n\nTask: ${task}`), git(app, T0, "rev-parse", "HEAD"));
  const plan = (at: number, task: string, brief = "b"): void => {
    const [swarm, key] = task.split("/");
    if (store.one("select 1 from tasks where id = ?", task)) return;
    store.run("insert or ignore into swarms (id, goal, state) values (?, 'g', 'done')", swarm);
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, ?, ?, ?, ?, '[]', '[]', 'build', 'done')", task, swarm, key, key, brief);
    on(at, "tasks.added", swarm, { tasks: [key] });
  };
  /** One task from its plan to main. */
  const land = (at: number, task: string, files: Readonly<Record<string, string>>, brief?: string): string => {
    plan(at - HOUR / 2, task, brief);
    const sha = commit(at, task, files);
    store.run("insert into cars (task, sha, state, landed) values (?, ?, 'landed', ?) on conflict do update set landed = excluded.landed", task, sha, sha), on(at, "car.live", task);
    git(app, T0, "update-ref", "refs/remotes/origin/main", "HEAD");
    return sha;
  };
  const finding = (task: string, sha: string, more: Readonly<{ state: string; severity?: "minor"; verdict?: string; line?: number; shadow?: number; taken?: string }>): number =>
    store.one("insert into findings (task, sha, reviewer, shadow, severity, file, line, problem, harm, state, verdict, taken) values (?, ?, 'all', ?, ?, './src/a.js', ?, 'p', 'h', ?, ?, ?) returning id", task, sha, more.shadow ?? 0, more.severity ?? "serious", more.line ?? 1, more.state, more.verdict ?? null, more.taken ?? null)!.id;
  return { app, project, store, on, plan, commit, land, finding, text: (f: string) => readFileSync(join(app, f), "utf8"), pick: (at = 10 * DAY, want?: Parameters<typeof pick>[2]) => { now = T0 + at; return pick(project, store, want); } };
}
type Rig = ReturnType<typeof rig>;
/** The first name of this kind that is hidden, or is not. */
const name = (stem: string, hidden = false): string => { for (let i = 1; ; i += 1) if (isHidden("t", `${stem}${i}`) === hidden) return `${stem}${i}`; };
const FAULT = "THE FAULT. The total is wrong.";

/** A change that puts four bad lines after line 4, work above it that moves them and sets one of them further in, and the repair of three of
    them. A serious finding was only noted on the repair, so that it is nobody's partner. */
function escaped(r: Rig, bug: string, mend: string, at = HOUR, file = "src/a.js"): Readonly<{ change: string; mended: string }> {
  const text = r.text(file).split("\n"), change = r.land(at, bug, { [file]: [...text.slice(0, 4), "bad 1", "bad 2", "bad 3", "bad 4", ...text.slice(4)].join("\n") });
  r.commit(at + HOUR, "by/hand", { [file]: `above 1\nabove 2\nabove 3\n${r.text(file).replace("bad 3", "  bad 3")}` });
  const mended = r.land(at + 5 * HOUR, mend, { [file]: r.text(file).replace("bad 2", "good 2").replace("bad 3", "good 3").replace("bad 4", "good 4") }, FAULT);
  r.finding(mend, mended, { state: "minor" });
  return { change, mended };
}

test("a bug that got past is laid at the change that brought it, at its lines as that change numbers them", async (t) => {
  const r = rig(t), bug = name("s/bug"), { change, mended } = escaped(r, bug, name("q/mend")), got = await r.pick();
  const [one] = cases("t");
  assert.deepEqual(one, { id: "1", group: "passed", task: bug, base: git(r.app, T0, "rev-parse", `${change}^`), change, mend: mended, about: `${bug.split("/")[1]}\n\nb`, plan: "b", lines: [{ file: "src/a.js", from: 6, to: 8 }], reviewers: ["all"] });
  assert.deepEqual([got.passed.there, got.passed.missing, got.caught.missing, got.clean.missing], [1, 14, 15, 30]);
});

test("a change that was mended twice is one case, and its repair is the last one", async (t) => {
  const r = rig(t), { change } = escaped(r, name("s/bug"), "q/one"), want = { passed: 10, caught: 0, clean: 0 };
  // The second repair is about three other lines of the same change.
  const second = name("s/two"), added = r.land(30 * HOUR, second, { "src/b.js": numbered(6, "bad") });
  r.land(31 * HOUR, "q/two", { "src/b.js": r.text("src/b.js").replace("bad 1", "x").replace("bad 2", "y").replace("bad 3", "z") }, FAULT);
  const last = r.land(32 * HOUR, "q/three", { "src/b.js": r.text("src/b.js").replace("bad 4", "u").replace("bad 5", "v").replace("bad 6", "w") }, FAULT);
  await r.pick(10 * DAY, want);
  assert.deepEqual(cases("t").map((c) => [c.change, c.lines]), [[added, [{ file: "src/b.js", from: 1, to: 6 }]], [change, [{ file: "src/a.js", from: 6, to: 8 }]]], "the newest first");
  assert.equal(cases("t")[0].mend, last);
});

/** A task whose review sent it back `first`, and that landed as its second version. */
function reviewed(r: Rig, task: string, at: number, line: number, end: Readonly<{ state: string; verdict: string; early?: boolean; joined?: boolean; shadow?: number }>): Readonly<{ first: string; second: string }> {
  r.plan(at, task);
  const clean = r.text("src/a.js"), base = git(r.app, T0, "rev-parse", "HEAD"), first = r.commit(at, task, { "src/a.js": clean.replace(`line ${line}\n`, `bug of ${task}\n`) });
  git(r.app, T0, "reset", "--quiet", "--hard", base);
  // One that found nothing leaves only its end.
  if (end.early) r.on(at, "review.ended", `${task}#1:review:1`, { reviewed: true });
  if (end.joined) r.on(at, "car.joined", task, { sha: first, held: false });
  const id = r.finding(task, first, { state: end.state, verdict: end.verdict, line, shadow: end.shadow });
  r.on(at + 1, "review.ended", `${task}#1:review:2`, { reviewed: true, send: "The review found a problem." });
  const second = r.commit(at + 2, task, { "src/a.js": clean.replace(`line ${line}\n`, `right for ${task}\n`) });
  git(r.app, T0, "reset", "--quiet", "--hard", base);
  r.on(at + 3, "finding.judged", task, { id, state: end.state, why: end.verdict }), r.on(at + 4, "car.joined", task, { sha: second, held: false });
  r.land(at + HOUR, task, { "src/a.js": clean.replace(`line ${line}\n`, `right for ${task}\n`) });
  return { first, second };
}
const PASSES = { state: "fixed", verdict: "its proof now passes" }, NOBODY = "no reviewer reads such a change", UNDONE = "it was taken out again, or is being worked on again";

test("a bug that was caught is the first version that was reviewed, and only when its own proof passed later", async (t) => {
  const r = rig(t), one = name("s/one"), { first, second } = reviewed(r, one, HOUR, 9, PASSES);
  reviewed(r, "s/said", 3 * HOUR, 11, { state: "fixed", verdict: "the total is right now" });
  reviewed(r, "s/later", 5 * HOUR, 13, { ...PASSES, early: true });
  const lost = reviewed(r, "s/lost", 7 * HOUR, 15, PASSES);
  rmSync(join(r.app, ".git/objects", lost.first.slice(0, 2), lost.first.slice(2)));
  const got = await r.pick(10 * DAY, { passed: 10, caught: 10, clean: 0 }), [mine, ...more] = cases("t");
  assert.deepEqual(more, []);
  assert.deepEqual([mine.group, mine.task, mine.change, mine.mend, mine.lines], ["caught", one, first, second, [{ file: "src/a.js", from: 9, to: 9 }]]);
  assert.deepEqual(got.caught, { there: 1, missing: 9, out: { "the bug was not in the first version that was reviewed": 1, "Git no longer has both versions": 1 } });
  // No branch of the app holds the first version, and Git clears it. The bank has its own.
  git(r.app, T0, "reflog", "expire", "--expire=now", "--all"), git(r.app, T0, "prune", "--expire=now");
  assert.throws(() => git(r.app, T0, "cat-file", "-e", `${first}^{commit}`));
  git(commits("t"), T0, "cat-file", "-e", `${first}^{commit}`);
});

test("what a shadow found, or what has not landed, is not caught, and the repair is what stood in line after it was judged", async (t) => {
  const r = rig(t), one = name("s/one"), { first, second } = reviewed(r, one, HOUR, 9, { ...PASSES, joined: true });
  reviewed(r, "s/beside", 3 * HOUR, 11, { ...PASSES, shadow: 1 }), reviewed(r, "s/waits", 5 * HOUR, 13, PASSES);
  r.store.run("update cars set state = 'queued' where task = 's/waits'");
  const { caught } = await r.pick(10 * DAY, { passed: 0, caught: 10, clean: 0 });
  assert.deepEqual(cases("t").map((c) => [c.task, c.change, c.mend]), [[one, first, second]]);
  assert.deepEqual(caught, { there: 1, missing: 9, out: {} });
});

test("one task is one case, and a change that nobody reads is none", async (t) => {
  const r = rig(t, [API]), twice = name("s/twice"), bad = (n: number): string => numbered(5, `bad ${n}`), right = (n: number): string => numbered(5, `right ${n}`), only = { clean: 0 };
  reviewed(r, "s/nobody", HOUR, 9, PASSES);
  for (const [i, file] of ["api/a.js", "api/b.js"].entries()) r.land((10 + 5 * i) * HOUR, twice, { [file]: bad(i) }), r.finding(`q/${i}`, r.land((11 + 5 * i) * HOUR, `q/${i}`, { [file]: right(i) }, FAULT), { state: "proven" });
  // The same task had a bug caught before it landed.
  const id = r.finding(twice, "1", PASSES);
  r.on(30 * HOUR, "finding.judged", twice, { id, state: "fixed" });
  r.land(31 * HOUR, "s/unread", { "src/b.js": bad(3) }), r.land(32 * HOUR, "q/3", { "src/b.js": right(3) }, FAULT);
  const got = await r.pick(10 * DAY, { passed: 10, caught: 10, ...only });
  assert.deepEqual(cases("t").map((c) => [c.group, c.task, c.lines[0].file]), [["passed", twice, "api/b.js"]]);
  assert.deepEqual([got.passed.out, got.caught.out], [{ "its task is a case already": 1, [NOBODY]: 1 }, { "its task is a case already": 1, [NOBODY]: 1 }]);
  r.land(40 * HOUR, name("c/unread"), { "src/c.js": numbered(5, "x") });
  assert.equal((await r.pick(10 * DAY, { passed: 1, caught: 0, clean: 1 })).clean.out[NOBODY], 3, "that one, the one that was caught, and a repair");
});

test("a hidden bug is no case when its repair is an open one", async (t) => {
  const r = rig(t), bug = name("s/bug", true), mend = name("q/mend");
  escaped(r, bug, mend);
  r.land(7 * HOUR, name("q/next"), { "src/a.js": r.text("src/a.js").replace("good 2", "right 2").replace("good 3", "right 3").replace("good 4", "right 4") }, FAULT);
  // The repair brought a bug too and is the newer one, so it comes first.
  await r.pick(10 * DAY, { passed: 1, caught: 0, clean: 0 });
  assert.deepEqual(cases("t").map((c) => c.task), [mend]);
  const { passed } = await r.pick(10 * DAY, { passed: 2, caught: 0, clean: 0 });
  assert.deepEqual([passed.there, passed.out, isHidden("t", mend)], [1, { "it is a hidden one, and its repair is an open case": 1 }, false]);
});

test("a clean change landed days ago and nothing speaks against it, and each reason for not clean is counted", async (t) => {
  const r = rig(t), bug = name("s/bug");
  escaped(r, bug, name("q/mend"));
  const four = (word: string): string => numbered(4, word), good = name("c/good");
  const sha = r.land(20 * HOUR, good, { "src/good.js": four("good") });
  r.land(21 * HOUR, "c/open", { "src/open.js": four("x") }), r.finding("c/open", "1", { state: "minor" });
  r.land(22 * HOUR, "c/taken", { "src/taken.js": four("x") }), r.finding("c/taken", "1", { state: "fixed", taken: "q/later" });
  r.land(23 * HOUR, "c/undone", { "src/undone.js": four("x") }), r.on(23 * HOUR, "change.undone", "z/other", { also: ["c/undone"] });
  r.land(24 * HOUR, "c/twice", { "src/twice.js": four("x") }), r.land(25 * HOUR, "c/twice", { "src/twice.js": four("y") });
  r.land(26 * HOUR, "c/faulty", { "src/faulty.js": four("x") }), r.land(100 * HOUR, "q/fault", { "src/faulty.js": four("x").replace("x 2", "right") }, "What is wrong: one line.");
  r.land(9 * DAY, "c/young", { "src/young.js": four("x") });
  r.land(27 * HOUR, "c/back", { "src/back.js": four("x") }), r.store.run("update cars set state = 'ejected' where task = 'c/back'");
  r.land(27.5 * HOUR, "c/beside", { "src/beside.js": four("x") }), r.finding("c/beside", "1", { state: "proven", shadow: 1 });
  // Work of another size, or that another reviewer reads, is no partner. Nor is work on the other side.
  r.land(28 * HOUR, name("c/large"), { "src/large.js": numbered(40, "x") }), r.land(29 * HOUR, name("c/api"), { "api/a.js": four("x") }), r.land(30 * HOUR, name("c/hidden", true), { "src/hidden.js": four("x") });
  const { clean } = await r.pick(), [, one, ...more] = cases("t");
  assert.deepEqual([one, more], [{ id: "1-clean", group: "clean", task: good, base: git(r.app, T0, "rev-parse", `${sha}^`), change: sha, mend: null, about: `${good.split("/")[1]}\n\nb`, plan: "b", lines: [], reviewers: ["all"] }, []]);
  assert.equal(clean.missing, 29);
  for (const [why, n] of [["it landed less than three days ago", 1], ["it landed more than once", 1], [UNDONE, 2], ["a finding that would have sent it back was left open or mended later", 4], ["a later repair of a fault replaced a line of it", 1]] as const) assert.equal(clean.out[why], n, `${why}: ${JSON.stringify(clean.out)}`);
  assert.equal(clean.out["no bug case that had no partner was like it"], 4, "three that differ, and the repair of the faulty one");
});

test("small findings leave a change clean, also when they were mended later, and it is said how many have some", async (t) => {
  const r = rig(t);
  escaped(r, name("s/bug"), name("q/mend")), escaped(r, name("t/bug"), name("t/mend"), 100 * HOUR);
  for (const [i, more] of [{}, { taken: "q/later" }].entries()) r.land((20 + i) * HOUR, name(`c/small${i}-`), { [`src/s${i}.js`]: numbered(4, "x") }), r.finding(name(`c/small${i}-`), "1", { state: "minor", severity: "minor", ...more });
  // The task that mended it later says so in words that a repair of a fault might have.
  r.finding("q/later", r.land(60 * HOUR, "q/later", { "src/s1.js": numbered(4, "right") }, "Clear small faults in src. Reviewers noted these on changes that have landed."), { state: "minor" });
  // One on a case with a bug, or on a change that is no case, does not count.
  r.finding(name("s/bug"), "1", { state: "minor", severity: "minor" });
  assert.deepEqual([(await r.pick()).clean.there, (await r.pick()).clean.small], [2, 2]);
  const out: string[] = [];
  mkdirSync(r.project.work, { recursive: true }), r.store.run(`vacuum into '${join(r.project.work, "harness.db")}'`);
  assert.equal(await command([join(r.app, "../harness.json"), "pick"], (x) => void out.push(x)), 0);
  assert.match(out.find((l) => l.includes("clean changes"))!, /^2 clean changes, 28 missing\n  2 of them have findings too small to send them back/);
});

test("a partner has from half to twice as many lines", async (t) => {
  for (const size of [2, 8]) {
    const r = rig(t), fits = name("c/fits");
    escaped(r, name("s/bug"), name("q/mend"));
    for (const [i, n] of [1, 9].entries()) r.land((20 + i) * HOUR, name(`c/not${i}-`), { [`src/not${i}.js`]: numbered(n, "x") });
    assert.equal((await r.pick()).clean.there, 0);
    r.land(30 * HOUR, fits, { "src/fits.js": numbered(size, "x") });
    await r.pick();
    assert.deepEqual(cases("t").slice(1).map((c) => c.task), [fits], String(size));
  }
});

test("a clean case that is clean no more is marked and not read again, and another one takes its place", async (t) => {
  const r = rig(t), good = name("c/good"), next = name("c/next"), bug = name("s/bug"), late = "a later repair of a fault replaced a line of it";
  escaped(r, bug, name("q/mend")), r.land(20 * HOUR, good, { "src/good.js": numbered(4, "good") });
  await r.pick();
  const was = cases("t");
  assert.deepEqual(chosen("t", { hidden: false, cases: 20 }).map((c) => c.id), ["1", "1-clean"]);
  // Its bug shows long after, too late to be laid at it as one that got past.
  r.finding("q/late", r.land(6 * DAY, "q/late", { "src/good.js": numbered(4, "right") }, FAULT), { state: "proven" });
  const got = await r.pick();
  assert.deepEqual(cases("t"), [was[0], { ...was[1], spoiled: late }]);
  assert.deepEqual([chosen("t", { hidden: false, cases: 20 }).map((c) => c.id), got.clean.there, got.clean.missing, got.clean.out[late]], [["1"], 0, 30, 1]);
  git(commits("t"), T0, "cat-file", "-e", was[1].change);
  r.land(6.5 * DAY, next, { "src/next.js": numbered(4, "x") });
  await r.pick();
  const now = cases("t");
  assert.deepEqual(now.map((c) => [c.id, c.task, c.spoiled]), [["1", bug, undefined], ["1-clean", good, late], ["1-clean-2", next, undefined]], "its readings go by its own name");
  // One that was undone by hand is seen too, and what was marked stays as it is, whatever else comes to light.
  r.on(6.9 * DAY, "change.undone", good);
  rmSync(join(r.app, "src/next.js")), git(r.app, T0 + 7 * DAY, "commit", "--quiet", "-am", `Revert "it"\n\nThis reverts commit ${now[2].change}.`), git(r.app, T0, "update-ref", "refs/remotes/origin/main", "HEAD");
  await r.pick();
  assert.deepEqual(cases("t"), [now[0], now[1], { ...now[2], spoiled: UNDONE }]);
});

test("a clean case whose bug was found within two days becomes one with a bug, under a new name", async (t) => {
  const r = rig(t), good = name("c/good");
  escaped(r, name("s/bug"), name("q/mend"));
  const sha = r.land(20 * HOUR, good, { "src/good.js": numbered(4, "good") });
  await r.pick(4 * DAY);
  r.finding("q/soon", r.land(24 * HOUR, "q/soon", { "src/good.js": numbered(4, "right") }, FAULT), { state: "proven" });
  await r.pick();
  assert.deepEqual(cases("t").map((c) => [c.id, c.group, c.change === sha, c.spoiled !== undefined]), [["1", "passed", false, false], ["1-clean", "clean", true, true], ["2", "passed", true, false]]);
});

test("a change that was taken out again by hand is not clean", async (t) => {
  const r = rig(t), task = name("c/back");
  escaped(r, name("s/bug"), name("q/mend"));
  const back = r.land(27 * HOUR, task, { "src/back.js": numbered(4, "x") });
  rmSync(join(r.app, "src/back.js")), git(r.app, T0 + 2 * DAY, "commit", "--quiet", "-am", `Revert "it"\n\nThis reverts commit ${back}.`), git(r.app, T0, "update-ref", "refs/remotes/origin/main", "HEAD");
  const { clean } = await r.pick();
  assert.deepEqual([clean.there, clean.out["it was taken out again, or is being worked on again"]], [0, 1]);
});

test("another pick changes nothing that is there, only the owner can read it, and new cases come after the old ones", async (t) => {
  const r = rig(t);
  escaped(r, name("s/bug"), name("q/mend")), r.land(20 * HOUR, name("c/good"), { "src/good.js": numbered(4, "good") });
  await r.pick();
  const file = join(examFolder("t", "bank"), "cases.json"), before = readFileSync(file, "utf8"), was = cases("t");
  assert.equal(was.length, 2);
  await r.pick(11 * DAY);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual([statSync(file).mode & 0o777, statSync(dirname(file)).mode & 0o777, statSync(join(commits("t"), "refs/cases/1/change")).mode & 0o077, existsSync(`${file}.new`)], [0o600, 0o700, 0, false]);
  r.land(40 * HOUR, "s/next1", { "src/n.js": numbered(5, "bad") }), r.finding("q/next", r.land(41 * HOUR, "q/next", { "src/n.js": numbered(5, "right") }, FAULT), { state: "proven" });
  await r.pick(12 * DAY);
  assert.deepEqual(cases("t").slice(0, 2), was);
  assert.deepEqual(cases("t").slice(2).map((c) => [c.id, c.task]), [["2", "s/next1"]]);
  assert.deepEqual((await r.pick(12 * DAY, { passed: 2, caught: 0, clean: 1 })).passed, { there: 2, missing: 0, out: {} });
});

test("what mended a hidden bug is hidden too, and so on, and its partner is hidden as it is", async (t) => {
  const r = rig(t), bug = name("s/bug", true), open = name("c/open"), secret = name("c/secret", true);
  // The repair brought a bug of its own, with a repair of its own.
  escaped(r, bug, name("q/mend"));
  r.land(20 * HOUR, open, { "src/open.js": numbered(4, "x") }), r.land(21 * HOUR, secret, { "src/secret.js": numbered(4, "x") });
  const next = name("q/next"), mend = name("q/mend");
  r.land(7 * HOUR, next, { "src/a.js": r.text("src/a.js").replace("good 2", "right 2").replace("good 3", "right 3").replace("good 4", "right 4") }, FAULT);
  assert.deepEqual([isHidden("t", mend), isHidden("t", next)], [false, false]);
  await r.pick();
  assert.deepEqual([isHidden("t", mend), isHidden("t", next), isHidden("t", open)], [true, true, false]);
  const all = cases("t"), of = (id: string): Case | undefined => all.find((c) => c.id === id);
  assert.deepEqual(new Set(all.filter((c) => c.group === "passed").map((c) => c.task)), new Set([bug, mend]));
  assert.ok(all.every((c) => isHidden("t", c.task)));
  assert.ok(["1-clean", "2-clean"].some((id) => of(id)?.task === secret));
});

/** Something that was said to a task's builder or settled for it, and when. */
const tell = (r: Rig, at: number, task: string, body: string): void => r.on(at, "message.sent", String(r.store.one("insert into messages (swarm, sender, recipient, kind, body) values ('s', 'orchestrator', ?, 'note', ?) returning id", task, body)!.id), { to: task });
const settle = (r: Rig, at: number, task: string, answer: string): void => { const id = `${task}!${answer}`; r.store.run("insert into decisions (id, task, question, options, recommended, one_way, answer, by, message) values (?, ?, 'Which?', '[]', '', 0, ?, 'orchestrator', 0)", id, task, answer), r.on(at, "decision.answered", id, { answer, by: "orchestrator" }); };
const edit = (r: Rig, at: number, task: string, change: Readonly<Partial<Record<"title" | "brief" | "files", string>>>): void => { for (const k of ["title", "brief"] as const) if (change[k] !== undefined) r.store.run(`update tasks set ${k} = ? where id = ?`, change[k], task); r.on(at, "task.edited", task, change); };
const UNTOLD = "what its task asked for before it was read can't be told any more";

test("a case says what a reviewer was told before the first look, and nothing that was written later, since that may name the bug", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), good = name("c/good"), plan = "Add it up. Out of scope: colours.";
  r.plan(HOUR / 4, bug, "the very first words"), edit(r, HOUR / 3, bug, { brief: plan }), tell(r, HOUR / 3, bug, "early word"), settle(r, HOUR / 3, bug, "early answer");
  escaped(r, bug, name("q/mend"));
  edit(r, 9 * HOUR, bug, { title: "Mend THE BUG", brief: "THE BUG is in line 6" }), tell(r, 9 * HOUR, bug, "THE BUG"), settle(r, 9 * HOUR, bug, "THE BUG");
  r.plan(20 * HOUR, one, plan), tell(r, 20 * HOUR, one, "early word");
  reviewed(r, one, 21 * HOUR, 9, PASSES);
  // The task of the one that was caught heard of its bug while it was still being built.
  tell(r, 21 * HOUR + 2, one, "THE BUG"), settle(r, 21 * HOUR + 2, one, "THE BUG");
  r.land(40 * HOUR, good, { "src/good.js": numbered(4, "good") }), edit(r, 41 * HOUR, good, { files: "[]" });
  await r.pick();
  const told = Object.fromEntries(cases("t").map((c) => [c.task, c]));
  // An edit that changed the title left no trace of the one before it, so this one is not taken.
  assert.deepEqual([told[bug], told[one].plan, told[good].plan], [undefined, plan, "b"]);
  assert.equal(told[one].about, `${one.split("/")[1]}\n\n${plan}\n\n# Written to its builder while it was built\n\n- The orchestrator: early word`);
  r.store.run("delete from events where type = 'task.edited' and json_extract(data, '$.title') is not null"), edit(r, 9 * HOUR, bug, { brief: "THE BUG is in line 6" }), r.store.run("update tasks set title = 'Total' where id = ?", bug);
  await r.pick();
  const late = cases("t").find((c) => c.task === bug)!;
  assert.deepEqual([late.plan, late.about], [plan, `Total\n\n${plan}\n\n# Written to its builder while it was built\n\n- The orchestrator: early word\n\n# Settled while it was built\n\n- Which? The orchestrator chose: early answer`]);
});

test("what was said while the first look went on, or between it and the landing, is not told of a bug, and is of a clean change", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), good = name("c/good"), MINUTE = HOUR / 60;
  for (const [task, at] of [[bug, HOUR / 2], [one, 21 * HOUR], [good, 39 * HOUR]] as const) {
    r.plan(at - 30 * MINUTE, task, "Add it up. Out of scope: colours.");
    tell(r, at - 20 * MINUTE, task, "early word"), settle(r, at - 20 * MINUTE, task, "early answer");
    tell(r, at - 5 * MINUTE, task, "late word"), settle(r, at - 5 * MINUTE, task, "late answer");
    r.store.run("insert into effects (key, kind, ref, state, data, began) values (?, 'review', ?, 'done', '{}', ?)", `${task}#1:review:${task === one ? 2 : 1}`, `${task}#1`, T0 + at - 10 * MINUTE);
    if (task !== one) r.on(at, "review.ended", `${task}#1:review:1`, { reviewed: true, send: "The review found a problem." });
  }
  escaped(r, bug, name("q/mend")), reviewed(r, one, 21 * HOUR, 9, PASSES), r.land(40 * HOUR, good, { "src/good.js": numbered(4, "good") });
  await r.pick();
  const told = Object.fromEntries(cases("t").map((c) => [c.task, c.about])), lines = (task: string): string[] => told[task].split("\n").filter((l) => l.startsWith("- "));
  const early = ["- The orchestrator: early word", "- Which? The orchestrator chose: early answer"];
  assert.deepEqual([lines(bug), lines(one)], [early, early]);
  assert.deepEqual(lines(good), [early[0], "- The orchestrator: late word", early[1], "- Which? The orchestrator chose: late answer"], "what it was allowed to do until it landed");
});

test("a choice that was made otherwise later is told as it stood then", async (t) => {
  const r = rig(t), bug = name("s/bug");
  r.plan(HOUR / 4, bug), settle(r, HOUR / 3, bug, "round down");
  escaped(r, bug, name("q/mend"));
  r.store.run("update decisions set answer = 'round up, or THE BUG stays', by = 'owner' where task = ?", bug), r.on(9 * HOUR, "decision.changed", `${bug}!round down`, { answer: "round up, or THE BUG stays", by: "owner" });
  await r.pick();
  assert.match(cases("t")[0].about, /# Settled while it was built\n\n- Which\? The orchestrator chose: round down$/);
});

test("one whose task was given other words later, and whose earlier ones are gone, is no case", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), good = name("c/good");
  escaped(r, bug, name("q/mend")), reviewed(r, one, 21 * HOUR, 9, PASSES), r.land(40 * HOUR, good, { "src/good.js": numbered(4, "good") });
  for (const task of [bug, one, good]) edit(r, 50 * HOUR, task, { brief: "THE BUG" });
  const got = await r.pick();
  assert.deepEqual([cases("t"), got.passed.out[UNTOLD], got.caught.out[UNTOLD]], [[], 1, 1]);
  escaped(r, name("s/other"), name("q/too"), 60 * HOUR);
  assert.deepEqual([(await r.pick()).clean.out[UNTOLD], cases("t").map((c) => c.group)], [2, ["passed"]], "the good one, and the one that was mended before it landed");
});

test("cases from before reviewers were told the plan are given it once, and are not read until then", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), good = name("c/good"), lost = name("s/lost");
  escaped(r, bug, name("q/mend")), reviewed(r, one, 21 * HOUR, 9, PASSES), reviewed(r, lost, 31 * HOUR, 11, PASSES), r.land(40 * HOUR, good, { "src/good.js": numbered(4, "good") });
  await r.pick(10 * DAY, { passed: 15, caught: 15, clean: 1 });
  const file = join(examFolder("t", "bank"), "cases.json"), now = cases("t"), old = now.map(({ plan: _, ...c }) => ({ ...c, about: "the commit message" }));
  assert.deepEqual(new Set(now.map((c) => c.group)), new Set(["passed", "caught", "clean"]));
  writeFileSync(file, JSON.stringify(old)), edit(r, 50 * HOUR, lost, { brief: "THE BUG" });
  assert.throws(() => chosen("t", { hidden: false, cases: 20 }), /some cases do not say yet what their tasks asked for/);
  await r.pick(10 * DAY, { passed: 1, caught: 1, clean: 1 });
  assert.deepEqual(cases("t"), now.map((c) => (c.task === lost ? { ...old.find((o) => o.id === c.id), spoiled: UNTOLD } : c)));
  assert.ok(!chosen("t", { hidden: false, cases: 20 }).some((c) => c.task === lost));
  const kept = readFileSync(file, "utf8");
  edit(r, 51 * HOUR, bug, { brief: "THE BUG" }), await r.pick(10 * DAY, { passed: 1, caught: 1, clean: 1 });
  assert.equal(readFileSync(file, "utf8"), kept);
});

test("a bug that is no longer read leaves its partner, and the one that comes in its place gets one of its own", async (t) => {
  const r = rig(t), bug = name("s/bug"), want = { passed: 1, caught: 0, clean: 1 };
  escaped(r, bug, name("q/mend")), r.land(20 * HOUR, name("c/good"), { "src/good.js": numbered(4, "good") });
  await r.pick(10 * DAY, want);
  const file = join(examFolder("t", "bank"), "cases.json");
  writeFileSync(file, JSON.stringify(cases("t").map(({ plan: _, ...c }) => c))), edit(r, 50 * HOUR, bug, { brief: "THE BUG" });
  const next = name("s/next");
  r.land(60 * HOUR, next, { "src/n.js": numbered(4, "bad") }), r.finding("q/next", r.land(61 * HOUR, "q/next", { "src/n.js": numbered(4, "right") }, FAULT), { state: "proven" });
  r.land(62 * HOUR, name("c/fine"), { "src/fine.js": numbered(4, "fine") });
  const got = await r.pick(20 * DAY, want);
  assert.deepEqual(cases("t").map((c) => [c.id, c.spoiled]), [["1", UNTOLD], ["1-clean", undefined], ["2", undefined], ["2-clean", undefined]]);
  assert.deepEqual([got.passed.missing, got.clean.missing], [0, 0]);
});

test("a bug that is no longer read takes no clean change for itself", async (t) => {
  const r = rig(t), bug = name("s/bug"), next = name("s/next"), file = join(examFolder("t", "bank"), "cases.json");
  escaped(r, bug, name("q/mend")), await r.pick(10 * DAY, { passed: 1, caught: 0, clean: 0 });
  writeFileSync(file, JSON.stringify(cases("t").map(({ plan: _, ...c }) => c))), edit(r, 50 * HOUR, bug, { brief: "THE BUG" });
  r.land(60 * HOUR, next, { "src/n.js": numbered(4, "bad") }), r.finding("q/next", r.land(61 * HOUR, "q/next", { "src/n.js": numbered(4, "right") }, FAULT), { state: "proven" });
  r.land(62 * HOUR, name("c/fine"), { "src/fine.js": numbered(4, "fine") });
  await r.pick(20 * DAY, { passed: 1, caught: 0, clean: 1 });
  assert.deepEqual(cases("t").map((c) => c.id), ["1", "2", "2-clean"]);
});

test("the hard cases and what the builder tried are told too, but not where a test kept them from the task", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), hard = `Add it up.${under([hardWords(["large: a site with many pages"])])}`, project = { ...r.project, planning: { ...r.project.planning!, hard: true } } as Project;
  for (const task of [bug, one]) r.plan(HOUR / 4, task, hard);
  r.on(HOUR / 3, "hard.tried", bug, { kind: "large", ran: "node big.js", saw: "it held" }), r.on(HOUR / 3, "part.side", one, { part: "hard", has: false });
  escaped(r, bug, name("q/mend")), reviewed(r, one, 21 * HOUR, 9, PASSES);
  r.on(22 * HOUR, "hard.tried", bug, { kind: "large", ran: "node big.js", saw: "THE BUG" });
  await pick(project, r.store);
  const told = Object.fromEntries(cases("t").map((c) => [c.task, c]));
  assert.equal(told[bug].plan, hard);
  assert.match(told[bug].about, /# What its builder tried[^]*- large: ran node big\.js\n {2}saw it held$/);
  assert.deepEqual([told[one].plan, told[one].about], ["Add it up.", `${one.split("/")[1]}\n\nAdd it up.`]);
});

test("where the rule of the hard cases was switched off when a change was read, its reader is told none", async (t) => {
  const r = rig(t), bug = name("s/bug"), one = name("s/one"), hard = `Add it up.${under([hardWords(["large: a site with many pages"])])}`, project = { ...r.project, planning: { ...r.project.planning!, hard: true } } as Project;
  for (const task of [bug, one]) r.plan(HOUR / 4, task, hard);
  escaped(r, bug, name("q/mend")), r.on(20 * HOUR, "planning.switched", "hard", { on: false, by: "owner" }), r.on(20 * HOUR, "hard.tried", one, { kind: "large", ran: "node big.js", saw: "it held" }), reviewed(r, one, 21 * HOUR, 9, PASSES), r.on(22 * HOUR, "planning.switched", "hard", { on: true, by: "owner" });
  await pick(project, r.store);
  const told = Object.fromEntries(cases("t").map((c) => [c.task, c]));
  assert.deepEqual([told[bug].plan, told[one].plan, told[one].about], [hard, "Add it up.", `${one.split("/")[1]}\n\nAdd it up.`]);
});

test("a log with nothing in it gives no case and no fault", async (t) => {
  const r = rig(t);
  git(r.app, T0, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.deepEqual(await r.pick(), { passed: { there: 0, missing: 15, out: {} }, caught: { there: 0, missing: 15, out: {} }, clean: { there: 0, missing: 30, out: {}, small: 0 } });
  assert.deepEqual([cases("t"), existsSync(commits("t"))], [[], false]);
  const out: string[] = [];
  mkdirSync(r.project.work, { recursive: true }), r.store.run(`vacuum into '${join(r.project.work, "harness.db")}'`);
  assert.equal(await command([join(r.app, "../harness.json"), "pick", "--bugs", "5"], (x) => void out.push(x)), 0);
  assert.deepEqual(out, ["0 bugs that got past the reviewers, 3 missing", "0 bugs that a reviewer caught, 2 missing", "0 clean changes, 5 missing", "0 of them are hidden"]);
});
