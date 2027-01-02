import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { placesOf, ranked, rejoined, type Area } from "../src/order.ts";
import { asProposed } from "../src/planning.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { beads, Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const area = (name: string, ...items: string[]): Area => ({ name, items, by: null });
const FAULT = "live fault: orders are empty for everyone since noon", ASKED = "owner asked: please do the guide page today";
const plan = (key: string, source?: string, more: object = {}) => ({ key, title: key, brief: "b", deps: [] as string[], files: [key], checks: ["true"], ...(source ? { source } : {}), ...more });

/** An engine with one place that starts nothing yet, whose areas hold bd-m1 and bd-s1. bd-o1 to bd-o4 were asked about and are in none. */
function rig(clock = 1) {
  const engine = new Engine(new Store(":memory:", () => clock), { ...RULES, slots: 1 }), { store } = engine, project = { sources: [], repo: "/", quickChecks: ["true"], allowChecks: ["true"] };
  store.set("areas", JSON.stringify([area("Move", "m"), area("Setup", "s")]));
  store.set("areas.inside", JSON.stringify({ asked: ["bead:bd-m1", "bead:bd-s1", ...[1, 2, 3, 4].map((n) => `bead:bd-o${n}`)], areas: { m: ["bead:bd-m1"], s: ["bead:bd-s1"] } }));
  store.set("limit.claude", JSON.stringify({ blocked: true, resetsAt: 9e9 }));
  const tools = makeTools(engine, {} as Queue, project as any, {} as any, {} as any), call = async (name: string, args: unknown, by = "orchestrator") => callTool(tools, name, args, by);
  const run = async (): Promise<string[]> => {
    const began: string[] = [];
    store.set("limit.claude", null);
    store.tx(() => engine.schedule());
    await new Runner(engine, { turn: async (i) => (began.push(i.task), { outcome: "finished", summary: "ok" }), check: async () => ({ ok: true, failures: [] }) }).untilIdle();
    return began;
  };
  return { engine, store, call, run };
}

test("ready work of the areas starts before other planned work and quick changes, which then still start", async () => {
  const r = rig();
  r.engine.createSwarm("a-other", "g", [plan("x", "bead:bd-o1"), plan("y", undefined, { deps: ["x"] })]);
  r.engine.quick("tidy a label", ["true"], "bead:bd-o2");
  r.engine.createSwarm("setup", "g", [plan("a", "bead:bd-s1")]);
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  assert.deepEqual(await r.run(), ["move/a", "setup/a", "quick-1/change", "a-other/x", "a-other/y"]);
});

test("switched off, quick changes go first again and work in no area stands with the first area", async () => {
  const r = rig();
  assert.deepEqual(await r.call("focus_first", {}), { on: true });
  await r.call("focus_first", { state: "off" });
  r.engine.createSwarm("a-other", "g", [plan("x", "bead:bd-o1")]);
  r.engine.quick("tidy a label", ["true"], "bead:bd-o2", FAULT);
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  r.engine.createSwarm("setup", "g", [plan("a", "bead:bd-s1")]);
  assert.deepEqual(await r.run(), ["quick-1/change", "a-other/x", "move/a", "setup/a"]);
  await assert.rejects(r.call("focus_first", { state: "maybe" }), /on or off/);
});

test("a live fault or what the owner asked for goes before the areas, with what it is built on, and any other reason is refused", async () => {
  const r = rig();
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  await r.call("quick_change", { ask: "mend the export", source: "bead:bd-o1", ahead: FAULT });
  await r.call("create_swarm", { id: "asked", goal: "g", tasks: [plan("base"), plan("top", "bead:bd-o2", { deps: ["base"], ahead: ASKED }), plan("later", "bead:bd-o3")] });
  await r.call("quick_change", { ask: "nicer words", source: "bead:bd-o4", ahead: "none" });
  for (const ahead of ["it is urgent and small", "live fault: x"]) {
    await assert.rejects(r.call("quick_change", { ask: "z", ahead }), /ahead is only for work outside/);
    await assert.rejects(r.call("create_swarm", { id: "z", goal: "g", tasks: [plan("z", undefined, { ahead })] }), /z: ahead is only for work outside/);
  }
  assert.deepEqual(await r.run(), ["quick-1/change", "asked/base", "asked/top", "move/a", "quick-2/change", "asked/later"]);
});

test("what the owner starts by hand goes first by itself, and a builder cannot put its own task first", async () => {
  const r = rig();
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  await r.call("quick_change", { ask: "from the page" }, "owner");
  assert.deepEqual(await r.run(), ["quick-1/change", "move/a"]);
  assert.equal("ahead" in asProposed(plan("x", undefined, { ahead: FAULT }) as any), false);
});

test("a planned task can be put first and back, and one that has begun has no place to change", async () => {
  const r = rig();
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  r.engine.createSwarm("other", "g", [plan("x", "bead:bd-o1"), plan("y", "bead:bd-o2")]);
  await r.call("go_ahead", { task: "other/x", why: FAULT });
  await r.call("go_ahead", { task: "other/y", why: ASKED });
  await r.call("go_ahead", { task: "other/y", why: "none" });
  await assert.rejects(r.call("go_ahead", { task: "other/y", why: "soon please" }), /live fault/);
  assert.deepEqual(await r.run(), ["other/x", "move/a", "other/y"]);
  await assert.rejects(r.call("go_ahead", { task: "other/y", why: FAULT }), /is done/);
});

test("the page is told the order work starts in, and what was moved up front starts first, with and without areas", async () => {
  const r = rig(), next = () => r.engine.upNext.map((n) => n.task + (n.early ? " early" : ""));
  r.engine.createSwarm("move", "g", [plan("a", "bead:bd-m1")]);
  r.engine.createSwarm("other", "g", [plan("x", "bead:bd-o1"), plan("y", "bead:bd-o2"), plan("z", undefined, { deps: ["y"] })]);
  assert.deepEqual(next(), ["move/a", "other/y", "other/x"]);
  await r.call("go_ahead", { task: "other/x", why: ASKED }, "owner");
  assert.deepEqual(next(), ["other/x early", "move/a", "other/y"]);
  r.store.set("areas", null);
  assert.deepEqual(next(), ["other/x early", "other/y", "move/a"]);
  await r.call("go_ahead", { task: "other/x", why: "none" }, "owner");
  await r.call("go_ahead", { task: "move/a", why: ASKED }, "owner");
  r.store.set("focus", "other");
  assert.deepEqual(next(), ["other/y", "other/x", "move/a early"]);
  r.store.set("focus", null);
  assert.deepEqual(await r.run(), ["move/a", "other/y", "other/x", "other/z"]);
});

test("an item the tracker was not asked about yet stands after the areas and before what is known to be in none", () => {
  const t = (id: string, source: string | null) => ({ id, swarm: id, source, begun: false, needs: [] });
  const inside = { asked: ["bead:1", "bead:2"], areas: { m: ["bead:1"] } };
  assert.deepEqual([...placesOf([area("Move", "m")], inside, [t("in", "bead:1"), t("new", "bead:9"), t("out", "bead:2"), t("bare", null)]).values()], [0, 0.5, 1, 1]);
});

const bead = (id: string, parent: string | null, status = "open", more: object = {}) => ({ id, title: id, status, issue_type: "task", ...(parent ? { parent } : {}), ...more });
/** An epic with a closed part that still has open work under it, near and far, and one set aside. */
const TREE = [bead("e", null, "open", { issue_type: "epic" }), bead("e.1", "e"), bead("e.2", "e", "closed"), bead("e.2.1", "e.2"), bead("e.2.2", "e.2", "closed"), bead("e.2.2.1", "e.2.2"), bead("e.3", "e", "deferred"), bead("e.3.1", "e.3"),
  bead("c", null, "closed", { issue_type: "epic" }), bead("c.1", "c", "closed"), bead("c.1.1", "c.1"), bead("z", null)];
const kids = (id: string) => TREE.filter((b: any) => b.parent === id).map((b) => ({ id: b.id, status: b.status, dependency_type: "parent-child" }));
const br = (calls: string[][] = []) => async (_c: string, args: readonly string[]): Promise<string> => (calls.push([...args]), JSON.stringify((args[0] === "list" ? TREE.filter((b) => b.status === "open") : TREE.filter((b) => args.includes(b.id))).map((b) => ({ ...b, dependents: kids(b.id) }))));

test("open work under a closed parent is ordered and counted with its epic, and work under one set aside is held", async () => {
  const calls: string[][] = [], source = beads("/", br(calls) as any), names = async (on: boolean, item: string) => { calls.length = 0; const o = ranked(rejoined(await source.pieces!(on)), [area("A", item)]); return [o.next.map((n) => n.id), o.areas[0].left, o.held]; };
  assert.deepEqual(await names(true, "e"), [["e.1", "e.2.1", "e.2.2.1"], 4, 1]);
  assert.deepEqual(await names(false, "e"), [["e.1"], 1, 0], "off: as before");
  assert.equal(calls.length, 2, "and nothing more is read");
  assert.deepEqual(await names(true, "c"), [["c.1.1"], 1, 0], "the chosen epic is closed itself");
  assert.deepEqual(calls.map((c) => c.filter((a) => /^[a-z](\.\d)*$/.test(a))).slice(2), [["e.2", "e.2.2", "e.3", "c.1"], ["c"]], "what is not open is asked for once, a level at a time");
});

test("the page's count and next_work both have them, and the switch takes both back", async () => {
  const engine = new Engine(new Store(":memory:", () => 1), RULES), sources = new Sources(engine, {} as Queue, { project: { sources: ["bead"], repo: "/" } } as unknown as Repo, br() as any);
  await sources.setAreas([area("A", "e")]);
  const both = async () => { const { areas: [a] } = await sources.overview(); return [a.ready + a.waits, (await sources.next()).next.map((n) => n.id)]; };
  assert.deepEqual(await both(), [4, ["e.1", "e.2.1", "e.2.2.1"]]);
  engine.store.set("focus.first.off", "owner");
  assert.deepEqual(await both(), [1, ["e.1"]]);
});

test("a parent the tracker does not show is said, and never passed over", async () => {
  await assert.rejects(beads("/", (async (_c: string, args: readonly string[]) => JSON.stringify(args.includes("gone") ? [] : [bead("a", "gone")])) as any).pieces!(), /did not show gone/);
  const dead = bead("a", "gone", "open", { dependencies: [{ id: "gone", status: "tombstone", dependency_type: "parent-child" }] });
  assert.equal((await beads("/", (async () => JSON.stringify([dead])) as any).pieces!())[0].above, undefined, "one that was deleted holds nothing");
});
