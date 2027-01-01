import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { ranked, type Order, type Piece } from "../src/order.ts";
import { unlocks } from "../src/plan.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { beads, eachIn, Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const piece = (id: string, more: Partial<Piece> & { on?: string[] } = {}): Piece => {
  const { on = [], ...rest } = more;
  return { id, title: id, status: "open", priority: 2, epic: false, assignee: null, labels: [], parent: null, parked: false, deps: on.map((d) => ({ id: d, open: true })), ...rest };
};
const order = (pieces: Piece[]): string[] => ranked(pieces).next.map((n) => `${n.id} ${n.behind}/${n.opens}`);

test("what unlocks the most comes first, whatever its priority, and each waiting item counts once", () => {
  assert.deepEqual(order([piece("urgent", { priority: 0 }), piece("root", { priority: 3 }), piece("l", { on: ["root"] }), piece("r", { on: ["root"] }), piece("end", { on: ["l", "r"] })]), ["root 3/2", "urgent 0/0"]);
});

test("a tie goes to what lets work start at once, then to priority, then to what is half built", () => {
  assert.deepEqual(order([
    piece("half"), piece("other"), piece("both", { on: ["half", "other"] }), piece("alone"), piece("after", { on: ["alone"] }),
    piece("p1", { priority: 1 }), piece("new"), piece("begun", { status: "in_progress", assignee: "x" }),
  ]), ["alone 1/1", "half 1/0", "other 1/0", "p1 0/0", "begun 0/0", "new 0/0"]);
});

test("a piece is credited with what waits for its epic, and what frees an epic with the pieces inside it", () => {
  const pieces = [piece("e", { epic: true }), piece("e.1", { parent: "e" }), piece("e.2", { parent: "e" }), piece("f", { epic: true, on: ["e"] }), piece("f.1", { parent: "f" }), piece("f.2", { parent: "f" })];
  assert.deepEqual(order(pieces), ["e.1 2/0", "e.2 2/0"], "its sibling is not behind it, and an epic is no work of its own");
  assert.deepEqual(order(pieces.filter((p) => p.id !== "e.2")), ["e.1 2/2"], "the last piece closes the epic");
  assert.equal(ranked(pieces).waiting, 2);
});

test("held and parked work, and all that is inside it, is left out and counted", () => {
  const { next, held } = ranked([piece("a", { labels: ["held-till-x"] }), piece("e", { epic: true, parked: true }), piece("e.1", { parent: "e" }), piece("ok", { labels: ["org:x"] })]);
  assert.deepEqual([next.map((n) => n.id), held], [["ok"], 2]);
});

test("work is taken from the chosen areas in their order, with what they wait for, and nothing else", () => {
  const areas = [{ name: "Move", items: ["m"], by: "2026-12-31" }, { name: "Setup", items: ["s"], by: null }];
  const { next, areas: left, waiting } = ranked([
    piece("m", { epic: true }), piece("m.1", { parent: "m" }), piece("m.2", { parent: "m", on: ["base"] }), piece("base", { priority: 4 }),
    piece("s", { epic: true }), piece("s.1", { parent: "s", priority: 0 }), piece("s.2", { parent: "s", on: ["s.1"] }), piece("s.3", { parent: "s", on: ["s.1"] }),
    piece("big"), piece("x", { on: ["big"] }), piece("y", { on: ["big"] }), piece("z", { on: ["base"] }),
  ], areas);
  assert.deepEqual(next.map((n) => `${n.area} ${n.id} ${n.behind}`), ["Move base 1", "Move m.1 0", "Setup s.1 2"], "z waits on base and is in no area, so it does not count");
  assert.deepEqual([left.map((a) => `${a.name} ${a.by} ${a.left}`), waiting], [["Move 2026-12-31 3", "Setup null 3"], 3]);
});

test("a ring of items ends the walk and starts nothing, and a closed or unknown one holds nobody", () => {
  assert.deepEqual(order([piece("a", { on: ["b"] }), piece("b", { on: ["a"] }), piece("c", { deps: [{ id: "gone", open: false }] }), piece("p", { parent: "q" }), piece("q", { parent: "p" })]), ["c 0/0"]);
});

test("beads are read with their links, and a short answer from br is refused", async () => {
  const shown = [{ id: "bd-1", title: "A", status: "open", issue_type: "task", parent: "bd-9", dependencies: [
    { id: "bd-9", dependency_type: "parent-child", status: "deferred" }, { id: "bd-2", dependency_type: "blocks", status: "in_progress" }, { id: "bd-3", dependency_type: "blocks", status: "closed" }, { id: "bd-4", dependency_type: "related", status: "open" }] }];
  const br = (listed: unknown[]) => beads("/", async (_c, args) => JSON.stringify(args[0] === "list" ? listed : args.includes("bd-9") ? [{ id: "bd-9", status: "deferred" }] : shown));
  assert.deepEqual(await br([{ id: "bd-1" }]).pieces!(), [{ id: "bd-1", title: "A", status: "open", priority: 4, epic: false, assignee: null, labels: [], parent: "bd-9", parked: true, deps: [{ id: "bd-2", open: true }, { id: "bd-3", open: false }], above: [{ id: "bd-9", deferred: true }] }]);
  await assert.rejects(br([{ id: "bd-1" }, { id: "bd-2" }]).pieces!(), /1 of 2/);
});

test("a list of br is read one item at a time, whatever stands in its texts, and what is no list says so", async () => {
  const odd = [{ id: "a", text: 'say "hi" {[ \\ ] }', in: ["}", '\\"', { x: "]" }] }, { id: "b", text: "\\", none: null }, { id: "c", text: "é😀\n\t\u2028", more: {} }];
  for (const said of [odd, [], { issues: odd }, { total: 3, note: "x", issues: odd, more: false }, { issues: [] }, { odd: { issues: 1 }, issues: odd }]) for (const how of [0, 2]) assert.deepEqual(await eachIn(`${how ? "warning: read [twice]\n[2026-12-31 WARN] the cache is old\n" : ""}${JSON.stringify(said, null, how)}`, (b) => b), Array.isArray(said) ? said : said.issues);
  await assert.rejects(eachIn("the database is locked", (b) => b), /JSON/), await assert.rejects(eachIn('[{"id":"a"},{"id":', (b) => b)), await assert.rejects(eachIn('[]\n[{"id":"a"}]', (b) => b), /JSON/, "what may not be all of it is no empty list");
  let turns = 0, on = true;
  const tick = (): void => void setImmediate(() => { turns += 1; if (on) tick(); });
  tick();
  assert.equal((await eachIn(JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ id: `n${i}`, text: "much to read ".repeat(20) }))), (b) => b.id)).at(-1), "n59999");
  assert.ok((on = false) || turns > 1, "others get their turn meanwhile");
});

test("of those that are put off, br is asked what they are a part of, since its list does not say so", async () => {
  const rows = [{ id: "bd-1", title: "A", status: "deferred" }, { id: "bd-2", title: "B", status: "open" }, { id: "bd-3", title: "C", status: "closed" }, { id: "bd-4", title: "D", status: "deferred", parent: "bd-8" }, { id: "bd-5", title: "E", status: "tombstone" }], asked: string[][] = [];
  const read = async (fails = false) => (await beads("/", async (_c, args) => { if (args[0] === "list") return JSON.stringify(rows); asked.push([...args]); if (fails) throw new Error("the database is locked"); return JSON.stringify([{ id: "bd-1", parent: "bd-9" }]); }).everything!()).map((b) => [b.id, b.parent]);
  assert.deepEqual(await read(), [["bd-1", "bd-9"], ["bd-2", null], ["bd-3", null], ["bd-4", "bd-8"]]);
  assert.deepEqual(asked, [["show", "bd-1", "--json"]]);
  assert.deepEqual((await read(true))[0], ["bd-1", null]);
});

test("in a swarm, the task the most others wait on counts them all once", () => {
  const t = (key: string, ...deps: string[]) => ({ key, deps });
  assert.deepEqual([...unlocks([t("a"), t("b", "a"), t("c", "a"), t("d", "b", "c"), t("z")])], [["a", 3], ["b", 1], ["c", 1], ["d", 0], ["z", 0]]);
});

test("the orchestrator sets the areas and is given the next work in them, without what is here already", async () => {
  const rows = ["bd-1", "bd-2", "bd-3", "bd-4"].map((id) => ({ id, title: id, status: "open", issue_type: id === "bd-1" ? "epic" : "task", ...(id === "bd-4" ? {} : id === "bd-1" ? {} : { parent: "bd-1" }) }));
  const store = new Store(":memory:", () => 1), engine = new Engine(store, RULES), project = { sources: ["bead"], repo: "/" };
  const sources = new Sources(engine, {} as Queue, { project } as unknown as Repo, async (_c, args) => {
    const found = args[0] === "list" ? rows : rows.filter((r) => args.includes(r.id));
    if (found.length === 0) throw new Error("not found");
    return JSON.stringify(found);
  });
  const tools = makeTools(engine, {} as Queue, project as any, {} as any, {} as any, undefined, sources), call = (name: string, args: unknown) => callTool(tools, name, args, "orchestrator");
  const listed = toolList(tools).find((t: any) => t.name === "set_areas") as any;
  assert.deepEqual(listed.inputSchema.properties.areas.items.required, ["name", "items"]);
  await assert.rejects(async () => call("set_areas", { areas: [{ name: "Move", items: ["bd-9"] }] }), /not found/);
  await assert.rejects(async () => call("set_areas", { areas: [{ name: "Move", items: ["bd-1"], by: "January" }] }), /YYYY-MM-DD/);
  await call("set_areas", { areas: [{ name: "Move", items: ["bd-1"], by: "2026-12-31" }] });
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"], source: "bead:bd-2" }]);
  const order = (await call("next_work", {})) as Order;
  assert.deepEqual([order.next.map((n) => n.id), order.areas], [["bd-3"], [{ name: "Move", by: "2026-12-31", left: 2 }]]);
});

test("the orchestrator reads an item's words, comments and open blockers itself, and a wrong or missing id is said", async () => {
  const bead = { id: "bd-2", title: "T", description: "Build it", status: "open", issue_type: "task", priority: 2, updated_at: "2026-12-23",
    dependencies: [{ id: "bd-3", title: "Done one", status: "closed", dependency_type: "blocks" }, { id: "bd-4", title: "Open one", status: "open", dependency_type: "blocks" }, { id: "bd-1", title: "Up", status: "open", dependency_type: "parent-child" }],
    dependents: [{ id: "bd-2.1", title: "Part", status: "open", dependency_type: "parent-child" }, { id: "bd-9", title: "After", status: "open", dependency_type: "blocks" }],
    comments: [{ created_at: "2026-12-13", author: "owner", text: "Leave the old one" }] };
  const engine = new Engine(new Store(":memory:", () => 1), RULES), project = { sources: ["bead"], repo: "/" };
  const sources = new Sources(engine, {} as Queue, { project } as unknown as Repo, async (_c, args) => JSON.stringify(args.includes("bd-2") ? [bead] : []));
  const tools = makeTools(engine, {} as Queue, project as any, {} as any, {} as any, undefined, sources), read = async (ids: string) => callTool(tools, "read_items", { ids }, "orchestrator") as any;
  const [item] = await read("bead:bd-2");
  assert.deepEqual([item.text, item.waitsOn.map((d: any) => d.id), item.openParts.map((d: any) => d.id), item.comments], ["Build it", ["bd-4"], ["bd-2.1"], [{ at: "2026-12-13", by: "owner", text: "Leave the old one" }]]);
  await assert.rejects(read("bd-2 --help"), /--help is not one of its items/);
  await assert.rejects(read("bd-7"), /there is no bead bd-7/);
  await assert.rejects(read(" "), /1 to 8/);
});

test("a bead that waits only on work its task is built on is claimed though that has not landed, and any other wait is refused as before", async () => {
  const claim = async (waitsOn: readonly string[], builtOn: readonly string[], status = "open"): Promise<string> => {
    const ran: string[] = [];
    await beads("/", async (_c, args) => (ran.push(args.join(" ")), JSON.stringify([{ id: "bd-1", status, assignee: null, dependencies: [
      { id: "bd-8", status: "open", dependency_type: "parent-child" }, { id: "bd-9", status: "closed", dependency_type: "blocks" },
      ...waitsOn.map((id) => ({ id, status: "in_progress", dependency_type: "blocks" }))] }]))).tell("bd-1", "started", "Started", builtOn);
    return ran.at(-1)!;
  };
  const plain = "update bd-1 --claim --actor harness";
  assert.equal(await claim(["bd-2"], ["bd-2", "bd-4"]), "update bd-1 --claim --force --actor harness");
  assert.equal(await claim([], ["bd-2"]), plain);
  assert.equal(await claim(["bd-2", "bd-3"], ["bd-2"]), plain);
  assert.equal(await claim(["bd-3"], []), plain);
  assert.equal(await claim(["bd-2"], ["bd-2"], "deferred"), plain);
});

test("a task's tracker is told what the task is built on: done work before it in its swarm, near or far, and nothing beside it", async () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, RULES), claims: string[] = [];
  const sources = new Sources(engine, {} as Queue, { project: { sources: ["bead"], repo: "/" } } as unknown as Repo, async (_c, args) => {
    if (args[0] === "update") claims.push(args.join(" "));
    return JSON.stringify([{ id: args[1], status: "open", assignee: null, dependencies: ["bd-1", "bd-2"].map((id) => ({ id, status: "in_progress", dependency_type: "blocks" })) }]);
  });
  const t = (key: string, n: number, ...deps: string[]) => ({ key, title: key, brief: "b", deps, files: [key], checks: ["true"], source: `bead:bd-${n}` });
  engine.createSwarm("s", "g", [t("a", 1), t("b", 2, "a"), t("c", 3, "b"), t("beside", 4)]);
  store.run("update tasks set state = 'done' where key in ('a','b')");
  for (const key of ["c", "beside"]) {
    store.tx(() => engine.effect(`tell:${key}`, "tell", `s/${key}`, { source: `bead:bd-${key === "c" ? 3 : 4}`, news: "started" }));
    await sources.carry(store.one("select * from effects where key = ?", `tell:${key}`)!);
  }
  assert.deepEqual(claims, ["update bd-3 --claim --force --actor harness", "update bd-4 --claim --actor harness"]);
});
