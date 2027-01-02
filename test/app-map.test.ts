// The map of the app: where each item is, what is being worked on there, and how the list of parts is written and changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppMap, mapTools } from "../src/app-map.ts";
import { callTool } from "../src/control.ts";
import type { Layout } from "../src/places.ts";
import { bakery, ITEMS, NOW } from "./alike-rig.ts";

const DAY = 86_400_000, FILES = ["src/basket/store.ts", "src/oven/probe.ts", "src/invoice/pdf.ts", "src/search/filter.ts"];
const LAYOUT: Layout = { parts: [{ name: "Shop", parts: [{ name: "Basket", paths: ["src/basket/"] }, { name: "Search", paths: ["src/search/"] }] }, { name: "Kitchen", parts: [{ name: "Oven", paths: ["src/oven/"], words: ["hot"] }] }, { name: "Office", paths: ["src/invoice/"] }] };
const mapped = (given: Parameters<typeof bakery>[0] = ITEMS, layout: Layout | null = LAYOUT, files = FILES) => {
  const b = bakery(given), map = new AppMap(b.engine, b.sources, b.gather, { listMain: async () => files }, layout), tools = mapTools(map);
  b.sources.map = map;
  // The files on main come by way of what compares items.
  Object.assign((b.gather as any).repo, { listMain: async () => files });
  return { ...b, map, tool: async (name: string, args: object, by = "orchestrator"): Promise<any> => callTool(tools, name, args, by) };
};
const open = (c: any): number => c.going + c.stuck + c.built + c.begun + c.ready + c.waits;
/** What is open in each part that has something, by its whole name. */
const held = async (map: AppMap): Promise<object> => { const v = await map.view(); return Object.fromEntries([...v.parts.flatMap((p) => [p, ...p.parts]), { ...v.loose, at: "-" }].filter((c) => open(c) > 0).map((c) => [c.at, open(c)])); };
const ids = (all: readonly { id: string }[]): string[] => all.map((i) => i.id);

test("every item is in one part, and a part holds what its smaller ones do", async () => {
  const { map } = mapped([...ITEMS, { id: "bd-7", title: "Shop: a sign on the door" }, { id: "bd-8", title: "Paint the wall" }]), view = await map.view();
  assert.deepEqual(await held(map), { Shop: 4, "Shop/Basket": 2, "Shop/Search": 1, Kitchen: 2, "Kitchen/Oven": 2, Office: 1, "-": 1 });
  assert.deepEqual([view.named, view.tracker, view.live, view.begun], ["project", "bead", [], []]);
  assert.deepEqual(ids((await map.part("Shop")).open), ["bd-7"], "a whole part gives what is in none of its smaller ones");
  assert.deepEqual(ids((await map.part("Shop/Basket")).open), ["bd-2", "bd-1"], "what matters most comes first");
  assert.deepEqual(ids((await map.part("")).open), ["bd-8"]);
  await assert.rejects(map.part("Garden"), /there is no part Garden/);
});

test("each open item counts by where its work stands, and an epic by what is in it", async () => {
  const at = (days: number): string => new Date(NOW - days * DAY).toISOString(), file = (name: string): object => ({ description: `In ${name}.` });
  const { map } = mapped([
    { id: "bd-1", title: "Epic · Shop: a new basket", issue_type: "epic", ...file("src/basket/store.ts") },
    { id: "bd-2", title: "It says nothing of itself", parent: "bd-1" },
    { id: "bd-3", title: "It waits", on: ["bd-2"], ...file("src/search/filter.ts") },
    { id: "bd-4", title: "It waits for nothing any more", on: ["bd-9"], ...file("src/search/filter.ts") },
    { id: "bd-5", title: "Put off", status: "deferred", ...file("src/oven/probe.ts") },
    { id: "bd-6", title: "Somebody has it", status: "in_progress", updated_at: at(1), ...file("src/oven/probe.ts") },
    { id: "bd-7", title: "Somebody had it", status: "in_progress", updated_at: at(9), ...file("src/oven/probe.ts") },
    { id: "bd-8", title: "Live long ago", status: "closed", close_reason: "Landed", closed_at: at(40), ...file("src/oven/probe.ts") },
    { id: "bd-9", title: "Live lately", status: "closed", close_reason: "Landed", closed_at: at(3), ...file("src/oven/probe.ts") },
    { id: "bd-10", title: "Not wanted", status: "closed", close_reason: "Not wanted", closed_at: at(3), ...file("src/oven/probe.ts") },
  ]), view = await map.view(), of = (name: string): any => view.parts.flatMap((p) => p.parts).find((p) => p.at === name);
  const pick = ({ ready, waits, begun, aside, done, lately }: any): object => ({ ready, waits, begun, aside, done, lately });
  assert.deepEqual(pick(of("Shop/Basket")), { ready: 1, waits: 0, begun: 0, aside: 0, done: 0, lately: 0 }, "the one in the epic is where its epic is, and the epic itself is no work");
  assert.deepEqual(pick(of("Shop/Search")), { ready: 1, waits: 1, begun: 0, aside: 0, done: 0, lately: 0 });
  assert.deepEqual(pick(of("Kitchen/Oven")), { ready: 1, waits: 0, begun: 1, aside: 1, done: 2, lately: 1 }, "a claim that nobody touched for days is none");
  assert.deepEqual(view.begun, [{ id: "bd-6", title: "Somebody has it", at: "Kitchen/Oven" }]);
  const basket = await map.part("Shop/Basket"), oven = await map.part("Kitchen/Oven");
  assert.deepEqual(basket.open.map((i) => [i.id, i.by, i.epic]), [["bd-2", "epic", { id: "bd-1", title: "A new basket" }]]);
  assert.deepEqual([ids(oven.open), ids(oven.done)], [["bd-6", "bd-7", "bd-5"], ["bd-9"]], "what went live is shown for as long as it counts as lately");
});

test("all work is counted once more by the outermost epic that it is in, also what is closed, and the rest can be opened too", async () => {
  const at = (days: number): string => new Date(NOW - days * DAY).toISOString(), landed = (days: number): object => ({ status: "closed", close_reason: "Landed", closed_at: at(days) });
  const { map, engine, store, task, beads } = mapped([
    { id: "bd-1", title: "Epic · A new basket", issue_type: "epic" }, { id: "bd-2", title: "Its handle", issue_type: "epic", parent: "bd-1" }, { id: "bd-3", title: "Bend it", parent: "bd-2", on: ["bd-8"] }, { id: "bd-4", title: "Its colour", parent: "bd-1", status: "deferred" },
    { id: "bd-5", title: "Its lid", issue_type: "epic", parent: "bd-1", ...landed(30) }, { id: "bd-6", title: "Hinges", parent: "bd-5", ...landed(30) }, { id: "bd-7", title: "Its feet", parent: "bd-1", ...landed(2) },
    { id: "bd-8", title: "Paint the wall" }, { id: "bd-9", title: "Sweep", ...landed(3) }, { id: "bd-10", title: "An old epic", issue_type: "epic", ...landed(90) }, { id: "bd-11", title: "Long done", parent: "bd-10", ...landed(90) },
  ] as never);
  engine.createSwarm("s", "g", [task("a", "bd-3"), task("b", "bd-8"), task("c", "bd-7")] as never);
  store.run("update tasks set state = 'running' where id = 's/a'"), store.run("update tasks set state = 'done' where id = 's/c'"), store.run("insert or replace into cars (task, sha, state) values ('s/c', 'a', 'landed')"), store.event("car.live", "s/c", {});
  const view = await map.view(), pick = (c: any): object => [c.at, c.name, c.going, c.ready, c.waits, c.aside, c.done, c.lately];
  assert.deepEqual(view.epics.map(pick), [["epic:bd-1", "A new basket", 1, 0, 0, 1, 2, 1]], "what is in a closed epic inside counts too, and an epic that is long over is not shown");
  assert.deepEqual(pick(view.apart), ["epic:", "In no epic", 0, 1, 0, 0, 1, 1]);
  assert.deepEqual([view.live.map((l) => [l.task, l.epic]), view.landed], [[["s/a", "bd-1"], ["s/b", null]], { "s/c": "bd-1" }]);
  const sum = (all: readonly any[]): number => all.reduce((n, c) => n + open(c) + c.aside, 0);
  assert.equal(sum([...view.epics, view.apart]), sum([...view.parts, view.loose]), "both ways hold the same work");
  const apart = await map.near("epic:");
  assert.deepEqual([ids(apart.open), ids(apart.done)], [["bd-8"], ["bd-9"]]);
});

test("work in hand shows in every part it touches, what is held up and built too", async () => {
  const { map, engine, store, task } = mapped(), set = (key: string, state: string, car?: string): void => { store.run("update tasks set state = ? where id = ?", state, `s/${key}`); if (car) store.run("insert or replace into cars (task, sha, state) values (?, 'a', ?)", `s/${key}`, car); };
  engine.createSwarm("s", "g", [task("a", "bd-1", { files: ["src/basket/store.ts", "src/invoice/pdf.ts"] }), task("b", "bd-3", { files: ["src/oven/probe.ts"] }), task("c", "bd-6", { files: ["src/search/filter.ts"] }), task("d", undefined, { title: "GOAL. Tidy the oven's code", deps: ["b"], files: ["src/oven/probe.ts"] }), task("e", "bd-5", { deps: ["a"], files: ["src/invoice/pdf.ts"] })]);
  set("a", "running"), set("b", "failed"), set("c", "done", "queued");
  const { live, parts } = await map.view();
  assert.deepEqual(live.map((l) => [l.task, l.item, l.title, l.state, l.stands, l.at, l.touches]), [
    ["s/a", "bd-1", "The basket forgets its items after a reload", "running", "going", "Shop/Basket", ["Shop/Basket", "Office"]],
    ["s/b", "bd-3", "Show the oven's temperature on the wall screen", "failed", "stuck", "Kitchen/Oven", ["Kitchen/Oven"]],
    ["s/c", "bd-6", "Search finds cakes by their allergens", "queued", "built", "Shop/Search", ["Shop/Search"]],
    ["s/d", null, "Tidy the oven's code", "open", "planned", "Kitchen/Oven", ["Kitchen/Oven"]],
    ["s/e", "bd-5", "Send the weekly invoice as a PDF", "open", "planned", "Office", ["Office"]],
  ]);
  const of = (name: string): any => parts.flatMap((p) => [p, ...p.parts]).find((p) => p.at === name);
  assert.deepEqual([of("Shop").live, of("Shop/Basket").live, of("Kitchen/Oven").live, of("Office").live], [[0, 2], [0], [1, 3], [0, 4]]);
  assert.deepEqual([of("Shop").going, of("Shop").built, of("Kitchen").stuck, of("Office").ready], [1, 1, 1, 1], "each item counts once, where it is");
  assert.equal((await map.part("Shop/Basket")).open.find((i) => i.id === "bd-1")!.task, "s/a");
  set("c", "done", "removed");
  const after = await map.view();
  assert.deepEqual([after.live.length, after.parts[0].parts[1].ready, after.parts[0].stuck], [4, 1, 0], "a change that was taken out of the line holds nothing up: its item can be built again");
});

test("an item that the tracker put off while Hamlet plans it is not set aside", async () => {
  const { map, engine, task } = mapped([{ ...ITEMS[0], status: "deferred" }]);
  assert.equal((await map.view()).parts[0].aside, 1);
  engine.createSwarm("s", "g", [task("a", "bd-1")]);
  const [shop] = (await map.view()).parts;
  assert.deepEqual([shop.aside, shop.ready], [0, 1]);
});

test("The owner moves items to another part, where they stay until the owner lets go of them", async () => {
  const { map, tool, beads, gather, events } = mapped();
  await assert.rejects(tool("place_items", { items: ["bd-3"], part: "Office" }), /[Tt]he owner/, "only the owner does");
  await assert.rejects(tool("place_items", { items: ["bd-99"], part: "Office" }, "owner"), /bd-99 is not in the tracker/);
  await assert.rejects(tool("place_items", { items: ["bd-3"], part: "Garden" }, "owner"), /there is no part Garden/);
  assert.equal(await tool("place_items", { items: ["bd-3", "bd-4"], part: "Shop/Search" }, "owner"), "2 items are in Shop, Search now.");
  assert.deepEqual(await held(map), { Shop: 5, "Shop/Basket": 2, "Shop/Search": 3, Office: 1 });
  beads.get("bd-3")!.title = "Kitchen: another name", gather.forget();
  const [moved] = (await map.part("Shop/Search")).open.filter((i) => i.id === "bd-3");
  assert.deepEqual([moved.by, moved.also], ["owner", ["Kitchen/Oven"]]);
  assert.equal(await tool("place_items", { items: ["bd-3"] }, "owner"), "bd-3 is sorted by what it says of itself again.");
  assert.deepEqual(await held(map), { Shop: 4, "Shop/Basket": 2, "Shop/Search": 2, Kitchen: 1, "Kitchen/Oven": 1, Office: 1 });
  assert.deepEqual(events("items.placed").map((e) => [e.items, e.to, e.by]), [[["bd-3", "bd-4"], "Shop/Search", "owner"], [["bd-3"], null, "owner"]]);
});

test("without a list the folders are the parts, and Hamlet writes the list for any app", async () => {
  const { map, tool, events } = mapped(ITEMS, null);
  assert.equal((await map.view()).named, "folders");
  assert.deepEqual(await held(map), { Basket: 2, Oven: 2, Invoice: 1, Search: 1 });
  assert.deepEqual(await tool("read_parts", {}), { named: "nobody has named the parts, so these are the folders of the code", parts: ["Basket", "Oven", "Invoice", "Search"].map((name) => ({ name })), code: "100 in 100 code files are in a part." });
  const said = await tool("set_parts", { parts: [{ name: "Shop", parts: [{ name: "Basket", paths: ["src/basket/"] }] }] });
  assert.equal(said, "The board has 1 part with 1 smaller one now. 25 in 100 code files are in a part. In none are src/oven (1), src/invoice (1), src/search (1).", "it says what is missing yet");
  assert.match(await tool("set_parts", { parts: [{ name: "Kitchen", paths: ["src/oven/"] }, { name: "Rest", paths: ["src/"] }] }), /^The board has 3 parts with 1 smaller one now\. 100 in 100/);
  assert.equal((await map.view()).named, "hamlet");
  assert.deepEqual(await held(map), { Shop: 2, "Shop/Basket": 2, Kitchen: 2, Rest: 2 });
  await tool("set_parts", { parts: [{ name: "Kitchen", paths: ["src/oven/"], words: ["bakers"] }], gone: ["Rest"] });
  assert.deepEqual((await tool("read_parts", {})).parts, [{ name: "Shop", parts: ["Basket"] }, { name: "Kitchen" }], "one that is given takes the place of the one with its name");
  assert.deepEqual(await tool("read_parts", { part: "kitchen" }), { name: "Kitchen", paths: ["src/oven/"], words: ["bakers"] });
  await assert.rejects(tool("set_parts", { parts: [{ name: "A/B" }] }), /A\/B needs a name with no slash/);
  await assert.rejects(tool("set_parts", { gone: ["Garden"] }), /there is no part Garden to leave out/);
  await assert.rejects(tool("set_parts", { gone: ["Shop", "Kitchen"] }), /parts is not a list with something in it/);
  await tool("set_parts", {});
  assert.equal((await map.view()).named, "folders", "nothing given, and the project's own list counts again");
  assert.equal(events("parts.set").at(-1)!.reset, true);
});

test("what the owner put by hand goes along when the list of parts changes, by the code of the part it was in", async () => {
  const { map, tool, events } = mapped(ITEMS, null);
  await tool("place_items", { items: ["bd-5", "bd-6"], part: "Oven" }, "owner");
  const said = await tool("set_parts", { parts: [{ name: "Shop", paths: ["src/basket/", "src/search/"] }] });
  assert.match(said, / [Tt]he owner put 2 items by hand in Oven, which is no part now, so they are sorted by what they say until there is a part with that name or with its code\.$/);
  assert.deepEqual(await held(map), { Shop: 3, "-": 3 });
  assert.doesNotMatch(await tool("set_parts", { parts: [{ name: "Kitchen", parts: [{ name: "Probes", paths: ["src/oven/"] }] }] }), /by hand/, "a list is often written a few parts at a time");
  assert.deepEqual(await held(map), { Shop: 2, Kitchen: 4, "Kitchen/Probes": 4 });
  assert.deepEqual([(await map.part("Kitchen/Probes")).open.filter((i) => i.by === "owner").length, events("parts.set").at(-1)!.carried], [2, 2]);
});

test("the two lines that items have for their page and for what is only read are set and taken away, and the project's own list comes back", async () => {
  const { map, tool, events } = mapped([{ id: "bd-1", title: "It is slow", description: "Page: /cart" }], { parts: [{ name: "Shop", routes: ["/cart"] }, { name: "Office" }], routes: "Lives at:" }), at = async (): Promise<unknown> => [Object.keys(await held(map))[0], (await map.view()).named];
  assert.deepEqual(await at(), ["-", "project"]);
  await tool("set_parts", { routes: "Page:" });
  assert.deepEqual(await at(), ["Shop", "hamlet"]);
  await tool("set_parts", { routes: "" });
  assert.deepEqual(await at(), ["Shop", "hamlet"], "with no line for it a page counts wherever it stands");
  await tool("set_parts", {});
  assert.deepEqual(await at(), ["-", "project"]);
  assert.equal(events("parts.set").at(-1)!.was.parts.length, 2, "what Hamlet wrote can be had again");
  assert.equal((await map.view()).file, true);
});

test("an item is landing until its change is live and the tracker knows, and one that is opened again after that can start", async () => {
  const { map, engine, store, task, at, beads, gather } = mapped([ITEMS[2]]), oven = async (): Promise<any> => (await map.view()).parts[1].parts[0], touched = (ms: number): void => { beads.get("bd-3")!.updated_at = new Date(ms).toISOString(), gather.forget(); };
  engine.createSwarm("s", "g", [task("a", "bd-3", { files: ["src/oven/probe.ts"] })]);
  store.run("update tasks set state = 'done' where id = 's/a'"), store.run("insert into cars (task, sha, state) values ('s/a', 'a', 'landed')");
  assert.equal((await oven()).built, 1);
  store.event("car.live", "s/a", {}), touched(NOW - DAY);
  assert.equal((await oven()).built, 1, "the tracker is told in a moment");
  touched(at.now + 1000);
  assert.deepEqual([(await oven()).built, (await oven()).ready], [0, 1]);
  touched(NOW - DAY), at.now += 2 * DAY;
  assert.deepEqual([(await oven()).built, (await oven()).ready], [0, 1], "nobody told the tracker for a day, so it means what it says");
});

test("an epic is no work of its own while something in it is open, also what was put off", async () => {
  const { map } = mapped([{ id: "bd-1", title: "Shop: a new basket", issue_type: "epic" }, { id: "bd-2", title: "Its colour", parent: "bd-1", status: "deferred" }]);
  const [shop] = (await map.view()).parts;
  assert.deepEqual([shop.ready, shop.aside], [0, 1]);
});

test("a file that a standing line names in many items says nothing of any of them", async () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ id: `bd-${i + 1}`, title: `Piece ${i}`, description: `${i < 10 ? "In src/oven/probe.ts. " : ""}The note in src/basket/store.ts is kept up.` }));
  assert.deepEqual(await held(mapped(many.slice(10, 30)).map), { Shop: 20, "Shop/Basket": 20 }, "with few items nothing counts as one");
  const busy = many.map((m, i) => ({ ...m, description: i < 20 ? "In src/basket/store.ts." : i < 50 ? "In src/oven/probe.ts and src/search/filter.ts, and the oven again in src/oven/probe.ts." : "" }));
  assert.equal(((await held(mapped(busy).map)) as any)["Shop/Basket"], 20, "one that a good many items are about is none");
  const { map } = mapped([...many.map((m, i) => (i < 3 ? m : { ...m, description: m.description.replace("In src/oven/probe.ts. ", "") }))]);
  assert.deepEqual(await held(map), { Kitchen: 3, "Kitchen/Oven": 3, "-": 77 });
});

test("without a tracker the map still shows what is being built where", async () => {
  const b = bakery([], { project: { sources: [] } }), map = new AppMap(b.engine, b.sources, b.gather, { listMain: async () => FILES }, LAYOUT);
  b.engine.createSwarm("s", "g", [b.task("a", undefined, { files: ["src/basket/store.ts"] })]);
  const view = await map.view();
  assert.deepEqual([view.tracker, view.live.map((l) => l.touches), view.parts.map(open)], [null, [["Shop/Basket"]], [0, 0, 0]]);
  assert.deepEqual((await map.part("Shop/Basket")).open, []);
});

test("without a tracker the code is looked at each time, since nothing else says that it changed", async () => {
  const b = bakery([], { project: { sources: [] } }), files = ["web/a.ts"], map = new AppMap(b.engine, b.sources, b.gather, { listMain: async () => [...files] }, null), names = async (): Promise<string[]> => (await map.view()).parts.map((p) => p.name);
  assert.deepEqual(await names(), ["Web"]);
  files.push("api/b.ts");
  assert.deepEqual(await names(), ["Web", "API"]);
});

test("the orchestrator can tell the owner what is worked on where", async () => {
  const { engine, tool, task } = mapped();
  engine.createSwarm("s", "g", [task("a", "bd-1", { files: ["src/basket/store.ts", "src/oven/probe.ts"] })]);
  const all = await tool("work_by_part", {});
  assert.deepEqual(all.in_hand.map((l: any) => [l.task, l.touches]), [["s/a", ["Shop/Basket", "Kitchen/Oven"]]]);
  assert.deepEqual(all.parts[0], { name: "Shop", ready: 3, tasks: ["s/a"], parts: [{ name: "Basket", ready: 2, tasks: ["s/a"] }, { name: "Search", ready: 1 }] });
  const { open, touches_it_from_elsewhere: near } = await tool("work_by_part", { part: "Shop/Basket" });
  assert.deepEqual(open, [{ id: "bd-2", title: "Basket loses its items after a reload", stands: "ready" }, { id: "bd-1", title: "The basket forgets its items after a reload", stands: "ready", task: "s/a" }]);
  assert.deepEqual(near, []);
});

test("what is up next is counted once, in the first area that holds it or waits for it, and all of it can be opened", async () => {
  const file = (name: string): object => ({ description: `In ${name}.` }), { map, sources } = mapped([
    { id: "bd-1", title: "Epic · A new basket", issue_type: "epic", ...file("src/basket/store.ts") }, { id: "bd-2", title: "Its colour", parent: "bd-1" }, { id: "bd-3", title: "Its handle", parent: "bd-1", on: ["bd-4"] },
    { id: "bd-4", title: "Order leather", ...file("src/invoice/pdf.ts") }, { id: "bd-5", title: "Epic · Its lining", issue_type: "epic", parent: "bd-1" }, { id: "bd-6", title: "Cut the cloth", parent: "bd-5", ...file("src/oven/probe.ts") },
    { id: "bd-7", title: "The oven is cold", ...file("src/oven/probe.ts") }, { id: "bd-8", title: "The oven is loud", status: "deferred", ...file("src/oven/probe.ts") }, { id: "bd-9", title: "Basket squeaks", ...file("src/basket/store.ts") }, { id: "bd-10", title: "Pay by card", ...file("src/invoice/pdf.ts") },
  ]);
  await sources.setAreas([{ name: "Oven", items: ["part:Kitchen/Oven"], by: null }, { name: "New basket", items: ["bd-1"], by: "2027-02-01" }, { name: "Shop", items: ["part:Shop"], by: null }, { name: "Squeak", items: ["bd-9"], by: null }]);
  const view = await map.view(), of = (name: string): any => view.parts.flatMap((p) => [p, ...p.parts]).find((p) => p.at === name);
  assert.deepEqual(view.next.map((n) => [n.name, n.kind, n.part, n.by, n.gone, n.ready, n.waits, n.before]), [
    ["Oven", "part", "Kitchen/Oven", null, false, 2, 0, [0, 0]], ["New basket", "epic", null, "2027-02-01", false, 2, 1, [1, 0]], ["Shop", "part", "Shop", null, false, 1, 0, [0, 0]], ["Squeak", "item", null, null, false, 0, 0, [0, 0]],
  ], "the piece of the epic that is about the oven is taken with the oven, and the leather is needed for the basket");
  assert.deepEqual([of("Shop").up, of("Shop/Basket").up, of("Kitchen").up, of("Office").up, [of("Office").ready, of("Office").waits]], [[[1, 1, 1], [2, 1, 0]], [[1, 1, 1], [2, 1, 0]], [[0, 2, 0]], [[1, 1, 0]], [2, 0]]);
  const epic: any = await map.near("epic:bd-1"), before: any = await map.near("before:bd-1"), part: any = await map.near("Kitchen/Oven"), pick = (all: any[]): unknown => all.map((i) => [i.id, i.next]);
  assert.deepEqual([epic.name, pick(epic.open), epic.parts.map((c: any) => [c.at, c.name, c.ready, c.up])], ["A new basket", [["bd-2", 1], ["bd-3", 1]], [["epic:bd-5", "Its lining", 1, [[0, 1, 0]]]]]);
  assert.deepEqual([pick(before.open), pick(part.open)], [[["bd-4", 1]], [["bd-6", 0], ["bd-7", 0], ["bd-8", null]]], "what was put off is not up next");
  assert.deepEqual(((await map.near("epic:bd-5")) as any).path, [{ at: "epic:bd-1", name: "A new basket" }]);
  assert.deepEqual(((await map.near("before:part:Shop")) as any).open, []);
  assert.deepEqual(((await map.near("epic:bd-9+bd-10")) as any).open.map((i: any) => i.id), ["bd-9", "bd-10"], "several beads that are one area");
  await assert.rejects(map.near("epic:bd-99"), /bd-99 is not in the tracker/);
});

test("work is taken by the parts that are up next, in their order, and a part holds what is moved there and what comes in later", async () => {
  const { map, sources, tool, call, beads, gather, store } = mapped(), order = async (): Promise<unknown> => (await call("next_work", { limit: 9 })).next.map((n: any) => `${n.area} ${n.id}`);
  await call("set_areas", { areas: [{ name: "Kitchen", items: ["part:Kitchen"] }, { name: "Basket", items: ["part:Shop/Basket"] }] });
  assert.deepEqual(await order(), ["Kitchen bd-3", "Kitchen bd-4", "Basket bd-2", "Basket bd-1"]);
  await call("set_areas", { areas: [{ name: "Basket", items: ["part:Shop/Basket"] }, { name: "Kitchen", items: ["part:Kitchen"] }] });
  assert.deepEqual(await order(), ["Basket bd-2", "Basket bd-1", "Kitchen bd-3", "Kitchen bd-4"]);
  await tool("place_items", { items: ["bd-4"], part: "Shop/Basket" }, "owner");
  assert.deepEqual(await order(), ["Basket bd-2", "Basket bd-4", "Basket bd-1", "Kitchen bd-3"]);
  beads.set("bd-7", { ...beads.get("bd-3")!, id: "bd-7", title: "The oven is loud", priority: 0 }), gather.forget();
  assert.deepEqual(await order(), ["Basket bd-2", "Basket bd-4", "Basket bd-1", "Kitchen bd-7", "Kitchen bd-3"]);
  await assert.rejects(call("set_areas", { areas: [{ name: "Garden", items: ["part:Garden"] }] }), /Garden/);
  // When the list of parts is written anew, an area goes on as the part that has its code now, and stays where it is in the order.
  await tool("set_parts", { parts: [{ name: "Bakery", parts: [{ name: "Probes", paths: ["src/oven/"] }] }], gone: ["Kitchen"] });
  assert.deepEqual(sources.areas().map((a) => a.items), [["part:Shop/Basket"], ["part:Bakery/Probes"]]);
  assert.deepEqual((await map.view()).next.map((n) => n.gone), [false, false]);
  await tool("set_parts", { gone: ["Bakery"] });
  assert.deepEqual([(await map.view()).next.map((n) => [n.gone, n.ready]), store.all("select 1 from events where type = 'areas.set' and ref is not null").length > 0], [[[false, 3], [true, 0]], true]);
});

test("a part without its smaller ones can be up next too, and the Work page says how far a part is", async () => {
  const { map, sources } = mapped([...ITEMS, { id: "bd-7", title: "Shop: a sign on the door" }, { id: "bd-8", title: "Shop: a bell", status: "closed", close_reason: "Landed", closed_at: new Date(NOW - 1000).toISOString() }]);
  await sources.setAreas([{ name: "Shop in general", items: ["part:Shop/-"], by: null }, { name: "Shop", items: ["part:Shop"], by: null }]);
  assert.deepEqual((await map.view()).next.map((n) => [n.ready, n.gone]), [[1, false], [3, false]]);
  const { areas } = await sources.overview(), sum = (n: any): unknown => [n.done, n.ready];
  assert.deepEqual(areas.map((a) => [a.name, sum(a), a.epics.map((e) => [e.id, e.title, ...(sum(e) as number[])])]), [["Shop in general", [1, 1], []], ["Shop", [0, 3], [["part:Shop/Basket", "Basket", 0, 2], ["part:Shop/Search", "Search", 0, 1]]]]);
});

test("one item from near says where it stands, what it waits for, also by its epic, and the task that it has or that finished it", async () => {
  const { map, engine, store, task } = mapped([{ id: "bd-1", title: "Epic · Shop: a new basket", issue_type: "epic", on: ["bd-3"] }, { id: "bd-2", title: "Its colour", parent: "bd-1", on: ["bd-4"] }, { id: "bd-3", title: "Kitchen: a hot oven" }, { id: "bd-4", title: "Task · Search: find leather" }, { id: "bd-5", title: "The oven is loud", status: "closed", close_reason: "Landed", closed_at: new Date(NOW - 1000).toISOString() }]);
  engine.createSwarm("s", "g", [task("a", "bd-3"), task("b", "bd-5")]), store.run("update tasks set state = 'done' where id = 's/b'");
  const { parts, ...i } = await map.item("bd-2");
  assert.deepEqual(i, { id: "bd-2", title: "Its colour", at: "Shop/Basket", stands: "waits", task: null, priority: 2, next: null, by: "epic", also: [], epic: { id: "bd-1", title: "A new basket" }, status: "open", waits: [{ id: "bd-4", title: "Find leather" }, { id: "bd-3", title: "A hot oven" }] });
  assert.deepEqual(parts.map((p) => [p.at, ...p.parts.map((s) => s.at)]), [["Shop", "Shop/Basket", "Shop/Search"], ["Kitchen", "Kitchen/Oven"], ["Office"]]);
  assert.deepEqual([(await map.item("bd-3")).task, (await map.item("bd-5")).task, (await map.item("bd-5")).stands, (await map.part("Kitchen/Oven")).done.map((d) => d.task)], ["s/a", "s/b", null, ["s/b"]]);
  await assert.rejects(map.item("bd-99"), /bd-99 is not in the tracker/);
});

/** The items of each area of the owner's now, and how much there is to start in it. */
const upNext = async ({ map, sources }: Pick<ReturnType<typeof mapped>, "map" | "sources">): Promise<unknown> => (await map.view()).next.map((n, i) => [sources.areas()[i].items.join(), n.ready + n.waits]);
const NEWS: readonly { id: string; title: string; description?: string }[] = [{ id: "bd-1", title: "Reports: the list is slow" }, { id: "bd-2", title: "Agency: no logo", description: "In src/reports/agency/a.ts." }, { id: "bd-3", title: "Too many pages", description: "In src/reports/pdf/a.ts." }, { id: "bd-4", title: "A line is cut", description: "In src/reports/pdf/b.ts." }, { id: "bd-5", title: "Export is empty", description: "In src/reports/export/a.ts." }];
const PAPERS = ["src/reports/all.ts", "src/reports/agency/a.ts", "src/reports/pdf/a.ts", "src/reports/pdf/b.ts", "src/reports/export/a.ts", "src/shop/a.ts"];
const SMALL = [{ name: "Agency", paths: ["reports/agency/"] }, { name: "PDF", paths: ["reports/pdf/"] }, { name: "Export", paths: ["reports/export/"] }], REPORTS: Layout = { parts: [{ name: "Reports", paths: ["src/reports/"], parts: SMALL }, { name: "Shop", paths: ["src/shop/"] }] };

test("a part with smaller ones that gets another name keeps all that was in it, and a smaller one that is left out does not grow to the whole part", async () => {
  const of = (...items: string[]) => { const m = mapped(NEWS, REPORTS, PAPERS); return m.sources.setAreas(items.map((i) => ({ name: i.split("/").at(-1)!.replace("part:", ""), items: [i], by: null }))).then(() => m); };
  const named = await of("part:Reports/-", "part:Reports");
  await named.tool("place_items", { items: ["bd-5"], part: "Reports" }, "owner");
  assert.deepEqual(await upNext(named), [["part:Reports/-", 2], ["part:Reports", 3]]);
  await named.tool("set_parts", { parts: [{ name: "Reporting", names: ["Reports"], paths: ["src/reports/"], parts: SMALL }], gone: ["Reports"] });
  assert.deepEqual(await upNext(named), [["part:Reporting/-", 2], ["part:Reporting", 3]]);
  assert.deepEqual([(await named.map.item("bd-5")).at, named.sources.areas()[1].name], ["Reporting", "Reporting"]);
  const less = await of("part:Reports/Export");
  await less.tool("set_parts", { parts: [{ name: "Reports", paths: ["src/reports/"], parts: SMALL.slice(0, 2) }] });
  assert.deepEqual(await upNext(less), [["part:Reports/-", 2]], "its code is in what is about the reports as a whole now, and the other smaller parts are not up next");
});

test("a list that is written a few parts at a time gives an area to the part that gets most of its code, and not to the first that gets some", async () => {
  const m = mapped(NEWS, null, [...PAPERS, ...["b", "c", "d", "e"].map((x) => `src/shop/${x}.ts`)]);
  assert.deepEqual((await m.map.view()).parts.map((p) => p.at).sort(), ["Reports", "Shop"]);
  await m.sources.setAreas([{ name: "Reports", items: ["part:Reports"], by: null }]), await m.tool("place_items", { items: ["bd-5"], part: "Reports" }, "owner");
  assert.match(await m.tool("set_parts", { parts: [{ name: "Shop", paths: ["src/shop/", "src/reports/all.ts"] }] }), /Up next on the board has Reports, and no part has most of that code now\. So no work is taken for it until there is one/);
  assert.deepEqual(await upNext(m), [["part:Reports", 0]], "nobody can tell yet");
  assert.doesNotMatch(await m.tool("set_parts", { parts: [{ name: "Monthly", paths: ["src/reports/"] }] }), /Up next/);
  assert.deepEqual([await upNext(m), (await m.map.item("bd-5")).at], [[["part:Monthly", 4]], "Monthly"]);
});

test("areas and what the owner put by hand go along when the folders on main make other parts, when git gives no files for a while, and when the project changed its list before a start", async () => {
  const files = ["web/reports/a.ts", "web/reports/b.ts", "web/shop/a.ts", "web/shop/b.ts", "web/shop/c.ts", "web/mail/a.ts", "server/a.ts"], items = [{ id: "bd-1", title: "A line is cut", description: "In web/reports/a.ts." }, { id: "bd-2", title: "Too dear", description: "In web/shop/a.ts." }, { id: "bd-3", title: "Anything" }];
  let broken = false;
  const b = bakery(items), list = async (): Promise<string[]> => { if (broken) throw new Error("git is busy"); return [...files]; }, made = (layout: Layout | null): AppMap => { const map = new AppMap(b.engine, b.sources, b.gather, { listMain: list }, layout); b.sources.map = map; return map; };
  Object.assign((b.gather as any).repo, { listMain: list });
  let map = made(null);
  const names = async (): Promise<string[]> => (await map.view()).parts.flatMap((p) => [p.at, ...p.parts.map((s) => s.at)]);
  assert.deepEqual((await names()).sort(), ["Mail", "Reports", "Server", "Shop"]);
  await b.sources.setAreas([{ name: "Reports", items: ["part:Reports"], by: null }, { name: "Shop", items: ["part:Shop"], by: null }]), await map.put(["bd-3"], "Mail", "owner");
  broken = true, b.gather.forget();
  assert.deepEqual(await upNext({ map, sources: b.sources }), [["part:Reports", 1], ["part:Shop", 1]], "the files of the last time stand");
  broken = false, files.push("server/b.ts", "server/c.ts", "server/d.ts"), b.gather.forget();
  assert.deepEqual((await names()).filter((n) => n.startsWith("Web")).sort(), ["Web", "Web/Mail", "Web/Reports", "Web/Shop"]);
  assert.deepEqual([await upNext({ map, sources: b.sources }), (await map.item("bd-3")).at], [[["part:Web/Reports", 1], ["part:Web/Shop", 1]], "Web/Mail"]);
  assert.deepEqual((await b.call("next_work", {})).next.map((n: any) => n.id), ["bd-1", "bd-2"]);
  map = made({ parts: [{ name: "Papers", paths: ["web/reports/"] }, { name: "Counter", paths: ["web/shop/", "web/mail/"] }] });
  assert.deepEqual([await upNext({ map, sources: b.sources }), (await map.item("bd-3")).at], [[["part:Papers", 1], ["part:Counter", 2]], "Counter"]);
});

test("an area whose part is gone holds up no other change, and a part is an area by itself", async () => {
  const m = mapped(NEWS, { parts: [...REPORTS.parts, { name: "Ideas", names: ["idea"] }, { name: "Plans" }] }, PAPERS), area = (items: string[], name = items[0]) => ({ name, items, by: null });
  await m.sources.setAreas([area(["part:Ideas"]), area(["part:Plans"]), area(["part:Shop"])]), await m.tool("set_parts", { gone: ["Ideas", "Plans"] });
  assert.deepEqual((await m.map.view()).next.map((n) => n.gone), [true, true, false]);
  await m.sources.setAreas([area(["part:Plans"]), area(["part:Shop"]), area(["bd-1"])]);
  await assert.rejects(m.sources.setAreas([area(["part:Ideas"])]), /there is no part Ideas/, "one that is not in the list is not put there");
  await assert.rejects(m.sources.setAreas([area(["part:Shop", "part:Reports"])]), /a part of the app is an area by itself/);
  await assert.rejects(m.sources.setAreas([area(["bd-1", "part:Reports"])]), /a part of the app is an area by itself/);
  await m.sources.setAreas([area(["bd-1", "bd-2"])]);
});

test("what Hamlet filed is not somebody else's, and of two tasks for one item the one that came further says where it stands", async () => {
  const { map, engine, store, task } = mapped([{ id: "bd-1", title: "Shop: a bell", status: "in_progress", assignee: "harness", updated_at: new Date(NOW).toISOString() }, { id: "bd-2", title: "Shop: a door", status: "in_progress", assignee: "kim", updated_at: new Date(NOW).toISOString() }]);
  assert.deepEqual([(await map.view()).begun.map((b) => b.id), (await map.item("bd-1")).stands], [["bd-2"], "ready"]);
  engine.createSwarm("s", "g", [task("a", "bd-1"), task("b", "bd-1", { deps: ["a"] })]);
  assert.deepEqual([(await map.item("bd-1")).stands, (await map.item("bd-1")).task], ["ready", "s/a"]);
  store.run("update tasks set state = 'running' where id = 's/a'");
  assert.deepEqual([(await map.item("bd-1")).stands, (await map.item("bd-1")).task, (await map.view()).parts[0].going], ["going", "s/a", 1]);
});

test("what has nothing open in it is work itself and can be opened, and what has counts by that, whatever its kind", async () => {
  const gone = { status: "closed", close_reason: "Landed", closed_at: new Date(NOW - 1000).toISOString() }, { map, sources, call } = mapped([
    { id: "bd-1", title: "Epic · Shop: a bell", issue_type: "epic" }, { id: "bd-2", title: "Buy it", parent: "bd-1", ...gone }, { id: "bd-3", title: "Shop: a door", issue_type: "feature" }, { id: "bd-4", title: "Shop: its frame", parent: "bd-3" }, { id: "bd-5", title: "Shop: its handle", parent: "bd-3" },
    { id: "bd-6", title: "Epic · Office: a desk", issue_type: "epic", status: "deferred" }, { id: "bd-7", title: "Office: a chair", issue_type: "feature", status: "deferred" }, { id: "bd-8", title: "Office: its legs", parent: "bd-7", status: "deferred" }, { id: "bd-9", title: "Epic · Office: a lamp", issue_type: "epic" }, { id: "bd-10", title: "Office: its bulb", parent: "bd-9", status: "deferred" }, { id: "bd-11", title: "Office: a shelf", status: "blocked" },
  ]);
  await sources.setAreas([{ name: "A bell", items: ["bd-1"], by: null }, { name: "A door", items: ["bd-3"], by: null }, { name: "Office", items: ["part:Office"], by: null }]);
  const { next, parts } = await map.view(), office = parts.find((p) => p.at === "Office")!, opened = async (at: string): Promise<string[]> => ((await map.near(at)) as any).open.map((i: any) => i.id);
  assert.deepEqual(next.map((n) => [n.kind, n.ready]), [["epic", 1], ["epic", 2], ["part", 0]]);
  assert.deepEqual([await opened("epic:bd-1"), (await opened("epic:bd-3")).sort()], [["bd-1"], ["bd-4", "bd-5"]]);
  assert.deepEqual([office.ready, office.aside, (await opened("Office")).sort()], [0, 4, ["bd-10", "bd-11", "bd-6", "bd-8"]], "an epic whose piece was put off is no work, and that piece is");
  assert.deepEqual((await call("next_work", { limit: 9 })).next.map((n: any) => n.id).sort(), ["bd-1", "bd-4", "bd-5"], "and it is not offered as work by its part");
});

test("an area says what of it is being worked on, and what counts in one before it", async () => {
  const { map, sources, engine, store, task } = mapped();
  await sources.setAreas([{ name: "Shop", items: ["part:Shop"], by: null }, { name: "Basket", items: ["part:Shop/Basket"], by: null }]);
  engine.createSwarm("s", "g", [task("a", "bd-1")]), store.run("update tasks set state = 'running' where id = 's/a'");
  assert.deepEqual((await map.view()).next.map((n) => [n.name, n.ready, n.hand, n.above]), [["Shop", 2, 1, 0], ["Basket", 0, 0, 1]]);
});

test("planned tasks start in the order of the parts that are up next, and planning one does not take it out of its part", async () => {
  const m = mapped(NEWS, REPORTS, PAPERS), { sources, engine, store, task, tool, breaks, beads, gather } = m, first = async (): Promise<string[]> => { await sources.placeTasks(); const inside = JSON.parse(store.setting("areas.inside")!).areas; return ["part:Reports/Agency", "part:Reports/PDF"].map((k) => inside[k].filter((i: string) => i.startsWith("bead:")).sort().join()); };
  await sources.setAreas([{ name: "Agency", items: ["part:Reports/Agency"], by: null }, { name: "PDF", items: ["part:Reports/PDF"], by: null }]);
  // By its title alone it is the agency's, and the plan has it change the file of another part.
  beads.get("bd-2")!.description = "", engine.createSwarm("s", "g", [task("a", "bd-2", { files: ["src/reports/pdf/a.ts"] }), task("b", "bd-3", { files: ["src/reports/pdf/b.ts"] })]), gather.forget();
  assert.deepEqual(await first(), ["bead:bd-2", "bead:bd-3"]);
  await tool("place_items", { items: ["bd-3"], part: "Reports/Agency" }, "owner");
  assert.deepEqual(await first(), ["bead:bd-2,bead:bd-3", ""]);
  // The tracker does not answer just then, so it is done at the next turn.
  await new Promise((done) => setTimeout(done, 5)), breaks.add("show"), breaks.add("list"), gather.forget();
  const said = console.error;
  console.error = () => {};
  try { await map_put(m), await sources.placeTasks().catch(() => {}); } finally { console.error = said; }
  breaks.clear();
  assert.deepEqual(await first(), ["bead:bd-2", "bead:bd-3"]);
});
/** Puts bd-3 among the PDFs in the settings, as place_items does, while nothing can be read. */
const map_put = async ({ store, sources }: ReturnType<typeof mapped>): Promise<void> => { store.set("place.bd-3", "Reports/PDF"), await sources.placeTasks(true).catch(() => {}); };

test("an item that came after the tracker was read is looked for once more, before its task is put behind all areas", async () => {
  const { sources, map, beads, ran, engine, task, store } = mapped();
  await sources.setAreas([{ name: "Kitchen", items: ["part:Kitchen"], by: null }]), await map.view();
  beads.set("bd-7", { ...beads.get("bd-3")!, id: "bd-7" }), engine.createSwarm("s", "g", [task("a", "bd-7")]);
  await sources.placeTasks();
  assert.ok(JSON.parse(store.setting("areas.inside")!).areas["part:Kitchen"].includes("bead:bd-7"));
  const lists = (): number => ran.filter((r) => r.includes("--all")).length, before = lists();
  await sources.next(), await sources.next();
  assert.equal(lists(), before, "and the tracker is not read again for it");
});

test("what names a part that was left out finds its code again in one that is named later, over as many steps as that takes", async () => {
  const files = ["web/books/a.ts", "web/books/b.ts", "web/shop/a.ts", "web/shop/b.ts", "web/cook/a.ts"], m = mapped([{ id: "bd-1", title: "Books: a line is cut" }, { id: "bd-2", title: "Too dear", description: "In web/shop/a.ts." }, { id: "bd-3", title: "Anything" }], { parts: [{ name: "Ledger", names: ["Books"], paths: ["web/books/"] }, { name: "Counter", paths: ["web/shop/"] }, { name: "Kitchen", paths: ["web/cook/"] }] }, files);
  await m.sources.setAreas(["Ledger", "Counter"].map((n) => ({ name: n, items: [`part:${n}`], by: null }))), await m.tool("place_items", { items: ["bd-3"], part: "Kitchen" }, "owner");
  assert.match(await m.tool("set_parts", { gone: ["Ledger", "Counter", "Kitchen"], parts: [{ name: "Bookkeeping", names: ["Books"], paths: ["web/books/"] }] }), /by hand in Kitchen, which is no part now.*Up next on the board has Counter, and no part has most of that code now/);
  await m.tool("set_parts", { parts: [{ name: "Garden", paths: ["web/garden/"] }] });
  assert.doesNotMatch(await m.tool("set_parts", { parts: [{ name: "Till", paths: ["web/shop/"] }, { name: "Cooking", paths: ["web/cook/"] }] }), /no part/);
  assert.deepEqual([await upNext(m), (await m.map.item("bd-3")).at, m.store.setting("parts.gone")], [[["part:Bookkeeping", 1], ["part:Till", 1]], "Cooking", null]);
  // Two lists that are written at once are both kept.
  await Promise.all([m.tool("set_parts", { parts: [{ name: "Roof", paths: ["web/roof/"] }] }), m.tool("set_parts", { parts: [{ name: "Cellar", paths: ["web/cellar/"] }] })]);
  assert.deepEqual((await m.map.view()).parts.map((p) => p.at).filter((p) => ["Roof", "Cellar"].includes(p)).sort(), ["Cellar", "Roof"]);
});

test("an order that is set while its parts get other names is looked at again, and not written over theirs", async () => {
  const m = mapped(NEWS, REPORTS, PAPERS), set = (...items: string[]): Promise<void> => m.sources.setAreas(items.map((i) => ({ name: i, items: [i], by: null })));
  await set("part:Reports");
  // Hamlet starts anew with a list in which the reports are called something else.
  m.sources.map = new AppMap(m.engine, m.sources, m.gather, { listMain: async () => PAPERS }, { parts: [{ name: "Reporting", paths: ["src/reports/"], parts: SMALL }] });
  await assert.rejects(set("bd-5", "part:Reports"), /no part Reports of the app/);
  assert.deepEqual(m.sources.areas().map((a) => a.items), [["part:Reporting"]]);
});

test("what is put off inside what is put off counts once, and an epic of which all is put off is not begun though it is up next", async () => {
  const { map, sources, call } = mapped([
    { id: "bd-1", title: "Epic · Shop: a bell", issue_type: "epic" }, { id: "bd-2", title: "Epic · Shop: its sound", issue_type: "epic", parent: "bd-1", status: "deferred" }, { id: "bd-3", title: "Shop: louder", parent: "bd-2" },
    { id: "bd-4", title: "Epic · Office: a lamp", issue_type: "epic" }, { id: "bd-5", title: "Office: its bulb", parent: "bd-4", status: "deferred" }, { id: "bd-6", title: "Office: a chair" },
  ]);
  const { parts } = await map.view(), shop = parts.find((p) => p.at === "Shop")!;
  assert.deepEqual([shop.ready, shop.aside, ((await map.near("epic:bd-1")) as any).parts.map((p: any) => [p.at, p.aside])], [0, 1, [["epic:bd-2", 1]]]);
  await sources.setAreas([{ name: "A lamp", items: ["bd-4"], by: null }, { name: "A chair", items: ["bd-6"], by: null }]);
  assert.deepEqual((await map.view()).next.map((n) => [n.name, n.kind, n.ready]), [["A lamp", "epic", 0], ["A chair", "item", 1]]);
  assert.deepEqual((await call("next_work", { limit: 9 })).next.map((n: any) => n.id), ["bd-6"]);
});
