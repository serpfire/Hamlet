import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { endsWords, looseEnds, type LooseEnd } from "../src/loose-ends.ts";
import type { Area, Piece } from "../src/order.ts";
import { Store } from "../src/store.ts";

const DAY = 86_400_000;
const piece = (id: string, more: Partial<Piece> = {}): Piece => ({ id, title: `Title ${id}`, status: "open", priority: 2, epic: false, assignee: null, labels: [], parent: null, parked: false, deps: [], ...more });

/** Work here on tracker items: each a swarm of its own with one task, ended two days ago unless told otherwise. */
function rig() {
  const clock = { now: 100 * DAY }, store = new Store(":memory:", () => clock.now), engine = new Engine(store, RULES);
  const work = (id: string, source: string, state: "done" | "dropped" | "running", car: "landed" | "removed" | null = null, more: { note?: string; swarm?: string; hidden?: string; ago?: number } = {}): void => {
    clock.now = 100 * DAY - (more.ago ?? 2) * DAY;
    engine.createSwarm(id, "g", [{ key: "a", title: "a", brief: "b", deps: [], files: [id], checks: ["true"], source: `bead:${source}` }]);
    store.run("update tasks set state = ? where id = ?", state, `${id}/a`);
    store.run("update swarms set state = ?, hidden = ? where id = ?", more.swarm ?? (state === "running" ? "running" : "done"), more.hidden ?? null, id);
    if (car) store.run("insert into cars (task, sha, state, note) values (?, 'x', ?, ?)", `${id}/a`, car, more.note ?? "");
    store.event(state === "dropped" ? "task.dropped" : "task.done", `${id}/a`, {});
    clock.now = 100 * DAY;
  };
  const list = (pieces: Piece[], areas: Area[] = []) => looseEnds(store, "bead", pieces, areas);
  return { store, work, list };
}

test("work that ended here while its item is still open is found, with what the records say of it", () => {
  const { work, list } = rig();
  work("live", "a", "done", "landed"), work("dropped", "b", "dropped"), work("held", "c", "done", "removed", { note: "it never lands: Not before its server half is live" }), work("study", "d", "done");
  const found = new Map(list(["a", "b", "c", "d", "untouched"].map((id) => piece(id))).map((e) => [e.ref, e]));
  assert.deepEqual([...found.keys()].sort(), ["bead:a", "bead:b", "bead:c", "bead:d"], "one that was never begun is no loose end");
  assert.match(found.get("bead:a")!.why, /^1 change for it went live, and it is still open/);
  assert.match(found.get("bead:b")!.why, /begun and dropped/);
  assert.equal(found.get("bead:c")!.why, "finished and not live. Its note: Not before its server half is live");
  assert.match(found.get("bead:d")!.why, /ended with nothing put live/);
  assert.equal(found.get("bead:a")!.days, 2);
});

test("what is still in hand, set aside, waiting, deleted, closed, a parent of open parts, or touched today is left out", () => {
  const { work, list } = rig();
  const all: [string, Partial<Piece>, Parameters<typeof work>[2]?, object?][] = [
    ["running", {}, "running"], ["paused", {}, "done", { swarm: "paused" }], ["deleted", {}, "dropped", { hidden: "deleted" }], ["fresh", {}, "done", { ago: 0.5 }],
    ["parked", { parked: true }], ["label", { labels: ["held-for-later"] }], ["waits", { deps: [{ id: "x", open: true }] }], ["under-parked", { parent: "parked" }], ["parent", {}], ["child-of-parent", { parent: "parent", parked: true }],
  ];
  for (const [id, , state = "done", more = {}] of all) work(`w-${id}`, id, state, state === "done" ? "landed" : null, more);
  work("w-closed", "closed", "done", "landed"), work("w-real", "real", "done", "landed");
  assert.deepEqual(list([...all.map(([id, more]) => piece(id, more)), piece("real", { deps: [{ id: "y", open: false }] })]).map((e) => e.ref), ["bead:real"]);
});

test("work that is on its way, or whose parts landed elsewhere, is not called finished and not live", () => {
  const { store, work, list } = rig();
  for (const car of ["queued", "held", "batched", "ejected"]) {
    work(`w-${car}`, car, "done", "landed");
    store.run("update cars set state = ? where task = ?", car, `w-${car}/a`);
  }
  assert.deepEqual(list(["queued", "held", "batched", "ejected"].map((id) => piece(id))), []);
  work("old", "a", "done", "removed", { note: "it never lands: a trial" }), work("new", "a", "done", "landed");
  work("split", "b", "done", "removed", { note: "it has nothing of its own left to land: its work is in t2/a" });
  const why = new Map(list([piece("a"), piece("b")]).map((e) => [e.ref, e.why]));
  assert.match(why.get("bead:a")!, /1 change for it went live/);
  assert.match(why.get("bead:b")!, /ended with nothing put live/);
});

test("one more try that goes on keeps an item off the list, whatever became of those before", () => {
  const { work, list } = rig();
  work("first", "a", "dropped"), work("second", "a", "running");
  assert.deepEqual(list([piece("a")]), []);
});

test("finished work that waits comes first, then the owner's areas in their order, then the more urgent", () => {
  const { work, list } = rig();
  for (const id of ["plain", "urgent", "second", "first"]) work(`w-${id}`, id, "done", "landed");
  work("w-waits", "waits", "done", "removed", { note: "it never lands: only after the owner saw it" });
  const areas = [{ name: "Search", items: ["first"], by: null }, { name: "Onboarding", items: ["second"], by: null }];
  const found = list([piece("plain"), piece("urgent", { priority: 0 }), piece("second"), piece("first"), piece("waits")], areas);
  assert.deepEqual(found.map((e) => [e.ref.slice(5), e.area]), [["waits", null], ["first", "Search"], ["second", "Onboarding"], ["urgent", null], ["plain", null]]);
});

test("a finding a reviewer called serious counts when it stands in what is live, once a task, and not when someone took it on", () => {
  const { store, work, list } = rig();
  work("s", "closed", "done", "landed"), work("t", "closed-too", "done", "landed");
  const raise = (task: string, severity: string, sha = "x", state = "minor"): void => void store.run("insert into findings (task, sha, reviewer, shadow, severity, file, line, problem, harm, state) values (?, ?, 'r', 0, ?, 'a.js', 1, 'It loses a row', 'h', ?)", task, sha, severity, state);
  raise("s/a", "serious"), raise("s/a", "serious"), raise("s/a", "minor"), raise("t/a", "serious", "an older version"), raise("t/a", "serious", "x", "false");
  assert.deepEqual(list([]).map((e) => [e.ref, e.title]), [["s/a", "It loses a row"]]);
  store.run("update findings set taken = 't/a' where task = 's/a'");
  assert.deepEqual(list([]), []);
});

test("the news of free places holds the first five and says how many there are; with none it adds nothing", () => {
  const end = (n: number): LooseEnd => ({ ref: `bead:${n}`, title: `T${n}`, why: "it is still open", area: n === 1 ? "Search" : null, days: n });
  assert.equal(endsWords([]), "");
  const words = endsWords([1, 2, 3, 4, 5, 6, 7].map(end));
  assert.match(words, /^\n\nLoose ends, by the records: 7, of which the first 5 are here and all are in next_work/);
  assert.equal(words.split("\n").filter((l) => l.startsWith("- ")).length, 5);
  assert.match(words, /- bead:1, T1: it is still open, 1 day ago \(Search\)\n- bead:2, T2: it is still open, 2 days ago\n/);
});
