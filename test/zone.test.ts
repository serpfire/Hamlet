import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { checkProblem, readProject } from "../src/project.ts";
import { outside, readNow, widthOf, Zone, type Landing, type Limits, type Reading } from "../src/zone.ts";

const LIMITS: Limits = { loadPerCore: 1.2, freeMemory: 0.25, cool: 0.15, testWidth: 8, landWait: 10, widthEnv: "SLOTS" };
const quiet: Reading = { one: 2, five: 2, cores: 28, freeMemory: 0.7 };
const never = new AbortController().signal;
const soon = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

function zoneAt(start: Reading) {
  const at = { reading: start, now: 0 }, notes: { type: string; data: any }[] = [], began: string[] = [];
  const zone = new Zone(LIMITS, (type, data) => notes.push({ type, data }), async () => at.reading, () => at.now);
  const enter = (name: string, width: number, landing: Landing = false, signal = never) => zone.enter(width, landing, signal, name).then((leave) => (began.push(leave ? name : `${name} gave up`), leave));
  return { at, notes, began, zone, enter };
}

test("nine test runs asked for at once do not all start, though the machine still looks quiet", async () => {
  const { at, notes, began, zone, enter } = zoneAt(quiet);
  const runs = Array.from({ length: 9 }, (_, i) => enter(`r${i}`, 8));
  await soon();
  assert.deepEqual(began, ["r0", "r1", "r2"]);
  assert.match(zone.waiting()!.why, /with what just started/);
  assert.equal(zone.waiting()!.runs, 6);
  (await runs[0])!(false);
  await soon();
  assert.deepEqual(began, ["r0", "r1", "r2", "r3"]);
  // Once the load shows what they really use, that alone counts.
  at.now += 600_000;
  at.reading = { ...quiet, one: 10, five: 10 };
  await zone.look();
  await soon();
  assert.equal(began.length, 6);
  // What a run took, and at what load, is kept, to set the line by.
  (await runs[1])!(true);
  await soon();
  assert.deepEqual(notes.filter((n) => n.type === "zone.ran").map((n) => n.data), [{ what: "r1", width: 8, landing: false, waited: 0, ms: 600_000, spoiled: true }]);
});

test("every run is told with the folder it is for, and whether it waits", async () => {
  const { at, zone } = zoneAt({ ...quiet, one: 12 });
  const first = zone.enter(24, false, never, "npm test", "s--a");
  await soon();
  at.now = 5;
  void zone.enter(24, true, never, "npm run all", "batch-1");
  await soon();
  assert.deepEqual(zone.seats(), [{ what: "npm test", who: "s--a", at: 0, waiting: false }, { what: "npm run all", who: "batch-1", at: 5, waiting: true }]);
  (await first)!(false);
  await soon();
  assert.deepEqual(zone.seats().map((x) => [x.who, x.waiting]), [["batch-1", false]]);
});

test("what lands goes first, and all else leaves it more room", async () => {
  const { at, began, zone, enter } = zoneAt({ ...quiet, one: 32, five: 32 });
  void enter("builder", 8);
  void enter("landing", 8, true);
  await soon();
  assert.deepEqual(began, []);
  assert.match((await zone.crowded())!, /while changes are tested to land/);
  at.reading = { ...quiet, one: 18, five: 18 };
  await zone.look();
  await soon();
  assert.deepEqual(began, ["landing"]);
  // 27 of load is inside the usual line, and outside it while something lands.
  assert.equal(outside({ ...quiet, one: 27, five: 27 }, LIMITS, 0, 0, false, false), null);
  assert.match(outside({ ...quiet, one: 27, five: 27 }, LIMITS, 0, 0, false, true)!, /the line is 25/);
});

test("landing waits ten minutes at most, others until there is room, and a stopped wait ends", async () => {
  const { at, notes, began, zone, enter } = zoneAt({ ...quiet, five: 60 }), stop = new AbortController();
  void enter("builder", 2);
  void enter("landing", 8, true);
  void enter("stopped", 2, false, stop.signal);
  await soon();
  stop.abort();
  await soon();
  assert.deepEqual(began, ["stopped gave up"]);
  at.now = 11 * 60_000;
  await zone.look();
  await soon();
  assert.deepEqual(began, ["stopped gave up", "landing"]);
  assert.match(notes[0].data.though, /load is 60/);
  assert.equal(zone.waiting()!.runs, 1);
});

test("a later check of what has landed lets what lands go first, for ten minutes at most, and passes the line only after twenty", async () => {
  const { at, notes, began, zone, enter } = zoneAt({ ...quiet, one: 40, five: 40 });
  void enter("builder", 2);
  void enter("proof", 12, "landed");
  at.now = 8_000;
  void enter("batch", 8, true);
  await soon();
  assert.deepEqual(began, []);
  // Room for one of them only: the batch has it, though it came later.
  at.reading = { ...quiet, one: 18, five: 18 };
  await zone.look();
  await soon();
  assert.deepEqual(began, ["batch"]);
  at.reading = { ...quiet, one: 60, five: 60 };
  at.now = 10 * 60_000;
  void enter("next batch", 8, true);
  await zone.look();
  await soon();
  assert.deepEqual(began, ["batch"], "ten minutes move it up, and do not take it past the line");
  at.reading = { ...quiet, one: 20, five: 20 };
  await zone.look();
  await soon();
  assert.deepEqual(began, ["batch", "proof"], "it had waited its ten minutes, so the next batch goes after it");
  assert.equal(notes.find((n) => n.data.what === "proof")!.data.though, undefined);
  at.reading = { ...quiet, one: 60, five: 60 };
  void enter("second proof", 2, "landed");
  at.now += 21 * 60_000;
  await zone.look();
  await soon();
  assert.deepEqual(began, ["batch", "proof", "next batch", "second proof"]);
  assert.match(notes.at(-1)!.data.though, /load is 60/);
  assert.equal(zone.waiting()!.runs, 1, "the builder still waits for room");
});

test("small checks that fit go ahead of a wide suite that waits for room, for three minutes at most, and never past the line", async () => {
  // 33.6 is the line: 25 leaves room for 8 and not for 12.
  const { at, notes, began, zone, enter } = zoneAt({ ...quiet, one: 25, five: 25 });
  void enter("suite", 12, true);
  void enter("half", 8, true);
  void enter("builder", 2);
  void enter("late proof", 2, "landed");
  void enter("own 1", 4, true);
  void enter("own 2", 4, true);
  void enter("own 3", 4, true);
  await soon();
  assert.deepEqual(began, ["own 1", "own 2"], "a third would pass the line, and only small checks of what waits to land go ahead");
  assert.deepEqual(notes.filter((n) => n.type === "zone.passed").map((n) => [n.data.what, n.data.ahead]), [["own 1", "suite"], ["own 2", "suite"]]);
  assert.match(zone.waiting()!.why, /12 more would pass/);
  at.now = 3 * 60_000;
  await zone.look();
  await soon();
  assert.equal(began.length, 2, "after three minutes the room that comes free is kept for the suite");
  at.reading = { ...quiet, one: 15, five: 15 };
  await zone.look();
  await soon();
  assert.deepEqual(began.slice(2), ["suite"]);
});

test("a builder's small check goes ahead of a builder's wide one that waits, for three minutes from when that one is first, and never past the line", async () => {
  // 29.4 is the line for builders: 24 leaves room for two small ones and not for 8.
  const { at, notes, began, zone, enter } = zoneAt({ ...quiet, one: 24, five: 24 });
  void enter("wide", 8);
  void enter("half", 6);
  void enter("small 1", 2);
  void enter("small 2", 2);
  void enter("small 3", 2);
  await soon();
  assert.deepEqual(began, ["small 1", "small 2"], "a third would pass the line");
  assert.deepEqual(notes.filter((n) => n.type === "zone.passed").map((n) => [n.data.what, n.data.landing, n.data.ahead]), [["small 1", false, "wide"], ["small 2", false, "wide"]]);
  at.now = 3 * 60_000;
  await zone.look();
  await soon();
  assert.equal(began.length, 2, "after three minutes the room that comes free is kept for the wide one");
  at.reading = { ...quiet, one: 15, five: 15 };
  await zone.look();
  await soon();
  assert.deepEqual(began.slice(2), ["wide", "half"].slice(0, began.length - 2));
  assert.equal(began[2], "wide");
});

test("what lands and steps ahead of a wide builder's check does not give small ones three more minutes", async () => {
  const { at, began, zone, enter } = zoneAt({ ...quiet, one: 28, five: 28 });
  void enter("wide", 8);
  await soon();
  at.now = 2 * 60_000;
  const landed = enter("landing", 8, true);
  await soon();
  assert.deepEqual(began, [], "it waits too, and is first now");
  at.now = 2.5 * 60_000;
  at.reading = { ...quiet, one: 24, five: 24 };
  await zone.look();
  (await landed)!(null);
  await soon();
  at.now = 4 * 60_000;
  void enter("small", 2);
  await soon();
  assert.deepEqual(began, ["landing"], "the wide one was first four minutes ago, so the room is kept for it");
});

test("a wide builder's check that stood in line for long still lets small ones pass once it is first", async () => {
  const { at, began, zone, enter } = zoneAt({ ...quiet, one: 60, five: 60 });
  void enter("first", 2);
  void enter("wide", 8);
  void enter("small", 2);
  await soon();
  at.now = 20 * 60_000;
  at.reading = { ...quiet, one: 26, five: 26 };
  await zone.look();
  await soon();
  assert.deepEqual(began, ["first"], "28 with the first one, so 2 more would pass the line of 29");
  at.now += 10 * 60_000;
  await zone.look();
  await soon();
  assert.deepEqual(began, ["first"], "the wide one has been first for ten minutes by now");
  const late = zoneAt({ ...quiet, one: 60, five: 60 });
  void late.enter("first", 2);
  void late.enter("wide", 8);
  void late.enter("small", 2);
  await soon();
  late.at.now = 20 * 60_000;
  late.at.reading = { ...quiet, one: 24, five: 24 };
  await late.zone.look();
  await soon();
  assert.deepEqual(late.began, ["first", "small"], "its three minutes begin when it is first, not when it came");
});

test("nothing of a builder's goes ahead while something that lands waits", async () => {
  // 33.6 is the line for what lands and 25.2 for a builder while it does.
  const { began, zone, enter } = zoneAt({ ...quiet, one: 22, five: 22 });
  void enter("suite", 12, true);
  void enter("proof", 14, "landed");
  void enter("small", 2);
  await soon();
  assert.deepEqual(began, []);
  assert.equal(zone.waiting()!.runs, 3);
});

/** One suite in two halves, as harness.json starts it, and the one run it was before. */
const half = (n: number): string => `node api-tests.mjs run --half=${n} --maxWorkers=6`;
const WHOLE = "node api-tests.mjs run";

test("the second half of a suite never passes the line while the first one runs, and is next once that has ended", async () => {
  /** A busy round: the suite and two others beside it wait ten minutes for room that never comes. */
  const round = async (suite: readonly [string, number][]) => {
    const z = zoneAt({ ...quiet, one: 60, five: 60 });
    const runs = suite.map(([what, width]) => z.zone.enter(width, true, never, what, "batch-1"));
    void z.zone.enter(8, true, never, "pure", "batch-1");
    void z.zone.enter(4, true, never, "own", "batch-1");
    await soon();
    assert.deepEqual([z.zone.counts.running, z.notes], [0, []]);
    const look = async (minutes: number): Promise<void> => ((z.at.now = minutes * 60_000), await z.zone.look(), await soon());
    const past = (): [string, number][] => z.notes.filter((n) => n.type === "zone.entered" && n.data.though).map((n) => [n.data.what, n.data.width]);
    await look(10);
    return { ...z, runs, look, past, workers: () => past().reduce((sum, [, width]) => sum + width, 0) };
  };
  const before = await round([[WHOLE, 8]]), now = await round([[half(1), 6], [half(2), 6]]);
  assert.deepEqual(now.past(), [[half(1), 6], ["pure", 8], ["own", 4]], "the others go in when they did before, and the second half does not");
  assert.ok(now.workers() <= before.workers(), `${now.workers()} workers past the line, and ${before.workers()} before`);
  await now.look(25);
  assert.equal(now.past().length, 3, "not while the first half runs, however long it waited");
  assert.deepEqual(now.zone.seats().filter((x) => x.waiting).map((x) => x.what), [half(2)]);
  (await now.runs[0])!(false);
  await soon();
  assert.deepEqual(now.past().slice(3), [[half(2), 6]], "it goes in at once when the first one ends, though the load is as high");
  assert.ok(await now.runs[1]);
});

test("a half that has waited its time still goes in beside the other one where it fits", async () => {
  const { at, notes, zone } = zoneAt({ ...quiet, one: 25, five: 25 }), began: string[] = [];
  const enter = (what: string, who: string, width = 6): void => void zone.enter(width, true, never, what, who).then(() => began.push(`${who} ${what}`));
  // The second one came first here: whichever runs holds the other back.
  enter(half(2), "batch-1");
  enter(half(1), "batch-1");
  await soon();
  assert.deepEqual(began, [`batch-1 ${half(2)}`]);
  at.now = 12 * 60_000;
  at.reading = { ...quiet, one: 31, five: 31 };
  await zone.look();
  await soon();
  assert.equal(began.length, 1);
  assert.match(zone.waiting()!.why, /6 more would pass/);
  at.reading = { ...quiet, one: 27, five: 27 };
  await zone.look();
  await soon();
  assert.deepEqual(began.slice(1), [`batch-1 ${half(1)}`]);
  assert.equal(notes.find((n) => n.data.what === half(1))!.data.though, undefined, "it fits");
  // A half of other code, and another suite, wait as they always did.
  enter(half(1), "batch-2");
  enter("node other.mjs --half=1", "batch-1");
  at.reading = { ...quiet, one: 60, five: 60 };
  at.now += 10 * 60_000;
  await zone.look();
  await soon();
  assert.deepEqual(began.slice(2), [`batch-2 ${half(1)}`, "batch-1 node other.mjs --half=1"]);
});

test("short memory holds work back, and a machine that cannot be read does not", async () => {
  assert.match(outside({ ...quiet, freeMemory: 0.2 }, LIMITS, 1, 0, true, false)!, /20% of memory is free/);
  const notes: string[] = [], zone = new Zone(LIMITS, (type) => notes.push(type), () => Promise.reject(new Error("no reading")));
  assert.ok(await zone.enter(8, false, never));
  assert.deepEqual(notes, ["zone.unread"]);
  const now = await readNow();
  assert.ok(now.one >= 0 && now.five >= 0 && now.cores > 0 && now.freeMemory > 0 && now.freeMemory <= 1, JSON.stringify(now));
});

test("a run's width is what it says, two for each test file, or the usual", () => {
  const widths = ["env SLOTS=12 npm test -- --exclude a.test.js", "npx vitest run --maxWorkers=6", "npx vitest run a.test.js", "npx vitest run a.test.js b.test.ts", "npm test", "node --check a.js", "node --test tests/*.test.js"];
  assert.deepEqual(widths.map((w) => widthOf(w, LIMITS)), [12, 6, 2, 4, 8, 1, 8]);
});

