// In a long list only what changed is held beside the rest. What comes out is the same as when all of it is done anew.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Alike, NEAR, Reader, type Code, type Thing } from "../src/alike.ts";
import type { Numbers } from "../src/meaning.ts";
import { everyTwo, MEANT, pair, pairsIn, type Every } from "../src/pairs.ts";

/** The same numbers every time, between 0 and 1. */
const dice = (seed: number) => (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const SHOPS = ["bread", "cakes", "bills", "oven", "stock", "van", "till", "shelf"];

/** A tracker of so many items about eight shops. Every third says nearly what one before it says, and what each means lies near the middle of its shop. */
function town(size: number) {
  const roll = dice(7), middle = SHOPS.map((_, s) => Array.from({ length: 12 }, (_, i) => (i === s ? 2 : roll() - 0.5))), files = SHOPS.flatMap((s) => [0, 1, 2].map((i) => `src/${s}/part${i}.ts`));
  let made = 0;
  const means = new Map<Thing, Numbers>(), about = (shop: number): Numbers => { const n = middle[shop].map((x) => x + (roll() - 0.5) * 2.4), long = Math.hypot(...n); return Float32Array.from(n, (x) => x / long); };
  const item = (id: string, like?: Thing): Thing => {
    const shop = like ? SHOPS.findIndex((s) => like.text.includes(`src/${s}/`)) : Math.floor(roll() * SHOPS.length), words = like ? like.text.split(" ").filter(() => roll() > 0.15) : Array.from({ length: 14 }, () => `${SHOPS[shop]}${Math.floor(roll() * 40)}`);
    const t = { id, title: like ? `${like.title} again` : `Mend ${SHOPS[shop]} ${Math.floor(roll() * 60)}`, text: `${words.join(" ")} src/${SHOPS[shop]}/part${Math.floor(roll() * 3)}.ts`, parent: roll() < 0.1 ? "bd-up" : null };
    return means.set(t, about(Math.max(0, shop))), t;
  };
  const list: Thing[] = [];
  while (list.length < size) list.push(item(`bd-${made++}`, made % 3 === 0 ? list[Math.floor(roll() * list.length)] : undefined));
  return { list, files, means, item, next: () => `bd-${made++}` };
}
const said = (every: Every): Map<string, string> => new Map(pairsIn(every).map((p) => [pair(p.a.id, p.b.id), [p.score.toFixed(9), p.close?.toFixed(6), !!p.meant, p.files, p.calls].join("|")]));

test("what is kept up after each change says the same as what is done anew", async () => {
  const { list, files, means, item, next } = town(500), reader = new Reader(), touched = new Map<string, readonly string[]>();
  let all = list, code = { files, touched };
  const made = async () => { const alike = await Alike.of(all, code, reader); return [alike, all.map((t) => means.get(t)!)] as const; };
  let kept = await everyTwo(...(await made()), null, 10);
  assert.equal(kept.moved, 0);
  const changes = [
    () => (all = all.filter((_, i) => i !== 40)),
    () => (all = [...all, item(next(), all[12])]),
    () => (all = all.map((t, i) => { if (i !== 77) return t; const now = { ...t, text: `${t.text} ${all[3].text}` }; means.set(now, means.get(all[3])!); return now; })),
    // The same words, and it is known now what they mean to somebody else.
    () => void means.set(all[90], means.get(all[5])!),
    // A task has changed a file for it, so it is at work there too.
    () => (code = { files, touched: new Map([[all[8].id, ["src/van/part1.ts"]]]) }),
    () => (all = [all[all.length - 1], ...all.slice(0, -1)]),
    () => (all = [...all.filter((_, i) => i !== 100), item(next(), all[100])]),
  ];
  for (const [n, change] of changes.entries()) {
    change();
    const [alike, of] = await made();
    kept = await everyTwo(alike, of, kept, 10);
    const now = said(kept), anew = said(await everyTwo(alike, of)), differ = [...new Set([...now.keys(), ...anew.keys()])].filter((k) => now.get(k) !== anew.get(k));
    assert.ok(anew.size > 300 && [...anew.values()].some((v) => v.includes("|true|")), `${anew.size} pairs are enough to tell`);
    // What a word counts for moves a little with each change, so a pair at the very limit that has only its words may come later than it would.
    assert.deepEqual(differ.filter((k) => now.has(k) || anew.get(k)!.includes("|true|") || +anew.get(k)!.split("|")[0] > NEAR + 0.015), [], `change ${n + 1}`);
  }
  assert.ok(kept.moved > 0 && kept.moved <= 10, `only what changed was held beside the rest, ${kept.moved} in all`);
});

const REST = Array.from({ length: 200 }, (_, i): Thing => ({ id: `bd-r${i}`, title: `Other ${i}`, text: `thing${i} place${i % 90} reason${i % 70}` }));
/** Some items among two hundred others, and the pairs among them after each step, kept up and done anew. */
async function steps(all: readonly (readonly Thing[])[], means: (t: Thing) => Numbers | null, code: Code | ((step: number) => Code) = {}): Promise<[kept: string[], anew: string[]][]> {
  const reader = new Reader(), out: [string[], string[]][] = [];
  let every: Every | null = null;
  for (const [n, some] of all.entries()) {
    const list = [...some, ...REST], alike = await Alike.of(list, typeof code === "function" ? code(n) : code, reader), of = list.map(means), told = (e: Every): string[] => pairsIn(e).map((p) => [pair(p.a.id, p.b.id), p.files.toSorted(), p.calls, p.meant ? "meant" : ""].filter((x) => x.length > 0).join(" ")).filter((l) => !l.includes("bd-r")).sort();
    every = await everyTwo(alike, of, every, 10), out.push([told(every), told(await everyTwo(alike, of))]);
  }
  return out;
}

test("two that are no longer alike enough in words are still found when they mean the same, and the other way round", async () => {
  const a: Thing = { id: "bd-a", title: "Zebra", text: "zebra lion tiger one two" }, b: Thing = { id: "bd-b", title: "Apple", text: "zebra lion tiger red blue" }, row = (...n: number[]): Numbers => Float32Array.from(n), means = (t: Thing): Numbers => (t === a || t === b ? row(1, 0) : row(0, 1));
  // The more hold the words that both have, the less they count.
  const more = ["far", "near by", "up on top"].map((how, i): Thing => ({ id: `bd-c${i}`, title: `Tall${i}`, text: `zebra ${how} lion tiger` })), score = (...some: Thing[]): number => new Alike([a, b, ...some, ...REST]).between(a, b);
  assert.ok(score() > NEAR && score(...more) < NEAR, `${score()} ${score(...more)}`);
  const found = await steps([[a, b], [a, b, ...more], [a, b]], means), of = (told: readonly string[]): string[] => told.filter((l) => l.startsWith("bd-a bd-b"));
  assert.deepEqual(found.map(([kept]) => of(kept)), [["bd-a bd-b"], ["bd-a bd-b meant"], ["bd-a bd-b"]]);
  assert.deepEqual(found.map(([kept]) => of(kept)), found.map(([, anew]) => of(anew)));
});

test("one item more or less in a file changes what its others have in common, and so does one more or less with the same lines", async () => {
  const at = (i: number): Thing => ({ id: `bd-f${i}`, title: `Mend kind${i}`, text: `way${i} goal${i} in src/oven/probe.ts` }), twelve = Array.from({ length: 12 }, (_, i) => at(i)), files = ["src/oven/probe.ts"];
  const crowd = await steps([twelve, [...twelve, at(12)], twelve], () => null, { files });
  for (const [kept, anew] of crowd) assert.deepEqual(kept, anew);
  assert.deepEqual(crowd.map(([kept]) => kept.length), [66, 0, 66], "so many name the file that it says nothing");
  const form = ["Who wants it: bakers", "How soon: this week", "How big: small"].join("\n"), by = (i: number): Thing => ({ id: `bd-g${i}`, title: `Kind${i} way${i}`, text: form });
  const lines = await steps([[by(1), by(2), by(3)], [by(1), by(2)], [by(1), by(2), by(4)]], () => null);
  for (const [kept, anew] of lines) assert.deepEqual(kept, anew);
  assert.deepEqual(lines.map(([kept]) => kept.length), [0, 1, 0], "what three repeat was put there by a form");
});

test("a function that moved to another file is named in the new one, also by two that name both files", async () => {
  const two: Thing[] = [{ id: "bd-a", title: "Move it", text: "Take `readPages()` out of src/basket/store.ts and into src/oven/probe.ts" }, { id: "bd-b", title: "Wrong place", text: "`readPages()` belongs in src/oven/probe.ts, not in src/basket/store.ts" }], files = ["src/basket/store.ts", "src/oven/probe.ts"];
  const [before, after] = await steps([two, two], () => null, (n) => ({ files, defines: new Map([["readPages", files[n]]]) }));
  assert.deepEqual([before[0].map((l) => l.split(" ").at(-1)), after[0].map((l) => l.split(" ").at(-1))], [[files[0]], [files[1]]]);
  assert.deepEqual(after[0], after[1]);
});

test("two that stay as they are are found once others have made what they share count for more", async () => {
  const text = "Put warm bread on the long wooden shelf by noon", a: Thing = { id: "bd-a", title: "Zebra", text: "warm bread long wooden shelf noon one two" }, b: Thing = { id: "bd-b", title: "Apple", text: "warm bread long wooden shelf noon red blue" };
  const held = Array.from({ length: 3 }, (_, i): Thing => ({ id: `bd-h${i}`, title: `Tall${i}`, text: `way${i} goal${i}\n${text}` })), one: Thing = { id: "bd-h9", title: "Tall9", text: "another way" };
  const score = (...some: Thing[]): number => new Alike([a, b, ...some, ...REST]).between(a, b);
  assert.ok(score(...held.slice(0, 2)) < NEAR && score(one) > NEAR + 0.015, `${score(...held.slice(0, 2))} ${score(one)}`);
  const found = await steps([[a, b, ...held.slice(0, 2)], [a, b, one]], () => null);
  assert.deepEqual(found.map(([kept]) => kept.filter((l) => l.startsWith("bd-a"))), [[], ["bd-a bd-b"]]);
});

test("all of it is done anew once much has changed, or when the list is short", async () => {
  const { list, files, means, item, next } = town(300), of = (all: readonly Thing[]) => all.map((t) => means.get(t)!), made = (all: readonly Thing[]) => Alike.of(all, { files }), first = await everyTwo(await made(list), of(list), null, 10);
  const some = [...list, item(next())], many = [...list, ...Array.from({ length: 8 }, () => item(next()))];
  assert.equal((await everyTwo(await made(some), of(some), first, 10)).moved, 1);
  assert.equal((await everyTwo(await made(many), of(many), first, 10)).moved, 0, "more than two of a hundred changed");
  assert.equal((await everyTwo(await made(some), of(some), first)).moved, 0, "a few hundred are gone through in no time");
});

test("two that come near in meaning alone are told once, whichever of them has the other among its nearest, and parts of one epic are not", async () => {
  const row = (...n: number[]): Numbers => { const long = Math.hypot(...n); return Float32Array.from(n, (x) => x / long); }, thing = (id: string, words: string, parent: string | null = null): Thing => ({ id, title: words, text: words, parent });
  const all = [thing("bd-a", "apples pears"), thing("bd-b", "screws nails"), thing("bd-c", "rivers lakes"), thing("bd-d", "clouds rain", "bd-up"), thing("bd-e", "music dance", "bd-up")], of = [row(1, 0.1), row(1, 0.2), null, row(0.1, 1), row(0.2, 1)];
  const found = pairsIn(await everyTwo(new Alike(all), of));
  assert.deepEqual(found.map((p) => [pair(p.a.id, p.b.id), p.meant, p.score < NEAR, p.close! > MEANT]), [["bd-a bd-b", true, true, true]]);
});
