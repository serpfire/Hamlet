// Where each open pull request stands, whatever its tasks are at.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import type { Learning } from "../src/learn.ts";
import { asProposed } from "../src/planning.ts";
import type { Plans } from "../src/plans.ts";
import { link, namesPull, numbersIn } from "../src/pulls.ts";
import { deleteSwarm } from "../src/swarms.ts";
import { github, pull, set, SETTINGS, shown } from "./pulls-rig.ts";
import { rig, task, write } from "./queue-rig.ts";

test("every state of a task is one state of its pull request, and only one that nothing brings is free", async (t) => {
  const { h } = set(t, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((n) => pull(n)));
  h.queue.pause("hold");
  h.engine.createSwarm("s", "g", Array.from({ length: 12 }, (_, i) => ({ ...task(`t${i + 2}`), pull: String(i + 2) })), true);
  const at = (n: number, state: string, car?: string, note = ""): void => {
    h.store.run("update tasks set state = ? where id = ?", state, `s/t${n}`);
    if (car) h.store.run("insert into cars (task, sha, state, note) values (?, 'abc', ?, ?)", `s/t${n}`, car, note);
  };
  at(3, "running"); at(4, "checking"); at(5, "done", "queued"); at(6, "done", "held", "needs the owner"); at(7, "done", "removed"); at(8, "failed"); at(9, "done", "reverted"); at(10, "dropped");
  at(11, "done", "removed", "x"); at(12, "done", "ejected", "it broke main\nand more"); at(13, "done", "batched");
  // What was taken out by hand still has its change. One without was found to have nothing of its own.
  [7, 11].forEach((n) => h.store.run("insert into commits (task, base, sha) values (?, 'b', 'abc')", `s/t${n}`));
  h.store.set("never.s/t11", "only for now: it lands after another");
  h.store.run("insert into batches (id, cars, state) values (1, '[]', 'checking')");
  h.store.run("update cars set batch = 1 where task = 's/t13'");
  const all = await shown(h);
  assert.deepEqual([...all].map(([n, i]) => [n, i.state]), [["1", "none"], ["2", "planned"], ["3", "building"], ["4", "checking"], ["5", "queued"], ["6", "waiting"], ["7", "parked"], ["8", "failed"], ["9", "parked"], ["10", "none"], ["11", "parked"], ["12", "parked"], ["13", "landing"]]);
  assert.deepEqual([...all.values()].filter((i) => !i.taken).map((i) => i.id), ["1", "10"]);
  assert.deepEqual([all.get("6")!.detail, all.get("11")!.detail, all.get("12")!.detail], ["needs the owner", "only for now: it lands after another", "it broke main"]);
  assert.match(all.get("5")!.detail, /paused: hold/);
  assert.match(all.get("13")!.detail, /batch 1/);
});

test("a task brings only the pull request it says, however many its words mention, and has to say when it names one", async (t) => {
  const { h, lead } = set(t, [pull(7), pull(8)]);
  const plan = (more: object) => ({ id: "s", goal: "g", tasks: [{ ...task("a"), brief: "Bring in pull request 7. It must not touch what PR #8 does", ...more }], draft: "yes" });
  await assert.rejects(lead("create_swarm", plan({})) as Promise<unknown>, /say in pull which one it brings/);
  await assert.rejects(lead("create_swarm", plan({ pull: "the seventh" })) as Promise<unknown>, /pull is the number/);
  await lead("create_swarm", plan({ pull: "7" }));
  assert.deepEqual([...(await shown(h))].map(([n, i]) => [n, i.state]), [["7", "planned"], ["8", "none"]]);
  await lead("brings_pull", { task: "s/a", pull: "#8" });
  assert.deepEqual([...(await shown(h))].map(([n, i]) => [n, i.state]), [["7", "none"], ["8", "planned"]]);
  await lead("brings_pull", { task: "s/a", pull: "none" });
  assert.deepEqual([...(await shown(h)).values()].map((i) => i.state), ["none", "none"]);
  // An address may be another repository's, and landing would close the one here with that number.
  assert.equal(numbersIn("https://github.com/vuejs/core/pull/7"), null);
  await assert.rejects(lead("create_swarm", { ...plan({ source: "pull:https://github.com/o/r/pull/7" }), id: "s4" }) as Promise<unknown>, /such as pull:287/);
  await assert.rejects(lead("create_swarm", { ...plan({ pull: 7 }), id: "s3" }) as Promise<unknown>, /pull is .* in quotes/);
  assert.throws(() => lead("quick_change", { ask: "Lay pull request 7 on main" }), /say in pull/);
  assert.deepEqual([numbersIn("7, #8,7"), numbersIn("7 and 8"), numbersIn(""), namesPull("the pull 7"), namesPull("see PR 7")], [[7, 8], null, null, false, true]);
  assert.deepEqual(["pull request number 7", "pull request no. 7", "PR-7", "pull #7", "a pull of 7 rows", "APR 7"].map(namesPull), [true, true, true, true, false, false]);
});

test("a pull request in two parts is on main with its last part, and is closed then with both commits", async (t) => {
  const { h, r, gh } = set(t, [pull(7)], { a: write("a.txt", "a"), b: write("b.txt", "b") });
  h.engine.createSwarm("s", "g", [{ ...task("a"), pull: "7" }]);
  h.engine.createSwarm("s2", "g", [{ ...task("b"), pull: "7" }], true);
  await h.runner.untilIdle();
  const half = (await shown(h)).get("7")!;
  assert.deepEqual([r.main("a.txt"), half.state, half.taken, gh.closed.size], ["a", "planned", true, 0]);
  assert.match(half.detail, /1 of its 2 parts is on main/);
  h.engine.resume("s2");
  await h.runner.untilIdle();
  assert.equal(r.main("b.txt"), "b");
  assert.match(gh.closed.get(7)!, /^Landed as [0-9a-f]{12} and [0-9a-f]{12}: /);
});

test("records or a main that cannot be read make it unknown, never free", async (t) => {
  const { h, owner } = set(t, [pull(7), pull(8)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  link(h.store, "s/a", [7], { hand: true });
  const read = h.repo.onMainOf;
  h.repo.onMainOf = async () => { throw new Error("no main"); };
  let all = await shown(h);
  assert.deepEqual([all.get("7")!.state, all.get("7")!.detail, all.get("7")!.taken, all.get("8")!.state], ["unknown", "no main", true, "none"]);
  h.repo.onMainOf = read;
  h.store.run("alter table pulls rename to gone");
  all = await shown(h);
  assert.deepEqual([...all.values()].map((i) => [i.state, i.taken]), [["unknown", true], ["unknown", true]]);
  await assert.rejects(owner("take_pull", { number: "8" }) as Promise<unknown>);
  assert.equal(h.store.one("select count(*) n from tasks")!.n, 1);
});

test("a landed commit that main no longer holds is not called landed", async (t) => {
  const { h } = set(t, [pull(7)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  link(h.store, "s/a", [7], { hand: true });
  assert.equal((await shown(h)).get("7")!.state, "landed");
  h.repo.onMainOf = async () => new Set();
  assert.deepEqual([(await shown(h)).get("7")!.state], ["parked"]);
});

test("one whose work is on main already, with nothing left to land, is closed and never stays under what is being worked on", async (t) => {
  const { h, gh } = set(t, [pull(7), pull(8)], { a: write("a.txt", "a") });
  h.engine.createSwarm("w", "g", [{ ...task("a"), source: "pull:7" }, { ...task("b"), pull: "8" }], true);
  h.store.run("update tasks set state = 'done' where id in ('w/a', 'w/b')");
  // One gave way to work that is not live yet, so it waits for that.
  h.store.set("nothing.w/b", JSON.stringify({ on: ["w/x"], sha: null, paths: "[]" }));
  h.queue.join("w/a", true);
  await h.runner.untilIdle();
  assert.deepEqual([...gh.closed.keys()], [7]);
  assert.equal((await shown(h)).get("8")!.state, "parked");
  h.store.set("nothing.w/b", null);
  assert.equal((await shown(h)).get("8")!.state, "landed");
});

test("a link that was taken away stays away: landing closes nothing, and a restart does not bring it back", async (t) => {
  const r = rig(t, SETTINGS, { "x.txt": "0" }, { a: write("a.txt", "a") }), at = join(r.dir, "h.db"), gh = github([pull(7), pull(8)]);
  const first = r.boot(at, gh.exec);
  first.engine.createSwarm("s", "g", [{ ...task("a"), source: "pull:7" }], true);
  const tools = makeTools(first.engine, first.queue, first.repo.project, {} as Plans, {} as Learning, undefined, first.sources);
  await callTool(tools, "brings_pull", { task: "s/a", pull: "none" }, "orchestrator");
  first.store.close();
  const h = r.boot(at, gh.exec);
  assert.equal((await shown(h)).get("7")!.state, "none");
  h.engine.resume("s");
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), gh.closed.size], ["a", 0]);
});

test("a task that landed keeps that it was changed when its link is said again", async (t) => {
  const { h, lead } = set(t, [pull(7)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  link(h.store, "s/a", [7], { hand: true, changed: true });
  await lead("brings_pull", { task: "s/a", pull: "7" });
  const [row] = h.store.all("select hand, changed from pulls");
  assert.deepEqual([row.hand, row.changed], [1, 1]);
});

test("work that was live, was sent back and was then deleted is still on main, so its pull request is not offered again", async (t) => {
  const { h, r, gh, owner } = set(t, [pull(7)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  link(h.store, "s/a", [7], { hand: true });
  h.queue.sendBack("s/a", "do it better");
  deleteSwarm(h.engine, h.queue, "s");
  assert.deepEqual([h.store.one("select state from tasks")!.state, r.main("a.txt"), (await shown(h)).get("7")!.state], ["dropped", "a", "landed"]);
  await owner("close_pulls", { numbers: ["7"] });
  assert.match(gh.closed.get(7)!, /^Landed as [0-9a-f]{12}: /);
});

test("one that GitHub would not close by itself is no longer called untold once the button has closed it", async (t) => {
  const stuck = [7], { h, gh, owner } = set(t, [pull(7)], { a: write("a.txt", "a") }, stuck);
  h.engine.createSwarm("s", "g", [{ ...task("a"), pull: "7" }]);
  await h.runner.untilIdle();
  assert.equal(h.sources.attention().length, 1);
  stuck.pop();
  await owner("close_pulls", { numbers: ["7"] });
  assert.deepEqual([[...gh.closed.keys()], h.sources.attention()], [[7], []]);
});

test("one whose work lands while GitHub is switched off is said to be open still, and is closed once it is on and told again", async (t) => {
  const { h, gh } = set(t, [pull(7)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [{ ...task("a"), pull: "7" }]);
  h.sources.turn(["pull"], false, "owner");
  await h.runner.untilIdle();
  assert.deepEqual([[...gh.closed.keys()], h.sources.untold().map((u) => u.item)], [[], ["pull:7"]]);
  assert.match(h.sources.untold()[0].why, /switch it on in Settings/);
  h.sources.turn(["pull"], true, "owner");
  h.sources.tellAgain("pull:7");
  await h.runner.untilIdle();
  assert.deepEqual([[...gh.closed.keys()], h.sources.untold()], [[7], []]);
});

test("a task from a pull request that starts while GitHub is switched off goes on, and says that GitHub was not told", async (t) => {
  const { h, gh } = set(t, [pull(7)], { a: write("a.txt", "a") });
  h.engine.createSwarm("s", "g", [{ ...task("a"), source: "pull:7" }]);
  h.sources.turn(["pull"], false, "owner");
  await h.runner.untilIdle();
  assert.equal(h.store.one("select state from tasks where id = 's/a'")!.state, "done");
  const told = h.store.all("select data from events where type = 'source.not-told' and ref = 's/a'").map((e) => JSON.parse(e.data)).filter((e) => e.news === "started");
  assert.deepEqual([told.map((e) => e.why), gh.calls], [["GitHub is switched off in Settings, under Connections"], []]);
});

test("one that Hamlet put up and GitHub merged asks for nothing while GitHub is switched off", async (t) => {
  const r = rig(t, SETTINGS, { "x.txt": "0" }, { a: write("a.txt", "a") }), gh = github([pull(12, { state: "MERGED" })]);
  const h = r.boot(":memory:", async (c, args, cwd) => (args[1] === "create" ? "https://github.com/o/r/pull/12\n" : gh.exec(c, args, cwd)));
  h.queue.pause("to choose");
  h.engine.createSwarm("s", "g", [task("a")]);
  await h.runner.untilIdle();
  await h.sources.open("s/a");
  h.sources.turn(["pull"], false, "owner");
  await h.sources.follow();
  await h.runner.untilIdle();
  assert.equal(h.store.one("select state from cars where task = 's/a'")!.state, "landed");
  assert.deepEqual(h.sources.untold(), []);
});

test("a pull request that Hamlet put up itself is its own, and is not offered or taken again", async (t) => {
  const r = rig(t, SETTINGS, { "x.txt": "0" }, { a: write("a.txt", "a") }), at = join(r.dir, "h.db"), gh = github([pull(12)]);
  const exec: typeof gh.exec = async (c, args, cwd) => (args[1] === "create" ? "https://github.com/o/r/pull/12\n" : gh.exec(c, args, cwd));
  const first = r.boot(at, exec);
  first.queue.pause("to choose");
  first.engine.createSwarm("s", "g", [task("a")]);
  await first.runner.untilIdle();
  await first.sources.open("s/a");
  const now = (await shown(first)).get("12")!;
  assert.deepEqual([now.state, now.taken], ["waiting", true]);
  assert.match(now.detail, /up as a pull request/);
  await assert.rejects(first.sources.take("12"), /already in: see s\/a/);
  // One that was up before is linked when the store opens, also where the table is there already, and once only.
  first.store.run("delete from pulls");
  first.store.set("linked.opened", null);
  first.store.close();
  const h = r.boot(at, exec);
  assert.equal((await shown(h)).get("12")!.state, "waiting");
  h.store.run("delete from pulls");
  h.store.close();
  assert.equal((await shown(r.boot(at, exec))).get("12")!.state, "none");
});

test("no task can come from another repository's pull request, whoever makes it, and none is ever closed there", async (t) => {
  const address = "pull:https://github.com/other/repo/pull/7", { h, gh } = set(t, [pull(7)], { a: write("a.txt", "a") });
  assert.throws(() => h.engine.createSwarm("s", "g", [{ ...task("a"), source: address }]), /such as pull:287/);
  h.engine.createSwarm("s", "g", [task("a")], true);
  assert.throws(() => h.engine.addTasks("s", [{ ...task("b"), source: address }]), /such as pull:287/);
  assert.equal(asProposed({ ...task("b"), source: "pull:7", pull: "7" }).source, undefined);
  // One from before this is not told.
  h.store.run("update tasks set source = ? where id = 's/a'", address);
  h.engine.resume("s");
  await h.runner.untilIdle();
  assert.deepEqual([gh.closed.size, gh.calls.some((c) => c.startsWith("pr close"))], [0, false]);
});
