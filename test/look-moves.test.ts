import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { chrome } from "./chrome.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Looks } from "../src/look.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

test("a page that loads anew is searched again, and one that never stops is refused with the cause", async (t) => {
  const seen = new Map<string, number>(), html = (body: string): string => `<!doctype html><html lang="en"><title>t</title><body>${body}`;
  const dev = createServer((q, s) => {
    const n = (seen.get(q.url!) ?? 0) + 1;
    seen.set(q.url!, n);
    // The search runs in the page's own thread, so a page that is busy while it moves cuts it off.
    const again = "<script>onload = () => { location.reload(); }</script>";
    s.writeHead(200, { "Content-Type": "text/html" }).end(html(q.url === "/once" && n <= 3 ? `<p>Wait</p>${again}` : q.url === "/ever" ? `<p>Wait</p>${again}` : "<h1>Orders</h1>"));
  });
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(dev.address() as { port: number }).port}`, browser = await chrome(t, () => dev.close());
  const looks = new Looks(new Engine(new Store(":memory:", () => 0), RULES), { project: { preview: { sizes: ["800x600"] } } } as unknown as Repo);
  Object.assign(looks, { server: async () => ({ port: 0 }), open: async () => browser, window: async () => ({ context: await browser.newContext(), origin: base }) });
  const find = (path: string, on: string, wait = 1500) => looks.missing("s/a", [{ path, on }], wait);
  assert.deepEqual(await find("/once", "Orders", 10_000), []);
  assert.deepEqual(await find("/still", "Nowhere"), [0], "words that are not there are still told as that");
  const begun = Date.now();
  await find("/ever", "Orders").then((n) => assert.deepEqual(n, [0]), (e: Error) => assert.match(e.message, /\/ever kept loading anew for 2 seconds/));
  assert.ok(Date.now() - begun < 15_000);
  // The cut itself, which the browser gives only when the two meet.
  const context = await browser.newContext(), page = await context.newPage();
  let cuts = 2;
  const evaluate = page.evaluate.bind(page);
  Object.assign(page, { evaluate: (...a: Parameters<typeof evaluate>) => (cuts-- > 0 ? Promise.reject(new Error("page.evaluate: Execution context was destroyed, most likely because of a navigation")) : evaluate(...a)) });
  Object.assign(looks, { window: async () => ({ context: { newPage: async () => page, close: async () => {} }, origin: base }) });
  assert.deepEqual(await find("/still", "Orders", 5000), []);
  cuts = 1000;
  await assert.rejects(find("/still", "Orders"), /kept loading anew for 2 seconds, so nothing on it could be looked for/);
  Object.assign(page, { evaluate: () => Promise.reject(new Error("the browser is gone")) });
  await assert.rejects(find("/still", "Orders"), /the browser is gone/);
});
