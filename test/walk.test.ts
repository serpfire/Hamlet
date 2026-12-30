// The first change that leads someone new through Hamlet, and the Guide page: each step follows from what Hamlet holds, and neither is
// there for a project that did not ask for it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readProject } from "../src/project.ts";
import { seenAt, stepOf } from "../ui/steps.js";
import { chrome } from "./chrome.ts";

const root = join(import.meta.dirname, ".."), claude = { provider: "claude", name: "main", active: true, signedIn: true, key: false, signIn: "claude auth login" };
const empty = { plans: [claude], chat: [], tasks: [], swarms: [], shipped: [], screens: [], needs: [], resting: {}, workPaused: false, crowded: null, paused: null, frozen: null };
const said = { from: "owner", text: "x" }, reply = { from: "harness", text: "y" }, update = { from: "harness", note: true, text: "z" }, first = { id: "b/page", swarm: "b", state: "running", car: null };
const screen = { task: first.id, state: "running", settled: false, tour: { items: [{ ask: "One column?" }] } };
const landed = { chat: [said, reply], tasks: [{ ...first, state: "done", car: "landed" }], swarms: [{ id: "b", state: "done" }], shipped: [{ task: "b/quick", swarm: "q" }, { task: first.id, swarm: "b" }] };
const more = { id: "c/order", swarm: "c", state: "open", car: null }, seen = { task: first.id, swarms: ["b"] };

test("each step follows from what Hamlet holds", () => {
  const open = { ...first, state: "open" }, both = (c: object, state: string) => ({ ...landed, tasks: [...landed.tasks, { ...more, ...c }], swarms: [{ id: "c", state }, ...landed.swarms] });
  const cases: [string, object, object | null, object][] = [
    ["nobody is signed in", { plans: [{ ...claude, active: false, signedIn: false }] }, null, { name: "sign-in", plan: "main", command: "claude auth login", key: false }],
    ["signed in, not started", { plans: [{ ...claude, active: false }] }, null, { name: "stopped", plan: "main" }],
    ["a second plan is in use", { plans: [{ ...claude, active: false, signedIn: false }, { ...claude, name: "two" }] }, null, { name: "ask", n: 1 }],
    ["the levels are not read yet", { plans: [{ ...claude, signedIn: null }] }, null, { name: "ask", n: 1 }],
    ["nothing was asked", {}, null, { name: "ask", n: 1 }],
    ["asked, not answered", { chat: [said, update] }, null, { name: "begins", n: 2 }],
    ["Hamlet takes a turn of its own", { chat: [said, reply], thinking: true }, null, { name: "ask", n: 1 }],
    ["asked at the limit of the plan", { chat: [said], resting: { claude: "used up" } }, null, { name: "limit", why: "used up", n: 2 }],
    ["a talk that became no work", { chat: [said, reply] }, null, { name: "ask", n: 1 }],
    ["all of it was dropped", { chat: [said, reply], tasks: [{ ...first, state: "dropped" }] }, null, { name: "ask", n: 1 }],
    ["not begun", { tasks: [open] }, null, { name: "begins", n: 2 }],
    ["not begun, and no room", { tasks: [open], crowded: "busy" }, null, { name: "crowded", n: 2 }],
    ["not begun, and new work is paused", { tasks: [open], workPaused: true }, null, { name: "paused", n: 2 }],
    ["being built while new work is paused", { tasks: [first], workPaused: true }, null, { name: "wait", n: 2 }],
    ["being built", { chat: [said, reply], tasks: [first] }, null, { name: "wait", n: 2 }],
    ["a screen with a question", { tasks: [first], screens: [screen] }, null, { name: "look", task: first.id, n: 2 }],
    ["its question was answered", { tasks: [first], screens: [{ ...screen, tour: { items: [{ ask: "x", answer: "y" }] } }] }, null, { name: "wait", n: 2 }],
    ["something to decide", { tasks: [first], needs: [{}] }, null, { name: "answer", n: 2 }],
    ["a plan was asked for first", { tasks: [open], swarms: [{ id: "b", state: "paused" }] }, null, { name: "plan", swarm: "b", n: 2 }],
    ["paused half way", { tasks: [{ ...first, id: "b/a", state: "done", car: "queued" }, open], swarms: [{ id: "b", state: "paused" }] }, null, { name: "held", swarm: "b", n: 2 }],
    ["in line to land", { tasks: [{ ...first, state: "done", car: "queued" }] }, null, { name: "landing", n: 2 }],
    ["landed, and not live yet", { tasks: [{ ...first, state: "done", car: "landed" }] }, null, { name: "landing", n: 2 }],
    ["asked while new work is paused and there is no room", { chat: [said], workPaused: true, crowded: "busy" }, null, { name: "begins", n: 2 }],
    ["it failed, and its card is not there yet", { tasks: [{ ...first, state: "failed" }], screens: [screen] }, null, { name: "trouble", n: 2 }],
    ["it failed, and it needs them", { tasks: [{ ...first, state: "failed" }], screens: [screen], needs: [{}] }, null, { name: "answer", n: 2 }],
    ["held back from landing", { tasks: [{ ...first, state: "done", car: "held" }] }, null, { name: "kept", n: 2 }],
    ["in line while landing is paused", { tasks: [{ ...first, state: "done", car: "queued" }], paused: "by hand" }, null, { name: "stands", n: 2 }],
    ["its batch goes on while landing is paused", { tasks: [{ ...first, state: "done", car: "batched" }], paused: "by hand" }, null, { name: "landing", n: 2 }],
    ["landed while deploys are frozen", { tasks: [{ ...first, state: "done", car: "landed" }], frozen: "by hand" }, null, { name: "frozen", n: 2 }],
    ["in line while deploys are frozen", { tasks: [{ ...first, state: "done", car: "queued" }], frozen: "by hand" }, null, { name: "landing", n: 2 }],
    ["sent back and not begun again, for want of room", { tasks: [{ ...open, car: "ejected" }], crowded: "busy" }, null, { name: "crowded", n: 2 }],
    ["the plan in use was signed out, another is there", { plans: [{ ...claude, signedIn: false }, { ...claude, name: "two", active: false }] }, null, { name: "stopped", plan: "two" }],
    ["landed", landed, null, { name: "landed", task: first.id, n: 3 }],
    ["undone again", { chat: [said, reply], tasks: [{ ...first, state: "done", car: "reverted" }] }, seen, { name: "ask", n: 1 }],
    ["another one landed after that", { ...landed, shipped: [{ task: "d/x", swarm: "d" }] }, seen, { name: "landed", task: "d/x", n: 3 }],
    ["landed and read", landed, seen, { name: "larger", n: 4 }],
    ["a quick change stood beside it", { ...landed, swarms: [{ id: "quick-1", state: "done" }, ...landed.swarms] }, { ...seen, swarms: ["b", "quick-1"] }, { name: "larger", n: 4 }],
    ["the rest of it is still built", { ...landed, tasks: [...landed.tasks, { ...first, id: "b/rest" }], needs: [{}] }, seen, { name: "answer", n: 3 }],
    ["the larger one was asked for", { ...landed, chat: [said, reply, said] }, seen, { name: "planning", n: 4 }],
    ["the larger one was asked for at the limit of the plan", { ...landed, chat: [said, reply, said], resting: { claude: "used up" } }, seen, { name: "limit", why: "used up", n: 4 }],
    ["a quick change came after it", { ...both({ state: "done", car: "landed", kind: "quick" }, "done"), shipped: [{ task: more.id, swarm: "c" }, ...landed.shipped] }, seen, { name: "larger", n: 4 }],
    ["its plan is there", both({}, "paused"), seen, { name: "plan", swarm: "c", n: 4 }],
    ["its plan was dropped", both({ state: "dropped" }, "paused"), seen, { name: "larger", n: 4 }],
    ["it was started", both({ state: "running" }, "running"), seen, { name: "done" }],
  ];
  for (const [what, has, at, step] of cases) assert.deepEqual(stepOf({ ...empty, ...has }, at), step, what);
  // Asked for before they looked at the first one, the larger change still counts as what they asked next.
  const early = { ...empty, ...both({}, "paused") };
  assert.deepEqual(seenAt(early, first.id), seen);
  assert.deepEqual(stepOf(early, seenAt(early, first.id)), { name: "plan", swarm: "c", n: 4 });
});

test("the setting takes its two words or nothing, is off when left out, and the practice site has it and waits for a look", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "guide-")), file = join(dir, "harness.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (more: object) => (writeFileSync(file, JSON.stringify({ name: "x", repo: "r", work: "w", ...more })), readProject(file).guide);
  assert.deepEqual([read({}), read({ guide: {} }), read({ guide: { first: "a" } })], [null, {}, { first: "a" }]);
  for (const guide of [true, [], "a", { first: "" }, { other: "a" }]) assert.throws(() => read({ guide }), /guide has first and then/);
  const practice = readProject(join(root, "demo/harness.json"));
  assert.deepEqual(Object.keys(practice.guide!), ["first", "then"]);
  assert.deepEqual([practice.small.lines, practice.small.files], [0, 0], "a small change lands without a look, so someone new would never get to answer");
});

test("someone new is led from signing in to a larger change, can skip it and take it up again, and nobody else sees it", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "walk-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json"), guide = { first: "Bake a page.", then: "Bake more." };
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", guide, rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(file, { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } as never });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(8000);
  // What Hamlet holds is its own answer with the parts a step goes by set here, so no plan is used and no agent runs.
  let has: object = {};
  let signs = false, reads = 1;
  const done: string[] = [];
  await page.route("**/api/state", async (r) => { const real = await (await r.fetch()).json(); await r.fulfill({ json: { ...real, ...empty, resting: {}, ...has } }); });
  await page.route("**/api/do", async (r) => {
    const { tool } = r.request().postDataJSON();
    done.push(tool);
    // As the real one: the sign-in is read after the answer was given, and a plan is not started on the reading before it.
    if (tool === "refresh_plans") setTimeout(() => (has = { plans: [{ ...claude, active: false, signedIn: signs, at: ++reads }] }), 900);
    if (tool === "use_plan" && !signs) return r.fulfill({ status: 400, json: { error: "not signed in" } });
    if (tool === "use_plan") has = {};
    await r.fulfill({ json: {} });
  });
  const walk = page.locator(".walk"), title = walk.locator("h2"), box = page.getByRole("textbox", { name: "Message Hamlet" });
  const show = async (next: object, words: string) => { has = next; await page.reload(); await title.filter({ hasText: words }).waitFor(); };

  has = { plans: [{ ...claude, active: false, signedIn: false, at: 1 }] };
  await page.goto(service.url);
  await title.filter({ hasText: "First, sign Claude in" }).waitFor();
  assert.deepEqual([await walk.locator("code").innerText(), await box.inputValue(), await page.getByRole("heading", { name: "Plans" }).count()], ["claude auth login", "", 0]);
  await walk.getByRole("button", { name: "I have signed in" }).click();
  await page.getByText("Claude is not signed in yet.").waitFor();
  signs = true;
  await walk.getByRole("button", { name: "I have signed in" }).click();
  await title.filter({ hasText: "Ask for a change" }).waitFor();
  assert.deepEqual([done, await box.inputValue()], [["refresh_plans", "refresh_plans", "use_plan"], guide.first]);

  // In a narrow window one part shows at a time, and it opens at the one that leads them.
  await page.setViewportSize({ width: 390, height: 800 }), await page.reload();
  assert.deepEqual([await title.isVisible().catch(() => false) || (await title.waitFor(), true), await page.locator(".parts [aria-current]").innerText()], [true, "Chat"]);
  await page.locator(".parts").getByRole("link", { name: "For you" }).click();
  await title.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1440, height: 900 }), await title.waitFor();

  // The card says what is so: with words of their own in the box, or none, it no longer says that the words are there.
  await box.fill("Mine");
  await walk.getByText("Write what you want changed").waitFor();
  await box.fill("");
  await walk.getByRole("button", { name: "Put an example in the box" }).click();
  assert.deepEqual([await box.inputValue(), await box.evaluate((e) => e === document.activeElement)], [guide.first, true]);

  // Asking for the plan first keeps what stands in the box.
  await page.locator(".top nav").getByRole("link", { name: "Guide" }).click();
  await page.getByRole("button", { name: "Read the plan before anything is built" }).click();
  await box.waitFor();
  assert.equal(await box.inputValue(), `Show me the plan first. ${guide.first}`);

  await show({ tasks: [{ ...first, title: "A page" }], screens: [{ ...screen, title: "A page", tour: { about: "", ...screen.tour } }] }, "Look at it while it is built");
  assert.equal(await walk.getByRole("link", { name: "See it and answer" }).getAttribute("href"), `/preview/${first.id}`);

  await show({ ...landed, tasks: [], shipped: landed.shipped.map((x) => ({ ...x, title: "A page", at: Date.now(), batch: 1 })) }, "It is on your main branch");
  await walk.getByRole("button", { name: "What changed" }).click();
  await page.locator("dialog[open]").first().waitFor();
  await page.reload();
  await title.filter({ hasText: "Now something larger" }).waitFor();
  assert.equal(await box.inputValue(), guide.then);

  // Skipped in one tab, it goes from the other too.
  const other = await page.context().newPage();
  await other.route("**/api/state", async (r) => { const real = await (await r.fetch()).json(); await r.fulfill({ json: { ...real, ...empty, ...has } }); });
  await other.goto(service.url), await other.locator(".walk").waitFor();

  // Skipped, it stays away, and the Guide page takes it up again.
  await walk.getByRole("button", { name: "Skip the walkthrough" }).click();
  await other.locator(".walk").waitFor({ state: "detached" }), await other.close();
  await page.reload();
  await box.waitFor();
  assert.equal(await walk.count(), 0);
  await page.locator(".top nav").getByRole("link", { name: "Guide" }).click();
  await page.getByRole("button", { name: "Carry on" }).waitFor();
  has = {};
  await page.reload();
  await page.getByRole("button", { name: "Start" }).click();
  await title.filter({ hasText: "Ask for a change" }).waitFor();
  await page.locator(".top nav").getByRole("link", { name: "Guide" }).click();
  await page.getByRole("button", { name: "Find anything" }).click();
  await page.getByLabel("Search everything").waitFor();

  // A project of one's own has the page alone, and one that did not ask has neither.
  has = { guide: {} };
  await page.goto(`${new URL(service.url).origin}/#guide`), await page.reload();
  await page.getByRole("heading", { name: "What Hamlet can do" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Your first change" }).count(), 0);
  has = { guide: null };
  await page.goto(`${new URL(service.url).origin}/#guide`), await page.reload();
  await box.waitFor();
  assert.deepEqual([await walk.count(), await page.locator(".top nav").getByRole("link", { name: "Guide" }).count(), await box.inputValue()], [0, 0, ""]);
});
