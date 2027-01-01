// A run of the improvement loop asks through Hamlet's door, the owner lets it with a tap on the Progress page, and a session never can.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

test("a plan stands on the Progress page with its limits until the owner answers, and can be stopped after", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "use-page-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts"), { askUse, useTool } = await import("../src/door.ts"), { openMeter, useFile } = await import("../src/model-use.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const claude = { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false };
  const service = await start(join(dir, "harness.json"), { workers: { claude } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  writeFileSync(join(dir, "home/t.url"), service.url);
  const page = await browser.newPage(), plan = { kind: "reviewers", what: "Read two past changes again.", run: { cases: 2 }, most: { calls: 10, tokens: 5_000_000, hours: 1 } } as const;
  page.setDefaultTimeout(8000);
  await page.goto(service.url), await page.goto(`${new URL(service.url).origin}/#progress`);
  const id = await askUse("t", plan);
  await page.getByText("at most 10 calls, 5.0 million tokens and 1 hour").waitFor();
  await assert.rejects(useTool("t", "answer_model_use", { run: id, yes: "yes" }), /only [Tt]he owner/);
  assert.throws(() => openMeter(useFile("t"), id, plan.kind), /waits for [Tt]he owner's yes/);
  await page.getByRole("button", { name: "Allow" }).click();
  await page.getByText("used 0 of 10 calls").waitFor();
  assert.equal(service.engine.store.one("select 1 from events where type = 'model-run.started'"), undefined, "a test that gives its own agents starts no program");
  assert.equal(openMeter(useFile("t"), id, plan.kind).left().calls, 10);
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("heading", { name: "May use a model now" }).waitFor({ state: "detached" });
  assert.throws(() => openMeter(useFile("t"), id, plan.kind), /is over: stopped/);

  // How runs go that Hamlet starts itself. Where a test gives its own agents it starts none.
  const side = { bugs: 0, found: 0, narrow: 0, slight: 0, unshown: 0, clean: 0, alarms: 0, tokens: 1, minutes: 1, ran: ["model-a"] };
  const run = { ...plan, at: 1, began: null, note: "", calls: 3, tokens: 1000, starts: true, state: "yes" };
  await page.route("**/api/loop/model-use", (route) => route.fulfill({ json: [{ ...run, id: 5, state: "ended", note: "All of it was read.\nbugs found: 1 of 1", shown: true }, { ...run, id: 15, what: "Read 10 past bugs again.\nIt most likely takes 50 minutes.", state: "ended", note: "in words", shown: true, began: 1, over: 1 + 21 * 60_000, shows: { hidden: false, times: 1, left: 1, sides: [{ ...side, who: "today's reviewers", bugs: 10, found: 6, narrow: 2, slight: 3 }] } }, { ...run, id: 17, calls: 10, state: "ended", shown: true, shows: { hidden: false, times: 1, left: 3, missed: { state: "unsure", least: null }, alarms: { state: "unsure", least: null }, sides: [{ ...side, who: "“new”", bugs: 2, ran: ["model-b"] }, { ...side, who: "today's reviewers", bugs: 2 }] } }, { ...run, id: 16, state: "ended", shown: true, shows: { hidden: false, times: 1, left: 0, missed: { state: "better", least: 0.2 }, alarms: { state: "unsure", least: null }, sides: [{ ...side, who: "“new”", bugs: 17, found: 15, slight: 1, clean: 17, alarms: 2 }, { ...side, who: "today's reviewers", bugs: 17, found: 9, slight: 6, clean: 17, alarms: 1 }] } }, { ...run, id: 6, state: "asked", waits: null }, { ...run, id: 14, state: "asked", waits: "its plan has run out until 2026-01-02T12:00:00.000Z; pick another to go on now" }, { ...run, id: 7, now: { state: "going", words: "" } }, { ...run, id: 8, now: { state: "waits", words: "new work is paused" } }, { ...run, id: 9, now: { state: "stopped", words: "nobody is signed in", again: true } }, { ...run, id: 11, now: { state: "stopped", words: "it has made its 10 calls" } }, { ...run, id: 12, kind: "replay", state: "asked", starts: false }, { ...run, id: 13, state: "ended", note: "not one of the last" }, { ...run, id: 10, now: { state: "waits", words: "the plan has nothing left", until: Date.parse("2026-01-02T12:00:00Z") } }] }));
  await page.goto("about:blank"), await page.goto(`${new URL(service.url).origin}/#progress`);
  for (const words of ["it starts when you press Allow", /^If you press Allow now, it waits and then starts by itself: its plan has run out until \w{3}, Jan 2, \d+:00.[AP]M; pick another to go on now$/, "It is at work.", "It waits and goes on by itself: new work is paused", "It stopped: nobody is signed in", /It waits and goes on by itself after \w{3},? \d+:00.[AP]M: the plan has nothing left/, "bugs found: 1 of 1"]) await page.getByText(words).waitFor();
  // One button for the one that can go on, and one promise for the one that Hamlet starts. What was found stands on a line of its own.
  for (const [words, n] of [["it starts when you press Allow", 1], ["not one of the last", 0]] as const) assert.equal(await page.getByText(words).count(), n, words);
  assert.equal(await page.getByText("bugs found: 1 of 1", { exact: true }).count(), 1);
  // What a run showed is drawn: a square for each bug, in groups that add up to all of them, each with its words.
  const drawn = page.locator(".showed").filter({ hasText: "Run 15" }), both = page.locator(".showed").filter({ hasText: "Run 16" });
  assert.deepEqual(await drawn.locator("h3, .tally li").allInnerTexts().then((all) => all.map((x) => x.trim())), ["Today's reviewers found 6 of 10 past bugs", "6 found The review would have sent the work back. 2 of them are likely but not certain.", "3 seen, but called minor It would have gone live.", "1 not seen Nobody pointed at it, so it would have gone live."]);
  assert.deepEqual(await Promise.all(["came", "faint", "missed"].map((c) => drawn.locator(`.cells .${c}:visible`).count())), [6, 3, 1]);
  assert.match(await drawn.innerText(), /Run 15, \w{3}, \w{3} \d+, \d+:\d\d.[AP]M, took 21 min/);
  assert.ok(!(await drawn.getByText("in words").count()) && !(await drawn.getByText("It most likely takes 50 minutes.").isVisible()), "what it was asked is out of the way");
  await drawn.locator("summary").click();
  for (const words of ["It most likely takes 50 minutes.", "It used 3 calls of a model and 1,000 tokens.", "1 change was not read to the end and is not counted here.", "Today's reviewers ran on model-a."]) await drawn.getByText(words).waitFor();
  const short = page.locator(".showed").filter({ hasText: "Run 17" });
  assert.match(await short.innerText(), /^No clear difference between “new” and today's reviewers\s+It had used up its 10 calls before all was read: 3 changes were not read to the end and are not counted here\.\s+Bugs found: too few came out/);
  assert.equal(await short.getByText("Good work sent back").count(), 0, "no clean change was read");
  await short.locator("summary").click(), await short.getByText("“new” ran on model-b.").waitFor();
  assert.deepEqual(await both.locator("h3, h4").allInnerTexts(), ["“new” found more of the bugs than today's reviewers", "“new”", "Today's reviewers"]);
  assert.match(await both.innerText(), /Good work sent back: too few came out differently to tell which is better\.[\s\S]*17 clean changes[\s\S]*15 let through[\s\S]*2 sent back[\s\S]*A false alarm/);
  const asked = page.waitForRequest((r) => r.url().endsWith("/api/do"));
  await page.getByRole("button", { name: "Start again" }).click();
  assert.deepEqual([(await asked).postDataJSON().tool, (await asked).postDataJSON().args], ["go_on_model_use", { run: 9 }]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});
