import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import { fill, spare } from "../src/spare.ts";
import { Store } from "../src/store.ts";

const MINUTE = 60_000;
const task = (key: string, deps: string[] = []) => ({ key, title: key, brief: "b", deps, files: [key], checks: ["true"] });

function setUp() {
  const clock = { now: 1_000_000 }, store = new Store(":memory:", () => clock.now), engine = new Engine(store, RULES), told: string[] = [];
  const after = (minutes: number): number => (clock.now += minutes * MINUTE, fill(engine, (text) => store.tx(() => told.push(text))), told.length);
  return { store, engine, told, after };
}

test("free places with nothing ready are told after five minutes, then less and less often", () => {
  const { told, after } = setUp();
  assert.deepEqual([after(0), after(4), after(1), after(1)], [0, 0, 1, 1]);
  assert.match(told[0], new RegExp(`^${RULES.slots} of ${RULES.slots} places have been free for 5 minutes`));
  assert.deepEqual([after(28), after(1), after(59), after(1)], [1, 2, 2, 3], "after 30 minutes, then after 60");
});

test("one running task whose followers wait for it still leaves places to fill", () => {
  const { engine, told, after } = setUp();
  engine.createSwarm("s", "g", [task("a"), task("b", ["a"])]);
  assert.equal(engine.store.one("select state from tasks where id = 's/a'")!.state, "running");
  assert.equal(spare(engine), RULES.slots - 1);
  after(0), after(5);
  assert.match(told[0], new RegExp(`^${RULES.slots - 1} of `));
});

test("news that takes a while to tell is told once, and again when telling it failed", async (t) => {
  const { engine, store } = setUp(), clock = { at: 0 };
  let tries = 0, end: (error?: Error) => void = () => {};
  store.now = () => 1_000_000 + clock.at * MINUTE;
  const look = (minutes: number): void => (clock.at += minutes, fill(engine, () => (tries += 1, new Promise<void>((ok, no) => (end = (e) => (e ? no(e) : ok()))))));
  look(0), look(5), look(1);
  assert.deepEqual([tries, store.all("select 1 from events where type = 'spare.told'").length], [1, 0], "it is not kept as told before it is, and not told twice meanwhile");
  t.mock.method(console, "error", () => {});
  end(new Error("no tracker")), await new Promise((r) => setTimeout(r, 5));
  look(1), end(), await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([tries, store.all("select 1 from events where type = 'spare.told'").length], [2, 1]);
});

test("a task that starts begins the count again", () => {
  const { engine, after } = setUp();
  after(0), after(5);
  engine.createSwarm("s", "g", [task("a")]);
  assert.deepEqual([after(40), after(4), after(1)], [1, 1, 2]);
});

test("it says nothing while a task is ready, work is held to one swarm, or the machine is full", () => {
  const { store, engine, after } = setUp();
  engine.crowded = () => "the machine is full";
  engine.createSwarm("s", "g", [task("a")]);
  assert.deepEqual([after(0), after(60)], [0, 0], "the task is ready and waits for room");
  engine.crowded = () => null;
  assert.equal(spare(engine), 0, "ready");
  store.tx(() => engine.schedule());
  engine.setFocus("s");
  assert.deepEqual([after(0), after(60)], [0, 0], "held to one swarm");
  engine.setFocus(null);
  engine.crowded = () => "the machine is full";
  assert.deepEqual([after(0), after(60)], [0, 0], "nothing could start");
});

test("it waits for an answer the orchestrator is still giving", () => {
  const { store, engine, after } = setUp();
  after(0);
  store.tx(() => engine.effect("chat:1", "chat", "orchestrator", { by: "owner", text: "hello" }));
  assert.equal(after(10), 0);
  store.run("update effects set state = 'done' where key = 'chat:1'");
  assert.equal(after(0), 1);
});

test("while the tracked work waits for a choice nothing is told, and the count begins once it is made", () => {
  const { store, engine } = setUp(), told: string[] = [];
  let now = 1_000_000, waits = true;
  Object.assign(store, { now: () => now });
  const after = (minutes: number): number => ((now += minutes * MINUTE), fill(engine, (text) => void told.push(text), waits), told.length);
  assert.deepEqual([after(0), after(5), after(600)], [0, 0, 0]);
  waits = false;
  assert.deepEqual([after(1), after(4), after(1)], [0, 0, 1]);
});

test("where code sees that there is nothing to start nobody is woken, and it is looked at again every five minutes", async () => {
  const { engine, store } = setUp(), told: string[] = [];
  let now = 1_000_000, work = false, looks = 0;
  store.now = () => now;
  const after = async (minutes: number): Promise<number[]> => {
    (now += minutes * MINUTE), fill(engine, async (text) => ((looks += 1), work ? void told.push(text) : false));
    await new Promise((r) => setTimeout(r, 5));
    return [looks, told.length];
  };
  assert.deepEqual([await after(0), await after(5), await after(4), await after(1)], [[0, 0], [1, 0], [1, 0], [2, 0]]);
  assert.equal(store.all("select 1 from events where type = 'spare.told'").length, 0);
  work = true;
  assert.deepEqual([await after(5), await after(29), await after(1)], [[3, 1], [3, 1], [4, 2]], "work that came in is told within five minutes, and then less often as before");
});
