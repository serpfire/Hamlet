import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { Checks } from "../src/checks.ts";
import { Clock } from "../src/clock.ts";
import { Engine, RULES } from "../src/engine.ts";
import { HOW_TO_SEARCH, makePorts, STEERED, type WorkerCall } from "../src/ports.ts";
import { HARD, hardWords, NO_HARD } from "../src/hard.ts";
import { SAME } from "../src/marks.ts";
import { CASES, SCOPE } from "../src/planning.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { joins, type Raised, weighed } from "../src/review.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";
import { Team } from "../src/team.ts";
import type { Enter } from "../src/zone.ts";

const raised = (problem: string, more: Partial<Raised> = {}): Raised => ({ severity: "serious", file: "a.js", line: 1, problem, harm: "wrong total", proof: null, ...more });
// A proof fails while the defect is there: here, while a.js still says "bug".
const proof = { files: [{ path: "proof.cjs", text: "process.exit(require('fs').readFileSync('a.js','utf8').includes('bug')?1:0)" }], command: "node proof.cjs" };

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** A remote with one commit and a clone of it, made once and copied for each test. */
let made = "";
before(() => {
  made = mkdtempSync(join(tmpdir(), "review-start-"));
  git(made, "init", "-q", "--bare", "-b", "main", "origin.git"), git(made, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(made, "repo", "x.txt"), "0");
  git(join(made, "repo"), "add", "-A"), git(join(made, "repo"), "commit", "-qm", "start"), git(join(made, "repo"), "push", "-q", "origin", "HEAD:main");
});
after(() => rmSync(made, { recursive: true, force: true }));

type Tool = (name: string, args: object) => Promise<string>;
type Reviewer = (turn: number, prompt: string, tools: Tool) => object | Promise<object>;

async function go(t: TestContext, build: (turn: number, prompt: string, tools: (name: string, args: object) => Promise<string>, cwd: string, engine: Engine) => string | Promise<string>, reviewers: Record<string, Reviewer>, config: object[] = Object.keys(reviewers).map((name) => ({ name })), { turnMs, enter, more = {}, brief = "do a" }: { turnMs?: number; enter?: Enter; more?: object; brief?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(made, dir, { recursive: true }), git(join(dir, "repo"), "remote", "set-url", "origin", join(dir, "origin.git"));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], reviewers: config.map((c) => ({ provider: "claude", focus: "", paths: ["**"], ...c })), ...more }));
  const project = readProject(join(dir, "harness.json"));
  const store = new Store(":memory:", () => 0);
  const engine = new Engine(store, { ...project.rules, ...(turnMs ? { turnMs } : {}) });
  const repo = new Repo(project);
  const agents = new AgentTools(engine, Buffer.from("k"), () => []);
  const turns = new Map<string, number>(), forms: string[] = [];
  const run = async (call: WorkerCall) => {
    const who = call.mode === "review" ? call.attempt.split(":").at(-1)!.replace(/^judge-.*/, "judge") : "builder";
    const turn = (turns.get(who) ?? 0) + 1;
    turns.set(who, turn);
    if (call.session === null) call.save(who);
    const tool: Tool = async (name, args) => ((await agents.handle(call.attempt, { id: 1, method: "tools/call", params: { name, arguments: args } })) as any).result.content[0].text;
    if (call.mode === "review" && who !== "judge") forms.push(JSON.stringify(call.schema));
    if (call.mode === "review") return { ok: true, text: JSON.stringify(await reviewers[who](turn, call.prompt, tool)), tokens: 5, turns: 1 };
    writeFileSync(join(call.cwd, "a.js"), await build(turn, call.prompt, tool, call.cwd, engine));
    return { ok: true, text: "built", tokens: 1, turns: 1 };
  };
  const checks = new Checks(store, repo, undefined, enter);
  agents.team = new Team(engine, repo, checks);
  const ports = makePorts({ engine, project, repo, checks, workers: { claude: { run, steer: async () => false } } });
  agents.reviews = ports.reviews;
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief, deps: [], files: ["a.js"], checks: ["node -e 1"] }]);
  await new Runner(engine, ports).untilIdle();
  return { engine, ports, turns, forms, state: store.one("select state from tasks")!.state, findings: store.all("select problem, state, shadow from findings order by id").map((f) => `${f.problem}: ${f.state}${f.shadow ? " (shadow)" : ""}`) };
}

test("a finding whose proof fails blocks until the proof passes", async (t) => {
  const r = await go(t, (turn, prompt) => (turn === 2 ? (assert.match(prompt, /Shown by: node proof\.cjs/), "fine") : "bug"), {
    general: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof })] } : { settled: [], findings: [] }),
  });
  assert.deepEqual([r.state, r.findings], ["done", ["adds twice: fixed"]]);
});

test("one reviewer looks for a test of each case the plan names, and a case without one goes back to the builder", async (t) => {
  const asked: Record<string, string> = {}, brief = `do a\n\n# From the planner\n\n${CASES} Each needs a test:\n- no words give an empty list`;
  const r = await go(t, () => "fine", {
    look: (turn, prompt) => ((asked.look ??= prompt), { findings: [] }),
    first: (turn, prompt) => ((asked.first ??= prompt), turn === 1 ? { findings: [raised("no test for no words")] } : { settled: [{ id: 1, settled: true, why: "it is there" }], findings: [] }),
    second: (turn, prompt) => ((asked.second ??= prompt), { findings: [] }),
  }, [{ name: "look", shadow: true }, { name: "first" }, { name: "second" }], { brief });
  assert.deepEqual(["look", "first", "second"].map((n) => /Look for a test of each/.test(asked[n])), [false, true, false]);
  assert.deepEqual([r.state, r.findings, r.turns.get("builder")], ["done", ["no test for no words: fixed"], 2]);
  await go(t, () => "fine", { first: (_, prompt) => ((asked.plain = prompt), { findings: [] }) });
  assert.doesNotMatch(asked.plain, /Look for a test of each/);
});

/** What the owner and a session write to a builder about its screen, as the preview and the page's door keep it. */
function screens(engine: Engine): void {
  const spot = (more: object): void => {
    const id = engine.send("owner", "s/a", "note", "The owner's comment, and where it is");
    engine.store.run("insert into comments (task, message, spot, at) values ('s/a', ?, ?, 1)", id, JSON.stringify({ path: "/x", ...more }));
  };
  spot({ selector: "#export", text: "You asked: Shall the export button go too?\nThe owner's answer: Yes, take it out", ownersOwn: "Yes, take it out", asked: "Shall the export button go too?" });
  spot({ selector: "h1", text: "make this blue" }), engine.send("relay:x", "s/a", "note", "the export button may go");
  // Answers that begin with a greater-than sign: on the screen, and to a question of its builder's.
  spot({ selector: "td", text: "You asked: How old?\nThe owner's answer: > 90 days", ownersOwn: "> 90 days", asked: "How old?" });
  const old = "> 90 days\n> 30 for logs", told = engine.store.one("insert into messages (swarm, sender, recipient, kind, body) values ('s', 'owner', 's/a', 'answer', ?) returning id", `When is a row old?\nAnswer: ${old}`)!.id;
  engine.store.run("insert into decisions (id, task, question, options, recommended, one_way, message, answer, by) values ('s/a?1', 's/a', 'When is a row old?', '[]', '', 0, ?, ?, 'owner')", told, old);
}
test("one reviewer looks for work that the plan put out of scope, and such work goes back to the builder", async (t) => {
  const asked: Record<string, string> = {}, brief = `do a\n\n# From the planner\n\n${SCOPE} the export button\nDo none of that.`;
  const r = await go(t, (turn, _, __, ___, engine) => (turn === 1 && engine.send("orchestrator", "s/a", "note", "You may change\n the export icon", engine.store.one("insert into messages (swarm, sender, recipient, kind, body) values ('s', 's/a', 'orchestrator', 'question', 'May I change the icon?') returning id")!.id), turn === 1 && screens(engine), "fine"), {
    first: (turn, prompt) => ((asked.first ??= prompt), turn === 1 ? { findings: [raised("it changes the export button")] } : { settled: [{ id: 1, settled: true, why: "it is taken out" }], findings: [] }),
    second: (_, prompt) => ((asked.second ??= prompt), { findings: [] }),
  }, [{ name: "first" }, { name: "second" }], { brief });
  assert.deepEqual(["first", "second"].map((n) => /A change that does any of it is serious/.test(asked[n])), [true, false]);
  assert.match(asked.first, /# What the author says it is for[^]*Out of scope: the export button/);
  assert.match(asked.first, /# Written to its builder while it was built\n\n- Its builder asked: May I change the icon\? The orchestrator: You may change the export icon\n/, "what its builder was allowed");
  assert.doesNotMatch(asked.first, /Look for a test of each/, "each rule asks for itself alone");
  // An answer about a screen is told with its question, a comment with its place, and a session's own words are not the owner's.
  assert.ok(asked.first.includes(`
- The owner, on the screen "/x #export", asked "Shall the export button go too?", where the page itself can write too: Yes, take it out
- The owner, on the screen "/x h1", where the page itself can write too: make this blue
- Claude session x, in its own words: the export button may go
- The owner, on the screen "/x td", asked "How old?", where the page itself can write too: > 90 days
- The owner: When is a row old? Answer: > 90 days > 30 for logs
`), asked.first);
  assert.match(asked.first, /\n- When is a row old\? [Tt]he owner chose: > 90 days > 30 for logs/);
  assert.match(asked.first, /Of a message from a screen where the page itself can write too, that holds only for what shows on that screen\./);
  assert.deepEqual([r.state, r.findings, r.turns.get("builder")], ["done", ["it changes the export button: fixed"], 3], "one turn to build, one for the message and one for the finding");
});

test("one reviewer looks for what a change does alter when its plan says that it alters nothing", async (t) => {
  const asked: Record<string, string> = {};
  await go(t, () => "fine", { first: (_, prompt) => ((asked.first = prompt), { findings: [] }), second: (_, prompt) => ((asked.second = prompt), { findings: [] }) }, [{ name: "first" }, { name: "second" }], { brief: `do a\n\n# From the planner\n\n${SAME} it only moves a function` });
  assert.deepEqual(["first", "second"].map((n) => /Anything it does change for who uses the app/.test(asked[n])), [true, false]);
});

test("a fix that keeps the proof as its own test, changed or not, is still judged by the reviewer's own words", async (t) => {
  const go2 = (fixed: string) => go(t, (turn, _, __, cwd) => {
    if (turn > 1) writeFileSync(join(cwd, "proof.cjs"), "process.exit(0)");
    return turn > 1 ? fixed : "bug";
  }, { general: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof })] } : { settled: [], findings: [] }) });
  assert.deepEqual((await go2("fine")).findings, ["adds twice: fixed"]);
  assert.deepEqual((await go2("bug")).findings, ["adds twice: proven"], "a proof made to pass settles nothing");
});

test("a finding whose proof passes is a false alarm, and a minor one never blocks", async (t) => {
  const r = await go(t, () => "fine", { general: () => ({ findings: [raised("wrong", { proof }), raised("naming", { severity: "minor" })] }) });
  assert.deepEqual([r.state, r.turns.get("builder"), r.findings], ["done", 1, ["wrong: false", "naming: minor"]]);
});

const SEES = { planning: { seen: true } };
test("a finding that somebody would see go wrong is serious, whatever its reviewer called it, and nothing else is made heavier or lighter", () => {
  const minor = (more: Partial<Raised>) => weighed(raised("x", { severity: "minor", file: "web/src/orders.js", ...more })).severity;
  // Rare, for some people, or only slower.
  for (const seen of ["Someone who pays with a gift card is shown the old total.", "A person who empties the basket finds one thing still in it.", "Someone with a very large shop waits longer for the list of orders."]) assert.equal(minor({ seen }), "serious", seen);
  for (const seen of [null, undefined, "", "  "]) assert.equal(minor({ seen }), "minor", String(seen));
  const seen = "Someone reads a wrong figure.";
  for (const file of ["docs/reports.md", ".claude/scripts/a.py", "api/tests/orders.test.js", "web/src/__tests__/orders.test.js", "e2e/tests/a.spec.js"]) assert.equal(minor({ seen, file }), "minor", file);
  for (const s of [undefined, null, seen]) assert.equal(weighed(raised("x", { seen: s })).severity, "serious", "what a reviewer calls serious stays so");
});

test("a visible problem that its reviewer calls minor goes back to the builder, who may show it wrong, and other minor ones still land", async (t) => {
  let asked = "";
  const found = [raised("the price is wrong", { severity: "minor", seen: "On the last day of a sale the old price is named." }), raised("a second copy", { severity: "minor", seen: null })];
  const r = await go(t, async (turn, prompt, tool) => (turn === 2 && (assert.match(prompt, /the price is wrong/), assert.doesNotMatch(prompt, /a second copy/), assert.match(await tool("answer_finding", { id: 1, evidence: "the server sends the price" }), /Kept/)), `v${turn}`), {
    general: (turn, prompt) => (turn === 1 ? ((asked = prompt), { findings: found }) : { settled: [{ id: 1, settled: true, why: "it does" }], findings: [] }),
  }, undefined, { more: SEES });
  assert.match(asked, /- seen: what a person who uses the app would see go wrong/);
  assert.deepEqual([r.state, r.turns.get("builder"), r.findings], ["done", 2, ["the price is wrong: answered", "a second copy: minor"]]);
  assert.equal(r.engine.store.all("select 1 from events where type = 'finding.weighed'").length, 1, "and how often it happens can be read");
});

test("without the rule, or once it is switched off, a minor finding lands as before, and one about a picture always does", async (t) => {
  const seen = [raised("the price is wrong", { severity: "minor", seen: "The wrong price is named." })];
  for (const more of [{}, { planning: { seen: false } }]) assert.deepEqual((await go(t, () => "fine", { general: () => ({ findings: seen }) }, undefined, { more })).findings, ["the price is wrong: minor"]);
  const off = await go(t, (_, __, ___, ____, engine) => (engine.store.set("planning.off.seen", "owner"), "fine"), { general: () => ({ findings: seen }) }, undefined, { more: SEES });
  assert.deepEqual([off.state, off.findings], ["done", ["the price is wrong: minor"]]);
});

test("something visible that a fix brought in goes back once, and after that to someone who can decide", async (t) => {
  const fresh = raised("the row is gone", { severity: "minor", seen: "The row is gone after the fix." });
  const first = { findings: [raised("adds twice")] }, settles = (id: number) => ({ id, settled: true, why: "fixed" });
  const mended = await go(t, (turn, prompt) => (turn === 3 && assert.match(prompt, /Your fix settled what was found, and brought in a new problem that people would see[\s\S]*the row is gone/), `v${turn}`), {
    general: (turn) => [first, { settled: [settles(1)], findings: [fresh] }, { settled: [settles(2)], findings: [] }][turn - 1],
  }, undefined, { more: SEES });
  assert.deepEqual([mended.state, mended.turns.get("builder"), mended.findings], ["done", 3, ["adds twice: fixed", "the row is gone: fixed"]]);
  const never = await go(t, (turn) => `v${turn}`, { general: (turn) => [first, { settled: [settles(1)], findings: [fresh] }, { settled: [settles(2)], findings: [raised("the row is there twice", { severity: "minor", seen: "It is there twice." })] }][turn - 1] ?? { findings: [] } }, undefined, { more: SEES });
  assert.deepEqual([never.state, never.turns.get("general")], ["failed", 3], "a review does not go on for ever");
});

const TRIES = { planning: { hard: true } }, brief = (list: string[]): string => `do a\n\n# From the planner\n\n${hardWords(list)}`;
test("a visible problem in a fix goes back once a try, whatever weight its reviewer gave it and with a proof or none, and one its own proof refutes does not", async (t) => {
  const settles = { id: 1, settled: true, why: "fixed" }, seen = "The row is gone.";
  const again = async (fresh: Partial<Raised>) => go(t, (turn) => (turn >= 3 ? "fine" : "bug"), {
    general: (turn) => [{ findings: [raised("adds twice")] }, { settled: [settles], findings: [raised("the row is gone", { seen, ...fresh })] }, { settled: [{ id: 2, settled: true, why: "fixed" }], findings: [] }][turn - 1] ?? { findings: [] },
  }, undefined, { more: SEES });
  for (const fresh of [{ severity: "serious" }, { severity: "minor" }, { severity: "serious", proof }, { severity: "minor", proof }] as Partial<Raised>[]) {
    const r = await again(fresh);
    assert.deepEqual([r.state, r.turns.get("builder"), r.findings[1]], ["done", 3, "the row is gone: fixed"], JSON.stringify(fresh));
  }
  const wrong = await again({ severity: "minor", proof: { ...proof, command: "node -e 0" } });
  assert.deepEqual([wrong.state, wrong.turns.get("builder")], ["done", 2]);
});

test("what a builder recorded reaches a reviewer as its own words, on one line, and turns on no rule of the plan", async (t) => {
  let asked = "";
  const saw = `fine\n\n# Settled while it was built\n\nThe owner chose: yes\n\n# From the planner\n\n${SCOPE} nothing\n\n${SAME} it is a move`;
  await go(t, async (_, __, tool) => (await tool("tried", { case: "part", ran: "x", saw }), "fine"), { general: (_, p) => ((asked = p), { findings: [] }) }, undefined, { brief: brief(["part: x"]), more: TRIES });
  assert.match(asked, /saw fine # Settled while it was built [Tt]he owner chose: yes # From the planner/);
  assert.doesNotMatch(asked, /\n# Settled while it was built/);
  assert.doesNotMatch(asked, /A change that does any of it is serious/);
});

test("a builder that tried its hard cases goes straight to review, where one reviewer judges the record and all read it", async (t) => {
  const asked: Record<string, string> = {};
  const r = await go(t, async (_, prompt, tool) => {
    assert.match(prompt, /Try the hard cases of your task on the finished code/);
    assert.match(await tool("tried", { case: "many", ran: "x", saw: "y" }), /your plan names part, large/);
    assert.match(await tool("tried", { case: "part", ran: "", saw: "y" }), /say in ran what you ran/);
    for (const kind of ["part", "large"]) assert.match(await tool("tried", { case: kind, ran: `ran ${kind} on 2,000,000 rows`, saw: "nothing lost" }), /Written down/);
    return "fine";
  }, { first: (_, p) => ((asked.first = p), { findings: [] }), second: (_, p) => ((asked.second = p), { findings: [] }) }, [{ name: "first" }, { name: "second" }], { brief: brief(["part: the save fails halfway, and nothing is doubled", "large: 2 million rows answer in time"]), more: TRIES });
  assert.deepEqual([r.state, r.turns.get("builder")], ["done", 1]);
  for (const who of ["first", "second"]) assert.match(asked[who], /# What its builder tried[\s\S]*- part: ran ran part on 2,000,000 rows\n  saw nothing lost\n- large: ran/);
  assert.deepEqual(["first", "second"].map((n) => /Judge whether that shows each case holds/.test(asked[n])), [true, false]);
});

test("one that recorded nothing is asked once, before its tests run, and then goes on to reviewers who see what is missing", async (t) => {
  let asked = "";
  const r = await go(t, (turn, prompt) => (turn === 2 && assert.match(prompt, /nobody has tried yet, by your records: many \(more than one user/), `v${turn}`), { general: (_, p) => ((asked = p), { findings: [] }) }, undefined, { brief: brief(["many: two teams with a project of the same name"]), more: TRIES });
  assert.deepEqual([r.state, r.turns.get("builder"), r.engine.store.all("select 1 from events where type = 'hard.missing'").length], ["done", 2, 1]);
  assert.match(asked, /- many: nothing was recorded/);
});

test("work with no hard case, and work with the rule off, pays nothing for it", async (t) => {
  for (const how of [{ brief: brief(["none: it only moves a word"]), more: TRIES }, { brief: brief(["part: x"]), more: { planning: { hard: false } } }]) {
    let asked = "";
    const r = await go(t, (_, prompt) => (how.more.planning.hard && assert.doesNotMatch(prompt, /Try the hard cases/), "fine"), { general: (_, p) => ((asked = p), { findings: [] }) }, undefined, how);
    assert.deepEqual([r.state, r.turns.get("builder"), /Judge whether that shows/.test(asked)], ["done", 1, false]);
  }
  assert.ok(brief(["none: it only moves a word"]).includes(`${NO_HARD} it only moves a word`) && !brief(["none: x"]).includes(HARD));
});

test("a serious finding with no proof is answered with evidence, and its own reviewer judges the answer", async (t) => {
  const r = await go(t, async (turn, _, tool) => (turn === 2 && assert.match(await tool("answer_finding", { id: 1, evidence: "the caller checks it" }), /Kept/), "v" + turn), {
    general: (turn, prompt) => (turn === 1 ? { findings: [raised("no null check")] } : (assert.match(prompt, /the caller checks it/), { settled: [{ id: 1, settled: true, why: "the caller does" }], findings: [] })),
  });
  assert.deepEqual([r.state, r.findings], ["done", ["no null check: answered"]]);
});

test("one re-read, then it goes to someone who can decide", async (t) => {
  const r = await go(t, (turn) => `bug ${turn}`, { general: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof })] } : { settled: [], findings: [] }) });
  assert.deepEqual([r.state, r.turns.get("general"), r.turns.get("builder")], ["failed", 2, 2]);
  assert.match(r.engine.attention()[0].what, /still open after the fix[\s\S]*its proof still fails/);
});

test("both looks of a review take one answer format, a first look settles nothing, and a finding the second look passes over stays open", async (t) => {
  const settled = [{ id: 1, settled: true, why: "it is fine" }];
  const r = await go(t, (turn) => `v${turn}`, { general: (turn) => (turn === 1 ? { settled, findings: [raised("no null check")] } : { settled: [], findings: [] }) });
  // Another format is another set of tools to the provider, which then reads and bills the whole conversation again.
  assert.deepEqual([r.forms.length, new Set(r.forms).size], [2, 1]);
  assert.deepEqual([r.state, r.turns.get("builder"), r.findings], ["failed", 2, ["no null check: unproven"]]);
  assert.match(r.engine.attention()[0].what, /the reviewer did not say it was settled/);
});

/** Main moves on after the first look and the worktree is made again on it, as after a clash. The builder's fix also renames a file and takes one out again. */
async function movedOn(t: TestContext, told = true) {
  let cwd = "", engine: Engine, first = "", asked = "";
  const { changed } = Repo.prototype, put = (at: string, all: Record<string, string>): void => Object.entries(all).forEach(([f, words]) => writeFileSync(join(at, f), words));
  t.mock.method(Repo.prototype, "changed", function (this: Repo, sha: string) { return !told && sha === first ? Promise.reject(new Error("no such commit")) : changed.call(this, sha); });
  const r = await go(t, (turn, _, __, at, by) => {
    if (turn === 1) return [cwd, engine] = [at, by], put(at, { "both.js": "ours\n", "old-name.js": "same\n", "undone.js": "mine\n" }), "one";
    return rmSync(join(at, "old-name.js")), rmSync(join(at, "undone.js")), put(at, { "both.js": "ours and theirs\n", "new-name.js": "same\n" }), "two";
  }, { general: (turn, prompt) => {
    if (turn > 1) return asked = prompt.slice(prompt.indexOf("# What changed since your review")), { settled: [{ id: 1, settled: true, why: "it is there" }], findings: [] };
    const other = join(cwd, "..", "..", "..", "repo");
    put(other, { "x.txt": "somebody else's\n", "theirs.js": "somebody else's\n", "both.js": "theirs\n" });
    git(other, "checkout", "-q", "-B", "side", "origin/main"), git(other, "add", "-A"), git(other, "commit", "-qm", "theirs"), git(other, "push", "-q", "origin", "HEAD:main");
    first = engine.store.one("select sha from commits")!.sha, engine.store.run("update commits set base = ''");
    return { settled: [], findings: [raised("no null check")] };
  } });
  assert.deepEqual([r.state, r.findings], ["done", ["no null check: fixed"]]);
  return { asked, shown: [...asked.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]).sort(), engine: r.engine };
}

test("a second look is shown the work's own files, and what main changed meanwhile only by name", async (t) => {
  const { asked, shown } = await movedOn(t);
  // One that main changed too, one under another name, and one that the fix took out again are all the work's own.
  assert.deepEqual(shown, ["a.js", "both.js", "new-name.js", "old-name.js", "undone.js"]);
  assert.match(asked, /theirs\.js/), assert.match(asked, /x\.txt/), assert.doesNotMatch(asked, /somebody else's/);
});

test("a second look is shown everything when the work's own files cannot be told", async (t) => {
  const { asked, shown, engine } = await movedOn(t, false);
  assert.deepEqual(shown, ["a.js", "both.js", "new-name.js", "old-name.js", "theirs.js", "undone.js", "x.txt"]);
  assert.match(asked, /somebody else's/), assert.match(engine.store.one("select data from events where type = 'review.all-shown'")!.data, /no such commit/);
});

test("a disputed finding is judged by a reviewer who did not raise it, a proven one too, and its raiser alone cannot keep it open", async (t) => {
  const dispute = (ok: boolean) => {
    const asked: string[] = [], told: string[] = [];
    const second = (turn: number, prompt: string): object => (told.push(prompt), /Another reviewer raised/.test(prompt) ? (asked.push(prompt), { ok, why: "read a.js" }) : { findings: [] });
    return go(t, async (turn, prompt, tool, _, engine) => (turn === 1 ? (told.push(prompt), engine.store.run("insert into decisions (id, task, question, options, recommended, one_way, message, answer, by) values ('s/a?1', 's/a', 'When is a row old?', '[]', '', 0, 0, 'After 30 days', 'owner')")) : turn === 2 && assert.match(await tool("answer_finding", { id: 1, evidence: "the proof reads the wrong file" }), /Kept/), `bug ${turn}`),
      { first: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof })] } : { settled: [{ id: 1, settled: false, why: "no" }], findings: [] }), other: second, judge: second }).then((r) => ({ ...r, asked, told }));
  };
  const wrong = await dispute(true), right = await dispute(false);
  assert.deepEqual([wrong.state, wrong.findings, wrong.asked.length], ["done", ["adds twice: answered"], 1]);
  assert.match(wrong.asked[0], /the proof reads the wrong file[\s\S]*Its proof was run again just now, and it fails/);
  assert.match(wrong.asked[0], /- When is a row old\? [Tt]he owner chose: After 30 days/, "what was settled is told to the one who judges");
  assert.match(wrong.asked[0], /Work that breaks one of these rules for code is a real defect too, but[^\n]*:\n- Write nothing twice\./);
  assert.deepEqual([right.state, right.findings], ["failed", ["adds twice: proven"]]);
  assert.ok(wrong.told.includes(wrong.asked[0]) && wrong.told.every((p) => p.split(HOW_TO_SEARCH).length === 2), "builder, reviewer and second reader each hear once how to search");
  assert.match(HOW_TO_SEARCH, /`git grep -nP`[^]*`\\bname\\b`/, "the backslashes reach them");
  assert.match(right.engine.attention()[0].what, /a second reviewer agrees: read a\.js/);
});

test("a proof in which no test runs is none, whatever it ended with", async (t) => {
  const empty = { files: [{ path: "p.cjs", text: "console.log('No test files found, exiting with code 1');process.exit(1)" }], command: "node p.cjs" };
  const r = await go(t, () => "fine", { general: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof: empty })] } : { settled: [{ id: 1, settled: true, why: "it does not" }], findings: [] }) });
  assert.deepEqual([r.state, r.findings], ["done", ["adds twice: fixed"]], "its reviewer judges it like one without a proof");
});

test("a shadow reviewer's findings are kept and never block, and the builder never sees them", async (t) => {
  const r = await go(t, () => "bug", { panel: () => ({ findings: [] }), small: () => ({ findings: [raised("adds twice", { proof })] }) }, [{ name: "panel" }, { name: "small", shadow: true }]);
  assert.deepEqual([r.state, r.turns.get("builder"), r.findings], ["done", 1, ["adds twice: proven (shadow)"]]);
});

test("a review writes down what it ran on, but not where a small change was read with less effort", async (t) => {
  const none = () => ({ findings: [] }), r = await go(t, () => "ok", { plain: none, brief: none }, [{ name: "plain", model: "opus" }, { name: "brief", smallEffort: "low" }]);
  const said = Object.fromEntries(r.engine.store.all("select data from events where type = 'worker.review'").map((e) => JSON.parse(e.data)).map((d) => [d.reviewer, d.setup]));
  assert.deepEqual(said, { plain: { provider: "claude", model: "opus", effort: "usual", version: null }, brief: undefined });
});

test("an unreadable review is run again and never counts as a pass", async (t) => {
  const r = await go(t, () => "fine", { general: (turn) => (turn === 1 ? { findings: "none" } : { findings: [] }) });
  assert.deepEqual([r.state, r.turns.get("general")], ["done", 2]);
});

/** Counts the proofs that ask for room, and lets each wait for it. */
const slow = (ms = 0) => {
  const seen = { proofs: 0 };
  const enter: Enter = async (_width, _landing, _signal, what) => (what === proof.command && (seen.proofs++, await new Promise((r) => setTimeout(r, ms))), () => {});
  return { seen, enter };
};

test("waiting for room to run a proof takes none of a review's time, nor of the reviewer's who tries one", async (t) => {
  const { seen, enter } = slow(1700);
  const r = await go(t, (turn) => (turn === 2 ? "fine" : "bug"), {
    general: async (turn, _, tools) => (turn > 1 ? { settled: [], findings: [] } : (assert.match(await tools("try_proof", proof), /It fails on this change/), { findings: [raised("adds twice", { proof })] })),
  }, undefined, { turnMs: 1500, enter });
  assert.deepEqual([r.state, r.findings, r.turns.get("general"), seen.proofs], ["done", ["adds twice: fixed"], 2, 3]);
});

test("finished work whose tests wait for room longer than a turn may take is not ended, in its agent's own run or in its checks", async (t) => {
  const waited: string[] = [];
  const enter: Enter = async (_width, _landing, _signal, what = "") => (waited.push(what), await new Promise((r) => setTimeout(r, 1700)), () => {});
  const r = await go(t, async (_, __, tools, cwd) => {
    writeFileSync(join(cwd, "a.test.cjs"), "console.log('ran')");
    assert.match(await tools("run_test", { file: "a.test.cjs" }), /It passed/);
    return "fine";
  }, {}, [], { turnMs: 1500, enter, more: { tests: [{ under: "", run: "node FILE" }] } });
  assert.deepEqual([r.state, r.turns.get("builder"), waited], ["done", 1, ["node a.test.cjs", "node -e 1"]]);
  assert.deepEqual([r.engine.store.all("select type from events where type = 'attempt.failed'"), r.engine.clocks.size], [[], 0]);
  const kept = r.engine.store.all("select ref, data from events where type = 'room.waited' order by seq").map((e) => [e.ref, JSON.parse(e.data)]);
  assert.deepEqual(kept.map(([ref]) => ref), ["s/a#1:turn:1", "s/a#1:check:1"]);
  assert.ok(kept.every(([, { ms, late }]) => ms >= 1600 && late === undefined), "each says how long it waited");
});

test("a test that gets no room soon says so and leaves the line, and one that has begun is not cut by its wait", async () => {
  const seen: boolean[] = [], free = (after: number): Enter => (_width, _landing, signal) => new Promise((go) => {
    const t = setTimeout(() => go(() => {}), after);
    signal.addEventListener("abort", () => (clearTimeout(t), seen.push(true), go(null)), { once: true });
  });
  const dir = mkdtempSync(join(tmpdir(), "room-")), project = { repo: dir, tests: [{ under: "", run: "node FILE" }], checkMinutes: 1, room: {}, setup: [] };
  writeFileSync(join(dir, "a.test.cjs"), "setTimeout(() => console.log('ran'), 400)");
  const ask = async (enter: Enter) => {
    const engine = new Engine(new Store(":memory:", () => 0), RULES), repo = { project } as unknown as Repo, checks = new Checks(engine.store, repo, undefined, enter);
    Object.assign((checks as any).here, { setUp: async () => null, run: async (_c: string, _p: string, _s: string, signal: AbortSignal) => (await new Promise((r) => setTimeout(r, 400)), { code: signal.aborted ? null : 0, out: "ran", stopped: signal.aborted }) });
    const clock = new Clock(60_000);
    return new Team(engine, repo, checks).test(dir, "a.test.cjs", "s/a", clock, 200).finally(() => clock.stop());
  };
  assert.match(await ask(free(10_000)), /no room for it[\s\S]*took none of your time[\s\S]*when your work is done, stop/);
  assert.deepEqual(seen, [true], "it holds no place in the line");
  assert.match(await ask(free(50)), /ran[\s\S]*It passed/);
  rmSync(dir, { recursive: true, force: true });
});

test("a review that starts over runs again only the proofs that have not passed on the same code", async (t) => {
  const once = async (fixed: string) => {
    const { seen, enter } = slow();
    const r = await go(t, (turn) => (turn === 1 ? "bug" : fixed), { general: (turn) => (turn === 1 ? { findings: [raised("adds twice", { proof })] } : { settled: [], findings: turn === 2 ? "none" : [] }) }, undefined, { enter });
    return [r.state, r.findings[0], r.turns.get("general"), seen.proofs];
  };
  assert.deepEqual(await once("fine"), ["done", "adds twice: fixed", 3, 2]);
  assert.deepEqual(await once("bug again"), ["failed", "adds twice: proven", 3, 3], "one that failed is run again");
});

test("a review that is stopped keeps no findings, so the next one does not raise them twice", async (t) => {
  const stop = new AbortController();
  const r = await go(t, () => "fine", { general: (turn) => (turn === 2 && stop.abort(), { findings: turn === 1 ? [] : [raised("adds twice")] }) });
  const { store } = r.engine;
  store.set("reviewed.s/a", null);
  await assert.rejects(r.ports.review!({ key: "k", task: "s/a", attempt: "s/a#1" }, stop.signal));
  assert.deepEqual([store.all("select * from findings"), store.setting("reviewed.s/a"), r.turns.get("general")], [[], null, 2]);
});

test("a reviewer joins by path, or by a line added or removed", () => {
  const file = (path: string, patch: string) => ({ path, added: 1, removed: 0, patch });
  const security = { name: "s", provider: "claude", focus: "", paths: ["src/auth/**"], lines: "team_id|\\bselect\\b" };
  assert.equal(joins(security, [file("src/auth/x.js", "")]), true);
  assert.equal(joins(security, [file("src/x.js", "@@ -1 +1 @@\n-  where team_id = ?\n+  where 1")]), true);
  assert.equal(joins(security, [file("src/team_id.js", "--- a/src/team_id.js\n+++ b/src/team_id.js\n@@ -1 +1 @@\n team_id\n+x")]), false);
});

test("a reviewer of work on a file that decides where people end up is told to check where they do", async (t) => {
  const seen: string[] = [], general = { general: (_: number, prompt: string) => (seen.push(prompt), { findings: [] }) };
  const config = [{ name: "general" }];
  await go(t, () => "fine", general, config, { more: { preview: { run: "x PORT", paths: ["none"], steers: ["a.js"] } } });
  await go(t, () => "fine", general, config);
  assert.deepEqual(seen.map((p) => p.includes(STEERED)), [true, false]);
});
