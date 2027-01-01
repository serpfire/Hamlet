// How alike two items are is worked out from their words and files, for every pair there is, and it says why.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Alike, copies, NEAR, Reader, within, wordsOf, type Thing } from "../src/alike.ts";
import { ITEMS } from "./alike-rig.ts";

const things: Thing[] = ITEMS.map((i) => ({ id: i.id, title: i.title, text: i.description! }));
const MAIN = ["src/basket/store.ts", "src/oven/probe.ts", "src/invoice/pdf.ts", "src/search/filter.ts", "src/a/index.ts", "src/b/index.ts"];

test("the item that says the same is the closest, one about the same thing comes next, and what has nothing to do with it is not named", () => {
  const all = new Alike(things, { files: MAIN }), of = (id: string) => all.like(all.things.get(id)!).map((m) => m.id);
  assert.equal(of("bd-1")[0], "bd-2");
  assert.equal(of("bd-3")[0], "bd-4");
  assert.ok(!of("bd-1").includes("bd-5") && !of("bd-5").includes("bd-6"));
  const [m] = all.like(all.things.get("bd-1")!);
  assert.deepEqual(m.files, ["src/basket/store.ts"]);
  assert.ok(m.words.includes("basket") && m.words.length <= 4, m.words.join());
  assert.ok(m.score > NEAR && m.score <= 1 && Math.abs(m.score - all.between(all.things.get("bd-1")!, all.things.get("bd-2")!)) < 1e-9);
});

test("each pair is compared, whichever of the two is asked about, in a long list too", () => {
  const many: Thing[] = Array.from({ length: 400 }, (_, i) => ({ id: `bd-x${i}`, title: `Item ${"abcdefghij"[i % 10]}${i} about topic${i}`, text: `Change thing${i} in place${i} for reason${i}.` }));
  many.push({ id: "bd-new", title: "Item about topic377", text: "Change thing377 in place377 for reason377." });
  const all = new Alike(many), twin = all.things.get("bd-x377")!, fresh = all.things.get("bd-new")!;
  assert.equal(all.like(fresh)[0].id, "bd-x377");
  assert.equal(all.like(twin)[0].id, "bd-new");
  assert.ok(Math.abs(all.like(fresh)[0].score - all.like(twin)[0].score) < 1e-9);
});

test("a list made a little at a time, with what was read of the last one, says the same as one made at once", async () => {
  const some = Array.from({ length: 1500 }, (_, i): Thing => ({ id: `bd-y${i}`, title: `Bake loaf ${"abcdefghij"[i % 10]}${i % 97} for shop${i % 13}`, text: `Take flour${i % 31} from src/flour/bin${i % 200}.ts.\nWho wants it: a customer\nThen knead dough${i} for minutes${i % 7}.` })), reader = new Reader();
  await Alike.of([...things, ...some], { files: MAIN }, reader);
  const next = [...things.slice(1), { ...things[0], text: "Now it is about src/oven/probe.ts and the oven's temperature." }, ...some.slice(5)];
  let turns = 0, on = true;
  const tick = (): void => void setImmediate(() => { turns += 1; if (on) tick(); });
  tick();
  const late = await Alike.of(next, { files: MAIN }, reader, 0), once = new Alike(next, { files: MAIN }), say = (all: Alike, t: Thing) => all.like(t).map((m) => [m.id, m.score.toFixed(9), m.files, m.words]);
  on = false;
  assert.ok(turns > 0, "others get their turn meanwhile");
  for (const t of [...next.slice(0, 20), { id: "", title: "Bake a loaf for shop5", text: "flour7" }]) assert.deepEqual(say(late, t), say(once, t));
  const first = (all: Alike, t: Thing) => all.like(t, NEAR, 6).map((m) => m.id);
  assert.deepEqual(first(once, next[1]), once.like(next[1]).map((m) => m.id).filter((id) => next.slice(0, 6).some((t) => t.id === id)));
});

test("something new is compared like an item, and an item is never its own twin", () => {
  const all = new Alike(things, { files: MAIN });
  assert.equal(all.like({ id: "", title: "The basket is empty after a reload", text: "Keep the basket's items when the checkout page is loaded again." })[0].id.slice(0, 3), "bd-");
  assert.ok(all.like(all.things.get("bd-2")!).every((m) => m.id !== "bd-2"));
  assert.deepEqual(new Alike([]).like({ id: "", title: "Anything", text: "at all" }), []);
});

test("days, ids, commits, and lines that a form puts into every item make nothing alike", () => {
  const form = "Found while working on something else.\nWho wants it: a customer\n", list: Thing[] = ["Bake rye bread", "Paint the door", "Count the till", "Order more flour"].map((title, i) => ({ id: `bd-f${i}`, title, text: `${form}bd-zz9 on 2027-01-0${i + 1}, seen at abc123${i}def` }));
  const all = new Alike(list);
  assert.deepEqual(list.flatMap((t) => all.like(t)), []);
});

test("a third copy of the same description hides none of them, while what the parts of one epic all repeat makes them no more alike", () => {
  const said = "Count each customer's stamps by the number on the card and give a loaf for every ten of them.\nKeep the count when the card is lost and a new one is handed out at the till.", copies = ["Stamps on a card", "A free loaf for ten", "Reward who comes often"].map((title, i) => ({ id: `bd-c${i}`, title, text: said }));
  const between = (some: readonly Thing[]) => { const all = new Alike([...things, ...some]); return all.between(all.things.get(some[0].id)!, all.things.get(some[1].id)!); };
  assert.ok(between(copies.slice(0, 2)) > 0.4);
  assert.ok(between(copies) > 0.4, `${between(copies)}`);
  assert.ok(between(copies.map((c) => ({ ...c, parent: "bd-c" }))) < NEAR);
});

test("a name is known whole and by its parts, and endings do not matter", () => {
  assert.deepEqual(wordsOf("readPages read_page"), ["readpages", ...wordsOf("read page"), "read_page", ...wordsOf("read page")]);
  for (const [a, b] of [["orders loaded", "order loading"], ["page source", "pages sources"], ["run", "running"], ["cookie", "cookies"], ["entry", "entries"], ["store", "stored"]]) assert.deepEqual(wordsOf(a), wordsOf(b));
  assert.notDeepEqual(wordsOf("bread"), wordsOf("break"));
});

test("a file is known by its bare name only where main has one of that name", () => {
  const all = new Alike(things, { files: MAIN }), files = (text: string) => all.filesOf({ id: "", title: "", text });
  assert.deepEqual(files("see probe.ts and index.ts"), ["src/oven/probe.ts"]);
  assert.deepEqual(files("see oven/probe.ts:12"), ["src/oven/probe.ts"]);
});

test("two are in one place when both name a function, or one the function and the other its file, and a plain word is no function", () => {
  const it = (id: string, title: string, text: string): Thing => ({ id, title, text }), list = [...things, it("a", "Loaves come out black", "bakeLoaf() leaves them in for too long."), it("b", "Rye takes longer", "Give `bakeLoaf` a time for each kind of loaf."), it("c", "Write down each loaf", "src/oven/loaf.ts says nothing of what it baked."), it("d", "Count the loaves", "Each loaf is baked and has to count.")];
  const code = { files: [...MAIN, "src/oven/loaf.ts", "src/till/count.ts"], defines: new Map([["bakeLoaf", "src/oven/loaf.ts"], ["count", "src/till/count.ts"]]) }, all = new Alike(list, code), of = (id: string) => new Map(all.like(all.things.get(id)!, 0).map((m) => [m.id, m]));
  assert.deepEqual([of("a").get("b")!.files, of("a").get("b")!.calls], [["src/oven/loaf.ts"], ["bakeLoaf() in src/oven/loaf.ts"]]);
  assert.deepEqual([of("a").get("c")!.files, of("c").get("a")!.files, of("a").get("c")!.calls], [["src/oven/loaf.ts"], ["src/oven/loaf.ts"], []]);
  assert.deepEqual([of("a").get("d")!.files, all.filesOf(all.things.get("d")!), all.beside(all.things.get("a")!, "b").calls.length], [[], [], 1]);
});

test("the files that the work on an item is to change count as if it named them, and what most of them touch says nothing by itself", () => {
  const it = (id: string, text: string): Thing => ({ id, title: `Loaf ${id}`, text }), many = Array.from({ length: 14 }, (_, i) => it(`m${i}`, `loaf runMain${i}()`));
  const list = [it("a", "Bake a loaf of rye"), it("b", "Sell a loaf of rye from src/till/sell.ts"), it("c", "The loaf page is src/main.ts"), it("d", "Put a loaf into src/main.ts"), ...many];
  const all = new Alike(list, { files: ["src/till/sell.ts", "src/main.ts"], defines: new Map(many.map((_, i) => [`runMain${i}`, "src/main.ts"])), touched: new Map([["a", ["src/till/sell.ts"]]]) }), files = (a: string, b: string) => all.beside(all.things.get(a)!, b).files;
  assert.deepEqual([files("a", "b"), all.filesOf(all.things.get("a")!)], [["src/till/sell.ts"], ["src/till/sell.ts"]]);
  assert.deepEqual([files("c", "d"), files("m1", "m2"), files("m1", "c")], [["src/main.ts"], [], []], "two that write it out are still told");
});

test("two that write out the same file are told of it, however many finished tasks changed it", () => {
  const it = (id: string, text: string): Thing => ({ id, title: `Loaf ${id}`, text }), done = Array.from({ length: 14 }, (_, i) => it(`d${i}`, `Bake loaf number ${i}`));
  const all = new Alike([it("a", "Put rye into src/main.ts"), it("b", "Sell it by src/main.ts"), ...done], { files: ["src/main.ts"], touched: new Map(done.map((d) => [d.id, ["src/main.ts"]])) }), files = (a: string, b: string) => all.beside(all.things.get(a)!, b).files;
  assert.deepEqual([files("a", "b"), files("d1", "d2"), all.filesOf(all.things.get("d1")!)], [["src/main.ts"], [], ["src/main.ts"]]);
});

test("one is a copy of another only when nothing sets them apart: no number, no sign, no small word, and not the order", () => {
  const copy = (a: string, b: string, x = "", y = "") => { const [p, q] = [{ id: "a", title: a, text: x }, { id: "b", title: b, text: y }]; assert.equal(copies(p, q), copies(q, p)); return copies(p, q); };
  assert.deepEqual([copy("Mail the bakers every Friday", "Mail each baker on Friday."), copy("Mail the bakers every Friday", "mail bakers their Fridays"), copy("Bake", "Bake", "Do it on 2026-10-01\nNow", "Do it on  2026-10-01."), copy("Bake", "Bake", "", "At noon")], [false, true, true, true]);
  for (const [a, b] of [["Bake batch 1", "Bake batch 2"], ["Move them, part 1 of 2", "Move them, part 2 of 2"], ["Clean the log of 2026-10-08", "Clean the log of 2026-10-10"], ["Finish bd-7.1", "Finish bd-7.2"], ["Ask before the sale", "Ask after the sale"], ["Bakers cannot sign in", "Bakers cannot sign out"], ["Try variant A", "Try variant B"],
    ["Copy it from the shop to the bakery", "Copy it from the bakery to the shop"], ["Show the price", "Don't show the price"], ["Port it to C++", "Port it to C#"], ["Fix it on Safari", "Fix it on Firefox"]]) assert.equal(copy(a, b, "The same words.", "The same words."), false, `${a} / ${b}`);
  assert.deepEqual([copy("Empty the cache", "Empty the cache", "Do it before the sale.", "Do it after the sale."), copy("Bake", "Bake", "Both\nrye", "Both\nwheat")], [false, false]);
});

test("a part lies within what it is a part of, also by its id alone", () => {
  const one = (id: string, parent?: string): Thing => ({ id, title: id, text: "", parent });
  assert.ok(within(one("bd-1"), one("bd-9", "bd-1")) && within(one("bd-1"), one("bd-1.2")) && !within(one("bd-1"), one("bd-12")));
});
