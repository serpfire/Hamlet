// What a builder is told about screens, and when. The check at the end goes by the files that were changed, so a quick change, whose
// plan names no file, has to hear of it too.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { Looks } from "../src/look.ts";
import { keepSession } from "../src/plans.ts";
import { screenBrief } from "../src/screens.ts";
import { markUndrawn } from "../src/undrawn.ts";
import { LABELS, rig, STORE, TWICE, WHY, yes } from "./undrawn-rig.ts";

const SECTION = /This task changes a screen, so its look is part of the work/, LINE = /it changes a screen, whatever your brief says/;

async function builder(t: TestContext, files: readonly string[]) {
  const r = await rig(t, STORE, yes);
  r.store.run("update tasks set files = ?, state = 'running', attempt = 1 where id = 's/a'", JSON.stringify(files));
  r.store.run("insert into attempts (id, task, n, provider, state) values ('s/a#1', 's/a', 1, 'claude', 'running') on conflict do nothing");
  const brief = async (): Promise<string> => {
    await r.ports.turn({ key: "s/a#1:turn:1", attempt: "s/a#1", task: "s/a", swarm: "s", provider: "claude", turn: 1, first: true, resumed: false, title: "A", brief: "b", files, checks: ["true"], messages: [] }, new AbortController().signal);
    return r.asked.at(-1)!;
  };
  const looks = new Looks(r.engine, r.repo), agents = new AgentTools(r.engine, Buffer.from("k"), () => [], looks);
  looks.take = async () => [{ file: "1.png", png: Buffer.from("x"), blocks: [], problems: [] }] as any;
  const look = async (): Promise<string> => ((await agents.handle("s/a#1", { id: 1, method: "tools/call", params: { name: "look", arguments: { pages: [{ path: "/" }] } } })) as any).result.content.map((c: any) => c.text ?? "").join("\n");
  return { ...r, brief, look };
}

test("a quick change is told what makes it a screen, and its first look brings the rules for one, once a session", async (t) => {
  const r = await builder(t, ["**"]), brief = await r.brief(), session = keepSession(r.store, "claude", "s/a#1");
  assert.match(brief, LINE), assert.match(brief, /web\/\*\*/, "the same paths the check goes by");
  assert.doesNotMatch(brief, SECTION, "one that touches no page is spared the whole of it");
  session("one");
  assert.match(await r.look(), SECTION);
  assert.doesNotMatch(await r.look(), SECTION);
  session("two");
  assert.match(await r.look(), SECTION, "a fresh session that took over never read them");
});

test("a task whose plan names a screen has the rules in its brief alone, and one that names other files hears nothing of them", async (t) => {
  const screen = await builder(t, ["web/labels.js"]), brief = await screen.brief();
  assert.match(brief, SECTION), assert.doesNotMatch(brief, LINE);
  assert.doesNotMatch(await screen.look(), SECTION);
  assert.doesNotMatch(await (await builder(t, ["api/a.js"])).brief(), new RegExp(`${SECTION.source}|${LINE.source}`));
});

test("the line itself says to look before finishing, and what happens without it", async (t) => {
  assert.match(await (await builder(t, ["**"])).brief(), /open the page with the look tool before you finish[^]*work on a screen that was not looked at is sent back/);
});

test("the rules say of the number of looks what the check does", async (t) => {
  const r = await builder(t, ["web/labels.js"]), brief = await r.brief();
  assert.match(brief, /2 different versions of it or more/), assert.match(brief, /draws_nothing/);
  assert.match(await r.check(), TWICE, "a changed word in a script needs two");
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  assert.equal(await r.check(), "", "one is enough with the planner's mark and a reader's yes");

  const page = (script: string, words: string): string => `<script setup>\nconst a = ${script};\n</script>\n<template><p>${words}</p></template>\n`;
  const needsTwo = async (change: Record<string, string>): Promise<boolean> => TWICE.test(await (await rig(t, change, yes)).check());
  for (const [says, change, two] of [
    [/a component in which only the scripts changed/, { "web/Page.vue": page("2", "One") }, false],
    [/a component in which only the scripts changed/, { "web/Page.vue": page("1", "Two") }, true],
    [/a new component that no page loads yet/, { "web/Fresh.vue": page("1", "New") }, false],
    [/a new component that no page loads yet/, { "web/Fresh.vue": page("1", "New"), "web/other.js": `export const load = () => import("./Fresh.vue");\n` }, true],
    [/a plain script that only calculates/, { "web/labels.js": `${LABELS}export const half = (n) => n / 2;\n` }, false],
  ] as const) assert.match(brief, says), assert.equal(await needsTwo(change), two, JSON.stringify(change));
});

test("the rules name the size of a small change and the files behind a screen only where a project has them", async (t) => {
  const { repo, store } = await builder(t, ["web/labels.js"]), { project } = repo;
  const said = (small: object, behind: string[]): string => screenBrief(store, { ...project, small: { ...project.small, ...small }, preview: { ...project.preview!, behind } }, "s/a", ["web/labels.js"])!;
  assert.match(said({ lines: 40, files: 4 }, ["web/stores/**"]), /files under web\/stores\/\*\*[^]*at most 40 changed lines in 4 files/);
  assert.doesNotMatch(said({ lines: 0, files: 0 }, []), /files under|a small change/);
});
