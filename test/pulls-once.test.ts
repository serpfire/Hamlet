// That no pull request is taken or closed twice, and what the page is told of a list.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { check, write as writeLinks } from "../src/link-pulls.ts";
import { link } from "../src/pulls.ts";
import type { Exec, Settled } from "../src/sources.ts";
import { github, pull, set, SETTINGS, shown } from "./pulls-rig.ts";
import { rig, task, write } from "./queue-rig.ts";

test("taking is refused for one that is in, on main, empty, closed or no number, and two presses take it once", async (t) => {
  const { h, r, owner } = set(t, [pull(1), pull(2), pull(3, { changedFiles: 0 }), pull(4, { state: "CLOSED" }), pull(5)], { a: write("a.txt", "a") });
  for (const n of [1, 5]) r.git(join(r.dir, "peer"), "push", "-q", "origin", `HEAD:refs/pull/${n}/head`);
  h.engine.createSwarm("s", "g", [{ ...task("a"), pull: "2" }]);
  await h.runner.untilIdle();
  h.engine.createSwarm("w", "g", [{ ...task("b"), pull: "5" }], true);
  for (const [n, why] of [["2", /on main already: see s\/a/], ["3", /is empty/], ["4", /is closed/], ["5", /already in: see w\/b/], ["x; rm", /not the number/]] as const) await assert.rejects(owner("take_pull", { number: n }) as Promise<unknown>, why);
  const both = await Promise.allSettled([owner("take_pull", { number: "1" }), owner("take_pull", { number: "1" })] as Promise<unknown>[]);
  assert.deepEqual(both.map((b) => b.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(h.store.one("select count(*) n from tasks where source = 'pull:1'")!.n, 1);
  // Dropped, it is free again, and taking it again works.
  h.engine.drop("w/b");
  assert.equal((await shown(h)).get("5")!.state, "none");
  h.store.run("insert into swarms (id, goal, state) values ('pull-5', 'an older one', 'done')");
  assert.equal(await owner("take_pull", { number: "5" }), "pull-5-2/change");
  const some = await owner("take_pulls", { numbers: ["1", "3"] }) as Settled[];
  assert.deepEqual(some.map((s) => [s.number, s.ok]), [["1", false], ["3", false]]);
});

test("links written afterwards are held against their tasks and main, and what had landed is closed by the button alone", async (t) => {
  const { h, r, gh, owner } = set(t, [7, 8, 9, 10].map((n) => pull(n)), { a: write("a.txt", "a"), b: write("b.txt", "b"), c: write("c.txt", "c") }, [8]);
  h.engine.createSwarm("s", "g", [task("a"), task("b"), task("c")]);
  h.engine.createSwarm("w", "g", [task("d")], true);
  await h.runner.untilIdle();
  const sha = (key: string): string => h.store.one("select landed from cars where task = ?", `s/${key}`)!.landed, short = (key: string) => sha(key).slice(0, 9);
  const rows = [{ pull: 7, task: "s/a", landed: short("a"), changed: true }, { pull: 8, task: "s/b", landed: short("b"), changed: false }, { pull: 9, task: "s/c", landed: "0".repeat(9) }, { pull: 9, task: "s/none", landed: "1" }, { pull: 9, task: "w/d", landed: "1" }, { pull: 10, task: "w/d" }];
  const found = await check(h.store.db as DatabaseSync, h.repo, rows);
  assert.deepEqual(found.map((f) => [f.wrong, f.hand]), [[null, true], [null, true], [`it landed as ${short("c")}, not 000000000`, false], ["there is no such task", false], ["the list says it landed, and its task is open", false], [null, false]]);
  writeLinks(h.store, found);
  writeLinks(h.store, found);
  let all = await shown(h);
  assert.deepEqual([...all].map(([n, i]) => [n, i.state, i.changed]), [["7", "landed", true], ["8", "landed", false], ["9", "none", false], ["10", "planned", false]]);
  // Neither a start nor the pass each minute nor a landing told again closes them.
  h.engine.recover();
  await h.sources.follow();
  h.store.tx(() => h.store.event("car.live", "s/a", {}));
  await h.runner.untilIdle();
  assert.deepEqual([gh.closed.size, gh.calls.some((c) => c.startsWith("pr close"))], [0, false]);
  // The owner's button: each by itself, and one that fails does not stop the rest.
  const done = await owner("close_pulls", { numbers: ["8", "7", "10", "9"] }) as Settled[];
  assert.deepEqual(done.map((d) => [d.number, d.ok]), [["8", false], ["7", true], ["10", false], ["9", false]]);
  assert.match(done[0].said, /GitHub is down/);
  assert.deepEqual([...gh.closed], [[7, `Landed as ${sha("a").slice(0, 12)}: Pull 7`]]);
  const again = await owner("close_pulls", { numbers: ["7"] }) as Settled[];
  assert.match(again[0].said, /not open any more/);
  all = await shown(h);
  assert.equal(all.has("7"), false);
  assert.equal(r.main("a.txt"), "a");
});

test("only the owner may take or close, and a bot's and an empty one say so", async (t) => {
  const { h, lead } = set(t, [pull(1, { author: { login: "app/dependabot" } }), pull(2, { changedFiles: 0 }), pull(3)]);
  await assert.rejects(async () => lead("take_pull", { number: "3" }), /[Tt]he owner/);
  for (const [tool, args] of [["take_pulls", { numbers: ["3"] }], ["close_pulls", { numbers: ["3"] }]] as const) assert.throws(() => lead(tool, args), /[Tt]he owner/);
  const all = await shown(h);
  assert.deepEqual([...all.values()].map((i) => [i.bot, i.empty, i.taken]), [[true, false, false], [false, true, true], [false, false, false]]);
});

test("a task from before links that was taken as a pull request has its link when the store opens", async (t) => {
  const r = rig(t, SETTINGS, { "x.txt": "0" }, {}), at = join(r.dir, "h.db"), gh = github([pull(7)]);
  const first = r.boot(at, gh.exec);
  first.engine.createSwarm("s", "g", [{ ...task("a"), source: "pull:7" }], true);
  first.store.run("drop table pulls");
  first.store.close();
  const h = r.boot(at, gh.exec);
  assert.equal((await shown(h)).get("7")!.state, "planned");
  link(h.store, "s/a", [7], { hand: true });
  h.store.close();
  assert.equal(r.boot(at, gh.exec).store.one("select hand from pulls")!.hand, 1);
});

test("beads say how many there are in all, which are epics, and which of those are begun", async (t) => {
  const r = rig(t, () => ({ sources: ["bead"] }), { "x.txt": "0" }, {});
  const ready = Array.from({ length: 130 }, (_, i) => ({ id: `bd-${i}`, title: `Bead ${i}`, issue_type: i < 2 ? "epic" : "task", priority: 1 }));
  let down = false;
  const exec: Exec = async (_, args) => {
    if (args[0] === "ready") return JSON.stringify(ready);
    if (down) throw new Error("br is asleep");
    return JSON.stringify([{ id: "bd-0", dependents: [{ dependency_type: "parent-child", status: "in_progress" }, { dependency_type: "parent-child", status: "open" }] }, { id: "bd-1", dependents: [] }]);
  };
  const h = r.boot(":memory:", exec);
  const read = async () => ((await h.sources.list()) as { items: { id: string; epic: boolean; begun: number }[]; total: number; lacks: string | null }[])[0];
  let list = await read();
  assert.deepEqual([list.items.length, list.total, list.lacks, list.items.slice(0, 3).map((i) => [i.epic, i.begun])], [100, 130, null, [[true, 1], [true, 0], [false, 0]]]);
  down = true;
  list = await read();
  assert.deepEqual([list.items.length, list.lacks], [100, "which epics are begun already: br is asleep"]);
});

test("one that is being taken in now is not offered, also to a page that was opened since", async (t) => {
  const { h, owner } = set(t, [pull(1)]);
  let go = (): void => {};
  h.repo.adopt = () => new Promise<void>((_, no) => (go = () => no(new Error("the disk is full"))));
  const press = owner("take_pull", { number: "1" }) as Promise<unknown>;
  await new Promise((r) => setTimeout(r, 20));
  const now = (await shown(h)).get("1")!;
  assert.deepEqual([now.state, now.taken, now.detail], ["planned", true, "it is being taken in now"]);
  go();
  await assert.rejects(press, /the disk is full/);
  assert.equal((await shown(h)).get("1")!.state, "none");
});
