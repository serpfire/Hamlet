// The first screen asks one thing at a time and tells the rest in a line each, in a real browser: nothing that was written is lost
// by folding, trouble stands outside what is folded, and all that the screen can do is still on it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { planLine, stages } from "../ui/standing.js";
import { chrome } from "./chrome.ts";

test("the plans in one line say what is left and what has to be done", () => {
  const plan = (more: object = {}) => ({ active: true, signedIn: true, until: null, levels: [{ name: "Current session", used: 38 }, { name: "Week (all models)", used: 62 }, { name: "Week (Fable)", used: 99 }], ...more });
  assert.equal(planLine([plan(), plan({ active: false, levels: [{ name: "Week", used: 97 }] })]), "38% left", "only what is in use counts, and Fable's own limit does not");
  assert.equal(planLine([plan({ active: false }), plan({ active: false, signedIn: false })]), "none in use, 1 to sign in to");
  assert.equal(planLine([plan({ levels: [] })]), "", "levels that are not read yet are no number");
  assert.equal(planLine([plan({ until: new Date(Date.now() + 86_400_000).toISOString() })]), "38% left, a sign-in ends soon");
});

test("each thing under way is in one stage of the queue, and what waits for the owner only there", () => {
  const task = (id: string, state: string, car: string | null = null) => ({ id, swarm: id.split("/")[0]!, title: id, state, car, reviewing: 0 });
  const tasks = [task("s/need", "waiting"), task("s/look", "running"), task("s/run", "running"), task("s/stuck", "failed"), task("s/check", "checking"), task("s/ready", "open"), task("s/after", "open"), task("s/leg", "done", "queued"), task("s/held", "done", "held"), task("s/back", "running", "ejected"), task("s/live", "done", "landed"), task("s/gone", "dropped"), task("p/one", "open"), task("q/began", "done"), task("q/two", "open")];
  const swarm = (id: string, state: string) => ({ id, goal: id, state, hidden: null });
  const got = stages({ tasks, swarms: [swarm("s", "running"), swarm("p", "paused"), swarm("q", "paused")], deps: [], batches: [], needs: [{ id: "n", task: "s/need" }], next: [{ task: "s/ready", early: false }], cars: tasks.filter((t) => t.car && t.car !== "landed").map((t) => ({ task: t.id, title: t.title, state: t.car })), when: { legs: [{ batch: null, tasks: ["s/leg"] }], waiting: [] } }, [{ task: "s/look" }]);
  const ids = (list: readonly { id: string }[]) => list.map((t) => t.id);
  assert.deepEqual([got.yours.needs.length, got.yours.screens.map((x: { task: string }) => x.task)], [1, ["s/look"]]);
  assert.deepEqual([got.next.map((n: { task: string }) => n.task), ids(got.after), ids(got.build), ids(got.test)], [["s/ready"], ["s/after"], ["s/run", "s/stuck", "s/back"], ["s/check"]]);
  assert.deepEqual([got.land.map((l: { tasks: string[] }) => l.tasks), got.held.map((c: { task: string }) => c.task), got.landing], [[["s/leg"]], ["s/held"], 2]);
});

test("one question is open at a time, and what is folded keeps its words, its trouble and its actions", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "today-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo");
  git(join(dir, "repo"), "commit", "--quiet", "--allow-empty", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  const file = join(dir, "harness.json");
  writeFileSync(file, JSON.stringify({ name: "t", repo: "repo", work: "work", guide: false, rules: { slots: 2, providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const service = await start(file, { workers: { claude: { run: async () => ({ ok: true, tokens: 1, turns: 1, text: "ok" }), steer: async () => false } } as never });
  const browser = await chrome(t, async () => (await service.stop(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(8000);

  const need = (id: string, title: string) => ({ id, title, why: `Why ${id}`, task: `s/${id}`, seen: true, more: `More ${id}`, otherwise: "It waits.", choices: [{ label: `Yes ${id}`, does: "It goes on.", recommended: true, tool: "answer", args: { decision: id, answer: "yes" } }, { label: `Hint ${id}`, does: "With your words.", tool: "retry_task", args: { task: `s/${id}` }, needs: "advice" }] });
  const task = (key: string, state: string) => ({ id: `s/${key}`, swarm: "s", key, title: `Task ${key}`, state, car: null, provider: "claude", turns: 1, attempt: 1, said: `Says ${key}`, reviewing: 0 });
  const plan = { provider: "claude", name: "main", email: "a@example.com", active: true, signedIn: true, until: null, note: null, levels: [{ name: "Week", used: 30 }] };
  let has: { needs: object[] } & Record<string, unknown> = { needs: [need("a", "First question?"), need("b", "Second question?")], tasks: [task("a", "waiting"), task("b", "failed"), task("c", "running"), task("e", "open"), task("f", "open"), task("g", "open"), task("h", "running"), { ...task("z", "open"), id: "p/z", swarm: "p" }], swarms: [{ id: "s", goal: "A goal", state: "running", hidden: null }, { id: "p", goal: "A plan", state: "paused", hidden: null }], next: [{ task: "s/f", early: false }, { task: "s/e", early: false }], early: true, focus: null, plans: [plan],
    screens: [{ task: "s/c", title: "Task c", state: "running", settled: false, waits: true, tour: { about: "About c", items: [{ ask: "One column?" }] } }], resting: { codex: "used up" }, crowded: "busy", paused: "by hand", frozen: null };
  service.engine.createSwarm("p", "A plan", [{ key: "z", title: "Task z", brief: "b", deps: [], files: ["z"], checks: ["true"] }], true);
  const done: { tool: string; args: object }[] = [];
  await page.route("**/api/state", async (r) => { const real = await (await r.fetch()).json(); await r.fulfill({ json: { ...real, ...has, needs: [...has.needs, ...real.needs.filter((n: { id: string }) => n.id === "plan:p")] } }); });
  await page.route("**/api/do", async (r) => { const sent = r.request().postDataJSON(); done.push({ tool: sent.tool, args: sent.args }); if (sent.tool === "answer") has = { ...has, needs: [need("b", "Second question?"), need("c", "Third question?")] }; await r.fulfill({ json: {} }); });
  const said: string[] = [];
  await page.route("**/api/chat", async (r) => { if (r.request().method() === "POST") (said.push(r.request().postDataJSON().text), await r.fulfill({ json: {} })); else await r.continue(); });
  await page.goto(service.url);

  // The first is open. Opening another folds it, and what was written in it is there when it opens again.
  const card = (title: string) => page.locator(".card.need", { hasText: title }), open = () => page.locator(".card.need:has(> details[open]) h2").allInnerTexts();
  const box = (title: string) => card(title).getByRole("textbox"), fold = (title: string) => card(title).locator("summary").first();
  await card("First question?").waitFor();
  assert.deepEqual(await open(), ["First question?"]);
  assert.equal(await card("Second question?").getByRole("link", { name: "Open the screen: Second question?" }).isVisible(), true, "the eye stands on a folded card too");
  // The box has its buttons once it is used, and they stay.
  const attach = card("First question?").getByRole("button", { name: "Attach" });
  assert.equal(await card("First question?").getByRole("toolbar", { name: "Formatting" }).isVisible(), false);
  assert.equal(await attach.isVisible(), false);
  await box("First question?").fill("Half a thought");
  await attach.waitFor();
  // The formatting buttons come and go with that row, and stand on one line in a card of a narrow window too.
  const format = card("First question?").getByRole("toolbar", { name: "Formatting" });
  await format.waitFor();
  await page.setViewportSize({ width: 1200, height: 900 });
  const tops = await format.getByRole("button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  assert.deepEqual([tops.length, new Set(tops).size], [7, 1]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await fold("Second question?").click();
  await page.waitForFunction(() => document.querySelectorAll(".card.need > details[open]").length === 1);
  assert.deepEqual(await open(), ["Second question?"]);
  await fold("First question?").click();
  await box("First question?").waitFor();
  assert.equal((await box("First question?").innerText()).trim(), "Half a thought");

  // Technical details inside a card are theirs alone: opening and shutting them leaves the card as it is.
  const more = card("First question?").getByText("Technical details");
  await more.click(), await card("First question?").getByText("More a").waitFor(), await more.click();
  assert.deepEqual(await open(), ["First question?"]);

  // A choice that needs words takes them in the box, and answering opens what is next.
  await fold("Second question?").click();
  await card("Second question?").getByRole("button", { name: "Hint b" }).click();
  await box("Second question?").fill("Use the other one");
  await card("Second question?").locator(".composer").getByRole("button", { name: "Hint b" }).click();
  await fold("First question?").click();
  await card("First question?").getByRole("button", { name: "Yes a" }).click();
  await card("Third question?").waitFor();
  await page.waitForFunction(() => document.querySelector(".card.need > details[open] h2")?.textContent === "Second question?");
  assert.deepEqual(done, [{ tool: "retry_task", args: { task: "s/b", advice: "Use the other one" } }, { tool: "answer", args: { decision: "a", answer: "yes" } }]);

  // One that the owner folded stays folded when something new comes in.
  await fold("Second question?").click();
  await page.waitForFunction(() => document.querySelectorAll(".card.need > details[open]").length === 0);
  has = { ...has, needs: [need("b", "Second question?"), need("d", "Fourth question?")] };
  service.engine.store.tx(() => service.engine.store.event("chat.note", "orchestrator", { text: "x", head: "y", rows: [] }));
  await card("Fourth question?").waitFor();
  assert.deepEqual(await open(), []);

  // The queue opens on what lands, and the plans stand open. What is wrong stands outside what folds.
  const system = page.locator(".well.system"), line = (name: string) => system.locator("summary", { hasText: name }), stage = (name: string) => system.locator(".stages button", { hasText: name });
  for (const words of ["New tasks wait: busy.", "Paused: by hand", "Codex: used up."]) assert.equal(await system.getByText(words).isVisible(), true, words);
  assert.equal(await stage("Landing").getAttribute("aria-pressed"), "true");
  assert.equal(await system.getByText("Nothing is waiting to land.").isVisible(), true);
  assert.equal(await system.getByRole("button", { name: "Stop" }).isVisible(), true);
  assert.match(await line("Plans").innerText(), /70% left/);
  assert.deepEqual(await system.locator(".stages strong").allInnerTexts(), ["4", "3", "2", "0", "0"]);
  // What waits for the owner leads to its card.
  await stage("Waits for you").click();
  await system.locator("li", { hasText: "Fourth question?" }).getByRole("button", { name: "Show it" }).click();
  await page.waitForFunction(() => document.querySelector(".card.need > details[open] h2")?.textContent === "Fourth question?");
  // A plan that waits for its start is a card like the others, counted with them, and can be read before it is started.
  assert.equal(await page.locator(".well.today h1").innerText(), "3 things need you");
  const reading = card("Start the plan “A plan”?");
  await fold("Start the plan").click();
  await reading.getByRole("button", { name: "Start it" }).click();
  await reading.getByRole("button", { name: "Read the plan" }).click();
  await page.waitForURL(/#work\/swarms\/p$/), await page.getByRole("button", { name: "Start it" }).waitFor();
  await page.goto(service.url), await card("Fourth question?").waitFor();
  // Up next keeps the order Hamlet gives, and only one that is not first can be moved up.
  await stage("Up next").click();
  assert.deepEqual(await system.locator("ol.lines > li a").allInnerTexts(), ["1. Task f", "2. Task e"]);
  await system.getByRole("button", { name: "Move up front" }).click();
  await system.getByText("1 wait for other work first").click(), await system.getByRole("link", { name: "Task g" }).waitFor();
  await stage("Being built").click(), await system.getByText("Says h").waitFor();
  await line("More").click(), await line("Goals").click();
  for (const [name, to] of [["All swarms", "#work/swarms"], [/sessions?, /, "#work/room"], ["Read in full", "#settings/logins"]] as const) assert.equal(await system.getByRole("link", { name }).getAttribute("href"), to);

  // The chat begins in three ways. Scoped work asks for the plan, and what starts a talk about the queue changes nothing.
  const chat = page.locator(".well.chat");
  await chat.getByRole("button", { name: "Scope new work" }).click();
  await chat.getByRole("textbox").fill("Comments on a report");
  await chat.getByRole("button", { name: "Scope it" }).click();
  await chat.getByRole("button", { name: "Send", exact: true }).waitFor();
  await chat.getByRole("button", { name: "Research" }).click();
  await chat.getByRole("button", { name: "What should come next?" }).click();
  await chat.getByRole("button", { name: "Move the queue" }).click();
  while (said.length < 3) await new Promise((r) => setTimeout(r, 20));
  assert.match(said[0]!, /show me the plan first[^]*Comments on a report$/);
  assert.match(said[1]!, /^What should come next\?[^]*Start nothing\.$/);
  assert.match(said[2]!, /^What slows the queue down[^]*Change nothing before I answer\.$/);

  // What was opened stays open on this device.
  await page.reload();
  await system.getByText("All swarms").waitFor();

  // A screen's questions, its box and Dismiss are a press away.
  const screen = page.locator(".card.screen");
  assert.equal(await screen.getByRole("link", { name: "See it and answer" }).getAttribute("href"), "/preview/s/c");
  await screen.locator("summary").click();
  await screen.getByText("One column?").waitFor();
  await screen.getByRole("button", { name: "Dismiss" }).click();
  await page.getByRole("button", { name: "I am going to bed" }).click();
  await page.waitForFunction(() => document.querySelector(".toast")?.textContent?.includes("I am going to bed"));
  // Asleep is said where the owner looks first, with the way back.
  has = { ...has, asleep: true };
  await page.reload();
  await page.locator(".well.today").getByRole("button", { name: "I am up" }).waitFor();
  assert.deepEqual(done.slice(2), [{ tool: "resume_swarm", args: { swarm: "p" } }, { tool: "go_ahead", args: { task: "s/e", why: "owner asked: Move up front, pressed on the Today page" } }, { tool: "dismiss_screen", args: { task: "s/c" } }, { tool: "owner_rests", args: { state: "asleep" } }]);
});
