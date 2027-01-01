// Which two items are one piece of work: code where it is plain, Jev in the gray between, once for each pair, and code's own line when Jev does not answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thing } from "../src/alike.ts";
import { asked, Same, YES, type Compare } from "../src/same.ts";
import { Store } from "../src/store.ts";

const one = (id: string, parent?: string): Thing => ({ id, title: `Title ${id}`, text: `Text of ${id}`, parent });
/** The same words under another id. */
const copy = (id: string, of: Thing): Thing => ({ ...of, id });
function same(compare: Compare) {
  const at = { now: 1000 }, store = new Store(":memory:", () => at.now), calls: string[] = [];
  return { at, store, calls, same: new Same(store, (a, b, signal) => (calls.push(`${a.id} ${b.id}`), compare(a, b, signal))) };
}
const two = (score: number, a = one("bd-1"), b = one("bd-2")) => ({ a, b, score });

test("Jev is asked only about the gray, once for each pair, whichever comes first, and its number decides", async () => {
  const h = same(async (a) => (a.id === "bd-1" ? 0.9 : 0.1)), yes = two(0.3), no = two(0.55, one("bd-3"), one("bd-4"));
  await h.same.settle([yes, no, two(0.24, one("bd-5"), one("bd-6")), two(0.6, one("bd-7"), copy("bd-8", one("bd-7")))]);
  assert.deepEqual(h.calls.toSorted(), ["bd-1 bd-2", "bd-3 bd-4"]);
  assert.deepEqual([h.same.verdict(yes), h.same.verdict(no)], [{ one: true, by: "jev", sure: 0.9 }, { one: false, by: "jev", sure: 0.1, part: 0 }]);
  assert.deepEqual(h.same.verdict(two(0.3, one("bd-2"), one("bd-1"))), { one: true, by: "jev", sure: 0.9 });
  await h.same.settle([yes, no]);
  assert.equal(h.calls.length, 2);
  assert.deepEqual({ ...h.store.one("select a, b, score, sure from alikes where a = 'bd-1'") }, { a: "bd-1", b: "bd-2", score: 0.3, sure: 0.9 });
  assert.deepEqual([h.same.verdict(two(0.24, one("bd-5"), one("bd-6"))).by, h.same.verdict(two(0.6)).one, h.same.verdict(two(0.6)).by], ["words", true, "jev"]);
});

test("two that mean nearly the same in other words are one only when Jev says so", async () => {
  let there = false;
  const h = same(async (a) => { if (!there) throw new Error("no key"); return a.id === "bd-1" ? 0.8 : 0.2; }), meant = { ...two(0.05), close: 0.7, meant: true }, other = { ...two(0.1, one("bd-3"), one("bd-4")), close: 0.9, meant: true };
  await h.same.settle([meant, other]);
  assert.deepEqual([h.same.verdict(meant), h.same.left([meant, other]).length], [{ one: false, by: "line" }, 2], "code alone never says so");
  (there = true), (h.at.now += 600_000), (h.calls.length = 0);
  await h.same.ask([meant, two(0.3, one("bd-5"), one("bd-6")), other], 5000, 2);
  assert.deepEqual(h.calls, ["bd-3 bd-4", "bd-1 bd-2"], "the nearest in words and meaning together are asked about first");
  assert.deepEqual([h.same.verdict(meant).one, h.same.verdict(other).one, h.same.verdict(two(0.05)).one], [true, false, true], "and what Jev said counts, however the two were found");
  assert.equal(h.store.one("select close from alikes where a = 'bd-1'")!.close, 0.7);
});

test("code alone is sure of a copy only, however near the words are, and Jev's no to these very words stands", async () => {
  const h = same(async (a) => (a.id === "bd-1" ? 0.1 : 0.9)), near = two(0.95, one("bd-3"), one("bd-4")), twin = two(0.65, one("bd-5"), copy("bd-6", one("bd-5")));
  assert.deepEqual([h.same.verdict(near), h.same.verdict(twin)], [{ one: true, by: "line" }, { one: true, by: "words" }]);
  await h.same.settle([two(0.55), near, twin]);
  assert.deepEqual(h.calls.toSorted(), ["bd-1 bd-2", "bd-3 bd-4"]);
  assert.deepEqual([h.same.verdict(two(0.65)), h.same.verdict(near)], [{ one: false, by: "jev", sure: 0.1, part: 0 }, { one: true, by: "jev", sure: 0.9 }]);
});

test("a pair whose words have changed is asked about again", async () => {
  const h = same(async () => YES);
  await h.same.settle([two(0.3)]);
  await h.same.settle([two(0.3, { ...one("bd-1"), text: "It asks for more now" })]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.same.verdict(two(0.3)).one, true, "just enough is enough");
});

test("parts of one epic are gray from higher up, and an item and its own part are never one", async () => {
  const h = same(async () => 1), a = one("bd-1.1", "bd-1"), b = one("bd-1.2", "bd-1");
  assert.deepEqual(h.same.verdict(two(0.35, a, b)), { one: false, by: "words" });
  assert.deepEqual(h.same.verdict(two(0.65, a, b)), { one: false, by: "line" });
  assert.deepEqual([h.same.verdict(two(0.75, a, copy("bd-1.2", a))), h.same.verdict(two(0.65, a, copy("bd-1.2", a)))], [{ one: true, by: "words" }, { one: false, by: "line" }]);
  assert.deepEqual(h.same.verdict(two(0.99, one("bd-1"), a)), { one: false, by: "words" });
  await h.same.settle([two(0.65, a, b), two(0.5, one("bd-1"), a)]);
  assert.deepEqual([h.calls, h.same.verdict(two(0.65, a, b)).one], [["bd-1.1 bd-1.2"], true]);
});

test("without an answer code's own line decides, it is said so, and Jev is left alone for ten minutes", async () => {
  const h = same(async () => { throw new Error("Jev has no key on this machine"); });
  await h.same.settle(Array.from({ length: 30 }, (_, i) => two(0.3, one(`bd-a${i}`), one(`bd-b${i}`))));
  assert.ok(h.calls.length <= 4, `it stops at the first that fails, not after ${h.calls.length}`);
  assert.match(h.same.trouble!, /no key/);
  assert.deepEqual([h.same.verdict(two(0.4)), h.same.verdict(two(0.39))], [{ one: true, by: "line" }, { one: false, by: "line" }]);
  const before = h.calls.length;
  await h.same.settle([two(0.3)]);
  assert.equal(h.calls.length, before);
  h.at.now += 600_000;
  await h.same.settle([two(0.3)]);
  assert.equal(h.calls.length, before + 1);
});

test("who waits gets on after its time, the most alike are asked about first, and a late answer still counts", async () => {
  let let_go: (sure: number) => void = () => {};
  const h = same((a) => (a.id === "bd-1" ? new Promise((go) => (let_go = go)) : Promise.resolve(0.9))), slow = two(0.5), began = Date.now();
  await h.same.ask([two(0.3, one("bd-3"), one("bd-4")), slow, two(0.4, one("bd-5"), one("bd-6"))], 50, 2);
  assert.ok(Date.now() - began < 2000);
  assert.deepEqual(h.calls, ["bd-1 bd-2", "bd-5 bd-6"]);
  assert.equal(h.same.trouble, null, "that somebody had no more time is no fault of Jev's");
  const again = h.same.settle([slow]);
  let_go(0.2), await again;
  assert.deepEqual([h.calls.length, h.same.verdict(slow)], [2, { one: false, by: "jev", sure: 0.2, part: 0 }]);
});

test("Jev reads the two texts and nothing else, and no more of each than it reads well", () => {
  const { state, questions } = asked({ ...one("bd-1"), text: "x".repeat(50_000) }, one("bd-2"));
  assert.ok(JSON.stringify(state).length < 32_000);
  assert.deepEqual(Object.keys(state as object), ["first", "second"]);
  assert.deepEqual(Object.keys((state as any).first), ["title", "text"]);
  assert.deepEqual(Object.keys(questions), ["same", "part"]);
});

test("Jev is asked with the same call whether two that are not one have a part in common, and about those it had answered before only after all others", async () => {
  const h = same(async (a) => ({ same: a.id === "bd-1" ? 0.1 : 0.9, part: a.id === "bd-1" ? 0.85 : 1 })), some = two(0.3), one_ = two(0.35, one("bd-3"), one("bd-4"));
  await h.same.settle([some, one_]);
  assert.deepEqual([h.same.verdict(some), h.same.verdict(one_)], [{ one: false, by: "jev", sure: 0.1, part: 0.85 }, { one: true, by: "jev", sure: 0.9 }], "of two that are one nothing is said of parts");
  h.store.run("update alikes set part = null");
  const later = new Same(h.store, async (a, b) => (h.calls.push(`again ${a.id} ${b.id}`), { same: 0.7, part: 0.95 })), fresh = two(0.25, one("bd-5"), one("bd-6"));
  assert.deepEqual([later.left([some, one_]).length, later.left([some, one_, fresh], true).map((t) => t.a.id)], [0, ["bd-5", "bd-1"]], "only where somebody asks for the parts, and what is one already is not asked about again");
  await later.settle([some, one_, fresh], undefined, 1, true);
  assert.deepEqual(h.calls.slice(2), ["again bd-5 bd-6", "again bd-1 bd-2"]);
  assert.deepEqual(later.verdict(some), { one: false, by: "jev", sure: 0.1, part: 0.95 }, "what it said first of the whole stands");
  assert.deepEqual({ ...h.store.one("select sure, part from alikes where a = 'bd-1'") }, { sure: 0.1, part: 0.95 });
});
