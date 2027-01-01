// What the Progress page shows of a change that Hamlet builds to itself: what it waits for, how it goes in, and the way back once it is in.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

test("a build says what it waits for, who starts Hamlet again, and what the way back takes along", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "build-page-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(join(dir, "harness.json"), { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } }), { store } = service.engine;
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await browser.newPage(), commit = "a".repeat(40);
  page.setDefaultTimeout(8000);
  store.run("insert into improvements (title, why, state, at) values ('Have two', 'One is too few', 'accepted', ?)", new Date().toISOString());
  store.event("improvement.handed", "1");
  const run = store.one("select seq from events where type = 'improvement.handed'")!.seq, build = { title: "Have two", why: "One is too few", commit, said: "Hamlet has two now.", findings: [], loosens: null, notHere: [], files: [], holds: [], refused: null, back: null as string | null, after: 0, again: false };
  const self = { here: true, most: { calls: 5, tokens: 3e6, hours: 2 }, waits: "your plan is 65% used, and a build begins below 60%" as string | undefined };
  await page.route("**/api/loop/self-build*", (route) => route.fulfill({ json: route.request().url().includes("build=") ? { ...self, build } : self }));
  const open = async (at: string): Promise<void> => { await page.goto("about:blank"), await page.goto(`${new URL(service.url).origin}/#${at}`); };
  await page.goto(service.url), await open("progress");
  await page.getByText("Waits: your plan is 65% used").first().waitFor();

  store.event("improvement.building", "1", { run }), store.event("improvement.ready", "1", { run, note: commit });
  await open("progress/build-1");
  await page.getByText("After that you start Hamlet again by hand").waitFor();
  assert.equal(await page.getByRole("heading", { name: "The way back" }).count(), 0);
  Object.assign(build, { again: true });
  await open("progress/build-1");
  await page.getByText("which can take some minutes, and then starts again.").waitFor();

  store.event("improvement.in", "1", { run, note: commit });
  Object.assign(build, { again: false, back: "git -C 'x' reset --keep b", after: 2 });
  await open("progress/build-1");
  await page.getByText("live once you have started Hamlet again").waitFor();
  await page.getByText("git -C 'x' reset --keep b").waitFor();
  await page.getByText("2 later changes are installed on top of it, and this takes those back too.").waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});
