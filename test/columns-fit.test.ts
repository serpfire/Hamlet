// The columns of the first screen never scroll sideways: a long path, link, line of code or table breaks inside its column, at every width.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

const PATH = "frontend/src/views/OrdersViewWithEverySettingOfTheProject.vue";
const REPLY = `See https://github.com/acme/app/blob/main/${PATH} and \`npm test -- ${PATH}\`.\n\n| File | Command | Before | After | Change |\n| --- | --- | --- | --- | --- |\n| \`${PATH}\` | \`npm test -- ${PATH}\` | 12 minutes | 9 minutes | 3 minutes |\n\n- It is in \`POST https://example.com/api/internal/${PATH}?from=one --site two --until three\`\n\n| Minutes a task | Before | After |\n| --- | --- | --- |\n| Waiting for messages | 8 | 20 |\n| NEXT_PUBLIC_STORE_PUBLISHABLE_KEY_OF_THE_APP | 8 | 20 |\n| STEP1\\_OF2\\_THE3\\_SECOND4\\_BUILD5\\_OF6\\_THE7\\_WEBSITE8 | 8 | 20 |\n\n\`\`\`\n${PATH}\n\`\`\``;

test("nothing on the first screen is wider than its column, on a computer or a phone", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "columns-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json");
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(file, { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  service.engine.store.tx(() => service.engine.store.event("chat.reply", "orchestrator", { text: REPLY }));
  service.engine.store.tx(() => service.engine.store.event("chat.note", "orchestrator", { text: "x", head: "1 built", rows: [{ kind: "now", label: "Needs your answer", items: [{ title: `Messages of the business in ${PATH}` }] }] }));
  service.engine.createSwarm("s", `Mend ${PATH}`, [{ key: "a", title: `Mend ${PATH}`, brief: "b", deps: [], files: ["a"], checks: ["node --version"] }]);

  for (const [width, part, chat] of [[1100, "today", 1], [1360, "today", 1], [2560, "today", 1], [1728, "today", 0.4], [390, "today", 1], [390, "chat", 1], [390, "system", 1]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript((c) => localStorage.setItem("hamlet.columns", JSON.stringify({ today: 1, chat: c, system: 1 })), chat);
    await page.goto(service.url), await page.goto(`${new URL(service.url).origin}/#${part}`);
    await page.locator(".chat .numbers").first().waitFor({ state: "attached" });
    const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".well, .well *")].filter((e) => ["auto", "scroll"].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth).map((e) => `${e.className || e.tagName} by ${e.scrollWidth - e.clientWidth}`));
    assert.deepEqual(wide, [], `at ${width} on ${part}`);
    // Nothing is only hidden, and a plain word stays whole where the text is set in cells and rows.
    const bad = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".well")].filter((w) => w.clientWidth > 0).flatMap((well) => {
      const edge = well.getBoundingClientRect().left + well.clientWidth, out: string[] = [];
      const walk = document.createTreeWalker(well, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) for (const m of n.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange(); range.setStart(n, m.index), range.setEnd(n, m.index + m[0].length);
        const boxes = [...range.getClientRects()];
        if (boxes.some((b) => b.right > edge)) out.push(`cut off: ${m[0]}`);
        if (/^[A-Za-z]{1,12}$/.test(m[0]) && new Set(boxes.map((b) => Math.round(b.top))).size > 1) out.push(`broken: ${m[0]}`);
      }
      return out;
    }));
    assert.deepEqual(bad, [], `at ${width} on ${part}`);
    await page.close();
  }
});
