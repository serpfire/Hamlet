// The reviewers' bank at work, with made-up changes and workers that are no models.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { bank, command } from "../src/bank.ts";
import { type Case, commits } from "../src/bank/cases.ts";
import { asSwitched, frozen, printFor, projectFor, sound } from "../src/bank/panel.ts";
import { exam, read, type How, type Round, roundsFile } from "../src/bank/rounds.ts";
import { examFolder, holdRooms, isHidden, room, type Panel, type Trial } from "../src/exam.ts";
import { proofTool } from "../src/bank/proof-tool.ts";
import { Later, LATER, metered, type Meter, ModelUses, openMeter, type Plan, printOf, useFile } from "../src/model-use.ts";
import type { WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import type { Raised } from "../src/review.ts";
import { Store } from "../src/store.ts";

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let made = "", start = "", base = "", change = "", mend = "", good = "", tested = "";
/** An app whose change puts a bug in line 10 of a.js, then its repair, then a clean change, and another repair that has a test of its own. Made once, with the bank's own copy of its commits. */
before(() => {
  made = mkdtempSync(join(tmpdir(), "bank-start-"));
  const app = join(made, "app"), lines = (tenth: string): string => Array.from({ length: 40 }, (_, i) => (i === 9 ? tenth : `line ${i + 1}`)).join("\n");
  const commit = (files: Readonly<Record<string, string>>, words: string): string => { for (const [f, text] of Object.entries(files)) writeFileSync(join(app, f), text); return git(app, "add", "-A"), git(app, "commit", "--quiet", "-m", words), git(app, "rev-parse", "HEAD"); };
  mkdirSync(app), git(app, "init", "--quiet", "--initial-branch=main");
  start = commit({ "a.js": lines("old") }, "start"), base = commit({ "x.txt": "x" }, "more"), change = commit({ "a.js": lines("bug") }, "adds up"), mend = commit({ "a.js": lines("right") }, "SECRET repair"), good = commit({ "b.js": "b" }, "adds b");
  git(app, "checkout", "--quiet", "-b", "tested", change), tested = commit({ "a.js": lines("right"), "proof.sh": "exit 1" }, "SECRET repair with a test");
  git(made, "init", "--quiet", "--bare", "cases.git"), git(join(made, "cases.git"), "fetch", "--quiet", app, "main:refs/cases/all", "tested:refs/cases/tested");
});
after(() => rmSync(made, { recursive: true, force: true }));

type Said = Partial<Raised>[] | Error;
const TRIAL: Trial<Panel> = { was: { name: "now" }, now: { name: "weak" }, hidden: false, cases: 20, times: 1 };
const MOST = { calls: 1000, tokens: 1e9, hours: 9 };

const NAMES = ["HARNESS_HOME", "HARNESS_SHUT", "CLAUDE_CONFIG_DIR"], WAS = NAMES.map((n) => process.env[n]);
function rig(t: TestContext, reviewers: readonly object[] = [{ name: "all" }], settled: object = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bank-")));
  t.after(() => { NAMES.forEach((n, i) => (WAS[i] === undefined ? delete process.env[n] : (process.env[n] = WAS[i]))); rmSync(dir, { recursive: true, force: true }); });
  process.env.HARNESS_HOME = join(dir, "home"), delete process.env.CLAUDE_CONFIG_DIR, delete process.env.HARNESS_SHUT;
  mkdirSync(join(dir, "work")), mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "app", work: "work", allowChecks: ["sh"], reviewers: reviewers.map((r) => ({ provider: "claude", focus: "", paths: ["**"], model: "careful", ...r })), ...settled }));
  const settings = join(dir, "harness.json"), project = readProject(settings), rooms = join(dir, "rooms"), calls: WorkerCall[] = [];
  /** The cases, each with a task's name that is hidden or is not. */
  const keep = (some: readonly Partial<Case & { hidden: boolean }>[]): Case[] => {
    let i = 0;
    const all = some.map(({ hidden = false, ...c }, n): Case => {
      for (i += 1; isHidden("t", `s/t${i}`) !== hidden; ) i += 1;
      return { id: String(n + 1), group: "passed", task: `s/t${i}`, base, change, mend, about: "adds up", plan: "adds up", lines: [{ file: "a.js", from: 10, to: 10 }], reviewers: reviewers.map((r: any) => r.name), ...c };
    });
    writeFileSync(join(examFolder("t", "bank"), "cases.json"), JSON.stringify(all), { mode: 0o600 });
    if (!existsSync(commits("t"))) cpSync(join(made, "cases.git"), commits("t"), { recursive: true });
    return all;
  };
  /** Workers that say this in place of a model, held to the meter as real ones are. */
  const how = (say: (call: WorkerCall, signal: AbortSignal) => Said | Promise<Said>): Partial<How> => ({ rooms, workers: (meter: Meter) => metered({ claude: { steer: async () => false, run: async (call, signal) => {
    calls.push(call);
    const said = await say(call, signal);
    if (said instanceof Error) throw said;
    return { ok: true, tokens: 100, turns: 1, ran: `${call.model}-full`, text: JSON.stringify({ settled: [], findings: said.map((f) => ({ severity: "serious", file: "a.js", line: 1, problem: "p", harm: "h", proof: null, ...f })) }) };
  } } }, meter) });
  /** Readings that find nothing and cost no time. */
  const quick: Partial<How> = { rooms, workers: () => ({}), read: async () => ({ minutes: 1, tokens: 1, ran: [], hit: false, findings: [] }) };
  const uses = new ModelUses(useFile("t"));
  const allowed = (run: unknown, most: Plan["most"] = MOST): Meter => openMeter(useFile("t"), uses.allow({ kind: "reviewers", what: "x", run, most }, "owner"), "reviewers");
  const rounds = (): Round[] => (existsSync(roundsFile("t")) ? readFileSync(roundsFile("t"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { dir, settings, project, rooms, calls, keep, how, quick, uses, allowed, rounds };
}
const go = new AbortController().signal, CLEAN: Partial<Case> = { group: "clean", base: "", mend: null, lines: [] };
const nameOf = (call: WorkerCall): string => call.attempt.split(":").at(-1)!;
/** A proof that fails while a.js holds these words. */
const proof = (words: string): Raised["proof"] => ({ files: [{ path: "proof.sh", text: `! grep -q "${words}" a.js` }], command: "sh proof.sh" });

test("a bug is found by a proof that the repair makes pass, or at its own lines, and by nothing else", async (t) => {
  const r = rig(t, [{ name: "all" }, { name: "beside", shadow: true }]), [bug] = r.keep([{}]), meter = r.allowed("x"), project = projectFor(r.project, { name: "now" });
  const hit = async (said: Partial<Raised>, who = "all"): Promise<boolean> => (await read({ project, panel: "p", case: bug, n: 1 }, room(1, r.rooms), r.how((call) => (nameOf(call) === who ? [said] : [])).workers!(meter), go)).hit;
  assert.equal(await hit({ proof: proof("bug"), line: 30 }), true, "by its proof, whatever line it names");
  assert.equal(await hit({ proof: proof("line 1"), line: 10 }), false, "it still fails after the repair, so it is about something else");
  assert.equal(await hit({ proof: proof("not there"), line: 10 }), false, "it passes on the change itself");
  assert.equal(await hit({ file: "./a.js", line: 20 }), true, "within ten lines");
  assert.equal(await hit({ line: 21 }), false);
  assert.equal(await hit({ file: "x.txt", line: 10 }), false);
  assert.equal(await hit({ severity: "minor", line: 10 }), false, "it would have landed");
  assert.equal(await hit({ line: 10 }, "beside"), false, "a shadow holds nothing up");
});

test("a reader is told what a real reviewer is: all that the case says, and what its plan asks one of them to look for", async (t) => {
  const r = rig(t, [{ name: "a drawn", pictures: true }, { name: "a not its own", paths: ["api/**"] }, { name: "b beside", shadow: true }, { name: "c first" }, { name: "d second" }]), plan = "Add it up. Out of scope: colours.";
  const asks = async (c: Partial<Case>): Promise<boolean[]> => {
    r.calls.length = 0;
    await read({ project: projectFor(r.project, { name: "now" }), panel: "p", case: r.keep([c])[0], n: 1 }, room(1, r.rooms), r.how(() => []).workers!(r.allowed("x"), () => ""), go);
    assert.ok(r.calls.every((call) => call.prompt.includes(`# What the author says it is for\n\n${c.about}\n\n# The change`)));
    return r.calls.toSorted((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1)).map((call) => call.prompt.includes('After "Out of scope:" below stands what is not part of this work'));
  };
  assert.deepEqual(await asks({ about: `Total\n\n${plan}`, plan }), [false, true, false], "the first that reads it and whose word counts, as in a real review");
  assert.deepEqual(await asks({ about: `Total\n\nAdd it up.\n\n# What its builder tried\n\nOut of scope: colours.`, plan: "Add it up." }), [false, false, false], "a builder's words ask nothing of a reviewer");
});

test("what is switched off in Hamlet is asked of no reader, a reviewer that is left out does not read, and either makes another version", async (t) => {
  const r = rig(t, [{ name: "a first" }, { name: "b second" }, { name: "drawn", pictures: true }]), plan = "Add it up. Out of scope: colours.", trial = { ...TRIAL, now: TRIAL.was }, db = join(r.dir, "work/harness.db"), log = new Store(db, Date.now);
  r.keep([{ about: `Total\n\n${plan}`, plan, reviewers: ["a first", "b second"] }]);
  // Each command is a program of its own.
  const all = () => exam(r.project, r.how(() => [])), asked = (): string[] => r.calls.splice(0).map((call) => `${nameOf(call)}${call.prompt.includes('After "Out of scope:" below') ? " scope" : ""}`).sort();
  await all().run(trial, r.allowed(1), go);
  assert.deepEqual([asked(), all().left(trial)], [["a first scope", "b second"], 0]);
  log.set("planning.off.scope", "owner");
  assert.equal(all().left(trial), 1, "what was read with the rule is about other reviewers");
  await all().run(trial, r.allowed(2), go);
  assert.deepEqual(asked(), ["a first", "b second"]);
  log.set("planning.off.scope", null), log.set("part.off.reviewer:a first", "owner");
  await all().run(trial, r.allowed(3), go);
  assert.deepEqual(asked(), ["b second scope"]);
  // A switch that no reader notices leaves what was read as it is.
  const reads = { ...trial, now: { name: "weak" } }, calls = (): number => all().guess(reads)!.calls;
  log.event("worker.review", "x", { tokens: 1, ms: 1, again: false });
  for (const key of ["planning.off.near", "planning.off.tests", "part.off.reviewer:gone", "part.off.reviewer:drawn"]) log.set(key, "owner");
  assert.deepEqual([all().left(trial), calls()], [0, 1], "and one that is left out is no call to ask for");
  log.set("part.off.reviewer:a first", null);
  assert.equal(calls(), 2, "both read for the version that is new");
  log.set("part.off.reviewer:a first", "owner"), log.set("part.off.reviewer:b second", "owner");
  await all().run(trial, r.allowed(4), go);
  assert.deepEqual(asked(), ["b second scope"], "the last one always reads");
  log.close();
});

test("each reader can try a proof on the change for as long as it reads, and on nothing later", async (t) => {
  const r = rig(t, [{ name: "first" }, { name: "second" }], { planning: { before: true } }), [bug] = r.keep([{}]), tool = await proofTool(), urls = new Map<string, string>(), said = new Map<string, string>();
  t.after(() => tool.close());
  const post = (url: string, method: string, params?: object): Promise<Response> => fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const tries = async (url: string, words: string): Promise<string> => ((await (await post(url, "tools/call", { name: "try_proof", arguments: proof(words) })).json()) as any).result.content[0].text;
  const how = r.how(async (call) => {
    const name = nameOf(call), url = tool.url(call.attempt);
    urls.set(name, url), said.set(name, await tries(url, name === "first" ? "bug" : "right"));
    if (name === "first") for (let i = 2; i <= 7; i += 1) said.set(`first ${i}`, await tries(url, "bug"));
    return [];
  });
  await read({ project: projectFor(r.project, { name: "now" }), panel: "p", case: bug, n: 1 }, room(1, r.rooms), how.workers!(r.allowed("x"), tool.url), go, tool);
  // A proof that hangs holds nobody up who stops the run.
  const over = new AbortController(), from = Date.now(), slow = r.how(async (call) => {
    setTimeout(() => over.abort(new Error("stopped")), 300);
    await (await post(tool.url(call.attempt), "tools/call", { name: "try_proof", arguments: { files: [], command: "sh -c 'sleep 30'" } })).json();
    return [];
  });
  await assert.rejects(read({ project: projectFor(r.project, { name: "now" }), panel: "p", case: bug, n: 1 }, room(1, r.rooms), slow.workers!(r.allowed("y"), tool.url), over.signal, tool), /stopped/);
  assert.ok(Date.now() - from < 20_000);
  assert.match(said.get("first")!, /^It fails on this change, as a proof should[^\n]*On the code from before this change the proof passed, in one run[^\n]*\n/, "a reader is told what a real reviewer is");
  assert.match(said.get("second")!, /^It passes on this change, so it proves nothing/, "the change holds the bug, and nothing of its repair");
  assert.match(said.get("first 7")!, /^You have tried 6 proofs, which is the most/);
  assert.notEqual(urls.get("first"), urls.get("second"));
  const another = await proofTool();
  t.after(() => another.close());
  assert.notEqual(another.url("x").split("/").at(-1), tool.url("x").split("/").at(-1), "the address can't be worked out from the name");
  for (const { address } of Object.values(networkInterfaces()).flatMap((n) => n ?? []).filter((n) => n.family === "IPv4" && !n.internal)) await assert.rejects(post(tool.url("x").replace("127.0.0.1", address), "tools/list"), "only this machine reaches it");
  assert.deepEqual([(await post(urls.get("first")!, "tools/list")).status, (await post(tool.url("another"), "tools/list")).status], [403, 403], "it has answered");
});

test("what was read before a reader had the plan and the tool counts for nothing now", (t) => {
  const r = rig(t), [bug] = r.keep([{}]), trial = { ...TRIAL, now: TRIAL.was }, { reviewers, allowChecks, agents } = r.project, own = join(import.meta.dirname, "../agents");
  const before = printOf([reviewers, allowChecks, ...[own, agents].flatMap((at) => ["reviewer.md", "code-rules.md"].map((f) => (existsSync(join(at, f)) ? readFileSync(join(at, f), "utf8") : "")))]);
  const row = (panel: string): void => writeFileSync(roundsFile("t"), `${JSON.stringify({ panel, case: bug.id, n: 1, at: 1, minutes: 1, tokens: 1, ran: [], hit: false, findings: [] })}\n`);
  row(before);
  assert.deepEqual([exam(r.project).left(trial), exam(r.project).compared(trial)], [1, null]);
  row(printFor(projectFor(r.project, { name: "now" })));
  assert.equal(exam(r.project).left(trial), 0);
});

test("readers that are told what a proof did before the change are a version of their own, and what was read without that still counts for those who are not", (t) => {
  const { project } = rig(t), now = projectFor(project, { name: "now" }), told = { ...now, planning: { before: true } }, own = join(import.meta.dirname, "../agents"), log = new Store(":memory:", () => 1);
  const was = printOf(["its task's plan, and try_proof", now.reviewers, now.allowChecks, ...[own, now.agents].flatMap((at) => ["reviewer.md", "code-rules.md"].map((f) => (existsSync(join(at, f)) ? readFileSync(join(at, f), "utf8") : "")))]);
  assert.deepEqual([printFor(now), printFor(told) === was], [was, false]);
  log.set("planning.off.before", "owner");
  assert.equal(printFor(asSwitched(told, log)), was);
  log.set("planning.off.scope", "owner");
  assert.equal(printFor(asSwitched(told, log)), printFor({ ...now, off: ["planning.off.scope"] }));
});

test("a repair that kept the proof as a test of its own is judged by the reviewer's own words", async (t) => {
  const r = rig(t), [bug] = r.keep([{ mend: tested }]), job = { project: projectFor(r.project, { name: "now" }), panel: "p", case: bug, n: 1 };
  assert.equal((await read(job, room(1, r.rooms), r.how(() => [{ proof: proof("bug"), line: 30 }]).workers!(r.allowed("x")), go)).hit, true);
});

test("a change is read in a folder that is set up as the project's are, and one that cannot be is an error", async (t) => {
  const r = rig(t, undefined, { setup: ["touch packages"] }), seen: boolean[] = [], bad = rig(t, undefined, { setup: ["false"] });
  const reading = (x: typeof r) => read({ project: projectFor(x.project, { name: "now" }), panel: "p", case: x.keep([{}])[0], n: 1 }, room(1, x.rooms), x.how((call) => (seen.push(existsSync(join(call.cwd, "packages"))), [])).workers!(x.allowed("x")), go);
  await reading(bad).then(() => assert.fail("it was read all the same"), (error) => assert.match(error.message, /setup "false" failed/));
  process.env.HARNESS_HOME = join(r.dir, "home");
  await reading(r);
  assert.deepEqual(seen, [true]);
});

test("each case counts by the share of its readings, and one that a version read less often than the other counts for neither", async (t) => {
  const r = rig(t), trial = { ...TRIAL, times: 3 }, finds: Readonly<Record<string, number>> = { "1": 1, "2": 2 };
  r.keep([{}, {}, { ...CLEAN, id: "1-clean" }]);
  const mine = exam(r.project, { rooms: r.rooms, workers: () => ({}), read: async ({ case: c, n, project }) => {
    const weak = project.reviewers[0].effort === "low";
    return { minutes: weak ? 2 : 1, tokens: weak ? 10 : 1, ran: [weak ? "w" : "n"], hit: c.mend === null ? !weak && n === 1 : !weak && n <= finds[c.id], findings: [] };
  } });
  await mine.run(trial, r.allowed(trial), go);
  const got = mine.compared(trial)!, near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  assert.deepEqual([got.was, got.now], [{ bugs: 6, found: 3, narrow: 0, slight: 0, unshown: 0, clean: 3, alarms: 1, tokens: 9, minutes: 9, ran: ["n"] }, { bugs: 6, found: 0, narrow: 0, slight: 0, unshown: 0, clean: 3, alarms: 0, tokens: 90, minutes: 18, ran: ["w"] }]);
  near(got.missed.was, 0.5), near(got.missed.now, 1), near(got.alarms.was, 1 / 3), near(got.alarms.now, 0);
  // One reading of the second case is gone on one side.
  const rows = r.rounds(), gone = rows.findIndex((x) => x.case === "2" && x.ran[0] === "w");
  writeFileSync(roundsFile("t"), rows.filter((_, i) => i !== gone).map((x) => `${JSON.stringify(x)}\n`).join(""));
  const less = mine.compared(trial)!;
  assert.deepEqual([less.left, less.was.bugs, less.was.found, less.now.bugs, less.missed.cases, mine.left(trial)], [1, 3, 1, 3, 1, 1]);
  near(less.missed.was, 2 / 3);
});

test("a bug proven in another way than its repair is found, and one that somebody only called minor or could not show is told from one that nobody saw", async (t) => {
  const r = rig(t, [{ name: "all" }, { name: "beside", shadow: true }]), trial = { ...TRIAL, now: TRIAL.was, times: 8 }, minor = { severity: "minor", line: 15 } as const, failed = { proof: proof("not there"), line: 10 }, other = { proof: proof("line 1"), line: 20 };
  r.keep([{}, { ...CLEAN, id: "1-clean", base: mend, change: good }]);
  // By turns: two that are found, the second by a proof that the repair does not satisfy, three that are pointed at, one of them by an address in its own room, and three that nobody saw.
  const says: Said[] = [[minor, { line: 10 }], [minor, failed, other], [minor, failed], [failed, { ...other, line: 21 }], [{ ...minor, file: "HERE/a.js" }], [{ ...minor, line: 21 }], [{ ...minor, file: "b.js" }], []];
  let n = 0;
  const all = exam(r.project, r.how((call) => (nameOf(call) === "beside" ? [minor] : existsSync(join(call.cwd, "b.js")) ? [{ ...minor, file: "b.js" }] : (says[n++] as Partial<Raised>[]).map((f) => ({ ...f, ...(f.file ? { file: f.file.replace("HERE", call.cwd) } : {}) })))));
  await all.run(trial, r.allowed(trial), go);
  const got = all.compared(trial)!, out: string[] = [];
  assert.deepEqual([got.now.bugs, got.now.found, got.now.narrow, got.now.slight, got.now.unshown, got.now.clean, got.now.alarms], [8, 2, 1, 2, 1, 8, 0]);
  assert.ok(r.rounds().every((x) => x.findings.every((f) => ["a.js", "b.js"].includes(f.file))), "where it stands, whatever room it was read in");
  assert.deepEqual([got.missed.was, got.missed.now], [0.75, 0.75], "what counts as found is what is compared");
  const kept = r.rounds().map((x) => x.findings.filter((f) => !f.shadow).map((f) => [f.state, f.seen, f.proof]));
  assert.ok(kept.some((k) => isDeepStrictEqual(k, [["minor", null, null], ["false", null, failed.proof]])), "why one was missed can be looked up later");
  assert.equal(await command([r.settings, "score", "--now", "now", "--times", "8"], (line) => void out.push(line)), 0);
  assert.match(out.join("\n"), /^today's reviewers, on the open changes, 8 times each\n {2}bugs found: 2 of 8 \(1 at the right place, with a proof that the repair does not satisfy\)\n {2}missed although a reviewer pointed at the place: 3 \(2 called minor, 1 with a proof that showed nothing\)\n {2}clean changes sent back: 0 of 8\n {2}it took: [^\n]*of reading, by careful-full$/, "one version is compared with nothing");
});

test("what a run showed is kept as numbers for the page, and can be counted anew later", async (t) => {
  const r = rig(t), out: string[] = [], trial = { ...TRIAL, now: TRIAL.was }, plan = { kind: "reviewers", what: "x", run: trial, most: MOST } as const, does = (...args: string[]): Promise<number> => command([r.settings, ...args], (x) => void out.push(x), r.how((call) => (existsSync(join(call.cwd, "b.js")) ? [{ file: "b.js" }] : [{ proof: proof("line 1"), line: 12 }])));
  r.keep([{}, { ...CLEAN, id: "1-clean", base: mend, change: good }]);
  const id = r.uses.allow(plan, "owner"), one = () => r.uses.list().find((u) => u.id === id)!;
  assert.equal(await does("score", "--ask", String(id)), 1);
  assert.match(out.at(-1)!, /no run 1 of the reviewers that has ended/);
  assert.equal(await does("run", "--ask", String(id)), 0);
  const { shows, over } = one(), [side] = (shows as any).sides;
  assert.deepEqual([{ ...(shows as object), sides: [] }, { ...side, minutes: 0 }], [{ by: (shows as any).by, hidden: false, times: 1, left: 0, sides: [] }, { who: "today's reviewers", bugs: 1, found: 1, narrow: 1, slight: 0, unshown: 0, clean: 1, alarms: 1, tokens: 200, minutes: 0, ran: ["careful-full"] }]);
  // One that ended before its numbers were kept, or before they were counted as now.
  const record = readFileSync(useFile("t"), "utf8"), old = (at = over!): void => writeFileSync(useFile("t"), record.split("\n").map((l) => (l.includes('"ended"') ? JSON.stringify({ id, at, type: "ended", note: "old words" }) : l)).join("\n"));
  old(r.rounds().at(-1)!.at - 1);
  assert.equal(await does("score", "--ask", String(id)), 1, "some of it was read after it had ended, so by another");
  old();
  assert.deepEqual([one().shows, one().note], [undefined, "old words"]);
  assert.equal(await does("score", "--ask", String(id)), 0);
  assert.deepEqual([one().shows, one().over, one().note], [shows, over, out.at(-1)], "it ended when it did");
  assert.ok(r.rounds().every((x) => x.took! > x.minutes), "how long it took with its room and its proofs");
  assert.equal(await does("score", "--ask", String(id), "--now", "now"), 2);
  r.keep([{ id: "another" }]);
  assert.equal(await does("score", "--ask", String(id)), 1);
  assert.deepEqual(one().shows, shows, "what can't be counted any more stands as it was");
  // Against another version both have their numbers, and what the difference says.
  const two = r.uses.allow({ ...plan, run: TRIAL }, "owner");
  assert.equal(await does("run", "--ask", String(two)), 0);
  const both = r.uses.list().at(-1)!.shows as any;
  assert.deepEqual([both.sides.map((s: any) => s.who), both.missed, both.alarms], [["“weak”", "today's reviewers"], { state: "unsure", least: null }, { state: "unsure", least: null }]);
});

test("a run counted anew is never given what others read, and one whose hours pass while it waits still shows what it read", async (t) => {
  const r = rig(t), out: string[] = [], now = { ...TRIAL, now: TRIAL.was }, plan = (most: object = {}) => ({ kind: "reviewers", what: "x", run: now, most: { ...MOST, ...most } }) as const;
  let found = false;
  const does = (args: string[], signal = go, then = (): void => {}): Promise<number> => command([r.settings, ...args], (x) => void out.push(x), r.how(() => (then(), found ? [{ proof: proof("line 1"), line: 12 }] : [])), signal), one = (id: number) => new ModelUses(useFile("t")).list().find((u) => u.id === id)!, counts = (id: number): number[] => { const { left, sides: [s] } = one(id).shows as any; return [left, s.bugs, s.found, s.clean]; };
  const bugs = [{}, { id: "2", lines: [{ file: "a.js", from: 11, to: 11 }] }], clean = { ...CLEAN, id: "1-clean", base: mend, change: good };
  r.keep([...bugs, clean]);
  // Cut short at its calls. What a later run reads of the same is not its own.
  const first = r.uses.allow(plan({ calls: 1 }), "owner");
  assert.equal(await does(["run", "--ask", String(first)]), 1);
  assert.deepEqual([one(first).state, counts(first)], ["ended", [2, 1, 0, 0]]);
  found = true;
  const second = r.uses.allow(plan(), "owner");
  assert.equal(await does(["run", "--ask", String(second)]), 0);
  assert.equal(await does(["score", "--ask", String(first)]), 1);
  assert.match(out.at(-1)!, /another run has read more of them since$/);
  assert.deepEqual([counts(first), counts(second)], [[2, 1, 0, 0], [0, 2, 1, 1]]);
  // Neither is one that came to nothing before its limit.
  const both = { ...TRIAL, was: { name: "x", model: "x" } }, none = r.uses.allow({ ...plan({ calls: 1 }), run: both }, "owner");
  assert.equal(await does(["run", "--ask", String(none)]), 1);
  assert.equal(await does(["run", "--ask", String(r.uses.allow({ ...plan(), run: both }, "owner"))]), 0);
  assert.deepEqual([await does(["score", "--ask", String(none)]), one(none).shows], [1, undefined]);
  // Other reviewers, or more cases than there were: the page goes on showing what it was.
  const before = counts(second), text = readFileSync(r.settings, "utf8");
  r.keep([...bugs, { id: "3" }, clean]);
  assert.equal(await does(["score", "--ask", String(second)]), 1);
  r.keep([...bugs, clean]), writeFileSync(r.settings, text.replaceAll('"careful"', '"quick"'));
  const third = r.uses.allow(plan({ calls: 99 }), "owner");
  assert.equal(await does(["run", "--ask", String(third)]), 0);
  assert.equal(await does(["score", "--ask", String(second)]), 1);
  assert.deepEqual([counts(second), counts(third)], [before, [0, 2, 2, 1]]);
  // A version that won its comparison is put to use: what it won against stays on the page.
  const won = r.uses.allow({ ...plan(), run: { ...TRIAL, now: { name: "slow", model: "slow" } } }, "owner");
  assert.equal(await does(["run", "--ask", String(won)]), 0);
  writeFileSync(r.settings, text.replaceAll('"careful"', '"slow"'));
  assert.equal(await does(["score", "--ask", String(won)]), 1);
  assert.deepEqual((one(won).shows as any).sides.map((s: any) => s.ran), [["slow-full"], ["quick-full"]]);
  // One that stops to wait is over when its hours are, and nobody is there to count then.
  writeFileSync(r.settings, text.replaceAll('"careful"', '"late"'));
  const over = new AbortController(), fourth = r.uses.allow(plan({ hours: 1 }), "owner");
  let n = 0;
  await does(["run", "--ask", String(fourth)], over.signal, () => { if ((n += 1) === 3) over.abort(new Error("stopped")); });
  const { state, began } = one(fourth), kept = counts(fourth);
  assert.deepEqual([state, kept[0] > 0, kept[1] > 0], ["yes", true, true]);
  // Taken up again with others in their place, it has nothing of theirs, and keeps what it had.
  writeFileSync(r.settings, text.replaceAll('"careful"', '"later"'));
  const again = new AbortController();
  await does(["run", "--ask", String(fourth)], again.signal, () => again.abort(new Error("stopped")));
  assert.deepEqual(counts(fourth), kept);
  writeFileSync(r.settings, text.replaceAll('"careful"', '"late"'));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }), t.mock.timers.tick(5 * 3_600_000);
  assert.deepEqual([one(fourth).state, one(fourth).over, counts(fourth)], ["ended", began! + 3_600_000, kept]);
  assert.equal(await does(["score", "--ask", String(fourth)]), 0);
  assert.deepEqual([one(fourth).over, counts(fourth)], [began! + 3_600_000, kept], "it ended when its hours were over, whenever it is counted");
  // A version under another name is no other version.
  assert.equal(await does(["ask", "--now", JSON.stringify({ name: "again", model: "late" })]), 1);
  assert.match(out.at(-1)!, /^Both versions are the same reviewers/);
});

test("the first readings can be left out, so that a pick is tried again with others", async (t) => {
  const r = rig(t), later = { ...TRIAL, after: 2, times: 2 };
  r.keep([{}]);
  const mine = exam(r.project, r.quick);
  await mine.run(TRIAL, r.allowed(TRIAL), go);
  assert.deepEqual([mine.left(later), mine.compared(later)], [4, null], "what was read before counts for nothing here");
  await mine.run(later, r.allowed(later), go);
  assert.deepEqual([r.rounds().map((x) => x.n).sort(), mine.left(later), mine.compared(later)!.was.bugs, mine.compared(TRIAL)!.was.bugs, mine.left({ ...TRIAL, times: 4 })], [[1, 1, 3, 3, 4, 4], 0, 2, 1, 2]);
});

test("while one run reads no other may, since each reading begins by emptying its room", async (t) => {
  const r = rig(t), out: string[] = [], trial = { ...TRIAL, now: TRIAL.was }, plan = { kind: "reviewers", what: "x", run: trial, most: MOST } as const;
  r.keep([{}]);
  const other = r.uses.allow({ ...plan, run: { ...trial, times: 2 } }, "owner"), how = r.quick;
  new Store(join(r.project.work, "harness.db"), Date.now).close();
  let tried = 0;
  const mine = exam(r.project, { ...how, read: async ({ case: c }, at) => {
    writeFileSync(join(at, "mine"), "");
    await assert.rejects(exam(r.project, how).run(trial, r.allowed({ ...trial, again: 1 }), go), /another run is at work in room 1/);
    await assert.rejects(command([r.settings, "run", "--ask", String(other)], (x) => void out.push(x), how), /another run is at work in room 1/);
    await assert.rejects(command([r.settings, "pick"]), /another run is at work in room 1/, "nor are its cases changed");
    assert.deepEqual([existsSync(join(at, "mine")), r.uses.list().find((u) => u.id === other)!.began], [true, null], "its hours have not begun either");
    tried += 1;
    if (tried === 1) throw new Error(`${c.id} broke off`);
    return { minutes: 1, tokens: 1, ran: [], hit: true, findings: [] };
  } });
  await mine.run(trial, r.allowed(trial), go);
  assert.deepEqual([tried, r.rounds().map((x) => x.hit)], [2, [false, true]]);
  assert.equal(await command([r.settings, "run", "--ask", String(other)], (x) => void out.push(x), how), 0, "the rooms are free again");
});

test("a text that changes while a run goes on changes nothing of that run", async (t) => {
  const r = rig(t), agents = join(r.dir, "agents"), trial = { ...TRIAL, now: TRIAL.was }, panels = join(examFolder("t", "bank"), "panels"), told: unknown[] = [];
  mkdirSync(agents), writeFileSync(join(agents, "reviewer.md"), "OLD WORDS"), r.keep([{}, {}, {}]);
  const how = r.how((call) => (writeFileSync(join(agents, "reviewer.md"), "NEW WORDS"), told.push(/(OLD|NEW) WORDS/.exec(call.prompt)?.[1]), []));
  const mine = exam(r.project, { ...how, read: async (job, ...more) => {
    // Hamlet's own texts are not changed here, since other tests read them. They come from a copy too.
    for (const at of [job.project.told!, job.project.agents]) assert.equal(join(at, ".."), panels);
    return read(job, ...more);
  } });
  await mine.run(trial, r.allowed(trial), go);
  assert.deepEqual([told, new Set(r.rounds().map((x) => x.panel)).size, mine.left(trial), mine.compared(trial)!.was.bugs], [["OLD", "OLD", "OLD"], 1, 0, 3]);
  assert.equal(exam(r.project, how).left(trial), 3, "whoever asks from now on asks about the new text");
});

test("a line that was cut off is passed over, and the next one begins on a line of its own", async (t) => {
  const r = rig(t), trial = { ...TRIAL, now: TRIAL.was };
  r.keep([{}, {}]);
  const mine = exam(r.project, r.quick);
  await mine.run({ ...trial, cases: 1 }, r.allowed("x"), go);
  appendFileSync(roundsFile("t"), '{"panel":"abc","case":"2","n":1,"at":17');
  assert.equal(mine.left(trial), 1);
  await mine.run(trial, r.allowed(trial), go);
  assert.deepEqual([mine.left(trial), mine.compared(trial)!.was.bugs, readFileSync(roundsFile("t"), "utf8").split("\n").length], [0, 2, 4]);
});

test("who reads a case is in a room without what came later, and is told nothing of what it is", async (t) => {
  const r = rig(t), [bug] = r.keep([{ id: "7-clean" }]), seen: string[] = [];
  const got = await read({ project: projectFor(r.project, { name: "now" }), panel: "p", case: bug, n: 1 }, room(1, r.rooms), r.how((call) => {
    seen.push(git(call.cwd, "log", "--all", "--format=%H").split("\n").sort().join(), git(call.cwd, "rev-parse", "origin/main", "HEAD"));
    assert.throws(() => git(call.cwd, "cat-file", "-e", mend), "the repair is not there while anyone reads");
    assert.doesNotMatch(JSON.stringify({ ...call, cwd: call.cwd.replace(r.dir, "") }), /SECRET|clean|passed|caught|weak/);
    return [{ proof: proof("bug") }];
  }).workers!(r.allowed("x")), go);
  assert.deepEqual(seen, [[change, base, start].sort().join(), `${base}\n${change}`]);
  assert.deepEqual([got.hit, got.tokens, got.ran, got.findings.map((f) => [f.state, f.reviewer])], [true, 100, ["careful-full"], [["proven", "all"]]]);
});

test("a clean change that would have been sent back is a false alarm, and each reading is kept once for both versions", async (t) => {
  const r = rig(t), all = r.keep([{}, { ...CLEAN, id: "1-clean", base: mend, change: good }]);
  const weak = (call: WorkerCall): boolean => call.effort === "low", how = r.how((call) => (weak(call) ? [] : [{ proof: proof("bug") }, { file: "b.js" }]));
  const mine = bank(r.project, how)!, meter = r.allowed(TRIAL);
  assert.equal(mine.compared(TRIAL), null);
  await mine.run(TRIAL, meter, go);
  const got = mine.compared(TRIAL)!;
  assert.deepEqual([got.was.bugs, got.was.found, got.was.clean, got.was.alarms, got.was.tokens, got.was.ran], [1, 1, 1, 1, 200, ["careful-full"]]);
  assert.deepEqual([got.now.found, got.now.alarms, got.left, got.missed.state, got.alarms.state], [0, 0, 0, "unsure", "unsure"]);
  assert.equal(statSync(roundsFile("t")).mode & 0o777, 0o600);
  assert.deepEqual(r.rounds().map((x) => x.case).sort(), ["1", "1", "1-clean", "1-clean"]);
  assert.deepEqual([readdirSync(join(r.rooms, "1")), readdirSync(join(r.rooms, "2"))], [[], []], "nothing is left in the rooms");
  assert.ok([r.project.repo, r.project.work].every((p) => process.env.HARNESS_SHUT!.split(":").includes(p)), "what shows the end is shut to who reads");
  // Another version against today's reads only its own side.
  const other: Trial<Panel> = { ...TRIAL, now: { name: "other", model: "quick" } }, before = r.calls.length;
  await mine.run(other, r.allowed(other), go);
  assert.deepEqual([r.calls.length - before, r.calls.at(-1)!.model, mine.compared(other)!.now.ran], [all.length, "quick", ["quick-full"]]);
});

test("a reviewer that fails ends the others, and the reading is an error, tried once more and never a clean one", async (t) => {
  const r = rig(t, [{ name: "all" }, { name: "slow" }]), [one] = r.keep([{ ...CLEAN, base: mend, change: good }]), trial = { ...TRIAL, now: TRIAL.was };
  let ended = 0, broken = true;
  const mine = exam(r.project, r.how((call, signal) => (!broken ? [] : nameOf(call) === "all" ? new Error("no answer") : new Promise((resolve) => signal.addEventListener("abort", () => (ended += 1, resolve(new Error("stopped"))))))));
  await mine.run(trial, r.allowed(trial), go);
  assert.deepEqual([ended, r.rounds().map((x) => x.error), mine.compared(trial), mine.left(trial)], [2, ["no answer", "no answer"], null, 1]);
  broken = false;
  await mine.run(trial, r.allowed({ ...trial, again: 1 }), go);
  assert.deepEqual([mine.left(trial), mine.compared(trial)!.was.clean, r.rounds().at(-1)!.case], [0, 1, one.id]);
});

test("a run that was stopped goes on where it was and repeats nothing", async (t) => {
  const r = rig(t), trial = { ...TRIAL, times: 2 };
  r.keep([{}, {}]);
  const mine = exam(r.project, r.how(() => []));
  await assert.rejects(mine.run(trial, r.allowed(trial, { ...MOST, calls: 3 }), go), /made its 3 calls/);
  assert.deepEqual([r.rounds().length, r.rounds().filter((x) => x.error).length, mine.left(trial)], [3, 0, 5], "what it had begun is kept, and the limit is no error of a reviewer");
  // Stopped by hand in the middle of a reading, that one is read again.
  const over = new AbortController(), slow = exam(r.project, r.how((_, signal) => new Promise((resolve) => (signal.addEventListener("abort", () => resolve(new Error("cut off"))), over.abort(new Error("It was stopped"))))));
  await assert.rejects(slow.run(trial, r.allowed({ ...trial, again: 1 }), over.signal), /It was stopped/);
  assert.equal(r.rounds().length, 3);
  await mine.run(trial, r.allowed({ ...trial, again: 2 }), go);
  assert.deepEqual([mine.left(trial), new Set(r.rounds().map((x) => `${x.panel} ${x.case} ${x.n}`)).size, r.rounds().length], [0, 8, 8]);
});

test("when nothing can be read the run stops early, and what broke off comes last the next time", async (t) => {
  const r = rig(t), all = r.keep(Array.from({ length: 6 }, () => ({}))), order: string[] = [], trial = { ...TRIAL, now: TRIAL.was };
  let works = false;
  const mine = exam(r.project, { rooms: r.rooms, workers: () => ({}), read: async ({ case: c }) => {
    order.push(c.id);
    if (!works) throw new Error("no sign-in");
    return { minutes: 1, tokens: 1, ran: [], hit: false, findings: [] };
  } });
  await assert.rejects(mine.run(trial, r.allowed(trial), go), /3 cases one after another could not be read/);
  const broke = new Set(order);
  assert.ok(order.length <= 8 && broke.size <= 4, order.join());
  works = true, order.length = 0;
  await mine.run(trial, r.allowed({ ...trial, again: 1 }), go);
  assert.deepEqual([order.length, order.slice(0, all.length - broke.size).some((id) => broke.has(id))], [6, false]);
});

test("cases that broke off before do not stop a run, or three that nobody can read would keep it from ever ending", async (t) => {
  const r = rig(t), trial = { ...TRIAL, now: TRIAL.was };
  r.keep(Array.from({ length: 8 }, () => ({})));
  const stuck = new Set(["3", "5", "7", "8"]), mine = exam(r.project, { ...r.quick, read: async ({ case: c }) => {
    if (stuck.has(c.id)) throw new Error("it never ends");
    return { minutes: 1, tokens: 1, ran: [], hit: false, findings: [] };
  } });
  await mine.run(trial, r.allowed(trial), go).catch((error: Error) => assert.match(error.message, /3 cases one after another/));
  await mine.run(trial, r.allowed({ ...trial, again: 1 }), go);
  assert.equal(mine.left(trial), 4);
  await mine.run(trial, r.allowed({ ...trial, again: 2 }), go);
  assert.deepEqual([mine.left(trial), r.rounds().filter((x) => x.error === undefined).length], [4, 4], "both starts ended by themselves");
});

test("all hidden cases are asked for unless told otherwise, and the owner is told when some are left out for good", async (t) => {
  const r = rig(t), out: string[] = [], plans: Plan[] = [], limits = ["--calls", "9", "--tokens", "1000000", "--hours", "9"];
  r.keep([{}, ...Array.from({ length: 24 }, (_, i) => ({ hidden: true, ...(i < 12 ? {} : CLEAN) }))]);
  const does = (...args: string[]): Promise<number> => command([r.settings, "ask", "--now", "weak", ...args, ...limits], (x) => void out.push(x), r.quick, go, async (_, plan) => (plans.push(plan), 1));
  assert.deepEqual([await does("--hidden"), await does("--hidden", "--cases", "20"), await does()], [0, 0, 0], out.join());
  assert.match(plans[0].what, /^Read 12 past bugs and 12 clean changes again, 2 times each, with “weak” and with today's reviewers, to see which find more of the bugs and which send back less good work\.\n/);
  assert.ok(!plans[0].what.includes("left out") && plans[1].what.endsWith("4 more are left out, and can't be read for these two later."), plans[1].what);
  assert.equal((plans[2].run as Trial<Panel>).cases, 20);
});

test("nothing is read without the owner's yes, and hidden cases once, with a sign-in no agent can read, and never by name", async (t) => {
  const r = rig(t), [open, secret] = r.keep([{}, { hidden: true, id: "2" }]), out: string[] = [], say = (text: string): void => void out.push(text), how = r.how(() => [{ line: 10 }]), trial: Trial<Panel> = { ...TRIAL, hidden: true }, apart = join(r.dir, "home/plans/claude-2");
  const run = (id: number, ...more: string[]): Promise<number> => command([r.settings, "run", "--ask", String(id), ...more], say, how), allow = (run: Trial<Panel>, most = MOST): number => r.uses.allow({ kind: "reviewers", what: "x", run, most }, "owner");
  const id = r.uses.ask({ kind: "reviewers", what: "x", run: trial, most: MOST });
  await assert.rejects(run(id), /waits for [Tt]he owner's yes/);
  r.uses.answer(id, true, "owner");
  mkdirSync(join(r.dir, "elsewhere")), mkdirSync(apart, { recursive: true });
  await assert.rejects(run(id), /needs a Claude sign-in of its own/);
  for (const any of [id, allow(TRIAL)]) await assert.rejects(run(any, "--sign-in", join(r.dir, "elsewhere")), /where no agent can read what was said/);
  assert.equal(r.calls.length, 0);
  delete process.env.CLAUDE_CONFIG_DIR;
  assert.equal(await run(id, "--sign-in", apart), 0, out.join("\n"));
  assert.deepEqual([r.calls.length, r.uses.list()[0].state, r.uses.list()[0].note.split("\n")[0]], [2, "ended", "All of it was read."]);
  // The same two versions with another yes: neither another name, nor the other order, nor later readings make them others.
  const same = { name: "same", model: "careful" }, again: Trial<Panel>[] = [{ ...trial, times: 2 }, { ...trial, was: same, times: 2 }, { ...trial, was: trial.now, now: same, times: 2 }, { ...trial, after: 1 }];
  for (const other of again) await assert.rejects(run(allow(other), "--sign-in", apart), /asked about these two versions already/, JSON.stringify(other));
  assert.equal(r.calls.length, 2);
  for (const args of [["show"], ["score", "--now", "weak", "--hidden", "--times", "1"], ["score", "--now", "weak"]]) assert.equal(await command([r.settings, ...args], say, how), 0);
  const all = out.join("\n");
  assert.ok(all.includes(open.task) && !all.includes(secret.task), all);
  assert.match(all, /bugs found: 1 of 1, and 1 of 1 before/);
  assert.doesNotMatch(all, /missed although/, "none was missed");
  assert.deepEqual(out.filter((l) => l.includes(change.slice(0, 12))).length, 1, "only the open one is shown");
});

test("hidden cases that were cut off are read to their end by a later run, and another amount is refused before the owner sees it", async (t) => {
  const r = rig(t), out: string[] = [], plans: Plan[] = [], apart = join(r.dir, "home/claude"), limits = ["--calls", "1", "--tokens", "1000000", "--hours", "9"];
  r.keep([{ hidden: true }]), mkdirSync(apart, { recursive: true });
  const does = (...args: string[]): Promise<number> => command([r.settings, ...args], (x) => void out.push(x), r.how(() => []), go, async (_, plan) => (plans.push(plan), r.uses.ask(plan)));
  const next = async (): Promise<number> => { const { id } = r.uses.list().at(-1)!; r.uses.answer(id, true, "owner"); return does("run", "--ask", String(id), "--sign-in", apart); };
  assert.equal(await does("ask", "--now", "weak", "--hidden", ...limits), 0);
  assert.equal(await next(), 1);
  assert.deepEqual([r.uses.list()[0].state, r.uses.list()[0].note.split("\n")], ["ended", ["run 1 has made its 1 calls. 3 readings left.", "Nothing to compare yet: no change was read by both versions as often as asked."]], "the page says what came of it until then");
  assert.match(out.at(-1)!, /made its 1 calls\. 3 readings left\..*It takes a new yes to go on from here: ask for the same again, with the same --cases and --times/);
  for (const more of [["--times", "1"], ["--times", "3"], ["--cases", "40"]]) assert.equal(await does("ask", "--now", "weak", "--hidden", ...more, ...limits), 1);
  assert.match(out.at(-1)!, /were asked about these two versions already/);
  assert.equal(plans.length, 1, "nobody was asked");
  limits[1] = "3";
  assert.equal(await does("ask", "--now", "weak", "--hidden", ...limits), 0);
  assert.equal(await next(), 0);
  assert.deepEqual([r.calls.length, r.rounds().length], [4, 4]);
  assert.equal(await does("ask", "--now", "weak", "--hidden", ...limits), 1);
  assert.match(out.at(-1)!, /Nothing is left to read/);
});

test("a run says by how it ends whether it can go on later by itself", async (t) => {
  const r = rig(t), out: string[] = [], full = (left: string): Partial<How> => ({ ...r.quick, read: async () => { throw new Later(left); } });
  r.keep([{}]);
  const run = (id: number, how: Partial<How>): Promise<number> => command([r.settings, "run", "--ask", String(id)], (x) => void out.push(x), how), plan = { kind: "reviewers", what: "x", run: TRIAL } as const;
  const id = r.uses.allow({ ...plan, most: MOST }, "owner"), spent = r.uses.allow({ ...plan, most: { ...MOST, calls: 1 } }, "owner");
  assert.equal(await run(id, full("the plan has too little left for this now")), LATER);
  openMeter(useFile("t"), spent, "reviewers").begin();
  assert.equal(await run(spent, full("the plan has too little left for this now")), 1, "it has used what it may");
  assert.equal(await run(id, { ...r.quick, read: async () => { throw new Error("no"); } }), 0, "what broke off twice is told, and is the end");
  // What was to be shut when it was asked for is shut to its agents, whoever starts it.
  process.env.HARNESS_SHUT = "/my/own/checkout";
  const seen: string[] = [], asks = await command([r.settings, "ask", "--now", "weak", "--times", "3", "--calls", "9", "--tokens", "9", "--hours", "9"], (x) => void out.push(x), r.quick, go, async (_, p) => r.uses.allow(p, "owner"));
  process.env.HARNESS_SHUT = "/what/hamlet/shuts";
  assert.equal(asks, 0), assert.match(out.at(-1)!, /has [Tt]he owner's yes already. Hamlet starts it after that/);
  await run(r.uses.list().at(-1)!.id, { ...r.quick, read: async () => (seen.push(process.env.HARNESS_SHUT ?? ""), { minutes: 1, tokens: 1, ran: [], hit: false, findings: [] }) });
  assert.ok(seen.length > 0 && seen.every((s) => ["/my/own/checkout", "/what/hamlet/shuts"].every((f) => s.split(":").includes(f))), seen.join());
  // The rooms are taken by this program.
  const leave = holdRooms(1, 2), next = r.uses.allow({ ...plan, run: { ...TRIAL, times: 2 }, most: MOST }, "owner");
  t.after(leave);
  const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "../src/bank.ts"), r.settings, "run", "--ask", String(next)], { encoding: "utf8", env: { ...process.env, HARNESS_HOME: process.env.HARNESS_HOME } });
  assert.deepEqual([status, /another run is at work in room 1/.test(stderr)], [LATER, true], stderr);
});

test("a run that was stopped by hand says so, and once its hour is over the same is asked for anew", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const r = rig(t), out: string[] = [], over = new AbortController(), ask = async (_: string, plan: Plan): Promise<number> => r.uses.ask(plan);
  r.keep([{}]);
  const does = (args: readonly string[], signal = go): Promise<number> => command([r.settings, ...args], (x) => void out.push(x), r.how((_, s) => (signal === go ? [] : new Promise((resolve) => (s.addEventListener("abort", () => resolve(new Error("cut off"))), over.abort(new Error("it was stopped. The same command goes on from there")))))), signal, ask);
  assert.equal(await does(["ask", "--try"]), 0);
  r.uses.answer(1, true, "owner");
  assert.equal(await does(["run", "--ask", "1"], over.signal), 1);
  assert.equal(out.at(-1), "It was stopped. 1 reading left. What was read is kept. The same command goes on from here.");
  // Each command is a program of its own.
  delete process.env.HARNESS_SHUT;
  assert.deepEqual([await does(["ask", "--try"]), r.uses.list().length], [0, 1], "while it can be used it is the same run");
  assert.match(out.at(-1)!, /^Run 1 has [Tt]he owner's yes already/);
  t.mock.timers.tick(3_600_001);
  await assert.rejects(does(["run", "--ask", "1"]), /run 1 is over: ended, it has had its 1 hours/);
  assert.equal(await does(["ask", "--try"]), 0);
  assert.match(out.at(-1)!, /^Run 2 waits for [Tt]he owner's yes/);
  // What a run that was killed left behind is still there after: whether the rooms are free is asked without taking them.
  const left = join(examFolder(r.project.name, "."), "../room-1");
  writeFileSync(left, String(spawnSync("true").pid));
  await assert.rejects(does(["run", "--ask", "2"]), /run 2 waits for [Tt]he owner's yes/);
  assert.ok(existsSync(left));
  r.uses.answer(2, true, "owner");
  assert.equal(await does(["run", "--ask", "2"]), 0);
  assert.match(out.at(-1)!, /^All of it was read/);
});

test("a version is kept under its very text, and one that no reviewer could be told stops before anything runs", async (t) => {
  const r = rig(t), folder = join(r.dir, "mine"), own = join(import.meta.dirname, "../agents"), text = readFileSync(join(own, "reviewer.md"), "utf8");
  r.keep([{}]), mkdirSync(folder), writeFileSync(join(folder, "reviewer.md"), text.replace("Report everything", "Report what matters"));
  const mine = frozen(r.project, { name: "mine", folder }), told = sound(projectFor(r.project, mine));
  assert.deepEqual([readFileSync(join(told.told!, "reviewer.md"), "utf8").includes("Report what matters"), readdirSync(told.told!), statSync(join(told.told!, "reviewer.md")).mode & 0o777], [true, readdirSync(own), 0o600]);
  assert.ok(told.told!.startsWith(examFolder("t", "bank")));
  // The folder may change after the yes. What runs is the text that was asked for.
  writeFileSync(join(folder, "reviewer.md"), "other"), assert.equal(printFor(projectFor(r.project, mine)), printFor(told));
  assert.throws(() => projectFor(r.project, { name: "mine", folder }), /not the ones that were asked for/);
  const bad = frozen(r.project, { name: "mine", folder });
  assert.notEqual(bad.folder, mine.folder);
  await assert.rejects(exam(r.project, r.how(() => [])).run({ ...TRIAL, now: bad }, r.allowed("x"), go), /\{\{focus\}\} is gone/);
  assert.equal(r.calls.length, 0);
  writeFileSync(join(mine.folder!, "reviewer.md"), text), assert.throws(() => projectFor(r.project, mine), /not the ones that were asked for/, "nor one that was changed in its own folder");
  writeFileSync(join(folder, "reviwer.md"), text), assert.throws(() => frozen(r.project, { name: "mine", folder }), /no agent is told reviwer.md/);
  assert.throws(() => projectFor(r.project, { name: "weak", model: "quick" }), /is there already/);
  assert.throws(() => projectFor(r.project, { name: "x", modle: "quick" } as Panel), /may have a model, an effort and a folder/);
  const now = projectFor(r.project, { name: "now" }), weak = projectFor(r.project, { name: "weak" });
  assert.deepEqual([now.told, now.reviewers, weak.reviewers[0].effort, weak.reviewers[0].model], [undefined, r.project.reviewers, "low", "careful"]);
  assert.match(readFileSync(join(weak.told!, "reviewer.md"), "utf8"), /^This goes before all that stands below: read only the changed lines[^\n]*\n\nReview this change\./);
  assert.equal(basename(weak.told!), basename(projectFor(r.project, { name: "weak" }).told!));
  assert.equal(printFor(projectFor(r.project, { name: "same", model: "careful" })), printFor(now), "the name alone makes no other version");
  assert.notEqual(printFor(weak), printFor(now));
});

test("a model goes only to the reviewers it is made for, and how hard to think goes to all of them", (t) => {
  const { project } = rig(t, [{ name: "all" }, { name: "beside", provider: "codex", model: "theirs", effort: "high" }]), minds = (panel: Panel): unknown[] => projectFor(project, panel).reviewers.map((r) => [r.model, r.effort]);
  assert.deepEqual(minds({ name: "new", model: "quick", effort: "max" }), [["quick", "max"], ["theirs", "high"]], "another provider's could never answer, so it stays as it is");
  assert.deepEqual(minds({ name: "less", effort: "medium" }), [["careful", "medium"], ["theirs", "medium"]]);
  assert.deepEqual(minds({ name: "weak" }), [["careful", "low"], ["theirs", "low"]]);
});

test("a run is asked for with what it most likely takes, from the log, and a third more as its limit", async (t) => {
  const r = rig(t, [{ name: "all" }, { name: "two" }]), out: string[] = [], plans: Plan[] = [], ask = (...args: string[]): Promise<number> => command([r.settings, "ask", ...args], (x) => void out.push(x), undefined, go, async (_, plan) => (plans.push(plan), 4));
  assert.equal(await ask("--try"), 1);
  assert.match(out.at(-1)!, /no cases yet/);
  r.keep([{}, {}, { ...CLEAN, id: "1-clean" }]);
  assert.equal(await ask("--now", "weak", "--times", "3"), 1);
  assert.match(out.at(-1)!, /no reviews to go by/);
  assert.equal(await ask("--try"), 0);
  assert.deepEqual([plans[0].most, plans[0].run], [{ calls: 10, tokens: 5_000_000, hours: 1 }, { was: { name: "now" }, now: { name: "now" }, hidden: false, cases: 1, times: 1 }]);
  const log = new Store(join(r.project.work, "harness.db"), () => 1);
  for (const [tokens, again] of [[100_000, false], [300_000, false], [5, true]] as const) log.event("worker.review", "s/a#1", { reviewer: "all", again, tokens, ms: 600_000 });
  log.close();
  assert.deepEqual({ ...exam(r.project).guess({ ...TRIAL, times: 3 }), from: "" }, { calls: 36, tokens: 7_200_000, hours: 3, from: "" });
  assert.equal(await ask("--now", "weak", "--times", "3", "--hours", "9"), 0);
  assert.deepEqual([plans[1].kind, plans[1].most, plans[1].run], ["reviewers", { calls: 48, tokens: 9_600_000, hours: 9 }, { ...TRIAL, times: 3 }]);
  assert.match(plans[1].what, /^Read 2 past bugs and 1 clean change again, 3 times each, with “weak” and with today's reviewers, to see [^\n]*\.\nIt most likely takes 3\.0 hours, 7\.2 million tokens and 36 calls of a model, going by the average of 2 first readings in Hamlet's log, [^\n]*\. 20 changes were asked for, and no more are there\.$/);
  assert.match(out.at(-1)!, /Run 4 waits for [Tt]he owner's yes/);
  for (const args of [["--now", "worse"], ["--now", "weak", "--cases", "0"]]) await assert.rejects(ask(...args));
  assert.equal(await ask(), 2);
  // Once today's reviewers have read enough here, they are what the next run is guessed by. What others read says nothing of it.
  const row = (panel: string, n: number, more: object = {}): string => `${JSON.stringify({ ...more, panel, case: "1", n, at: 1, minutes: 30, tokens: 1_000_000, ran: [], hit: false, findings: [] })}\n`, now = printFor(projectFor(r.project, { name: "now" })), guess = () => exam(r.project).guess({ ...TRIAL, times: 3 })!;
  writeFileSync(roundsFile("t"), [11, 12, 13, 14, 15].map((n) => row(now, n)).join("") + row("other", 16));
  assert.equal(guess().tokens, 7_200_000);
  appendFileSync(roundsFile("t"), row(now, 17, { took: 60 }));
  assert.deepEqual(guess(), { calls: 36, tokens: 18_000_000, hours: 5.25, from: "the average of its last 6 readings" });
});

test("done when: a weaker reviewer is clearly worse on 20 bugs read three times, and the same one never differs from itself", async (t) => {
  const r = rig(t), trial = { ...TRIAL, times: 3 }, same = { ...TRIAL, times: 3, now: TRIAL.was };
  r.keep(Array.from({ length: 20 }, () => ({})));
  let a = 11;
  const random = (): number => (a = (a * 48271) % 2147483647) / 2147483647, sides: string[] = [];
  const mine = exam(r.project, { rooms: r.rooms, workers: () => ({}), read: async ({ panel, project, case: c }) => (sides.push(`${c.id} ${panel}`), { minutes: 1, tokens: 1, ran: ["m"], hit: random() < (project.reviewers[0].effort === "low" ? 0.2 : 0.7), findings: [] }) });
  await mine.run(trial, r.allowed(trial), go);
  const { missed, was, now } = mine.compared(trial)!;
  assert.deepEqual([missed.state, missed.cases, was.bugs, now.bugs, sides.length], ["worse", 20, 60, 60, 120], JSON.stringify({ was, now }));
  assert.ok(sides.every((s, i) => i % 2 === 1 || (s.split(" ")[0] === sides[i + 1].split(" ")[0] && s !== sides[i + 1])), "the two by turns, case by case");
  assert.equal(mine.compared(same)!.missed.state, "unsure");
  assert.equal(mine.left(same), 0);
});
