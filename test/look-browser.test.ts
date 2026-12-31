import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Browser } from "playwright-core";
import { Engine, Refused, RULES } from "../src/engine.ts";
import { Looks } from "../src/look.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

test("a look after the browser closed gets a new one, and one it closed under is told so and not counted", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "look-browser-"));
  let during = (): unknown => {};
  const dev = createServer(async (q, s) => {
    if (q.url === "/") await during();
    s.writeHead(q.url === "/" ? 200 : 204, { "Content-Type": "text/html" }).end(q.url === "/" ? '<!doctype html><html lang="en"><title>t</title><body><h1>Orders</h1>' : undefined);
  });
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const { port } = dev.address() as AddressInfo, store = new Store(":memory:", () => 0);
  const repo = { project: { work: dir, preview: { sizes: ["800x600"], scheme: "light", most: 8, minText: 16 } }, snapshot: async () => "tree", drawn: async () => "screen", live: async () => [] };
  const looks = new Looks(new Engine(store, RULES), repo as unknown as Repo);
  t.after(async () => { try { await looks.close(); } finally { dev.close(), rmSync(dir, { recursive: true, force: true }); } });
  Object.assign(looks, { server: async () => ({ port }) });
  const look = () => looks.take("s/a", "s/a#1", [{ path: "/" }]), browser = () => (looks as unknown as { browser: Promise<Browser> }).browser;
  const count = (type: string): number => store.one("select count(*) n from events where type = ?", type)!.n;

  assert.deepEqual((await look())[0].blocks, []);
  const first = await browser();
  await look();
  assert.equal(await browser(), first, "one that is open is used again");
  await first.close();
  // Two at once share the new one.
  const [shots, missing] = await Promise.all([look(), looks.missing("s/a", [{ path: "/", on: "Orders" }])]);
  assert.deepEqual([shots[0].blocks, missing], [[], []]);
  assert.notEqual(await browser(), first);
  assert.deepEqual([count("browser.replaced"), count("look.taken")], [1, 3]);

  for (const work of [look, () => looks.missing("s/a", [{ path: "/", on: "Orders" }])]) {
    during = async () => (await browser()).close();
    await assert.rejects(work(), (e: Error) => e instanceof Refused && /browser that takes the pictures closed[\s\S]*not counted/.test(e.message));
    during = () => {};
  }
  assert.equal(count("look.taken"), 3);
  assert.deepEqual((await look())[0].blocks, []);
});

test("a project's access is told how often this task alone was let make a request", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "look-sent-")), access = join(dir, "access.mjs");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(access, `export const settings = () => ({});
export const open = async (context, base, log, sent) => { const before = sent("POST /ask"); log({ what: "POST /ask", why: null }); log({ what: "POST /ask", why: "no" }); log({ what: "POST /other", why: null }); return { origin: base, said: [String(before), String(sent("POST /ask"))] }; };`);
  const looks = new Looks(new Engine(new Store(":memory:", () => 0), RULES), { project: { preview: { access } } } as unknown as Repo);
  const window = (looks as unknown as { window: (...a: unknown[]) => Promise<{ said: string[] }> }).window.bind(looks);
  const said = async (task: string): Promise<string[]> => (await window({ newContext: async () => ({ close: async () => {} }) }, task, 1, {})).said;
  assert.deepEqual([await said("s/a"), await said("s/a"), await said("s/b")], [["0", "1"], ["1", "2"], ["0", "1"]]);
});
