// The end of a live change: code keeps one that is clearly better, and for any other the owner says it, once.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { UNREAD } from "../src/audit/facts.ts";
import { Audits, escapedIn } from "../src/audit/run.ts";
import { callTool } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { keep, keepTools, settleBetter } from "../src/keep.ts";
import { Learning } from "../src/learn.ts";
import type { Loop } from "../src/loop.ts";
import { ModelUses } from "../src/model-use.ts";
import { Progress } from "../src/progress.ts";
import { selfBuildPart } from "../src/self-build-part.ts";
import { Store } from "../src/store.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** What an audit answers. `quality` is null when it could watch nothing long enough. */
const answered = (to: number, bugs: string[], quality: number | null = 1, note?: string): object => ({ from: new Date(to - 30 * DAY).toISOString(), to: new Date(to).toISOString(), figures: [{ key: "quality", value: quality, note }], bugs: bugs.map((from) => ({ from })) });

/** One change for each of these verdicts, and what was written down about them. The audit has long answered. */
function rig(...results: object[]) {
  const store = new Store(":memory:", () => 1), all = () => store.all("select ref, data from events where type = 'change.kept' order by seq").map((e) => [e.ref, JSON.parse(e.data).by]);
  const kept = (id: string): object => (all().some(([ref]) => ref === id) ? { kept: true } : {});
  const loop = { engine: { store }, audits: { of: () => ({ answer: answered(9 * DAY, []), busy: false }) }, progress: { page: () => ({ changes: results.map((result, i) => ({ id: `change-${i + 1}`, at: 1, result, ...kept(`change-${i + 1}`) })) }) } } as unknown as Loop;
  return { loop, all };
}

test("clearly better is kept by code, once, and nothing else is", () => {
  const { loop, all } = rig({ state: "better" }, { state: "better", bugs: "later" }, { state: "better", bugs: "unknown" }, ...["worse", "mixed", "flat", "fewer", "more", "early", "unsure", "none", "test", "undoing", "undone"].map((state) => ({ state })));
  settleBetter(loop), settleBetter(loop);
  assert.deepEqual(all(), [["change-1", "code"], ["change-3", "code"]]);
});

test("what is not clearly better stays only when the owner says so, once", () => {
  const given = [{ state: "worse" }, { state: "mixed" }, { state: "flat" }, { state: "more" }, { state: "fewer" }], { loop, all } = rig(...given), tool = (change: string, by: string) => callTool(keepTools(loop), "keep_change", { change }, by);
  for (const by of ["session:1", "relay:1", "orchestrator"]) assert.throws(() => tool("change-1", by), /only [Tt]he owner/);
  given.forEach((_, i) => tool(`change-${i + 1}`, "owner"));
  assert.throws(() => tool("change-1", "owner"), /kept already/);
  assert.deepEqual(all(), given.map((_, i) => [`change-${i + 1}`, "owner"]));
});

test("there is nothing to keep before the verdict, while a change is taken back, or where there is none", () => {
  const { loop, all } = rig(...["early", "unsure", "none", "test"].map((state) => ({ state })), { state: "fewer", bugs: "later" }, { state: "undoing" }, { state: "undone" });
  for (const n of [1, 2, 3, 4, 5]) assert.throws(() => keep(loop, `change-${n}`, "owner"), /verdict is not in yet/);
  for (const n of [6, 7]) assert.throws(() => keep(loop, `change-${n}`, "owner"), /asked for already/);
  assert.throws(() => keep(loop, "change-8", "owner"), /no change change-8/);
  assert.deepEqual(all(), []);
});

test("the page says which change is kept, and an empty log is no trouble", () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, RULES), progress = new Progress(store, new Learning(engine)), loop = { engine, progress } as unknown as Loop;
  settleBetter(loop);
  for (const title of ["One", "Two"]) progress.record({ title });
  store.event("change.kept", "change-1", { by: "owner" });
  assert.deepEqual((progress.page() as any).changes.map((c: any) => [c.id, c.kept]).sort(), [["change-1", true], ["change-2", undefined]]);
});

/** A real log with 100 tasks before a change that ended failed checks and 100 after, and a real audit that answers only when it is let. `bugs` got past review among the tasks after. */
function counted(bugs: number, quality: number | null = 1, note = (): string | undefined => undefined) {
  const from = Date.parse("2026-12-01T00:00:00Z");
  let now = from, release = Promise.withResolvers<void>(), fails = false;
  const store = new Store(":memory:", () => now), learning = new Learning(new Engine(store, RULES)), progress = new Progress(store, learning);
  const tasks = (first: number, red: number): void => { for (let i = first; i < first + 100; i += 1) { now += 60_000; for (let k = 0; k < red; k += 1) store.event("checks.ended", `s/t${i}#1`, { ok: false }); store.event("task.done", `s/t${i}`); } };
  tasks(0, 3), (now += 60_000), progress.record({ title: "Skip a review", measure: "red-checks" }), tasks(100, 0);
  const audits = new Audits("x", () => now, async (_, to) => { await release.promise; return { code: fails ? 1 : 0, out: "", stdout: JSON.stringify(answered(to, Array.from({ length: bugs }, (_, i) => `s/t${100 + i}`), quality, note())) }; });
  progress.escaped = () => escapedIn(audits.of(30).answer);
  const loop = { engine: { store }, progress, learning, audits } as unknown as Loop;
  const heard = async (): Promise<void> => { audits.of(30), release.resolve(); while (audits.of(30).busy) await new Promise((ok) => setTimeout(ok, 1)); };
  return { loop, store, heard, fails: (is: boolean) => (fails = is), later: (ms: number) => ((now += ms), (release = Promise.withResolvers<void>())), result: () => (progress.page() as any).changes[0].result, kept: () => store.all("select data from events where type = 'change.kept'").map((e) => JSON.parse(e.data).by) };
}

test("right after a start nothing is kept before the bugs that got past review are counted, and what they show decides", async () => {
  const c = counted(40), keepIt = (): void => keep(c.loop, "change-1", "owner");
  // The same words as for what can never be known, and the audit has only not answered yet.
  assert.deepEqual([c.result().state, c.result().bugs], ["better", "unknown"]);
  assert.equal(settleBetter(c.loop), true, "it is to be asked again soon");
  assert.throws(keepIt, /still being counted/);
  await c.heard();
  assert.equal(c.result().bugs, "later");
  settleBetter(c.loop);
  assert.throws(keepIt, /verdict is not in yet/);
  c.later(20 * DAY), await c.heard();
  assert.equal(c.result().state, "mixed");
  assert.deepEqual([settleBetter(c.loop), c.kept()], [false, []]);
  keepIt();
  assert.deepEqual(c.kept(), ["owner"]);
});

test("a review that finds less is not kept by hand either while the count goes on", () => {
  const { loop, all } = rig({ state: "fewer", bugs: "unknown" }, { state: "flat", bugs: "unknown" }), said = { answer: null as object | null, busy: true };
  Object.assign(loop, { audits: { of: () => said } });
  assert.throws(() => keep(loop, "change-1", "owner"), /still being counted/);
  // No bug can make this one better, so nothing is waited for.
  keep(loop, "change-2", "owner");
  Object.assign(said, { answer: answered(9 * DAY, []), busy: false }), keep(loop, "change-1", "owner");
  assert.equal(all().length, 2);
});

test("a count that failed is no answer either, and one that found nothing worse has code keep the change", async () => {
  const c = counted(0);
  c.later(20 * DAY), c.fails(true), await c.heard();
  assert.equal(settleBetter(c.loop), true);
  assert.throws(() => keep(c.loop, "change-1", "owner"), /could not be counted/);
  c.later(HOUR), c.fails(false), await c.heard();
  assert.deepEqual([settleBetter(c.loop), c.kept()], [false, ["code"]]);
});

test("what can never be known holds nothing up, and a change too new to be watched is waited for", async () => {
  const c = counted(0, null);
  await c.heard();
  assert.deepEqual([c.result().bugs, settleBetter(c.loop), c.kept()], ["unknown", false, []]);
  c.later(4 * DAY), await c.heard();
  assert.deepEqual([c.result().bugs, settleBetter(c.loop), c.kept()], ["unknown", false, ["code"]]);
});

test("when the app's history could not be read, that is no answer: the next count may know", async () => {
  let note: string | undefined = UNREAD;
  const c = counted(0, null, () => note);
  c.later(20 * DAY), await c.heard();
  assert.deepEqual([c.result().bugs, settleBetter(c.loop), c.kept()], ["unknown", true, []]);
  assert.throws(() => keep(c.loop, "change-1", "owner"), /could not be counted now/);
  note = undefined, c.later(HOUR), await c.heard();
  assert.deepEqual([settleBetter(c.loop), c.kept()], [false, ["code"]]);
});

test("the service asks again each minute until the count is in, and not after", async (t) => {
  const c = counted(0), work = mkdtempSync(join(tmpdir(), "keep-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const part = selfBuildPart({ ...c.loop, uses: new ModelUses(join(work, "uses.jsonl")), project: { name: "t", work } } as unknown as Loop);
  c.later(20 * DAY), part.looked!();
  await part.minute!();
  assert.deepEqual(c.kept(), []);
  await c.heard(), await part.minute!();
  assert.deepEqual(c.kept(), ["code"]);
  const page = t.mock.method(c.loop.progress, "page");
  await part.minute!();
  assert.equal(page.mock.callCount(), 0);
  await part.stop!();
});

test("one that is being taken back, or was, is not called kept", () => {
  const store = new Store(":memory:", () => 1), learning = new Learning(new Engine(store, RULES)), progress = new Progress(store, learning), loop = { engine: { store }, progress } as unknown as Loop, first = (): any => (progress.page() as any).changes.find((c: any) => c.id === "change-1");
  progress.record({ title: "One" }), store.event("change.kept", "change-1", { by: "code" });
  assert.equal(first().kept, true);
  const undo = progress.undo("change-1", "It is slow");
  assert.deepEqual([first().result.state, first().kept], ["undoing", undefined]);
  assert.throws(() => keep(loop, "change-1", "owner"), /asked for already/);
  learning.settle(undo, "built", "owner", "x");
  assert.deepEqual([first().result.state, first().kept], ["undone", undefined]);
});
