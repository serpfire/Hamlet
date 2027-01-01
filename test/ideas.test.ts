// The finder of ideas: what it may look into, what its agent is shown, and which of its ideas are written down. No model is started here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { CAUSES } from "../src/audit/causes.ts";
import type { Loss } from "../src/audit/rule.ts";
import { sessionId } from "../src/claude.ts";
import { callTool } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { examFolder, hideToo, holdRooms, isHidden } from "../src/exam.ts";
import { secretsFor } from "../src/exec.ts";
import { find, ideaTools, pick, planOf, show, shows, take, type Look } from "../src/ideas.ts";
import { Learning } from "../src/learn.ts";
import { ideaOf } from "../src/loop.ts";
import { metered, ModelUses, openMeter, useFile, uses } from "../src/model-use.ts";
import type { WorkerCall, WorkerReply } from "../src/ports.ts";
import type { Project } from "../src/project.ts";
import { Store } from "../src/store.ts";

const LOSS = CAUSES.defect.name;
function rig(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ideas-"))), was = { home: process.env.HARNESS_HOME, shut: process.env.HARNESS_SHUT };
  process.env.HARNESS_HOME = join(dir, "home");
  t.after(() => {
    for (const [name, value] of [["HARNESS_HOME", was.home], ["HARNESS_SHUT", was.shut]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(dir, { recursive: true, force: true });
  });
  const project = { name: "t", repo: `${dir}/repo`, work: `${dir}/work`, follow: [], decided: [], answers: null, agents: `${dir}/agents`, models: { claude: "a-model" }, planning: { near: true, hard: true, tests: true }, reviewers: [{ name: "ux", focus: "x" }, { name: "general", focus: "y" }] } as unknown as Project;
  const store = new Store(":memory:", Date.now), learning = new Learning(new Engine(store, RULES)), all = new ModelUses(useFile("t")), at = join(dir, "sign-in/projects/-tree");
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')"), mkdirSync(at, { recursive: true });
  /** A task with a red check of its own fault, whose session names another task. */
  const task = (key: string, title = `Do ${key}`, says = "x"): { id: string; seq: number } => {
    const id = `s/${key}`;
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, 's', ?, ?, 'b', '[]', '[]', 'build', 'done')", id, key, title);
    store.run("insert into attempts (id, task, n, provider, state) values (?, ?, 1, 'claude', 'passed')", `${id}#1`, id), store.event("task.started", id);
    store.event("checks.ended", `${id}#1:check:1`, { ok: false, failures: ["$ npm test\none test fails"] });
    writeFileSync(join(at, `${sessionId(`${id}#1`)}.jsonl`), JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: says }] } }));
    return { id, seq: store.one("select max(seq) seq from events")!.seq };
  };
  const tasks = Array.from({ length: 40 }, (_, i) => task(`job-${i}`, `Totals add up in view ${i}`)), open = tasks.filter((x) => !isHidden("t", x.id)), hidden = tasks.filter((x) => isHidden("t", x.id));
  const first: Loss[] = [{ name: LOSS, ms: 9e6, check: "", tasks: tasks.map((x) => ({ id: x.id, ms: 3_600_000 })) }];
  let closed = 0;
  /** What `find` is given: a made-up agent, and a door that leads straight to what the service does. */
  const how = (agent: (call: WorkerCall) => string | Promise<string>, over: object = {}) => ({
    open: () => ({ all: store.all.bind(store), one: store.one.bind(store), now: store.now, close: () => void (closed += 1) }), folders: [join(dir, "sign-in")], signal: new AbortController().signal, rooms: join(dir, "rooms"), say: () => {},
    workers: (meter: Parameters<typeof metered>[1]) => metered({ claude: { run: async (call): Promise<WorkerReply> => ({ ok: true, text: await agent(call), tokens: 900, turns: 3 }), steer: async () => false } }, meter),
    offer: async (run: number, ideas: string) => take({ store, project, learning, runs: () => all.list() }, run, ideas), ...over });
  const allowed = (look: Look): number => all.allow(planOf(look, first), "owner");
  return { dir, project, store, learning, uses: all, task, tasks, open, hidden, first, how, allowed, room: join(dir, "rooms/7"), closed: () => closed, at };
}
const look = (r: ReturnType<typeof rig>): Look => pick(r.store, "t", r.first, uses(useFile("t")))!;
/** A good idea that cites the first two tasks of a look. */
const idea = (r: ReturnType<typeof rig>, over: object = {}): object => ({ title: "Run the nearest tests at once", change: "Hamlet runs them itself.", seqs: [r.open[0].seq, r.open[1].seq], measure: "red-checks", percent: 30, worse: "It takes a processor.", loosens: false, part: null, ...over });

test("the dearest loss whose cause the log shows is taken, with tasks that are not hidden and never one that has ideas waiting", (t) => {
  const r = rig(t), got = look(r);
  assert.deepEqual(got, { loss: LOSS, cause: "defect", tasks: r.open.slice(0, 6).map((x) => x.id) });
  assert.match(planOf(got, r.first).what, /^Look for new ideas against one loss: real faults in the work\. 6 tasks of the last 7 days lost 6\.0 hours to it\./);
  assert.doesNotMatch(JSON.stringify(planOf(got, r.first)), /hidden|40/);
  assert.deepEqual(planOf(got, r.first).most, { calls: 2, tokens: 1_000_000, hours: 1 });
  const waits: Loss = { name: "Waiting for a free place", ms: 9e9, check: "", tasks: r.first[0].tasks }, unknown: Loss = { ...waits, name: CAUSES.unknown.name }, clash: Loss = { ...waits, name: CAUSES.clash.name };
  assert.deepEqual(pick(r.store, "t", [waits, unknown, clash, ...r.first], []), got, "a cause that no entry shows proves nothing");
  assert.equal(pick(r.store, "t", [{ ...r.first[0], tasks: [...r.hidden, r.open[0]].map((x) => ({ id: x.id, ms: 1 })) }], []), null, "one open task is too few");
  // Hamlet makes one of these when an answer changes, with the brief and the title of the first task in it.
  r.store.run("update tasks set kind = 'redo' where id = ?", r.open[1].id);
  assert.deepEqual(look(r).tasks, r.open.slice(0, 7).map((x) => x.id).filter((x) => x !== r.open[1].id));
  r.store.run("update tasks set kind = 'build' where id = ?", r.open[1].id);
  const id = r.uses.ask(planOf(got, r.first));
  assert.equal(look(r), null, "it was asked for already");
  r.uses.answer(id, false, "owner");
  assert.deepEqual(look(r), got);
  const { written } = take({ ...r, runs: () => uses(useFile("t")) }, r.allowed(got), JSON.stringify([idea(r)]));
  r.uses.stop(2, "");
  assert.equal(look(r), null, "ideas against it wait");
  assert.equal(look(r), null);
  r.learning.settle(written[0].improvement, "declined", "owner");
  assert.deepEqual(look(r), got);
  const spent = r.allowed(got);
  assert.equal(look(r), null, "one that was allowed is still to come");
  openMeter(useFile("t"), spent, "ideas").add(1_000_000);
  assert.deepEqual(look(r), got, "and one that has had its tokens is over");
});

test("an entry shows a cause only as the audit reads it", (t) => {
  const { store } = rig(t), of = (type: string, ref: string, data: object) => (store.event(type, ref, data), shows(store.one("select seq, type, ref, data from events order by seq desc limit 1")!));
  assert.deepEqual([of("checks.ended", "s/a#1:check:1", { ok: true }), of("checks.ended", "s/a#1:check:1", { ok: false, failures: ["$ npm test"] }), of("attempt.failed", "s/a#1", { why: "it ran out of time" }), of("turn.ended", "s/a#1:turn:1", { outcome: "waiting", said: "?" }), of("turn.ended", "s/a#1:turn:1", { outcome: "done" }), of("task.done", "s/a", {}), of("review.ended", "s/a#1:review:1", { ok: true }), of("review.ended", "s/a#1:review:1", { send: "The review found a problem. Fix it." }), of("review.ended", "s/a#1:review:1", { why: "the review did not finish: it ran out of time" })], [null, "defect", "timeout", "question", null, null, null, "defect", "timeout"]);
});

test("no call is made and no room is filled without the owner's yes", async (t) => {
  const r = rig(t), id = r.uses.ask(planOf(look(r), r.first)), how = r.how(() => assert.fail("it was called"));
  await assert.rejects(find(r.project, id, how), /waits for [Tt]he owner's yes/);
  assert.equal(existsSync(r.room), false);
  r.uses.answer(id, false, "owner");
  await assert.rejects(find(r.project, id, how), /is over: no/);
  await assert.rejects(find(r.project, 99, how), /no run 99/);
  const other = r.uses.allow({ kind: "search", what: "x", run: {}, most: { calls: 1, tokens: 1, hours: 1 } }, "owner");
  await assert.rejects(find(r.project, other, how), /no run \d+ of this kind/);
});

test("its agent reads the open tasks alone, is shut out of the rest, and leaves an empty room", async (t) => {
  const r = rig(t), at = look(r), id = r.allowed(at);
  let seen: WorkerCall | null = null, files: Record<string, string> = {};
  const took = await find(r.project, id, r.how((call) => {
    seen = call, files = Object.fromEntries(readdirSync(call.cwd).map((n) => [n, readFileSync(join(call.cwd, n), "utf8")]));
    return JSON.stringify({ ideas: [idea(r)] });
  }));
  const call = seen as unknown as WorkerCall, all = `${call.prompt}\n${Object.entries(files).flat().join("\n")}`;
  assert.deepEqual([call.mode, call.alone, call.cwd, call.model, call.session], ["review", true, r.room, "a-model", null]);
  assert.deepEqual(Object.keys(files), at.tasks.map((x, i) => `${i + 1}-${x.replace("/", "--")}.txt`));
  assert.doesNotMatch(all, /hidden/i, "it is not told that any are");
  for (const x of at.tasks) assert.match(call.prompt, new RegExp(`${x.replace("/", "--")}\\.txt: #\\d+`));
  assert.match(call.prompt, /- red-checks: red checks[^]*- reviewer:ux/), assert.match(call.prompt, /- near\n/), assert.doesNotMatch(call.prompt, /- tests\n|\{\{/);
  const shut = secretsFor(r.room);
  for (const p of [r.project.work, r.project.repo, join(r.dir, "home"), join(r.dir, "sign-in/projects")]) assert.ok(shut.includes(p), p);
  assert.deepEqual([readdirSync(r.room), r.closed()], [[], 1]);
  assert.equal(took.written.length, 1);
  assert.deepEqual([r.uses.list()[0].state, r.uses.list()[0].calls, r.uses.list()[0].tokens], ["ended", 1, 900]);
  assert.match(r.uses.list()[0].note, /^1 ideas written down, 0 refused$/);
  assert.match(show(r.store, r.uses.list()), /^Run 1, ended, 0\.00 million tokens: Real faults in the work \(1 ideas written down, 0 refused\)\n  Improvement \d: Run the nearest tests at once$/);
  assert.equal(show(r.store, []), "No ideas were looked for yet.");
});

/** A task as Hamlet names it: in its log, its folders, its branch, its tries, the copies in which its work is judged, and an address. */
const named = (id: string): string[] => {
  const two = id.replace("/", "--"), one = id.replace("/", "-");
  return [id, `${id}#2`, `${id}#2:check:1`, two, `bare.${two}-1`, one, `harness/${one}`, `before-${one}-1`, `proof-new-${one}-ux-0`, `proof-try-${one}-1-ux-0`, `judge-${one}-3`, `?task=${id.replace("/", "%2F")}`];
};

test("a task outside the run is named nowhere in what its agent reads, hidden or not, and the run's own words stay as they are", async (t) => {
  const r = rig(t), at = look(r), [own, own2] = r.open, i = (id: string): number => r.tasks.findIndex((y) => y.id === id), title = (id: string): string => `Totals add up in view ${i(id)}`;
  const said = (content: unknown, type = "user"): string => JSON.stringify({ type, message: { content } });
  /** What a builder sees of a task in its worktree. */
  const about = (id: string): string => [...named(id).map((n) => `/trees/${n}  abc1234 [${n}]`), `    ${title(id)}`, `    Task: ${id}`, `abc1234 ${title(id)}`, `"${title(id).toLowerCase()}" and ${id}.`, `\x1b[32m${id}\x1b[0m`].join("\n");
  /** What a builder is told whose task builds on another. */
  const told = (id: string): string => `# Task ${own.id}: ${title(own.id)}\n\nThe brief.\n\nResults this builds on:\n- ${id}: I changed sumDays() so that a day is counted once.\n\n  The rest of its account.\n\nFiles you may change:\n- src/totals.ts\n\nTasks you build on, already in your worktree: ${id}`;
  /** Each long text is cut at 4,000 characters, here in the middle of a name and of a title. */
  const long = (id: string): string[] => ([[1998, id], [1990, title(id)]] as const).map(([n, name]) => said([{ type: "text", text: `${"y ".repeat(n)}${name}${" z".repeat(500)}` }], "assistant"));
  const words = `job-${i(r.hidden[0].id)} alone, class/a, as/a-b, cars/job-${i(r.hidden[0].id)}.ts, the Exports page, a plan, src/totals.ts, that is a, s.a, quick-71`;
  // Short names, one that the run's own begin with, a title of one word, one with quotes, one that a task of the run has too, and a quick change, which is mostly called by its swarm alone.
  r.task("twice", title(own.id)), r.store.run("update tasks set rowid = 0 where id = 's/twice'"), r.task("a", "Exports"), r.task("job", "Jobs"), r.task("quoted", 'Say "yes" to all of it'), r.store.run("insert into swarms (id, goal, state) values ('quick-7', 'g', 'done')");
  r.store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values ('quick-7/change', 'quick-7', 'change', 'Fix it', 'b', '[]', '[]', 'quick', 'done')");
  // A pull request that was taken in is one too.
  r.store.run("insert into swarms (id, goal, state) values ('pull-81-2', 'g', 'done')"), r.store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values ('pull-81-2/change', 'pull-81-2', 'change', 'Take it in', 'b', '[]', '[]', 'pull', 'done')");
  // Names also stand in a task's own title and brief, in what the log kept of a session that is gone, and in ideas that were declined.
  const [,, third, fourth] = r.open;
  rmSync(join(r.at, `${sessionId(`${fourth.id}#1`)}.jsonl`));
  for (const x of [r.hidden[0], r.open[9]]) {
    r.store.event("task.sent-back", own.id, { why: `It clashes with ${x.id}` }), r.store.event("worker.said", `${fourth.id}#1`, { text: `I go on from ${x.id}.` });
    r.learning.settle(r.learning.suggest(`Say more than ${x.id} did`, "x"), "declined", "owner");
  }
  const read = async (id: string): Promise<string> => {
    const command = `git show\n${id}\n${title(id)}\nSay "yes" to all of it`;
    writeFileSync(join(r.at, `${sessionId(`${own.id}#1`)}.jsonl`), [said(told(id)), said(about(id)), said([{ type: "tool_use", name: "Bash", input: { command } }, { type: "tool_use", name: "Agent", input: { prompt: told(id) } }], "assistant"), ...long(id)].join("\n"));
    writeFileSync(join(r.at, `${sessionId(`${own2.id}#1`)}.jsonl`), said(`${words}\n${about(own.id)}\nabc1234 Exports\nquick-7 landed, and s-a-1 too. See pull-81-2.`));
    r.store.run("update tasks set title = ?, brief = ? where id = ?", `Go on from ${id}`, `Build on ${id} here.`, third.id);
    let all = "";
    await find(r.project, r.allowed(at), r.how((call) => (all = [call.prompt, ...readdirSync(call.cwd).map((n) => readFileSync(join(call.cwd, n), "utf8"))].join("\n"), JSON.stringify({ ideas: [] })), { offer: async () => ({ written: [], refused: [] }) }));
    return all;
  };
  const all = await read(r.hidden[0].id);
  for (const { id } of [...r.hidden, ...r.open.slice(6)]) {
    for (const name of [id, id.replace("/", "--"), id.replace("/", "-"), id.replace("/", "%2F")]) assert.doesNotMatch(all, new RegExp(`(?<![a-z0-9])${name}(?!\\d)`), name);
    assert.doesNotMatch(all, new RegExp(`${title(id)}(?!\\d)`, "i"));
  }
  assert.doesNotMatch(all, /sumDays|its account|yes\\?" to all|abc1234 Exports|quick-7(?!1)|s-a-1|pull-81/);
  assert.doesNotMatch(all, /another-task[#-]\d/, "the number of a try goes with its name");
  assert.doesNotMatch(all, /y s\/jo|y Totals add/, "no half of a name is left where a long text was cut");
  assert.equal(await read(r.open[9].id), all, "a hidden task leaves the same as any other, so nothing marks it");
  assert.ok(all.includes(`${words}\n${about(own.id)}\n`), "its own tasks and ordinary words are all still there");
  assert.match(all, /Results this builds on:\n\[left out\]\n\nFiles you may change:\n- src\/totals\.ts\n\nTasks you build on, already in your worktree: another-task\n/);
  assert.match(all, /used Agent: .*Results this builds on:\\n\[left out\]\\n\\nFiles you may change:\\n- src\/totals\.ts/, "also where it was handed on in quotes");
  assert.match(all, /task\.sent-back It clashes with another-task\n/);
  for (const said of [/: Go on from another-task\n\nBuild on another-task here\./, /said: I go on from another-task\./, /- Say more than another-task did/]) assert.match(all, said);
});

test("a task that was hidden after it was asked for is left out, and its entries prove nothing", async (t) => {
  const r = rig(t), at = look(r), id = r.allowed(at);
  hideToo("t", [r.open[0].id]);
  let files: string[] = [];
  const took = await find(r.project, id, r.how((call) => (files = readdirSync(call.cwd), JSON.stringify({ ideas: [idea(r), idea(r, { title: "Say it in other words", seqs: [r.open[1].seq, r.open[2].seq] })] }))));
  assert.equal(files.length, 5);
  assert.deepEqual([took.written.map((i) => i.title), took.refused[0].why], [["Say it in other words"], [`entry ${r.open[0].seq} belongs to none of the tasks it was given`, "what it cites comes from fewer than two of the tasks"]]);
  hideToo("t", at.tasks.slice(0, 5));
  await assert.rejects(find(r.project, r.allowed({ ...at, loss: LOSS, cause: "defect", tasks: at.tasks.slice(1) }), r.how(() => assert.fail("it was called"))), /too few of its tasks/);
});

test("one run holds the room from its start to its end, and only a sign-in in Hamlet's own folder is taken", async (t) => {
  const r = rig(t), id = r.allowed(look(r)), free = holdRooms(7);
  await assert.rejects(find(r.project, id, r.how(() => assert.fail("it was called"))), /another run is at work in room 7/);
  assert.equal(existsSync(r.room), false, "what another run has in it is not touched");
  free();
  const held = (): void => { assert.throws(() => holdRooms(7), /at work in room 7/); };
  await assert.rejects(find(r.project, id, r.how(() => { held(); throw new Error("it broke"); })), /it broke/);
  holdRooms(7)();
  await find(r.project, id, r.how(() => (held(), JSON.stringify({ ideas: [idea(r)] })), { offer: async () => (held(), { written: [], refused: [] }) }));
  holdRooms(7)();
  // The command itself, which ends before it opens its run.
  writeFileSync(join(r.dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", reviewers: [] }));
  const command = (folder: string) => spawnSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/ideas.ts"), join(r.dir, "harness.json"), "run", "--ask", "99", "--sign-in", folder], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: "" } });
  mkdirSync(join(r.dir, "home/claude"), { recursive: true });
  assert.deepEqual([join(r.dir, "sign-in"), join(r.dir, "gone"), join(r.dir, "home/claude")].map((folder) => command(folder)).map((c) => [c.status, /where no agent can read|there is no folder|there is no run 99/.exec(c.stderr)?.[0]]), [[1, "where no agent can read"], [1, "there is no folder"], [1, "there is no run 99"]]);
});

test("the room is empty after a failure too, and an answer that was paid for is kept until Hamlet has taken it", async (t) => {
  const r = rig(t), id = r.allowed(look(r)), kept = join(examFolder("t", "."), `ideas-${id}.json`);
  await assert.rejects(find(r.project, id, r.how(() => { throw new Error("it broke"); })), /it broke/);
  assert.deepEqual([readdirSync(r.room), existsSync(kept)], [[], false]);
  await assert.rejects(find(r.project, id, r.how(() => JSON.stringify({ ideas: [idea(r)] }), { offer: async () => { throw new Error("Hamlet is not running"); } })), /not running/);
  assert.deepEqual([readdirSync(r.room), existsSync(kept)], [[], true]);
  const took = await find(r.project, id, r.how(() => assert.fail("it was called again")));
  assert.deepEqual([took.written.length, existsSync(kept), r.uses.list()[0].calls], [1, false, 2]);
  assert.throws(() => openMeter(useFile("t"), id, "ideas"), /is over: ended/);
});

test("each fault of an idea is told, and the good ones of the same answer are written down", (t) => {
  const r = rig(t), [a, b, c] = r.open, started = a.seq - 1, foreign = r.open[8].seq, id = r.allowed(look(r)), service = { ...r, runs: () => r.uses.list() };
  const old = r.learning.suggest("Give each builder a map of the code", "x");
  r.learning.settle(old, "declined", "owner");
  r.store.event("part.ended", "hard", { state: "unsure" }), r.store.event("part.ended", "near", { state: "stopped" });
  const bad: readonly (readonly [object | null, RegExp])[] = [
    [null, /not in its form/], [idea(r, { title: "" }), /not in its form/], [idea(r, { seqs: "1" }), /not in its form/], [idea(r, { seqs: Array(101).fill(a.seq) }), /not in its form/], [idea(r, { loosens: "no" }), /not in its form/],
    [idea(r, { seqs: [a.seq, b.seq, 999_999] }), /the log has no entry 999999/], [idea(r, { seqs: [a.seq, b.seq, foreign] }), new RegExp(`entry ${foreign} belongs to none`)], [idea(r, { seqs: [a.seq, b.seq, started] }), new RegExp(`entry ${started} does not show the cause: Real faults`)],
    [idea(r, { seqs: [a.seq, a.seq] }), /fewer than two of the tasks/], [idea(r, { seqs: [] }), /fewer than two of the tasks/], [idea(r, { measure: "queue-trouble" }), /names a task/], [idea(r, { percent: 0 }), /from 1 to 90/], [idea(r, { percent: 91 }), /from 1 to 90/], [idea(r, { percent: 2.5 }), /from 1 to 90/],
    [idea(r, { part: "tests" }), /tests is no part/], [idea(r, { part: "spelling" }), /spelling is no part/], [idea(r, { part: "hard" }), /doing without hard was tested already/], [idea(r, { title: "Give every builder a map of the code" }), /repeats an idea that was declined, tested or given before: Give each builder/],
  ];
  for (const [given, why] of bad) {
    const run = r.uses.allow({ ...planOf(look(r) ?? { loss: LOSS, cause: "defect", tasks: r.open.slice(0, 6).map((x) => x.id) }, r.first), what: `${why}`, run: { loss: LOSS, cause: "defect", tasks: r.open.slice(0, 6).map((x) => x.id), n: `${why} ${JSON.stringify(given)}` } }, "owner");
    const took = take(service, run, JSON.stringify([given]));
    assert.equal(took.written.length, 0, JSON.stringify(given)), assert.match(took.refused[0].why.join("; "), why);
  }
  const took = take(service, id, JSON.stringify([idea(r), idea(r, { percent: 99 }), idea(r, { title: "Leave the nearby tests out", part: "near", seqs: [b.seq, c.seq] }), idea(r, { title: "Run the nearest tests at once!" }), idea(r, { title: "A fifth, about another thing" })]));
  assert.deepEqual([took.written.map((i) => i.title), took.refused.map((i) => i.why[0])], [["Run the nearest tests at once", "Leave the nearby tests out"], ["percent is a whole number from 1 to 90", "it repeats an idea that was declined, tested or given before: Run the nearest tests at once", "a run gives 4 ideas at most"]]);
  const [mine, out] = took.written.map((i) => i.improvement), row = (n: number) => r.store.one("select why, state, built, owner from improvements where id = ?", n)!;
  assert.deepEqual(ideaOf(r.store, mine), { measure: "red-checks", percent: 30, worse: "It takes a processor.", part: `idea:${mine}`, seqs: [a.seq, b.seq], cause: "defect", run: id });
  assert.equal(ideaOf(r.store, out)!.part, "near");
  assert.deepEqual([row(mine).state, row(mine).built, row(mine).owner, row(out).owner], ["open", null, 0, 1], "nothing is built, and doing without a part is the owner's to say");
  assert.match(row(mine).why, /It is to lower red-checks \(red checks\) by 30%/);
  assert.throws(() => r.learning.settle(out, "accepted", "orchestrator", "good"), /only [Tt]he owner can accept it/);
  assert.doesNotMatch(JSON.stringify(r.store.all("select data from events where type like 'idea%'")), /hidden/i);
});

test("the door takes ideas from a session once, and only for a run that the owner allowed", (t) => {
  const r = rig(t), tools = ideaTools({ ...r, runs: () => r.uses.list() }), id = r.uses.ask(planOf(look(r), r.first)), ideas = JSON.stringify([idea(r), idea(r, { percent: 99 })]);
  const offer = (run: number, given: string): any => callTool(tools, "offer_ideas", { run, ideas: given }, "session:1");
  assert.throws(() => offer(id, ideas), /none that looks for ideas and that [Tt]he owner allowed/), assert.throws(() => offer(99, ideas), /none that looks/);
  r.uses.answer(id, true, "owner");
  assert.throws(() => offer(id, "{"), /not JSON/), assert.throws(() => offer(id, "{}"), /a list/);
  assert.throws(() => callTool(tools, "offer_ideas", { run: id, ideas }, "orchestrator"), /[Tt]he owner/);
  const took = offer(id, ideas);
  assert.deepEqual([took.written.length, took.refused.length], [1, 1]);
  assert.deepEqual(offer(id, ideas), took, "a command that did not hear the answer may ask again");
  assert.throws(() => offer(id, JSON.stringify([idea(r, { title: "Something else" })])), /has given its ideas already/);
  assert.equal(r.store.one("select count(*) n from improvements")!.n, 1);
  const other = r.uses.allow({ kind: "search", what: "x", run: look(r) ?? {}, most: { calls: 1, tokens: 1, hours: 1 } }, "owner");
  assert.throws(() => offer(other, ideas), /none that looks/);
});
