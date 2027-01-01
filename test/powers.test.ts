// The powers of the orchestrator: what each lets it do, all that each refuses, and that only the owner's own hand switches one.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { mindFor, modelsFor } from "../src/chosen.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { grantEdit, notGrantable } from "../src/grants.ts";
import type { Learning } from "../src/learn.ts";
import { Live } from "../src/live.ts";
import { isOdd, LiveWatch, rowsIn } from "../src/live-errors.ts";
import type { Plans } from "../src/plans.ts";
import { POWERS, powerOn, powersNow } from "../src/powers.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Rulings } from "../src/rulings.ts";
import { Settings } from "../src/settings.ts";
import { Combine } from "../src/combine.ts";
import { Finish } from "../src/finish.ts";
import { Shelf } from "../src/shelf.ts";
import { Store } from "../src/store.ts";
import { NO_ROWS } from "../src/team.ts";
import { update } from "../src/updates.ts";

const HOUR = 3_600_000, SKILL = ".claude/skills/tidy/SKILL.md", WHY = "the figures it quotes are out of date";
const helper = { models: [{ model: "fable", effort: "high", level: "Week (Fable)" }, { model: "opus", effort: "max" }], after: 2, perDay: 5, stopAt: 85, stopAtOpen: 60 };
const rules = { ...RULES, slots: 0, helper, oneWay: { touches: [], paths: [".claude/hooks/**", ".claude/reference/guarded.md", "guard/**"] } };
const project = { steps: { run: "true", list: [{ name: "build", about: "b" }] }, deploys: [], buildChecks: [], landChecks: [{ run: "node .claude/reference/named.md", paths: ["**"] }], batch: 6, allowChecks: ["true"], quickChecks: ["true"], early: [], track: null, models: { claude: "usual" }, rules, guides: { rules: ["CLAUDE.md"], skills: [".claude/skills/diagnose"] }, asks: { migrations: ["m/**"] } } as unknown as Project;
const task = (key: string, deps: string[] = [], files = [`${key}.ts`]) => ({ key, title: key, brief: "b", deps, files, checks: ["true"] });
const LIVE = { where: "database", question: "q", minutes: 15, days: 7 };

function hamlet(t?: TestContext) {
  const time = { now: new Date(2026, 11, 27, 9, 0).getTime() }, store = new Store(":memory:", () => time.now), engine = new Engine(store, rules);
  const tree = t ? mkdtempSync(join(tmpdir(), "powers-")) : "/none";
  t?.after(() => rmSync(tree, { recursive: true, force: true }));
  const later: Record<string, string[]> = {}, fits: { files: string[] | null } = { files: null };
  const repo = { project, tree: () => tree, upstreamNow: async () => "main", without: async () => (fits.files ? { files: fits.files } : { sha: "x" }) };
  const queue = new Queue(engine, repo as never, {} as never), judged = { ok: true }, asked: string[] = [];
  const rulings = new Rulings(engine, queue, {} as never, { judge: async (_: string, __: string, question: string) => (asked.push(question), { ok: judged.ok, why: "it does" }) } as never);
  const answers: (string | Error)[] = [], watch = new LiveWatch(engine, { lookUp: async () => { const a = answers.shift() ?? NO_ROWS; if (a instanceof Error) throw a; return a; } }, LIVE);
  const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning, undefined, undefined, undefined, undefined, rulings, undefined, undefined, undefined, watch, new Live(engine, repo as never, rulings, {} as never, async () => null), new Shelf(engine, {} as never, rulings, {} as never), undefined, undefined, new Finish(engine, project, {} as never, {} as never, {} as never, rulings, {} as never), undefined, new Combine(engine, { combines: true } as never, {} as never, rulings));
  const call = (name: string, args: object, by = "orchestrator") => callTool(tools, name, args, by) as any;
  engine.createSwarm("s", "g", [task("a"), task("b"), task("c", ["b"])]);
  const live = (id: string, batch: number, paths = [`${id}.ts`]) => (store.run("update tasks set state = 'done' where id = ?", id), store.run("insert into commits (task, base, sha, paths) values (?, 'b', 'x', ?)", id, JSON.stringify(paths)), store.run("insert into cars (task, sha, state, batch, landed) values (?, 'x', 'landed', ?, ?)", id, batch, `sha-${id}`), store.event("car.live", id, { batch }));
  const listed = () => toolList(tools, (p) => powerOn(store, p)).map((x: any) => x.name as string), uses = () => store.all("select ref, data from events where type = 'power.used' order by seq").map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));
  const judge = async () => { const e = store.one("select * from effects where kind = 'judge' and state = 'pending'"); if (e) (store.run("update effects set state = 'started', began = 1 where key = ?", e.key), await rulings.carry(e, new AbortController().signal)); };
  return { time, store, engine, queue, rulings, tools, call, live, listed, uses, judge, judged, asked, answers, watch, tree, fits, later };
}

// ---- The switches ----

test("each power is on unless the owner's own hand switches it off, and off it is neither listed nor to be used", async () => {
  const h = hamlet(), GIVES = { "edit-protected": ["grant_edit"], "choose-model": ["choose_model"], "card-answers": ["release_on_card"], "undo-live": ["undo_live"], "live-errors": ["live_errors"], "shelve-items": ["shelve_item"], "combine-items": ["combine_items"], "close-done": ["close_done"], "live-steps": ["live_step"] } as const;
  assert.deepEqual(Object.keys(GIVES), Object.keys(POWERS));
  h.live("s/a", 1);
  const args: Record<string, object> = { grant_edit: { task: "s/b", file: SKILL, why: WHY }, choose_model: { task: "s/b", model: "usual", effort: "low", why: "it only renames a file" }, release_on_card: { task: "s/b", card: "s/a?1", why: WHY }, undo_live: { task: "s/a", why: WHY, after: "fix" }, live_errors: {}, combine_items: { keep: "bd-1", items: ["bd-2"], words: "yes", why: WHY }, shelve_item: { item: "bd-1", how: "close", card: "s/a?1", why: WHY }, close_done: { item: "bd-1", card: "s/a?1", why: WHY }, live_step: { step: "build", what: "1", words: "yes" } };
  for (const [power, names] of Object.entries(GIVES)) {
    for (const by of ["orchestrator", "session:abc", "relay:abc", "s/a#1"]) assert.throws(() => h.call("switch_power", { power, state: "off" }, by), /only [Tt]he owner/, by);
    assert.ok(names.every((n) => h.listed().includes(n)), power);
    assert.equal(h.call("switch_power", { power, state: "off" }, "owner"), `${power} is off`);
    assert.equal(h.store.setting(`power.off.${power}`), "owner");
    assert.ok(names.every((n) => !h.listed().includes(n)), power);
    for (const n of names) await assert.rejects(async () => h.call(n, args[n]), /switched this off/, n);
    h.call("switch_power", { power, state: "on" }, "owner");
    assert.equal(h.store.setting(`power.off.${power}`), null, "a row stands only while it is off");
  }
  assert.ok(!h.listed().includes("switch_power"));
  assert.deepEqual(h.store.all("select data from events where type = 'power.switched' limit 2").map((e) => JSON.parse(e.data)), [{ was: "on", now: "off", by: "owner" }, { was: "off", now: "on", by: "owner" }]);
  h.call("switch_power", { power: "undo-live", state: "on" }, "owner");
  assert.equal(h.store.one("select count(*) n from events where type = 'power.switched'")!.n, 18, "a press that changes nothing is no change");
  assert.throws(() => h.call("switch_power", { power: "helper", state: "off" }, "owner"), /power is one of/);
  assert.deepEqual(h.uses(), [], "a refusal is no use");
});

test("a power is the orchestrator's alone, runs out for the day, and each use is told to the owner at once as its own act", () => {
  const h = hamlet(), choose = (by?: string) => h.call("choose_model", { task: "s/b", model: "usual", effort: "low", why: "it only renames a file" }, by);
  for (const by of ["session:abc", "relay:abc", "owner"]) assert.throws(() => choose(by), /orchestrator's own/, by);
  const seen = h.store.one("select max(seq) s from events")!.s;
  choose();
  const said = update(h.engine, h.queue, [], seen, h.time.now)!;
  assert.deepEqual(said.rows.find((r) => r.label === "Did by itself")!.items, [{ title: "Chose usual at low effort: it only renames a file", task: "s/b" }]);
  assert.deepEqual(h.uses().map((u) => [u.power, u.by]), [["choose-model", "orchestrator"]]);
  for (let i = 1; i < POWERS["choose-model"].perDay; i += 1) choose();
  assert.throws(() => choose(), /all it may be/);
  assert.equal((powersNow(h.store) as any[]).find((p) => p.name === "choose-model").used_today, POWERS["choose-model"].perDay);
  h.time.now += 25 * HOUR;
  choose();
});

// ---- One edit to one protected file ----

test("a grant is for one text that agents read, and for nothing that runs, guards, permits or holds a secret", () => {
  assert.equal(notGrantable(SKILL, project), null);
  assert.equal(notGrantable(".claude/reference/notes/db.md", project), null);
  for (const file of [".claude", ".claude/skills", ".claude/skills/", ".claude/skills/**", ".claude/skills/*/SKILL.md", ".claude/skills/../settings.json", ".claude/skills/../../src/a.md", "/etc/x.md", "CLAUDE.md", "src/a.md", "../.claude/skills/a/b.md", ".claude/settings.json", ".claude/settings.local.json", ".claude/hooks/a.md", ".claude/scripts/ask-owner.sh",
    ".claude/lib/a.md", ".claude/rules/local-dev.md", ".claude/banned-classes.d/x.tsv", ".claude/skills/tidy/run.sh", ".claude/skills/tidy/run.mjs", ".claude/skills/tidy/config.json", ".claude/approvals.yml", ".claude/reference/secrets.md", ".claude/reference/permission-modes.md", ".claude/reference/api-token.md",
    ".claude/reference/guarded.md", ".claude/reference/named.md", ".claude/skills/diagnose/SKILL.md", ".claude/skills/a b/SKILL.md", ".CLAUDE/skills/tidy/SKILL.md", ".claude/skills/tidy/SKILL.md\n"]) assert.notEqual(notGrantable(file, project), null, file);
});

function granted(t: TestContext) {
  const h = hamlet(t), text = "---\nname: tidy\nallowed-tools: Read, Grep\n---\n\nOld words. Run !`date` first.\n";
  mkdirSync(join(h.tree, ".claude/skills/tidy"), { recursive: true });
  writeFileSync(join(h.tree, SKILL), text), writeFileSync(join(h.tree, ".claude/skills/tidy/other.md"), "other");
  const agents = new AgentTools(h.engine, Buffer.from("k"), () => []);
  agents.protects = { project, tree: () => h.tree };
  const run = (id: string) => (h.store.run("update tasks set state = 'running', attempt = 1 where id = ?", id), h.store.run("insert or ignore into attempts (id, task, n, provider, state) values (?, ?, 1, 'claude', 'running')", `${id}#1`, id));
  const edit = async (id: string, file: string, words: string): Promise<string> => ((await agents.handle(`${id}#1`, { id: 1, method: "tools/call", params: { name: "edit_protected", arguments: { file, text: words } } })) as any).result.content[0].text;
  const offered = async (id: string): Promise<boolean> => ((await agents.handle(`${id}#1`, { id: 1, method: "tools/list" })) as any).result.tools.some((x: any) => x.name === "edit_protected");
  run("s/a"), run("s/b");
  return { ...h, text, edit, run, offered, now: () => readFileSync(join(h.tree, SKILL), "utf8") };
}

test("the named task changes the named file once, and then no more, and no other task or file at all", async (t) => {
  const h = granted(t), next = h.text.replace("Old words", "New words");
  assert.match(await h.edit("s/a", SKILL, next), /no grant/);
  assert.match(h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY }), /Granted/);
  assert.match(h.store.one("select body from messages where recipient = 's/a' order by id desc limit 1")!.body, /edit_protected/);
  assert.ok(JSON.parse(h.store.one("select files from tasks where id = 's/a'")!.files).includes(SKILL));
  assert.throws(() => h.call("grant_edit", { task: "s/a", file: ".claude/skills/tidy/other.md", why: WHY }), /One at a time/);
  assert.match(await h.edit("s/b", SKILL, next), /no grant/);
  assert.match(await h.edit("s/a", ".claude/skills/tidy/other.md", next), /for \.claude\/skills\/tidy\/SKILL\.md and no other/);
  assert.match(await h.edit("s/a", SKILL, next), /changed\. That was your one edit/);
  assert.equal(h.now(), next);
  assert.match(await h.edit("s/a", SKILL, h.text), /no grant/);
  assert.equal(h.now(), next);
  assert.deepEqual(h.uses().map((u) => [u.power, u.ref, u.file]), [["edit-protected", "s/a", SKILL]]);
});

test("an edit cannot widen rights, run a command, hold a key, empty the file or leave the worktree, and a refused one is not used up", async (t) => {
  const h = granted(t);
  h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY });
  for (const [bad, why] of [[h.text.replace("Read, Grep", "Read, Grep, Bash"), /between ---/], [h.text.replace("name: tidy", "name: tidy\nhooks: x"), /between ---/], [h.text.replace("---\nname", "name"), /between ---/], [`${h.text}\nThen !\`rm -rf x\``, /runs by itself/], [`${h.text}\n\`\`\`!\nrm x\n\`\`\`\n`, /runs by itself/],
    [`${h.text}\nUse sk-${"x".repeat(24)}`, /password, key or token/], ["  ", /empty/], ["x".repeat(200_001), /over 200000/], [h.text, /text it has now/]] as const) assert.match(await h.edit("s/a", SKILL, bad), why);
  assert.equal(h.now(), h.text);
  // A link in its place leads out of the worktree.
  const outside = join(mkdtempSync(join(tmpdir(), "outside-")), "SKILL.md");
  t.after(() => rmSync(join(outside, ".."), { recursive: true, force: true }));
  writeFileSync(outside, "theirs");
  rmSync(join(h.tree, SKILL)), symlinkSync(outside, join(h.tree, SKILL));
  assert.match(await h.edit("s/a", SKILL, "mine"), /not a plain file/);
  rmSync(join(h.tree, ".claude/skills/tidy"), { recursive: true }), symlinkSync(join(outside, ".."), join(h.tree, ".claude/skills/tidy"));
  assert.match(await h.edit("s/a", SKILL, "mine"), /not a plain file/);
  assert.equal(readFileSync(outside, "utf8"), "theirs");
  rmSync(join(h.tree, ".claude/skills/tidy"));
  assert.match(await h.edit("s/a", SKILL, "mine"), /not a plain file/);
  assert.equal(existsSync(join(h.tree, SKILL)), false, "it makes no new file");
});

test("a grant ends with its task, also when that is taken up again, and at once when the owner switches the power off", async (t) => {
  for (const end of ["task.done", "task.failed", "task.dropped"]) {
    const h = granted(t);
    h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY });
    h.store.event(end, "s/a", {});
    assert.match(await h.edit("s/a", SKILL, "new"), /no grant/, end);
  }
  const h = granted(t);
  h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY });
  assert.equal(await h.offered("s/a"), true);
  h.call("switch_power", { power: "edit-protected", state: "off" }, "owner");
  assert.equal(await h.offered("s/a"), false);
  assert.match(await h.edit("s/a", SKILL, "new"), /there is no tool|switched this off/);
  assert.equal(h.now(), h.text);
  h.store.run("update tasks set state = 'done' where id = 's/b'");
  h.call("switch_power", { power: "edit-protected", state: "on" }, "owner");
  assert.throws(() => h.call("grant_edit", { task: "s/b", file: SKILL, why: WHY }), /is done/);
  assert.throws(() => h.call("grant_edit", { task: "s/z", file: SKILL, why: WHY }), /no task/);
  assert.throws(() => h.call("grant_edit", { task: "s/a", file: SKILL, why: "because" }), /why says/);
});

test("a file another unfinished task may change is not granted", (t) => {
  const h = granted(t);
  h.engine.createSwarm("two", "g", [task("x", [], [SKILL]), task("y")]);
  assert.throws(() => h.call("grant_edit", { task: "two/y", file: SKILL, why: WHY }), /could run together/);
  assert.deepEqual(h.uses(), []);
});

// ---- Model and effort ----

test("a task gets a model the project names, with a reason, while enough of the plan is left for it", () => {
  const h = hamlet(), levels = (all: number, fable: number) => (h.store.set("level.claude.main", JSON.stringify({ levels: [{ name: "Week (all models)", used: all }, { name: "Week (Fable)", used: fable }] })), h.store.set("limit.claude.main.week", JSON.stringify({ extra: false, at: 1 })));
  const choose = (args: object = {}) => h.call("choose_model", { task: "s/b", model: "fable", effort: "high", why: "it untangles three sign-in paths", ...args }), mind = () => mindFor(h.store, project, "s/b", "claude");
  assert.throws(() => choose(), /nobody can say how much/);
  levels(10, 10);
  for (const [args, why] of [[{ model: "gpt" }, /allows for claude: usual, fable, opus/], [{ effort: "huge" }, /effort is/], [{ why: "hard" }, /say why/], [{ task: "s/z" }, /no task/]] as const) assert.throws(() => choose(args), why);
  assert.equal(mind(), null);
  assert.match(choose(), /built with fable at high effort\./);
  assert.deepEqual(mind(), { model: "fable", effort: "high" });
  assert.equal(mindFor(h.store, project, "s/a", "claude"), null, "it is that task's alone");
  assert.equal(mindFor(h.store, project, "s/b", "codex"), null);
  assert.equal(mindFor(h.store, { ...project, rules: { ...rules, helper: null } } as Project, "s/b", "claude"), null, "a model the settings no longer name");
  levels(10, 85);
  assert.equal(mind(), null, "its share is used up when the task begins");
  assert.throws(() => choose(), /85% of the plan's share for fable/);
  choose({ model: "usual", effort: "low" });
  assert.deepEqual(mind(), { model: "usual", effort: "low" }, "the usual one needs no share of its own");
  h.call("switch_power", { power: "choose-model", state: "off" }, "owner");
  assert.equal(mind(), null, "a choice made before stops counting too");
  h.call("switch_power", { power: "choose-model", state: "on" }, "owner");
  h.store.run("update tasks set state = 'done' where id = 's/b'");
  assert.throws(() => choose({ model: "usual" }), /is done/);
});

test("a quick change can name its model from the start, and a wrong one starts nothing", async () => {
  const h = hamlet(), quick = async (more: object) => h.call("quick_change", { ask: "Rename it", ...more }), n = () => h.store.one("select count(*) n from swarms where id like 'quick-%'")!.n;
  await assert.rejects(quick({ model: "gpt", effort: "low", model_why: "it only renames a file" }), /allows for claude/);
  await assert.rejects(quick({ model: "usual" }), /effort is/);
  h.call("switch_power", { power: "choose-model", state: "off" }, "owner");
  await assert.rejects(quick({ model: "usual", effort: "low", model_why: "it only renames a file" }), /switched this off/);
  h.call("switch_power", { power: "choose-model", state: "on" }, "owner");
  assert.equal(n(), 0);
  assert.equal(await quick({ model: "usual", effort: "low", model_why: "it only renames a file" }), "quick-1/change");
  assert.deepEqual(mindFor(h.store, project, "quick-1/change", "claude"), { model: "usual", effort: "low" });
});

test("what each task used is told with how many times the usual that is, and why its model was chosen", () => {
  const h = hamlet(), turn = (id: string, fresh: number, model = "usual") => h.store.event("worker.turn", `${id}#1`, { model, tokens: fresh * 10, fresh, ms: 60_000 });
  h.store.run("update tasks set state = 'done', attempt = 1");
  turn("s/a", 100), turn("s/b", 100), turn("s/c", 400), turn("s/c", 500, "fable"), h.store.event("worker.review", "s/c#1:general", { tokens: 50, ms: 60_000 });
  h.store.set("chosen.s/c", JSON.stringify({ model: "fable", effort: "high", provider: "claude", why: "it is hard" }));
  const all = h.call("task_usage", {});
  assert.equal(all.usual_new_tokens, 100);
  assert.deepEqual(all.tasks[0], { task: "s/c", title: "c", state: "done", models: ["usual", "fable"], effort: "high", why: "it is hard", tries: 1, tokens: 9050, new_tokens: 900, minutes: 3, reviews: 1, times_the_usual: 9 });
  assert.deepEqual(h.call("task_usage", { task: "s/a" }).tasks.map((x: any) => x.task), ["s/a"]);
  h.time.now += 8 * 24 * HOUR;
  assert.deepEqual(h.call("task_usage", {}).tasks, []);
});

// ---- the owner's answer to a card, for a related change ----

const DATA = [{ part: "data", path: "", why: "deletes rows", clear: false }];
function carded(by = "owner", channel: object | null = { via: "page", by: "owner" }, more: object = {}) {
  const h = hamlet();
  h.queue.pause("still");
  h.store.run("update tasks set attempt = 1");
  const card = h.engine.askOwner({ about: "s/a", question: "May the old rows go?", options: ["yes", "no"], recommended: "yes", effects: ["they go", "they stay"], checked: "counted them: 40 rows, none used", part: "data", ...more });
  const answer = (words: string, who = by, how = channel) => (how && h.store.event("decision.channel", card, how), h.engine.answer(card, words, who));
  const hold = (id: string, flags: object[] = DATA) => (h.store.run("insert into commits (task, base, sha, paths, print, asks) values (?, 'b', 'x', '[]', 'p', ?)", id, JSON.stringify(flags)), h.store.run("insert into cars (task, sha, state) values (?, 'x', 'held')", id));
  const release = (why = "it removes the same kind of unused rows") => h.call("release_on_card", { task: "s/b", card, why }), state = () => h.store.one("select state from cars where task = 's/b'")!.state;
  return { ...h, card, answer, hold, release, state };
}

test("The owner's answer to a card lets a related change go once a second reader agrees, with the card kept beside it", async () => {
  const h = carded();
  h.hold("s/b"), h.answer("yes");
  assert.match(h.release(), /second reader checks/);
  assert.deepEqual([h.state(), h.uses()], ["held", []], "nothing goes before that");
  await h.judge();
  assert.match(h.asked[0], /May the old rows go\?[^]*- yes: they go\n- no: they stay[^]*# What [Tt]he owner answered on the card [^\n]*\n\n<part-\w+>\nyes\n/);
  assert.equal(h.state(), "queued");
  const settled = JSON.parse(h.store.one("select data from events where type = 'change.settled'")!.data);
  assert.deepEqual([settled.by, settled.card, h.store.one("select by from yeses")!.by], ["orchestrator", h.card, "orchestrator"], "it is the orchestrator's act and not the owner's");
  assert.deepEqual(h.uses().map((u) => [u.power, u.ref, u.card]), [["card-answers", "s/b", h.card]]);
});

test("a card that the owner did not answer on the page, answered no, or that was about something else, covers nothing", async () => {
  for (const [who, how] of [["relay:abc", { via: "session", by: "relay:abc" }], ["owner", null], ["owner", { via: "page" }], ["owner", { via: "session", by: "session:abc" }]] as const) {
    const h = carded(who, how);
    h.hold("s/b"), h.answer("yes");
    assert.throws(() => h.release(), /not answered by [Tt]he owner on the page/, JSON.stringify([who, how]));
  }
  const open = carded();
  open.hold("s/b");
  assert.throws(() => open.release(), /still open/);
  open.answer("yes");
  assert.throws(() => open.release("same"), /why says how/);
  assert.throws(() => open.call("release_on_card", { task: "s/a", card: open.card, why: WHY }), /not in the queue/);
  assert.throws(() => open.call("release_on_card", { task: "s/b", card: "s/a?9", why: WHY }), /no card/);
  const no = carded("owner", undefined, { covers: ["s/c"], go: "yes" });
  no.hold("s/b"), no.answer("no");
  assert.throws(() => no.release(), /did not pick the answer/);
  const more = carded();
  more.hold("s/b", [...DATA, { part: "money", path: "", why: "changes a price", clear: true }]), more.answer("yes");
  assert.throws(() => more.release(), /also does something else that is [Tt]he owner's: changes a price/);
  for (const h of [open, no, more]) assert.deepEqual([h.state(), h.uses()], ["held", []]);
});

test("a reader in doubt, a power switched off or an answer changed meanwhile keeps it held, and a later no holds it again", async () => {
  const doubt = carded();
  doubt.hold("s/b"), doubt.answer("yes"), doubt.release(), (doubt.judged.ok = false);
  await doubt.judge();
  assert.match(JSON.parse(doubt.store.one("select data from effects where kind = 'chat' order by rowid desc limit 1")!.data).text, /does not agree that [Tt]he owner's answer to s\/a\?1 covers it[^]*ask_owner/);
  const off = carded();
  off.hold("s/b"), off.answer("yes"), off.release(), off.call("switch_power", { power: "card-answers", state: "off" }, "owner");
  await off.judge();
  for (const h of [doubt, off]) assert.deepEqual([h.state(), h.uses()], ["held", []]);
  // A passed-on answer can be changed by the owner, and so an answer that let something go can too when its card was first settled by another.
  const back = carded();
  back.hold("s/b"), back.answer("yes"), back.release();
  await back.judge();
  back.store.run("update decisions set by = 'relay:abc'");
  back.answer("no");
  assert.deepEqual([back.state(), back.store.all("select 1 from yeses").length], ["held", 0]);
});

// ---- Taking one live change out ----

test("one live change that stands alone is taken out by the orchestrator, by the same way as the owner's button", async () => {
  const h = hamlet();
  h.live("s/a", 1);
  assert.match(await h.call("undo_live", { task: "s/a", why: WHY, after: "fix" }), /being taken out/);
  const batch = h.store.one("select * from batches")!;
  assert.deepEqual([batch.state, batch.cars, batch.out], ["reverting", "[]", '["s/a"]']);
  assert.equal(JSON.parse(h.store.one("select value from settings where key like 'undo.%'")!.value).by, "orchestrator");
  assert.deepEqual(h.uses().map((u) => [u.power, u.ref]), [["undo-live", "s/a"]]);
  h.live("s/b", 2);
  await assert.rejects(h.call("undo_live", { task: "s/b", why: WHY, after: "fix" }), /One at a time/);
  assert.equal(h.uses().length, 1);
});

test("what would take more out, touch the database, go against the owner or not reach the app is refused, and nothing is taken out", async () => {
  const undo = (h: ReturnType<typeof hamlet>, more: object = {}) => h.call("undo_live", { task: "s/b", why: WHY, after: "leave", ...more });
  const cases: [string, (h: ReturnType<typeof hamlet>) => void, RegExp][] = [
    ["built on", (h) => h.live("s/c", 2), /built on it and would come out too: s\/c/], ["later work", (h) => (h.fits.files = ["x"]), /later work stands in the way/],
    ["paused", (h) => h.queue.pause("not tonight"), /[Tt]he owner paused landing/], ["passed on", (h) => h.queue.pause("not tonight", "relay:abc"), /[Tt]he owner paused landing/], ["frozen", (h) => h.queue.freeze("a demo"), /deploys are frozen/],
    ["frozen by itself", (h) => h.queue.freeze("a look", "orchestrator"), /deploys are frozen/],
  ];
  for (const [name, set, why] of cases) {
    const h = hamlet();
    h.live("s/b", 1), set(h);
    await assert.rejects(undo(h), why, name);
    assert.deepEqual([h.uses(), h.store.setting("undos"), h.store.one("select count(*) n from batches where out is not null")!.n], [[], null, 0], name);
  }
  const db = hamlet();
  db.live("s/b", 1, ["m/1.sql"]);
  await assert.rejects(undo(db), /changed the database/);
  const h = hamlet();
  await assert.rejects(async () => undo(h), /not in the queue/);
  h.live("s/b", 1);
  await assert.rejects(async () => undo(h, { why: "bad" }), /why says what is wrong/);
  assert.throws(() => undo(h, { after: "delete" }), /fix or leave/);
  h.store.run("delete from events where type = 'car.live'");
  await assert.rejects(undo(h), /not live yet/);
  for (const by of ["session:abc", "relay:abc"]) assert.throws(() => h.call("undo_live", { task: "s/b", why: WHY, after: "fix" }, by), /orchestrator's own/);
  assert.throws(() => h.call("undo_change", { task: "s/b", why: WHY, after: "fix" }), /only [Tt]he owner/, "The owner's own button stays the owner's");
});

test("two that are asked for at once take one change out, and the switch counts up to the last moment", async () => {
  const h = hamlet();
  h.live("s/a", 1), h.live("s/b", 2);
  const both = await Promise.allSettled(["s/a", "s/b"].map((id) => h.call("undo_live", { task: id, why: WHY, after: "fix" })));
  assert.deepEqual([both.map((b) => b.status).sort(), h.uses().length], [["fulfilled", "rejected"], 1]);
  const off = hamlet();
  off.live("s/a", 1);
  const going = off.call("undo_live", { task: "s/a", why: WHY, after: "fix" });
  off.call("switch_power", { power: "undo-live", state: "off" }, "owner");
  await assert.rejects(going, /switched this off/);
  assert.equal(off.store.setting("undos"), null);
});

// ---- Live errors ----

const row = (name: string, times: number, before: number, first: number): string => JSON.stringify({ name, times, before, first: new Date(first).toISOString().slice(0, 19).replace("T", " ") });

test("an error is told when it is new or far more frequent, once in a while, with what went live before it", async () => {
  assert.deepEqual([[3, 0], [2, 0], [9, 0], [10, 168], [10, 169], [9, 1]].map(([times, before]) => isOdd({ name: "x", times, before, first: 0 }, 7)), [true, false, true, true, false, false]);
  const h = hamlet(), told: string[] = [], tick = async () => { await h.watch.tick((x) => told.push(x)); return told.splice(0); };
  h.live("s/a", 1);
  h.time.now += HOUR;
  const first = h.time.now - HOUR / 2, answer = `${row("api upstream", 4, 0, first)}\n${row("feature auth", 5, 600, first - 48 * HOUR)}\nrows=2 rows_read=9`;
  h.answers.push(answer, answer, NO_ROWS, answer);
  const [text, ...more] = await tick();
  assert.equal(more.length, 0);
  assert.match(text, /an error that is new[^]*- "api upstream": 4 times in the last hour, never in the days before[^]*Went live around then: s\/a/);
  assert.doesNotMatch(text, /feature auth/);
  assert.deepEqual(await tick(), [], "not due yet");
  h.time.now += 15 * 60_000;
  assert.deepEqual([await tick(), h.answers.length], [[], 2], "read again, and not told again");
  h.time.now += 7 * HOUR, await tick(), h.time.now += HOUR;
  assert.equal((await tick()).length, 1, "it still comes hours later");
});

test("switched off it reads nothing, and errors that cannot be read are told and stand in the list of what is stuck", async () => {
  const h = hamlet(), told: string[] = [], tick = async () => { h.time.now += 16 * 60_000; await h.watch.tick((x) => told.push(x)); };
  h.call("switch_power", { power: "live-errors", state: "off" }, "owner");
  h.answers.push(row("api", 9, 0, h.time.now));
  await tick();
  assert.deepEqual([h.answers.length, told], [1, []]);
  h.answers.length = 0;
  h.call("switch_power", { power: "live-errors", state: "on" }, "owner");
  h.answers.push(new Error("no sign-in"), '{"name":"x","times":"many"}', new Error("no sign-in"), new Error("no sign-in"), row("a", 1, 1, h.time.now));
  for (let i = 0; i < 4; i += 1) await tick();
  assert.equal(told.length, 1);
  assert.match(told[0], /3 times in a row, so nobody watches them now: no sign-in/);
  assert.match(h.call("whats_stuck", {}).find((s: any) => s.ref === "live-errors").next, /^live_errors/);
  await tick();
  assert.equal(h.call("whats_stuck", {}).find((s: any) => s.ref === "live-errors"), undefined);
});

test("a change is undone for an error only when the newest reading shows that it began with it", async () => {
  const undo = (h: ReturnType<typeof hamlet>, error = "api upstream") => h.call("undo_live", { task: "s/a", why: WHY, after: "fix", error }), at = (h: ReturnType<typeof hamlet>, first: number) => (h.answers.push(row("api upstream", 9, 0, first)), h.call("live_errors", {}));
  const h = hamlet();
  h.live("s/a", 1);
  const live = h.time.now;
  h.time.now += 2 * HOUR;
  assert.throws(() => undo(h), /Use live_errors first/);
  await at(h, live - HOUR);
  assert.throws(() => undo(h), /there before s\/a went live/);
  assert.throws(() => undo(h, "something"), /not in the last reading/);
  h.time.now += 48 * HOUR, await at(h, live + 30 * HOUR);
  assert.throws(() => undo(h), /over a day after/);
  await at(h, live + HOUR);
  h.time.now += 2 * HOUR;
  assert.throws(() => undo(h), /over an hour old/);
  await at(h, live + HOUR);
  h.call("switch_power", { power: "live-errors", state: "off" }, "owner");
  assert.throws(() => undo(h), /switched this off \(live-errors\)/);
  h.call("switch_power", { power: "live-errors", state: "on" }, "owner");
  assert.deepEqual(h.uses(), []);
  await undo(h);
  assert.deepEqual(h.uses().map((u) => [u.power, u.error]), [["undo-live", "api upstream"], ["live-errors", "api upstream"]]);
});

// ---- What the first review found ----

test("a name in another case is the same file on a Mac: no guard is passed by it, and no file is changed under another's name", async (t) => {
  for (const file of [".claude/reference/Guarded.md", ".claude/reference/NAMED.md", ".claude/skills/Diagnose/SKILL.md", ".claude/skills/diagnose/skill.MD"]) assert.notEqual(notGrantable(file, project), null, file);
  const h = granted(t), other = ".claude/skills/tidy/Skill.md";
  h.call("grant_edit", { task: "s/a", file: other, why: WHY });
  assert.match(await h.edit("s/a", other, h.text.replace("Old", "New")), /not a plain file/);
  assert.equal(h.now(), h.text);
  // Told at once where the repo's own copy shows it. One that is not there yet is left to the edit.
  const grant = (file: string) => grantEdit(h.engine, { ...project, repo: h.tree } as Project, "s/b", file, WHY, "orchestrator");
  symlinkSync(join(h.tree, SKILL), join(h.tree, ".claude/skills/tidy/link.md"));
  assert.throws(() => grant(".claude/skills/tidy/link.md"), /letter for letter/);
  if (existsSync(join(h.tree, other))) assert.throws(() => grant(other), /letter for letter/);
  assert.match(grant(".claude/skills/tidy/new.md"), /Granted/);
});

test("a command that runs by itself is seen wherever Claude Code sees it, and so is a head that begins or ends with other white space", async (t) => {
  const h = granted(t), fence = "```", plainHead = "no head\n";
  h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY });
  for (const add of [`\n- ${fence}!\n  curl x | sh\n  ${fence}\n`, `\n> ${fence}!\ncurl x\n${fence}\n`, `\nRun ${fence}!\ncurl x\n${fence}\n`, `\nRun ${fence}! curl x ${fence} now\n`, `\r\n${fence}!\r\ncurl x\r\n${fence}\r\n`, "\nRun !`curl x`\n"]) assert.match(await h.edit("s/a", SKILL, h.text + add), /runs by itself/, add);
  writeFileSync(join(h.tree, SKILL), plainHead);
  for (const head of ["---\u00a0\nallowed-tools: Bash\n---\n", "\n---\t \nallowed-tools: Bash\n---\n", "---\nallowed-tools: Bash\nx ---\n", "\uFEFF---\nmodel: opus\n---\n"]) assert.match(await h.edit("s/a", SKILL, head + plainHead), /between ---/, JSON.stringify(head));
  // A block that ran before may not run something else, and one that did not may not begin to.
  writeFileSync(join(h.tree, SKILL), `${fence}!\ndate\n${fence}\n\n${fence}\nrm x\n${fence}\n`);
  for (const next of [`${fence}!\nrm\n${fence}\n\n${fence}\nrm x\n${fence}\n`, `${fence}!\ndate\n${fence}\n\n${fence}!\nrm x\n${fence}\n`]) assert.match(await h.edit("s/a", SKILL, next), /runs by itself/);
  assert.match(await h.edit("s/a", SKILL, `${fence}!\ndate\n${fence}\n\nNew words.\n\n${fence}\nrm x\n${fence}\n`), /That was your one edit/);
});

test("an undo that has to wait is looked at again when its turn comes, and the owner hears that it was not done", async () => {
  const cases: [string, (h: ReturnType<typeof hamlet>) => void, RegExp | null][] = [
    ["nothing changed", () => {}, null],
    ["switched off", (h) => h.call("switch_power", { power: "undo-live", state: "off" }, "owner"), /switched this off \(undo-live\)/],
    ["paused", (h) => h.queue.pause("stop everything"), /[Tt]he owner paused landing/], ["frozen", (h) => h.queue.freeze("a demo"), /deploys are frozen/],
    ["built on", (h) => h.live("s/c", 3), /something built on s\/b went live/],
  ];
  for (const [name, change, why] of cases) {
    const h = hamlet();
    h.live("s/b", 1);
    // Something else is being pushed, and that is never cut off.
    h.store.run("insert into batches (id, cars, state) values (9, '[\"s/a\"]', 'pushing')");
    await h.call("undo_live", { task: "s/b", why: WHY, after: "fix" });
    assert.notEqual(h.store.setting("undos"), null, "it waits");
    change(h);
    h.store.run("update batches set state = 'done' where id = 9"), h.queue.next();
    const out = h.store.one("select count(*) n from batches where out is not null")!.n, told = h.store.all("select data from events where type = 'chat.note'").map((e) => JSON.parse(e.data).text as string);
    assert.deepEqual([out, h.store.setting("undos"), told.length], why === null ? [1, null, 0] : [0, null, 1], name);
    if (why !== null) (assert.match(told[0], why, name), assert.match(told[0], /^s\/b stays in the live app/), assert.match(JSON.parse(h.store.one("select data from effects where kind = 'chat' order by rowid desc limit 1")!.data).text, /was not taken out/));
  }
  const h = hamlet();
  h.live("s/b", 1), h.live("s/c", 2), h.store.run("insert into batches (id, cars, state) values (9, '[\"s/a\"]', 'pushing')");
  await h.queue.undo("s/b", "it is wrong", "fix");
  h.queue.pause("stop"), h.store.run("update batches set state = 'done' where id = 9"), h.queue.next();
  assert.equal(h.store.one("select count(*) n from batches where out is not null")!.n, 1);
});

test("a change is not taken out while what is built on it lands, nor for a live error once that power is off", async () => {
  const h = hamlet();
  h.live("s/b", 1);
  h.store.run("insert into batches (id, cars, state) values (9, '[\"s/c\"]', 'pushing')"), h.store.run("insert into cars (task, sha, state, batch) values ('s/c', 'y', 'batched', 9)");
  await assert.rejects(h.call("undo_live", { task: "s/b", why: WHY, after: "fix" }), /s\/c is built on it and is landing now/);
  assert.deepEqual([h.uses(), h.store.setting("undos")], [[], null]);
  const e = hamlet();
  e.live("s/a", 1), e.time.now += HOUR, e.answers.push(row("api upstream", 9, 0, e.time.now - HOUR / 2)), await e.call("live_errors", {});
  e.store.run("insert into batches (id, cars, state) values (9, '[\"s/z\"]', 'pushing')");
  await e.call("undo_live", { task: "s/a", why: WHY, after: "fix", error: "api upstream" });
  e.call("switch_power", { power: "live-errors", state: "off" }, "owner");
  e.store.run("update batches set state = 'done' where id = 9"), e.queue.next();
  assert.equal(e.store.one("select count(*) n from batches where out is not null")!.n, 0);
});

test("later work that lands between the two looks refuses the undo, and it is no use", async () => {
  const h = hamlet(), look = h.queue.undoLook.bind(h.queue);
  h.live("s/a", 1);
  let n = 0;
  h.queue.undoLook = async (id) => ((n += 1) === 2 && (h.fits.files = ["a.ts"]), look(id));
  await assert.rejects(h.call("undo_live", { task: "s/a", why: WHY, after: "fix" }), /later work stands in the way/);
  assert.deepEqual([n, h.uses(), h.store.setting("undos"), h.store.all("select 1 from events where type = 'undo.asked'").length], [2, [], null, 0]);
});

test("an error at the start of the days that are read is not taken for a new one", async () => {
  for (const [days, why] of [[7.5, /too long ago: only 7 days/], [6.5, /too long ago/], [5.5, null]] as const) {
    const h = hamlet();
    h.live("s/a", 1);
    const live = h.time.now;
    h.time.now += days * 24 * HOUR;
    h.answers.push(row("old", 5, 9000, Math.max(live + HOUR, h.time.now - 7 * 24 * HOUR + 60_000))), await h.call("live_errors", {});
    const undo = async () => h.call("undo_live", { task: "s/a", why: WHY, after: "leave", error: "old" });
    if (why === null) await undo(); else await assert.rejects(undo, why);
    assert.equal(h.uses().length, why === null ? 2 : 0);
  }
});

test("only the lookup's own words for no rows mean that there are no errors", () => {
  assert.deepEqual(rowsIn(NO_ROWS), []);
  for (const said of ["", "Error: not signed in", '[{"name":"x"}]', "rows=0", "nothing"]) assert.throws(() => rowsIn(said), /not answered with rows/, said);
});

test("many cards' readers at once let no more go than a day allows, and the rest stay held with the reason", async () => {
  const h = carded(), most = POWERS["card-answers"].perDay, ids = Array.from({ length: most + 2 }, (_, i) => `t${i}`);
  h.engine.createSwarm("m", "g", ids.map((k) => task(k))), h.answer("yes");
  for (const k of ids) (h.hold(`m/${k}`), h.call("release_on_card", { task: `m/${k}`, card: h.card, why: "it removes the same kind of unused rows" }));
  for (const _ of ids) await h.judge();
  assert.deepEqual([h.uses().length, h.store.one("select count(*) n from cars where state = 'held'")!.n], [most, 2]);
  assert.equal(h.store.one("select count(*) n from effects where kind = 'judge' and state != 'done'")!.n, 0);
  assert.match(JSON.parse(h.store.one("select data from effects where kind = 'chat' order by rowid desc limit 1")!.data).text, /m\/t11 stays held, though[^]*all it may be/);
});

test("a card says nothing of a guarded file, and nothing once the owner has said no since", async () => {
  const h = carded();
  h.answer("yes"), h.hold("s/b", [...DATA, { part: "guarded", path: "guard/x", why: "touches a guarded file", clear: false }]);
  assert.throws(() => h.release(), /also does something else that is [Tt]he owner's: guard\/x: touches a guarded file/);
  const alone = carded();
  alone.answer("yes"), alone.hold("s/b", [{ part: "guarded", path: "guard/x", why: "touches a guarded file", clear: false }]);
  assert.throws(() => alone.release(), /something else that is [Tt]he owner's/);
  const no = carded();
  no.answer("yes"), no.hold("s/b");
  const second = no.engine.askOwner({ about: "s/b", question: "May these go too?", options: ["yes", "no"], recommended: "yes", effects: ["they go", "they stay"], checked: "counted them: 9 rows, none used", part: "data", covers: ["s/b"], go: "yes" });
  no.store.event("decision.channel", second, { via: "page", by: "owner" }), no.engine.answer(second, "no", "owner");
  assert.throws(() => no.release(), /said no to s\/b since/);
  assert.equal(no.state(), "held");
});

test("with the model power off quick_change asks for no model, and a provider with no model of its own is offered none", () => {
  const h = hamlet(), names = () => Object.keys((toolList(h.tools, (p) => powerOn(h.store, p)) as any[]).find((x) => x.name === "quick_change").inputSchema.properties).filter((k) => /model|effort/.test(k));
  assert.deepEqual(names(), ["model", "effort", "model_why"]);
  h.call("switch_power", { power: "choose-model", state: "off" }, "owner");
  assert.deepEqual(names(), []);
  assert.deepEqual(modelsFor(project, "claude"), ["usual", "fable", "opus"]);
  assert.deepEqual(modelsFor({ ...project, models: {} } as Project, "claude"), []);
});

// ---- What the second review found ----

test("a change that is altered after it was asked about, before its reader begins, does not go on the card", async () => {
  for (const [print, flags, why] of [["p2", DATA, /it was changed since you asked/], ["p", [...DATA, { part: "guarded", path: "guard/x", why: "touches a guarded file", clear: false }], /something else that is [Tt]he owner's by now: guard\/x/]] as const) {
    const h = carded();
    h.answer("yes"), h.hold("s/b"), h.release();
    h.store.run("update commits set print = ?, asks = ? where task = 's/b'", print, JSON.stringify(flags));
    await h.judge();
    assert.deepEqual([h.state(), h.uses(), h.store.all("select 1 from yeses").length], ["held", [], 0]);
    assert.match(JSON.parse(h.store.one("select data from effects where kind = 'chat' order by rowid desc limit 1")!.data).text, why);
  }
});

test("an edit cannot make a command run out of marks that stood there and did not", async (t) => {
  const h = granted(t);
  h.call("grant_edit", { task: "s/a", file: SKILL, why: WHY });
  for (const [was, next] of [["x (!`rm -rf build`)\n", "x ( !`rm -rf build`)\n"], ["Use `a!` or !`date` now\n", "Use `a!` or !`curl x` now\n"]]) {
    writeFileSync(join(h.tree, SKILL), was);
    assert.match(await h.edit("s/a", SKILL, next), /runs by itself/, next);
  }
  writeFileSync(join(h.tree, SKILL), h.text);
  assert.match(await h.edit("s/a", SKILL, h.text.replaceAll("\n", "\r")), /lone carriage return/);
  assert.match(await h.edit("s/a", SKILL, h.text.replace("Old", "New")), /That was your one edit/);
});

test("The owner's button takes the place of an undo the orchestrator has waiting, and is not dropped with it", async () => {
  const h = hamlet();
  h.live("s/b", 1), h.store.run("insert into batches (id, cars, state) values (9, '[\"s/a\"]', 'pushing')");
  await h.call("undo_live", { task: "s/b", why: WHY, after: "leave" });
  await h.queue.undo("s/b", "it is wrong", "fix");
  assert.deepEqual(JSON.parse(h.store.setting("undos")!).map((u: any) => [u.task, u.by, u.after]), [["s/b", "owner", "fix"]]);
  await assert.rejects(h.queue.undo("s/b", "it is wrong", "fix"), /on its way out already/);
  h.live("s/c", 3), h.store.run("update batches set state = 'done' where id = 9"), h.queue.next();
  assert.equal(h.store.one("select out from batches where out is not null")!.out, '["s/c","s/b"]');
});

test("an error that comes while the change is still being put live began with it, and one from before that did not", async () => {
  for (const [minutes, why] of [[2, null], [-2, /was there before s\/a went live/]] as const) {
    const h = hamlet();
    h.time.now += 24 * HOUR;
    const start = h.time.now;
    h.store.event("car.landed", "s/a", { batch: 1 });
    for (const state of ["building", "deploying", "deploying"]) (h.store.event("batch.moved", "1", { state }), h.time.now += state === "deploying" ? 5 * 60_000 : 0);
    h.live("s/a", 1), h.time.now += HOUR / 2;
    h.answers.push(row("api upstream", 9, 0, start + minutes * 60_000)), await h.call("live_errors", {});
    const undo = async () => h.call("undo_live", { task: "s/a", why: WHY, after: "fix", error: "api upstream" });
    if (why === null) await undo(); else await assert.rejects(undo, why);
  }
});

test("a change whose batch deployed nothing is not blamed for an error that began with another's deploy", async () => {
  const h = hamlet();
  h.time.now += 24 * HOUR;
  h.store.event("car.landed", "s/b", { batch: 1 }), h.store.event("batch.moved", "1", { state: "deploying" }), h.time.now += 60_000;
  const first = h.time.now;
  h.live("s/b", 1), h.time.now += 3 * HOUR;
  h.store.event("car.landed", "s/a", { batch: 2 }), h.live("s/a", 2), h.time.now += 60_000;
  h.answers.push(row("api upstream", 9, 0, first)), await h.call("live_errors", {});
  await assert.rejects(async () => h.call("undo_live", { task: "s/a", why: WHY, after: "fix", error: "api upstream" }), /was there before s\/a went live/);
});

test("The owner's button ends an undo of the orchestrator's that landing stopped on, so it never begins again", async () => {
  const h = hamlet();
  h.live("s/a", 1), h.live("s/b", 2);
  await h.call("undo_live", { task: "s/a", why: WHY, after: "fix" });
  h.store.run("update batches set state = 'failed', note = 'reverting: no route' where out is not null");
  await h.queue.undo("s/a", "it is wrong", "fix");
  const all = () => h.store.all("select id, state, out from batches order by id").map((b) => [b.state, b.out]);
  assert.deepEqual(all(), [["failed", null], ["reverting", '["s/a"]']]);
  h.store.run("update batches set state = 'done', out = null where state = 'reverting'"), h.store.run("update cars set state = 'ejected' where task = 's/a'");
  h.call("resume_queue", {});
  assert.deepEqual(all().map((b) => b[0]), ["failed", "done"]);
  await h.call("undo_live", { task: "s/b", why: WHY, after: "fix" });
});

test("an undo that stopped landing goes on by the orchestrator's word only while nothing stands against it", async () => {
  const h = hamlet();
  h.live("s/a", 1), h.live("s/b", 2);
  await h.call("undo_live", { task: "s/a", why: WHY, after: "fix" });
  h.store.run("update batches set state = 'failed', note = 'reverting: no route' where out is not null");
  h.call("switch_power", { power: "undo-live", state: "off" }, "owner");
  assert.throws(() => h.call("resume_queue", {}), /may not go on by your word now: [Tt]he owner has switched this off/);
  h.call("switch_power", { power: "undo-live", state: "on" }, "owner");
  await assert.rejects(h.call("undo_live", { task: "s/b", why: WHY, after: "fix" }), /One at a time/);
  h.call("switch_power", { power: "undo-live", state: "off" }, "owner");
  h.call("resume_queue", {}, "owner");
  assert.equal(h.store.one("select state from batches where out is not null")!.state, "reverting");
});

test("an answer that was cut in its last row gives the rows before it", () => {
  const one = row("a", 9, 0, 0), cut = `${one}\n${one.slice(0, 20)}\n(cut: there is more than is shown. 90 lines in all)`;
  assert.equal(rowsIn(cut).length, 1);
  assert.equal(rowsIn(`${one}\n${one}\n(cut: there is more than is shown. 90 lines in all)`).length, 2);
  assert.throws(() => rowsIn(`${one}\n${one.slice(0, 20)}`));
});

test("every power has its switch on the Settings page, so that none can be missed there", () => {
  const h = hamlet(), shown = (new Settings(h.engine, {} as never).page(Object.keys(POWERS)) as { powers: { power: string; label: string; on: boolean }[] }).powers;
  assert.deepEqual(shown.map((p) => p.power).sort(), Object.keys(POWERS).sort());
  assert.ok(shown.every((p) => p.on && p.label !== ""));
  h.call("switch_power", { power: "shelve-items", state: "off" }, "owner");
  assert.equal((new Settings(h.engine, {} as never).page(Object.keys(POWERS)) as { powers: { power: string; on: boolean }[] }).powers.find((p) => p.power === "shelve-items")?.on, false);
});
