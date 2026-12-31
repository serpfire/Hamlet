// Connections on the Settings page, in a real browser: what can be added, and what is added on Claude's page is found on coming back.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

const LINEAR = { url: "https://mcp.linear.app/mcp", name: "Linear", state: "ready", reads: 3, on: false }, DRIVE = { url: "https://drive.example/mcp", name: "Google Drive", state: "ready", reads: 2, on: false }, NOTION = { url: "https://mcp.notion.com/mcp", name: "Notion", state: "ready", reads: 2, on: false };

test("what is not in the Claude account yet can be added from the page, and is found on coming back", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "connections-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: ["ignore", "ignore", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(join(dir, "harness.json"), { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await (await browser.newContext({ viewport: { width: 1360, height: 1000 } })).newPage();
  page.setDefaultTimeout(8000);

  // A test asks nothing outside, so what the service would say of the connections is said here.
  let list: object[] = [DRIVE], lacks: string | null = null, looks = 0, held: Promise<void> | null = null;
  await page.route("**/api/settings", async (route) => { const response = await route.fetch(); await route.fulfill({ response, json: { ...(await response.json()), connections: { github: { state: "sign-in", who: "", why: null, signing: null, on: false }, claude: { read: true, lacks, why: null, list: told } } } }); });
  // As the real one does, a look tells what was there when it began.
  let told = list;
  await page.route("**/api/do", async (route) => {
    const then = list;
    if (route.request().postDataJSON().tool === "read_connections") (looks += 1), await held, (told = then);
    await route.fulfill({ json: {} });
  });
  await page.context().route("https://claude.ai/**", (route) => route.fulfill({ contentType: "text/html", body: "Claude" }));
  await page.goto(service.url), await page.goto(`${new URL(service.url).origin}/#settings`);
  const part = page.locator("#settings-connections"), offered = part.locator(".addable strong");
  await part.getByRole("heading", { name: "Add another" }).waitFor();
  assert.deepEqual(await offered.allInnerTexts(), ["Linear", "Atlassian", "ClickUp", "Notion", "Slack", "Figma", "Sentry"], "what is there already is not offered");

  const said = (text: string) => part.getByText(text, { exact: true }).waitFor(), come = () => page.evaluate(() => { for (const event of ["blur", "focus", "focus"]) dispatchEvent(new Event(event)); });
  const press = async (name: string, button: "left" | "middle" = "left") => {
    const opened = page.context().waitForEvent("page");
    await part.getByRole("link", { name }).click({ button });
    const theirs = await opened, at = theirs.url();
    await theirs.close();
    return at;
  };
  const hold = () => { const { promise, resolve } = Promise.withResolvers<void>(); held = promise; return () => ((held = null), resolve()); };
  await come();
  assert.equal(looks, 0, "coming back from elsewhere asks nothing");
  assert.equal(await press("Linear"), "https://claude.ai/directory/fa50c30c-9f62-4f94-b851-217868185db6");
  await come(), await said("Nothing new yet. If you have added one, press Look again.");
  assert.equal(looks, 1, "one return is one look, also when the browser tells of it twice");

  // Who comes back while a look is under way may have added it after that look began.
  let go = hold();
  await come(), await said("Looking for what you added…");
  list = [DRIVE, LINEAR], await come(), go();
  await said("Linear can be used now. Switch it on below.");
  assert.equal(looks, 3);
  assert.deepEqual([await part.getByRole("group", { name: "Linear" }).getByRole("button", { name: "Off" }).getAttribute("aria-pressed"), (await offered.allInnerTexts()).includes("Linear")], ["true", false]);
  // The page there may still be open, and one more is added from it.
  list = [DRIVE, LINEAR, NOTION], await come();
  await said("Linear and Notion can be used now. Switch them on below.");

  // A second one picked while the first is still looked for is found too. A middle click opens the page as well.
  list = [DRIVE], await part.getByRole("button", { name: "Look again" }).click();
  await part.getByRole("link", { name: "Linear" }).waitFor();
  await press("Linear", "middle"), (list = [DRIVE, LINEAR]), (go = hold());
  await come(), await said("Looking for what you added…"), await press("Notion"), go();
  await said("Linear can be used now. Switch it on below.");
  list = [DRIVE, LINEAR, NOTION], await come();
  await said("Linear and Notion can be used now. Switch them on below.");

  // One that was on before and is signed in to again needs no switch.
  list = [DRIVE, { ...LINEAR, state: "sign-in", on: true }], await part.getByRole("button", { name: "Look again" }).click();
  await press("Sign in"), (list = [DRIVE, { ...LINEAR, on: true }]), await come();
  await said("Linear can be used now.");

  // One that came and cannot be used is not called nothing, and neither is a look that failed.
  list = [DRIVE], await part.getByRole("button", { name: "Look again" }).click(), await part.getByRole("link", { name: "Linear" }).waitFor();
  await press("Linear"), (list = [DRIVE, { ...LINEAR, state: "sign-in", reads: 0 }]), await come();
  await said("Linear cannot be used yet. See why below.");
  // Each that came is named, whether it can be used or not. One that was there before and stopped answering did not come now.
  list = [DRIVE], await part.getByRole("button", { name: "Look again" }).click(), await part.getByRole("link", { name: "Linear" }).waitFor();
  await press("Linear"), (list = [DRIVE, LINEAR, { ...NOTION, state: "sign-in", reads: 0 }]), await come();
  await said("Linear can be used now. Switch it on below. Notion cannot be used yet. See why below.");
  list = [DRIVE], await part.getByRole("button", { name: "Look again" }).click(), await part.getByRole("link", { name: "Linear" }).waitFor();
  await press("Linear"), (list = [{ ...DRIVE, state: "failed", reads: 0 }]), await come();
  await said("Nothing new yet. If you have added one, press Look again.");
  await press("Figma"), (lacks = "failed"), await come(), await part.getByText("The list could not be read").waitFor();
  await page.waitForFunction(() => !document.querySelector("#settings-connections [role=status]")!.textContent);
  lacks = null, await part.getByRole("button", { name: "Look again" }).click();

  // Nobody is asked for ever about a page that was only looked at.
  await press("Figma");
  const seen = looks;
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 11 * 60_000; });
  await come(), await come();
  assert.equal(looks, seen, "ten minutes later coming back asks nothing");

  [list, told, lacks] = [[], [], "key"];
  await page.reload();
  await part.getByText("Hamlet pays by API key").waitFor();
  assert.equal(await offered.count(), 0, "nothing is offered that could not be used");
});
