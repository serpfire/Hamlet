import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error a page file, which has no types
import { counted, onTheWay, stopped } from "../ui/standing.js";

const task = (id: string, state: string, more: object = {}) => ({ id, state, car: null, ...more });
const car = (id: string, state: string) => ({ task: id, state, title: id });

test("a change sent back shows what is happening to it now, and a dropped one is not on its way", () => {
  const state = {
    tasks: [task("fixing", "running"), task("checked", "checking"), task("reviewed", "checking", { reviewing: 1 }), task("after", "open"), task("next", "open"), task("asks", "waiting"), task("stopped", "failed"), task("gone", "dropped"),
      task("again", "done", { car: "ejected" }), task("ready", "done", { car: "queued" }), task("kept", "done", { car: "held" }), task("live", "done", { car: "landed" })],
    deps: [{ task: "after", needs: "fixing" }, { task: "next", needs: "gone" }],
    cars: [car("ready", "queued"), car("kept", "held"), ...["fixing", "checked", "reviewed", "after", "next", "asks", "stopped", "gone", "again", "unknown"].map((id) => car(id, "ejected")), car("live", "landed")],
  };
  const line = onTheWay(state);
  assert.deepEqual(line.map((c: any) => [c.task, c.show]), [["ready", "queued"], ["kept", "held"], ["fixing", "fixing"], ["checked", "checking"], ["reviewed", "reviewing"], ["after", "blocked"], ["next", "open"], ["asks", "waiting"], ["stopped", "failed"], ["again", "ejected"], ["unknown", "ejected"]]);
  assert.equal(counted(line), "2 in line, 9 sent back");
  assert.equal(counted(line.slice(0, 2)), "2 in line");
});

test("a stopped task is said to need the owner only when a card asks for it", () => {
  const tasks = [task("s/asked", "failed"), task("s/hamlet", "failed"), task("s/busy", "running")];
  assert.deepEqual(stopped(tasks, [{ id: "failed:s/asked", task: "s/asked" }, { id: "s/busy?1", task: "s/busy" }, { id: "queue" }]), [1, 1]);
  assert.deepEqual(stopped(tasks, []), [0, 2]);
  assert.deepEqual(stopped([], []), [0, 0]);
});
