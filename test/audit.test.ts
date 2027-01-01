import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { audit, mostNow, RULES } from "../src/audit/audit.ts";
import { causeOf } from "../src/audit/causes.ts";
import { gather, openRecords } from "../src/audit/facts.ts";
import { history, isApp } from "../src/audit/history.ts";
import { facts, task } from "../src/audit/rule.ts";
import { JUDGED } from "../src/audit/rules/past.ts";
import { Audits, escapedIn } from "../src/audit/run.ts";
import { Store } from "../src/store.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, T0 = Date.parse("2026-01-01T00:00:00Z"), command = join(import.meta.dirname, "../src/audit/audit.ts");
let dir = "", repo = "", settings = "";
const shas: string[] = [];
const git = (at: number, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() } }).trim();
const land = (at: number, name: string, files: Readonly<Record<string, string | null>>): void => {
  for (const [f, text] of Object.entries(files)) text === null ? rmSync(join(repo, f)) : (mkdirSync(join(repo, f, ".."), { recursive: true }), writeFileSync(join(repo, f), text));
  git(at, "add", "-A"), git(at, "commit", "--quiet", "-m", name === "" ? "by hand" : `x\n\nTask: ${name}`);
  shas.push(git(at, "rev-parse", "HEAD"));
};
const run = (...args: string[]): string => execFileSync(process.execPath, ["--no-warnings", command, settings, ...args], { encoding: "utf8" });
const SPAN = ["--from", new Date(T0).toISOString(), "--to", new Date(T0 + 5 * DAY).toISOString()];

/** Made-up records: "s/new" lands with a fault, "q/mend" mends it, and "s/next" waits for the first and is held up in every way. */
before(() => {
  dir = mkdtempSync(join(tmpdir(), "audit-")), repo = join(dir, "repo"), settings = join(dir, "harness.json");
  mkdirSync(repo), mkdirSync(join(dir, "work"));
  git(T0, "init", "--quiet", "--initial-branch=main");
  land(T0 - HOUR, "", { "src/a.js": "one\ntwo\n" });
  land(T0 + HOUR, "s/new", { "src/a.js": "one\nbad 1\nbad 2\nbad 3\ntwo\n", "src/a.test.js": "t1\nt2\nt3\n" });
  land(T0 + 5 * HOUR, "q/mend", { "src/a.js": "one\ngood 1\ngood 2\ngood 3\ntwo\n", "src/a.test.js": "u\n" });
  git(T0, "update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(settings, JSON.stringify({ name: "t", repo: "repo", work: "work" }));
  let now = T0;
  const store = new Store(join(dir, "work/harness.db"), () => now), on = (at: number, type: string, ref: string, data: object = {}): void => { now = T0 + at; store.event(type, ref, data); };
  const make = (swarm: string, key: string, brief: string): void => {
    store.run("insert or ignore into swarms (id, goal, state) values (?, 'g', 'done')", swarm);
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, ?, ?, ?, ?, '[]', '[]', 'build', 'done')", `${swarm}/${key}`, swarm, key, key, brief);
  };
  const step = (key: string, kind: string, at: number, ms: number, tokens: number | null): void => void store.run("insert into effects (key, kind, ref, data, state, queued, began, ended, outcome, tokens) values (?, ?, ?, '{}', 'done', ?, ?, ?, 'ok', ?)", key, kind, key.split(":")[0], T0 + at, T0 + at, T0 + at + ms, tokens);
  make("s", "new", "b"), make("s", "next", "b"), make("q", "mend", "THE FAULT. It says bad three times.");
  store.run("insert into deps (task, needs) values ('s/next', 's/new')");
  on(0, "swarm.created", "s", { tasks: ["new", "next"] });
  on(0, "task.ready", "s/new"), step("s/new#1:turn:1", "turn", 0, HOUR / 2, 100);
  on(HOUR / 2, "task.done", "s/new"), on(HOUR / 2, "car.joined", "s/new", { held: false }), on(HOUR, "car.live", "s/new");
  on(HOUR, "task.ready", "s/next"), step("s/next#1:turn:1", "turn", HOUR, 1000, 200);
  on(HOUR + 1000, "turn.ended", "s/next#1:turn:1", { outcome: "waiting" }), step("s/next#1:turn:2", "turn", HOUR + 5000, 1000, 200);
  on(HOUR + 6000, "checks.ended", "s/next#1:check:1", { ok: false, failures: ["Main has moved, and your change no longer fits on it: src/a.js"] });
  on(HOUR + 9000, "review.ended", "s/next#1:review:1", { reviewed: true, send: "The review found a problem. Fix each one." });
  on(HOUR + 12_000, "checks.ended", "s/next#1:check:2", { ok: false, failures: ["x"] }), on(HOUR + 12_000, "attempt.failed", "s/next#1", { why: "it ran out of time" });
  on(HOUR + 20_000, "task.done", "s/next"), on(HOUR + 20_000, "car.joined", "s/next", { held: false }), on(2 * HOUR, "car.live", "s/next");
  on(3 * HOUR, "swarm.created", "q", { tasks: ["mend"] }), on(3 * HOUR, "task.ready", "q/mend"), step("q/mend#1:turn:1", "turn", 3 * HOUR, HOUR, 300), on(5 * HOUR, "car.live", "q/mend");
  on(10 * HOUR, "item.advised", "service", { tokens: 50 });
  on(4 * DAY, "worker.turn", "q/mend#1", { tokens: 100, fresh: 20, said: 5 }), step("chat:1", "chat", 4 * DAY, 10, 400);
  store.close();
});
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

for (const rule of RULES) test(`${rule.name}: every past case is answered as before`, () => {
  assert.ok(rule.cases.length > 0 && rule.definition.length > 40);
  for (const c of rule.cases) { const got: Record<string, unknown> = rule.read(c.facts); assert.deepEqual(Object.fromEntries(Object.keys(c.want).map((k) => [k, got[k]])), c.want, c.says); }
});

test("a past fix is judged on enough tasks made after it, of a similar size", () => {
  for (const { says, got, want } of JUDGED) assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, (got as Record<string, unknown>)[k]])), want, says);
});

test("each setback has one cause, and what fits no rule is unknown", () => {
  const all = { "it ran out of time": "timeout", "it used all 8 turns without finishing": "timeout", "the review did not finish: contract: it ran out of time": "timeout", "2 findings are still open after the fix:\n- a.js:1 x": "defect", "$ npm test\nred": "defect",
    "Its checks passed alone but fail on current main:\n$ npm test": "defect", "It no longer fits on main: these files conflict: a.js": "clash", "Conflict marks are still in: a.js": "clash", "it failed as before, and nothing in it had changed: You have looked at 1 of at least 2 versions of this screen": "hamlet",
    "the review did not finish: ux: Prompt is too long": "hamlet", "The owner's comment on the screen you are building:\nbigger": "question", "/home at 390x844: the page never stopped loading": "unknown", "": "unknown" };
  assert.deepEqual(Object.keys(all).map((why) => causeOf("task.sent-back", why)), Object.values(all));
  assert.equal(causeOf("turn.ended", ""), "question");
});

test("the words that the causes go by are still the ones Hamlet writes", () => {
  const src = join(import.meta.dirname, "../src"), all = readdirSync(src).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(src, f), "utf8")).join("\n");
  for (const words of ["it ran out of time", "turns without finishing", "fail on current main", "your change breaks", "passes alone but fails", "still open after the fix", "The review found", "no longer fits", "It clashes with", "Conflict marks are still in",
    "You changed a screen but", "You have looked at", "is there now and wants a say", "You changed files that", "Your worktree has no change", "did not finish:", "'s comment on the screen", "it failed as before, and nothing in it had changed"]) assert.ok(all.includes(words), `"${words}" is written nowhere any more: change src/audit/causes.ts with it`);
});

test("a line that is replaced is laid at the commit that wrote it, through a move, and tests and lists are left out", async () => {
  const [, first, second] = shas, read = await history(repo, "main", T0 - DAY, T0 + DAY);
  assert.deepEqual(read.map((c) => [c.task, c.out, c.wrote]), [[null, 0, {}], ["s/new", 0, {}], ["q/mend", 3, { [first]: 3 }]]);
  assert.equal(read[2].sha, second);
  assert.deepEqual((await history(repo, "main", T0 - DAY, T0 + 2 * HOUR)).length, 2, "nothing after the end is read");
  assert.deepEqual(["src/a.js", "jobs/x/test_a.py", "src/__tests__/a.js", "a.json", "docs/a.js", "src/latest.js"].map(isApp), [true, false, false, false, false, true]);
  await assert.rejects(history(repo, "nowhere", T0, T0 + DAY), /git log of nowhere ended with 128/);
});

test("history: a moved line stays with its writer, a deleted file counts, and odd names and signs lose nothing", async () => {
  const own = repo, went = shas.length;
  repo = join(dir, "odd"), mkdirSync(repo), git(T0, "init", "--quiet", "--initial-branch=main");
  land(T0, "s/a", { "src/a.js": "x\nbad 1\nbad 2\nbad 3\nkeep 1\nkeep 2\ny\n", "src/gone.js": "1\n2\n3\n4\n" });
  land(T0 + 1000, "s/b", { "src/a.js": "x\nif (on) {\n  bad 1\n  bad 2\n  bad 3\n  keep 1\n  keep 2\n}\ny\n" });
  land(T0 + 2000, "s/c", { "src/a.js": "x\ngood 1\ngood 2\ngood 3\nkeep 1\nkeep 2\ny\n" });
  land(T0 + 3000, "s/d", { "src/gone.js": null, 'src/q"b.js': "one\u2028@@ y\ntwo\n" });
  land(T0 + 4000, "s/e", { 'src/q"b.js': "one\u2028@@ z\ntwo\n" });
  const [a, b, c, d] = shas.slice(went), read = await history(repo, "main", T0 - DAY, T0 + DAY);
  repo = own, shas.length = went;
  assert.deepEqual(read.map((x) => [x.task, x.lines, x.out, x.wrote]), [["s/a", 11, 0, {}], ["s/b", 12, 0, {}], ["s/c", 12, 5, { [a]: 3, [b]: 2 }], ["s/d", 6, 4, { [a]: 4 }], ["s/e", 2, 1, { [d]: 1 }]]);
  assert.ok(c);
  await assert.rejects(history(join(dir, "none"), "main", T0, T0 + DAY), /ENOENT/);
});

test("the facts: time counted once, each setback until the next step, and a question apart from work sent back", () => {
  const store = openRecords(join(dir, "work/harness.db"), T0 + DAY), got = gather(store, null, T0, T0 + DAY), next = got.finished.find((t) => t.id === "s/next")!;
  store.close();
  assert.deepEqual(got.finished.map((t) => t.id), ["s/new", "s/next", "q/mend"]);
  assert.deepEqual(next.setbacks.map((s) => [s.cause, s.ms, s.back]), [["question", 4000, false], ["clash", 3000, true], ["defect", 3000, true], ["timeout", 8000, true]]);
  assert.equal(next.time.others.wait, HOUR, "it waited for what it builds on");
  for (const t of got.finished) assert.equal(Object.values(t.time).reduce((n, p) => n + p.wait + p.work, 0), t.live - t.made, `${t.id}: no moment is lost or counted twice`);
  assert.deepEqual([next.once, got.finished[0].once, next.tokens, got.landings], [false, true, 400, null]);
  assert.equal(got.tokens.reviewing, 50, "what was read to say how two items differ counts too");
});

test("the command: the same records and span give the same bytes, nothing is written, and the text says the same", () => {
  const db = join(dir, "work/harness.db"), was = readFileSync(db), [one, two] = [run(...SPAN, "--json"), run(...SPAN, "--json")], a = JSON.parse(one), text = run(...SPAN);
  assert.equal(one, two);
  assert.ok(readFileSync(db).equals(was));
  assert.deepEqual(readdirSync(join(dir, "work")), ["harness.db"], "no file is left beside the records");
  assert.deepEqual(a.figures.map((f: any) => [f.key, f.value === null ? null : Math.round(f.value * 100) / 100, f.of, f.few]), [["quality", 50, 2, true], ["speed", 2 * HOUR, 3, true], ["cost", 416.67, 3, true], ["rework", 0.67, 3, true]]);
  assert.deepEqual(a.bugs, [{ fix: "q/mend", from: "s/new", title: "mend", of: "new" }]);
  assert.deepEqual(escapedIn(a), { from: Date.parse(a.from), to: Date.parse(a.to), bugs: ["s/new"] }, "a bug is laid at the task that brought it, and not at its mend");
  assert.match(text, /^Only 3 tasks finished in this time, too few to say what matters most\./);
  assert.match(text, /Quality: at least 50\.0 for every 100 changes \(too few to go by\)/);
});

test("nothing finished, and no history, are said and never shown as zero", () => {
  const a = audit(facts({ landings: null }));
  assert.deepEqual(a.figures.map((f: any) => f.value), [null, null, null, null]);
  assert.deepEqual([a.first, a.finished], [[], 0]);
  assert.deepEqual([escapedIn(a), escapedIn(null)], [null, null]);
  assert.throws(() => openRecords(join(dir, "none.db"), 0));
});

test("the sentence on top: too few first, then many bugs, then what took the most time", () => {
  const bugs = (value: number | null, of = 100) => ({ value, unit: "per 100" as const, of, note: "" }), loss = { name: "Waits", ms: 90 * HOUR, tasks: [{ id: "a", ms: 90 * HOUR }], check: "" };
  assert.match(mostNow(19, bugs(50), loss), /^Only 19 tasks/);
  assert.match(mostNow(20, bugs(5), loss), /^Bugs that get past Hamlet matter most now: at least 5\.0/);
  assert.equal(mostNow(20, bugs(4.9), loss), "What matters most now: waits. It took 90 hours over 1 of 20 finished tasks.");
  assert.match(mostNow(20, bugs(50, 19), loss), /^What matters most/, "a rate over too few changes does not decide");
  assert.equal(mostNow(20, bugs(null), undefined), "Nothing stands out in this time.");
});

test("fixes come at most three, the costliest first, whatever order the tasks were read in", () => {
  const some = [0, 1, 2, 3, 4].flatMap((n) => (["defect", "clash", "hamlet", "timeout"] as const).map((cause, i) => ({ n, cause, i }))).map(({ n, cause, i }) => task({ id: `t/${i}-${n}`, setbacks: [{ at: 1, ms: 60_000 * (i + 1), cause, back: true, why: "w" }] }));
  const [a, b] = [some, some.toReversed()].map((finished) => audit(facts({ finished })));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a.first.map((l: any) => l.ms), [1_200_000, 900_000, 600_000]);
});

test("what two stuck tasks made is no pattern, and is not named", () => {
  const held = (ms: number) => ({ ...task().time, start: { wait: ms, work: 0 } }), others = { ...task().time, others: { wait: HOUR, work: 0 } };
  const a = audit(facts({ finished: [...[50, 40].map((h) => task({ id: `stuck/${h}`, time: held(h * HOUR) })), ...Array.from({ length: 20 }, (_, i) => task({ id: `t/${i}`, time: others }))] }));
  assert.deepEqual(a.first.map((l: any) => [l.name, l.count, l.half]), [["Tasks waiting for other tasks", 20, 10]]);
});

test("waiting to start and waiting for an answer or for help are two losses, and both are in the last bar", () => {
  const time = { ...task().time, start: { wait: HOUR, work: 0 }, answer: { wait: 2 * HOUR, work: 0 } }, a = audit(facts({ finished: Array.from({ length: 20 }, (_, i) => task({ id: `t/${i}`, time })) }));
  assert.deepEqual(a.first.map((l: any) => [l.name, l.count]), [["Waiting for an answer or for help", 20], ["Work waiting to start", 20]]);
  assert.equal(a.bars.at(-1)?.wait, 60 * HOUR);
});

test("work that waits for the owner can matter most, though its bar holds other things too", () => {
  const time = { ...task().time, landing: { wait: 2 * HOUR, work: 0 }, you: { wait: 3 * HOUR, work: 0 } }, a = audit(facts({ finished: Array.from({ length: 20 }, (_, i) => task({ id: `t/${i}`, time })) }));
  assert.equal(a.most, "What matters most now: work waiting for you. It took 60 hours over 20 of 20 finished tasks.");
});

test("the page gets an answer once an hour, one at a time, and hears of one that failed", async (t) => {
  let now = 10 * HOUR + 5, go = (): void => {}, code = 0;
  const asked: number[][] = [], audits = new Audits("x", () => now, (from, to) => (asked.push([from, to]), new Promise((done) => { go = () => done({ code, out: "broke", stdout: '{"most":"m"}' }); })));
  const settle = (): Promise<void> => new Promise((done) => (go(), setImmediate(done)));
  assert.deepEqual([audits.of(7), audits.of(7), audits.of(30)], Array(3).fill({ answer: null, busy: true, wrong: null }));
  await settle();
  assert.deepEqual([audits.of(7), asked], [{ answer: { most: "m" }, busy: false, wrong: null }, [[10 * HOUR - 7 * DAY, 10 * HOUR]]]);
  now += HOUR, code = 1;
  assert.deepEqual(audits.of(7), { answer: { most: "m" }, busy: true, wrong: null }, "the last answer stays while the next is worked out");
  t.mock.method(console, "error", () => {});
  await settle();
  assert.match(audits.of(7).wrong!, /could not be worked out/);
  assert.deepEqual(audits.of(7).answer, { most: "m" }, "the last good answer stays, with its own dates");
});

test("many small waits are no loss over nobody: hours, count and half speak of the same tasks", () => {
  const some = (ms: number) => audit(facts({ finished: Array.from({ length: 5 }, (_, i) => task({ id: `t/${i}`, time: { ...task().time, start: { wait: ms, work: 0 } } })) })).first.map((l: any) => [l.name, l.ms, l.count, l.half]);
  assert.deepEqual([some(40_000), some(120_000)], [[], [["Work waiting to start", 600_000, 5, 3]]]);
});
