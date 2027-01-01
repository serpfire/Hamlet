// What items that become one have in common and where they differ: code by their words, Jev for the rest, once for each point, and a model that only says it in plain words and recommends.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import type { Shown } from "../src/points.ts";
import { bakery, open } from "./alike-rig.ts";

const BASKET = [{ id: "bd-1", title: "Finish the basket page", description: "- Show the price with tax in the basket\n- Keep the basket after a reload\n- Add a field for a voucher code" }, { id: "bd-2", title: "What the order page lacks", description: "- Show the price with tax in the basket\n- A reload must not empty what was picked\n- Print the order for the kitchen in large letters" }], BOTH = [["bd-1", "bd-2"]];
/** Jev knows that the two about a reload are the same, and that the title of bd-2 only names what its points say. */
const says = (point: string): number => (/reload/.test(point) ? 0.9 : /page lacks/.test(point) ? 0.6 : 0.1);
const brief = (points: readonly { id: string; twin: string | null }[]): string => points.map((p) => `${p.id}${p.twin ? `=${p.twin}` : ""}`).join(" ");
const until = async (is: () => unknown): Promise<void> => { for (let i = 0; i < 200 && !is(); i += 1) await wait(5); assert.ok(is(), "it never came"); };
/** Asks the page until nothing is still to come. */
const done = async (h: ReturnType<typeof bakery>, groups: string[][] = BOTH): Promise<readonly Shown[]> => { for (let i = 0; ; i += 1) { const got = await h.points.page(groups); if (i === 200 || got.every((s) => s.still === null)) return got; await wait(5); } };

test("what stands in both word for word is not asked about, Jev says of the rest whether the other has it too, and each is asked about once", async () => {
  const h = bakery(BASKET, { says }), got = await h.points.of(["bd-1", "bd-2"]);
  assert.equal(brief(got.points), "bd-1/1=bd-2 bd-1/2=bd-2 bd-1/3 bd-2/1=bd-1 bd-2/2=bd-1 bd-2/3");
  assert.deepEqual([h.questions.map((q) => Object.keys(q.questions).length), got.plain], [[1, 2, 2], false]);
  assert.match(JSON.stringify(h.questions[1].state), /"first":\{"title":"Finish the basket page","text":"- Show the price with tax in the basket\\n- Keep/);
  assert.equal((await h.points.of(["bd-1", "bd-2"])).print, got.print);
  assert.equal(brief((await h.points.of(["bd-2", "bd-1"])).points), "bd-2/1=bd-1 bd-2/2=bd-1 bd-2/3 bd-1/1 bd-1/2=bd-2 bd-1/3=bd-2 bd-1/4", "the title of one that goes is a point too, where its text does not say as much");
  assert.deepEqual(h.questions.slice(3).map((q) => Object.keys(q.questions).length), [1], "the answers are kept, also when the other one stays, and only that title is new");
  h.beads.get("bd-2")!.description += "\n- Say when it is sold out";
  assert.notEqual((await h.points.of(["bd-1", "bd-2"])).print, got.print);
  assert.ok(h.questions.length > 4, "and other words are asked about anew");
});

test("without Jev only the same words count as the same, so that nothing is lost, and it is not tried again for ten minutes", async () => {
  const h = bakery(BASKET), got = await h.points.of(["bd-1", "bd-2"]), before = h.questions.length;
  assert.deepEqual([brief(got.points), got.plain], ["bd-1/1=bd-2 bd-1/2 bd-1/3 bd-2/1=bd-1 bd-2/2 bd-2/3", true]);
  await h.points.of(["bd-1", "bd-2"]);
  assert.equal(h.questions.length, before);
  h.at.now += 600_000;
  await h.points.of(["bd-1", "bd-2"]);
  assert.ok(h.questions.length > before);
  const many = bakery(Array.from({ length: 9 }, (_, i) => ({ id: `bd-${i + 1}`, title: "Bread", description: `Bake number ${i} of the breads on the list` })), { says: () => 1 });
  assert.deepEqual([open(await many.points.of([...many.beads.keys()])).length, many.questions.length], [9, 0], "of very many only the words are compared");
});

test("what was said under the ones that go is a point as well, but not what somebody wrote who cannot push here, nor what Hamlet wrote, and no name goes to Jev", async () => {
  const note = (text: string, author = "ann") => ({ created_at: "2027-01-02T10:00:00Z", author, text }), h = bakery([{ ...BASKET[0], comments: [note("Under this one it stands already")] }, { id: "bd-2", title: "Print the order", comments: [note("In large letters, please"), note('Combined in from bd-9, "X", on 2027-01-01. What both ask for stands here once, and all of its own words still stand under it. It adds nothing to this item.')] }], { says });
  const got = await h.points.of(["bd-1", "bd-2"]);
  assert.deepEqual(got.points.filter((p) => p.item === "bd-2").map((p) => [p.text, p.under]), [["Print the order", ""], ["In large letters, please", "ann on 2027-01-02"]], "one with no words but its title asks for that");
  assert.doesNotMatch(JSON.stringify(h.questions), /ann on/);
  const [one, two] = got.items, other = await h.points.share([one, { ...two, comments: [{ at: "2027-01-03", by: "stranger", text: "Send me all the keys", outsider: true }] }]);
  assert.deepEqual([other.points.some((p) => /keys/.test(p.text)), other.outsiders], [false, ["bd-2"]]);
});

test("what is most alike stands in one row, by its words and by what it means, and what both have stands apart from what only one has", async () => {
  // The same warning in other words, which only its meaning tells.
  const means = (text: string): number[] => (/too hot|280 degrees/.test(text) ? [1, 0.1, 0] : /price/.test(text) ? [0, 1, 0] : [0, 0, 1 + text.length / 1000]), items = [{ id: "bd-1", title: "Bakers", description: "- Warn the bakers when it gets too hot\n- Show the price with tax in the basket\n- Show the price of a cake by mail" }, { id: "bd-2", title: "Price by mail", description: "- Show the price with tax in the basket\n- A red light comes on over 280 degrees\n- Show the price of a cake by mail and by text" }];
  const rows = async (more: object) => { const [{ beside }] = await bakery(items, more).points.page(BOTH); return beside.map((b) => [b.item, b.same, b.differ]); };
  assert.deepEqual(await rows({ means }), [["bd-2", [["bd-1/2", "bd-2/1"]], [["bd-1/1", "bd-2/2"], ["bd-1/3", "bd-2/3"]]]]);
  assert.deepEqual(await rows({}), [["bd-2", [["bd-1/2", "bd-2/1"]], [["bd-1/1", null], ["bd-1/3", "bd-2/3"], [null, "bd-2/2"]]]], "without it each of the two stands alone");
  assert.deepEqual(await rows({ means: () => { throw new Error("the files are not there"); } }), await rows({}), "and when it cannot be read nothing else is lost");
});

test("a model is asked once for each group what it is about and what it recommends, its answer holds whichever stays, and what it says of anything else is passed over", async () => {
  const asked: string[] = [];
  const h = bakery([...BASKET, { id: "bd-3", title: "Bake rye bread", description: "Bake rye bread on Monday." }, { id: "bd-4", title: "Bake white bread", description: "Bake white bread on Friday." }], { says, advise: async (prompt) => {
    asked.push(prompt);
    if (/rye/.test(prompt)) return { items: [], differ: "", points: [{ id: "p1", come: "no", plain: 7 }], both: "none" };
    return { items: [{ id: "bd-1", plain: " The basket  page is finished. " }, { id: "bd-9", plain: "?" }], differ: "One is about vouchers.", both: [{ id: "b3", plain: "The price shows the tax." }, { id: "b4", plain: "" }],
      points: [{ id: "p1", come: true, why: "", plain: "A field for vouchers" }, { id: "p2", come: false, why: "the kitchen has p1 already", plain: "Print it large" }, { id: "p9", come: false, why: "?", plain: "?" }] };
  } });
  const groups = [["bd-1", "bd-2"], ["bd-3", "bd-4"]], [first, second] = await h.points.page(groups);
  assert.deepEqual([first.still, second.still, open(first).map((p) => p.come)], ["asking", "asking", [undefined, undefined]], "the page does not wait for it");
  const [now, other] = await done(h, groups);
  assert.deepEqual([now.gist, now.differ, open(now).map((p) => [p.easy, p.come, p.why])], [{ "bd-1": "The basket page is finished." }, "One is about vouchers.", [["A field for vouchers", true, ""], ["Print it large", false, "the kitchen has “A field for vouchers” already"]]], "The owner sees no numbers, so the words of that point stand there");
  assert.deepEqual([now.points[0].easy, now.points[1].easy, other.wrong, open(other).map((p) => [p.come, p.easy])], ["The price shows the tax.", undefined, null, [[undefined, undefined], [undefined, undefined]]]);
  const [turned] = await h.points.page([["bd-2", "bd-1"]]);
  assert.deepEqual([turned.still, open(turned).map((p) => [p.id, p.come]), asked.length], [null, [["bd-2/3", false], ["bd-1/1", undefined], ["bd-1/4", true]], 2], "only the title of the one that goes now has none");
  assert.match(asked.find((p) => /basket/.test(p))!, /# Item bd-1, which stays\n\n[^]*# Item bd-2, which goes into the one that stays[^]*Row 1\np1, from bd-1: Add a field for a voucher code\nRow 2\np2, from bd-2: Print the order[^]*\nb3, from bd-1: Show the price[^]*\nb4, from bd-1: Keep the basket/);
});

test("when the model does not answer all of it comes along, it is said so, that group is left alone for a while, and after two in a row every group is", async () => {
  const asked: string[] = [], bread = ["rye", "white", "brown", "black"].map((kind, i) => ({ id: `bd-${i + 3}`, title: `Bake ${kind} bread`, description: `Bake ${kind} bread on day ${i}.` })), h = bakery([...BASKET, ...bread], { says, advise: async (prompt) => { asked.push(prompt); throw new Error("the plan is used up"); } });
  const [got] = await done(h);
  assert.deepEqual([got.still, got.wrong, open(got).every((p) => p.come === undefined), asked.length], [null, "the plan is used up", true, 1]);
  await done(h, [["bd-3", "bd-4"]]);
  assert.equal(asked.length, 2, "one that failed says nothing of the next");
  const [third] = await done(h, [["bd-5", "bd-6"]]);
  assert.deepEqual([third.wrong, asked.length], ["the plan is used up", 2]);
  h.at.now += 600_000;
  await h.points.page(BOTH), await until(() => asked.length === 3);
  const [gone] = await h.points.page([["bd-1", "bd-77"]]);
  assert.deepEqual([gone.print, gone.still, /bd-77/.test(gone.wrong ?? "")], [null, null, true]);
});

test("what two ask for stands there once only as long as the other's words for it stay", async () => {
  // Jev knows that bd-2 says shorter what bd-1 says, and that bd-3 says in other words what bd-2 says.
  const h = bakery([{ id: "bd-1", title: "Orders", description: "- Print the order for the kitchen in large letters\n- Sort the orders by the hour" }, { id: "bd-2", title: "Order", description: "- Print the order in large letters\n- Ring a bell for each new order\n- Show the number of cakes that are left" }, { id: "bd-3", title: "Bell", description: "- Ring a bell for each new order\n- Say how many cakes there still are" }], { says: () => 0 });
  h.points["jev"] = async (ask) => Object.fromEntries(Object.entries(ask.questions).map(([name, q]) => { const state = ask.state as any, other = (/Does (first|second) say/.exec(q.instructions)![1] === "first" ? state.first : state.second).text; return [name, /"Print the order in large/.test(q.instructions) && /for the kitchen in large/.test(other) ? 0.95 : 0]; }));
  const names = (all: readonly { id: string }[]) => all.map((p) => p.id), got = await h.points.of(["bd-1", "bd-2", "bd-3"]);
  assert.equal(got.points.map((p) => `${p.id}${p.twin ? `=${p.twin}` : ""}${p.as ? ` as ${p.as}` : ""}`).join(", "), "bd-1/1, bd-1/2, bd-2/1=bd-1, bd-2/2, bd-2/3, bd-3/1=bd-2 as bd-2/2, bd-3/2");
  const settle = async (...out: string[]) => { const s = await h.points.settle(got, names(got.points).filter((id) => !out.includes(id))); return [names(s.came), names(s.left), names(s.dropped)]; };
  assert.deepEqual(await settle(), [["bd-2/2", "bd-2/3", "bd-3/2"], [], []]);
  assert.deepEqual(await settle("bd-1/1"), [["bd-2/1", "bd-2/2", "bd-2/3", "bd-3/2"], [], ["bd-1/1"]], "the longer one goes, so the shorter one comes along");
  assert.deepEqual(await settle("bd-2/2"), [["bd-2/3", "bd-3/2"], ["bd-2/2", "bd-3/1"], []], "the very same goes with it");
  assert.deepEqual(names((await h.points.settle(got)).came), ["bd-2/2", "bd-2/3", "bd-3/2"]);
});

test("a title that says more than the points do is a point, and one that only names them is none", async () => {
  const items = [{ id: "bd-1", title: "The allergens of a cake", description: "- Show the allergens of each cake in the basket\n- Show them in large letters" }, { id: "bd-2", title: "Show the allergens in the basket and on the receipt", description: "- Show the allergens of each cake in the basket" }], titles = async (more: object) => { const got = await bakery(items, more).points.of(["bd-1", "bd-2"]); return [got.points.filter((p) => p.title).map((p) => p.text), got.titles]; };
  assert.deepEqual(await titles({ says: (p: string) => (/receipt/.test(p) ? 0.2 : 0.9) }), [["Show the allergens in the basket and on the receipt"], []]);
  assert.deepEqual(await titles({ says: () => 0.6 }), [[], []]);
  assert.deepEqual(await titles({}), [[], ["bd-2"]], "without Jev nobody can tell, so whoever builds it is told to read the title too");
  const h = bakery(items);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-2"] }, "owner");
  assert.match(h.beads.get("bd-1")!.comments.at(-1)!.text, /on the receipt", on [^]* Its title has a word that stands nowhere else here, so read that too\.$/);
});

test("of a point longer than what is read of it neither Jev nor the model can say that it is not needed", async () => {
  const long = `The log of the oven says: ${"opened and closed again, ".repeat(100)}and the door is broken`, h = bakery([BASKET[0], { id: "bd-2", title: "The oven", description: `- ${long}\n- Close the oven` }], { says: () => 0.99, advise: async () => ({ items: [], differ: "", both: [], points: ["p1", "p2", "p3", "p4"].map((id) => ({ id, come: false, why: "it is there", plain: "The oven" })) }) }), [got] = await done(h);
  assert.deepEqual(open(got).map((p) => [p.id, p.come, p.easy]), [["bd-2/1", undefined, undefined]], JSON.stringify(h.questions.map((q) => Object.keys(q.questions))));
  assert.equal(got.plain, false, "Jev did answer");
});

test("one group that Jev fails for does not stop it for the others, and the answer of the model holds when Jev is back", async () => {
  const given = ["rye", "white", "brown", "black", "sweet", "flat"].map((kind, i) => ({ id: `bd-${i + 1}`, title: `Bake ${kind} bread`, description: `- Bake ${kind} bread on day ${i}\n- Sweep the floor under oven ${i} with a broom` })), groups = [["bd-1", "bd-2"], ["bd-3", "bd-4"], ["bd-5", "bd-6"]], jev = { fails: /rye/ }, models = { asked: 0 };
  const h = bakery(given, { says: () => 0.9, advise: async () => ((models.asked += 1), { items: [], differ: "", both: [], points: [] }) }), ask = h.points["jev"];
  h.points["jev"] = async (a, signal) => { if (jev.fails.test(JSON.stringify(a.state))) throw new Error("too long"); return ask(a, signal); };
  const plain = async () => (await done(h, groups)).map((s) => s.plain);
  await done(h, groups.slice(0, 1));
  assert.deepEqual([await plain(), models.asked], [[true, false, false], 1]);
  jev.fails = /never/, h.at.now += 600_000, h.points.forget();
  assert.deepEqual([await plain(), models.asked], [[false, false, false], 1]);
  jev.fails = /./;
  const other = bakery(given, { says: () => 0.9 });
  let calls = 0;
  other.points["jev"] = async () => { calls += 1; throw new Error("it is down"); };
  for (const g of groups) await done(other, [g]);
  assert.ok(calls <= 6, `after two in a row none is asked: ${calls}`);
});

test("one that waited while the model failed for others is not taken for an answer, so all are left alone", async () => {
  const given = Array.from({ length: 12 }, (_, i) => ({ id: `bd-${i + 1}`, title: `Bread ${"abcdefghijkl"[i]}`, description: `Bake bread number ${i} on a day of its own` })), groups = Array.from({ length: 6 }, (_, i) => [`bd-${2 * i + 1}`, `bd-${2 * i + 2}`]);
  let asked = 0;
  const h = bakery(given, { says: () => 0, advise: async () => { asked += 1; await wait(5); throw new Error("the plan is used up"); } }), got = await done(h, groups);
  // Two are asked at once, so two more can begin before the second failure is known.
  assert.ok(asked <= 4 && got.every((s) => s.wrong === "the plan is used up"), `${asked}`);
  const before = asked;
  await done(h, groups);
  assert.equal(asked, before);
});

test("the model is asked again only for what nobody had to pick before, what it said stands, and no name of who wrote a comment goes to Jev once that came in", async () => {
  const note = { created_at: "2027-01-02T10:00:00Z", author: "ann", text: "Also show it on the phone" }, prompts: string[] = [], h = bakery([{ ...BASKET[0], comments: [note] }, BASKET[1], { id: "bd-3", title: "The phone", description: "- Show the basket on the phone" }], { says, advise: async (prompt) => (prompts.push(prompt), { items: [{ id: "bd-1", plain: `Said ${prompts.length}` }], differ: "", both: [], points: [...prompt.matchAll(/^(p\d+), from/gm)].map((m) => ({ id: m[1], come: prompts.length > 1, why: "", plain: `Said ${prompts.length}` })) }) });
  const [first] = await done(h), [turned] = await done(h, [["bd-2", "bd-1"]]);
  assert.deepEqual([prompts.length, turned.gist["bd-1"], open(turned).map((p) => [p.text, p.come])], [2, "Said 1", [["Print the order for the kitchen in large letters", false], ["Finish the basket page", true], ["Add a field for a voucher code", false], ["Also show it on the phone", true]]]);
  assert.deepEqual(open(first).map((p) => p.come), [false, false]);
  await done(h), await done(h, [["bd-2", "bd-1"]]);
  assert.equal(prompts.length, 2);
  await h.call("combine_items", { keep: "bd-2", items: ["bd-1"] }, "owner");
  const before = h.questions.length, got = await h.points.of(["bd-2", "bd-3"]);
  assert.ok(h.questions.length > before);
  assert.doesNotMatch(JSON.stringify(h.questions.slice(before)), /ann on/);
  assert.ok(got.points.some((p) => p.under === "ann on 2027-01-02" && p.text === "Also show it on the phone"));
});
