// The small windows a person reads around: they stay in sight at every edge, and can be dragged off what is under them.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";
import { Engine, RULES } from "../src/engine.ts";
import type { Files } from "../src/files.ts";
import type { Looks } from "../src/look.ts";
import { Previews } from "../src/preview.ts";
import { Store } from "../src/store.ts";
import { chrome } from "./chrome.ts";

const ROOT = join(import.meta.dirname, ".."), LIBS = join(ROOT, "node_modules");
const HAMLET = `<!doctype html><html lang="en"><link rel="stylesheet" href="/style.css"><style>body{margin:0;height:3000px}p{position:fixed;margin:0;width:max-content}</style><body><div id="app"></div>
<p id="nw" style="left:2px;top:2px">Words in this corner</p><p id="ne" style="right:2px;top:2px">Words in this corner</p><p id="sw" style="left:2px;bottom:2px">Words in this corner</p><p id="se" style="right:2px;bottom:2px">Words in this corner</p><p id="mid" style="left:40%;top:45%">Words in the middle</p>
<script type="module">import { createApp } from "/vue.js"; import { Selection } from "/write.js";
const app = createApp({ components: { Selection }, template: "<Selection />" }); app.provide("hub", { title: (t) => t, say() {}, write: async () => true, act: async () => true }); app.mount("#app"); window.ready = true;</script></body></html>`;

async function serve(t: TestContext, page: string): Promise<number> {
  const server = createServer((request, response) => {
    const path = request.url!.split("?")[0], lib = { "/vue.js": "vue/dist/vue.esm-browser.prod.js", "/marked.js": "marked/lib/marked.esm.js", "/tiptap.js": ".draw/tiptap.js" }[path];
    const file = lib ? join(LIBS, lib) : join(ROOT, "ui", path);
    if (path === "/" || !/\.(js|css)$/.test(path) || !existsSync(file)) return void response.writeHead(200, { "Content-Type": "text/html" }).end(page);
    response.writeHead(200, { "Content-Type": path.endsWith(".css") ? "text/css" : "text/javascript" }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return (server.address() as { port: number }).port;
}
async function choose(page: Page, id: string): Promise<void> {
  const b = (await page.locator(id).boundingBox())!;
  await page.mouse.move(b.x + 1, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
}
type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box): boolean => a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;
const within = (b: Box, w: number, h: number, what: string): void => assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= w && b.y + b.height <= h, `${what}: ${JSON.stringify(b)} in ${w} by ${h}`);

test("the reply popup is whole in sight at every edge, hides no selected words where there is room, and can be dragged", async (t) => {
  const port = await serve(t, HAMLET), browser = await chrome(t);
  for (const [width, height] of [[1300, 850], [700, 420], [390, 780]]) {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage(), pop = page.locator(".pop"), errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message)).setDefaultTimeout(5000);
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction("window.ready");
    for (const id of ["#nw", "#ne", "#sw", "#se"]) {
      await choose(page, id);
      await pop.getByRole("textbox").waitFor();
      const at = (await pop.boundingBox())!;
      within(at, width, height, id);
      // Safari stretches a grid that is fit-content, as every popover is unless told otherwise. Chrome only shows which of the two it is.
      assert.equal(await pop.evaluate((el) => String((el as HTMLElement).computedStyleMap().get("height"))), "auto");
      assert.ok(apart(at, (await page.locator(id).boundingBox())!), `${id} is hidden at ${width} by ${height}`);
      // A longer answer makes the popup grow, at the bottom edge too.
      await pop.getByRole("textbox").evaluate((box) => { (box as HTMLElement).style.cssText = "height: 300px; max-height: none"; });
      await page.waitForTimeout(80);
      within((await pop.boundingBox())!, width, height, `${id} grown`);
      await page.keyboard.press("Escape");
    }
    if (width === 1300) {
      await choose(page, "#mid");
      const room = (await pop.getByRole("textbox").boundingBox())!;
      assert.ok((await pop.boundingBox())!.width >= 700 && room.height >= 140, `room to write in: ${JSON.stringify(room)}`);
      await page.keyboard.type("half a reply");
      const was = (await pop.boundingBox())!;
      await page.mouse.move(was.x + 120, was.y + 20);
      await page.mouse.down();
      await page.mouse.move(was.x + 20, was.y - 130, { steps: 5 });
      await page.mouse.up();
      const now = (await pop.boundingBox())!;
      assert.deepEqual([Math.round(now.x - was.x), Math.round(now.y - was.y)], [-100, -150]);
      await page.keyboard.type(", and the rest");
      assert.equal(await pop.getByRole("textbox").innerText(), "half a reply, and the rest", "dragging leaves the cursor in the box");
      await page.mouse.move(now.x + 120, now.y + 20);
      await page.mouse.down();
      await page.mouse.move(5000, 5000, { steps: 5 });
      await page.mouse.up();
      within((await pop.boundingBox())!, width, height, "dragged past the corner");
      await pop.locator(".move").focus();
      const low = (await pop.boundingBox())!;
      await page.keyboard.press("ArrowLeft");
      assert.equal(Math.round((await pop.boundingBox())!.x - low.x), -24);

      // Words in the popup are selected, not dragged, also when the pointer is let go outside it.
      await pop.getByRole("textbox").fill("");
      const quote = (await pop.locator("blockquote").boundingBox())!, before = (await pop.boundingBox())!;
      await page.mouse.move(quote.x + 16, quote.y + quote.height / 2);
      await page.mouse.down();
      await page.mouse.move(before.x - 60, quote.y + quote.height / 2, { steps: 3 });
      await page.mouse.move(quote.x + 90, quote.y + quote.height / 2, { steps: 3 });
      assert.notEqual(await page.evaluate(() => getSelection()!.toString()), "");
      await page.mouse.move(before.x - 60, quote.y - 200, { steps: 3 });
      await page.mouse.up();
      await page.waitForTimeout(50);
      assert.deepEqual(await pop.boundingBox(), before);
      await page.setViewportSize({ width: 600, height: 500 });
      await page.waitForTimeout(80);
      within((await pop.boundingBox())!, 600, 500, "in a window made smaller");
    }
    assert.deepEqual(errors, []);
  }
});

const APP = `<!doctype html><html lang="en"><title>t</title><body style="margin:0;font:16px sans-serif"><h1 style="margin:200px 0 0 300px;width:200px">Orders</h1><div id="chart" style="margin:60px 0 0 200px;width:400px;height:200px;background:#dde">Chart</div><div style="height:1500px"></div></body></html>`;

test("a comment's circle sits beside its spot, leaves the thing a question is about in sight, and can be hidden", async (t) => {
  const port = await serve(t, APP), engine = new Engine(new Store(":memory:", () => 0), RULES);
  engine.createSwarm("s", "g", [{ key: "a", title: "The orders page", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const looks = { address: async () => port, front: async () => undefined, missing: async () => [] } as unknown as Looks;
  const previews = new Previews(engine, looks, {} as Files, () => true, (task, words) => void engine.send("owner", task, "note", words)), browser = await chrome(t, () => previews.close());
  for (const [width, height] of [[1200, 800], [390, 780]]) {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage(), errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message)).setDefaultTimeout(5000);
    await page.goto(`http://127.0.0.1:${await previews.port("s/a")}/a`);
    if (width === 1200) {
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      for (const [x, y] of [[350, 215], [400, 350], [410, 355]]) {
        await page.mouse.click(x, y);
        await page.keyboard.type("Look here"), await page.keyboard.press("Control+Enter");
        await page.getByRole("dialog", { name: "New comment" }).waitFor({ state: "detached" });
      }
      await page.getByRole("button", { name: "Stop commenting" }).click();
    }
    const pins = page.locator(".pin"), boxes = async () => Promise.all((await pins.all()).map(async (p) => (await p.boundingBox())!));
    await pins.nth(2).waitFor();
    if (width === 1200) {
      const [one, two, three] = await boxes();
      assert.ok(apart(one, { x: 349, y: 214, width: 2, height: 2 }), "the spot itself is in sight");
      assert.ok(apart(two, three), "two circles are both in sight");
      await previews.ask("s/a", "The orders page.", [{ path: "/a", on: "#chart", ask: "Is the chart clear?" }, { path: "/a", on: "h1", ask: "Is the title clear?" }]);
    }
    for (const [ask, on] of [["Is the chart clear?", "#chart"], ["Is the title clear?", "h1"]]) {
      await page.getByRole("heading", { name: ask }).waitFor();
      await page.waitForTimeout(500);
      const it = (await page.locator(on).boundingBox())!;
      for (const [i, b] of (await boxes()).entries()) assert.ok(apart(b, it) || (await pins.nth(i).getAttribute("class"))!.includes("faint"), `circle ${i + 1} is on ${on} at ${width}`);
      if (width === 1200) assert.equal(await page.locator(".pin.faint").count(), 0, "there is room for all of them");
      if (on === "#chart") await page.getByRole("button", { name: "Skip" }).click();
    }
    if (width === 1200) {
      const card = page.getByRole("region", { name: "What to look at" }), was = (await card.boundingBox())!;
      await page.mouse.move(was.x + 200, was.y + 25);
      await page.mouse.down();
      await page.mouse.move(was.x + 500, was.y - 75, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(500);
      const now = (await card.boundingBox())!;
      assert.deepEqual([Math.round(now.x - was.x), Math.round(now.y - was.y)], [300, -100], "the question stays where it was dragged");
    }
    await page.getByRole("button", { name: "Hide numbers" }).click();
    assert.equal(await pins.first().isVisible(), false);
    await page.reload();
    await page.getByRole("button", { name: "Show numbers" }).click();
    await pins.first().waitFor();
    assert.deepEqual(errors, []);
  }
});
