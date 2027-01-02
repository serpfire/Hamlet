// The Settings page over Hamlet itself, in a real browser: what the owner presses holds, what a session sends is refused, and old links work.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkerCall } from "../src/ports.ts";
import { chrome } from "./chrome.ts";

test("The owner pauses new work, sets how Hamlet works and takes it back on the Settings page, and a session cannot", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "settings-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json");
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const calls: string[] = [], claude = { run: async (call: WorkerCall) => (calls.push(call.mode), { ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false };
  let service = await start(file, { workers: { claude } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  page.setDefaultTimeout(8000);
  const agents = () => page.getByRole("combobox", { name: "Agents at once" });
  const until = async (is: () => boolean) => { for (let i = 0; i < 160 && !is(); i += 1) await new Promise((r) => setTimeout(r, 50)); assert.ok(is()); };
  const door = new URL(service.url), send = async (tool: string, args: object, from?: string) => { const r = await fetch(`${door.origin}/api/do`, { method: "POST", headers: { "x-harness": "1", "content-type": "application/json", cookie: `harness=${door.searchParams.get("key")}`, ...(from ? {} : { "sec-fetch-site": "same-origin" }) }, body: JSON.stringify({ from, tool, args }) }); return [r.status, ((await r.json()) as any).error ?? ""]; };

  // The old link opens the logins, and the page has one entry in the row above. It is short: all but four things are under one fold.
  await page.goto(service.url), await page.goto(`${door.origin}/#plans`);
  await page.getByRole("heading", { name: "Logins" }).waitFor();
  assert.deepEqual([await page.locator(".top nav a").allInnerTexts(), await page.locator(".top nav [aria-current]").innerText()], [["Today", "Work", "Numbers", "Progress", "Memory", "Settings", "Guide"], "Settings"]);
  // What Hamlet may do stands there only where Hamlet has the tool for it.
  assert.deepEqual((await page.locator(".settings h2:visible").allInnerTexts()).filter((h) => h !== "What Hamlet may do by itself"), ["New work starts by itself", "Logins", "Theme", "Last changes"]);
  assert.deepEqual([await page.getByRole("button", { name: "Add a Claude plan" }).count(), await page.locator(".settings details").count(), await agents().isVisible()], [0, 1, false]);

  // The links stay at the top, each goes to its part, and the one being read is marked, also where the end of the page comes first.
  const jumps = page.getByRole("navigation", { name: "Parts of Settings" }), jump = (name: string) => jumps.getByRole("link", { name, exact: true }), marked = (name: string) => jumps.locator("[aria-current]", { hasText: name }).waitFor();
  assert.deepEqual((await jumps.getByRole("link").allInnerTexts()).filter((n) => n !== "Permissions"), ["New work", "Logins", "Theme", "Last changes", "More"]);
  await page.setViewportSize({ width: 1360, height: 400 });
  for (const [name, part] of [["Theme", "theme"], ["Logins", "logins"], ["Last changes", "changes"], ["New work", "new-work"], ["More", "more"], ["Theme", "theme"]] as const) {
    await jump(name).click(), await marked(name);
    const [row, at] = await Promise.all([jumps.boundingBox(), page.locator(`#settings-${part}`).boundingBox()]);
    assert.ok(Math.abs(row!.y) < 1, `the links are at the top after ${name}`), assert.ok(at!.y >= row!.y + row!.height && at!.y < 400, `${name} is in sight and not under the links`);
  }
  assert.equal(await agents().isVisible(), true, "the link to what is folded away opens it");
  await page.evaluate(() => scrollTo(0, 0)), await marked("New work");
  await jump("Theme").click(), await marked("Theme");
  assert.ok(await page.evaluate(() => scrollY > 0), "the link of the address that is there already still goes there");
  // The screens stand in the middle of the window, and the name at its left.
  for (const width of [1100, 1360, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    const [nav, mark] = await Promise.all([page.locator(".top nav").boundingBox(), page.locator(".top .mark").boundingBox()]);
    assert.ok(Math.abs(nav!.x + nav!.width / 2 - width / 2) < 1 && mark!.x < 40 && mark!.x + mark!.width <= nav!.x, `${width}: ${JSON.stringify([nav, mark])}`);
  }
  await page.setViewportSize({ width: 1360, height: 900 });

  // A theme works at once and outlasts a reload, one of the owner's own included. One that is gone leaves the first.
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor), navy = await bg();
  writeFileSync(join(dir, "home", "themes.css"), ':root[data-theme="sea-green"] { --bg: rgb(1, 2, 3); }');
  await page.reload();
  await page.getByRole("button", { name: "Sea green" }).click();
  assert.equal(await bg(), "rgb(1, 2, 3)");
  await page.reload();
  assert.deepEqual([await bg(), await page.getByRole("button", { name: "Sea green" }).getAttribute("aria-pressed")], ["rgb(1, 2, 3)", "true"]);
  // One that does not load this once gives way to the first and is back the next time, and another tab's choice shows here too.
  await page.route("**/my-themes.css", (r) => r.abort());
  await page.reload();
  await page.getByRole("button", { name: "Navy", pressed: true }).waitFor();
  assert.equal(await bg(), navy);
  await page.unroute("**/my-themes.css");
  await page.reload();
  await page.getByRole("button", { name: "Sea green", pressed: true }).waitFor();
  const other = await page.context().newPage();
  await other.goto(`${door.origin}/#settings`);
  await other.getByRole("button", { name: "Paper" }).click();
  await page.getByRole("button", { name: "Paper", pressed: true }).waitFor();
  await other.getByRole("button", { name: "Sea green" }).click();
  await page.getByRole("button", { name: "Sea green", pressed: true }).waitFor();
  await other.close();
  rmSync(join(dir, "home", "themes.css"));
  await page.reload();
  await page.getByRole("button", { name: "Match this computer" }).waitFor();
  assert.deepEqual([await bg(), await page.getByRole("button", { name: "Navy" }).getAttribute("aria-pressed")], [navy, "true"]);

  for (const [tool, args] of [["set_setting", { setting: "agents", value: "1" }], ["undo_setting", { change: 1 }], ["focus_first", { state: "off" }], ["helper", { switch: "off" }], ["stop_plan", { provider: "claude" }], ["switch_power", { power: "undo-live", state: "off" }]] as const) assert.deepEqual(await send(tool, args, "session"), [400, "only the owner changes a setting, on the Settings page"], tool);
  assert.deepEqual(await send("look_in_connector", { connector: "Linear", question: "x" }, "session"), [400, "only the orchestrator looks something up in a connector"]);
  assert.deepEqual(await send("focus_first", {}, "session"), [200, ""], "reading one is no change");
  assert.deepEqual([await send("pause_queue", { why: "x" }, "session"), await send("resume_queue", {}, "session")], [[200, ""], [200, ""]], "a session can still stop landing");

  for (const extra of [{ from: "session", said: "pause it all", message: "https://claude.ai/x/1234" }, {}]) {
    const r = await fetch(`${door.origin}/api/do`, { method: "POST", headers: { "x-harness": "1", "content-type": "application/json", cookie: `harness=${door.searchParams.get("key")}` }, body: JSON.stringify({ tool: "set_setting", args: { setting: "new-work", value: "off" }, ...extra }) });
    assert.deepEqual([r.status, ((await r.json()) as any).error], [400, "only the owner changes a setting, on the Settings page"]);
  }
  await page.getByRole("button", { name: "Pause all new work" }).click();
  await page.getByRole("heading", { name: "All new work is paused" }).waitFor();
  service.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["node --version"] }]);
  assert.equal((await send("take_pull", { number: "7" }))[0], 400);
  await page.goto(`${door.origin}/#today`);
  await page.getByText("You paused all new work.").waitFor();
  assert.deepEqual([service.engine.store.one("select state from tasks")!.state, calls], ["open", []]);

  // The chat goes on meanwhile, and the pause outlasts a restart.
  service.engine.store.tx(() => service.engine.toLead({ by: "harness", text: "hello" })), service.engine.store.event("x", "x");
  await until(() => calls.length === 1);
  assert.deepEqual(calls, ["orchestrate"]);
  await service.stop();
  service = await start(file, { workers: { claude }, port: Number(door.port) });
  await page.goto(`${door.origin}/#today`), await page.goto(`${door.origin}/#settings`);
  await page.getByRole("heading", { name: "All new work is paused" }).waitFor();
  await page.getByRole("button", { name: "Start new work again" }).click();
  await until(() => calls.includes("build"));

  // The last change of a setting goes back with one press, which is a change too.
  await page.locator("summary", { hasText: "More" }).click();
  await agents().selectOption("1");
  await page.getByRole("button", { name: "Undo: Agents at once" }).click();
  await page.getByText("Agents at once: 1 to 2").waitFor();
  assert.deepEqual([service.engine.rules.slots, await agents().inputValue(), await page.getByRole("button", { name: "Undo: Agents at once" }).count()], [2, "2", 1]);
  await page.getByRole("group", { name: "Work in your areas goes first" }).getByRole("button", { name: "Off" }).click();
  await page.getByText("Work in your areas goes first: on to off").waitFor();
  assert.equal(await page.locator(".settings h3").filter({ hasText: /: \w+ to \w+$/ }).count(), 3, "only the last few stand there");
  await page.getByRole("button", { name: "Show all 5" }).click();
  await page.getByText("New work: on to off").waitFor();

  // An answer that comes late does not take the place of a newer one, and the keyboard keeps its place.
  let first = true;
  await page.route("**/api/settings", async (r) => { const got = await r.fetch(); if (first) (first = false, await new Promise((ok) => setTimeout(ok, 1200))); await r.fulfill({ response: got }).catch(() => {}); });
  service.engine.store.event("x", "x");
  await until(() => !first);
  await agents().focus(), await agents().selectOption("9");
  const at: string[] = [];
  for (let i = 0; i < 15; i += 1) (at.push(await agents().inputValue()), await page.waitForTimeout(100));
  assert.deepEqual([...new Set(at)], ["9"], "the old number does not come back while it is saved");
  assert.deepEqual([await agents().inputValue(), await page.evaluate(() => document.activeElement?.id)], ["9", "set-agents"]);
  await page.unroute("**/api/settings");

  // What Hamlet may do is there once it has the tool for it, here by a stand-in, and sends what that tool takes.
  await page.route("**/api/settings", async (r) => { const got = await r.fetch(); await r.fulfill({ response: got, json: { ...(await got.json()), powers: [{ power: "undo-live", label: "Undo a live change", on: true }] } }); });
  // A power that was switched stands among the changes, and its undo is a press on its own switch.
  service.engine.store.set("power.off.undo-live", "owner"), service.engine.store.event("power.switched", "undo-live", { was: "on", now: "off", by: "owner" });
  await page.getByText("Undo a live change: on to off").waitFor();
  let sent: any = null;
  await page.route("**/api/do", async (r) => ((sent = r.request().postDataJSON()), await r.fulfill({ json: { result: null } })));
  service.engine.store.set("set.agents", "lots"), service.engine.store.event("x", "x");
  await page.getByRole("group", { name: "Undo a live change" }).getByRole("button", { name: "Off" }).click();
  await until(() => sent !== null);
  assert.deepEqual(sent, { tool: "switch_power", args: { power: "undo-live", state: "off" } });
  sent = null;
  await page.getByRole("button", { name: "Undo: Undo a live change" }).click();
  await until(() => sent !== null);
  assert.deepEqual(sent, { tool: "switch_power", args: { power: "undo-live", state: "on" } });
  await page.getByText("Agents at once: the stored value “lots” is not used").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing hangs over the edge of a phone");
});
