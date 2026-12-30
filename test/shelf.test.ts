// A tracker item leaves the work without being done only on an answer of the owner's that a second reader agrees covers it, and it comes back whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Refused } from "../src/engine.ts";
import { switchPower } from "../src/powers.ts";
import { Shelf } from "../src/shelf.ts";
import { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const WHY = "the card asked about exactly this item, by its name", NOW = Date.parse("2026-12-29T12:00:00Z");

/** A tracker of two items, one inside the other, behind a stand-in for its command. */
function shelf(ok = true, during = (): void => {}) {
  const LATER = { text: "", to: 1 }, at = { now: NOW, wrote: false }, store = new Store(":memory:", () => at.now), ran: string[][] = [], asked: string[] = [];
  const beads: Record<string, any> = { "bd-1": { id: "bd-1", title: "Gift wrapping", description: "Offer gift wrapping", status: "open" }, "bd-2": { id: "bd-2", title: "Epic", status: "open", dependents: [{ id: "bd-1", dependency_type: "parent-child", status: "open" }] } };
  const exec = async (_: string, args: readonly string[]): Promise<string> => {
    if (args[0] === "show") return JSON.stringify(args.slice(1).map((id) => beads[id]).filter(Boolean));
    ran.push([...args]);
    const to = ({ close: "closed", defer: "deferred", reopen: "open", undefer: "open" } as Record<string, string>)[args[0]];
    if (to) beads[args[1]].status = to;
    return "";
  };
  const told: string[] = [], engine = { store, rules: { turnMs: 1000 }, toLead: (d: { text: string }) => void told.push(d.text) } as any, sources = new Sources(engine, {} as any, { project: { sources: ["bead"], repo: "." } } as any, exec);
  const rulings = { yesFor: (words: string, card: string) => { if (words + card === "") throw new Refused(["give either words or card"]); return { seq: 1, at: Date.parse("2026-12-24T20:00:00Z"), words: "We can do without it", before: "Do we need it?", ...(card ? { card } : {}) }; }, sameYes: (_: object, later: object) => { assert.equal(later, LATER, "by what this very reader was shown"); if (at.wrote) throw new Refused(["The owner has written something"]); }, since: () => LATER };
  const reviews = { judgeText: async (_: string, prompt: string) => (asked.push(prompt), during(), { ok, why: "it is about something else" }) };
  const put = (more: object = {}, by = "orchestrator") => it.put({ item: "bd-1", how: "close", words: "", card: "shop/wrap?1", why: WHY, ...more }, by), it = new Shelf(engine, sources, rulings, reviews);
  return { at, store, told, ran, asked, beads, it, put };
}
const says = (words: RegExp) => (error: Error) => error instanceof Refused && words.test(error.message);

test("an item the owner decided against is closed with the owner's answer and its date, the owner is told, and it can be taken back", async () => {
  const s = shelf();
  await s.put();
  assert.equal(s.beads["bd-1"].status, "closed");
  const reason = s.ran.find((r) => r[0] === "close")![3];
  assert.match(reason, /^Closed on [Tt]he owner's answer of 2026-12-24 to the card shop\/wrap\?1: "We can do without it"\./);
  assert.match(s.asked[0], /Gift wrapping[^]*Offer gift wrapping[^]*What [Tt]he owner answered on the card shop\/wrap\?1, 2026-12-24T[^\n]*\n\n<part-\w+>\nWe can do without it\n/);
  assert.match(s.store.one("select data from events where type = 'power.used'")!.data, /shelve-items.*on your answer/);
  await s.it.back("bd-1", "The owner wants it after all", "orchestrator");
  assert.equal(s.beads["bd-1"].status, "open");
  assert.ok(s.ran.every((r) => !["delete", "update"].includes(r[0])), "nothing is deleted or rewritten");
  await assert.rejects(s.it.back("bd-1", "again", "orchestrator"), says(/was not shelved from here/));
});

test("a parked item is put off and comes back the same way", async () => {
  const s = shelf();
  await s.put({ how: "park" });
  assert.equal(s.beads["bd-1"].status, "deferred");
  await s.it.back("bd-1", "it is time", "orchestrator");
  assert.equal(s.beads["bd-1"].status, "open");
});

test("nothing leaves the work without the owner's answer, the second reader, and the orchestrator's own switch", async () => {
  for (const [s, more, words, by] of [
    [shelf(false), {}, /second reader does not agree/], [shelf(), { card: "" }, /give either words or card/], [shelf(), { why: "yes" }, /why says how/], [shelf(), { how: "delete" }, /how is one of close, park, later/],
    [shelf(), { item: "bd-2" }, /has open parts: bd-1/], [shelf(), {}, /power of the orchestrator's own/, "session:x"],
  ] as [ReturnType<typeof shelf>, object, RegExp, string?][]) {
    await assert.rejects(s.put(more, by), says(words));
    assert.deepEqual(s.ran, []);
  }
  const off = shelf();
  switchPower(off.store, "shelve-items", false, "owner");
  await assert.rejects(off.put(), says(/switched this off/));
});

test("an item that work begins on while it is read stays as it is", async () => {
  const s = shelf(true, () => s.store.db.exec("insert into swarms (id, goal, state) values ('s', 'g', 'running'); insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, source) values ('s/a', 's', 'a', 'a', 'b', '[]', '[]', 'quick', 'running', 'bead:bd-1')"));
  await assert.rejects(s.put(), says(/s\/a is running and finishes bd-1/));
  assert.deepEqual(s.ran, []);
});

test("an item whose finished change still waits to go live is not taken out, and one whose change is live is", async () => {
  for (const [car, stays] of [["queued", true], ["held", true], ["batched", true], ["ejected", true], ["landed", false]] as const) {
    const s = shelf();
    s.store.db.exec(`insert into swarms (id, goal, state) values ('s', 'g', 'done'); insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, source) values ('s/a', 's', 'a', 'a', 'b', '[]', '[]', 'quick', 'done', 'bead:bd-1'); insert into cars (task, sha, state) values ('s/a', 'x', '${car}')`);
    if (stays) await assert.rejects(s.put(), says(/s\/a is finished but not live and finishes bd-1/), car);
    else await s.put();
    assert.equal(s.ran.length > 0, !stays, car);
  }
});

test("an item put off until a date says so in the tracker, and comes back by itself on that day", async () => {
  const s = shelf();
  for (const until of [undefined, "January 15", "2026-12-29", "2029-01-01"]) await assert.rejects(s.put({ how: "later", until }), says(/until is a day/), until);
  await assert.rejects(s.put({ until: "2027-01-16" }), says(/until goes with later/));
  await s.put({ how: "later", until: "2027-01-16" });
  assert.deepEqual(s.ran.find((r) => r[0] === "defer")!.slice(1, 4), ["bd-1", "--until", "2027-01-16"]);
  assert.match(s.ran[0][3], /^Put off until 2027-01-16 on [Tt]he owner's answer of 2026-12-24/);
  assert.match(s.asked[0], /would be put off until 2027-01-16/);
  s.at.now = Date.parse("2027-01-15T12:00:00Z"), await s.it.due();
  assert.equal(s.beads["bd-1"].status, "deferred");
  s.at.now = Date.parse("2027-01-16T19:00:00Z"), await s.it.due();
  assert.equal(s.beads["bd-1"].status, "open");
  const ran = s.ran.length;
  await s.it.due();
  assert.equal(s.ran.length, ran, "once");
});

test("a put-off item that somebody brought back or closed by hand is left as it is on its day", async () => {
  const s = shelf();
  await s.put({ how: "later", until: "2027-01-16" });
  s.beads["bd-1"].status = "closed", s.at.now = Date.parse("2027-01-17T12:00:00Z");
  await s.it.due();
  assert.equal(s.beads["bd-1"].status, "closed");
});

test("a part that is put off or closed keeps nothing from leaving the work, and one with work in hand still does", async () => {
  const part = (status: string) => { const s = shelf(); s.beads["bd-2"].dependents[0].status = status, s.beads["bd-1"].status = status; return s; };
  for (const status of ["deferred", "closed"]) {
    const s = part(status);
    await s.put({ item: "bd-2", how: "park" });
    assert.equal(s.beads["bd-2"].status, "deferred", status);
  }
  for (const status of ["open", "in_progress", "blocked"]) await assert.rejects(part(status).put({ item: "bd-2" }), says(/has open parts: bd-1/), status);
  const busy = part("deferred");
  busy.store.db.exec("insert into swarms (id, goal, state) values ('s', 'g', 'running'); insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, source) values ('s/a', 's', 'a', 'a', 'b', '[]', '[]', 'quick', 'running', 'bead:bd-1')");
  await assert.rejects(busy.put({ item: "bd-2" }), says(/s\/a is running and finishes bd-1/));
  busy.store.db.exec("update tasks set state = 'done'; insert into cars (task, sha, state) values ('s/a', 'x', 'held')");
  await assert.rejects(busy.put({ item: "bd-2" }), says(/s\/a is finished but not live and finishes bd-1/));
  assert.deepEqual(busy.ran, []);
});

test("work under a put-off part keeps the whole from leaving, and the parts that stay behind are named to the reader and the orchestrator", async () => {
  const s = shelf();
  s.beads["bd-0"] = { id: "bd-0", title: "Whole", status: "open", dependents: [{ id: "bd-2", dependency_type: "parent-child", status: "deferred" }] }, s.beads["bd-2"].status = "deferred";
  s.store.db.exec("insert into swarms (id, goal, state) values ('s', 'g', 'running'); insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, source) values ('s/a', 's', 'a', 'a', 'b', '[]', '[]', 'quick', 'running', 'bead:bd-1')");
  await assert.rejects(s.put({ item: "bd-0" }), says(/s\/a is running and finishes bd-1/));
  s.store.db.exec("update tasks set state = 'dropped'");
  assert.match(await s.put({ item: "bd-0" }), /stay as they are: bd-2, "Epic"; bd-1, "Gift wrapping"/);
  assert.match(s.asked.at(-1)!, /put off, which stay so and may come back\n\n<part-\w+>\nbd-2, "Epic"\nbd-1, "Gift wrapping"\n</);
});

test("one put-off item that cannot be read holds up no other, is told of once, and comes back when it can be read", async (t) => {
  const s = shelf();
  s.beads["bd-3"] = { id: "bd-3", title: "Another", status: "open" };
  for (const item of ["bd-1", "bd-3"]) await s.put({ item, how: "later", until: "2027-01-16" });
  const gone = s.beads["bd-1"], said = t.mock.method(console, "error", () => {});
  delete s.beads["bd-1"], s.at.now = Date.parse("2027-01-17T12:00:00Z");
  await s.it.due(), await s.it.due();
  assert.equal(s.beads["bd-3"].status, "open");
  assert.deepEqual([s.told.length, said.mock.callCount()], [1, 1]);
  assert.match(s.told[0], /bd-1 was put off .* could not be brought back/);
  s.beads["bd-1"] = gone, await s.it.due();
  assert.equal(gone.status, "open");
});

test("nothing leaves the work once the owner has switched it off while the item was read", async () => {
  const s = shelf(true, () => void switchPower(s.store, "shelve-items", false, "owner"));
  await assert.rejects(s.put(), says(/switched this off/));
  assert.deepEqual(s.ran, []);
});

test("nothing leaves the work when the owner wrote while the item was read", async () => {
  const s = shelf(true, () => void (s.at.wrote = true));
  await assert.rejects(s.put(), says(/[Tt]he owner has written something/));
  assert.deepEqual(s.ran, []);
});
