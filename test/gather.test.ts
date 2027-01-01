// What belongs together in the tracker is shown to whoever plans or adds work: groups that are one piece of work, what is near an area, waves, and a hold
// on what is there already.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toolList } from "../src/control.ts";
import { Refused } from "../src/engine.ts";
import { names, waves } from "../src/gather.ts";
import { NoKey } from "../src/jev.ts";
import { bakery, ITEMS, NOW } from "./alike-rig.ts";

const says = (words: RegExp) => (error: Error) => error instanceof Refused && words.test(error.message);
const ids = (all: readonly Readonly<{ id: string }>[]) => all.map((i) => i.id);
/** One that says the same as bd-1 and bd-2, for whoever adds it anew. */
const AGAIN = { title: "Basket forgets its items after a reload", body: "Reloading the checkout page empties the basket. Keep the items in src/basket/store.ts over a reload." };

/** What a text means in these tests: the basket, the oven, the bills, or something of its own. */
const about = (t: string): number[] => [/basket|picked/i, /oven|heat/i, /invoice|bill/i, /cake|nuts/i, /./].map((r, i) => (r.test(t) ? (i === 4 ? 0.3 : 1) : 0));
/** The same work as bd-5, in none of its words. */
const BILLS = { title: "Companies want their bill on paper that they can print", body: "Every Monday morning whoever pays later should find one in the mailbox." };

// ---- Groups ----

test("what is one piece of work stands in one group with why, and Jev's no keeps a pair apart that words alone would not", async () => {
  const h = bakery(ITEMS, { jev: (a) => (a === "bd-1" ? 0.94 : 0.05) }), { groups, left, trouble } = await h.gather.groups(5000);
  assert.deepEqual(groups.map((g) => ids(g.items).toSorted()), [["bd-1", "bd-2"]]);
  assert.match(groups[0].why, /^both speak of .*basket.*, and both touch src\/basket\/store\.ts/);
  assert.deepEqual([left, trouble], [0, null]);
  const asked = h.asked.length;
  await h.gather.groups(5000);
  assert.equal(h.asked.length, asked, "each pair is asked about once");
});

test("a pair that Jev has not been asked about goes by its words and says so, and what Jev says later counts", async () => {
  let sure = 0.1, on = false;
  const h = bakery([ITEMS[0], { ...ITEMS[1], title: "Keep what is in the basket", description: "After a reload of the page the basket is empty. src/basket/store.ts has to keep its items over a reload." }], { jev: () => { if (!on) throw new Error("no answer"); return sure; } });
  const first = await h.gather.groups(5000);
  assert.deepEqual([first.groups.length, first.left, first.trouble], [1, 1, "no answer"]);
  assert.match(first.groups[0].why, /by their words alone/);
  (on = true), (h.at.now += 600_000);
  assert.deepEqual((await h.gather.groups(5000)).groups, []);
});

test("a group is sure when every two in it are copies or Jev clearly says that they are the same, and nobody says otherwise", async () => {
  const third = { id: "bd-7", title: "Empty basket after a reload of the checkout", description: "src/basket/store.ts loses the items of the basket when the checkout page is loaded again." }, sure = async (h: ReturnType<typeof bakery>) => (await h.gather.groups(5000)).groups.map((g) => [g.items.length, g.sure]);
  assert.deepEqual([await sure(bakery([ITEMS[0], { ...ITEMS[0], id: "bd-2" }])), await sure(bakery())], [[[2, true]], [[2, false]]], "by their words alone only a copy is");
  const noKey = async () => { throw new NoKey("no key"); }, h = bakery([...ITEMS, third], { jev: noKey }), all = await h.gather.groups(5000);
  assert.deepEqual([all.groups.map((g) => [g.items.length, g.sure]), all.keyless, all.trouble, all.left > 0], [[[3, false]], true, "no key", true]);
  assert.equal((await bakery([...ITEMS, third], { jev: async () => { throw new Error("busy"); } }).gather.groups(5000)).keyless, false, "a fault of Jev's is no missing key");
  assert.deepEqual(await sure(bakery([...ITEMS, third], { jev: () => 0.6 })), [[3, false]], "Jev's half a yes is for the owner to read");
  const said = bakery([...ITEMS, third], { jev: () => 0.9 });
  assert.deepEqual(await sure(said), [[3, true]]);
  await said.call("keep_apart", { items: ["bd-1", "bd-7"], why: "One is about the checkout only" });
  assert.deepEqual(await sure(said), [[3, false]], "what an agent says is for the owner to read first");
});

test("two where one waits on the other are for the owner to read, and so is one that somebody has begun when it is not the one that stays", async () => {
  const sure = async (given: Parameters<typeof bakery>[0]) => (await bakery(given, { jev: () => 0.9 }).gather.groups(5000)).groups.map((g) => [g.keep, g.sure]);
  assert.deepEqual(await sure([ITEMS[0], { ...ITEMS[1], on: ["bd-1"] }]), [["bd-1", false]]);
  assert.deepEqual(await sure([ITEMS[0], { ...ITEMS[1], status: "in_progress" }]), [["bd-2", true]], "what is begun stays");
  assert.deepEqual(await sure([{ ...ITEMS[0], status: "in_progress" }, { ...ITEMS[1], status: "in_progress" }]), [["bd-1", false]]);
});

test("The owner's word takes a pair off the list, and the orchestrator's stands beside it for the owner to read", async () => {
  const h = bakery();
  await h.call("keep_apart", { items: ["bd-1", "bead:bd-2"], why: "one is about the page and one about the app" });
  const [g] = (await h.gather.groups()).groups;
  assert.deepEqual(g.said, ["bd-1 and bd-2 are different work, says orchestrator: one is about the page and one about the app"]);
  assert.deepEqual(await h.gather.kept(), []);
  await h.call("keep_apart", { items: ["bd-1", "bd-2"], why: "They are two" }, "owner");
  await h.call("keep_apart", { items: ["bd-1", "bd-2"], why: "they are two indeed" });
  assert.deepEqual((await h.gather.groups()).groups, []);
  const [kept] = await h.gather.kept();
  assert.deepEqual([kept.why, ids(kept.items)], ["They are two", ["bd-1", "bd-2"]], "the orchestrator does not write over what the owner said");
  assert.equal(h.events("alike.apart")[0].how[0].items.join(), "bd-1,bd-2");
  await assert.rejects(h.call("not_apart", { items: ["bd-1", "bd-2"] }), /only [Tt]he owner/);
  await h.call("not_apart", { items: ["bd-2", "bd-1"] }, "owner");
  assert.equal((await h.gather.groups()).groups.length, 1);
});

test("the one that is being built takes in the others, and closed items, epics and parts of one epic are in no group", async () => {
  const text = ITEMS[0].description!, h = bakery([...ITEMS, { ...ITEMS[0], id: "bd-7", status: "closed", close_reason: "dropped" }, { id: "bd-8", title: ITEMS[0].title, description: text, issue_type: "epic" },
    { id: "bd-8.1", title: "Loyalty card: count the stamps", description: "The loyalty card counts one stamp for each loaf.", parent: "bd-8" }, { id: "bd-8.2", title: "Loyalty card: show the stamps", description: "The loyalty card shows one stamp for each loaf.", parent: "bd-8" }]);
  h.engine.createSwarm("s", "g", [h.task("a", "bd-2")]);
  const { groups } = await h.gather.groups();
  assert.deepEqual(groups.map((g) => [g.keep, ids(g.items)]), [["bd-2", ["bd-2", "bd-1"]]]);
  assert.deepEqual([groups[0].items[0].task, groups[0].items[0].status, groups[0].items[1].free], ["s/a", "planned", true]);
});

// ---- Near ----

test("near an item stands what looks the same and what belongs with it, with a first draft of waves", async () => {
  const h = bakery([...ITEMS, { id: "bd-9", title: "The oven's probe answers in degrees Celsius", description: "src/oven/probe.ts gives Fahrenheit to the wall screen now." }]), near = await h.call("similar_items", { items: ["bd-4"] });
  assert.deepEqual(ids(near.look_the_same), []);
  assert.deepEqual(ids(near.belong_with_it).toSorted(), ["bd-3", "bd-9"]);
  assert.match(near.belong_with_it[0].why, /src\/oven\/probe\.ts/);
  assert.deepEqual(near.waves.flat().flatMap((t: any) => t.items).toSorted(), ["bd-3", "bd-4", "bd-9"]);
  assert.deepEqual(ids((await h.call("similar_items", { items: ["bd-1"] })).look_the_same), ["bd-2"]);
  assert.equal(ids((await h.call("similar_items", { words: "the oven on the wall screen" })).belong_with_it)[0].slice(0, 3), "bd-");
  assert.ok(ids((await h.call("similar_items", { files: ["src/invoice/pdf.ts"] })).belong_with_it).includes("bd-5"));
  await assert.rejects(h.call("similar_items", { items: ["bd-404"] }), says(/no item bd-404/));
  const all = await h.call("similar_items", {});
  assert.deepEqual([all.groups.length, "text" in all.groups[0].items[0]], [1, false]);
});

test("an epic stands for its open parts, and what is not free is in no wave", async () => {
  const h = bakery([...ITEMS, { id: "bd-10", title: "The wall screen", issue_type: "epic" }, { id: "bd-10.1", title: "Wall screen shows the oven's temperature large", description: "Large digits for the oven's temperature.", parent: "bd-10" }, { id: "bd-10.2", title: "Closed part", parent: "bd-10", status: "closed" },
    { id: "bd-11", title: "Wall screen: oven colours by temperature", description: "Colours for the oven's temperature on the wall screen.", on: ["bd-6"] }]);
  const near = await h.gather.near({ items: ["bd-10"] });
  assert.ok([...near.look_the_same, ...near.belong_with_it].some((i) => i.id === "bd-3"));
  const placed = near.waves.flat().flatMap((t) => t.items);
  assert.ok(placed.includes("bd-10.1") && !placed.includes("bd-10") && !placed.includes("bd-10.2") && !placed.includes("bd-11"), placed.join());
});

test("what waits on work that cannot start is in no wave either", async () => {
  const h = bakery([...ITEMS.slice(2, 3), { ...ITEMS[3], on: ["bd-9"] }, { id: "bd-9", title: "The oven's probe answers in degrees Celsius", description: "src/oven/probe.ts gives Fahrenheit to the wall screen now.", on: ["bd-10"] }, { id: "bd-10", title: "Buy flour" }]), near = await h.call("similar_items", { items: ["bd-3"] });
  assert.deepEqual(ids(near.belong_with_it).toSorted(), ["bd-4", "bd-9"]);
  assert.deepEqual(near.waves.map((w: any) => w.map((t: any) => t.items)), [[["bd-3"]]]);
});

test("one that is not compared is passed over among those picked on the page, and one made a moment ago is found", async () => {
  const h = bakery(), near = async (...items: string[]) => ids((await h.gather.near({ items }, { some: true })).belong_with_it);
  assert.deepEqual(await near("bd-3", "bd-404"), ["bd-4"]);
  await assert.rejects(near("bd-404"), says(/no item bd-404/));
  h.beads.set("bd-11", { ...h.beads.get("bd-3")!, id: "bd-11", title: "The oven's door" });
  h.at.now += 10_000;
  assert.ok((await h.call("similar_items", { items: ["bd-11"] })).look_the_same.length + (await near("bd-11")).length > 0);
});

test("the tools for this are there from the moment a tracker is switched on, and gone when it is off", () => {
  const h = bakery(ITEMS, { project: { sources: [] } }), there = () => { const all = toolList(h.tools) as any[]; return [["similar_items", "keep_apart", "combine_items", "split_item"].filter((n) => all.some((t) => t.name === n)).length, "other_work" in all.find((t) => t.name === "create_swarm").inputSchema.properties]; };
  assert.deepEqual(there(), [0, true]);
  h.sources.turn(["bead"], true, "owner");
  assert.deepEqual(there(), [4, true]);
  h.sources.turn(["bead"], false, "owner");
  assert.deepEqual(there(), [0, true]);
});

test("waves put side by side what shares no file, and in one task what is one piece of work or mostly the same files", () => {
  const item = (id: string, files: string[], waitsOn: string[] = [], behind = 0) => ({ id, files, waitsOn, behind }), lay = (items: ReturnType<typeof item>[], same?: string[][]) => waves(items, same).map((w) => w.map((t) => t.items.join("+")).toSorted());
  assert.deepEqual(lay([item("a", ["1"]), item("b", ["2"]), item("c", ["3"], ["a"])]), [["a", "b"], ["c"]]);
  assert.deepEqual(lay([item("a", ["1", "2", "3"]), item("b", ["3", "4", "5"])]), [["a"], ["b"]], "one file of many in common is no reason for one task");
  assert.deepEqual(lay([item("a", ["1"]), item("b", ["1"]), item("c", ["1"]), item("d", ["1"])]), [["a+b+c"], ["d"]], "a few at most");
  assert.deepEqual(lay([item("a", ["1"]), item("b", ["2"])], [["a", "b"]]), [["a+b"]]);
  assert.deepEqual(lay([item("a", ["1"]), item("x", ["2"], ["a"]), item("b", ["1"], ["x"])], [["a", "b"]]), [["a"], ["x"], ["b"]], "what another stands between cannot be one");
  assert.deepEqual(lay([item("a", ["1"], ["b"]), item("b", ["2"], ["a"])]), [["a", "b"]], "a ring ends");
  assert.deepEqual(lay([item("a", ["1"]), item("b", ["1", "2", "3"], [], 5)])[0], ["b"], "what the most wait on comes first");
  assert.deepEqual(lay([]), []);
});

test("an id is named only where it stands whole", () => {
  assert.ok(names("do bd-12.", "bd-12") && names("(bead:bd-12)", "bd-12") && names("bd-12.3, and", "bd-12.3") && names("fix #12", "12"));
  assert.ok(!names("bd-123", "bd-12") && !names("bd-12.3", "bd-12") && !names("xbd-12", "bd-12") && !names("in 12 days", "12") && !names("#123", "12"));
});

// ---- New work ----

const TRACK = { project: { track: { source: "bead", owners: { me: "mine" }, how: "" } } };

test("a new item that is there already is held up until it is said how it differs, by its id, and stays on the owner's list", async () => {
  const h = bakery(ITEMS, { ...TRACK, jev: () => 0.9 }), make = (more: object = {}) => h.call("track_work", { kind: "bug", ...AGAIN, owner: "me", ...more }), made = () => h.ran.filter((r) => r[0] === "create").length;
  for (const other_work of [undefined, "it is other work, I looked at it", "bd-1 differs"]) await assert.rejects(make({ other_work }), says(/there already:\n- bead:bd-[12] \(open\)[^]*other_work/), String(other_work));
  assert.equal(made(), 0);
  const id = (await make({ other_work: "bd-1 and bd-2 are about the page, and this one is about the app on the phone" })).replace("bead:", "");
  assert.equal(made(), 1);
  assert.deepEqual([h.events("alike.held").length, h.events("alike.let-through").map((e) => [e.by, e.why.slice(0, 13)])], [3, [["orchestrator", "bd-1 and bd-2"]]]);
  const [g] = (await h.gather.groups(5000)).groups;
  assert.ok(ids(g.items).includes(id), "what the orchestrator says does not take it off the list");
  assert.ok(g.said.some((s) => s.includes("the app on the phone")));
});

test("new work that is like nothing is made at once, and so is one that Jev says differs", async () => {
  const h = bakery(ITEMS, { ...TRACK, jev: () => 0.1 });
  await h.call("track_work", { kind: "bug", title: "The door bell rings twice", body: "One press rings it twice.", owner: "me" });
  assert.deepEqual(h.asked, []);
  await h.call("track_work", { kind: "feature", title: "Empty the basket with one press", body: "A button on the checkout page that takes all items out of the basket.", owner: "me" });
  assert.equal(h.ran.filter((r) => r[0] === "create").length, 2);
});

test("finished work counts only while it went live lately, and a tracker that does not answer holds nobody up", async () => {
  const live = (days: number, close_reason = "Landed as abc") => bakery([{ ...ITEMS[0], status: "closed", close_reason, closed_at: new Date(NOW - days * 86_400_000).toISOString() }], TRACK), make = (h: ReturnType<typeof bakery>) => h.call("track_work", { kind: "bug", ...AGAIN, owner: "me" });
  await assert.rejects(make(live(3)), says(/live since 2027-01-07/));
  await make(live(40)), await make(live(3, "duplicate of another"));
  const h = bakery(ITEMS, TRACK);
  h.breaks.add("list");
  await make(h);
  assert.equal(h.events("alike.not-checked").length, 1);
});

test("a plan is held up for an item whose twin nobody takes in, and goes on once both are in it or it is said how they differ", async () => {
  const h = bakery(), start = (id: string, tasks: object[], more: object = {}) => h.call("create_swarm", { id, goal: "g", tasks, ...more });
  await assert.rejects(start("one", [h.task("a", "bd-1")]), says(/a finishes bd-1, which looks the same as bd-2, .*which no task takes in/));
  await assert.rejects(start("two", [h.task("a", "bd-1"), h.task("b", "bd-2")]), says(/which b finishes/));
  assert.equal(h.store.all("select 1 from swarms").length, 0);
  await start("three", [h.task("a", "bd-1")], { other_work: "bd-2 is about the phone and this one about the page" });
  await h.call("add_tasks", { swarm: "three", tasks: [h.task("d", "bd-5")] });
  assert.equal(h.events("alike.held").length, 2);
  assert.equal((await h.gather.groups()).groups.length, 1, "The owner still sees them");
});

test("an item that a task finishes already is on no second one, in this plan or another", async () => {
  const h = bakery();
  await assert.rejects(h.call("create_swarm", { id: "one", goal: "g", tasks: [h.task("a", "bd-5"), h.task("b", "bd-5")] }), says(/b finishes bd-5, which a finishes too/));
  await h.call("create_swarm", { id: "two", goal: "g", tasks: [h.task("a", "bd-5")] });
  await assert.rejects(h.call("add_tasks", { swarm: "two", tasks: [h.task("b", "bd-5")] }), says(/which is planned by two\/a already/));
  h.store.run("update tasks set state = 'failed'");
  await h.call("add_tasks", { swarm: "two", tasks: [h.task("b", "bd-5")] });
});

test("a task without an item is held up when there is one for it or another task does it, and the owner only has to press again", async () => {
  const h = bakery(), ask = `${AGAIN.title}\n\n${AGAIN.body}`;
  await assert.rejects(h.call("quick_change", { ask }), says(/change looks the same as bead:bd-/));
  await assert.rejects(h.call("quick_change", { ask }), says(/other_work/), "asking again is no reason");
  await assert.rejects(h.call("quick_change", { ask }, "owner"), says(/press again/));
  const made = await h.call("quick_change", { ask }, "owner");
  assert.ok(h.store.one("select 1 from tasks where id = ?", made.split("\n")[0]));
  await assert.rejects(h.call("quick_change", { ask, other_work: "bd-1 and bd-2 are about the page and not the app" }), says(new RegExp(`the task ${made.split("\n")[0]}`)), "each that it looks like has to be named");
});

test("whoever plans hears what else is free near it, once the work is started", async () => {
  const h = bakery(), said = await h.call("create_swarm", { id: "oven", goal: "g", tasks: [h.task("a", "bd-3", { files: ["src/oven/probe.ts"] })] });
  assert.match(JSON.stringify(said), /Open items that belong near this work[^]*bead:bd-4[^]*src\/oven\/probe\.ts/);
  assert.doesNotMatch(JSON.stringify(said), /bd-5|bd-6/);
  const items = await h.call("read_items", { ids: "bd-3 bd-1" });
  assert.deepEqual([items[0].belongs_with, items[1].looks_the_same_as], [["bd-4"], ["bd-2"]]);
});

test("what the owner picked on the page goes to the orchestrator with what is near it, and new groups are told once", async () => {
  const h = bakery();
  assert.match(await h.gather.pressed(["bd-3"]), /# Near these, and not picked[^]*bd-4[^]*A first draft of the waves/);
  assert.equal(await h.gather.pressed(["bd-5"]), "");
  assert.match(await h.gather.news(), /1 group[^]*Work page[^]*bd-[12] "[^]*bd-[12] "/);
  assert.equal(await h.gather.news(), "");
  h.breaks.add("list"), h.gather.forget();
  assert.equal(await h.gather.pressed(["bd-3"]), "", "a tracker that does not answer keeps no press from going on");
});

// ---- By what they mean ----

test("new work that is there already in quite other words is held up when Jev says that it is the same", async () => {
  const jev = (a: string, b: string) => (`${a} ${b}`.includes("bd-5") ? 0.9 : 0.1), add = (h: ReturnType<typeof bakery>) => h.call("track_work", { kind: "feature", ...BILLS, owner: "me" });
  await add(bakery(ITEMS, { ...TRACK, jev }));
  const h = bakery(ITEMS, { ...TRACK, jev, means: about });
  await assert.rejects(add(h), says(/bead:bd-5 \(open\), "Send the weekly invoice as a PDF": they come close in meaning, in other words\. Jev gives it 90 in 100/));
  assert.deepEqual(h.asked, [" bd-5"], "only what comes near is asked about");
  // Without Jev nobody is held up for a likeness in meaning, since other work on the same page has that too.
  await add(bakery(ITEMS, { ...TRACK, means: about }));
});

test("a task without an item that does the same in other words is found too", async () => {
  const h = bakery([ITEMS[2]], { ...TRACK, jev: () => 0.9, means: about });
  h.engine.createSwarm("s", "g", [h.task("a", undefined, { title: "Mail the invoice each week", brief: "A PDF for those who buy on account" })] as never);
  await assert.rejects(h.call("track_work", { kind: "feature", ...BILLS, owner: "me" }), says(/the task s\/a, "Mail the invoice each week"/));
});

test("open items that mean the same are grouped once Jev says so, and each text is read once", async () => {
  const h = bakery([...ITEMS.slice(2), { id: "bd-7", title: BILLS.title, description: BILLS.body }], { jev: (a, b) => (`${a} ${b}` === "bd-5 bd-7" ? 0.8 : 0.1), means: about }), { groups, words_only } = await h.gather.groups(5000);
  assert.deepEqual([groups.map((g) => ids(g.items).toSorted()), words_only], [[["bd-5", "bd-7"]], null]);
  assert.match(groups[0].why, /^they come close in meaning, in other words\. Jev gives it 80 in 100/);
  const read = h.read.length;
  h.beads.get("bd-3")!.title = "Show how hot the oven is", h.gather.forget();
  await h.gather.groups(5000);
  assert.deepEqual(h.read.slice(read).map((t) => t.split("\n")[0]), ["Show how hot the oven is"]);
});

test("a search in other words finds the item, and what belongs with one by meaning is named only when it is near enough", async () => {
  const h = bakery(ITEMS, { means: about }), found = await h.gather.near({ words: "customers cannot see their bill" });
  assert.equal(found.belong_with_it[0].id, "bd-5");
  assert.equal(found.belong_with_it[0].why, "they come close in meaning, in other words");
  assert.ok(!ids((await bakery(ITEMS).gather.near({ words: "customers cannot see their bill" })).belong_with_it).includes("bd-5"), "by words alone it is not there");
  const some = bakery([{ id: "bd-1", title: "Heat the plates", description: "Before noon." }, { id: "bd-2", title: "Oven door squeaks", description: "Oil it." }, { id: "bd-3", title: "Nuts in every bill", description: "Listed by name." }, { id: "bd-4", title: "Print the invoice", description: "In colour." }], { means: about });
  const near = async (id: string) => ids((await some.gather.near({ items: [id] })).belong_with_it);
  assert.deepEqual([await near("bd-1"), await near("bd-3")], [["bd-2"], []], "one in two topics is not near enough to one of them");
});

test("parts of one epic are not asked about for what they mean, since they were split on purpose", async () => {
  const epic = { id: "bd-9", title: "The bakery's bills", issue_type: "epic" }, h = bakery([epic, { id: "bd-9.1", title: "Send the invoice", parent: "bd-9" }, { id: "bd-9.2", title: "Print each bill", parent: "bd-9" }], { jev: () => 0.9, means: about });
  assert.deepEqual([(await h.gather.groups(5000)).groups, h.asked], [[], []]);
});

test("while the items are still being read, or when they cannot be, the words count alone and it is said so", async () => {
  let go = (): void => {}, fails = false;
  const wait = new Promise<void>((r) => (go = r)), h = bakery(ITEMS, { means: async (t) => (await wait, about(t)) }), first = await h.gather.groups();
  assert.deepEqual([first.groups.length, first.words_only], [1, "What 6 items mean is still being read, so for now they are compared by words alone."]);
  go(), await h.gather.groups(5000);
  assert.equal((await h.gather.groups()).words_only, null);
  fails = true;
  const broken = bakery(ITEMS, { means: (t) => { if (fails) throw new Error("the model is not here"); return about(t); } }), got = await broken.gather.groups(5000);
  assert.deepEqual([got.groups.length, got.words_only], [1, "What 6 items mean could not be read, so they are compared by words alone: the model is not here"]);
  assert.match((await broken.gather.near({ items: ["bd-3"] })).note, /by words alone: the model is not here$/);
  (fails = false), (broken.at.now += 600_000);
  assert.equal((await broken.gather.groups(5000)).words_only, null, "it is tried again with the next reading of the tracker");
});

test("what was closed long ago is compared with nothing and read for nothing, and can still be asked about", async () => {
  const old = { ...ITEMS[1], id: "bd-old", status: "closed", close_reason: "Landed", closed_at: new Date(NOW - 90 * 86_400_000).toISOString() }, new_ = { ...old, id: "bd-late", closed_at: new Date(NOW - 86_400_000).toISOString() };
  const h = bakery([old, ITEMS[0], new_], { ...TRACK, means: () => [1, 0] });
  await h.gather.groups(5000);
  for (let i = 0; i < 50 && h.read.length < 2; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([h.read.length, h.read[0].split("\n")[0]], [2, ITEMS[0].title], "the open ones come first");
  await assert.rejects(h.call("track_work", { kind: "bug", title: ITEMS[0].title, body: ITEMS[0].description!, owner: "me" }), (e: Error) => /bd-1 /.test(e.message) && /bd-late .*live since/.test(e.message) && !/bd-old/.test(e.message));
  assert.deepEqual(ids((await h.call("similar_items", { items: ["bd-old"] })).look_the_same), ["bd-1"]);
  await assert.rejects(h.gather.mayPlan(null, [h.task("a", "bd-old")], "", "orchestrator"), says(/a finishes bd-old, which looks the same as bd-1/));
});

test("a function brings an item to the file it is in, and so do the files that its task changes, for what belongs together and for the waves", async () => {
  const more = [{ id: "bd-7", title: "Light in the kitchen", description: "`readProbe` is asked too often, which wears the light out." }, { id: "bd-8", title: "Kitchen light at night", description: "Dim the light at night." }];
  const h = bakery([...ITEMS, ...more], { defines: { readProbe: "src/oven/probe.ts" } }), near = async (id: string) => { const n = await h.call("similar_items", { items: [id] }); return [...n.look_the_same, ...n.belong_with_it].filter((s: any) => ["bd-3", "bd-4"].includes(s.id)).map((s: any) => s.why); };
  const of7 = await near("bd-7");
  assert.ok(of7.length > 0 && of7.every((w) => /both touch src\/oven\/probe\.ts/.test(w)), of7.join("; "));
  assert.deepEqual(await near("bd-8"), []);
  h.engine.createSwarm("s", "g", [h.task("a", "bd-8", { files: ["src/oven/probe.ts", "src/new.ts"] })]), h.gather.forget();
  assert.match((await near("bd-8")).join("; "), /both touch src\/oven\/probe\.ts/);
});

test("only what changed is read again, and it is compared anew", async () => {
  const h = bakery(ITEMS, { means: (text) => (text.includes("oven") ? [1, 0] : [0, 1]) });
  await h.gather.groups(5000);
  const before = h.read.length;
  h.beads.get("bd-5")!.title = "Basket empty after a reload", h.beads.get("bd-5")!.description = "After a reload of the checkout page the basket is empty. src/basket/store.ts has to keep its items over a reload.", h.gather.forget();
  assert.deepEqual((await h.gather.groups(5000)).groups.map((g) => ids(g.items).toSorted()), [["bd-1", "bd-2", "bd-5"]]);
  assert.equal(h.read.length, before + 1);
});

test("one that cannot be read leaves all others compared by what they mean", async () => {
  let fails = false;
  const h = bakery([...ITEMS.slice(2), { id: "bd-7", title: BILLS.title, description: BILLS.body }], { jev: (a, b) => (`${a} ${b}` === "bd-5 bd-7" ? 0.8 : 0.1), means: (t) => { if (fails) throw new Error("no thread"); return about(t); } });
  await h.gather.groups(5000);
  (fails = true), (h.beads.get("bd-3")!.title = "Show how hot the oven is"), h.gather.forget();
  const { groups, words_only } = await h.gather.groups(5000);
  assert.deepEqual([groups.map((g) => ids(g.items).toSorted()), words_only], [[["bd-5", "bd-7"]], "What one item means could not be read, so it is compared by words alone: no thread"]);
});

test("a brief that takes long to read does not keep new work from being compared by what it means", async () => {
  const h = bakery([ITEMS[4]], { ...TRACK, jev: () => 0.9, means: (t) => (t.startsWith("Polish") ? new Promise(() => {}) : about(t)) });
  h.engine.createSwarm("s", "g", [h.task("a", undefined, { title: "Polish the counter", brief: "Wax it" })] as never);
  await assert.rejects(h.call("track_work", { kind: "feature", ...BILLS, owner: "me" }), says(/bead:bd-5/));
});

test("two that name the same file and else share few words are asked about for what they mean", async () => {
  const h = bakery([ITEMS[4]], { ...TRACK, jev: () => 0.9, means: about });
  await assert.rejects(h.call("track_work", { kind: "feature", title: BILLS.title, body: `${BILLS.body} It goes into src/invoice/pdf.ts.`, owner: "me" }), says(/bd-5 .*they come close in meaning, in other words, and both touch src\/invoice\/pdf\.ts\. Jev gives it 90/));
});

test("a third that says the same is in the group too, though it was too far from one of them to be asked about at first", async () => {
  const three = { "bd-1": [1, 0], "bd-2": [1, 1], "bd-3": [0, 1] } as Record<string, number[]>, titles: Record<string, string> = { "bd-1": "Ring twice", "bd-2": "Second bell press", "bd-3": "Chime again" };
  const h = bakery(Object.entries(titles).map(([id, title]) => ({ id, title, description: "" })), { jev: (a, b) => (h2.yes || `${a} ${b}` !== "bd-1 bd-3" ? 0.9 : 0.1), means: (t) => three[Object.keys(titles).find((id) => t.startsWith(titles[id]))!] }), h2 = { yes: true };
  assert.deepEqual((await h.gather.groups(5000)).groups.map((g) => ids(g.items).toSorted()), [["bd-1", "bd-2", "bd-3"]]);
  assert.equal(h.asked.length, 3);
});

test("two parts of one epic that something else is like are still not asked about for what they mean", async () => {
  const h = bakery([{ id: "bd-9", title: "The bakery's bills", issue_type: "epic" }, { id: "bd-9.1", title: "Send the invoice", parent: "bd-9" }, { id: "bd-9.2", title: "Print each bill", parent: "bd-9" }, { id: "bd-5", title: "Paper for an invoice" }], { jev: () => 0.9, means: about }), { groups, left } = await h.gather.groups(5000);
  assert.deepEqual([groups.map((g) => g.items.length), left, h.asked.toSorted()], [[2], 0, ["bd-5 bd-9.1", "bd-5 bd-9.2"]]);
});

test("Jev has its whole time after the items were read, and each pair that is left counts once", async () => {
  let there = false;
  const slow = (t: string): Promise<number[]> => new Promise((go) => setTimeout(go, 60, about(t))), h = bakery([{ id: "bd-1", title: "Bill one" }, { id: "bd-2", title: "Invoice two" }], { jev: () => { if (!there) throw new Error("away"); return 0.9; }, means: slow });
  assert.equal((await h.gather.groups()).left, 1);
  (there = true), (h.at.now += 600_000), (h.asked.length = 0);
  await Promise.all([h.gather.groups(5000), h.gather.groups(5000)]);
  assert.deepEqual([(await h.gather.groups()).left, h.asked.length], [0, 1]);
});

test("many tasks in hand do not take the questions from the tracker's own items", async () => {
  const h = bakery([ITEMS[4]], { ...TRACK, jev: (a, b) => (`${a} ${b}`.includes("bd-5") ? 0.9 : 0.1), means: about });
  h.engine.createSwarm("s", "g", Array.from({ length: 30 }, (_, i) => h.task(`t${i}`, undefined, { title: `Bill ${"abcdefghijklmnopqrstuvwxyzäöüß"[i]}`, brief: "Post it" })) as never);
  await assert.rejects(h.call("track_work", { kind: "feature", ...BILLS, owner: "me" }), says(/bead:bd-5/));
  assert.ok(h.asked.length <= 7, `${h.asked.length} were asked about`);
});

const PRICE = "Show the price with tax in the basket", KEEP = "Keep the basket after a reload of the page", COUNT = "Let a customer change the number of cakes", list = (...points: string[]) => points.map((p) => `- ${p}`).join("\n");

test("two that only partly ask for the same are shown as that, by code where several points stand in both, and else when Jev says so", async () => {
  const both = [PRICE, KEEP, COUNT], given = [{ id: "bd-1", title: "Finish the basket page", description: list(...both, "Add a field for a voucher code to the basket") }, { id: "bd-2", title: "What the order page lacks", description: list(...both, "Print the order for the kitchen in large letters") }, ...ITEMS.slice(2)];
  const parts = async (h: ReturnType<typeof bakery>) => (await h.gather.groups()).groups.filter((g) => g.part).map((g) => [g.items.map((i) => i.id).toSorted().join(" "), g.sure, g.why.split(". ").at(-1)]);
  const code = bakery(given, { jev: () => ({ same: 0.1, part: 0.1 }) });
  assert.deepEqual(await parts(code), [["bd-1 bd-2", false, "3 of their points stand in both"]]);
  assert.equal(await code.gather.news(), "", "nobody is told of these, since the owner picks what comes of them");
  const wave = await code.call("similar_items", { items: ["bd-1", "bd-2"] });
  assert.deepEqual(wave.waves.map((w) => w.map((t) => t.items)), [[["bd-1", "bd-2"]]], "what both ask for is built once, by one task");
  await code.call("keep_apart", { items: ["bd-1", "bd-2"], why: "Two pages" }, "owner");
  assert.deepEqual(await parts(code), []);
  // In words of their own only Jev can tell, and it has to be sure.
  const pair = [ITEMS[0], { ...ITEMS[1], description: `${ITEMS[1].description} Print every order for the kitchen too.` }], jev = async (part: number, more: object[] = []) => parts(bakery([...pair, ...more] as never, { jev: () => ({ same: 0.2, part }) }));
  assert.deepEqual([await jev(0.85), await jev(0.79)], [[["bd-1 bd-2", false, "Jev gives it 85 in 100 that they ask for some of the same"]], []]);
  assert.deepEqual((await bakery(pair, { jev: () => ({ same: 0.9, part: 1 }) }).gather.groups()).groups.map((g) => g.part), [false], "two that are one are not partly the same");
});

test("parts of one epic, two of which one waits for the other, and lines that come from a form are not partly the same", async () => {
  const two = (a: object, b: object, ...more: object[]) => bakery([{ id: "bd-1", title: "Finish the basket page", description: list(PRICE, KEEP, "Add a field for a voucher code to the basket"), ...a }, { id: "bd-2", title: "What the order page lacks", description: list(PRICE, KEEP, "Print the order for the kitchen in large letters"), ...b }, ...more] as never, { jev: () => ({ same: 0.1, part: 0.95 }) }).gather.groups().then((g) => g.groups.length);
  assert.deepEqual([await two({}, {}), await two({ parent: "bd-9" }, { parent: "bd-9" }, { id: "bd-9", title: "The shop", issue_type: "epic" }), await two({}, { on: ["bd-1"] })], [1, 0, 0]);
  const form = Array.from({ length: 4 }, (_, i) => ({ id: `bd-${i + 1}`, title: ["Rye bread", "Oven light", "Invoice mail", "Cake search"][i], description: list("Found by the audit of the whole shop that Ann and Bob did in spring", "Check it on a phone and on the wall screen before it goes out to anybody", "Write down in the big red book by the door what was changed and by whom", ["Bake it longer on the lower shelf", "Turn it on when the door opens", "Send it on Monday at eight", "Sort what is found by its price"][i]) }));
  // In a list this long the lines of the form still count for their words, so only how many hold them tells.
  const others = Array.from({ length: 8 }, (_, i) => ({ id: `bd-${i + 20}`, title: `Thing ${"abcdefgh"[i]}x`, description: `Some ${"abcdefgh"[i]}y words about ${"abcdefgh"[i]}z.` })), groups = async (some: object[]) => (await bakery([...some, ...others] as never, { jev: () => ({ same: 0.1, part: 0.1 }) }).gather.groups()).groups.map((g) => g.items.map((i) => i.id).toSorted().join(" "));
  assert.deepEqual([await groups(form), await groups(form.slice(0, 2))], [[], ["bd-1 bd-2"]]);
});

test("one item stands in one group or pair only, the surest first", async () => {
  const h = bakery([{ id: "bd-1", title: "The basket is lost on reload", description: list(PRICE, KEEP, COUNT) }, { id: "bd-2", title: "Basket and its price", description: list(PRICE, KEEP, "Add a field for a voucher code to the basket") }, { id: "bd-3", title: "Number of cakes in the basket", description: `${COUNT}. Say on the basket page how many there still are after a reload of the page.` }], { jev: () => ({ same: 0.1, part: 0.9 }) });
  assert.deepEqual((await h.gather.groups()).groups.map((g) => g.items.map((i) => i.id).toSorted()), [["bd-1", "bd-2"]]);
  // An item of a whole group comes up in no pair either.
  const both = list("Show the price of each cake with its tax beside it in the basket", "Let a customer change the number of cakes of one kind in the basket"), whole = bakery([...["bd-1", "bd-2"].map((id) => ({ id, title: "Prices in the basket", description: `${both}\n- Keep the basket after a reload of the page` })), { id: "bd-3", title: "What the order page lacks", description: `${both}\n- Print the order for the kitchen in large letters on the old printer` }, { id: "bd-8", title: "Bake rye bread", description: "Bake rye bread on Monday." }], { jev: () => ({ same: 0.1, part: 0.9 }) });
  assert.deepEqual((await whole.gather.groups()).groups.map((g) => [g.part, g.items.map((i) => i.id).toSorted()]), [[false, ["bd-1", "bd-2"]]]);
});

test("what came into an item is still found in it point by point, whatever heading the item's own words end with", async () => {
  const both = list("Show the price of each cake with its tax beside it in the basket", "Let a customer change the number of cakes of one kind in the basket", "Keep what is in the basket after a reload of the page on a phone"), h = bakery([{ id: "bd-1", title: "Finish the basket page", description: "## To do\n\n- Add a field for a voucher code\n- Send a receipt by mail" }, { id: "bd-2", title: "Cakes in the basket", description: both }, { id: "bd-3", title: "What the order page lacks", description: `${both}\n- Print the order for the kitchen in large letters` }, { id: "bd-8", title: "Bake rye bread", description: "Bake rye bread on Monday." }], { jev: () => ({ same: 0.1, part: 0.1 }) }), pairs = async () => (await h.gather.groups()).groups.map((g) => g.items.map((i) => i.id).toSorted().join(" "));
  assert.deepEqual(await pairs(), ["bd-2 bd-3"]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  assert.deepEqual(await pairs(), ["bd-1 bd-3"]);
});
