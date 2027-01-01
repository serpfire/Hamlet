// An item's text cut into its points, what is written on an item that takes in some of another's, and what it asks for by that.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksOf, bare, core, lessOf, ours, outWords, partsOf, takenWords, takesIn, told, toWrite, without, withTakenIn } from "../src/parts.ts";

const said = (text: string): string[] => partsOf(text).map((p) => p.text), same = (a: string, b: string): boolean => core({ text: a, under: "" }) === core({ text: b, under: "" }), comments = (words: readonly string[]) => words.map((text) => ({ text }));
const NONE = { came: [], left: [], dropped: [] };

test("a list is cut into its lines, each with what stands under it, and everything else into its sentences", () => {
  const text = ["The basket page is not done yet. It lacks a few things.", "", "## To do", "", "- Show the price with tax", "- [ ] Keep the basket after a reload:", "  - on the phone too", "", "  ```", "  - no point", "  ```", "1. Print the order", "   in large letters", "", "To check:", "* Open it on a phone", "", "The rest can wait for the spring.", "", "- Nothing comes after this:"].join("\n"), parts = partsOf(text);
  assert.deepEqual(parts.map((p) => [p.under, p.text]), [["", "The basket page is not done yet. It lacks a few things."], ["To do", "- Show the price with tax"],
    ["To do: Keep the basket after a reload", "- on the phone too\n\n  ```\n  - no point\n  ```"], ["To do", "1. Print the order\n   in large letters"], ["To do: To check", "* Open it on a phone"], ["To do", "The rest can wait for the spring."], ["To do", "- Nothing comes after this:"]]);
  for (const p of parts) assert.equal(text.slice(p.from, p.to), p.text, "each stands where it says");
  assert.equal(told(parts[2]).split("\n")[0], "To do: Keep the basket after a reload: on the phone too");
  assert.deepEqual([said(""), said("\n \n"), said("Basket")], [[], [], ["Basket"]]);
  assert.deepEqual(partsOf("# Later\n\n## Never\n\nPayments by cheque").map(told), ["Later: Never: Payments by cheque"], "every heading over a point counts, since one of them can say that it is not to be done");
});

test("what is quoted as code belongs to what stands before it, and what looks like the start of code but never ends is no code", () => {
  assert.deepEqual(said("Run this:\n\n```\nnpm test\n\nnpm start\n```\n\nThen look at the basket."), ["```\nnpm test\n\nnpm start\n```", "Then look at the basket."]);
  assert.deepEqual(partsOf("Out of scope:\n- Pay by card\n\n---\n\n```\npay()\n```").map(told), ["Out of scope: Pay by card\n\n---\n\n```\npay()\n```"], "and it stays under what that stands under");
  assert.deepEqual(said("- Say ```npm test``` first\n- Then open the basket\n\n```\n- Print the order\n- Ring the bell"), ["- Say ```npm test``` first", "- Then open the basket", "- Print the order", "- Ring the bell"]);
});

test("what stands over a list says what the list is, however it is set, since it can say that it is not to be done", () => {
  for (const over of ["Out of scope", "**Out of scope**", "*Out of scope*", "_Out of scope_:", "## Out of scope ##", "## 2. Out of scope", "Out of scope\n---", "Out of scope\n\n", "Out of scope\r"]) assert.deepEqual(partsOf(`Mend the basket.\n\n${over}\n- Pay by card\n- Pay by cheque`).map(told), ["Mend the basket.", "Out of scope: Pay by card", "Out of scope: Pay by cheque"], over);
  assert.deepEqual(partsOf("# Basket\n\n- Keep it\n\nLater\n===\n\nPay by card.\n\n---\n\nPay by cheque.").map(told), ["Basket: Keep it", "Later: Pay by card.", "Later: Pay by cheque."], "a line under a line ends the heading before, and a line by itself ends nothing");
  assert.deepEqual(partsOf("The bakers open the page at four.\n- Show the oven\n\nIt is dark then, and they wear gloves, so none of the buttons can be small or close to another one\n- Make them large").map(told), ["The bakers open the page at four.", "Show the oven", "It is dark then, and they wear gloves, so none of the buttons can be small or close to another one", "Make them large"], "a whole sentence over a list is a point of its own");
  assert.equal(without("## 1. Basket\n\n- Keep it\n- Show the price", ["Basket: Keep it"]), "## 1. Basket\n\n- Show the price");
});

test("a sentence in italics or over a line of dashes is a sentence, and a part of an item that begins with a heading of its own brings no heading as a point", () => {
  for (const line of ["*Ring the bell for each new order.*", "_Ring the bell for each new order!_", "**Ring the bell for each new order.**", "Ring the bell for each new order.\n---", "Does it ring at night?\n==="]) assert.deepEqual(partsOf(`${line}\n\nKeep the basket after a reload.`).map((p) => [p.text, p.under]), [[line.split("\n")[0], ""], ["Keep the basket after a reload.", ""]]);
  // One as short as that, or with a list right under it, says what the others are all the same, and so does one that only ends in a bracket.
  for (const line of ["*Out of scope.*", "Out of scope.\n---", "**Out of scope (gift cards etc.)**", "Out of scope (gift cards etc.)\n---", "**Not in the first version (maybe v2?)**", "**We do none of these now.**"]) assert.deepEqual([partsOf(`${line}\n\n- Pay by card`).length, partsOf(`${line}\n\n- Pay by card`)[0].text, partsOf(`${line}\n\n- Pay by card`)[0].under !== ""], [1, "- Pay by card", true], line);
  assert.deepEqual(said("Mail the receipt\nand the bill\n---\nKeep the basket.\n\n---\nPrint it out.\n- Ring it\n---\nWrap the cakes."), ["Mail the receipt\nand the bill", "Keep the basket.", "Print it out.", "- Ring it", "Wrap the cakes."], "a line of dashes is part of nothing");
  for (const own of ["# Criteria\n\n- It rings", "Criteria\n===\n- It rings"]) assert.deepEqual(partsOf(`Ring a bell.\n\n# Done when\n\n${own}`).map(told), ["Ring a bell.", "Criteria: It rings"]);
});

test("a sentence that leans on the one before stays with it, and a number, a path or a short form ends none", () => {
  assert.deepEqual(said("Read src/oven/probe.ts every 1.5 minutes, e.g. Monday at 8. It is 280 degrees at most. Show it on the wall screen! Warn the bakers, i.e. Ann and Bob. See above."),
    ["Read src/oven/probe.ts every 1.5 minutes, e.g. Monday at 8. It is 280 degrees at most.", "Show it on the wall screen!", "Warn the bakers, i.e. Ann and Bob. See above."]);
  assert.deepEqual(partsOf("Two things are wrong: (1) the price is shown without tax (2) the basket is lost. Mend both of them.").map((p) => [p.under, p.text]), [["Two things are wrong", "(1) the price is shown without tax"], ["Two things are wrong", "(2) the basket is lost."], ["Two things are wrong", "Mend both of them."]]);
  assert.deepEqual(said("It costs (2) euros and (7) cents more."), ["It costs (2) euros and (7) cents more."], "numbers that do not count up are no list");
});

test("two points are the same only with the same words in the same order, however they are set", () => {
  assert.ok(same("*Ring a bell* for each new order.", "Ring a bell for each new order") && same("_Ring a bell._", "ring a bell") && same("bob on 2027-01-03: Ring a bell", "Ring a bell") && !same("Read src/*.ts and lib/*.ts", "Read src/.ts and lib/.ts") && !same("Call _id", "Call id"));
  for (const [a, b] of [["- Show the price with tax", "* show **the price** with tax."], ["1. (a) Print the order", "Print the order"], ["- [ ] Print an order", "print order"]]) assert.ok(same(a, b), b);
  for (const [a, b] of [["Warn over 280 degrees", "Warn over 300 degrees"], ["Sign in first", "Sign out first"], ["Never mail it", "Mail it"], ["Ann tells Bob", "Bob tells Ann"], ["- [x] Print the order", "Print the order"], ["Read table A", "Read table"]]) assert.ok(!same(a, b), b);
  assert.notEqual(core({ text: "Payments", under: "Out of scope" }), core({ text: "Payments", under: "To do" }));
});

test("what came into an item and what was left out is written in plain words, is read from there again, and goes when it is taken out", () => {
  const own = "# Basket\n\n- Show the price with tax\n- Add a field for a voucher code\n  on the first page\n\n## Later\n\n- Send a receipt by mail";
  const words = takenWords('bd-2, "The order page"', "2027-01-10", { came: ["To do: Print the order\n\n  - in large letters", "No longer asked for in this item, on purpose:"], left: ["Mark an order as picked up"], dropped: ["Basket: Add a field for a voucher code\n  on the first page", "Basket: Later: Send a receipt by mail"] });
  assert.equal(words.length, 1);
  const now = withTakenIn(own, comments(["Ann: fine", ...words]));
  assert.match(now, /^# Basket\n\n- Show the price with tax\n\nCombined in from bd-2, "The order page", on 2027-01-10\. What both ask for stands here once/, "and no heading stays over nothing");
  assert.deepEqual(asksOf(own, comments(words)).map((p) => told(p).replace(/\s+/g, " ")), ["Basket: Show the price with tax", "To do: Print the order - in large letters", "No longer asked for in this item, on purpose:"], "what was left out is not asked for, and a point that reads like a line of Hamlet's own is still a point");
  assert.deepEqual([takesIn(comments(words), "bd-2"), takesIn(comments(words), "bd-22"), takesIn(comments([`Ann: ${words[0]}`]), "bd-2"), lessOf(comments(["Ann: fine", ...words]), ["bd-2"]).length], [true, false, false, 1]);
  const back = comments([...words, outWords('bd-2, "The order page"', "It is an item of its own again.")]);
  assert.deepEqual([withTakenIn(own, back), takesIn(back, "bd-2")], [own, false], "and what was dropped is asked for again");
  assert.match(takenWords("bd-2", "2027-01-10", NONE)[0], /It adds nothing to this item\.$/);
  assert.deepEqual([...words, back.at(-1)!.text, 'Combined into bd-1 "Basket" by the owner: both', "Combined in from the two lists that Ann wrote"].map(ours), [true, true, true, false], "somebody can begin a comment with the same words");
});

test("an item that was combined before there were points holds all of the other's words, and something written between the lines is not lost", () => {
  const old = 'Combined in from bd-3, "Old", on 2026-12-31. What it asks for is part of this item now:\n\nPrint the order for the kitchen.\n\nIts comments:\n- 2026-12-30, ann: In large letters';
  assert.deepEqual(asksOf("Show the price.", comments([old])).map(told), ["Show the price.", "Print the order for the kitchen.", "Its comments: 2026-12-30, ann: In large letters"]);
  const [words] = takenWords('bd-2, "Orders"', "2027-01-10", { came: ["Print the order"], left: [], dropped: [] });
  assert.deepEqual(asksOf("Show the price.", comments([`${words}\nAnn adds: ring the bell too`])).map(told).sort(), ["Ann adds: ring the bell too", "Print the order", "Show the price."]);
});

test("words too long for one comment go into more of them, each of which says what it is", () => {
  const came = Array.from({ length: 40 }, (_, i) => `Bake bread number ${i} ${"and another one ".repeat(70)}`.trim()), words = takenWords('bd-2, "Breads"', "2027-01-10", { came, left: ["Bake nothing at all"], dropped: [] });
  assert.ok(words.length > 1 && words.every((w) => w.length <= 30_000 && ours(w)), `${words.map((w) => w.length)}`);
  assert.deepEqual(asksOf("", comments(words)).map(told), came);
});

test("what stands there already is not written again, and what was picked anew takes the place of what never got through", () => {
  const first = takenWords('bd-2, "Orders"', "2027-01-10", { came: ["Print the order"], left: [], dropped: [] }), later = takenWords('bd-2, "Orders"', "2027-01-11", { came: ["Print the order"], left: [], dropped: [] }), other = takenWords('bd-2, "Orders"', "2027-01-11", { came: ["Ring the bell"], left: [], dropped: [] });
  assert.deepEqual([toWrite([], "bd-2", first), toWrite(comments(first), "bd-2", first), toWrite(comments(first), "bd-2", later)], [first, [], []], "the day makes no other words of it");
  const anew = toWrite(comments(first), "bd-2", other);
  assert.deepEqual([anew.length, asksOf("", comments([...first, ...anew])).map(told)], [2, ["Ring the bell"]]);
});

test("a point is taken out with its line, however it is broken, and every other word stays", () => {
  assert.equal(without("- One thing\n- Another\n  thing here\n- A third", ["Another thing here"]), "- One thing\n- A third");
  assert.equal(without("Read the probe every minute. Show it on the wall screen. Warn the bakers.", ["Show it on the wall screen."]), "Read the probe every minute. Warn the bakers.");
  assert.equal(without("1. (a) Print the order\n2. Keep it", [bare("1. (a) Print the order")]), "2. Keep it", "also one that begins with two signs of a list");
  assert.equal(without("## To do\n\n- Print it\n\n## Later\n\n- Print it", ["Later: Print it"]), "## To do\n\n- Print it", "only the one under that heading");
  const text = "Nothing  is\n\n\n\nchanged here";
  assert.equal(without(text, ["Something else"]), text);
});

test("a point too long for one comment is cut, and a text of nothing but signs holds nothing up", () => {
  const long = `The log says:\n${"the oven was opened and closed again ".repeat(2000)}`, words = takenWords('bd-2, "Oven"', "2027-01-10", { came: [long, "Close the oven"], left: [], dropped: [] });
  assert.ok(words.length > 1 && words.every((w) => w.length <= 30_000), `${words.map((w) => w.length)}`);
  const plain = (text: string): string => text.replace(/\s+/g, " ").trim();
  assert.equal(plain(asksOf("", comments(words)).map(told).join(" ")), plain(`${long} Close the oven`), "and no word of it is lost");
  const since = performance.now();
  for (const sign of [".", "#", "*", "- ", " ", "\n", "Out of scope\n"]) core({ text: `a${sign.repeat(60_000)}b`, under: "" }), asksOf(`- a\n\n${sign.repeat(60_000)}b\n\n- c`);
  assert.ok(performance.now() - since < 3000, `${Math.round(performance.now() - since)} ms`);
});
