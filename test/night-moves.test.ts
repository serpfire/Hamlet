// The nightly run of random presses on Hamlet's own land queue: when it begins, what is told of it, and that it leaves nothing behind. Two play
// real plans.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { NightRun, type Play } from "../src/night-moves.ts";
import { Store } from "../src/store.ts";
import type { Enter } from "../src/zone.ts";

const at = (day: number, hour: number, minute = 0): number => new Date(2027, 0, day, hour, minute).getTime();
function night(play?: Play, plans = 1, enter?: Enter) {
  let now = at(1, 2, 59);
  const store = new Store(":memory:", () => now), told: string[] = [], room: number[] = [];
  const run = new NightRun(store, { hour: 3, plans }, enter ?? (async (width) => (room.push(width), () => void room.pop())), play);
  return { told, room, run, tick: async (time: number) => { now = time; await run.tick((text) => void told.push(text)); }, kept: () => store.all("select data from events where type = 'moves.played' order by seq").map((e) => JSON.parse(e.data)) };
}
/** The time of a night is over when this is called, and not after an hour. */
function hour(t: TestContext): () => void {
  const over = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => over.signal);
  return () => over.abort();
}
const until = (signal: AbortSignal): Promise<void> => new Promise((r) => (signal.aborted ? r() : signal.addEventListener("abort", () => r())));

test("it plays once in its hour, with other plans each night, and says nothing when every rule held", async () => {
  const from: number[] = [], n = night(async (first) => (from.push(first), { played: 1, broke: "" }));
  for (const time of [at(1, 2, 59), at(1, 3), at(1, 3, 30), at(1, 4), at(2, 3, 10)]) await n.tick(time);
  assert.equal(from.length, 2);
  assert.ok(from[1] - from[0] >= 1000);
  assert.deepEqual([n.told, n.room, n.kept().map((k) => k.broke)], [[], [], ["", ""]]);
});

test("a broken rule is told with its plan, and a night that could not run is told once", async () => {
  const says: (string | Error)[] = ["1 of 1 plans broke a rule (7).", new Error("no such file"), new Error("no such file"), "", new Error("no such file")];
  const n = night(async () => { const said = says.shift()!; if (said instanceof Error) throw said; return { played: 1, broke: said }; });
  for (let day = 1; day <= 5; day += 1) await n.tick(at(day, 3));
  assert.equal(n.told.length, 3);
  assert.match(n.told[0], /1 of 1 plans broke a rule \(7\)/);
  assert.match(n.told[1], /could not run.*no such file/);
  assert.match(n.told[2], /could not run/);
});

test("a night that runs out of time tells what it had found and how far it came, and a later one is told again", async (t) => {
  const end = hour(t), n = night(async (_from, _plans, signal) => (end(), await until(signal), { played: 41, broke: "1 of 41 plans broke a rule (7)." }), 300);
  for (const day of [1, 2]) await n.tick(at(day, 3));
  assert.equal(n.told.length, 2);
  for (const told of n.told) assert.match(told, /it ran out of time after 41 of 300 plans\.\n1 of 41 plans broke a rule \(7\)/);
});

test("a night that finds no room says that, and not that it ran out of time", async (t) => {
  const end = hour(t), n = night(undefined, 1, async (_width, _landing, signal) => (end(), await until(signal!), null));
  await n.tick(at(1, 3));
  assert.match(n.told.join(), /could not run, so nothing was tried: there was no room for it on this computer/);
});

test("the real one plays the plan it is given and brings back what came of it", async () => {
  const n = night();
  await n.tick(at(1, 3));
  assert.deepEqual(n.told, []);
  assert.deepEqual(n.kept().map((k) => [k.plans, k.played, k.broke, k.why]), [[1, 1, "", null]]);
});

test("the real one leaves no folder when its time is over, nor for long when Hamlet ended in the middle of it", async (t) => {
  const was = process.env.TMPDIR, own = mkdtempSync(join(tmpdir(), "own-")), end = hour(t);
  t.after(() => (was === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = was), rmSync(own, { recursive: true, force: true })));
  process.env.TMPDIR = own;
  const n = night(undefined, 1000), going = n.tick(at(1, 3)), said = (): boolean => readdirSync(own).some((f) => existsSync(join(own, f, "said")));
  while (!said() && n.kept().length === 0) await new Promise((r) => setTimeout(r, 20));
  end();
  await going;
  const [{ played, why }] = n.kept();
  assert.ok(played > 0 && played < 1000, `${played} were played`);
  assert.deepEqual([why, readdirSync(own)], ["it ran out of time", []]);
  assert.match(n.told.join(), /broke no rule\. It did not get to its end: it ran out of time after \d+ of 1000 plans/);
  // One of a process that is gone, and one of a Hamlet that is at work.
  for (const pid of [spawnSync("true").pid, process.pid]) mkdirSync(join(own, `night-${pid}-x`, "land-y"), { recursive: true });
  night();
  assert.deepEqual(readdirSync(own), [`night-${process.pid}-x`]);
});
