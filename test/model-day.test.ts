// A day with a new model, on made-up past work of a known truth: every step asked for, allowed, run and told, with fixed dice.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { callTool, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { hiddenOnce, type Compared, type Exam, type Panel, type PanelsCompared, type PanelSide, type Side, type Trial, type Version } from "../src/exam.ts";
import { Learning } from "../src/learn.ts";
import type { Loop } from "../src/loop.ts";
import { ask, command, examsOf, type Exams, look, shown, trialsOf, work } from "../src/model-day.ts";
import { MISSED } from "../src/model-day/advice.ts";
import { modelDayPart } from "../src/model-day-part.ts";
import { ModelUses, openMeter, printOf, Spent, useFile, type Meter } from "../src/model-use.ts";
import { paired } from "../src/paired.ts";
import type { Project } from "../src/project.ts";
import { Store } from "../src/store.ts";
import { aClone } from "./a-clone.ts";

const dir = mkdtempSync(join(tmpdir(), "model-day-"));
process.env.HARNESS_HOME = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const COMMIT = "a".repeat(40), SECRET = "zebra", OLD = "model-a", NEW = "model-b";
const project = { name: "t", models: { claude: OLD }, efforts: {}, reviewers: [{ name: "plain", provider: "claude", model: "model-r", focus: "", paths: [] }] } as unknown as Project;
/** How much more often it solves a case, and what it uses beside the old one. */
type Truth = Readonly<{ gain?: number; cost?: number; ran?: string }>;
type Said = (v: Version) => Truth;
const efforts = (of: Readonly<Record<string, Truth>>): Said => (v) => (String((v.settings!.models as any).claude) === OLD ? {} : of[(v.settings!.efforts as any)?.claude ?? "usual"] ?? of.any ?? {});
const all = (t: Truth): Said => efforts({ any: t });

let mades = 0;
/** All that a version is, without its name: the exams know what they keep by that. */
const bare = ({ name: _, ...v }: Version) => v;
const prints = new WeakMap<Version, string>(), print = (v: Version): string => prints.get(v) ?? (prints.set(v, printOf(bare(v))), prints.get(v)!);
/** Made-up past work: 40 open tasks and 20 hidden ones. It keeps each result, as the real one does, and counts every build. The first `silent` open
    ones show nothing on the new model, however often they are tried. */
function made(truth: Said, seed = 1, { counts = true, knows = true, silent = 0 } = {}) {
  let a = seed * 7919 + 13;
  const random = (): number => (a = (a * 48271) % 2147483647) / 2147483647, bell = (): number => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const cases = Array.from({ length: 60 }, (_, i) => ({ id: i < 40 ? `open-${i}` : `${SECRET}-${i}`, hidden: i >= 40, hard: random(), size: bell() }));
  const name = `made-${(mades += 1)}`, kept = new Map<string, { ok: boolean; tokens: number; minutes: number }>(), told = new Map<string, Compared | null>(), built: string[] = [], self = { truth, built, kept, silent, tried: 0 };
  // The builders' model alone, as exam.ts has it. The project's reviewer read all of these too, on a model of its own.
  const of = (t: Trial<Version>) => cases.filter((c) => c.hidden === t.hidden).slice(0, t.cases), ran = (v: Version): string => self.truth(v).ran ?? String((v.settings!.models as any).claude);
  /** The runs that belong to a side. A version against itself has others on each, or it would be compared with the very same ones. */
  const keys = (t: Trial<Version>, side: "was" | "now", id: string): string[] => Array.from({ length: t.times }, (_, i) => `${print(t[side])} ${id} ${(t.after ?? 0) + i + 1 + (side === "now" && print(t.was) === print(t.now) ? t.times : 0)}`);
  const missing = (t: Trial<Version>) => of(t).flatMap((c) => (["was", "now"] as const).flatMap((side) => keys(t, side, c.id).filter((k) => !kept.has(k)).map((k) => ({ c, k, v: t[side] }))));
  const exam: Exam<Version, Compared> = {
    guess: (t) => (knows ? { calls: missing(t).length, tokens: missing(t).length * 1000, hours: 1, from: "made-up tasks" } : null),
    run: async (t, meter) => {
      if (t.hidden) hiddenOnce(name, "replay", [bare(t.was), bare(t.now)], t);
      for (const { c, k, v } of missing(t)) {
        const { gain = 0, cost = 1 } = self.truth(v), dumb = cases.indexOf(c) < self.silent && String((v.settings!.models as any).claude) === NEW;
        // One that shows nothing is tried twice, and then left without a word.
        for (let n = 1; n <= (dumb ? 2 : 1); n += 1) if (self.tried += 1, counts) meter.begin(), meter.add(1);
        if (dumb) continue;
        const long = Math.exp(c.size * 0.6 + bell() * 0.4) * cost;
        built.push(k), kept.set(k, { ok: random() < 0.75 - 0.5 * c.hard + gain, tokens: 1000 * long, minutes: 10 * long * Math.exp(bell() * 0.2) });
      }
    },
    compared: (t) => {
      const runs = (side: "was" | "now", id: string) => keys(t, side, id).map((k) => kept.get(k)).filter((r) => r !== undefined);
      const id = `${printOf(t)} ${of(t).reduce((n, c) => n + runs("was", c.id).length + runs("now", c.id).length, 0)}`;
      if (told.has(id)) return told.get(id)!;
      const both = of(t).filter((c) => runs("was", c.id).length > 0 && runs("now", c.id).length > 0), mean = (list: number[]): number => list.reduce((n, x) => n + x, 0) / list.length;
      const per = (s: "was" | "now", f: (r: { ok: boolean; tokens: number; minutes: number }) => number): number[] => both.map((c) => mean(runs(s, c.id).map(f)));
      const side = (s: "was" | "now"): Side => { const every = both.flatMap((c) => runs(s, c.id)); return { runs: every.length, solved: every.filter((r) => r.ok).length, tokens: every.reduce((n, r) => n + r.tokens, 0), minutes: every.reduce((n, r) => n + r.minutes, 0), ran: [ran(t[s])] }; };
      const compare = (f: (r: { ok: boolean; tokens: number; minutes: number }) => number) => paired(per("was", f), per("now", f));
      // A slip of an exam's own: it carries the names of its cases along.
      const c = both.length === 0 ? null : { was: side("was"), now: side("now"), unsolved: compare((r) => (r.ok ? 0 : 1)), tokens: compare((r) => Math.log(r.tokens)), minutes: compare((r) => Math.log(r.minutes)), left: of(t).length - both.length, names: both.map((x) => x.id) };
      told.set(id, c);
      return c;
    },
  };
  return Object.assign(self, { exam });
}
const panel = (over: Partial<PanelSide>, model: string): PanelSide => ({ bugs: 60, found: 40, narrow: 0, slight: 0, unshown: 0, clean: 60, alarms: 5, tokens: 1e6, minutes: 60, ran: [model], ...over });
const flat = (cases: number) => paired(Array(cases).fill(0), Array(cases).fill(0));
/** Made-up reviews of 40 changes, of which so many are never read to the end. */
const readers = (now: Partial<PanelSide>, { left = 0, was = {} as Partial<PanelSide> } = {}): Exam<Panel, PanelsCompared> => { let ran = false; return { guess: () => ({ calls: 10, tokens: 1000, hours: 1, from: "made-up reviews" }), run: async () => void (ran = true), compared: () => (ran ? { was: panel(was, "model-r"), now: panel(now, NEW), missed: flat(20), alarms: flat(20 - left), left } : null) }; };

let file = 0;
function day(replays: Exam<Version, Compared> | null, { bank = null as Exams["bank"], old = OLD, fresh = NEW, settings = project } = {}) {
  const uses = new ModelUses(join(dir, `${(file += 1)}.jsonl`)), exams: Exams = { bank, replays }, says: string[] = [], pair = { old, new: fresh };
  const put = async (step?: string, more: object = {}): Promise<number> => { let id = 0; says.push(await ask(settings, uses.list(), exams, { ...pair, commit: COMMIT, step, ...more }, async (_, plan) => (id = uses.ask(plan)))); return id; };
  const go = (id: number): Promise<boolean> => work(openMeter(uses.file, id, "model-day"), exams, new AbortController().signal, (line) => says.push(line));
  const step = async (name?: string, more: object = {}): Promise<boolean> => { const id = await put(name, more); uses.answer(id, true, "owner"); return go(id); };
  const seen = () => look(settings, uses.list(), exams, pair)!;
  /** The steps as far as the advice asks for them. */
  const whole = async () => { await step("first"), await step("efforts"); if (["confirm", "yours"].includes(seen().advice.do)) await step("confirm"); return seen().advice; };
  return { uses, exams, says, pair, put, go, step, seen, whole };
}

test("cheaper and as good: switch, at the effort that is cheapest without solving less", async () => {
  const d = day(made(efforts({ low: { gain: -0.45, cost: 0.5 }, medium: { cost: 0.55 }, high: {}, xhigh: { cost: 1.5 }, max: { cost: 2 }, usual: {} })).exam);
  await d.step("first"), await d.step("efforts");
  assert.deepEqual([d.seen().advice.do, d.seen().advice.effort, d.seen().change], ["confirm", "medium", []], "nothing is advised before it was tried again");
  await d.step("confirm");
  const seen = d.seen();
  assert.deepEqual([seen.advice.do, seen.advice.model, seen.advice.effort], ["switch", NEW, "medium"]);
  assert.deepEqual(seen.change, [`models: "claude": "${OLD}" becomes "${NEW}"`, 'efforts: "claude": null becomes "medium"']);
  assert.match(seen.advice.why.join("\n"), /solved \d+ of 80 with .* tokens in .* minutes, and model-a solved \d+ of 80 .*% fewer tokens[\s\S]*would most likely have been seen[\s\S]*Plain Claude Code on the new model did as well[\s\S]*Not run, or not to its end: the new model as reviewer/);
});

test("the same, or cheaper and worse: keep, and that says what it means", async () => {
  const same = await day(made(all({})).exam).whole();
  assert.deepEqual([same.do, same.model, same.effort], ["keep", OLD, null]);
  assert.match(same.why[0], /not shown, and not that there is no gain/);
  const worse = await day(made(all({ gain: -0.5, cost: 0.5 })).exam).whole();
  assert.equal(worse.do, "keep");
  assert.match(worse.why[0], /solved clearly fewer tasks|clearly worse in tasks solved/);
});

test("better and dearer is the owner's to weigh, with both numbers, before it was tried again and after", async () => {
  const d = day(made(all({ gain: 0.45, cost: 1.8 })).exam);
  await d.step("first"), await d.step("efforts");
  assert.match(d.seen().advice.why[0], /yours to weigh: .* That is not confirmed yet\.$/);
  await d.step("confirm");
  assert.equal(d.seen().advice.do, "yours");
  assert.match(d.seen().advice.why[0], /yours to weigh: \d+ of 80 solved against \d+ of 80, for \d+% more tokens and \d+% more minutes\.$/);
  assert.deepEqual(d.seen().change, []);
});

test("a gain that does not come back: keep", async () => {
  const m = made(all({ cost: 0.5 })), d = day(m.exam);
  await d.step("first"), await d.step("efforts");
  assert.equal(d.seen().advice.do, "confirm");
  m.truth = all({});
  await d.step("confirm");
  assert.equal(d.seen().advice.do, "keep");
  assert.match(d.seen().advice.why[0], /did not come back when it was tried again/);
});

test("the second try counts none of the runs that its level was picked by, though the names of the versions say nothing", async () => {
  const m = made(all({ cost: 0.5 })), d = day(m.exam);
  await d.step("first"), await d.step("efforts");
  const before = new Set(m.built);
  await d.step("confirm");
  assert.deepEqual([m.built.length - before.size, new Set(m.built).size], [200, m.built.length], "40 open tasks twice and 20 hidden ones once, on both sides");
  const [open, hidden] = (d.uses.list()[2].run as any).trials;
  assert.deepEqual([open.was.name, open.now.name, open.cases, open.times, open.after, open.hidden], ["old", "new", 1000, 2, 1, false]);
  assert.deepEqual([hidden.was, hidden.now, hidden.times, hidden.after, hidden.hidden], [open.was, open.now, 1, undefined, true]);
  assert.match(d.seen().steps[2].lines[0], /solved \d+ of 80/);
});

test("one model behind two names, or two behind one, gives no advice, and the model in use against itself says keep", async () => {
  const one = day(made(all({ cost: 0.5, ran: `${OLD}[1m]` })).exam);
  await one.step("first");
  assert.deepEqual([one.seen().advice.do, one.seen().advice.why[0]], ["unknown", `Both names led to one model, ${OLD}, so nothing was compared.`]);
  await one.step("efforts"), await assert.rejects(one.put("confirm"), /nothing to confirm. Both names/);
  const m = made(all({ cost: 0.5 })), two = day(m.exam);
  await two.step("first");
  m.truth = all({ cost: 0.5, ran: "model-c" });
  // The first step is told as it was when it ended.
  const before = m.exam.compared; m.exam = { ...m.exam }; Object.assign(two.exams, { replays: { ...m.exam, compared: (t: Trial<Version>) => { const c = before(t); return c && t.cases === 40 ? { ...c, now: { ...c.now, ran: [NEW] }, was: { ...c.was, ran: [t.was.plain ? NEW : OLD] } } : c; } } });
  await two.step("efforts");
  assert.match(two.seen().advice.why[0], /model-b ran on more than one model: model-b and model-c/);
  const self = await day(made(all({})).exam, { fresh: OLD }).whole();
  assert.equal(self.do, "keep");
  assert.match(self.why[0], /the model in use against itself, so there is nothing to switch to\. The numbers say so too/);
  const odd = day(made((v) => ({ cost: v.name === "new" ? 0.4 : 1 })).exam, { fresh: OLD });
  assert.equal((await odd.step("first"), odd.seen().advice).do, "keep");
  assert.match(odd.seen().advice.why[0], /By the numbers alone the answer would have been "confirm"/, "a rehearsal does not hide what went wrong");
});

test("of 60 days without a difference at most 3 say switch", async () => {
  let switched = 0;
  for (let seed = 1; seed <= 60; seed += 1) if ((await day(made(all({}), seed, { counts: false }).exam).whole()).do === "switch") switched += 1;
  assert.ok(switched <= 3, `${switched} of 60`);
});

test("without the past work every step says that it is not there yet, and nothing breaks", async () => {
  assert.deepEqual(examsOf({ ...project, name: "nothing" }), { bank: null, replays: null });
  const d = day(null);
  assert.deepEqual(d.seen().steps.map((s) => s.state), Array(4).fill("not there yet"));
  assert.equal(d.seen().advice.do, "unknown");
  for (const step of [undefined, "first", "confirm", "reviewers"]) await assert.rejects(d.put(step), /is not there yet/);
  assert.equal(d.uses.list().length, 0);
  assert.match(shown(d.seen()), /first: not there yet[\s\S]*Builders: No advice yet/);
  assert.equal(look(project, [], d.exams), null);
});

test("a step whose results are all there already is asked for with the least there is", async () => {
  const d = day({ ...made(all({})).exam, guess: () => ({ calls: 0, tokens: 0, hours: 0, from: "nothing is missing" }) });
  await d.put("first");
  assert.deepEqual(d.uses.list()[0].most, { calls: 20, tokens: 1, hours: 3 });
});

test("nothing runs without a yes, nor anything that ask did not make, and the limits are a third above the guess", async () => {
  const m = made(all({})), d = day(m.exam), id = await d.put();
  assert.equal(d.seen().steps[0].state, "waits for the owner's yes");
  assert.throws(() => d.go(id), /waits for [Tt]he owner's yes/);
  assert.throws(() => d.uses.answer(id, true, "session:1"), /only [Tt]he owner/);
  assert.deepEqual([m.built.length, d.uses.list()[0].most, (d.uses.list()[0].run as any).step], [0, { calls: 214, tokens: 213_334, hours: 3 }, "first"]);
  assert.match(d.says[0], /newer Claude Code[\s\S]*Most likely about 160 calls, 0\.2 million tokens and 2 hours, by made-up tasks\. .*may take less\.\nIt may use at most 214 calls/);
  const run = d.uses.list()[0].run as any, most = { calls: 9, tokens: 9, hours: 9 };
  for (const wrong of [{}, null, "x", { ...run, step: "other" }, { ...run, trials: [] }, { ...run, trials: run.trials.map((t: object) => ({ ...t, hidden: true })) }, { ...run, trials: [run.trials[0], { ...run.trials[1], cases: 999 }] }]) {
    if (wrong === null) continue;
    const other = d.uses.allow({ kind: "model-day", what: "A small look.", run: wrong, most }, "owner");
    await assert.rejects(d.go(other), /is none that model-day asks for/, JSON.stringify(wrong));
  }
  assert.equal(d.seen().steps[0].state, "waits for the owner's yes", "what is none of ours is not read");
  await assert.rejects(d.put("first", { commit: "abc" }), /--commit/);
  await assert.rejects(d.put("efforts", { step: "later" }), /--step is one of/);
  await assert.rejects(d.put("confirm"), /first and efforts did not run to the end/);
  d.uses.answer(id, false, "owner");
  assert.equal(d.seen().steps[0].state, "not asked for yet");
  assert.equal(m.built.length, 0);
});

test("an unknown cost asks for limits by hand and makes none up", async () => {
  const d = day(made(all({}), 1, { knows: false }).exam);
  await assert.rejects(d.put("first", { calls: 100, tokens: 1000 }), /--calls, --tokens and --hours/);
  await d.put("first", { calls: 100, tokens: 1000, hours: 5 });
  assert.deepEqual(d.uses.list()[0].most, { calls: 100, tokens: 1000, hours: 5 });
  assert.match(d.uses.list()[0].what, /its limits were set by hand/);
});

test("a run that stops at its limit is asked for again and repeats nothing, and only a step that ended counts", async () => {
  const m = made(all({ cost: 0.5 })), d = day(m.exam);
  assert.equal(await d.step("first", { calls: 50 }), false);
  assert.match(d.says.at(-1)!, /first is not done: run 1 has made its 50 calls\. 2 of its 2 comparisons lack results: .*Ask for this step again/);
  assert.deepEqual([m.built.length, d.seen().steps[0].state, d.seen().advice.do], [50, "stopped before its end", "unknown"]);
  assert.deepEqual([d.uses.list()[0].state, d.uses.list()[0].note], ["ended", "it has made its 50 calls"]);
  assert.throws(() => d.go(1), Spent, "its yes is used up");
  assert.equal(await d.step(), true);
  assert.deepEqual([m.built.length, new Set(m.built).size, d.uses.list().map((u) => u.state)], [120, 120, ["ended", "ended"]]);
  assert.deepEqual([d.seen().steps[0].state, d.seen().advice.do], ["done", "confirm"]);
  await assert.rejects(d.put("first"), /has its results already/);
  await d.step();
  assert.equal(m.built.length, 220, "the five efforts use the old model's results again");
});

test("a run is over with its hours, tokens or calls, and asking again puts a new one before the owner", async () => {
  const m = made(all({})), d = day(m.exam), id = await d.put("first");
  d.uses.answer(id, true, "owner");
  // It began five hours ago, and its limit is three.
  openMeter(d.uses.file, id, "model-day", () => Date.now() - 5 * 3_600_000);
  assert.throws(() => d.go(id), /has had its 3 hours/);
  assert.deepEqual([d.seen().steps[0].state, await d.put("first"), d.seen().steps[0].state], ["stopped before its end", id + 1, "waits for the owner's yes"]);
  // One that was killed after its last call never said that it has ended.
  d.uses.answer(id + 1, true, "owner");
  const killed = openMeter(d.uses.file, id + 1, "model-day");
  for (let n = killed.left().calls; n > 0; n -= 1) killed.begin();
  assert.equal(await d.put("first"), id + 2);
});

test("a run whose very last call took it over a limit has all its results, so the step is done", async () => {
  const m = made(all({})), d = day(m.exam);
  assert.equal(await d.step("first", { tokens: 120 }), true);
  assert.deepEqual([m.built.length, d.seen().steps[0].state, d.uses.list()[0].tokens], [120, "done", 120]);
});

test("a task that never shows anything holds up no day: once a further start brings nothing new it is left out, and that is told", async () => {
  const m = made(all({ cost: 0.5 }), 1, { silent: 1 }), d = day(m.exam), id = await d.put("first");
  d.uses.answer(id, true, "owner");
  assert.equal(await d.go(id), false);
  assert.match(d.says.at(-1)!, /^first is not done\. 2 of its 2 comparisons lack results: 1 of 40 cases, 1 of 40 cases\..*Start run 1 again to go on/);
  assert.deepEqual([d.seen().steps[0].state, d.seen().advice.do, d.seen().steps[0].lines[0].endsWith(" 1 case has no result yet.")], ["begun", "unknown", true]);
  const built = m.built.length;
  assert.equal(await d.go(id), true);
  assert.match(d.says.at(-1)!, /^first is done\. Left out, since they showed nothing again: 1 of 40 cases, 1 of 40 cases\./);
  assert.deepEqual([m.built.length, d.seen().steps[0].state], [built, "done"]);
  assert.match(d.seen().steps[0].lines[0], / 1 case is left out: one side or both gave no result for it\.$/);
  for (const step of ["efforts", "confirm"]) { const run = await d.put(step); d.uses.answer(run, true, "owner"); assert.deepEqual([await d.go(run), await d.go(run)], [false, true], step); }
  assert.equal(d.seen().advice.do, "switch");
  assert.equal(d.seen().advice.why.filter((w) => /1 case is left out/.test(w)).length, 3, "the first look, the second try and plain Claude Code, and the hidden ones lack none");
});

test("what a run leaves when its limit cut it off is ended by the next, also when all that is left shows nothing or takes more than was guessed", async () => {
  const m = made(all({ cost: 0.5 }), 1, { silent: 3 }), d = day(m.exam);
  assert.equal(await d.step("first", { calls: 131 }), false);
  assert.deepEqual([m.built.length, d.uses.list()[0].note], [113, "it has made its 131 calls"], "all but one build, and what shows nothing");
  assert.equal(await d.step("first"), false);
  assert.deepEqual([d.uses.list()[1].most, m.built.length], [{ calls: 40, tokens: 40_000, hours: 8 }, 114]);
  assert.equal(await d.go(2), true, d.says.at(-1));
  // One build is left. It was guessed at one call, and its limit is what one that goes wrong now and then may take.
  const few = made(all({})), one = day(few.exam);
  await one.step("first", { calls: 119 }), await one.put("first");
  assert.deepEqual(one.uses.list()[1].most, { calls: 20, tokens: 20_000, hours: 40 });
});

test("more than a tenth is too many to leave out: the step stays open and says why", async () => {
  for (const [silent, done] of [[4, true], [5, false]] as const) {
    const m = made(all({ cost: 0.5 }), 1, { silent }), d = day(m.exam), id = await d.put("first");
    d.uses.answer(id, true, "owner");
    assert.deepEqual([await d.go(id), await d.go(id)], [false, done], `${silent} of 40`);
    if (done) continue;
    assert.equal(await d.go(id), false);
    assert.match(d.says.at(-1)!, /This start brought nothing new, and more than a tenth of the cases is too many to leave out\. Find out first why they show nothing/);
    assert.deepEqual([d.seen().steps[0].state, d.uses.list()[0].state], ["begun", "yes"]);
    // What broke them is mended, and the same run ends what it lacks.
    m.silent = 0;
    assert.deepEqual([await d.go(id), d.seen().steps[0].state], [true, "done"]);
  }
  // The same for changes that no reviewer reads to the end.
  for (const [left, done] of [[4, true], [5, false]] as const) {
    const d = day(null, { bank: readers({}, { left }) }), id = await d.put("reviewers");
    d.uses.answer(id, true, "owner");
    assert.deepEqual([await d.go(id), await d.go(id), d.seen().steps[3].state], [false, done, done ? "done" : "begun"]);
    if (done) for (const told of [d.seen().steps[3].lines[0], d.seen().reviewers.why[1]]) assert.match(told, /4 cases are left out: one side or both gave no result for them\./);
  }
});

test("a fault or a stop by hand leaves the yes, and the same run goes on", async () => {
  const m = made(all({})), d = day(m.exam), real = m.exam.run, id = await d.put("first");
  d.uses.answer(id, true, "owner");
  Object.assign(m.exam, { run: async () => { throw new Error("git broke"); } });
  await assert.rejects(d.go(id), /git broke/);
  const off = new AbortController(), half: Exam<Version, Compared>["run"] = async (t, meter, signal) => real(t, { ...meter, begin: () => { if (m.built.length === 30) off.abort(); signal.throwIfAborted(), meter.begin(); } }, signal);
  Object.assign(m.exam, { run: half });
  assert.equal(await work(openMeter(d.uses.file, id, "model-day"), d.exams, off.signal, (l) => d.says.push(l)), false);
  assert.match(d.says.at(-1)!, /it was stopped\..*Start run 1 again to go on/);
  assert.equal(d.seen().steps[0].state, "begun");
  Object.assign(m.exam, { run: real });
  assert.equal(await d.go(id), true);
  assert.equal(new Set(m.built).size, m.built.length);
});

test("a run that is cut off among the hidden cases is ended by a later one, nothing of half of them counts, and nothing is done twice", async () => {
  const m = made(all({ cost: 0.5 })), d = day(m.exam), hidden = () => m.built.filter((b) => b.includes(SECRET)).length;
  await d.step("first"), await d.step("efforts");
  const before = m.built.length, real = m.exam.run;
  assert.equal(await d.step("confirm", { calls: 171 }), false);
  assert.match(d.says.at(-1)!, /has made its 171 calls\. 1 of its 2 comparisons lack results: 15 of 20 cases\..*Ask for this step again/);
  assert.deepEqual([m.built.length - before, hidden()], [171, 11]);
  const half = d.seen();
  assert.deepEqual([half.steps[2].lines.at(-1), half.steps[2].state], ["15 hidden cases have no result yet", "stopped before its end"], "not even a sum of them");
  assert.deepEqual([half.advice.do, half.change, /hidden cases/i.test(half.advice.why.slice(0, -1).join())], ["confirm", [], false]);
  assert.match(half.advice.why.at(-1)!, /Not run, or not to its end: the second try, with the hidden cases/);
  // A fault among them says nothing that could name one. That they may not be asked names none, and is told in the words of exam.ts itself.
  let refused = "";
  hiddenOnce("other", "replay", [1, 2], { cases: 1, times: 1 });
  try { hiddenOnce("other", "replay", [1, 2], { cases: 2, times: 1 }); } catch (error) { refused = (error as Error).message; }
  const id = await d.put("confirm");
  d.uses.answer(id, true, "owner");
  assert.deepEqual([d.uses.list()[3].run, d.uses.list()[3].most.calls], [d.uses.list()[2].run, 39], "the same trials, and a guess of what is left");
  for (const [says, heard] of [[`${SECRET}-41 broke`, /^a fault in the hidden cases/], [refused, /^the hidden cases were asked about these two versions already$/]] as const) {
    Object.assign(m.exam, { run: async (t: Trial<Version>, meter: Meter, signal: AbortSignal) => { if (t.hidden) throw new Error(says); return real(t, meter, signal); } });
    await assert.rejects(d.go(id), (e: Error) => heard.test(e.message) && !e.message.includes(SECRET));
  }
  Object.assign(m.exam, { run: real });
  assert.equal(await d.go(id), true);
  assert.deepEqual([m.built.length - before, new Set(m.built).size, hidden(), d.seen().steps[2].state, d.seen().advice.do], [200, m.built.length, 40, "done", "switch"]);
});

test("a run that would ask hidden cases it may not ask is refused before the owner sees it", async () => {
  const d = day(made(all({ cost: 0.5 })).exam), commit = "c".repeat(40);
  await d.step("first", { commit }), await d.step("efforts", { commit });
  const best = d.seen().advice.effort, [, { was, now }] = trialsOf("confirm", d.pair, commit, null, best) as Trial<Version>[];
  hiddenOnce(project.name, "replay", [bare(now), bare(was)], { cases: 5, times: 1 });
  await assert.rejects(d.put("confirm", { commit }), /hidden cases were asked about these two versions already, and not as many as this step asks/);
  assert.equal(d.uses.list().length, 2);
});

test("the command says how it is used, shows what there is, and keeps to the yes and to a sign-in that no agent can read", async (t) => {
  const uses = new ModelUses(useFile("t")), at = join(dir, "harness.json"), signed = join(realpathSync(dir), "sign-in"), before = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; });
  const clone = join(dir, "clone"), commit = aClone(clone);
  mkdirSync(signed), writeFileSync(at, JSON.stringify({ name: "t", repo: "r", work: "w", models: { claude: OLD } }));
  uses.ask({ kind: "model-day", what: "A first look.", run: { step: "first", trials: trialsOf("first", { old: OLD, new: NEW }, commit, null, null), old: OLD, new: NEW }, most: { calls: 9, tokens: 9, hours: 9 } });
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/model-day.ts"), at, "show"], { encoding: "utf8" });
  assert.equal(status, 0, stderr), assert.match(stdout, /^model-b against model-a\n\nfirst: not there yet/);
  await assert.rejects(command([at, "ask", "--old", OLD]), /^Error: usage: node src\/model-day\.ts/);
  const run = [at, "run", "--ask", "1", "--sign-in"];
  await assert.rejects(command(run.slice(0, -1)), /usage:/);
  await assert.rejects(command([...run, tmpdir()]), /a Claude sign-in of its own/, "also for a step without hidden cases");
  assert.equal(uses.list()[0].began, null);
  await assert.rejects(command([...run, signed]), /say with --hamlet where a clone of Hamlet stands/, "before its hours begin");
  await assert.rejects(command([...run, signed, "--hamlet", dir]), /could not be unpacked from .*not a git repository/s);
  await assert.rejects(command([...run, signed]), /say with --hamlet/, "one that can't give the code is not kept");
  await assert.rejects(command([...run, signed, "--hamlet", clone]), /waits for [Tt]he owner's yes/);
  await assert.rejects(command([...run, signed]), /waits for [Tt]he owner's yes/, "it was named already");

  // The same command, in a program of its own, on past work that only waits: it says what it was given, and ends its agents before it ends.
  uses.answer(1, true, "owner");
  const script = join(dir, "run.ts");
  writeFileSync(script, `import { getPriority } from "node:os";
    import { command } from ${JSON.stringify(join(import.meta.dirname, "../src/model-day.ts"))};
    const replays = { guess: () => null, compared: () => null, run: (trial, meter, signal) => new Promise((_, stop) => {
      const agent = setInterval(() => {}, 1000);
      signal.addEventListener("abort", () => setTimeout(() => (clearInterval(agent), console.error("its agents are ended"), stop(signal.reason)), 50));
      console.log("at work", meter.id, process.env.CLAUDE_CONFIG_DIR, getPriority());
    }) };
    await command(process.argv.slice(2), () => ({ bank: null, replays }));`);
  await Promise.all((["SIGHUP", "SIGTERM", "SIGINT"] as const).map(async (signal) => {
    const child = spawn(process.execPath, ["--no-warnings", script, ...run, signed], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CLAUDE_CONFIG_DIR: tmpdir() } });
    const over = once(child, "close");
    let said = "", ends = "";
    child.stderr.on("data", (x) => { ends += x; });
    for await (const x of child.stdout) if (/at work .*\n$/.test((said += x))) child.kill(signal);
    assert.deepEqual([await over, ends], [[1, null], "its agents are ended\n"], `${signal}: ${said}`);
    assert.ok(said.startsWith(`first, 1 of 2\nat work 1 ${signed} 15\n`), `after the daily work of the machine: ${said}`);
    assert.match(said, /first is not done: it was stopped\..*Start run 1 again to go on/);
  }));
  assert.equal(uses.list()[0].state, "yes");
});

test("the reviewers get an answer of their own, and only their lines change by it", async () => {
  const d = day(null, { bank: readers({ tokens: 5e5 }) });
  await d.step("reviewers");
  assert.deepEqual([d.seen().advice.do, d.seen().reviewers.do, d.seen().change], ["unknown", "switch", ['reviewers, plain: "model": "model-r" becomes "model-b"']]);
  const same = day(null, { bank: readers({ tokens: 95e4 }) });
  await same.step("reviewers");
  assert.equal(same.seen().reviewers.do, "keep");
  assert.match(same.seen().reviewers.why[0], /^No gain was shown/);
  assert.deepEqual(trialsOf("reviewers", d.pair, "", null, null), [{ was: { name: "now" }, now: { name: "new", model: NEW }, hidden: false, cases: 1000, times: 3 }]);
});

test("a reviewer on another provider stays as it is: what is asked says so, and it does not spoil the answer", async () => {
  const settings = { ...project, reviewers: [...project.reviewers, { name: "second", provider: "codex", model: "gpt", focus: "", paths: [] }] } as Project;
  const d = day(null, { settings, bank: readers({ tokens: 5e5, ran: ["gpt-1", NEW] }, { was: { ran: ["gpt-1", "model-r"] } }) });
  await d.step("reviewers");
  assert.match(d.uses.list()[0].what, /On another provider than Claude, and so the same on both sides: second \(codex\)\./);
  assert.deepEqual([d.seen().reviewers.do, d.seen().change], ["switch", ['reviewers, plain: "model": "model-r" becomes "model-b"']]);
  const plain = day(null, { bank: readers({}) });
  await plain.put("reviewers");
  assert.doesNotMatch(plain.says[0], /another provider/);
});

test("steps on another commit, or beside another effort, are another day", async () => {
  const m = made(all({})), d = day(m.exam);
  await d.step("first");
  assert.equal((d.uses.list()[0].run as any).trials[0].was.commit, COMMIT);
  await d.step("efforts", { commit: undefined });
  assert.equal((d.uses.list()[1].run as any).trials[0].was.commit, COMMIT, "a later step takes the day's commit");
  await d.put("first", { commit: "b".repeat(40) });
  assert.deepEqual(d.seen().steps.map((s) => s.state), ["waits for the owner's yes", "not asked for yet", "not asked for yet", "not there yet"]);
  await assert.rejects(d.put("confirm", { commit: "b".repeat(40) }), /first and efforts did not run/);
});

// ---- What the service has of it ----

function service(exams?: Exams, uses = new ModelUses(join(dir, `${(file += 1)}.jsonl`))) {
  let now = 0, reads = 0;
  const store = new Store(":memory:", () => (now += 1)), every = store.all.bind(store), learning = new Learning(new Engine(store, RULES));
  // Each turn and review of the whole log, which is what takes long.
  store.all = (sql, ...args) => { if (sql.includes("'worker.review'")) reads += 1; return every(sql, ...args); };
  const part = modelDayPart({ engine: { store }, project, uses, learning } as unknown as Loop, exams && (() => exams));
  const turn = (model: string, type = "worker.turn"): void => { now += 100_000; [1, 2, 3].forEach(() => store.event(type, "s/t#1", { reviewer: "plain", setup: { provider: "claude", model, effort: "high", version: "1" } })); };
  let words = 0;
  const text = (): string => `${["parquet", "timezone", "invoice", "sidebar", "webhook", "migration"][(words += 1) - 1]} number${words} alpha${words}`;
  /** One that its test kept. */
  const kept = (measure = "failed-attempts"): number => { const id = learning.remember("lesson", text(), "orchestrator", measure); store.run("update memory set tested = case when tested is null then null else 'better' end, helped = 1 where id = ?", id); return id; };
  const testing = (): number[] => learning.tests.running().map((m) => m.id), end = (id: number): void => void store.run("update memory set tested = 'better' where id = ?", id);
  return { store, part, turn, kept, testing, end, learning, reads: () => { const n = reads; reads = 0; return n; }, later: (ms: number) => { now += ms; }, page: () => part.page!(new URLSearchParams()) as any, tap: (by: string) => callTool(part.tools!, "test_lessons_again", {}, by) };
}

test("the page has nothing to say until there is something, and then only sums, never a hidden case", async () => {
  assert.deepEqual(service().page(), {});
  const m = made(all({ cost: 0.5 })), d = day(m.exam, { bank: readers({}) }), s = service(d.exams, d.uses);
  for (const step of ["first", "efforts", "confirm", "reviewers"]) {
    await d.step(step);
    const text = JSON.stringify(s.page());
    assert.ok(!text.includes(SECRET) && !text.includes("open-1"), step);
  }
  const { day: seen } = s.page();
  assert.deepEqual([seen.said, seen.steps.map((x: any) => x.state), seen.reviewers.said], ["Switch to it", Array(4).fill("done"), "Keep the old one"]);
  assert.equal(seen.missed, MISSED);
  assert.ok(m.built.some((b) => b.includes(SECRET)) && !JSON.stringify([d.says, d.uses.list()]).includes(SECRET));
});

test("a lesson proven before the builders' model changed is unproven, and without a change none is", () => {
  const s = service(), a = s.kept();
  s.turn("model-a");
  assert.deepEqual(s.page(), {}, "the first model there is no change");
  for (const model of ["model-r", "model-s"]) s.turn(model, "worker.review");
  s.turn("model-a");
  assert.deepEqual(s.page(), {}, "nor is another one for a reviewer");
  s.turn("model-b");
  const planner = s.kept("plan-gaps");
  s.kept();
  assert.deepEqual([s.page().lessons.map((l: any) => l.id), s.page().cannot], [[a], []]);
  s.turn("model-c");
  assert.deepEqual([s.page().lessons.map((l: any) => l.id), s.page().cannot.map((l: any) => l.id)], [[a, planner + 1], [planner]]);
  s.store.run("update memory set state = 'retired' where id = ?", a);
  assert.deepEqual(s.page().lessons.map((l: any) => l.id), [planner + 1]);
});

test("the page reads the whole log again when a builder's turn has ended, and not each minute, and once for all that it says", () => {
  const s = service();
  [1, 2, 3, 4].forEach(() => s.kept()), s.turn("model-a");
  assert.deepEqual([s.page(), s.reads()], [{}, 1], "also where no model was changed");
  s.turn("model-b");
  assert.equal(s.page().lessons.length, 4);
  assert.equal(s.reads(), 1);
  for (let i = 0; i < 5; i += 1) s.later(61_000), s.page();
  assert.equal(s.reads(), 0);
  s.turn("model-c"), s.page(), s.page();
  assert.equal(s.reads(), 1);
  s.tap("owner"), s.reads();
  assert.deepEqual([s.page().tapped, s.reads()], [true, 1]);
  s.part.looked!();
  assert.equal(s.reads(), 1);
});

test("a day that goes on beside the service is looked at again each minute", async () => {
  const m = made(all({ cost: 0.5 })), d = day(m.exam), s = service(d.exams, d.uses), id = await d.put("first"), solved = () => s.page().day.steps[0].lines[0] ?? "";
  d.uses.answer(id, true, "owner");
  const real = m.exam.run, off = new AbortController();
  Object.assign(m.exam, { run: async (t: Trial<Version>, meter: Meter, signal: AbortSignal) => real(t, { ...meter, begin: () => { if (m.built.length === 30) off.abort(); signal.throwIfAborted(), meter.begin(); } }, signal) });
  assert.equal(s.page().day.steps[0].state, "may be run");
  await work(openMeter(d.uses.file, id, "model-day"), d.exams, off.signal, () => {});
  assert.match(solved(), /solved \d+ of 15 /);
  Object.assign(m.exam, { run: async (t: Trial<Version>, meter: Meter, signal: AbortSignal) => { await real(t, meter, signal); if (t.was.plain) throw new Error("git broke"); } });
  await assert.rejects(d.go(id), /git broke/);
  s.later(61_000);
  assert.match(solved(), /solved \d+ of 40 /);
});

test("they go back into their test by the owner's own tap alone, three at a time, and the next when one ends", () => {
  const s = service(), ids = [1, 2, 3, 4, 5].map(() => s.kept());
  s.turn("model-a"), s.turn("model-b");
  for (const by of ["session:1", "relay:1", "orchestrator"]) assert.throws(() => s.tap(by), /only [Tt]he owner/, by);
  assert.deepEqual(toolList(s.part.tools!), [], "the orchestrator is not told of it");
  s.part.looked!();
  assert.deepEqual([s.testing(), s.page().tapped], [[], false], "nothing begins by itself");
  assert.match(String(s.tap("owner")), /^3 went into a test/);
  assert.deepEqual([s.testing(), s.page().tapped, s.page().lessons.length], [ids.slice(0, 3), true, 2]);
  s.part.looked!();
  assert.equal(s.testing().length, 3);
  s.end(ids[0]), s.part.looked!();
  assert.deepEqual(s.testing(), [ids[1], ids[2], ids[3]]);
  [1, 2, 3].forEach((i) => s.end(ids[i])), s.part.looked!();
  assert.deepEqual(s.testing(), [ids[4]]);
  s.end(ids[4]), s.part.looked!();
  assert.deepEqual([s.testing(), s.page()], [[], {}]);
  assert.throws(() => s.tap("owner"), /no lesson waits/);
  // A tap for this model is none for the next one.
  s.turn("model-c"), s.part.looked!();
  assert.deepEqual([s.testing(), s.page().lessons.length, s.page().tapped], [[], 5, false]);
  s.learning.tests.switch(false, "owner");
  assert.throws(() => s.tap("owner"), /switched off/);
});
