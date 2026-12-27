// The Work page in a real browser, against a GitHub that takes its time: what the owner presses says at once, and in sight, what comes of it.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { chromium, type Page } from "playwright-core";

const ROOT = join(import.meta.dirname, ".."), LIBS = join(ROOT, "node_modules");
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><body><main id="app"></main><script type="module">
import { createApp, ref } from "/vue.js"; import { Work } from "/work.js"; import { ask } from "/parts.js";
const said = [], app = createApp({ components: { Work }, setup: () => ({ on: (window.on = ref(true)) }), template: '<Work v-if="on" />' });
app.provide("hub", { state: ref({}), title: (t) => t, say: (text) => said.push(text), read: (path) => ask(path).catch(() => null), tryTo: async (work) => { try { await work(); return true; } catch { return false; } } });
app.mount("#app");</script></body></html>`;

const item = (id: number, state: string) => ({ id: String(id), title: `Pull request about something ${id}`, body: "", url: `https://github.com/o/r/pull/${id}`, note: "by someone, 2 files", open: true, empty: false, bot: false, state, detail: "", commits: state === "landed" ? ["abcdef1234567890"] : [], at: 1, changed: false, tasks: [], taken: state !== "none" });

/** The page over a list of pull requests. A press stays open until it is let go, as GitHub does for some seconds. */
async function work(t: TestContext, width: number, answer: (number: string) => { ok: boolean; said: string } | Error = () => ({ ok: true, said: "" })) {
  let items = [...Array.from({ length: 12 }, (_, i) => item(300 + i, "none")), ...[21, 22, 23, 24].map((n) => item(n, "landed")), ...[401, 402].map((n) => ({ ...item(n, "none"), bot: true }))];
  const asked: string[][] = [], waits: (() => void)[] = [];
  let down = false;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://x"), json = (o: object, status = 200) => void response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(o));
    if (url.pathname === "/api/sources" && down) return json({ error: "asleep" }, 500);
    if (url.pathname === "/api/sources") return json(url.searchParams.has("last") ? { last: null } : [{ name: "pull", items, total: items.length, lacks: null, at: Date.now(), why: null }]);
    if (url.pathname === "/api/do") {
      let body = "";
      for await (const part of request) body += part;
      const { args: { numbers } } = JSON.parse(body) as { args: { numbers: string[] } };
      asked.push(numbers);
      await new Promise<void>((go) => waits.push(go));
      const got = numbers.map((n) => ({ number: n, came: answer(n) })), broke = got.find((g) => g.came instanceof Error);
      if (broke) return json({ error: (broke.came as Error).message }, 500);
      items = items.filter((i) => !got.some((g) => g.number === i.id && (g.came as { ok: boolean }).ok));
      return json({ result: got.map((g) => ({ number: g.number, ...(g.came as object) })) });
    }
    const lib = { "/vue.js": "vue/dist/vue.esm-browser.prod.js", "/marked.js": "marked/lib/marked.esm.js" }[url.pathname], file = lib ? join(LIBS, lib) : join(ROOT, "ui", url.pathname);
    if (!/\.(js|css)$/.test(url.pathname) || !existsSync(file)) return void response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
    response.writeHead(200, { "Content-Type": url.pathname.endsWith(".css") ? "text/css" : "text/javascript" }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ channel: "chrome" }), page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
  t.after(async () => (await browser.close(), waits.forEach((go) => go()), server.closeAllConnections(), server.close()));
  page.setDefaultTimeout(4000);
  // Before the page is there, or its own timers would not follow it.
  await page.clock.install();
  await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
  /** Lets the request that is open now end. */
  const next = async (): Promise<void> => {
    for (let i = 0; i < 100 && waits.length === 0; i += 1) await page.waitForTimeout(20);
    assert.ok(waits.length > 0, "nothing was asked of Hamlet");
    waits.shift()!();
  };
  return { page, asked, next, fail: () => (down = true), set: (id: string, state: string) => (items = items.map((i) => (i.id === id ? { ...i, state } : i))) };
}
const light = (rgb: string): number => { const [r, g, b] = rgb.match(/\d+/g)!.map((v) => Number(v) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string): number => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
/** Whether some of what is told can be seen without moving the page. */
async function inSight(page: Page, words: string | RegExp): Promise<void> {
  const told = page.getByRole("status").filter({ hasText: words });
  await told.waitFor();
  const box = (await told.boundingBox())!, height = page.viewportSize()!.height;
  assert.ok(box.y >= 0 && box.y + box.height <= height, `"${words}" is out of sight, at ${Math.round(box.y)} in a window of ${height}`);
}

for (const width of [1300, 390]) {
  test(`closing all on main says how far it is where it was pressed, at ${width} wide`, async (t) => {
    const { page, asked, next } = await work(t, width);
    await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
    await page.getByRole("button", { name: "Yes, close 4" }).click();
    await inSight(page, "Closing 1 of 4 on GitHub");
    await next();
    await inSight(page, "Closing 2 of 4 on GitHub");
    // The one that is closed is gone at once, and not only when all are.
    await page.getByRole("button", { name: "Already on main 3" }).waitFor();
    await page.getByText("This closes 4 pull requests").waitFor();
    // The mouse still rests on the button that was pressed, and what it says has to be read there.
    const [ink, paper] = await page.locator(".card button.main").evaluate(async (b) => (await Promise.all(b.getAnimations().map((a) => a.finished)), [getComputedStyle(b).color, getComputedStyle(b).backgroundColor]));
    assert.ok(contrast(ink, paper) >= 4.5, `${ink} on ${paper}`);
    for (let i = 0; i < 3; i += 1) await next();
    await inSight(page, "21, 22, 23 and 24 are closed on GitHub");
    assert.equal(await page.getByText("Pull request about something 21").count(), 0);
    assert.deepEqual(asked, [["21"], ["22"], ["23"], ["24"]]);
    await page.getByRole("button", { name: "Hide this" }).click();
    assert.equal(await page.getByText("are closed on GitHub").count(), 0);
  });
}

test("one that cannot be closed says why and stays, and the others go", async (t) => {
  const { page, next } = await work(t, 1300, (n) => (n === "22" ? { ok: false, said: "GitHub is down" } : { ok: true, said: "" }));
  await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
  await page.getByRole("button", { name: "Yes, close 4" }).click();
  for (let i = 0; i < 4; i += 1) await next();
  await inSight(page, "Not done. 22: GitHub is down");
  await inSight(page, "21, 23 and 24 are closed on GitHub");
  await page.getByRole("button", { name: "Close all 1 on GitHub" }).waitFor();
});

test("when Hamlet stops answering, no more are tried and it says which are left", async (t) => {
  const { page, asked, next } = await work(t, 1300, (n) => (n === "22" ? new Error("it broke") : { ok: true, said: "" }));
  await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
  await page.getByRole("button", { name: "Yes, close 4" }).click();
  await next();
  await next();
  await inSight(page, "Stopped at 22: it broke");
  await inSight(page, "Not tried: 23 and 24");
  assert.equal(asked.length, 2);
});

test("leaving the page and coming back shows the same press still going", async (t) => {
  const { page, next } = await work(t, 1300);
  await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
  await page.getByRole("button", { name: "Yes, close 4" }).click();
  await inSight(page, "Closing 1 of 4");
  await page.evaluate("window.on.value = false");
  await next();
  await page.evaluate("window.on.value = true");
  await page.getByRole("status").filter({ hasText: "Closing 2 of 4" }).waitFor();
  assert.ok(await page.getByRole("button", { name: /on GitHub$/ }).first().isDisabled());
  for (let i = 0; i < 3; i += 1) await next();
  await page.getByRole("status").filter({ hasText: "21, 22, 23 and 24 are closed" }).waitFor();
  await page.getByText("Pull request about something 21").waitFor({ state: "detached" });
});

test("one closed from far down the open list says so in sight", async (t) => {
  const { page, next } = await work(t, 390);
  await page.getByText("Show all 4").click();
  await page.getByRole("button", { name: "Close 24 on GitHub" }).click();
  await inSight(page, "Closing 1 of 1");
  await next();
  await inSight(page, "24 is closed on GitHub");
});

test("a link to a part of the page brings that part to the top and marks it", async (t) => {
  const { page } = await work(t, 1300);
  await page.getByRole("navigation", { name: "On this page" }).getByRole("button", { name: "Not started 12" }).click();
  const head = page.getByRole("heading", { name: "Not started" });
  await page.waitForFunction(() => { const y = [...document.querySelectorAll("h3")].find((h) => h.textContent === "Not started")!.getBoundingClientRect().top; return y > 60 && y < 160; });
  assert.ok(await head.evaluate((h) => h === document.activeElement));
  assert.equal(await page.locator('.on-page [aria-current="location"]').innerText(), "Not started 12");
});

test("another press while the card is open leaves its count alone, and one taken in moves at once, whatever the next read says", async (t) => {
  const { page, next, fail } = await work(t, 1300);
  await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
  fail();
  await page.getByRole("button", { name: "Take it through the queue" }).first().click();
  await inSight(page, "Taking in 1 of 1");
  await page.getByText("This closes 4 pull requests on GitHub").waitFor();
  await next();
  await inSight(page, "300 is taken in, and now under Being worked on");
  await page.getByRole("button", { name: "Being worked on 1" }).waitFor();
  await page.getByRole("button", { name: "Not started 11" }).waitFor();
});

test("a kind of button with a look of its own under the mouse keeps it", async (t) => {
  const { page } = await work(t, 1300);
  await page.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("afterbegin", '<button class="search">Search</button>'));
  const look = () => page.locator("button.search").evaluate(async (b) => (await Promise.all(b.getAnimations().map((a) => a.finished)), [getComputedStyle(b).color, getComputedStyle(b).backgroundColor]));
  await page.locator("button.search").hover();
  const [ink, paper] = await look();
  assert.ok(contrast(ink, paper) >= 4.5, `${ink} on ${paper}`);
});

test("only what was pressed is busy, another press waits its turn, and a slow one says why", async (t) => {
  const { page, asked, next } = await work(t, 1300);
  const row = (n: number) => page.getByRole("listitem").filter({ hasText: `Pull request about something ${n}` }).getByRole("button");
  await row(300).click();
  assert.deepEqual([await row(300).innerText(), await row(300).isDisabled(), await row(301).innerText(), await row(301).isDisabled()], ["Taking it in…", true, "Take it through the queue", false]);
  await row(301).click();
  assert.deepEqual([await row(301).innerText(), await row(301).isDisabled(), await row(302).isDisabled()], ["Waiting its turn", true, false]);
  await inSight(page, "Taking in 1 of 2");
  assert.equal(await page.getByText("No need to press again").count(), 0);
  await page.clock.fastForward(40_000);
  await inSight(page, "Each one copies the whole project");
  await inSight(page, "this one goes on and the others do not");
  await next();
  await inSight(page, "Taking in 2 of 2");
  assert.equal(await page.getByText("No need to press again").count(), 0);
  await next();
  await inSight(page, "300 and 301 are taken in");
  assert.deepEqual(asked, [["300"], ["301"]]);
});

test("a take that fails says why in sight, and its button can be pressed again", async (t) => {
  const { page, next } = await work(t, 390, () => ({ ok: false, said: "it no longer fits" }));
  const button = page.getByRole("listitem").filter({ hasText: "Pull request about something 300" }).getByRole("button");
  await button.click();
  await next();
  await inSight(page, "Not done. 300: it no longer fits");
  assert.deepEqual([await button.innerText(), await button.isDisabled()], ["Take it through the queue", false]);
});

test("one that fails while another waits says why at once, and is told of once when it is tried again", async (t) => {
  let tries = 0;
  const { page, next } = await work(t, 390, (n) => (n === "300" && (tries += 1) === 1 ? { ok: false, said: "the disk is full" } : { ok: true, said: "" }));
  const row = (n: number) => page.getByRole("listitem").filter({ hasText: `Pull request about something ${n}` }).getByRole("button");
  await row(300).click();
  await row(301).click();
  await next();
  await inSight(page, "Taking in 2 of 2");
  await inSight(page, "Not done. 300: the disk is full");
  await row(300).click();
  await page.getByText("the disk is full").waitFor({ state: "detached" });
  await next();
  await next();
  await inSight(page, "301 and 300 are taken in");
  assert.equal(await page.getByRole("status").getByText("300, 301 and 300").count(), 0);
});

test("the button that closes them all says how far it is when the first one fails, and is free once no close is left", async (t) => {
  const { page, next } = await work(t, 1300, (n) => (n === "21" ? { ok: false, said: "GitHub is down" } : { ok: true, said: "" }));
  await page.getByRole("button", { name: "Close all 4 on GitHub" }).click();
  await page.getByRole("button", { name: "Yes, close 4" }).click();
  await next();
  await inSight(page, "Closing 2 of 4 on GitHub");
  assert.equal(await page.locator(".card button.main").innerText(), "Closing 2 of 4 on GitHub…");
  await page.getByRole("button", { name: "Take it through the queue" }).first().click();
  for (let i = 0; i < 3; i += 1) await next();
  await inSight(page, "Taking in 1 of 1");
  assert.ok(await page.getByRole("button", { name: "Close all 1 on GitHub" }).isEnabled());
});

test("a package that is picked while another is taken in can be pressed, and the button says so", async (t) => {
  const { page, asked, next } = await work(t, 1300);
  await page.getByText("Show all 2").click();
  const button = page.getByRole("button", { name: /through the queue$|Taking them in|Pick some|Waiting its turn/ }).last(), pick = (n: number) => page.getByRole("checkbox", { name: `Pull request about something ${n}` });
  await pick(401).check();
  assert.equal(await button.innerText(), "Take 1 through the queue");
  await button.click();
  assert.deepEqual([await button.innerText(), await button.isDisabled()], ["Taking them in…", true]);
  await pick(402).check();
  assert.deepEqual([await button.innerText(), await button.isDisabled()], ["Take 1 through the queue", false]);
  await button.click();
  await next();
  await inSight(page, "Taking in 2 of 2");
  await next();
  await inSight(page, "401 and 402 are taken in");
  assert.deepEqual(asked, [["401"], ["402"]]);
});

test("one that failed is read again at once, also while others wait", async (t) => {
  const { page, next, set } = await work(t, 1300, () => ({ ok: false, said: "the disk is full" }));
  const row = (n: number) => page.getByRole("listitem").filter({ hasText: `Pull request about something ${n}` }).getByRole("button", { name: "Take it through the queue" });
  await row(300).click();
  await row(301).click();
  // A read in the middle of a take says that it is being taken in, so its row has no button.
  set("300", "planned");
  await page.getByRole("button", { name: "Read again" }).click();
  await page.getByRole("button", { name: "Being worked on 1" }).waitFor();
  set("300", "none");
  await next();
  await inSight(page, "Taking in 2 of 2");
  await row(300).waitFor();
});
