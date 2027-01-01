// The rules of the advice, each on numbers made for it, and how the Progress page shows it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Compared, PanelsCompared, PanelSide } from "../src/exam.ts";
import { advise, adviseReviewers, type Level, MISSED, pick, type Results, told } from "../src/model-day/advice.ts";
import { ADVICE, trialsOf } from "../src/model-day.ts";
import { ModelUses, useFile } from "../src/model-use.ts";
import type { Paired } from "../src/paired.ts";
import { Store } from "../src/store.ts";
import { chrome } from "./chrome.ts";

type State = Paired["state"];
/** Tokens and minutes as a share of the old model's, and the share of tasks that each side failed. */
type Made = Readonly<{ solved?: State; tokens?: State; minutes?: State; cost?: number; long?: number; failed?: readonly [number, number]; ran?: readonly [string[], string[]]; left?: number }>;
function made({ solved = "unsure", tokens = "unsure", minutes = "unsure", cost = 1, long = cost, failed = [0.4, 0.4], ran = [["model-a"], ["model-b"]], left = 0 }: Made = {}): Compared {
  const side = (i: 0 | 1, share: number) => ({ runs: 40, solved: Math.round(40 * (1 - failed[i])), tokens: 4e6 * share, minutes: 400, ran: ran[i] }), log = (state: State, share: number): Paired => ({ state, was: 10, now: 10 + Math.log(share), least: Math.log(1.2), cases: 40 });
  return { was: side(0, 1), now: side(1, cost), unsolved: { state: solved, was: failed[0], now: failed[1], least: 0.137, cases: 40 }, tokens: log(tokens, cost), minutes: log(minutes, long), left };
}
const level = (effort: string | null, over?: Made): Level => ({ effort, got: made(over) });
const results = (over: Partial<Results> = {}): Results => ({ old: "model-a", new: "model-b", first: level(null), plain: null, levels: [], confirm: null, reviewers: null, ...over });
const CHEAP: Made = { tokens: "better", cost: 0.6 };
const again = (open: Made, hidden: Made = open, effort: string | null = "low") => ({ effort, open: made(open), hidden: made(hidden) });

test("a level that solves clearly fewer is dropped, and of those about as cheap as the best the one that solves most is taken, then the cheapest", () => {
  const of = (...levels: Level[]) => pick(results({ first: null, levels }))?.effort;
  assert.equal(of(level("low", { solved: "worse", cost: 0.3 }), level("medium", { cost: 0.6 }), level("high", { cost: 0.9 })), "medium");
  assert.equal(of(level("low", { cost: 0.6 }), level("medium", { cost: 0.65, failed: [0.4, 0.3] }), level("high", { cost: 0.67, failed: [0.4, 0.1] })), "medium", "a tenth more is as cheap, and more than that is not");
  assert.equal(of(level("low", { cost: 0.62 }), level("medium", { cost: 0.6 })), "medium");
  assert.equal(of(level("low", { solved: "worse" })), undefined);
  assert.equal(pick(results({ first: level(null, { cost: 0.5 }), levels: [level("low", { cost: 0.9 })] }))?.effort, null, "today's effort is one of them");
  assert.equal(pick(results({ first: level("low", { cost: 0.5 }), levels: [level("low", { cost: 0.9 }), level("high", { cost: 0.7 })] }))?.effort, "high", "and counts once, on the tasks that all five had");
});

test("it has to beat the old model in one thing and be worse in none, and before it was tried again it is only told as that", () => {
  const does = (over?: Made) => advise(results({ first: null, levels: [level("low", over)] }));
  assert.equal(does().do, "keep");
  for (const over of [CHEAP, { solved: "better" }, { minutes: "better" }] as Made[]) assert.deepEqual([does(over).do, does(over).model, does(over).effort], ["confirm", "model-b", "low"]);
  assert.match(does(CHEAP).why[0], /not confirmed yet/);
  assert.ok(does().why[0].includes(MISSED) && /not shown, and not that there is no gain/.test(does().why[0]));
  assert.equal(does({ ...CHEAP, minutes: "worse" }).do, "keep", "cheaper and slower");
  assert.equal(does({ solved: "worse", ...CHEAP }).do, "keep");
  for (const over of [{ solved: "better", tokens: "worse", cost: 1.5 }, { solved: "better", minutes: "worse" }] as Made[]) assert.equal(does(over).do, "yours");
});

test("tried again it has to be better in the same thing and worse in none, the hidden cases too", () => {
  const does = (one: Made, open: Made, hidden: Made = open) => advise(results({ levels: [level("low", one)], confirm: again(open, hidden) })).do;
  assert.equal(does(CHEAP, CHEAP), "switch");
  assert.equal(does(CHEAP, CHEAP, { cost: 0.8 }), "switch", "a few hidden cases need not show it by themselves");
  assert.equal(does(CHEAP, CHEAP, { cost: 1.1 }), "keep", "they may not go the other way");
  assert.equal(does(CHEAP, {}), "keep");
  assert.equal(does(CHEAP, { minutes: "better", long: 0.5 }), "keep", "another gain is not the same one");
  assert.equal(does(CHEAP, { ...CHEAP, solved: "worse" }), "keep");
  assert.equal(does(CHEAP, CHEAP, { ...CHEAP, solved: "worse" }), "keep");
  assert.equal(does(CHEAP, CHEAP, { ...CHEAP, minutes: "worse" }), "keep");
  const more: Made = { solved: "better", failed: [0.6, 0.3] }, dear: Made = { ...more, tokens: "worse", cost: 1.5 };
  assert.equal(does(more, more), "switch");
  assert.equal(does(more, more, { failed: [0.4, 0.4] }), "keep");
  assert.equal(does(dear, dear), "yours");
  assert.equal(does(dear, more), "yours", "that it cost more before is not forgotten");
  assert.equal(does(more, dear), "yours");
  assert.equal(does(dear, { tokens: "worse", cost: 1.5 }), "keep");
});

test("a cheaper model that solved fewer is switched to only while that is at most 5 in 100 of all tries, and else it is the owner's to weigh", () => {
  // 40 open tries and 40 hidden ones on each side.
  const does = (open: number, hidden: number, over: Made = {}) => advise(results({ levels: [level("low", CHEAP)], confirm: again({ ...CHEAP, failed: [0.4, 0.4 + open / 40] }, { ...CHEAP, failed: [0.4, 0.4 + hidden / 40], ...over }) }));
  for (const [open, hidden, what] of [[0, 0, "switch"], [4, 0, "switch"], [0, 4, "switch"], [2, 2, "switch"], [5, 0, "yours"], [0, 5, "yours"], [3, 2, "yours"], [8, -4, "switch"], [8, 8, "yours"]] as const) assert.equal(does(open, hidden).do, what, `${open} and ${hidden} fewer`);
  const yours = does(3, 2);
  assert.deepEqual([yours.model, yours.effort], ["model-b", "low"]);
  assert.match(yours.why[0], /^model-b at low effort was clearly better in tokens and solved fewer, so this is yours to weigh: 43 of 80 against 48 of 80 on the second try, open and hidden tasks together, for 40% fewer tokens and 40% fewer minutes\. That may be luck, and it may be a real loss that so few tasks can't show\.$/);
  assert.equal(does(8, 8, { solved: "worse" }).do, "keep", "a clear loss is none to weigh");
  // The two sides can have had another number of tries, when one was left out.
  const { open, hidden } = again(CHEAP), r = (now: object) => advise(results({ levels: [level("low", CHEAP)], confirm: { effort: "low", hidden, open: { ...open, now: { ...open.now, ...now } } } })).do;
  assert.deepEqual([r({ runs: 20, solved: 12 }), r({ runs: 20, solved: 8 })], ["switch", "yours"]);
});

test("a smaller loss is told with the switch, and only of the half that shows it", () => {
  const does = (open: number, hidden: number) => advise(results({ levels: [level("low", CHEAP)], confirm: again({ ...CHEAP, failed: [0.4, 0.4 + open / 40] }, { ...CHEAP, failed: [0.4, 0.4 + hidden / 40] }) })), all = (open: number, hidden: number) => does(open, hidden).why[0];
  assert.doesNotMatch(all(0, 0), /fewer/), assert.doesNotMatch(all(-3, -2), /fewer/);
  assert.match(all(-4, 2), /clearly worse in nothing\. But it solved fewer of the hidden tasks: 22 of 40 against 24 of 40\. That may be luck.*may be a real loss that so few tasks can't show\.$/);
  assert.match(all(3, -1), /\. But it solved fewer of the open tasks: 21 of 40 against 24 of 40\. That may be luck/);
  assert.match(all(2, 2), /\. But it solved fewer of the open tasks: 22 of 40 against 24 of 40, and of the hidden ones: 22 of 40 against 24 of 40\. That may be luck/);
  for (const [open, hidden] of [[-4, 2], [3, -1], [2, 2]] as const) assert.equal(does(open, hidden).do, "switch");
});

test("the names of the models that the builders ran on decide whether anything was compared", () => {
  const does = (ran: Made["ran"], more: Partial<Results> = {}) => advise(results({ first: level(null, { ...CHEAP, ran }), ...more }));
  assert.equal(does([["model-a"], ["model-b"]]).do, "confirm");
  assert.match(does([["model-a"], ["model-a[1m]"]]).why[0], /^Both names led to one model, model-a/);
  assert.match(does([["model-a", "model-c"], ["model-b"]]).why[0], /^model-a ran on more than one model: model-a and model-c/);
  assert.match(does([["model-a"], []]).why[0], /^Nobody knows which model the builders ran on for model-b/);
  assert.equal(does([["model-a"], ["model-b"]], { levels: [level("low", { ran: [["model-a"], ["model-c"]] })] }).do, "unknown", "a name that moved between two steps");
  for (const half of ["open", "hidden"] as const) {
    const tries = again(CHEAP), moved = { ...tries, [half]: made({ ...CHEAP, ran: [["model-a"], ["model-c"]] }) };
    assert.deepEqual([tries, moved].map((confirm) => advise(results({ levels: [level("low", CHEAP)], confirm })).do), ["switch", "unknown"], `a name that moved before the ${half} half of the second try`);
  }
  assert.equal(does([["model-a"], ["model-b"]], { plain: made({ ran: [["model-a"], ["model-b"]] }) }).do, "unknown", "plain Claude Code ran on the old one");
  assert.equal(does([["model-a"], ["model-b"]], { plain: made({ ran: [["model-b"], ["model-b"]] }) }).do, "confirm");
  const self = does([["model-a"], ["model-a"]], { new: "model-a" });
  assert.deepEqual([self.do, self.model, self.effort], ["keep", "model-a", null]);
  assert.match(self.why[0], /answer would have been "confirm"/);
  assert.equal(does([["model-a"], ["model-b"]], { new: "model-a" }).do, "unknown");
});

test("why always holds both sides, the smallest loss that would have shown, plain Claude Code and what was not run", () => {
  assert.equal(told(made({ ...CHEAP, failed: [0.4, 0.3], long: 0.9 }), "model-a", "model-b"), "model-b solved 28 of 40 with 2.4 million tokens in 400 minutes, and model-a solved 24 of 40 with 4.0 million tokens in 400 minutes. For the same task that is 40% fewer tokens and 10% fewer minutes. Only a loss of 14 tasks in 100 or more would most likely have been seen, or 20% more tokens, or 20% more minutes.");
  const few = made();
  assert.match(told({ ...few, unsolved: { ...few.unsolved, least: null } }, "a", "b"), /that is as many tokens and as many minutes\. Too few of these tasks came out differently to show any loss/);
  const plain = (state: State): string => advise(results({ plain: made({ solved: state, ran: [["model-b"], ["model-b"]] }) })).why.join("\n");
  assert.match(plain("better"), /solved clearly fewer than Hamlet/), assert.match(plain("worse"), /solved clearly more than Hamlet/), assert.match(plain("unsure"), /did as well as Hamlet, as far as/);
  const none = advise(results({ first: null }));
  assert.deepEqual([none.do, none.why.length], ["unknown", 2]);
  assert.match(none.why[1], /^Not run, or not to its end: the first look.*the five efforts, the second try.*reviewer\.$/);
  for (const r of [results(), results({ first: level(null, { ran: [[], []] }) }), results({ levels: [level("low", CHEAP)], confirm: again(CHEAP) })]) assert.match(advise(r).why.join("\n"), /model-b at .* effort solved \d+ of 40[\s\S]*would most likely have been seen[\s\S]*Not run, or not to its end:.*reviewer/);
});

test("reviewers go over when they miss no more and cry wolf no more, and gain something", () => {
  const side = (over: Partial<PanelSide>): PanelSide => ({ bugs: 60, found: 40, narrow: 0, slight: 0, unshown: 0, clean: 60, alarms: 6, tokens: 1e7, minutes: 90, ran: ["model-a", "model-r"], ...over }), p = (state: State): Paired => ({ state, was: 0.3, now: 0.3, least: 0.2, cases: 20 });
  const does = (missed: State, alarms: State, now: Partial<PanelSide> = {}, was: Partial<PanelSide> = {}, fresh = "model-b") => adviseReviewers(results({ new: fresh, reviewers: { was: side(was), now: side({ ran: ["model-b"], ...now }), missed: p(missed), alarms: p(alarms), left: 0 } as PanelsCompared }));
  assert.equal(adviseReviewers(results()).do, "unknown");
  assert.deepEqual([does("unsure", "unsure").do, does("better", "unsure").do, does("unsure", "better").do, does("better", "worse").do, does("worse", "better").do], ["keep", "switch", "switch", "keep", "keep"]);
  assert.deepEqual([does("unsure", "unsure", { tokens: 8e6 }).do, does("unsure", "unsure", { tokens: 9.5e6 }).do, does("worse", "unsure", { tokens: 1e6 }).do], ["switch", "keep", "keep"]);
  assert.match(does("better", "unsure").why.join("\n"), /miss clearly less[\s\S]*On model-b the reviewers found 40 of 60 bugs[\s\S]*only 20 more missed ones in 100[\s\S]*hidden changes were not read/);
  assert.match(does("worse", "unsure", { slight: 9, unshown: 2 }).why.join("\n"), /found 40 of 60 bugs, pointed at the place of 11 more in a way that does not count, raised .* today's found 40 of 60 bugs, raised/);
  assert.deepEqual([does("better", "unsure", { ran: ["model-b", "model-c"] }).do, does("better", "unsure", { ran: [] }).do, does("better", "unsure", {}, { ran: ["model-b"] }).do], ["unknown", "unknown", "unknown"]);
  assert.equal(does("better", "unsure", { ran: ["model-a"] }, { ran: ["model-a"] }, "model-a").do, "keep");
  assert.doesNotMatch(does("unsure", "unsure").why.join(), /1 time in|times in 100/, "how often a better builder is missed says nothing of reviewers");
  // One that runs on another provider stays on both sides, and only that one.
  const beside = (now: string[], was: string[], others: number) => adviseReviewers(results({ reviewers: { was: side({ ran: was }), now: side({ ran: now }), missed: p("better"), alarms: p("unsure"), left: 0 } }), others).do;
  assert.deepEqual([beside(["gpt", "model-b"], ["gpt", "model-a"], 1), beside(["gpt", "model-b"], ["gpt", "model-a"], 0), beside(["gpt", "model-b", "model-c"], ["gpt", "model-a"], 1), beside(["gpt", "model-b"], ["gpt", "model-b"], 1)], ["switch", "unknown", "unknown", "unknown"]);
});

test("the page is silent until a day was asked for, switches nothing, and puts lessons back into a test by the owner's tap", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "day-page-"))), git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  process.env.HARNESS_HOME = join(dir, "home");
  mkdirSync(join(dir, "home")), mkdirSync(join(dir, "work"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  let at = 1000;
  const store = new Store(join(dir, "work/harness.db"), () => (at += 1000)), turn = (model: string) => [1, 2, 3].forEach(() => store.event("worker.turn", "s/t#1", { setup: { provider: "claude", model, effort: "high", version: "1" } }));
  turn("model-a"), store.run("insert into memory (kind, text, source, at, measure, tested, helped) values ('lesson', 'Close every file you open', 'x', 0, 'failed-attempts', 'better', 1), ('lesson', 'Plan the tests too', 'x', 0, 'plan-gaps', null, null)"), turn("model-b"), store.close();
  const { start } = await import("../src/service.ts"), service = await start(join(dir, "harness.json"), { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await browser.newPage(), faults: string[] = [], progress = `${new URL(service.url).origin}/#progress`;
  page.setDefaultTimeout(8000), page.on("pageerror", (e) => faults.push(e.message)), page.on("console", (m) => void (["error", "warning"].includes(m.type()) && faults.push(m.text())));
  await page.goto(service.url), await page.goto(progress);
  await page.getByText("Close every file you open").waitFor();
  assert.equal(await page.getByRole("heading", { name: "A new model" }).count(), 0);
  await page.getByRole("button", { name: "Test them again" }).click();
  await page.getByText("Close every file you open").waitFor({ state: "detached" });
  await page.getByText("No test can show these").click(), await page.getByText("Plan the tests too").waitFor();
  // A day that was asked for, and one that has come to an end.
  new ModelUses(useFile("t")).ask({ kind: "model-day", what: "A first look.", run: { step: "first", trials: trialsOf("first", { old: "model-a", new: "model-b" }, "a".repeat(40), null, null), old: "model-a", new: "model-b" }, most: { calls: 1, tokens: 1, hours: 1 } });
  await page.reload(), await page.getByRole("heading", { name: "A new model" }).waitFor();
  await page.getByText("model-b against model-a: No advice yet").waitFor();
  assert.equal(await page.getByText("not there yet").count(), 4);
  const advice = advise(results({ levels: [level("low", CHEAP)], confirm: again(CHEAP) }));
  await page.route("**/api/loop/model-day", (route) => route.fulfill({ json: { day: { old: "model-a", new: "model-b", said: ADVICE[advice.do], missed: MISSED, advice, reviewers: { ...adviseReviewers(results()), said: "No advice yet" }, change: ['models: "claude": "model-a" becomes "model-b"'], steps: [{ step: "first", about: "the first look", state: "done", lines: ["what it came to"] }] }, lessons: [], cannot: [] } }));
  await page.reload(), await page.getByText("model-b against model-a: Switch to it").waitFor();
  const section = page.locator("section", { has: page.getByRole("heading", { name: "A new model" }) });
  await section.getByText('models: "claude": "model-a" becomes "model-b"').waitFor(), await section.getByText(/Nothing here switches it/).waitFor(), await section.getByText(`“Keep” means not shown: ${MISSED}.`).waitFor();
  assert.deepEqual([await section.getByRole("button").count(), faults], [0, []]);
  if (process.env.SHOT) await page.setViewportSize({ width: 1200, height: 1800 }), await page.screenshot({ path: process.env.SHOT, fullPage: true });
});
