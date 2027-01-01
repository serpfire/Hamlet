// Items combined and taken out again in any order, also when it stops half way and is taken out from there: nothing that was asked for is lost, nothing that was left out comes back, and in the end all is as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksOf, core } from "../src/parts.ts";
import { bakery } from "./alike-rig.ts";

const WHAT = ["Show the price with tax", "Print the order for the kitchen", "Ring a bell for each new order", "Keep the basket after a reload", "Send a receipt by mail", "Mark an order as picked up", "Warn when a cake is sold out", "Turn the bell off at night\n  and on holidays", "Count the cakes:\n  - the big ones\n  - the small ones"], ROUNDS = 60;
/** The same numbers each time, so that what fails fails again. */
const dice = (seed: number) => (n: number): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * n); };
const plain = (text: string): string => core({ text, under: "" });

test("whatever the order, each thing that was asked for and not left out is asked for, and after all are taken out the item is as it was", async () => {
  const r = dice(7), pick = <T>(all: readonly T[]): T => all[r(all.length)], line = (): string => pick(WHAT).split("\n")[0], stopped = { half: 0, back: 0 };
  const body = (): string => Array.from({ length: 1 + r(4) }, () => pick([() => Array.from({ length: 1 + r(3) }, () => `- ${pick(WHAT)}`).join("\n"), () => pick(["## To do", "## 1. Out of scope", "Out of scope\n---", "*Later on*", `Out of scope\n\n- ${pick(WHAT)}`]), () => `${line()}. ${line()}.`])()).join("\n\n");
  for (let round = 0; round < ROUNDS; round += 1) {
    const ids = ["bd-1", "bd-2", "bd-3", "bd-4"], given = ids.map((id) => ({ id, title: `${line()} ${id}`, description: body(), ...(r(3) === 0 ? { acceptance_criteria: body() } : {}), comments: r(4) === 0 ? [{ created_at: "2027-01-03", author: "bob", text: pick(WHAT) }] : [] }));
    const h = bakery(structuredClone(given), r(2) === 0 ? { says: (p) => (p.length % 3 === 0 ? 0.9 : 0.1) } : {}), keep = h.beads.get("bd-1")!, asks = (): ReadonlySet<string> => new Set(asksOf(own, keep.comments as never).map(core)), own = (await h.sources.toCombine("bd-1")).own!, first = asks(), source = h.sources.all.get("bead") as any, real = source.combine;
    const put = async (group: readonly string[]): Promise<void> => {
      const shares = await h.points.of(group), before = shares.points.filter((p) => p.item === "bd-1" && !p.title).map(core), take = r(3) === 0 ? undefined : shares.points.filter((p) => p.twin === null && r(3) > 0).map((p) => p.id), { came, dropped } = await h.points.settle(shares, take), gone = new Set(dropped.map(core));
      // Nobody can leave out all of it.
      if (!(await h.call("combine_items", { keep: "bd-1", items: group.slice(1), ...(take ? { take, print: shares.print } : {}) }, "owner").then(() => true, (error) => { if (/would ask for nothing/.test(String(error.reasons ?? error))) return false; throw error; }))) return;
      const now = asks();
      for (const c of before) assert.equal(now.has(c), !gone.has(c), `round ${round}: ${c}`);
      for (const p of came) assert.ok(now.has(plain(p.under ? `${p.under}: ${p.text}` : p.text)), `round ${round}: ${p.text} did not come`);
    };
    for (const some of r(2) === 0 ? [["bd-3", "bd-2"], ["bd-4"]] : [["bd-2"], ["bd-4", "bd-3"]]) {
      if (r(3) === 0) {
        // It stops somewhere, with or without the words written already, and is asked for again.
        let after = r(2);
        source.combine = async (...a: any[]) => { if (after-- > 0) return real.apply(source, a); if (r(2) === 0) await source.note(a[0], a[2].words[0]); throw new Error("the line is dead"); };
        await put(["bd-1", ...some]).catch((error) => { if (!/the line is dead/.test(String(error.reasons ?? error))) throw error; stopped.half += 1; }), (source.combine = real);
        // Or the owner takes back what got only half way.
        const half = h.combine.lately().find((c) => c.half);
        if (half && r(3) === 0) await h.call("split_item", { item: half.id, why: "It is another thing" }, "owner"), (stopped.back += 1);
      }
      const left = some.filter((id) => h.beads.get(id)!.status === "open");
      if (left.length > 0) await put(["bd-1", ...left]);
    }
    for (const id of ids.slice(1).sort(() => r(3) - 1)) if (h.beads.get(id)!.status === "closed") await h.call("split_item", { item: id, why: "It is another thing" }, "owner");
    assert.deepEqual([(await h.call("read_items", { ids: "bd-1" }))[0].text, asks()], [own, first], `round ${round}: all is as before`);
  }
  assert.ok(stopped.half > 5 && stopped.back > 2, JSON.stringify(stopped));
});
