import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { News, released, updateCommand } from "../src/news.ts";
import { Store } from "../src/store.ts";

const DAY = 86_400_000;
const LOG = `# What's new

## 0.12 · not released yet

**New**

- Not out.

## 0.10 · January 9, 2027

**Before you update**

- The setting \`a\` is now \`b\`. Rename it in
  \`harness.json\`.

**New**

- Ten. [How](docs/5-settings.md#a), [site](https://example.com).

## 0.9 · January 5, 2027

**Fixed**

- One.
- Two.
- Three.

## 0.3 · December 29, 2026

**New**

- Old.
`;
/** News of a copy that has 0.3, a clock to move, and what the public file says. */
function there(t: TestContext, mine: string | null = "# x\n\n## 0.4 · not released yet\n\n- a\n\n## 0.3 · December 29, 2026\n\n**New**\n\n- Old.\n") {
  const folder = mkdtempSync(join(tmpdir(), "news-")), at = { now: 10 * DAY, says: LOG as string | Error, asked: 0 };
  if (mine !== null) writeFileSync(join(folder, "CHANGELOG.md"), mine);
  const store = new Store(join(folder, "h.db"), () => at.now), make = () => News.of(store, (version) => `update to ${version}`, folder, async () => { at.asked += 1; if (at.says instanceof Error) throw at.says; return at.says; });
  t.after(() => (store.close(), rmSync(folder, { recursive: true })));
  return { at, store, make, news: make()! };
}

test("the card names the newest version that is out, everything since one's own, and first what has to be done", async (t) => {
  const { news } = there(t);
  assert.equal(news.card(), null);
  assert.equal(await news.look(), true);
  const card = news.card()!;
  assert.deepEqual([card.version, card.have, card.command, card.more], ["0.10", "0.3", "update to 0.10", 1]);
  assert.deepEqual(card.first, ["**0.10:** The setting `a` is now `b`. Rename it in `harness.json`."]);
  assert.deepEqual(card.fresh, ["Ten. [How](https://github.com/serpfire/Hamlet/blob/main/docs/5-settings.md#a), [site](https://example.com).", "One.", "Two."]);
  assert.deepEqual(released(LOG).map((p) => p.version), ["0.10", "0.9", "0.3"]);
});

test("it asks once a day, keeps what it read over a restart, and asks nothing while it is off", async (t) => {
  const { at, make, news } = there(t);
  await news.look(), await news.look();
  assert.equal(at.asked, 1);
  assert.equal(make()!.card()!.version, "0.10");
  at.now += DAY;
  assert.equal(await news.look(), false, "the same text is no change");
  assert.equal(at.asked, 2);
  news.switch(false, "owner");
  at.now += DAY;
  await news.look();
  assert.deepEqual([at.asked, news.card()], [2, null]);
  news.switch(true, "owner");
  await news.look();
  assert.deepEqual([at.asked, news.card()!.version], [3, "0.10"]);
});

test("a try that fails is said once, keeps what was known, and is made again before the day is over", async (t) => {
  const { at, news } = there(t), said = t.mock.method(console, "error", () => {});
  await news.look();
  for (const bad of [new Error("offline"), "<html>Sign in to this network</html>", `${LOG}${"](x".repeat(100_000)}`]) {
    at.now += DAY, at.says = bad;
    await news.look(), await news.look();
    assert.equal(news.card()!.version, "0.10");
    assert.ok(news.failed);
    at.says = LOG;
    await news.look();
    assert.equal(news.failed, null);
  }
  assert.equal(said.mock.callCount(), 3);
});

test("a command or a list under one point stays as it was written, and no point is lost to a group that stands twice or has no name", () => {
  const [part] = released("## 1.0 · January 9, 2027\n\n- Loose.\n\n**Before you update**\n\n- Run this\n  first:\n  ```sh\n  node a.ts\n  npm install\n  ```\n- Do:\n  - one\n  - two\n\n**New**\n\n- a\n\n**Before you update**\n\n- Last.\n");
  assert.deepEqual(part.groups, { "": ["Loose."], "Before you update": ["Run this\n  first:\n  ```sh\n  node a.ts\n  npm install\n  ```", "Do:\n  - one\n  - two", "Last."], New: ["a"] });
});

test("a clock that was ahead keeps no news away, and a read that is cut off by the end says nothing", async (t) => {
  const { at, news, store } = there(t), said = t.mock.method(console, "error", () => {});
  at.now = 400 * DAY;
  await news.look();
  at.now = 35 * DAY;
  await news.look();
  assert.equal(at.asked, 2);
  at.now += DAY;
  const last = news.look();
  news.stop();
  assert.equal(await last, false);
  assert.deepEqual([store.setting("news.read"), said.mock.callCount()], [String(35 * DAY), 0]);
});

test("a skipped version stays away until a newer one is out, and only the one that was shown can be skipped", async (t) => {
  const { at, news } = there(t);
  await news.look();
  assert.throws(() => news.skip("0.9", "owner"), /not the newest/);
  news.skip("0.10", "owner");
  assert.equal(news.card(), null);
  at.now += DAY, at.says = LOG.replace("0.12 · not released yet", "0.12 · January 20, 2027");
  await news.look();
  assert.equal(news.card()!.version, "0.12");
});

test("a copy that is up to date has no card, and one without a released version of its own has no news at all", async (t) => {
  const same = there(t, LOG);
  await same.news.look();
  assert.equal(same.news.card(), null);
  assert.equal(there(t, null).make(), null);
  assert.equal(there(t, "# x\n\n## 0.4 · not released yet\n").make(), null);
});

test("the command fits its folder, its settings and its port", () => {
  assert.equal(updateCommand("0.4", "/a/hamlet-run", "/a/shop/harness.json", 7340, ""), "cd /a/hamlet-run && git pull --no-rebase --no-edit https://github.com/serpfire/Hamlet.git v0.4 && PORT=7340 ./start.sh /a/shop/harness.json");
  assert.equal(updateCommand("0.4", "/a/it's here", "/a b/harness.json", 7341, "/h h"), "cd '/a/it'\\''s here' && git pull --no-rebase --no-edit https://github.com/serpfire/Hamlet.git v0.4 && HARNESS_HOME='/h h' PORT=7341 ./start.sh '/a b/harness.json'");
  assert.match(updateCommand("0.4", "/a", "/s.json", 7340, "rel/home"), new RegExp(`HARNESS_HOME=\\S*${process.cwd()}/rel/home `), "the command changes folder first");
});

test("text that is shaped badly is read without holding up the service", () => {
  const began = performance.now();
  for (const bad of ["](x".repeat(60_000), "\n".repeat(180_000), " \n".repeat(90_000), "**".repeat(90_000)]) released(`## 1.0 · January 9, 2027\n\n- a${bad}b\n`);
  assert.ok(performance.now() - began < 2000);
});
