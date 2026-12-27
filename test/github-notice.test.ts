// A GitHub sign-in that is missing stands on Hamlet's start page while it lasts. This starts Hamlet itself and opens the page.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("the start page says that agents cannot use GitHub, and why, only while it is so", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "notice-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const settings = join(dir, "harness.json");
  writeFileSync(settings, JSON.stringify({ name: "t", repo: "repo", work: "work", githubAccount: true, landChecks: [], deploys: [], allowChecks: ["node --version"] }));
  const claude = { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "" }), steer: async () => false }, browser = await chromium.launch({ channel: "chrome" });
  t.after(async () => (await browser.close(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  const seen = async (signIn: () => string): Promise<string> => {
    const service = await start(settings, { workers: { claude }, signIn }), page = await browser.newPage();
    try {
      await page.goto(service.url);
      await page.getByText("Working now").first().waitFor();
      return await page.locator("body").innerText();
    } finally {
      await page.close();
      await service.stop();
    }
  };
  assert.match(await seen(() => { throw Object.assign(new Error("x"), { stderr: "no oauth token found" }); }), /Agents cannot use GitHub: Hamlet could not read the GitHub sign-in on this machine: no oauth token found\. Run gh auth login there\./);
  assert.doesNotMatch(await seen(() => "gho_thisIsNoRealSignIn0000000000000000"), /cannot use GitHub/);
});
