// The card about a new version over Hamlet itself, in a real browser: what has to be done stands on it, Skip and the switch hold, and an agent has neither.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

test("The card names what to do before an update and gives the command, and goes with Skip or the switch", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "news-page-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json");
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  writeFileSync(join(dir, "CHANGELOG.md"), "# x\n\n## 0.3 · December 29, 2026\n\n**New**\n\n- a\n");
  const says = "# x\n\n## 0.4 · January 5, 2027\n\n**Before you update**\n\n- Issues no longer start by themselves. Put their epic under **What comes first**.\n\n**New**\n\n- Numbers opens with an [audit](docs/2-everyday-use.md).\n- See ![this]( vscode://file/etc/hosts).\n- `harness.json` and src/plans.ts have more.\n\n## 0.3 · December 29, 2026\n\n- a\n";
  const claude = { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false };
  const service = await start(file, { workers: { claude }, news: { folder: dir, get: async () => says } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }), page = await context.newPage();
  page.setDefaultTimeout(8000);
  const door = new URL(service.url), send = async (tool: string, args: object, more: object = {}) => (await fetch(`${door.origin}/api/do`, { method: "POST", headers: { "x-harness": "1", "content-type": "application/json", cookie: `harness=${door.searchParams.get("key")}` }, body: JSON.stringify({ tool, args, ...more }) })).status;

  await page.goto(service.url);
  const card = page.locator(".card.news");
  await card.getByRole("heading", { name: "Hamlet 0.4 is out, and something changes for you" }).waitFor();
  assert.match(await card.locator(".first").innerText(), /^Before you update\s+Issues no longer start by themselves\. Put their epic under What comes first\.$/);
  assert.equal(await page.getByRole("heading", { name: "Nothing needs you" }).count(), 1, "news is no question that waits");
  assert.equal(await card.getByRole("link", { name: "audit" }).getAttribute("href"), "https://github.com/serpfire/Hamlet/blob/main/docs/2-everyday-use.md");
  assert.equal(await card.locator('a[href^="vscode"]').count(), 0, "text from outside opens no program");
  assert.equal(await card.locator('a[href^="/#"]').count(), 0, "a file that the changelog names is not one of the person's own project");
  await page.evaluate(() => { const real = navigator.clipboard.writeText; navigator.clipboard.writeText = async () => { navigator.clipboard.writeText = real; throw new Error("not allowed"); }; });
  await card.getByRole("button", { name: "Copy the command" }).click();
  await page.getByText("It could not be copied, but it is selected").waitFor();
  const selected = /^cd .*harness\.json$/;
  assert.match(await page.evaluate(() => String(getSelection())), selected);
  // Letting go of the pointer with the command selected opens no reply, which would take the keys from it.
  await page.evaluate(() => { document.querySelector(".card.news .command")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); return new Promise((r) => setTimeout(r, 200)); });
  assert.equal(await page.getByRole("dialog", { name: "Reply to the selected text" }).count(), 0);
  assert.match(await page.evaluate(() => String(getSelection())), selected);
  await card.getByRole("button", { name: "Copy the command" }).click();
  await page.getByText("Copied. Stop Hamlet").waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), new RegExp(`^cd \\S+ && git pull --no-rebase --no-edit https://github\\.com/serpfire/Hamlet\\.git v0\\.4 && HARNESS_HOME=\\S+/home PORT=${service.port} \\./start\\.sh \\S+/harness\\.json$`));

  // A session has the same key as the page, and may do neither, also when it says that it passes on a yes.
  for (const more of [{}, { session: "abc", said: "yes", message: "https://example.com/made-up" }]) {
    assert.equal(await send("skip_version", { version: "0.4" }, more), 400);
    assert.equal(await send("new_versions", { state: "off" }, more), 400);
  }
  await page.goto(`${door.origin}/#settings`);
  await page.locator(".settings summary", { hasText: "More" }).click();
  const row = page.locator(".setting", { hasText: "Tell me about new versions" });
  await row.getByRole("button", { name: "Off" }).click();
  await row.getByRole("button", { name: "Off", pressed: true }).waitFor();
  await page.goto(`${door.origin}/#today`);
  await page.getByRole("heading", { name: "Nothing needs you" }).waitFor();
  assert.equal(await card.count(), 0);
  await page.goto(`${door.origin}/#settings`);
  await page.locator(".settings summary", { hasText: "More" }).click();
  await row.getByRole("button", { name: "On", exact: true }).click();
  await row.getByRole("button", { name: "On", exact: true, pressed: true }).waitFor();
  // The page and the tools share one Settings, or a switch that only the page knows could not be undone.
  const settings = async () => (await (await fetch(`${door.origin}/api/settings`, { headers: { cookie: `harness=${door.searchParams.get("key")}` } })).json()) as { powers: { power: string }[]; switches: { id: string; on: boolean }[] };
  assert.deepEqual((await settings()).powers.map((p) => p.power), ["edit-protected", "choose-model", "card-answers", "undo-live"], "those that need steps, live errors or Beads are not shown where there are none");
  await page.getByRole("listitem").filter({ hasText: "Tell me about new versions: off to on" }).getByRole("button", { name: /^Undo/ }).click();
  await row.getByRole("button", { name: "Off", pressed: true }).waitFor();
  assert.equal((await settings()).switches.find((s) => s.id === "news")!.on, false);
  await row.getByRole("button", { name: "On", exact: true }).click();
  await row.getByRole("button", { name: "On", exact: true, pressed: true }).waitFor();
  await page.goto(`${door.origin}/#today`);
  await card.waitFor();
  if (process.env.NEWS_SHOT) await page.screenshot({ path: process.env.NEWS_SHOT });
  await card.getByRole("button", { name: "Skip 0.4" }).click();
  await card.waitFor({ state: "detached" });
});
