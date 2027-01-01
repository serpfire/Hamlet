import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { once as heard } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { modelsOn, onlyMadeUp } from "./made-up-claude.ts";

// The rooms and the exam's folder lie in the home folder, so these tests have one of their own.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "again-")));
process.env.HOME = dir;
delete process.env.HARNESS_HOME, delete process.env.HARNESS_SHUT, delete process.env.CLAUDE_CONFIG_DIR;
const bin = join(dir, "bin");
onlyMadeUp(bin);
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { examFolder, hiddenFree, hiddenOnce, holdRooms, isHidden, signIn } = await import("../src/exam.ts");
const { guarded, ownHome, ROOMS } = await import("../src/exec.ts");
const { ModelUses, openMeter, printOf, Spent, useFile, uses } = await import("../src/model-use.ts");
const { readProject } = await import("../src/project.ts");
const { casesOf, commitsOf } = await import("../src/replay/cases.ts");
const { Processes } = await import("../src/processes.ts");
const { HERE } = await import("../src/replay/version.ts");
const { Store } = await import("../src/store.ts");
const { canStart, command, replays } = await import("../src/replays.ts");
type Trial = Parameters<NonNullable<ReturnType<typeof replays>>["run"]>[0];
type Version = Trial["was"];

type Files = Readonly<Record<string, string>>;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (at: string, files: Files): void => Object.entries(files).forEach(([path, text]) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text)));
const lines = (file: string): any[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const never = new AbortController().signal, SUM = "export const sum = (all) => all.reduce((n, x) => n + x);\n", RIGHT = SUM.replace("n + x", "n + x, 0");
const testOf = (body: string): string => `import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { sum } from "../src/sum.js";\ntest("it adds up", () => assert.equal(${body}));\n`;

/** Answers as Claude Code does, and does the work right but where its folder says otherwise of that brief: "wrong", or "down" for a service that breaks off. */
const FAKE = `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2), after = (k) => args[args.indexOf(k) + 1], say = (m) => console.log(JSON.stringify(m)), here = (f) => __dirname + "/" + f, build = after("--tools").includes("Write");
process.stdin.once("data", (d) => {
  const prompt = JSON.parse(d.toString().split("\\n")[0]).message.content, how = JSON.parse(fs.readFileSync(here("how.json"), "utf8")), as = how[Object.keys(how).find((b) => prompt.includes(b))];
  if (build) fs.appendFileSync(here("asked"), JSON.stringify(/Work \\S+ of the day/.exec(prompt)[0]) + "\\n");
  say({ type: "system", subtype: "init", session_id: after("--session-id"), model: "made-up-model" });
  if (as === "down") return say({ type: "result", is_error: true, errors: [prompt] });
  if (build) fs.writeFileSync("src/sum.js", as === "wrong" ? "export const sum = () => 7;\\n" : ${JSON.stringify(RIGHT)});
  if (build) fs.writeFileSync("tests/sum.test.js", ${JSON.stringify(testOf("sum([]), sum([])"))});
  say({ type: "result", num_turns: 1, usage: { input_tokens: 180, output_tokens: 20 }, ...(args.includes("--json-schema") ? { structured_output: { settled: [], findings: [] } } : { result: "Done." }) });
});
process.stdin.on("end", () => process.exit());
`;

let base = "", sha = "", fenced = "";
const repo = join(dir, "app/repo");
before(() => {
  put(bin, { claude: FAKE, "how.json": "{}" });
  assert.deepEqual(modelsOn(process.env.PATH!), [bin], "only the made-up one can be started");
  put(repo, { "package.json": `{"type":"module"}`, "src/sum.js": SUM, "tests/sum.test.js": testOf("sum([1, 2]), 3") });
  const next = (words: string): string => (git(repo, "add", "."), git(repo, "commit", "-qm", words), git(repo, "rev-parse", "HEAD"));
  git(repo, "init", "-q", "-b", "main"), (base = next("the start"));
  put(repo, { "src/sum.js": RIGHT, "tests/sum.test.js": testOf("sum([]), 0") }), (sha = next("the accepted change"));
  mkdirSync(join(ROOMS, "3"), { recursive: true });
  const [program, args] = guarded("true", [], join(ROOMS, "3")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  fenced = fence.status === 0 ? "" : `no fence can run here: ${fence.stderr.slice(0, 200)}`;
});

/** A project with this many made-up cases, open and hidden. */
function rig(name: string, open: number, hidden = 0) {
  const file = join(dir, "app", `${name}.json`), at = examFolder(name, "replay"), ids = { open: [] as string[], hidden: [] as string[] };
  put(dirname(file), { [`${name}.json`]: JSON.stringify({ name, repo: "repo", work: "work", allowChecks: ["node --test"], tests: [{ under: "tests/", run: "node --test --test-reporter=spec FILE" }], reviewers: [{ name: "reader", provider: "claude", focus: "what breaks", paths: ["**"] }], room: { loadPerCore: 1000, freeMemory: 0 } }) });
  git(dir, "init", "-q", "--bare", commitsOf(name)), git(repo, "push", "-q", commitsOf(name), `${sha}:refs/made/a/sha`);
  for (let n = 1; ids.open.length < open || ids.hidden.length < hidden; n += 1) {
    const task = `s/t${n}`, list = isHidden(name, task) ? ids.hidden : ids.open;
    if (list.length < (list === ids.open ? open : hidden)) list.push(task), appendFileSync(join(at, "cases.jsonl"), `${JSON.stringify({ task, title: `Work ${task} of the day`, brief: `Work ${task} of the day. An empty list has to add up to 0.`, kind: "build", files: ["src/sum.js", "tests/sum.test.js"], checks: ["node --test tests/sum.test.js"], tests: ["tests/sum.test.js"], base, sha, landed: null, trouble: false, used: { calls: 2, tokens: 1000 * n, minutes: 30 } })}\n`);
  }
  const all = new ModelUses(useFile(name)), results = join(at, "results.jsonl");
  return { name, file, at, ids, all, project: readProject(file), results,
    /** Writes down what a run showed. */
    did: (v: Version, task: string, n: number, more: object = {}): void => appendFileSync(results, `${JSON.stringify({ version: printOf(nameless(v)), task, n, at: 1, solved: true, tokens: 1000, minutes: 10, ran: ["made-up-model"], ...more })}\n`),
    meter: (trial: Trial, most: object = {}): ReturnType<typeof openMeter> => openMeter(useFile(name), all.allow({ kind: "replay", what: "x", run: trial, most: { calls: 50, tokens: 100_000, hours: 1, ...most } }, "owner"), "replay"),
    /** What claude does with each of these tasks. */
    how: (of: Readonly<Record<string, "wrong" | "down">>): void => (put(bin, { "how.json": JSON.stringify(Object.fromEntries(Object.entries(of).map(([task, as]) => [`Work ${task} of`, as]))) }), rmSync(join(bin, "asked"), { force: true })),
    asked: (): string[] => lines(join(bin, "asked")).map((w) => w.split(" ")[1]).sort() };
}
const version = (n: number, more: Partial<Version> = {}): Version => ({ name: `v${n}`, commit: String(n).repeat(40), ...more }), alone = (model?: string): Version => ({ name: "alone", commit: "", plain: true, ...(model ? { settings: { models: { claude: model } } } : {}) });
/** All that a version is. By this alone its results are known, and the hidden cases are asked once. Claude Code alone has no code of Hamlet's. */
const nameless = ({ name: _, commit, plain, ...v }: Version): object => (plain ? { ...v, plain } : { commit, ...v });
const trialOf = (was: Version, now: Version, cases: number, more: Partial<Trial> = {}): Trial => ({ was, now, hidden: false, cases, times: 1, ...more });

test("a version against itself shows no difference on 40 cases, and one that fails half of them is worse", () => {
  const r = rig("many", 40), exam = replays(r.project)!;
  let seed = 7;
  const dice = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  /** Each case is as hard as it is, and luck does the rest. */
  const does = (v: number, n: number, fails = (_: number): boolean => dice() < 0.2): void => r.ids.open.forEach((task, i) => r.did(version(v), task, n, { solved: !fails(i), tokens: Math.round(1e6 * (1 + (i % 7)) * (0.7 + 0.6 * dice())), minutes: 20 * (1 + (i % 5)) * (0.7 + 0.6 * dice()) }));
  const same = trialOf(version(1), version(1, { name: "the same under another name" }), 40), worse = trialOf(version(1), version(2), 40);
  assert.deepEqual([exam.compared(same), exam.left(same)], [null, 80]);
  does(1, 1);
  assert.deepEqual([exam.compared(same), exam.left(same)], [null, 40], "it needs runs of its own on each side, or it would be compared with the very same ones");
  does(1, 2), does(2, 1, (i) => i % 2 === 0);
  const c = exam.compared(same)!;
  assert.deepEqual([c.unsolved.state, c.tokens.state, c.minutes.state, c.left, c.was.runs, c.now.runs, exam.left(same)], ["unsure", "unsure", "unsure", 0, 40, 40, 0]);
  assert.ok(c.tokens.least! < Math.log(1.3) && c.unsolved.least! < 0.3, "and these cases would have shown a change of that size");
  const half = exam.compared(worse)!;
  assert.deepEqual([half.unsolved.state, half.now.solved, half.tokens.state, half.minutes.state], ["worse", 20, "unsure", "unsure"]);
  assert.equal(exam.compared(trialOf(version(2), version(1), 40))!.unsolved.state, "better");
  assert.ok(!/s\/t\d/.test(JSON.stringify([c, half])), "totals only");
  assert.equal(exam.compared(trialOf(version(1), version(3), 40)), null, "a case counts only with a result on both sides");
});

test("tokens and minutes are compared each by itself, and runs that are left out count for nothing", () => {
  const r = rig("each", 12), exam = replays(r.project)!, [was, slow, dear] = [version(1), version(2), version(3)];
  r.ids.open.forEach((task) => (r.did(was, task, 1), r.did(slow, task, 1, { minutes: 30 }), r.did(dear, task, 1, { tokens: 3000 })));
  const states = (now: Version, more: Partial<Trial> = {}): (string | number)[] => { const c = exam.compared(trialOf(was, now, 12, more))!; return [c.unsolved.state, c.tokens.state, c.minutes.state, c.now.runs]; };
  assert.deepEqual([states(slow), states(dear)], [["unsure", "unsure", "worse", 12], ["unsure", "worse", "unsure", 12]]);

  // The pick by the first run is tried again with the two after it, and those say the opposite.
  const again = trialOf(was, slow, 12, { after: 1, times: 2 });
  assert.deepEqual([exam.compared(again), exam.left(again)], [null, 48]);
  r.ids.open.forEach((task) => [2, 3].forEach((n) => (r.did(was, task, n, { minutes: 30 }), r.did(slow, task, n))));
  assert.deepEqual([states(slow, { after: 1, times: 2 }), exam.left(again), exam.left({ ...again, times: 3 })], [["unsure", "unsure", "better", 24], 0, 24]);
  assert.deepEqual([exam.compared(again)!.was.minutes, states(slow)[2]], [720, "worse"], "and the first look is as it was");
  const self = trialOf(was, was, 12, { after: 1 });
  assert.deepEqual([exam.compared(self)!.was.minutes, exam.compared(self)!.now.runs, exam.left({ ...self, after: 2 })], [360, 12, 12], "against itself the second side has the runs after those of the first");
});

test("a case whose check is not allowed any more is told as lost and holds nothing up, and a line that was cut off is done again", async () => {
  const r = rig("lost", 3), [a, b, c] = r.ids.open, said: string[] = [], [was, now] = [alone("a"), alone("b")], trial = trialOf(was, now, 3), cases = join(r.at, "cases.jsonl");
  put(r.at, { "cases.jsonl": readFileSync(cases, "utf8").split("\n").map((l) => (l.includes(`"${b}"`) || l.includes(`"${c}"`) ? l.replace("node --test tests", "npm run old-check") : l)).join("\n") });
  const exam = replays(r.project, { say: (l) => said.push(l) })!;
  r.did(was, a, 1), r.did(now, a, 1), r.did(was, b, 1), r.did(now, b, 1), r.did(was, c, 1);
  assert.deepEqual([exam.left(trial), exam.cases(trial), exam.compared(trial)!.left, exam.compared(trial)!.was.runs, exam.guess(trial)!.tokens], [0, { able: 1, lost: 2 }, 0, 2, 0], "what was paid for still counts");
  await exam.run(trial, r.meter(trial), never);
  assert.deepEqual(said, ["2 cases cannot be read any more: a check of them is not allowed today (allowChecks)"]);
  const loose = trialOf(was, { ...now, settings: { ...now.settings, allowChecks: ["npm run"] } }, 3);
  assert.deepEqual(exam.cases(loose), { able: 0, lost: 3 }, "a version may bring its own list, and has to take the case too");
  assert.deepEqual(replays({ ...r.project, allowChecks: ["node --test", "npm run"] })!.cases(trial), { able: 3, lost: 0 }, "and allowed again it is back");

  appendFileSync(r.results, `{"version":"${printOf(nameless(now))}","task":"${a}","n":2,"sol`);
  assert.equal(exam.left({ ...trial, times: 2 }), 2);
});

test("what a run most likely takes comes from what the same tasks used, for what is missing alone", () => {
  const r = rig("guess", 3), exam = replays(r.project)!, trial = trialOf(version(1), version(2), 2, { times: 3 }), [a, b] = r.ids.open.map((t) => 1000 * Number(t.slice(3)));
  const { from, ...g } = exam.guess(trial)!;
  assert.deepEqual(g, { calls: 24, tokens: 6 * (a + b), hours: 3 }, "both sides of a pair go on at the same time");
  assert.match(from, /by the log/);
  put(r.at, { "results.jsonl": `${JSON.stringify({ version: printOf({ commit: "1".repeat(40) }), task: r.ids.open[0], n: 1, solved: true, tokens: 1, minutes: 1, ran: [] })}\n` });
  assert.equal(exam.guess(trial)!.tokens, 5 * a + 6 * b);
  const cases = readFileSync(join(r.at, "cases.jsonl"), "utf8");
  put(r.at, { "cases.jsonl": cases.replace(/"tokens":\d+/g, `"tokens":0`) });
  assert.equal(exam.guess(trial), null, "null when nothing is known");
  put(r.at, { "cases.jsonl": "" });
  assert.equal(replays(r.project), null, "and there is none of it without cases");
});

test("runs are done in pairs, a stopped one goes on where it was, and nothing is done twice", async (t) => {
  if (fenced) return t.skip(fenced);
  const r = rig("pairs", 3), [a, b, c] = r.ids.open, said: string[] = [], exam = replays(r.project, { pairs: 2, say: (l) => said.push(l) })!, trial = trialOf(alone(), alone(), 3);
  r.how({ [b]: "wrong" });
  await assert.rejects(exam.run(trial, r.meter(trial, { calls: 3 }), never), (error) => error instanceof Spent && /has made its 3 calls/.test(error.message));
  const first = lines(r.results);
  assert.ok(first.length <= 3 && first.every((l) => l.task !== c), "what is cut off is no result");
  assert.deepEqual([3, 4, 5, 6].map((n) => readdirSync(join(ROOMS, String(n)))), [[], [], [], []]);
  r.how({ [b]: "wrong", [c]: "down" });
  const left = new Processes(), store = new Store(join(r.at, "started.db"), Date.now);
  left.keepIn(store);
  const orphan = left.start("sleep", ["60"], { stdio: "ignore" }, { what: "a version", ref: "a" }), ended = heard(orphan, "exit");
  while (store.one("select started from processes")?.started === "") await wait(10);
  const dead = join(ownHome(), "exam/room-3");
  writeFileSync(dead, String(spawnSync("true").pid)), await canStart(r.project.name, [], HERE);
  assert.ok(existsSync(dead), "whether it could start is asked without taking its rooms, so that two may ask at once");
  const works = exam.run(trial, r.meter(trial), never);
  for (const n of [3, 4, 5, 6]) assert.throws(() => holdRooms(n), new RegExp(`another run is at work in room ${n}`));
  await assert.rejects(exam.run(trial, r.meter(trial), never), /another run is at work in room 3: the program with the number/);
  await works;
  assert.equal((await ended)[1], "SIGKILL", "what a program that was killed left at work is ended first");
  const done = lines(r.results);
  assert.deepEqual([done.slice(0, first.length), done.map((l) => `${l.task} ${l.n} ${l.solved}`).sort()], [first, [a, b].flatMap((x) => [1, 2].map((n) => `${x} ${n} ${x === a}`))], "each once, and what was there is taken as it is");
  assert.ok(said.some((l) => /a run showed nothing: Claude Code broke off/.test(l)), said.join("\n"));
  assert.deepEqual([r.asked().length, r.asked().filter((x) => x === c).length, exam.left(trial)], [4 - first.length + 4, 4, 2], "one that shows nothing is done once more, and then left for the next start");
  assert.equal((statSync(r.results).mode & 0o777).toString(8), "600");

  // Nobody ever solved the second one, so it says nothing of a version and leaves. The first one stays, whatever comes later.
  assert.deepEqual(casesOf(r.name, false).map((x) => x.task), [a, c]);
  const next = trialOf(alone(), alone("another"), 1);
  r.how({ [a]: "wrong" });
  await exam.run(next, r.meter(next), never);
  assert.deepEqual([r.asked(), lines(r.results).length], [[a], 5], "today's results are used again, so only the new version did it");
  assert.deepEqual([casesOf(r.name, false).length, exam.compared(next)!.was.solved, exam.compared(next)!.now.solved], [2, 1, 0]);
});

test("the hidden cases are asked once for two versions, with a sign-in of their own, and no word names one", async (t) => {
  if (fenced) return t.skip(fenced);
  const r = rig("hidden", 1, 5), said: string[] = [], exam = replays(r.project, { say: (l) => said.push(l) })!, trial = trialOf(alone(), alone("other"), 5, { hidden: true });
  // Three of the five were done before.
  for (const task of r.ids.hidden.slice(2)) for (const side of [trial.was, trial.now]) r.did(side, task, 1);
  r.how({ [r.ids.hidden[1]]: "down" });
  t.after(() => void delete process.env.CLAUDE_CONFIG_DIR);
  mkdirSync(join(dir, ".claude"), { recursive: true });
  for (const at of [undefined, join(dir, ".claude")]) {
    if (at === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = at;
    await assert.rejects(exam.run(trial, r.meter(trial), never), /needs a Claude sign-in of its own, in a folder in /);
  }
  mkdirSync(join(dir, ".harness/sign-in"), { recursive: true }), signIn(join(dir, ".harness/sign-in"));
  const meter = r.meter(trial), refused = { ...trial, now: { ...trial.now, name: "bad", settings: { batch: 1 } } };
  await assert.rejects(exam.run(refused, r.meter(refused), never), /^Error: bad is Claude Code alone, which knows no batch$/);
  await assert.rejects(exam.run({ ...trial, cases: 4 }, r.meter(trial), never), /^Error: hidden cases need to be 5 or more, .* hidden has 4 for this$/);
  assert.ok(!existsSync(join(examFolder(r.name, "."), "asked")), "one that is refused before it begins has asked nothing");
  await exam.run(trial, meter, never);
  assert.deepEqual([lines(r.results).slice(6).map((l) => l.task), exam.left(trial)], [[r.ids.hidden[0], r.ids.hidden[0]], 2]);
  // The same run may go on, and here it does not get far.
  await assert.rejects(replays({ ...r.project, main: "no such branch\n" }, { say: (l) => said.push(l) })!.run(trial, meter, never), /a hidden case could not be run\. What it said is not shown/);
  // The other name and the other order are the same two versions, and runs that are left out were asked as well.
  const again = trialOf({ ...trial.now, name: "a new name" }, trial.was, 5, { hidden: true });
  assert.deepEqual([exam.free(trial), exam.free(again), hiddenFree(r.name, "replay", [nameless(trial.now), nameless(trial.was)], { cases: 5, times: 7 })], [true, true, false]);
  for (const more of [{ times: 2 }, { cases: 6 }, { after: 1 }]) {
    assert.equal(exam.free({ ...again, ...more }), false);
    await assert.rejects(exam.run({ ...again, ...more }, r.meter({ ...again, ...more }), never), /were asked about these two versions already/);
  }
  assert.ok(said.includes("a run showed nothing") && !/s\/t\d|Work/.test([...said, JSON.stringify([exam.compared(trial), exam.guess(trial)])].join("\n")), said.join("\n"));

  // What it is likely to take could point at one by what the log says that one took.
  const many = rig("rough", 0, 6), rough = replays(many.project)!, all = trialOf(version(1), version(2), 6, { hidden: true }), sum = many.ids.hidden.reduce((n, x) => n + 2000 * Number(x.slice(3)), 0);
  const { from, ...before } = rough.guess(all)!;
  assert.deepEqual(before, { calls: 20, tokens: Number(sum.toPrecision(1)), hours: 3 });
  assert.match(from, /in round numbers/);
  many.did(version(1), many.ids.hidden[0], 1);
  assert.deepEqual([rough.guess(all)!.tokens, rough.guess({ ...all, cases: 4 })], [before.tokens, null], "and what is left says nothing of the one that was done");
});

test("the command asks for the owner's yes, does what is missing with a version of Hamlet beside Claude Code alone, and shows totals", async (t) => {
  if (fenced) return t.skip(fenced);
  const r = rig("told", 2, 1), hamlet = join(dir, "clone"), said: string[] = [], does = (...args: string[]): Promise<void> => command([r.file, ...args], (l) => said.push(l), never, { everyMs: 100 }), told: any[] = [];
  for (const f of ["src", "ui", "agents", "package.json", "package-lock.json"]) cpSync(join(HERE, f), join(hamlet, f), { recursive: true });
  mkdirSync(join(dir, ".harness/sign-in"), { recursive: true }), mkdirSync(join(dir, "open"));
  git(hamlet, "init", "-q"), git(hamlet, "add", "."), git(hamlet, "commit", "-qm", "the code");
  const now = git(hamlet, "rev-parse", "HEAD"), door = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const { tool, args } = JSON.parse(body), { kind, what, run, calls, tokens, hours } = args;
    told.push({ tool, what }), response.end(JSON.stringify({ result: String(r.all.ask({ kind, what, run: JSON.parse(run), most: { calls, tokens, hours } })) }));
  });
  await new Promise<void>((ready) => door.listen(0, "127.0.0.1", ready));
  t.after(() => (door.close(), door.closeAllConnections(), void delete process.env.CLAUDE_CONFIG_DIR));
  put(join(dir, ".harness"), { [`${r.name}.url`]: `http://127.0.0.1:${(door.address() as { port: number }).port}/?key=k` });

  for (const args of [[], ["sing"], ["ask", "--now", "main"], ["ask", "--was", now, "--now", now, "--cases", "none"], ["run", "--ask", "1"]]) await assert.rejects(does(...args), /harness\.json/);
  await assert.rejects(command([rig("empty", 0).file, "ask", "--was", now, "--now", now], () => {}, never), /empty has no cases yet\. First make them/);
  await assert.rejects(does("ask", "--now", now, "--plain", "--hidden", "--cases", "4"), /hidden cases need to be 5 or more/);
  await assert.rejects(does("ask", "--now", now, "--plain", "--hidden", "--cases", "9"), /hidden cases need to be 5 or more, .* told has 1 for this/);
  await does("ask", "--now", now, "--plain", "--cases", "1", "--times", "1");
  assert.deepEqual([told.length, told[0].tool, uses(useFile(r.name))[0].most.calls, uses(useFile(r.name))[0].state], [1, "ask_model_use", 20, "asked"]);
  assert.match(told[0].what, new RegExp(`^Does past work again to compare two versions: 1 open cases, once each, Claude Code alone against Hamlet ${now.slice(0, 9)}\\. Nothing of it goes live\\. It most likely takes 4 calls of a model, .* It ends at 20 calls`));
  assert.match(said.at(-1)!, /^Run 1 waits for [Tt]he owner's yes on the Progress page/);

  r.how({});
  const go = (): Promise<void> => does("run", "--ask", "1", "--hamlet", hamlet, "--sign-in", join(dir, ".harness/sign-in"));
  await assert.rejects(does("run", "--ask", "1", "--hamlet", hamlet, "--sign-in", join(dir, "open")), /needs a Claude sign-in of its own, in a folder in /);
  await go();
  assert.match(said.at(-1)!, /^It stopped: run 1 waits for [Tt]he owner's yes/);
  assert.deepEqual([r.asked(), lines(r.results)], [[], []], "nothing starts without it");
  r.all.answer(1, true, "owner");
  await go();
  assert.deepEqual(lines(r.results).map((l) => [l.task, l.solved]), [[r.ids.open[0], true], [r.ids.open[0], true]], said.join("\n"));
  assert.ok(said.includes("  Claude Code alone: 1 of 1 runs solved, 200 tokens, 0 minutes, on made-up-model") && said.some((l) => l.startsWith(`  Hamlet ${now.slice(0, 9)}: 1 of 1 runs solved, 400 tokens`)), said.join("\n"));
  assert.equal(uses(useFile(r.name))[0].state, "ended");
  said.length = 0;
  await does("show");
  assert.match(said.join("\n"), /^2 open and 1 hidden cases\.\nRun 1: 1 open cases, .*\. ended, 3 calls and 600 tokens so far\.\n  Claude Code alone: 1 of 1/);
  assert.ok(!/s\/t\d/.test([...said, ...told.map((x) => x.what)].join("\n")), "no case is named");

  // A version whose own code does not know a setting is refused before anything is asked of a model.
  r.how({});
  const strange = trialOf(alone(), { name: "strange", commit: now, settings: { nothing: 1 } }, 1), exam = replays(r.project, { hamlet })!;
  await assert.rejects(exam.run(strange, r.meter(strange), never), /^Error: strange sets nothing, which no version may or which its code does not know$/);
  assert.deepEqual([r.asked(), readdirSync(join(ROOMS, "3"))], [[], []]);
  // A second ask for the hidden cases of the same two versions is refused before the owner sees it.
  const full = rig("full", 0, 5), pair = { was: { name: "x", commit: "1".repeat(40) }, now: { name: "y", commit: now } }, asks = (...more: string[]): Promise<void> => command([full.file, "ask", "--was", pair.now.commit, "--now", pair.was.commit, "--hidden", ...more], () => {}, never);
  hiddenOnce(full.name, "replay", [nameless(pair.was), nameless(pair.now)], { cases: 5, times: 1 });
  await assert.rejects(asks("--times", "2"), /were asked about these two versions already/);
  // Hamlet does not run for this one, and that is asked last.
  await assert.rejects(asks(), /Hamlet is not running for full/);
});

test("nothing starts when it is only loaded, and without a word it says how it is used", () => {
  const ran = spawnSync(process.execPath, ["--no-warnings", join(HERE, "src/replays.ts")], { encoding: "utf8" });
  assert.deepEqual([ran.status, ran.stdout], [1, ""]);
  assert.match(ran.stderr, /^node src\/replays\.ts <harness\.json> make \| ask[^]*anywhere else has to be named in HARNESS_SHUT/);
});
