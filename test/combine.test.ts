// Items are combined by the owner's own press or on the owner's plain yes, which code checks. Every word and every link comes along, and it can be undone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { linksOf, relinked } from "../src/combine.ts";
import { Refused } from "../src/engine.ts";
import { bakery, ITEMS, open } from "./alike-rig.ts";

const says = (words: RegExp) => (error: Error) => error instanceof Refused && words.test(error.message);
const ASKED = "These look like one piece of work: bd-1 and bd-2. Shall I combine them?";
const blocks = (h: ReturnType<typeof bakery>, id: string) => h.beads.get(id)!.deps.filter((d) => d.type === "blocks").map((d) => d.id);

test("The owner's press takes one item into the other with its words, its comments, its links and its higher priority, and split_item takes it all back", async () => {
  const h = bakery([...ITEMS.slice(2), { ...ITEMS[0], comments: [{ created_at: "2027-01-02", author: "ann", text: "Also after a crash." }] }, { ...ITEMS[1], comments: [{ created_at: "2027-01-03", author: "bob", text: "Seen on the phone too." }], on: ["bd-6"] }, { id: "bd-7", title: "Remind of a full basket", on: ["bd-2"] }]);
  const said = await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  assert.match(said, /^bd-2 is combined into bd-1/);
  const [one, two] = [h.beads.get("bd-1")!, h.beads.get("bd-2")!];
  assert.deepEqual([one.status, two.status, one.priority, blocks(h, "bd-1"), blocks(h, "bd-7")], ["open", "closed", 1, ["bd-6"], ["bd-2", "bd-1"]]);
  assert.match(two.close_reason!, /^Combined into bd-1 "The basket forgets/);
  const [whole] = await h.call("read_items", { ids: "bd-1" });
  assert.match(whole.text, /^Reloading the checkout page[^]*Combined in from bd-2, "Basket loses[^]*src\/basket\/store\.ts has to keep[^]*bob on 2027-01-03: Seen on the phone too\./);
  assert.deepEqual((await h.gather.groups()).groups, []);
  assert.deepEqual(h.combine.lately().map((c) => [c.id, c.into, c.by]), [["bd-2", "bd-1", "owner"]]);
  assert.ok(h.ran.every((r) => r[0] !== "delete"));

  await h.call("split_item", { item: "bd-2", why: "The phone has a basket of its own" }, "owner");
  assert.deepEqual([one.priority, two.status, blocks(h, "bd-1"), blocks(h, "bd-7")], [3, "open", [], ["bd-2"]]);
  const [after] = await h.call("read_items", { ids: "bd-1" });
  assert.doesNotMatch(after.text, /bd-2|phone/, "what was taken out is no longer asked for");
  assert.deepEqual([(await h.gather.groups()).groups, h.combine.lately()], [[], []], "they are kept apart from then on");
  await assert.rejects(h.call("split_item", { item: "bd-2", why: "again" }, "owner"), says(/was not combined from here/));
});

test("the orchestrator combines on a plain yes to a message that names each item, and on nothing else", async () => {
  const go = (h: ReturnType<typeof bakery>, words: string, more: object = {}) => h.call("combine_items", { keep: "bd-1", items: ["bd-2"], words, ...more }), after = (reply: string, owner: string) => { const h = bakery(); h.says(reply), h.owner(owner); return h; };
  for (const words of ["Yes", "ok, combine them", "👍 yes go ahead and merge these", "Combine bd-1 and bd-2.", "sounds good, do it. thanks"]) {
    const h = after(ASKED, words);
    await go(h, words);
    assert.equal(h.beads.get("bd-2")!.status, "closed", words);
    assert.match(h.beads.get("bd-2")!.close_reason!, /on [Tt]he owner's yes of 2027-01-10 in the chat/);
    assert.match(h.events("power.used")[0].what ?? JSON.stringify(h.events("power.used")[0]), /combined into/);
  }
  for (const [reply, words, why] of [[ASKED, "Yes, but not the second", /more to what [Tt]he owner wrote/], [ASKED, "no", /more to what/], [ASKED, "yes to 1", /more to what/], [ASKED, "thanks", /more to what/], [ASKED, "are these the same?", /more to what/],
    ["These look alike: bd-1 and bd-22. Combine them?", "yes", /name bd-2\b/], ["Shall I combine the two about the basket?", "yes", /name bd-1, bd-2/]] as [string, string, RegExp][]) {
    const h = after(reply, words);
    await assert.rejects(go(h, words), says(why), words);
    assert.equal(h.beads.get("bd-2")!.status, "open");
  }
  const h = after(ASKED, "yes");
  await assert.rejects(go(h, "yes, all of them"), says(/written no such words/), "words that the owner did not write");
  await assert.rejects(go(h, ""), says(/[Tt]he owner/));
  h.owner("wait, not yet");
  await assert.rejects(go(h, "yes"), says(/written more since/));
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"], words: "yes" }, "session:x"), says(/orchestrator's own/));
});

test("a yes to a long list joins no two of different groups, unless the owner names both", async () => {
  const h = bakery();
  h.says("1. bd-1 and bd-2 are the same. 2. bd-3 and bd-5 are the same. Combine them?"), h.owner("yes");
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-5"], words: "yes" }), says(/not in one group/));
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"], words: "yes" });
  h.owner("Combine bd-3 and bd-5");
  await h.call("combine_items", { keep: "bd-3", items: ["bd-5"], words: "Combine bd-3 and bd-5" });
  assert.equal(h.beads.get("bd-5")!.status, "closed");
});

test("nothing is combined that is closed, has parts, is being built, or has other work between", async () => {
  const h = bakery([...ITEMS, { id: "bd-7", title: "Epic", issue_type: "epic" }, { id: "bd-7.1", title: "Part", parent: "bd-7" }, { id: "bd-8", title: "Closed", status: "closed" }, { id: "bd-9", title: "Between", on: ["bd-3"] }, { id: "bd-10", title: "After", on: ["bd-9"] }]), put = (keep: string, ...items: string[]) => h.call("combine_items", { keep, items }, "owner");
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1")]);
  await assert.rejects(put("bd-2", "bd-1"), says(/s\/a finishes bd-1\. Keep bd-1/));
  await assert.rejects(put("bd-2", "bd-8"), says(/bd-8 is closed/));
  await assert.rejects(put("bd-2", "bd-7"), says(/bd-7 has parts of its own/));
  await assert.rejects(put("bd-3", "bd-10"), says(/between these/));
  await assert.rejects(put("bd-3", "bd-3"), says(/1 to 30 others/));
  await assert.rejects(put("bd-3", "nonsense"), says(/not one of its items/));
  assert.ok(h.ran.every((r) => ["list", "show", "ready"].includes(r[0])), "a refusal writes nothing");
  await put("bd-1", "bd-2");
  assert.match(h.store.one("select body from messages where recipient = 's/a' order by id desc limit 1")!.body, /^Your task's item bd-1 took in bd-2 [^]*asks for these of its points too:\n\n- /, "whoever builds it hears of what was added");
  h.store.run("update tasks set state = 'checking'");
  await assert.rejects(put("bd-1", "bd-5"), says(/has finished its work on bd-1/));
});

test("what cannot be combined is told before the press, and it is the same that the press would be refused for", async () => {
  const h = bakery([...ITEMS, { id: "bd-9", title: "Between", on: ["bd-1"] }]), why = async () => { const { groups } = await h.gather.groups(); return [groups.map((g) => g.keep), await h.combine.hindered(groups)]; };
  assert.deepEqual(await why(), [["bd-1"], [null]]);
  h.beads.get("bd-2")!.deps.push({ id: "bd-9", type: "blocks" }), h.gather.forget();
  const [, [ring]] = await why();
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner"), (e: Error) => e.message.includes(String(ring)));
  assert.match(String(ring), /between these/);
  h.beads.get("bd-2")!.deps.length = 0, h.gather.forget();
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1"), h.task("b", "bd-2")]);
  assert.match(String((await why())[1]), /^s\/b finishes bd-2\. Keep bd-2/);
  assert.ok(h.ran.every((r) => ["list", "ready"].includes(r[0]) || r[0] === "show"), "it only reads");
});

test("one with an open part of its own is told of before the press too, also when that part is set aside", async () => {
  const h = bakery([...ITEMS, { id: "bd-2.1", title: "Clear the old key", parent: "bd-2" }]), why = async () => h.combine.hindered((await h.gather.groups()).groups);
  assert.match(String((await why())[0]), /bd-2 has parts of its own/);
  h.beads.get("bd-2.1")!.status = "deferred", h.gather.forget();
  assert.match(String((await why())[0]), /bd-2 has parts of its own/);
  h.beads.get("bd-2.1")!.status = "closed", h.gather.forget();
  assert.deepEqual(await why(), [null]);
});

test("The owner takes up to 30 into one at once, and anybody else 6", async () => {
  const more = Array.from({ length: 8 }, (_, i) => ({ id: `bd-2${i}`, title: `The basket is empty, ${i}` })), h = bakery([...ITEMS, ...more]), all = { keep: "bd-1", items: more.map((m) => m.id) };
  h.says(`Shall I combine bd-1, ${all.items.join(", ")}?`), h.owner("yes");
  await assert.rejects(h.call("combine_items", { ...all, words: "yes" }), says(/1 to 6 others/));
  await h.call("combine_items", all, "owner");
  assert.equal(h.combine.lately().length, 8);
});

test("what stopped half way can be asked for again, and writes no words twice", async () => {
  const h = bakery(), put = () => h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  h.breaks.add("close");
  await assert.rejects(put(), /database is locked/);
  assert.equal(h.beads.get("bd-2")!.status, "open", "until all is written it is still there");
  h.breaks.clear();
  await Promise.all([put(), assert.rejects(put(), says(/bd-2 is combined into bd-1 already/), "a second press at the same time")]);
  assert.equal(h.beads.get("bd-1")!.comments.filter((c) => c.text.startsWith("Combined in from bd-2")).length, 1);
});

test("one of several that is taken out leaves what the others brought, and the last one leaves nothing", async () => {
  const h = bakery([{ ...ITEMS[0], priority: 3 }, { ...ITEMS[1], priority: 1 }, { id: "bd-7", title: "The basket is empty after a crash", priority: 1 }, { id: "bd-6", title: "Search", priority: 2 }, { id: "bd-8", title: "Remind of a full basket", on: ["bd-2", "bd-7"] }, { id: "bd-9", title: "Count the baskets", on: ["bd-2"] }]);
  const split = (item: string) => h.call("split_item", { item, why: "It is something else" }, "owner"), now = () => [h.beads.get("bd-1")!.priority, blocks(h, "bd-8").includes("bd-1"), blocks(h, "bd-9").includes("bd-1")];
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2", "bd-7"] }, "owner");
  assert.deepEqual(now(), [1, true, true]);
  await split("bd-2");
  assert.deepEqual(now(), [1, true, false], "bd-7 is in it still, as urgent, and bd-8 waits on it");
  await split("bd-7");
  assert.deepEqual(now(), [3, false, false]);
});

test("taking one out removes the link it brought and no other kind of link between the same two", async () => {
  const h = bakery([...ITEMS, { id: "bd-8", title: "Remind of a full basket", on: ["bd-2"], deps: [{ id: "bd-1", type: "related" }] }]), kinds = () => h.beads.get("bd-8")!.deps.map((d) => `${d.type} ${d.id}`).sort();
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  assert.deepEqual(kinds(), ["blocks bd-1", "blocks bd-2", "related bd-1"]);
  await h.call("split_item", { item: "bd-2", why: "It is something else" }, "owner");
  assert.deepEqual(kinds(), ["blocks bd-2", "related bd-1"]);
});

test("a priority that somebody set since is left as it is", async () => {
  const h = bakery();
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  h.beads.get("bd-1")!.priority = 0;
  await h.call("split_item", { item: "bd-2", why: "It is something else" }, "owner");
  assert.equal(h.beads.get("bd-1")!.priority, 0);
});

test("taking one out can be asked for again when it stopped half way, and so does a combining that was finished at the second try come undone whole", async () => {
  const h = bakery([...ITEMS, { id: "bd-8", title: "Remind of a full basket", on: ["bd-2"] }]), put = () => h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner"), split = () => h.call("split_item", { item: "bd-2", why: "It is something else" }, "owner");
  h.breaks.add("close");
  await assert.rejects(put(), /database is locked/);
  h.breaks.clear();
  await put();
  h.breaks.add("dep");
  await assert.rejects(split(), /database is locked/);
  assert.equal(h.beads.get("bd-2")!.status, "open", "its work is in one of them at least");
  h.breaks.clear();
  await split();
  assert.deepEqual([h.beads.get("bd-1")!.priority, blocks(h, "bd-8"), (await h.call("read_items", { ids: "bd-1" }))[0].text.includes("bd-2")], [3, ["bd-2"], false]);
  assert.equal(h.beads.get("bd-1")!.comments.filter((c) => c.text.startsWith("Taken out again")).length, 1);
});

test("when it stops after some of them it says which are done, and the same press goes on with the rest", async () => {
  const h = bakery([...ITEMS.slice(0, 2), { id: "bd-7", title: "The basket is empty after a crash" }]), put = () => h.call("combine_items", { keep: "bd-1", items: ["bd-2", "bd-7"] }, "owner");
  h.breaks.add("close bd-7");
  await assert.rejects(put(), says(/^bd-2 is combined into bd-1, and then it stopped: .*locked\. bd-1 may ask for what bd-7 asks for already, and bd-7 is still open\. Ask for the same again/));
  h.breaks.clear();
  assert.match(await put(), /^bd-7 is combined into bd-1/);
  assert.deepEqual(h.combine.lately().map((c) => c.id), ["bd-7", "bd-2"]);
});

test("one whose words went on into a third is taken out of that first", async () => {
  const h = bakery([...ITEMS.slice(0, 2), { id: "bd-7", title: "The basket is empty after a crash", description: "Keep it over a crash." }]);
  await h.call("combine_items", { keep: "bd-2", items: ["bd-7"] }, "owner");
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  await assert.rejects(h.call("split_item", { item: "bd-7", why: "x" }, "owner"), says(/bd-2, which took it in, is itself combined into bd-1\. Take bd-2 out of that first/));
  assert.equal(h.beads.get("bd-7")!.status, "closed");
});

test("nothing is added to an item whose task has landed and is not live yet, since going live closes it", async () => {
  const h = bakery(), put = () => h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1")]);
  h.store.run("update tasks set state = 'done' where id = 's/a'"), h.store.run("insert into cars (task, sha, state, batch, landed) values ('s/a', 'x', 'landed', 1, 'y')");
  await assert.rejects(put(), says(/s\/a has finished its work on bd-1/));
  h.store.event("car.live", "s/a", {});
  await put();
});

test("what was combined into an item is known when it is asked for anew, and its files count for the one that has it now", async () => {
  const h = bakery([...ITEMS, { id: "bd-7", title: "Give a stamp for each loaf", description: "Ten stamps are one free loaf. Count them in src/loyalty/count.ts by the customer's card." }], { project: { track: { owners: { me: "me" } } } });
  await h.call("combine_items", { keep: "bd-5", items: ["bd-7"] }, "owner");
  await assert.rejects(h.call("track_work", { kind: "feature", title: "Give a stamp for each loaf", body: "Ten stamps are one free loaf. Count them in src/loyalty/count.ts by the customer's card.", owner: "me" }), says(/bead:bd-5 \(open\), "Send the weekly invoice as a PDF", which took in bd-7, "Give a stamp for each loaf"/));
  assert.ok((await h.call("similar_items", { files: ["src/loyalty/count.ts"] })).belong_with_it.some((i: { id: string }) => i.id === "bd-5"));
  assert.match((await h.call("similar_items", { items: ["bd-5"] })).waves[0][0].files.join(), /src\/loyalty\/count\.ts/);
});

test("links keep the order: what waited on either waits on the one that stays, and none is set twice", () => {
  const piece = (id: string, ...on: string[]) => ({ id, title: id, epic: false, status: "open", priority: 2, parent: null, deps: on.map((d) => ({ id: d, open: true, title: d })) }) as any, inside = (parent: string, p: any) => ({ ...p, parent });
  assert.deepEqual(relinked(linksOf([piece("a"), piece("b", "c"), piece("c"), piece("x", "b"), piece("y", "a", "b")]), "a", ["b"]), [{ id: "b", needs: [["x", "a"], ["y", "a"], ["a", "c"]], add: [["x", "a"], ["a", "c"]] }]);
  assert.deepEqual(relinked(linksOf([piece("a"), piece("b"), piece("d"), piece("x", "b", "d")]), "a", ["b", "d"])!.map((l) => [l.needs, l.add]), [[[["x", "a"]], [["x", "a"]]], [[["x", "a"]], []]], "each says what it needs, and it is set once");
  assert.deepEqual(relinked(linksOf([piece("a", "b"), piece("b")]), "a", ["b"]), [{ id: "b", needs: [], add: [] }], "one that waited on the other is one with it");
  assert.equal(relinked(linksOf([piece("a"), piece("m", "a"), piece("b", "m")]), "a", ["b"]), null);
  // An epic waits for all that is inside it, and what is inside waits for all that the epic waits for.
  assert.equal(relinked(linksOf([piece("e", "b"), inside("e", piece("a")), piece("b")]), "a", ["b"]), null, "the epic would wait on its own part");
  assert.equal(relinked(linksOf([piece("e"), inside("e", piece("a")), piece("b", "e")]), "a", ["b"]), null, "the part would wait on its own epic");
  assert.equal(relinked(linksOf([piece("e"), inside("e", piece("a")), piece("m", "e"), piece("b", "m")]), "a", ["b"]), null, "and over another too");
  assert.deepEqual(relinked(linksOf([piece("e", "z"), inside("e", piece("a")), piece("z"), piece("b")]), "a", ["b"]), [{ id: "b", needs: [], add: [] }]);
});

/** Two that partly ask for the same: one thing word for word, one that only Jev knows, and each has two of its own. */
const PARTLY = [{ id: "bd-1", title: "Finish the basket page", description: "- Show the price with tax in the basket\n- Keep the basket after a reload\n- Add a field for a voucher code\n- Send a receipt by mail" }, { id: "bd-2", title: "What the order page lacks", description: "- Show the price with tax in the basket\n- A reload must not empty what was picked\n- Print the order for the kitchen\n- Mark an order as picked up" }, ITEMS[2]];
const reload = { says: (point: string) => (/reload|page lacks/i.test(point) ? 0.9 : 0.1) };

test("what both ask for stands in the one that stays once, with what the owner picked of the rest, and everything comes back when it is taken out", async () => {
  const h = bakery(PARTLY, reload), [shown] = await h.points.page([["bd-1", "bd-2"]]), { print } = shown, id = (words: RegExp) => open(shown).find((p) => words.test(p.text))!.id, words = async () => (await h.call("read_items", { ids: "bd-1" }))[0].text;
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1")]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take: [id(/receipt/), id(/Mark an/)], print }, "owner");
  assert.equal(await words(), `- Show the price with tax in the basket
- Keep the basket after a reload
- Send a receipt by mail

Combined in from bd-2, "What the order page lacks", on 2027-01-10. What both ask for stands here once, and all of its own words still stand under it.

This item now asks for these of its points too:

- Mark an order as picked up

Left out on purpose, so no part of this item:

- Print the order for the kitchen

No longer asked for in this item, on purpose:

- Add a field for a voucher code`);
  assert.match(h.beads.get("bd-1")!.description, /voucher/, "nothing that stands in the tracker is written over");
  assert.match(h.beads.get("bd-2")!.close_reason!, /by [Tt]he owner\. What was picked of it stands there now\. Left out on purpose:\n- Print the order for the kitchen$/);
  assert.match(h.store.one("select body from messages where recipient = 's/a' order by id desc limit 1")!.body, /No longer asked for in this item, on purpose:\n\n- Add a field for a voucher code$/);
  // What is compared with other work is what it asks for now.
  const [now] = (await h.gather.now()).alike.things.values();
  assert.deepEqual([/voucher/, /kitchen/, /picked up/].map((w) => w.test(now.text)), [false, false, true]);
  await h.call("split_item", { item: "bd-2", why: "The kitchen wants its own page" }, "owner");
  assert.deepEqual([await words(), h.beads.get("bd-2")!.status], [PARTLY[0].description, "open"]);
});

test("without picks all of both comes along, each thing once, and for two that only partly ask for the same a yes is not enough", async () => {
  const more = "- Let a customer change the number of cakes\n- Warn when a cake in the basket is sold out\n", h = bakery([...PARTLY.slice(0, 2).map((i) => ({ ...i, description: more + i.description })), ...ITEMS.slice(2)], { ...reload, jev: () => ({ same: 0.1, part: 0.95 }) });
  assert.deepEqual((await h.gather.groups()).groups.map((g) => [g.part, g.sure, g.items.length]), [[true, false, 2]]);
  h.says(ASKED), h.owner("yes");
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"], words: "yes" }), says(/not in one group[^]*Work page/), "The owner is to pick what comes along");
  h.owner("Combine bd-1 and bd-2");
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"], words: "Combine bd-1 and bd-2", take: [], print: "x" });
  const [{ text }] = await h.call("read_items", { ids: "bd-1" });
  assert.deepEqual([/with tax/g, /reload/gi, /sold out/g].map((w) => text.match(w).length), [1, 1, 1]);
  for (const all of [/voucher/, /receipt/, /Print the order/, /Mark an order/]) assert.match(text, all, "only the Work page says what is left out");
});

test("picks hold only for the words they were made from, and not all of it can be left out", async () => {
  const h = bakery(PARTLY, reload), put = (take: readonly string[], print: string | null) => h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take, print }, "owner"), [old] = await h.points.page([["bd-1", "bd-2"]]);
  h.beads.get("bd-2")!.comments.push({ created_at: "2027-01-10", author: "ann", text: "And ring a bell" } as never);
  await assert.rejects(put([], old.print), says(/^bd-1 or bd-2 changed since you picked, or comparing them gave something else this time\. Nothing is combined\. Look at the group again$/));
  const [now] = await h.points.page([["bd-1", "bd-2"]]);
  assert.deepEqual([open(now).length - open(old).length, h.beads.get("bd-1")!.comments.length], [1, 0]);
  await put([], now.print);
  assert.doesNotMatch((await h.call("read_items", { ids: "bd-1" }))[0].text.split("Left out on purpose")[0], /voucher|receipt|kitchen|picked up|bell/);
  const apart = bakery([{ id: "bd-1", title: "Bake rye bread" }, { id: "bd-2", title: "Sweep the floor" }]), [all] = await apart.points.page([["bd-1", "bd-2"]]);
  await assert.rejects(apart.call("combine_items", { keep: "bd-1", items: ["bd-2"], take: [], print: all.print }, "owner"), says(/would ask for nothing/));
  assert.equal(apart.beads.get("bd-2")!.status, "open");
});

test("what two of them asked for stays asked for when the one that brought it is taken out again", async () => {
  const bell = "Ring a bell for each new order", h = bakery([PARTLY[0], { id: "bd-2", title: "Kitchen", description: `- ${bell}\n- Print the order for the kitchen` }, { id: "bd-3", title: "Bell", description: `- ${bell}\n- Turn the bell off at night` }]), asks = async () => { const [{ text }] = await h.call("read_items", { ids: "bd-1" }); return [/Ring a bell/, /Print the order/, /off at night/].map((w) => w.test(text)); };
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2", "bd-3"] }, "owner");
  assert.equal((await h.call("read_items", { ids: "bd-1" }))[0].text.match(/Ring a bell/g).length, 1);
  await h.call("split_item", { item: "bd-2", why: "It has a page of its own" }, "owner");
  assert.deepEqual(await asks(), [true, false, true]);
  await h.call("split_item", { item: "bd-3", why: "So has this one" }, "owner");
  assert.deepEqual(await asks(), [false, false, false]);
});

test("what an item says that it is done by is no part of what its text ends with, such as what is out of scope", async () => {
  const h = bakery([PARTLY[0], { id: "bd-2", title: "The order page", description: "- Print the order for the kitchen\n\n## Out of scope\n\n- Pay by card", acceptance_criteria: "- The print is in large letters", notes: "Ann knows the printer." } as never]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  const [{ text }] = await h.call("read_items", { ids: "bd-1" });
  assert.match(text, /- Print the order for the kitchen\n- Out of scope: Pay by card\n- Done when: The print is in large letters\n- Notes: Ann knows the printer\.$/);
});

test("taking one out brings back nothing that was left out on purpose, and what several asked for is written once", async () => {
  const bell = "Ring a bell for each new order", voucher = "Add a field for a voucher code", h = bakery([PARTLY[0], { id: "bd-2", title: "Voucher code", description: `- ${voucher}\n- ${bell}` }, { id: "bd-3", title: "Bell", description: `- ${bell}\n- Turn the bell off at night` }, { id: "bd-4", title: "Bell for orders", description: `- ${bell}\n- Say how loud the bell is` }, { id: "bd-5", title: "Pick up an order", description: "- Mark an order as picked up" }]);
  const asks = async (): Promise<string> => (await h.call("read_items", { ids: "bd-1" }))[0].text.replace(/(Left out|No longer asked)[^]*?(?=\n\nCombined|$)/g, "");
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  await h.call("combine_items", { keep: "bd-1", items: ["bd-3", "bd-4"] }, "owner");
  const shares = await h.points.of(["bd-1", "bd-5"]), out = shares.points.find((p) => p.text === voucher)!;
  await h.call("combine_items", { keep: "bd-1", items: ["bd-5"], take: open(shares).map((p) => p.id).filter((id) => id !== out.id), print: shares.print }, "owner");
  assert.doesNotMatch(await asks(), /voucher code$/m);
  await h.call("split_item", { item: "bd-2", why: "It has a page of its own" }, "owner");
  assert.deepEqual([(await asks()).match(/Ring a bell/g)?.length, /voucher code$/m.test(await asks())], [1, false], "bd-2 had brought the bell, which two others want as well");
  // What is compared with other work, and laid out in waves, is the same as what the tracker says.
  const text = (await h.gather.now()).alike.things.get("bd-1")!.text;
  assert.deepEqual([text.match(/Ring a bell/g)?.length, /voucher/.test(text)], [1, false]);
  await h.call("split_item", { item: "bd-3", why: "So has this one" }, "owner");
  assert.equal((await asks()).match(/Ring a bell/g)?.length, 1, "and bd-4 wants it still");
});

test("who builds the item hears what is no part of it any more and what it asks for again, and of work that is done already it is said so", async () => {
  const h = bakery(PARTLY, reload), shares = await h.points.of(["bd-1", "bd-2"]), id = (words: RegExp) => open(shares).find((p) => words.test(p.text))!.id, last = () => h.store.one("select body from messages where recipient = 's/a' order by id desc limit 1")!.body;
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1")]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take: [id(/receipt/), id(/Mark an/)], print: shares.print }, "owner");
  assert.match(await h.call("split_item", { item: "bd-2", why: "The kitchen wants its own page" }, "owner"), /^bd-2 is open again, and bd-1 no longer asks for it\. s\/a is told, since it finishes bd-1\.$/);
  assert.match(last(), /^bd-2 "What the order page lacks" was taken out of your task's item bd-1 again[^]*no part of it any more\.[^]*:\n\n- Mark an order as picked up\n\nIt asks for this again:\n\n- Add a field for a voucher code$/);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  h.store.run("update tasks set state = 'done' where id = 's/a'"), h.store.run("insert into cars (task, sha, state, batch, landed) values ('s/a', 'x', 'landed', 1, 'y')");
  assert.match(await h.call("split_item", { item: "bd-2", why: "x" }, "owner"), /s\/a has finished its work on bd-1 already, so what bd-2 asks for may be done\./);
});

test("what was left out for two at once stays left out until both are out again, and that is said", async () => {
  const h = bakery([{ id: "bd-1", title: "The basket", description: "- Show the price in the basket\n- Keep the basket after a reload" }, { id: "bd-2", title: "Price", description: "- Show the price with tax in the basket and in the mail" }, { id: "bd-3", title: "Bell", description: "- Ring a bell for each new order" }]), shares = await h.points.of(["bd-1", "bd-2", "bd-3"]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2", "bd-3"], take: open(shares).map((p) => p.id).filter((id) => id !== "bd-1/1"), print: shares.print }, "owner");
  assert.match(await h.call("split_item", { item: "bd-2", why: "x" }, "owner"), /bd-1 still leaves out "Show the price in the basket", since that was left out for bd-3 too\. Take that out as well and it comes back, or ask for it as new work\.$/);
  assert.doesNotMatch(await h.call("split_item", { item: "bd-3", why: "x" }, "owner"), /still leaves out/);
  assert.equal((await h.call("read_items", { ids: "bd-1" }))[0].text, "- Show the price in the basket\n- Keep the basket after a reload");
});

test("what stopped half way is named as that, can be taken out again, and is in the way of anything else until then", async () => {
  const h = bakery([...PARTLY, { id: "bd-7", title: "Wrap the cakes", on: ["bd-2"] }]), shares = await h.points.of(["bd-1", "bd-2"]), take = open(shares).map((p) => p.id).filter((id) => id !== "bd-1/3");
  h.breaks.add("close");
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take, print: shares.print }, "owner"), says(/^it stopped half way: .*locked\. bd-1 may ask for what bd-2 asks for already, and bd-2 is still open\. Look at what is left of the group and pick again[^]*Undo under Combined lately/));
  h.breaks.clear();
  assert.deepEqual([h.combine.lately().map((c) => [c.id, c.into, c.title, c.half]), /voucher code$/m.test((await h.call("read_items", { ids: "bd-1" }))[0].text.split("No longer")[0])], [[["bd-2", "bd-1", "What the order page lacks", true]], false]);
  await assert.rejects(h.call("combine_items", { keep: "bd-2", items: ["bd-1"] }, "owner"), says(/bd-2 stopped half way into bd-1\. Combine it into bd-1, or take it out again/));
  await h.call("split_item", { item: "bd-2", why: "Not now" }, "owner");
  assert.deepEqual([(await h.call("read_items", { ids: "bd-1" }))[0].text, h.beads.get("bd-2")!.status, blocks(h, "bd-7"), h.combine.lately()], [PARTLY[0].description, "open", ["bd-2"], []]);
  // One that failed before anything was written is in nobody's way.
  h.breaks.add("comments");
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner"), says(/it stopped half way/));
  h.breaks.clear();
  await h.call("combine_items", { keep: "bd-2", items: ["bd-1"] }, "owner");
  assert.deepEqual(h.combine.lately().map((c) => [c.id, c.half]), [["bd-1", undefined], ["bd-2", true]].slice(0, h.combine.lately().length));
});

test("what was picked while Jev was away does not count once Jev says something else of it", async () => {
  const jev = { on: false }, h = bakery(PARTLY, reload), ask = h.points["jev"];
  h.points["jev"] = async (...a) => { if (!jev.on) throw new Error("Jev does not answer"); return ask(...a); };
  const [old] = await h.points.page([["bd-1", "bd-2"]]);
  (jev.on = true), (h.at.now += 600_000);
  await assert.rejects(h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take: [], print: old.print }, "owner"), says(/or comparing them gave something else this time/));
  assert.equal(h.beads.get("bd-2")!.status, "open");
});

test("new work that asks for what was left out on purpose is not held up as if it were there", async () => {
  const left = "Print every new order for the kitchen in large letters on the old printer by the oven", h = bakery([PARTLY[0], { id: "bd-2", title: left, description: `- ${left}\n- Ring a bell for each new order` }, ...ITEMS.slice(2)], { project: { track: { owners: { me: "me" } } } }), shares = await h.points.of(["bd-1", "bd-2"]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"], take: open(shares).filter((p) => !/Print every/.test(p.text)).map((p) => p.id), print: shares.print }, "owner");
  const { things } = (await h.gather.now()).alike;
  assert.deepEqual([things.get("bd-2")!.title, things.get("bd-2")!.text, /printer/.test(things.get("bd-1")!.text)], ["", "- Ring a bell for each new order", false]);
  // The made-up tracker takes no more than that it is asked for.
  await h.call("track_work", { kind: "feature", title: left, body: `${left}.`, owner: "me" }).catch((error) => assert.doesNotMatch(String(error.reasons ?? error), /there already/));
});
