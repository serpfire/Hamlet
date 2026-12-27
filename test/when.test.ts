import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";
// @ts-expect-error a page file, which has no types
import { placed, swarmWhen, turnName } from "../ui/standing.js";

const MIN = 60_000, START = 1_000 * MIN;
function rig(batch = 4) {
  let now = START;
  const engine = new Engine(new Store(":memory:", () => now), { ...RULES, slots: 9 }), { store } = engine;
  const queue = new Queue(engine, { project: { batch, buildChecks: [], landChecks: [], deploys: [], rules: RULES } } as any, {} as any);
  queue.line.wake = () => {};
  store.run("insert into swarms (id, goal, state) values ('old', 'g', 'done')");
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')");
  store.run("insert into swarms (id, goal, state) values ('o', 'g', 'running')");
  /** A finished change, in line unless told otherwise. */
  const car = (id: string, more: Readonly<{ needs?: string[]; small?: number; state?: string; batch?: number }> = {}): void => {
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, ?, ?, ?, '', '[]', '[]', 'code', 'done')", id, id.split("/")[0], id.split("/")[1], id);
    store.run("insert into commits (task, base, sha, small) values (?, 'b', ?, ?)", id, id, more.small ?? 0);
    store.run("insert into cars (task, sha, state, small, batch) values (?, ?, ?, ?, ?)", id, id, more.state ?? "queued", more.small ?? 0, more.batch ?? null);
    (more.needs ?? []).forEach((n) => store.run("insert into deps (task, needs) values (?, ?)", id, n));
  };
  /** Batches that landed before, by how many minutes each took. */
  const past = (minutes: readonly number[], small = 0, riders = 4): void => minutes.forEach((m) => {
    const id = store.one("insert into batches (cars, small, state, head) values (?, ?, 'done', 'h') returning id", JSON.stringify(Array(riders).fill("x")), small)!.id;
    now = START - 500 * MIN;
    store.event("batch.started", String(id));
    now += m * MIN;
    store.event("batch.ended", String(id));
    now = START;
    car(`old/${id}`, { state: "landed", batch: id });
  });
  const legs = () => queue.forecast().legs.map((l) => [l.tasks.map((t) => t.split("/")[1]).join(" "), l.ahead, l.early && (l.early - now) / MIN, l.late && (l.late - now) / MIN]);
  return { engine, store, queue, car, past, legs, wait: (m: number) => (now += m * MIN) };
}

test("every change in line gets its batch, what is ahead of it, and an earliest and a usual time", () => {
  const h = rig(2);
  h.past([30, 30, 30, 30, 100]);
  ["a", "b", "c", "d", "e"].forEach((k) => h.car(`s/${k}`));
  assert.deepEqual(h.legs(), [["a b", 0, 30, 30], ["c d", 2, 60, 130], ["e", 4, 90, 160]]);
  assert.deepEqual(h.queue.forecast().waiting, []);
});

test("the place shown is the one the queue then gives: small ones first, and what is needed ahead of what needs it", () => {
  const h = rig(3);
  h.past([30, 30, 30, 30]);
  h.car("s/top"), h.car("s/base"), h.car("s/tiny", { small: 1 }), h.car("s/x"), h.car("s/y"), h.car("s/last", { needs: ["s/y"] });
  h.store.run("insert into deps (task, needs) values ('s/top', 's/base')");
  h.store.run("update cars set rank = 1 where task = 's/x'");
  const said = h.queue.forecast().legs.map((l) => l.tasks);
  assert.deepEqual(said, [["s/tiny"], ["s/x", "s/base", "s/y"], ["s/top", "s/last"]]);
  for (const leg of said) {
    h.store.tx(() => h.queue.next());
    const batch = h.store.one("select * from batches where state = 'building'")!;
    assert.deepEqual(JSON.parse(batch.cars), leg);
    h.store.run("update batches set state = 'done' where id = ?", batch.id);
    h.store.run("update cars set state = 'landed' where batch = ?", batch.id);
  }
});

test("a batch on its way counts what it has already taken, and says nothing once it is longer than any before", () => {
  const h = rig(2);
  h.past([30, 30, 30, 100]);
  ["a", "b", "c"].forEach((k) => h.car(`s/${k}`));
  h.store.tx(() => h.queue.next());
  h.store.run("update batches set state = 'checking' where state = 'building'");
  h.wait(10);
  assert.deepEqual(h.legs(), [["a b", 0, 20, 90], ["c", 2, 50, 120]]);
  h.wait(40);
  assert.deepEqual(h.legs(), [["a b", 0, 50, 50], ["c", 2, 80, 150]]);
  h.wait(60);
  assert.deepEqual(h.legs(), [["a b", 0, null, null], ["c", 2, 30, null]]);
});

test("with nothing measured, or while landing or deploys stand still, there is a place and no time", () => {
  const h = rig(2);
  h.car("s/a");
  assert.deepEqual(h.legs(), [["a", 0, null, null]]);
  h.past([30, 30, 30, 30]);
  assert.deepEqual(h.legs(), [["a", 0, 30, 30]]);
  h.store.set("deploy.frozen", "a sale");
  assert.deepEqual(h.legs(), [["a", 0, null, null]]);
  h.store.set("deploy.frozen", null);
  h.store.set("queue.paused", "by hand");
  assert.deepEqual(h.legs(), [["a", 0, null, null]]);
});

test("a change with no place says what it waits for", () => {
  const h = rig(2);
  h.past([30, 30, 30, 30]);
  h.car("s/held", { state: "held" }), h.car("s/on", { needs: ["s/held"] }), h.car("o/far"), h.car("s/ok");
  h.engine.setFocus("s");
  const f = h.queue.forecast();
  assert.deepEqual(f.legs.map((l) => l.tasks), [["s/ok"]]);
  assert.deepEqual(f.waiting, [{ task: "s/on", why: "needs", needs: ["s/held"] }, { task: "o/far", why: "focus", needs: [] }]);
});

test("the page names each batch by its turn and adds up a swarm's own changes", () => {
  const legs = [{ batch: 7, tasks: ["s/a", "o/b"], ahead: 0, early: 1, late: 2 }, { batch: null, tasks: ["o/c"], ahead: 2, early: 3, late: 4 }, { batch: null, tasks: ["s/d"], ahead: 3, early: 5, late: null }];
  const state = { when: { legs, waiting: [{ task: "s/w", why: "needs", needs: ["s/h"] }] }, batches: [{ id: 7, state: "checking" }] };
  assert.deepEqual([0, 1, 2].map((i) => turnName(i, state)), ["Being tested now", "Next batch", "Batch 2 in line"]);
  assert.equal(turnName(0, { ...state, batches: [{ id: 7, state: "deploying" }] }), "Going live now");
  assert.equal(turnName(0, { ...state, when: { legs: legs.slice(1) } }), "Next batch");
  assert.equal(placed("s/d", state).turn, 2);
  assert.deepEqual(placed("s/w", state), { why: "needs", needs: ["s/h"] });
  assert.equal(placed("s/none", state), null);
  const mine = swarmWhen("s", state);
  assert.deepEqual([mine.count, mine.early, mine.late], [2, 1, null]);
  assert.equal(swarmWhen("other", state), null);
});
