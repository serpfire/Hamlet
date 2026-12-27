import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Checks } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { keepSession } from "../src/plans.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { kindOf } from "../src/trial.ts";
import { lines, sizeOf, table } from "../src/trial-report.ts";

const TEXT = "Write the least code.";

function rig(t: TestContext, each: number) {
  const dir = mkdtempSync(join(tmpdir(), "trial-")), repoDir = join(dir, "repo");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(repoDir, "a"), "1\n"), git(repoDir, "add", "-A"), git(repoDir, "commit", "-qm", "start"), git(repoDir, "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "RULES.md"), TEXT);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", trial: { name: "least", rules: "RULES.md", each }, rules: { oneWay: { touches: [], paths: ["guard/**"] } } }));
  const project = readProject(join(dir, "harness.json"));
  let now = 1000;
  const store = new Store(":memory:", () => now), engine = new Engine(store, project.rules), repo = new Repo(project), seen = new Map<string, string>();
  const run = async (call: WorkerCall) => (seen.set(call.attempt, call.prompt), { ok: true, text: "done", tokens: 1, turns: 1 });
  const learning = new Learning(engine), ports = makePorts({ engine, learning, project, repo, checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
  const add = (keys: readonly string[], more: object = {}): void => engine.createSwarm(keys[0], "g", keys.map((key) => ({ key, title: `Do ${key}`, brief: "b", deps: [], files: [`src/${key}`], checks: ["true"], ...more })));
  /** Builds one turn and says whether its agent was given the rules. */
  const turn = async (task: string, over: object = {}): Promise<boolean> => {
    const row = store.one("select * from tasks where id = ?", task)!, attempt = `${task}#1`;
    await ports.turn({ key: `${attempt}:turn:1`, attempt, task, swarm: row.swarm, provider: "claude", turn: 1, first: true, resumed: false, title: row.title, brief: row.brief, files: JSON.parse(row.files), checks: ["true"], messages: [], ...over }, new AbortController().signal);
    return seen.get((over as { attempt?: string }).attempt ?? attempt)!.includes(TEXT);
  };
  const entered = (): any[] => store.all("select ref, data from events where type = 'trial.entered' order by seq").map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));
  return { seen, learning, dir, repoDir, git, project, store, engine, add, turn, entered, later: (ms: number) => (now += ms) };
}

test("every second suitable task gets the rules, until each side has enough", async (t) => {
  const r = rig(t, 2);
  r.add(["a", "b", "c", "d", "e"]);
  const got: boolean[] = [];
  for (const key of ["a", "b", "c", "d", "e"]) got.push(await r.turn(`a/${key}`));
  assert.deepEqual(got, [true, false, true, false, false]);
  assert.deepEqual(r.entered().map((e) => [e.ref, e.has]), [["a/a", 1], ["a/b", 0], ["a/c", 1], ["a/d", 0]], "the fifth is outside the trial, and that is not taken for a task without the rules");
});

test("a task keeps its side in later sessions and attempts, and one begun before the trial never joins", async (t) => {
  const r = rig(t, 2);
  r.add(["a", "b", "c"]);
  assert.equal(await r.turn("a/c", { resumed: true }), false);
  assert.equal(await r.turn("a/c", { attempt: "a/c#2" }), false);
  assert.equal(r.entered().length, 0);
  assert.equal(await r.turn("a/a"), true);
  assert.equal(await r.turn("a/b"), false);
  assert.equal(await r.turn("a/a", { attempt: "a/a#2" }), true);
  assert.equal(await r.turn("a/b", { attempt: "a/b#2" }), false);
  assert.equal(await r.turn("a/a", { attempt: "a/a#3", resumed: true }), true);
  assert.equal(r.entered().length, 2);
  writeFileSync(join(r.dir, "RULES.md"), "");
  assert.equal(await r.turn("a/a", { attempt: "a/a#4" }), false, "an emptied file ends it at once");
  assert.equal(r.store.one("select 1 from events where type = 'trial.no-rules'"), undefined);
  rmSync(join(r.dir, "RULES.md"));
  await r.turn("a/a", { attempt: "a/a#5" });
  assert.equal(r.store.one("select ref from events where type = 'trial.no-rules'")!.ref, "a/a", "a file that is not there is said");
});

test("the sides are even within each kind of work", async (t) => {
  const r = rig(t, 10);
  r.add(["a", "b"]);
  r.add(["q"], { kind: "quick", files: ["**"] });
  r.add(["r"], { kind: "quick", files: ["**"] });
  const got = [await r.turn("a/a"), await r.turn("q/q"), await r.turn("r/r"), await r.turn("a/b")];
  assert.deepEqual(got, [true, false, true, false]);
  assert.deepEqual(r.entered().map((e) => e.kind), ["other", "quick", "quick", "other"]);
});

test("urgent work and work on sign-in, billing or deleting data stays out", (t) => {
  const { project } = rig(t, 1), of = (more: object) => kindOf({ kind: "build", title: "Show the total", brief: "In the header.", files: ["src/a.js"], ...more }, project);
  assert.equal(of({}), "other");
  assert.equal(of({ title: "Explain the signal" }), "other");
  assert.equal(of({ brief: "Its author wrote plans/2026-12-20-totals.md." }), "other");
  assert.equal(of({ kind: "quick", files: ["**"] }), "quick");
  assert.equal(kindOf({ kind: "build", title: "t", brief: "b", files: ["ui/a.vue"] }, { ...project, preview: { paths: ["ui/**"] } as any }), "screen");
  for (const title of ["Urgent: fix the header", "Sign-in fails on a phone", "Fix signup", "Log in twice", "Refresh the OAuth grant", "Stripe answers late", "Change the prices", "Deleting a website", "Purge old rows", "Drop the table", "Migrate the store", "Offer three plans", "What a view-only member sees"]) assert.equal(of({ title }), null, title);
  for (const kind of ["docs", "test", "cleanup"]) assert.equal(of({ kind }), null, kind);
  assert.equal(of({ files: ["src/a.js", "guard/x.js"] }), null, "a guarded path");
  for (const file of ["src/lib/api-token.js", "src/router.js", "db/migrations/1.sql"]) assert.equal(of({ files: [file] }), null, file);
  assert.equal(of({ brief: "The team's rows.\n\nThe role is read here, the role is kept there, and no role is added." }), null, "said again and again");
  const quick = (brief: string) => of({ kind: "quick", files: ["**"], brief });
  assert.equal(quick("The list is slow.\n\nIt starts paid AI work, so do not press it. Delete nothing, and make no migration."), "quick", "a passing word keeps nobody out");
  assert.equal(quick("Make it faster, with no migration."), "quick");
  assert.equal(quick("Make it faster, with a migration."), null);
  assert.equal(quick("The list is slow.\n\nChange guard/x.js:12 to match."), null, "a guarded path its brief names");
});

test("a trial that is not written whole stops the service", (t) => {
  const { dir } = rig(t, 1), file = join(dir, "harness.json");
  const read = (trial: object) => (writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", trial })), readProject(file));
  for (const trial of [{}, { name: "x", rules: "RULES.md" }, { name: "x", rules: "RULES.md", each: 0 }, { name: "", rules: "RULES.md", each: 1 }]) assert.throws(() => read(trial), /trial needs a name/);
  assert.equal(read({ name: "x", rules: "RULES.md", each: 1 }).trial!.rules, join(dir, "RULES.md"));
});

test("the report sets both sides beside earlier work of the same kinds", async (t) => {
  const r = rig(t, 5), { store } = r;
  const spent = (task: string, ms: number, tokens: number): void => void store.run("insert into effects (key, kind, ref, data, state, queued, began, ended, tokens) values (?, 'turn', ?, '{}', 'done', 0, 0, ?, ?)", `${task}:${ms}`, `${task}#1`, ms, tokens);
  r.add(["old", "older", "price"]);
  store.run("update tasks set title = 'Change the prices' where id = 'old/price'");
  for (const key of ["old", "older", "price"]) store.event("task.started", `old/${key}`), store.run("update tasks set state = 'done' where id = ?", `old/${key}`);
  store.run("update events set at = 1 where ref = 'old/older' and type = 'task.started'");
  spent("old/old", 600_000, 9000);
  r.later(86_400_000);
  r.add(["a", "b"]);
  await r.turn("a/a"), await r.turn("a/b");
  spent("a/a", 120_000, 2000), spent("a/a", 60_000, 1000), spent("a/b", 240_000, 5000);
  store.run("update tasks set state = 'done' where id = 'a/a'");
  store.event("checks.ended", "a/a#1:check:1", { ok: false }), store.event("checks.ended", "a/a#1:check:2", { ok: true });
  store.event("review.ended", "a/a#1:review:1", { reviewed: true, send: "fix it" }), store.event("review.ended", "a/a#1:review:2", { reviewed: true });
  store.event("car.ejected", "a/a", { why: "a test failed" }), store.event("car.ejected", "a/a", { why: "It landed and was taken back out of main: x" });
  store.event("change.undone", "a/a", { why: "x", after: "fix" }), store.event("change.undone", "a/a", { why: "x", after: "out" });
  const base = r.git(r.repoDir, "rev-parse", "HEAD");
  mkdirSync(join(r.repoDir, "test")), writeFileSync(join(r.repoDir, "a"), "2\n3\n"), writeFileSync(join(r.repoDir, "test/a.js"), "1\n1\n1\n");
  r.git(r.repoDir, "add", "-A"), r.git(r.repoDir, "commit", "-qm", "change");
  store.run("insert into commits (task, base, sha) values ('a/a', ?, ?)", base, r.git(r.repoDir, "rev-parse", "HEAD"));
  store.run("insert into commits (task, base, sha) values ('old/old', ?, ?)", "0".repeat(40), "1".repeat(40));

  const all = lines(store.db, r.project, 1, (from, to) => sizeOf(r.repoDir, from, to));
  assert.deepEqual(all.map((l) => [l.side, l.task]), [["with", "a/a"], ["without", "a/b"], ["earlier", "old/old"]], "what began before the span, or is on prices, is left out");
  const { task, side, kind, state, ...rest } = all[0];
  assert.deepEqual(rest, { minutes: 3, turns: 2, tokens: 3000, red: 1, back: 1, out: 1, undone: 2, size: { added: 2, removed: 1, tests: 3 } });
  assert.equal(all[2].size, null, "git no longer holds it");
  const [, first, second, third] = table(all).split("\n");
  assert.equal(first, "with | all | 1 of 1 | 3 | 2 | 3 | 2 | 1 | 3 | 1 | 1 | 1 | 2");
  assert.equal(second, "without | all | 0 of 1 | - | - | - | - | - | - | 0 | 0 | 0 | 0", "one that is not finished is said and not counted");
  assert.equal(third, "earlier | all | 1 of 1 | 10 | 1 | 9 | - | - | - | 0 | 0 | 0 | 0");
});

test("both sides of a trial get the same memory, and a builder at work hears a new preference once", async (t) => {
  const r = rig(t, 1), memory = (id: string): string => /<project_memory>[\s\S]*<\/project_memory>/.exec(r.seen.get(id)!)![0];
  for (const w of ["Buttons stand on the left", "Dates are written in full", "No em dashes anywhere"]) r.learning.remember("preference", w, "owner");
  r.add(["a", "b"]);
  assert.deepEqual([await r.turn("a/a"), await r.turn("a/b")], [true, false]);
  assert.equal(memory("a/a#1"), memory("a/b#1"));
  assert.equal(memory("a/a#1").match(/<preference /g)!.length, 3);
  assert.deepEqual(r.store.all("select ref, json_extract(data, '$.ids') ids from events where type = 'memory.told'").map((e) => [e.ref, e.ids]), [["a/a#1", "[1,2,3]"], ["a/b#1", "[1,2,3]"]]);
  // Its session goes on, so only what is new is said, and only the first time.
  keepSession(r.store, "claude", "a/a#1")("x");
  const later = { turn: 2, first: false };
  r.learning.remember("preference", "Say <b>what changed</b> first", "owner");
  await r.turn("a/a", later);
  assert.match(r.seen.get("a/a#1")!, /<preferences>\n<preference id="4" [^>]*>Say &lt;b&gt;what changed&lt;\/b&gt; first<\/preference>\n<\/preferences>/);
  assert.doesNotMatch(r.seen.get("a/a#1")!, /Buttons stand/);
  await r.turn("a/a", later);
  assert.equal(r.seen.get("a/a#1"), "Carry on with your task.");
});
