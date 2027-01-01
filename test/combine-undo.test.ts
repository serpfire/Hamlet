// What an item asks for after some of those that went into it were taken out again: all that the others still in it ask for, and nothing that was left out on purpose since.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Refused } from "../src/engine.ts";
import { asksOf, told } from "../src/parts.ts";
import { bakery, type Given } from "./alike-rig.ts";

const PRICE = "Show the price with tax", RECEIPT = "Send a receipt by mail", KITCHEN = "Print the order for the kitchen", RELOAD = "Keep the basket after a reload", BELL = "Ring a bell for each new order";
const ITEMS: readonly Given[] = [{ id: "bd-1", title: "The till page", description: `- ${PRICE}` }, { id: "bd-2", title: "The receipt mail", description: `- ${RECEIPT}\n- ${KITCHEN}` }, { id: "bd-3", title: "The receipt again", description: `- ${RECEIPT}\n- ${RELOAD}` }, { id: "bd-4", title: "The bell", description: `- ${BELL}` }];
const as = (id: string, more: Partial<Given>): readonly Given[] => ITEMS.map((i) => (i.id === id ? { ...i, ...more } : i));

/** The bakery with these items, what the first asks for now, and a press that takes another into it with all but these ticked. Jev is away, or gives this to every thing that is no more than a title. */
function kitchen(items: readonly Given[], jev?: number) {
  const h = bakery(items, jev === undefined ? {} : { says: (p) => (items.some((i) => i.title === p) ? 0.9 : jev) });
  const asks = async (): Promise<string[]> => asksOf((await h.sources.toCombine("bd-1")).own!, h.beads.get("bd-1")!.comments as never).map(told);
  const put = async (items: readonly string[], ...out: readonly string[]): Promise<void> => {
    const { points, print } = await h.points.of(["bd-1", ...items]), open = points.filter((p) => p.twin === null);
    for (const o of out) assert.ok(open.some((p) => p.text === o), `"${o}" can be left out`);
    await h.call("combine_items", { keep: "bd-1", items, take: open.filter((p) => !out.includes(p.text)).map((p) => p.id), print }, "owner");
  };
  return { ...h, asks, put, out: (item: string): Promise<string> => h.call("split_item", { item, why: "other work" }, "owner") };
}

for (const jev of [undefined, 0.1]) test(`what was left out before an item came in takes nothing from it, and what was left out with one that is taken out again comes back, ${jev ? "as Jev sees it" : "without Jev"}`, async () => {
  const h = kitchen(as("bd-1", { description: `- ${PRICE}\n- ${RECEIPT}` }), jev);
  await h.put(["bd-4"], RECEIPT), await h.put(["bd-2"]), await h.put(["bd-3"]);
  assert.match(h.beads.get("bd-3")!.close_reason!, /All that it asks for stands there now\./);
  await h.out("bd-2"), assert.deepEqual(await h.asks(), [PRICE, BELL, RELOAD, RECEIPT], "bd-3 still asks for the receipt");
  const k = kitchen(ITEMS, jev);
  await k.put(["bd-2"]), await k.put(["bd-3"]), await k.put(["bd-4"], RECEIPT);
  assert.doesNotMatch(await k.out("bd-2"), /still leaves out/), assert.deepEqual(await k.asks(), [PRICE, RELOAD, BELL], "it was left out after bd-3 had come");
  assert.doesNotMatch(await k.out("bd-4"), /still leaves out/), assert.deepEqual(await k.asks(), [PRICE, RELOAD, RECEIPT]);
});

for (const jev of [undefined, 0.1]) test(`what somebody said under an item counts by its words, and who said it goes to nobody, ${jev ? "as Jev sees it" : "without Jev"}`, async () => {
  const items = as("bd-3", { description: `- ${RELOAD}`, comments: [{ created_at: "2027-01-03", author: "bob", text: RECEIPT }] }), h = kitchen(items, jev);
  await h.put(["bd-2"]), await h.put(["bd-3"]), await h.out("bd-2");
  assert.deepEqual(await h.asks(), [PRICE, RELOAD, `bob on 2027-01-03: ${RECEIPT}`]);
  assert.doesNotMatch(JSON.stringify(h.questions), /bob/);
  // Where the one that stays asks for it itself, it is not there twice, and where it is, one tick is for both.
  const own = kitchen([{ ...ITEMS[0], description: `- ${PRICE}\n- ${RECEIPT}` }, ...items.slice(1)], jev);
  await own.put(["bd-2"]), await own.put(["bd-3"]), await own.out("bd-2"), assert.deepEqual(await own.asks(), [PRICE, RECEIPT, RELOAD]);
  await h.sources.tell("bd-1", "Also seen by Ann."), (h.beads.get("bd-1")!.description += `\n- ${RECEIPT}`), assert.equal((await h.asks()).length, 4);
  await h.put(["bd-4"], RECEIPT), assert.deepEqual(await h.asks(), [PRICE, RELOAD, BELL]);
});

test("a very long thing that was left out on purpose is gone, and is named by how it begins", async () => {
  const log = `Look at this log\n  \`\`\`\n${Array.from({ length: 900 }, (_, i) => `  line ${i}, the oven said something odd`).join("\n")}\n  \`\`\``, h = kitchen([{ ...ITEMS[0], description: `- ${PRICE}\n- ${log}` }, ...ITEMS.slice(1)]), { points, print } = await h.points.of(["bd-1", "bd-4"]);
  await h.call("combine_items", { keep: "bd-1", items: ["bd-4"], take: points.filter((p) => p.text.length < 1000).map((p) => p.id), print }, "owner");
  assert.deepEqual(await h.asks(), [PRICE, BELL]);
  const words = h.beads.get("bd-1")!.comments.map((c) => c.text);
  assert.ok(words.length === 1 && words[0].length < 2000), assert.match(words[0], /on purpose:\n\n- Look at this log\n[^]* … \(\d+ letters in all, [0-9a-f]{16}\)$/);
  await h.out("bd-4"), assert.equal((await h.asks()).length, 2);
});

test("one that is open while another still holds its words goes into no third one until it is out, unless that other one is done", async () => {
  const h = kitchen(ITEMS);
  await h.put(["bd-2"]), h.breaks.add("comments add"), await assert.rejects(h.out("bd-2")), h.breaks.clear();
  assert.equal(h.beads.get("bd-2")!.status, "open");
  for (const [keep, item] of [["bd-4", "bd-2"], ["bd-2", "bd-4"], ["bd-4", "bd-1"]]) await assert.rejects(h.call("combine_items", { keep, items: [item] }, "owner"), (e: Error) => e instanceof Refused && /bd-2 is open, and what it asks for still stands in bd-1\. Combine it into bd-1, or take it out again with Undo/.test(e.message));
  await h.out("bd-2"), assert.deepEqual(await h.asks(), [PRICE]);
  await h.call("combine_items", { keep: "bd-4", items: ["bd-2"] }, "owner"), assert.equal(h.beads.get("bd-2")!.status, "closed");
  // Its work was done with that of the other, and somebody opened it anew by hand, since the fault is back.
  const k = kitchen(ITEMS);
  await k.put(["bd-2"]), (k.beads.get("bd-1")!.status = "closed"), (k.beads.get("bd-2")!.status = "open"), await k.call("combine_items", { keep: "bd-2", items: ["bd-4"] }, "owner"), assert.equal(k.beads.get("bd-4")!.status, "closed");
});

test("what was left out since a press stopped half way is asked for again when that press goes on with it ticked", async () => {
  const h = kitchen(ITEMS);
  h.breaks.add("close"), await assert.rejects(h.put(["bd-2"])), h.breaks.clear();
  await h.put(["bd-3"]), await h.put(["bd-4"], RECEIPT), assert.ok(!(await h.asks()).includes(RECEIPT));
  await h.put(["bd-2"]), assert.deepEqual((await h.asks()).toSorted(), [PRICE, RELOAD, BELL, RECEIPT, KITCHEN].toSorted());
});

test("something very long keeps nothing else from being read, and is left out whoever said it", async () => {
  const log = `The till wrote this\n${Array.from({ length: 900 }, (_, i) => `line ${i} the oven said something odd`).join("\n")}`, by = (author: string) => [{ created_at: "2027-01-03", author, text: log.slice(0, 15_000) }];
  const h = kitchen([ITEMS[0], { ...ITEMS[1], comments: by("bob") }, { ...ITEMS[2], comments: by("ann") }, ITEMS[3]]);
  await h.put(["bd-2"]), await h.put(["bd-3"]), await h.put(["bd-4"], log.slice(0, 15_000)), await h.out("bd-2"), assert.deepEqual(await h.asks(), [PRICE, RELOAD, BELL, RECEIPT]);
  // Jev says yes to what it can read. What was left out with bd-4 comes back with it, though bd-4 begins with more than Jev reads.
  const k = bakery([ITEMS[0], { ...ITEMS[1], description: `- *${RECEIPT}* to all` }, ITEMS[2], { ...ITEMS[3], description: `- ${log.slice(0, 19_000)}\n- ${BELL}` }], {}), same = /receipt/i;
  k.points["jev"] = async ({ state, questions }) => Object.fromEntries(Object.entries(questions).map(([name, q]) => { const [, from, point] = /one point of (first|second): "([^]*?)"\. Does/.exec(q.instructions)!, other = (state as any)[from === "first" ? "second" : "first"]; return [name, same.test(point) && same.test(other.text) ? 0.9 : 0.1]; }));
  const put = async (item: string, out: RegExp | null = null): Promise<void> => { const { points, print } = await k.points.of(["bd-1", item]); await k.call("combine_items", { keep: "bd-1", items: [item], take: points.filter((p) => p.twin === null && !out?.test(p.text)).map((p) => p.id), print }, "owner"); };
  await put("bd-2"), await put("bd-3"), await put("bd-4", same), await k.call("split_item", { item: "bd-2", why: "x" }, "owner"), await k.call("split_item", { item: "bd-4", why: "x" }, "owner");
  assert.deepEqual(asksOf((await k.sources.toCombine("bd-1")).own!, k.beads.get("bd-1")!.comments as never).map(told).filter((p) => same.test(p)), [RECEIPT]);
});

test("a builder is not told to leave something and to do it, when only who asks for it has changed", async () => {
  const h = kitchen(as("bd-3", { description: `- ${RELOAD}`, comments: [{ created_at: "2027-01-03", author: "bob", text: RECEIPT }] }));
  h.engine.createSwarm("s", "g", [h.task("a", "bd-1")]), await h.put(["bd-2"]), await h.put(["bd-3"]);
  await h.out("bd-2");
  const { body } = h.store.one("select body from messages where recipient = 's/a' order by id desc limit 1")!;
  assert.match(body, /This is no part of it any more[^]*Print the order for the kitchen/), assert.doesNotMatch(body, /receipt by mail|It asks for this again/);
});

test("whatever goes in and out, in whatever order and with whatever ticks, nothing is lost and nothing comes back", async () => {
  const ALL = [PRICE, RECEIPT, KITCHEN, RELOAD, BELL, "Mark an order as picked up", "Warn when a cake is sold out"];
  let seed = 7, steps = 0;
  const dice = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n)), some = (): string[] => ALL.filter(() => dice(3) === 0), list = (all: readonly string[]): string => all.map((p) => `- ${p}`).join("\n");
  for (let round = 0; round < 40; round += 1) {
    const items = ["bd-1", "bd-2", "bd-3", "bd-4", "bd-5"].map((id): Given => ({ id, title: `The page of ${id}`, description: list(some()) || `- ${ALL[dice(7)]}`, comments: dice(3) ? [] : [{ created_at: "2027-01-03", author: "bob", text: ALL[dice(7)] }] })), h = kitchen(items, [undefined, 0.1][dice(2)]), log: string[] = [];
    const plain = (all: readonly string[]): string[] => [...new Set(all.map((p) => p.replace(/^bob on \S+: /, "")))].filter((p) => ALL.includes(p)).toSorted(), own = plain(await h.asks());
    /** Those that are in it in their order, each with what was ticked of it or stood there, and what was left out of the whole when it came. */
    const within: { id: string; has: readonly string[]; less: readonly string[] }[] = [];
    for (let step = 0; step < 8; step += 1, steps += 1) {
      const free = items.slice(1).map((i) => i.id).filter((id) => !within.some((w) => w.id === id)), id = free[dice(free.length)];
      if (id && (within.length === 0 || dice(5) < 3)) {
        const { points } = await h.points.of(["bd-1", id]), open = points.filter((p) => p.twin === null), out = open.filter(() => dice(4) === 0), left = (item: string): string[] => plain(out.filter((p) => p.item === item).map((p) => p.text));
        if (out.length === open.length) continue;
        await h.put([id], ...out.map((p) => p.text)), within.push({ id, has: plain(points.filter((p) => p.item === id).map((p) => p.text)).filter((p) => !left(id).includes(p)), less: left("bd-1") }), log.push(`${id} in, without ${out.map((p) => p.text)}`);
      } else if (within.length > 0) { const [gone] = within.splice(dice(within.length), 1); await h.out(gone.id), log.push(`${gone.id} out`); }
      const wanted = [{ has: own }, ...within].flatMap(({ has }, i) => has.filter((p) => !within.slice(i).some((w) => w.less.includes(p))));
      assert.deepEqual(plain(await h.asks()), plain(wanted), `${JSON.stringify(items, null, 1)}\n${log.join("\n")}`);
    }
  }
  assert.ok(steps > 250);
});
