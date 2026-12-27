import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { test, type TestContext } from "node:test";
import { chromium, type Page } from "playwright-core";
import { Engine, RULES } from "../src/engine.ts";
import type { Files } from "../src/files.ts";
import type { Looks } from "../src/look.ts";
import { Previews } from "../src/preview.ts";
import { Store } from "../src/store.ts";

/** A preview of `answer` in a real browser. `address` stands for the start of the dev server. */
async function opened(t: TestContext, answer: RequestListener, address: (port: number) => Promise<number> = async (p) => p) {
  const dev = createServer(answer);
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  engine.createSwarm("s", "g", ["a", "b"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  const looks = { address: () => address((dev.address() as { port: number }).port), front: async () => undefined } as unknown as Looks;
  const previews = new Previews(engine, looks, {} as Files, () => true, () => {}), browser = await chromium.launch({ channel: "chrome" });
  t.after(async () => (await browser.close(), await previews.close(), dev.closeAllConnections(), dev.close()));
  const page = await browser.newPage(), notes = () => engine.store.all("select type, data from events where type in ('preview.drew', 'preview.blank') order by seq").map((e) => ({ type: e.type, ...JSON.parse(e.data) }));
  return { page, notes, base: `http://127.0.0.1:${await previews.port("s/a")}` };
}
const html = (body: string): string => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const until = async (page: Page, so: () => boolean): Promise<void> => { for (let i = 0; i < 100 && !so(); i += 1) await page.waitForTimeout(100); };

test("a preview says it is loading while its server starts, opens by itself, and tells the harness how it opened", async (t) => {
  let up = (): void => {};
  const starting = new Promise<void>((r) => (up = r));
  const { page, notes, base } = await opened(t, (q, r) => {
    if (q.url === "/late.js") return void setTimeout(() => r.writeHead(200, { "Content-Type": "text/javascript" }).end("document.getElementById('app').innerHTML = '<h1>Orders</h1>'"), 1500);
    r.writeHead(200, { "Content-Type": "text/html" }).end(html('<div id="app"></div><script type="module" src="/late.js"></script>'));
  }, (port) => starting.then(() => port));
  await page.goto(`${base}/orders?x=1`);
  await page.getByText("Its server is starting.").waitFor();
  up();
  // The page itself has come and is still empty.
  await page.getByText(/Getting the page/).waitFor();
  await page.getByRole("heading", { name: "Loading the preview" }).waitFor();
  await page.getByRole("heading", { name: "Orders" }).waitFor();
  await page.locator("harness-loading").waitFor({ state: "detached" });
  await until(page, () => notes().length > 0);
  const [note] = notes();
  assert.deepEqual([note.type, note.path, note.errors, note.ms > 1000], ["preview.drew", "/orders?x=1", [], true]);
});

test("a preview whose server cannot start says why, and Try again opens it once it can", async (t) => {
  let broken = true;
  const { page, base } = await opened(t, (_, r) => void r.writeHead(200, { "Content-Type": "text/html" }).end(html("<h1>Orders</h1>")), async (port) => {
    if (broken) throw new Error('the dev server stopped: no such file "a<b>.js"');
    return port;
  });
  assert.equal((await page.goto(`${base}/`))!.status(), 502);
  await page.getByRole("heading", { name: "This preview could not open" }).waitFor();
  await page.getByText('The dev server stopped: no such file "a<b>.js"').waitFor();
  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("heading", { name: "Orders" }).waitFor();
});

test("a server that takes the page's request and never answers is told of too, and ends in words", async (t) => {
  const { page, base } = await opened(t, () => {});
  await page.clock.install();
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Loading the preview" }).waitFor();
  await page.clock.fastForward(125_000);
  await page.getByText("Its server has not answered for two minutes.").waitFor();
});

test("a page that comes up blank says what went wrong first, and goes away if the page still comes", async (t) => {
  const { page, notes, base } = await opened(t, (q, r) => {
    const body = q.url === "/silent" ? "" : q.url === "/missing" ? '<script type="module" src="/gone.js"></script>' : '<script>throw new Error("site is not defined")</script>';
    return void (q.url === "/gone.js" ? r.writeHead(404).end() : r.writeHead(200, { "Content-Type": "text/html" }).end(html(`<div id="app"></div>${body}`)));
  });
  const blank = page.getByRole("heading", { name: "This preview came up blank" });
  await page.goto(`${base}/throws`);
  await blank.waitFor();
  await page.getByText("Site is not defined").waitFor();
  assert.equal(await page.locator("harness-comments .bar").isVisible(), false, "nothing stands over what is said");
  await until(page, () => notes().length > 0);
  assert.deepEqual([notes()[0].type, notes()[0].ms, notes()[0].errors.length], ["preview.blank", null, 1]);
  await page.evaluate(() => void (document.getElementById("app")!.innerHTML = "<p>Here after all</p>"));
  await page.locator("harness-loading").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();

  await page.goto(`${base}/missing`);
  await blank.waitFor();
  await page.getByText("/gone.js").waitFor();

  await page.clock.install();
  await page.goto(`${base}/silent`);
  await page.getByRole("heading", { name: "Loading the preview" }).waitFor();
  await page.clock.runFor(21_000);
  await page.getByText(/then drew nothing\. It gave no error\./).waitFor();
  await page.getByRole("button", { name: "Show the page as it is" }).click();
  await blank.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();
});

test("a tab whose preview gave up its place says so, and does not show another screen under the old one's name", async (t) => {
  const { page, base } = await opened(t, (_, r) => void r.writeHead(200, { "Content-Type": "text/html" }).end(html("<h1>Orders</h1>")));
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();
  await page.evaluate(() => sessionStorage.setItem("harness-preview", "s/b"));
  await page.reload();
  await page.getByRole("heading", { name: "Another preview is here now" }).waitFor();
  await page.getByRole("button", { name: "Show the one that is here now" }).click();
  await page.locator("harness-loading").waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Orders" }).waitFor();
});
