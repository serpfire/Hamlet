import assert from "node:assert/strict";
import { test } from "node:test";
import { overview, type Hand, type Part } from "../src/areas.ts";
import { Engine, RULES } from "../src/engine.ts";
import { placesOf, type Piece } from "../src/order.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const DAY = 86_400_000, now = 10 * DAY;
type Row = Readonly<{ id: string; parent?: string; epic?: true; closed?: number; on?: string[]; labels?: string[] }>;
const rows: Row[] = [
  { id: "m", epic: true }, { id: "m.1", parent: "m", epic: true }, { id: "m.1.1", parent: "m.1", closed: now - 1 }, { id: "m.1.2", parent: "m.1" }, { id: "m.1.3", parent: "m.1", on: ["base"] },
  { id: "m.2", parent: "m", epic: true, closed: 1 }, { id: "m.2.1", parent: "m.2", closed: 1 }, { id: "m.3", parent: "m" }, { id: "m.4", parent: "m", epic: true }, { id: "m.4.1", parent: "m.4" }, { id: "m.4.2", parent: "m.4" },
  { id: "base" }, { id: "s", epic: true }, { id: "s.1", parent: "s" }, { id: "o", epic: true }, { id: "o.1", parent: "o" }, { id: "p", epic: true, labels: ["parked"] }, { id: "p.1", parent: "p" },
];
const pieces = rows.filter((r) => r.closed === undefined).map((r): Piece => ({ id: r.id, title: `Epic · ${r.id}`, status: "open", priority: 2, epic: r.epic ?? false, assignee: null, labels: r.labels ?? [], parent: r.parent ?? null, parked: false, deps: (r.on ?? []).map((id) => ({ id, open: true })) }));
const under = (...ids: string[]): Part[] => rows.filter((r) => ids.some((id) => r.id === id || r.id.startsWith(`${id}.`))).map((r) => ({ id: r.id, title: `Epic · ${r.id}`, closed: r.closed !== undefined, parent: r.parent ?? null, at: r.closed ?? null }));
const area = (name: string, ...items: string[]) => ({ name, items, by: null });
const hands = new Map<string, Hand>([["m.4.1", "built"], ["m.4.2", "going"]]);
const sum = (n: any): string => `${n.done}/${n.built}/${n.going}/${n.stuck}/${n.ready}/${n.waits}`;

test("an area says how far it and each epic in it are, with what it waits for counted in", () => {
  const { areas: [m, s], others } = overview([area("Move", "m"), area("Setup", "s")], pieces, under("m", "s"), hands, now);
  assert.deepEqual([sum(m), m.lately, m.outside], ["2/1/1/0/3/1", 1, 1], "base is outside, and m.1.3 waits for it");
  assert.deepEqual(m.epics.map((e) => `${e.title} ${sum(e)}`), ["m.4 0/1/1/0/0/0", "m.1 1/0/0/0/1/1", "m.2 1/0/0/0/0/0"], "what is in hand first, what is finished last");
  assert.deepEqual([sum(m.singles), m.next.map((n) => n.id)], ["0/0/0/0/1/0", ["base", "m.1.2", "m.3"]]);
  assert.deepEqual([sum(s), s.next.map((n) => n.id)], ["0/0/0/0/1/0", ["s.1"]]);
  assert.deepEqual(others.map((o) => [o.id, o.left, o.aside]), [["o", 1, false], ["p", 1, true]]);
});

test("an epic put first is counted there and no longer in the area it came from, and one put below it holds nothing", () => {
  const first = overview([area("One", "m.1"), area("Move", "m")], pieces, under("m"), hands, now).areas;
  assert.deepEqual(first.map(sum), ["1/0/0/0/2/1", "1/1/1/0/1/0"]);
  assert.deepEqual(first[1].epics.map((e) => e.id), ["m.4", "m.2"]);
  assert.equal(sum(overview([area("Move", "m"), area("One", "m.1")], pieces, under("m"), hands, now).areas[1]), "0/0/0/0/0/0");
});

test("the tracker is read level by level, with what the harness has in hand, and a short answer is refused", async () => {
  const bead = (id: string, more: object = {}) => ({ id, title: id, status: "open", issue_type: "task", ...more }), kid = (id: string, status = "open") => ({ id, status, dependency_type: "parent-child" });
  const all = [bead("bd-1", { issue_type: "epic", dependents: [kid("bd-2", "closed"), kid("bd-3"), kid("bd-4"), kid("bd-5"), kid("bd-6", "tombstone"), { id: "bd-7", status: "open", dependency_type: "blocks" }] }),
    bead("bd-2", { parent: "bd-1", status: "closed", closed_at: "2026-12-22T00:00:00Z", dependents: [kid("bd-8", "closed")] }), bead("bd-8", { parent: "bd-2", status: "closed", closed_at: "2026-12-22T00:00:00Z" }), bead("bd-3", { parent: "bd-1" }), bead("bd-4", { parent: "bd-1" }), bead("bd-5", { parent: "bd-1" }), bead("bd-7")];
  const store = new Store(":memory:", () => Date.parse("2026-12-22T12:00:00Z")), engine = new Engine(store, RULES);
  let gone = "";
  const sources = new Sources(engine, {} as Queue, { project: { sources: ["bead"], repo: "/" } } as unknown as Repo, async (_c, args) => {
    const found = (args[0] === "list" ? all.filter((b) => b.status === "open") : all.filter((b) => args.includes(b.id))).filter((b) => b.id !== gone);
    if (found.length === 0) throw new Error("not found");
    return JSON.stringify(found);
  });
  assert.equal(sources.ordered, true);
  await assert.rejects(sources.setAreas([area("A", "bd-1"), area("B", "bd-1")]), /twice/);
  await sources.setAreas([area("A", "bd-1")]);
  const plan = (key: string, source: string, ...deps: string[]) => ({ key, title: key, brief: "b", deps, files: [key], checks: ["true"], source });
  engine.createSwarm("s", "g", [plan("a", "bead:bd-3"), plan("b", "bead:bd-4", "a")]);
  const { areas: [a] } = await sources.overview();
  assert.deepEqual([sum(a), a.lately, a.next.map((n) => n.id)], ["1/0/1/0/2/0", 1, ["bd-4", "bd-5"]], "planned work that has not begun can still start");
  gone = "bd-8";
  await assert.rejects(sources.overview(), /not found|0 of 1/);
});

test("planned tasks take the area of their item, of what waits for them, or of their swarm", () => {
  const areas = [area("Move", "m"), area("Setup", "s")], inside = { asked: ["bead:m.1", "bead:s.1", "bead:s.2", "bead:x"], areas: { m: ["bead:m.1"], s: ["bead:s.1", "bead:s.2"] } };
  const t = (id: string, source: string | null = null, needs: string[] = [], begun = false) => ({ id, swarm: id.split("/")[0], source, needs, begun });
  const tasks = [t("a/first"), t("a/last", "bead:s.1", ["a/first"]), t("a/loose"), t("b/base", "bead:s.2"), t("b/top", "bead:m.1", ["b/base"]), t("c/asked", "bead:x"), t("d/none"), t("a/again", "bead:s.1", [], true)];
  assert.deepEqual(Object.fromEntries(placesOf(areas, inside, tasks)), { "a/first": 1, "a/last": 1, "a/loose": 1, "b/base": 0, "b/top": 0, "c/asked": 2, "d/none": 2, "a/again": 0 });
  assert.deepEqual(Object.fromEntries(placesOf([areas[1], areas[0]], inside, tasks.slice(0, 5))), { "a/first": 0, "a/last": 0, "a/loose": 0, "b/base": 0, "b/top": 1 });
  assert.deepEqual([...new Set(placesOf(areas, { asked: [], areas: {} }, tasks).values())], [0], "nothing read yet: as before there were areas");
  assert.deepEqual([...placesOf(areas, inside, [t("r/x", null, ["r/y"]), t("r/y", "bead:s.1", ["r/x"])]).values()], [1, 1], "a ring ends");
});

test("planned tasks start in the order of the areas, a quick change in none after them, and a new order holds at once without a read", async () => {
  const bead = (id: string, parent?: string) => ({ id, title: id, status: "open", issue_type: parent ? "task" : "epic", ...(parent ? { parent } : {}) });
  const all = [bead("bd-1"), bead("bd-2"), bead("bd-1a", "bd-1"), bead("bd-2a", "bd-2")], kids = (id: string) => all.filter((b: any) => b.parent === id).map((b) => ({ id: b.id, status: "open", dependency_type: "parent-child" }));
  const at = async (order: string[]) => {
    const engine = new Engine(new Store(":memory:", () => 1), { ...RULES, slots: 1 }), { store } = engine;
    let reads = 0;
    const sources = new Sources(engine, {} as Queue, { project: { sources: ["bead"], repo: "/" } } as unknown as Repo, async (_c, args) => ((reads += Number(args[0] === "list")), JSON.stringify((args[0] === "list" ? all : all.filter((b) => args.includes(b.id))).map((b) => ({ ...b, dependents: kids(b.id) })))));
    const plan = (key: string, source?: string, ...deps: string[]) => ({ key, title: key, brief: "b", deps, files: [key], checks: ["true"], ...(source ? { source } : {}) });
    store.set("limit.claude", JSON.stringify({ blocked: true, resetsAt: 9e9 }));
    // In "setup" more waits on the first task than on anything in "move".
    engine.createSwarm("setup", "g", [plan("a"), plan("b", undefined, "a"), plan("c", "bead:bd-2a", "b")]);
    engine.createSwarm("move", "g", [plan("x", "bead:bd-1a")]);
    engine.quick("mend it", ["true"]);
    await sources.setAreas([area("Move", "bd-1"), area("Setup", "bd-2")]);
    await sources.placeTasks();
    const once = reads;
    await sources.setAreas(order.map((id) => area(id, id)));
    await sources.placeTasks();
    assert.equal(reads, once, "the same areas are not read again");
    store.set("limit.claude", null);
    store.tx(() => engine.schedule());
    const began: string[] = [];
    await new Runner(engine, { turn: async (i) => (began.push(i.task), { outcome: "finished", summary: "ok" }), check: async () => ({ ok: true, failures: [] }) }).untilIdle();
    return began;
  };
  assert.deepEqual(await at(["bd-1", "bd-2"]), ["move/x", "setup/a", "setup/b", "setup/c", "quick-1/change"]);
  assert.deepEqual(await at(["bd-2", "bd-1"]), ["setup/a", "setup/b", "setup/c", "move/x", "quick-1/change"]);
});
