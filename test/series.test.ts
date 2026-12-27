// The lines on Numbers in a real browser: a chart that is pointed at while another span loads stays whole, reads do not pile up,
// and the line's own style reaches nothing else.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("a line on Numbers opens its chart, which stays whole while another span loads and reads one at a time", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "series-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json");
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(file, { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } });
  const browser = await chromium.launch({ channel: "chrome" }), page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.setDefaultTimeout(8000);
  t.after(async () => (await browser.close(), await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  const { store } = service.engine, now = Date.now();
  for (let day = 0; day < 20; day += 1) store.run("insert into effects (key, kind, ref, data, state, queued, began, ended, outcome) values (?, 'check', 'x', '{}', 'done', ?, ?, ?, 'ok')", `c${day}`, now - day * 86_400_000 - 5000, now - day * 86_400_000 - 4000, now - day * 86_400_000 - 1000);
  const thrown: string[] = [];
  page.on("pageerror", (e) => thrown.push(e.message)), page.on("console", (m) => m.type() === "error" && thrown.push(m.text()));

  await page.goto(service.url), await page.goto(`${new URL(service.url).origin}/#numbers`);
  await page.getByRole("combobox").selectOption("30");
  await page.waitForFunction(() => (document.querySelector(".over-time path")?.getAttribute("d")?.split("L").length ?? 0) > 15);
  await page.getByRole("button", { name: "Testing a change over time, open the chart" }).click();
  const chart = page.locator(".series svg"), bars = page.locator(".series rect");
  await chart.waitFor();
  assert.equal(await bars.count(), 20);

  // The answer for the shorter span is held back, and the last part of the longer one is pointed at meanwhile.
  let let7go = (): void => {}, open = 0, most = 0;
  const held = new Promise<void>((go) => (let7go = go));
  await page.route("**/api/numbers?days=7", async (route) => { open += 1, most = Math.max(most, open); await held; await route.continue(); open -= 1; });
  await page.getByRole("button", { name: "7 days" }).click();
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width - 14, box.y + 60);
  for (let i = 0; i < 5; i += 1) store.event("x", "x"), await page.waitForTimeout(80);
  assert.equal(await bars.count(), 20, "the old chart stands until the new one is there");
  let7go();
  await page.waitForFunction(() => document.querySelectorAll(".series rect").length < 20);
  store.event("x", "x"), await page.waitForTimeout(300);
  assert.deepEqual([await bars.count() >= 7, await page.locator(".series .reading strong").count(), thrown], [true, 1, []]);
  // The screen under the popup is on 30 days, so each of these is the popup's own.
  assert.equal(most, 1, "one read at a time");

  // The box for a message takes a class `over` while a file is dragged over it, and the line's button may not style it.
  await page.getByRole("button", { name: "Close" }).click();
  assert.notEqual(await page.evaluate(() => { const form = document.createElement("form"); form.className = "composer over"; document.body.append(form); const at = getComputedStyle(form).lineHeight; form.remove(); return at; }), "0px");
});
