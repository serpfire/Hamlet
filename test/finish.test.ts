// A tracker item is closed as done on proof alone: commits that are live, the owner's own word, or the answer to a card that names it. What is not
// proven stays open, and what the owner answered is written on it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, Refused } from "../src/engine.ts";
import { Finish } from "../src/finish.ts";
import { switchPower } from "../src/powers.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Rulings } from "../src/rulings.ts";
import { Runner } from "../src/runner.ts";
import { Shelf } from "../src/shelf.ts";
import { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const WHY = "it asks for exactly what this proof shows", CARD = "s/a?1";
const says = (words: RegExp) => (error: Error) => error instanceof Refused && words.test(error.message);
const part = (id: string, status: string) => ({ id, title: `Part ${id}`, dependency_type: "parent-child", status });

/** A project with one deploy for app/, a tracker behind a stand-in for its command, and a second reader that says what the test wants. */
function hamlet(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "finish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: join(dir, "repo"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_COMMITTER_DATE: "2026-12-29T11:00:00Z" } }).trim();
  mkdirSync(join(dir, "repo"));
  git("init", "-q", "--bare", "-b", "main", "../origin.git"), git("clone", "-q", "../origin.git", "."), git("commit", "-q", "--allow-empty", "-m", "start"), git("push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", sources: ["bead"], deploys: [{ name: "site", run: "true", paths: ["app/**"] }] }));
  const project = readProject(join(dir, "harness.json")), clock = { now: Date.parse("2026-12-29T12:00:00Z") }, store = new Store(":memory:", () => (clock.now += 1000));
  const engine = new Engine(store, project.rules), repo = new Repo(project), queue = new Queue(engine, repo, {} as never);
  const beads: Record<string, any> = {
    "bd-1": { id: "bd-1", title: "The first report is quick", description: "Done when a new team sees its report in 5 minutes or less.", status: "open", comments: [{ created_at: "2026-12-04", author: "t", text: "counted from sign-up" }] },
    "bd-2": { id: "bd-2", title: "Epic", description: "All of setup", status: "open", dependents: [part("bd-3", "open")] }, "bd-3": { id: "bd-3", title: "Part", status: "open", parent: "bd-2" },
  };
  const ran: string[][] = [], asked: string[] = [], read = { ok: true, during: (): void => {}, stop: false };
  const sources = new Sources(engine, queue, repo, async (_, args) => {
    if (args[0] === "show") return JSON.stringify(args.slice(1).filter((a) => beads[a]).map((id) => beads[id]));
    ran.push([...args]);
    if (args[0] === "close") (beads[args[1]].status = "closed", beads[args[1]].close_reason = args[3]);
    if (args[0] === "reopen") beads[args[1]].status = "open";
    if (args[0] === "close" && read.stop) throw new Error("Hamlet stopped here");
    return "";
  });
  const reviews = { judgeText: async (_: string, prompt: string) => (asked.push(prompt), read.during(), { ok: read.ok, why: read.ok ? "all of it is shown" : "it took 8 minutes, and the limit is 5" }) };
  const rulings = new Rulings(engine, queue, repo, reviews as never), shelf = new Shelf(engine, sources, rulings, reviews), finish = new Finish(engine, project, repo, sources, shelf, rulings, reviews);
  const tools = makeTools(engine, queue, project, {} as never, {} as never, undefined, sources, undefined, undefined, rulings, undefined, undefined, undefined, undefined, undefined, shelf, undefined, undefined, finish);
  const lines: string[] = [], runner = new Runner(engine, {} as never, { close: (e, signal) => finish.carry(e, signal), chat: async (e) => (lines.push(JSON.parse(e.data).text), engine.finish(e.key, () => {})) });
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'done')"), store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values ('s/a', 's', 'a', 'A', 'b', '[]', '[]', 'build', 'done')");
  const commit = (path: string, push = true, words = `Change ${path}`): string => {
    mkdirSync(join(dir, "repo", path, ".."), { recursive: true }), writeFileSync(join(dir, "repo", path), `${store.now()}`);
    git("add", path), git("commit", "-qm", words), push && git("push", "-q", "origin", "HEAD:main");
    return git("rev-parse", "HEAD");
  };
  const ask = (more: object = {}) => callTool(tools, "ask_owner", { about: "s/a", question: "How long does a sign-up take?", options: ["5 minutes or less", "Longer"], recommended: "5 minutes or less", effects: ["none", "none"], checked: "no record of it is anywhere yet", part: "step", closes: ["bd-1"], passes: "5 minutes or less", ...more }, "orchestrator");
  const answer = (words: string, by = "owner") => (store.event("decision.channel", CARD, { via: "page", by }), engine.answer(CARD, words, by));
  const done = (proof: object, by = "orchestrator", item = "bd-1") => finish.done({ item, why: WHY, ...proof }, by);
  return { store, engine, git, finish, beads, ran, asked, read, sources, shelf, runner, lines, commit, ask, answer, done, tools,
    live: (head: string) => store.event("deploy.live", "site", { batch: 1, head }), says: (text: string) => store.event("chat.line", "orchestrator", { from: "owner", text }), closing: () => ran.filter((r) => r[0] === "close").map((r) => r[3]) };
}

test("an item is closed on a commit that is live, with the commit in the reason, the owner is told, and it can be opened again", async (t) => {
  const s = hamlet(t), sha = s.commit("app/a.js");
  await assert.rejects(s.done({ commits: [sha] }), says(/on main and not live yet: no site deploy/));
  s.live(s.commit("docs/later.md"));
  await s.done({ commits: [sha.slice(0, 9)] });
  assert.equal(s.beads["bd-1"].status, "closed");
  assert.match(s.closing()[0], new RegExp(`^Live as ${sha.slice(0, 12)}\\. it asks for exactly`));
  assert.match(s.asked[0], /Done when a new team sees[^]*counted from sign-up[^]*Change app\/a\.js/);
  assert.match(s.store.one("select data from events where type = 'power.used'")!.data, /close-done.*is closed as done\. Live as/);
  await s.shelf.back("bd-1", "it broke again", "orchestrator");
  assert.equal(s.beads["bd-1"].status, "open");
});

test("a commit that is not on main, was taken back out, or is not there is no proof, and nobody is asked", async (t) => {
  const s = hamlet(t), out = s.commit("app/a.js"), aside = s.commit("app/b.js", false);
  s.live(aside);
  await assert.rejects(s.done({ commits: [aside] }), says(/is not on main/));
  s.store.run("insert into cars (task, sha, state, landed) values ('s/a', 'x', 'reverted', ?)", out);
  await assert.rejects(s.done({ commits: [out] }), says(/was taken back out of the app, or is being worked on again \(s\/a\)/));
  await assert.rejects(s.done({ commits: ["abcdef123"] }), says(/no one commit/));
  await assert.rejects(s.done({ commits: ["--all"] }), says(/not a commit's id/));
  await assert.rejects(s.done({}), says(/give the proof/));
  assert.deepEqual([s.ran, s.asked], [[], []]);
});

test("a change taken out while it is read closes nothing", async (t) => {
  const s = hamlet(t), sha = s.commit("app/a.js");
  s.live(sha), s.read.during = () => void s.store.run("insert into cars (task, sha, state, landed) values ('s/a', 'x', 'reverted', ?)", sha);
  await assert.rejects(s.done({ commits: [sha] }), says(/taken back out/));
  assert.deepEqual(s.ran, []);
});

test("files that no deploy covers are named to the second reader, with the live steps run since", async (t) => {
  const s = hamlet(t), sha = s.commit("jobs/night.js");
  s.store.event("live.ended", "live:1", { step: "deploy-jobs", what: "go", outcome: "ok" });
  await s.done({ commits: [sha] });
  assert.match(s.asked[0], /no deploy covers[^]*jobs\/night\.js[^]*deploy-jobs, go: ok/);
});

test("The owner's own words in the chat close an item, and words the owner did not write do not", async (t) => {
  const s = hamlet(t);
  await assert.rejects(s.done({ words: "close bd-1" }), says(/[Tt]he owner has written no such words/));
  s.says("Close bd-1, my walk proved it");
  await s.done({ words: "Close bd-1" });
  assert.match(s.closing()[0], /^Done\. [Tt]he owner wrote in the chat on 2026-12-29: "Close bd-1, my walk proved it"\./);
});

test("an answer that passes closes the items its card names, with nobody asking for it", async (t) => {
  const s = hamlet(t);
  await s.ask(), s.answer("3 minutes, and nothing was in the way");
  await s.runner.untilIdle();
  assert.equal(s.beads["bd-1"].status, "closed");
  assert.match(s.closing()[0], /^Done\. [Tt]he owner answered the card s\/a\?1 on 2026-12-29: "3 minutes, and nothing was in the way"\./);
  assert.match(s.asked[0], /proven when: 5 minutes or less/);
  assert.match(s.lines.join("\n"), /Hamlet itself sees now whether this finishes bd-1[^]*On [Tt]he owner's answer to s\/a\?1: bd-1 is closed as done/);
});

test("an answer that misses the limit leaves the item open, with the answer and why written on it", async (t) => {
  const s = hamlet(t);
  s.read.ok = false, await s.ask(), s.answer("8 minutes");
  await s.runner.untilIdle();
  assert.equal(s.beads["bd-1"].status, "open");
  assert.equal(s.asked.length, 1, "the same answer is not read twice");
  assert.deepEqual(s.ran.map((r) => r.slice(0, 3)), [["comments", "add", "bd-1"]]);
  assert.match(s.ran[0][3], /"8 minutes"\. bd-1 stays open\. .*the limit is 5/);
  assert.match(s.lines.at(-1)!, /stays open[^]*The answer is written on it\. Start what is missing/);
});

test("an answer is read again when the owner writes meanwhile or the reader fails, and is given up aloud after three tries", async (t) => {
  const s = hamlet(t);
  let n = 0;
  s.read.during = () => { if ((n += 1) === 1) s.says("one more thing"); };
  await s.ask(), s.answer("3 minutes"), await s.runner.untilIdle();
  assert.deepEqual([n, s.beads["bd-1"].status], [2, "closed"]);
  const f = hamlet(t);
  f.read.during = () => { throw new Error("no reader is there"); };
  await f.ask(), f.answer("3 minutes"), await f.runner.untilIdle();
  assert.deepEqual([f.asked.length, f.beads["bd-1"].status], [3, "open"]);
  assert.match(f.lines.at(-1)!, /bd-1 could not be closed: no reader is there/);
});

test("an answer that a session passes on closes nothing by itself", async (t) => {
  const s = hamlet(t);
  await s.ask(), s.answer("3 minutes", "relay:abc"), await s.runner.untilIdle();
  assert.deepEqual([s.asked, s.beads["bd-1"].status], [[], "open"]);
});

test("a step put to the owner says what its answer can finish, what passes, and names nothing that no answer can close", async (t) => {
  const s = hamlet(t);
  await assert.rejects(async () => s.ask({ closes: undefined }), says(/closes names the tracker items/));
  await assert.rejects(async () => s.ask({ passes: "" }), says(/passes says/));
  await assert.rejects(async () => s.ask({ closes: ["bd-2"] }), says(/open parts, so no answer closes it: bd-3/));
  s.beads["bd-1"].status = "closed";
  await assert.rejects(async () => s.ask(), says(/closed already/));
  await s.ask({ closes: ["none"], passes: undefined });
  s.answer("Longer"), await s.runner.untilIdle();
  assert.deepEqual([s.ran, s.asked], [[], []]);
});

test("an epic stays open while a part is open or put off, and closes once all are closed", async (t) => {
  const s = hamlet(t);
  s.says("close bd-2");
  for (const [status, words] of [["open", /open parts: bd-3/], ["deferred", /parts that are not done: bd-3/]] as const) {
    s.beads["bd-3"].status = s.beads["bd-2"].dependents[0].status = status;
    await assert.rejects(s.done({ words: "close bd-2" }, "orchestrator", "bd-2"), says(words));
  }
  s.beads["bd-3"].status = s.beads["bd-2"].dependents[0].status = "closed";
  await s.done({}, "orchestrator", "bd-2");
  assert.match(s.closing()[0], /^Done\. All 1 of its parts are closed\./);
});

test("a task that goes live closes its item, but not one with a part that is still open", async (t) => {
  const s = hamlet(t), bead = s.sources.all.get("bead")!;
  await bead.tell("bd-2", "landed", "Landed as abc: A");
  assert.deepEqual([s.beads["bd-2"].status, s.ran.map((r) => r[3])], ["open", ["Landed as abc: A. It stays open, since parts of it are not done: bd-3"]]);
  await bead.tell("bd-1", "landed", "Landed as abc: A");
  assert.equal(s.beads["bd-1"].status, "closed");
});

test("only the orchestrator closes, while the owner has it switched on, and not what is being built", async (t) => {
  const s = hamlet(t);
  s.says("close bd-1");
  await assert.rejects(s.done({ words: "close bd-1" }, "session:x"), says(/orchestrator's own/));
  switchPower(s.store, "close-done", false, "owner");
  await assert.rejects(s.done({ words: "close bd-1" }), says(/switched this off/));
  switchPower(s.store, "close-done", true, "owner"), s.store.run("update tasks set source = 'bead:bd-1', state = 'running'");
  await assert.rejects(s.done({ words: "close bd-1" }), says(/is running and finishes bd-1/));
  assert.deepEqual(s.ran, []);
});

test("a commit that a later one took back out is no proof, however it was taken out", async (t) => {
  for (const words of [(sha: string) => `This reverts commit ${sha}.`, (sha: string) => `Harness-Undo: batch 2 s/a\nHarness-Revert: batch 1 ${"0".repeat(40)} ${sha.slice(0, 12)}`, (sha: string) => `Harness-Revert: batch 1 ${sha} whole`, (sha: string) => `Harness-Revert: batch 1 ${sha} ${sha.slice(0, 12)}`]) {
    const s = hamlet(t), sha = s.commit("app/a.js");
    s.store.run("insert into batches (id, cars, state, base) values (1, '[]', 'done', ?)", s.git("rev-parse", `${sha}^`));
    s.git("commit", "-q", "--allow-empty", "-m", `Taken out\n\n${words(sha)}`), s.git("push", "-q", "origin", "HEAD:main"), s.live(s.git("rev-parse", "HEAD"));
    await assert.rejects(s.done({ commits: [sha] }), says(/taken back out/));
  }
  const s = hamlet(t), sha = s.commit("app/a.js");
  s.live(sha), s.store.run("insert into cars (task, sha, state, landed) values ('s/a', 'x', 'ejected', ?)", sha);
  await assert.rejects(s.done({ commits: [sha] }), says(/taken back out/));
});

test("a commit whose neighbour in its batch was taken out still counts", async (t) => {
  const s = hamlet(t), other = s.commit("app/b.js"), sha = s.commit("app/a.js");
  s.git("commit", "-q", "--allow-empty", "-m", `Taken out\n\nHarness-Revert: batch 1 ${sha} ${other.slice(0, 12)}`), s.git("push", "-q", "origin", "HEAD:main"), s.live(s.git("rev-parse", "HEAD"));
  await s.done({ commits: [sha] });
  assert.equal(s.beads["bd-1"].status, "closed");
});

test("the reader sees what the item keeps apart from its text, and how each part was closed", async (t) => {
  const s = hamlet(t);
  s.beads["bd-2"].acceptance_criteria = "no error in a week", s.beads["bd-2"].dependents[0].status = "closed", Object.assign(s.beads["bd-3"], { status: "closed", close_reason: "dropped, not needed" });
  await s.done({}, "orchestrator", "bd-2");
  assert.match(s.asked[0], /# Done when\n\nno error in a week[^]*bd-3: Part\. Closed as: dropped, not needed/);
});

test("an item that was put off closes when it proves done", async (t) => {
  const s = hamlet(t);
  s.beads["bd-1"].status = "deferred", await s.ask(), s.answer("3 minutes"), await s.runner.untilIdle();
  assert.equal(s.beads["bd-1"].status, "closed");
});

test("The owner writing during every one of the first readings uses up no try", async (t) => {
  const s = hamlet(t);
  let n = 0;
  s.read.during = () => { if ((n += 1) < 6) s.says(`line ${n}`); };
  await s.ask(), s.answer("3 minutes"), await s.runner.untilIdle();
  assert.deepEqual([n, s.beads["bd-1"].status], [6, "closed"]);
});

test("a card's answer waits for a reading that goes on, and then still counts", async (t) => {
  const s = hamlet(t);
  await s.ask(), s.says("close bd-1"), s.read.ok = false;
  s.read.during = () => { s.read.during = () => { s.read.ok = true; }; };
  const by = s.done({ words: "close bd-1" }).catch((e: Error) => e);
  s.answer("3 minutes");
  await Promise.all([by, s.runner.untilIdle()]);
  assert.equal(s.beads["bd-1"].status, "closed");
});

test("a stop right after the tracker closed it is recorded by the next try, and it can still be opened again", async (t) => {
  const s = hamlet(t);
  s.read.stop = true, await s.ask(), s.answer("3 minutes"), await s.runner.untilIdle();
  assert.equal(s.asked.length, 1);
  assert.equal(s.store.one("select count(*) n from events where type = 'power.used'")!.n, 1);
  assert.match(s.lines.at(-1)!, /bd-1 is closed as done/);
  await s.shelf.back("bd-1", "it broke", "orchestrator");
  assert.equal(s.beads["bd-1"].status, "open");
});

test("a commit is no proof once the merge or the pull request that brought it in was taken back out", async (t) => {
  for (const words of [(merge: string) => `This reverts commit ${merge}, reversing changes.`, () => "Reverts acme/shop#41"]) {
    const s = hamlet(t), sha = (s.git("checkout", "-q", "-b", "side"), s.commit("app/a.js", false));
    s.git("checkout", "-q", "-"), s.git("merge", "-q", "--no-ff", "side", "-m", "Merge pull request #41 from acme/side"), s.git("push", "-q", "origin", "HEAD:main"), s.live(s.git("rev-parse", "HEAD"));
    s.read.ok = false, await assert.rejects(s.done({ commits: [sha] }), says(/does not find it finished/));
    s.git("commit", "-q", "--allow-empty", "-m", `Revert\n\n${words(s.git("rev-parse", "HEAD"))}`), s.git("push", "-q", "origin", "HEAD:main"), s.live(s.git("rev-parse", "HEAD"));
    await assert.rejects(s.done({ commits: [sha] }), says(/taken back out/));
  }
});

test("a commit that landed as a pull request of its own goes by that number, and not by the next merge's", async (t) => {
  for (const [number, out] of [[41, false], [40, true]] as const) {
    const s = hamlet(t), sha = s.commit("app/a.js", true, "A change (#40)");
    s.git("checkout", "-q", "-b", "side"), s.commit("app/b.js", false), s.git("checkout", "-q", "-"), s.git("merge", "-q", "--no-ff", "side", "-m", "Merge pull request #41 from acme/side");
    s.git("commit", "-q", "--allow-empty", "-m", `Revert\n\nReverts acme/shop#${number}`), s.git("push", "-q", "origin", "HEAD:main"), s.live(s.git("rev-parse", "HEAD"));
    if (out) await assert.rejects(s.done({ commits: [sha] }), says(/taken back out/));
    else await s.done({ commits: [sha] });
  }
});
