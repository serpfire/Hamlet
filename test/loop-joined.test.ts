// The parts of the improvement loop with each other: a day with a new model and a search on the real exam of past work, whose runs are
// written down here as if they had been done. No model is started, and no version of Hamlet.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { aClone } from "./a-clone.ts";
import { onlyMadeUp } from "./made-up-claude.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "joined-")));
process.env.HOME = dir;
delete process.env.HARNESS_HOME, delete process.env.HARNESS_SHUT, delete process.env.CLAUDE_CONFIG_DIR;
onlyMadeUp(join(dir, "bin"));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { examFolder, holdRooms, isHidden, NotNow, signIn } = await import("../src/exam.ts");
const { ask, command, examsOf, look, trialsOf, work } = await import("../src/model-day.ts");
const { ModelUses, openMeter, printOf, useFile, uses } = await import("../src/model-use.ts");
const { readProject } = await import("../src/project.ts");
const { HERE } = await import("../src/replay/version.ts");
const { cloneOf, command: replay } = await import("../src/replays.ts");
const { limitOf, main, search } = await import("../src/tries.ts");
type Version = Parameters<NonNullable<ReturnType<typeof examsOf>["replays"]>["run"]>[0]["was"];

const git = (...args: string[]): string => execFileSync("git", ["-C", join(dir, "clone"), "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim(), never = new AbortController().signal, OLD = "model-a", NEW = "model-b", pair = { old: OLD, new: NEW };
for (const f of ["src", "agents", "package.json", "package-lock.json"]) cpSync(join(HERE, f), join(dir, "clone", f), { recursive: true });
git("init", "-q"), git("add", "."), git("commit", "-qm", "the code");
const commit = git("rev-parse", "HEAD");
mkdirSync(join(dir, ".harness/sign-in"), { recursive: true }), signIn(join(dir, ".harness/sign-in"));

/** A project with this many cases that were made, and a way to write down what a version did with them. */
async function rig(name: string, open: number, hidden: number) {
  const at = examFolder(name, "replay"), file = join(dir, `${name}.json`), ids: Record<"open" | "hidden", string[]> = { open: [], hidden: [] };
  writeFileSync(file, JSON.stringify({ name, repo: "repo", work: "work", models: { claude: OLD } })), await cloneOf(name, [commit], join(dir, "clone"));
  for (let n = 1; ids.open.length < open || ids.hidden.length < hidden; n += 1) {
    const task = `s/t${n}`, list = ids[isHidden(name, task) ? "hidden" : "open"];
    if (list.length < (list === ids.open ? open : hidden)) list.push(task), appendFileSync(join(at, "cases.jsonl"), `${JSON.stringify({ task, title: "t", brief: "b", kind: "build", files: ["a.js"], checks: [], tests: ["a.test.js"], base: "1".repeat(40), sha: "2".repeat(40), landed: null, trouble: false, used: { calls: 2, tokens: 1000, minutes: 30 } })}\n`);
  }
  const did = ({ name: _, ...v }: Version, where: "open" | "hidden", ns: readonly number[], tokens: number): void => ids[where].forEach((task, i) => ns.forEach((n) => appendFileSync(join(at, "results.jsonl"), `${JSON.stringify({ version: printOf(v.plain ? { ...v, commit: undefined } : v), task, n, at: 1, solved: true, tokens: tokens * (1 + (i % 3) / 10), minutes: 10, ran: [(v.settings?.models as any)?.claude ?? OLD] })}\n`)));
  return { file, project: readProject(file), did, all: new ModelUses(useFile(name)) };
}

/** A day whose first two steps are done, with the new model at half the tokens. The efforts are not better than the usual one, and that step is only marked as done. */
async function day(name: string, open: number, hidden: number) {
  const it = await rig(name, open, hidden), { project, did, all } = it, exams = examsOf(project), yes = async (step?: string): Promise<number> => {
    await ask(project, all.list(), exams, { ...pair, commit, step }, async (_, plan) => all.ask(plan));
    const { id } = all.list().at(-1)!;
    return all.answer(id, true, "owner"), id;
  };
  const [first, beside] = trialsOf("first", pair, commit, null, null), was = first.was as Version, fresh = first.now as Version, told: string[] = [];
  did(was, "open", [1, 2, 3], 1000), did(fresh, "open", [1, 2, 3], 500), did(beside.was as Version, "open", [1], 800);
  assert.equal(await work(openMeter(useFile(name), await yes(), "model-day"), exams, never, (line) => told.push(line)), true);
  assert.equal(told.at(-1), "first is done. Look at it with show, and ask again for the next step.");
  for (const { now } of trialsOf("efforts", pair, commit, null, null)) did(now as Version, "open", [1], 700);
  openMeter(useFile(name), await yes("efforts"), "model-day").end("done");
  return { ...it, exams, yes, was, fresh };
}

test("a day with a new model goes through the real exam of past work to its advice, and asks nothing twice", async () => {
  const { project, did, all, exams, yes, was, fresh } = await day("day", 12, 6);
  assert.equal(exams.bank, null, "the reviewers' bank has no cases yet, and the builders' steps go on without it");
  did(was, "hidden", [1], 1000), did(fresh, "hidden", [1], 500);
  const last = await yes("confirm");
  assert.equal(await work(openMeter(useFile("day"), last, "model-day"), exams, never, () => {}), true);
  const seen = look(project, uses(useFile("day")), exams, pair)!;
  assert.deepEqual([seen.advice.do, seen.change], ["switch", [`models: "claude": "${OLD}" becomes "${NEW}"`]], seen.advice.why.join("\n"));
  await assert.rejects(ask(project, all.list(), exams, { ...pair, commit, step: "confirm" }, async () => 0), /has its results already/);
});

test("a day or a search that could not end is told of before anything is paid for", async () => {
  const { file: few, project, all } = await rig("few", 12, 4), said = await ask(project, all.list(), examsOf(project), { ...pair, commit }, async (_, plan) => all.ask(plan));
  assert.match(said, /As it stands this day can't be confirmed at its end: hidden cases need to be 5 or more, .* few has 4 for this\./);
  const { file, exams, yes, all: asked } = await day("too-few", 12, 4), before = asked.list().length;
  await assert.rejects(yes("confirm"), /hidden cases need to be 5 or more/);
  await assert.rejects(main([file, "ask", "--improvement", "1", "--commit", commit, "--cases", "10"], undefined, () => {}), /hidden cases need to be 5 or more/);
  assert.equal(asked.list().length, before, "neither is put before the owner");
  assert.equal(exams.replays!.cannot!({ was: { name: "a", commit }, now: { name: "b", commit }, hidden: false, cases: 10, times: 1 }), null);
  const most = { calls: 99, tokens: 1e6, hours: 99 }, confirm = asked.allow({ kind: "model-day", what: "x", run: { step: "confirm", trials: trialsOf("confirm", pair, commit, null, null), ...pair }, most }, "owner");
  await assert.rejects(work(openMeter(useFile("too-few"), confirm, "model-day"), exams, never, () => {}), /hidden cases need to be 5 or more/, "what names no case is said as it is");
  // A later step takes the day's commit, and the clone is tried for it too. The reviewers read past changes without another version of Hamlet, so no clone is asked for.
  writeFileSync(join(examFolder("few", "replay"), "hamlet"), "/gone");
  for (const [more, where] of [[[], "/gone"], [["--hamlet", "/nowhere"], "/nowhere"]] as const) await assert.rejects(command([few, "ask", "--old", OLD, "--new", NEW, ...more]), new RegExp(`could not be unpacked from ${where}`));
  rmSync(join(examFolder("too-few", "replay"), "hamlet"));
  const id = asked.ask({ kind: "model-day", what: "x", run: { step: "reviewers", trials: trialsOf("reviewers", pair, "", null, null), ...pair }, most: { calls: 1, tokens: 1, hours: 1 } }), signed = join(dir, ".harness/sign-in");
  await assert.rejects(command([file, "run", "--ask", String(id), "--sign-in", signed]), /waits for [Tt]he owner's yes/);
});

test("a clone of Hamlet is kept only when it can give the code, and no try is spent on one that cannot, or while another run is at work", async () => {
  const { file, project, did, all } = await rig("clone", 10, 6), kept = join(examFolder("clone", "replay"), "hamlet"), good = join(dir, "clone"), old = join(dir, "old"), tooOld = aClone(old, "nothing of it"), signed = join(dir, ".harness/sign-in");
  await assert.rejects(cloneOf("clone", [commit], "/nowhere/at/all"), /could not be unpacked from \/nowhere\/at\/all/);
  await assert.rejects(cloneOf("clone", [commit], old), /could not be unpacked/, "it does not hold this commit");
  await assert.rejects(cloneOf("clone", [tooOld], old), /is too old: it does not know HARNESS_SHUT/);
  assert.equal(readFileSync(kept, "utf8"), good, "the one before is still named");
  const run = { improvement: 1, commit, cases: 10, models: [NEW], efforts: [] }, id = all.allow({ kind: "search", what: "x", run, most: { calls: 99, tokens: 1e6, hours: 99 } }, "owner"), go = (...more: string[]) => main([file, "run", "--ask", String(id), "--sign-in", signed, ...more], undefined, () => {}), began = () => all.list().find((u) => u.id === id)!.began;
  await assert.rejects(go("--hamlet", "/nowhere/at/all"), /could not be unpacked/);
  // It can be named as a run is asked for too, and then the owner is not asked for one that could never start.
  const nowhere = ["--hamlet", "/nowhere/at/all"], asks = [() => main([file, "ask", "--improvement", "1", "--commit", commit, "--cases", "10", ...nowhere], undefined, () => {}), () => command([file, "ask", "--old", OLD, "--new", NEW, "--commit", commit, ...nowhere]), () => replay([file, "ask", "--was", commit, "--now", commit, "--cases", "5", ...nowhere], () => {}, never)];
  for (const one of asks) await assert.rejects(one(), /could not be unpacked from \/nowhere/);
  // Work that goes to another agent than Claude could not be counted.
  const codex = { ...project, reviewers: [{ name: "second", provider: "codex", focus: "f", paths: ["**"] }] } as unknown as typeof project, trial = { was: { name: "a", commit }, now: { name: "b", commit }, hidden: false, cases: 5, times: 1 };
  assert.match(examsOf(codex).replays!.cannot!(trial)!, /^clone gives work to codex, and here only Claude can be counted\./);
  assert.equal(examsOf(codex).replays!.cannot!({ ...trial, was: { ...trial.was, plain: true }, now: { ...trial.now, settings: { reviewers: [] } } }), null, "a version may go without them");
  await assert.rejects(main([file, "run", "--ask", "99", "--sign-in", signed, "--hamlet", "/nowhere"], undefined, () => {}), /no run 99/);
  assert.equal(readFileSync(kept, "utf8"), good, "nor one that was never tried, since no such run is there");
  // One that was good when it was named may be gone by now.
  writeFileSync(kept, "/gone"), await assert.rejects(go(), /could not be unpacked from \/gone/), writeFileSync(kept, good);
  let free = holdRooms(3);
  await assert.rejects(go(), /another run is at work in room 3/), free();
  assert.equal(began(), null, "its hours have not begun");

  // What only shows as a try begins ends the search and not the try, which the same run scores when it is started again.
  const best: Version = { name: "best", commit, settings: { models: { claude: NEW } } }, now: Version = { name: "now", commit }, tries = join(examFolder("clone", "."), "tries.jsonl"), said: string[] = [];
  const claude = { steer: async () => false, run: async () => ({ ok: true, text: JSON.stringify({ tries: [{ why: "it is faster", words: null, model: NEW, effort: null }] }), tokens: 5, turns: 1 }) };
  const seek = () => search({ project, exam: examsOf(project).replays!, claude, meter: openMeter(useFile("clone"), id, "search"), problem: "Too many tokens", cwd: dir, signal: never, offer: async () => 7, say: (line) => said.push(line) });
  free = holdRooms(3), await assert.rejects(seek(), (e) => e instanceof NotNow && /another run is at work/.test(e.message)), free();
  writeFileSync(kept, "/gone"), await assert.rejects(seek(), (e) => e instanceof NotNow && /could not be unpacked/.test(e.message)), writeFileSync(kept, good);
  assert.deepEqual([readFileSync(tries, "utf8").trim().split("\n").length, all.list().find((u) => u.id === id)!.state, said.filter((l) => /broke off/.test(l))], [1, "yes", []]);
  did(now, "open", [1], 1000), did(best, "open", [1], 400), did(now, "hidden", [1], 1000), did(best, "hidden", [1], 400);
  assert.match(await seek(), /^The best of 1 tries is suggested as an improvement, number 7/);
  // The program itself prints each line of a result once.
  all.allow({ kind: "replay", what: "x", run: { was: now, now: best, hidden: false, cases: 10, times: 1 }, most: { calls: 1, tokens: 1, hours: 1 } }, "owner");
  const { stdout } = spawnSync(process.execPath, ["--no-warnings", join(HERE, "src/replays.ts"), file, "show"], { encoding: "utf8" });
  assert.match(stdout, /^10 open and 6 hidden cases\.\nRun \d+: 10 open cases, once each, now against best\. .*\n  now: 10 of 10 runs solved.*\n  best: 10 of 10 runs solved.*\n  Not solved: .*\n  Tokens: .*\n  Minutes: .*\n$/);
});

test("what a search takes is told whole, also when the version of now has its runs already", async () => {
  const { project, did } = await rig("cost", 10, 10), exam = examsOf(project).replays!, run = { improvement: 1, commit, cases: 10, models: [], efforts: [] }, whole = { calls: 9 * 20 + 40 + 2, tokens: 9 * 10_000 + 20_000, hours: 8 * 5 + 5 };
  assert.deepEqual(limitOf(exam, run)!.likely, whole);
  did({ name: "now", commit }, "open", [1], 1000);
  assert.deepEqual([limitOf(exam, run)!.likely, limitOf(exam, run)!.most.hours], [whole, 135]);
});

test("a search picks its best version by the real exam, meets the hidden cases once and suggests it", async () => {
  const { project, did, all } = await rig("search", 10, 6), exam = examsOf(project).replays!, run = { improvement: 1, commit, cases: 10, models: [NEW], efforts: [] }, now: Version = { name: "now", commit }, best: Version = { name: "best", commit, settings: { models: { claude: NEW } } }, words: Version = { name: "words", commit, adds: { builder: "Read all of it first." } };
  did(now, "open", [1], 1000), did(best, "open", [1], 400), did(words, "open", [1], 1100), did(now, "hidden", [1], 1000), did(best, "hidden", [1], 400);
  const most = limitOf(exam, run)!.most, meter = openMeter(useFile("search"), all.allow({ kind: "search", what: "x", run, most }, "owner"), "search"), told: string[] = [];
  let asked = 0;
  const claude = { steer: async () => false, run: async () => ({ ok: true, text: JSON.stringify({ tries: (asked += 1) === 1 ? [{ why: "it is faster", words: null, model: NEW, effort: null }, { why: "it looks first", words: "Read all of it first.", model: null, effort: null }] : [] }), tokens: 5, turns: 1 }) };
  const end = await search({ project, exam, claude, meter, problem: "Too many tokens", cwd: dir, signal: never, offer: async (title) => (told.push(title), 7) });
  assert.match(end, /^The best of 2 tries is suggested as an improvement, number 7\. On the hidden past work the answer was: better$/);
  assert.deepEqual([told, exam.compared({ was: now, now: best, hidden: true, cases: 10, times: 1 })!.now.runs], [["Change the builder's model, as a search suggests"], 6]);
});
