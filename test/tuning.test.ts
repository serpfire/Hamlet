import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Checks } from "../src/checks.ts";
import { callTool, makeTools, toolList } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import { POWERS } from "../src/powers.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { changesSetting, type Change, Settings } from "../src/settings.ts";
import { Store } from "../src/store.ts";

const base = { ...RULES, slots: 3, providers: { claude: 3, codex: 1 }, helper: { models: [{ model: "opus", effort: "max" }], after: 2, perDay: 5, stopAt: 85, stopAtOpen: 60 } };
const project = { deploys: [], buildChecks: [], landChecks: [], batch: 6, allowChecks: [], early: [], rules: base } as unknown as Project;
const task = (key: string) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] });

function hamlet(at = ":memory:") {
  const store = new Store(at, () => 1), engine = new Engine(store, base), queue = new Queue(engine, { project } as unknown as Repo, {} as Checks);
  const tools = makeTools(engine, queue, project, {} as Plans, {} as Learning), settings = new Settings(engine, queue);
  const call = (name: string, args: object = {}, by: "owner" | "orchestrator" = "owner") => callTool(tools, name, args, by);
  return { store, engine, queue, settings, tools, call, running: () => store.all("select id from tasks where state = 'running' order by id").map((t) => t.id), agents: (value?: string) => call("set_setting", { setting: "agents", value }), page: () => settings.page(null) as any, undo: (n = 0) => call("undo_setting", { change: settings.history()[n].seq }) };
}
const short = (h: readonly Change[]) => h.map((c) => [c.label, c.was, c.now, c.by, c.undo]);
const HELPER = "A stronger model steps in when reviews keep failing";

test("more agents start at once, and fewer let those at work finish", () => {
  const h = hamlet();
  h.engine.createSwarm("s", "g", ["a", "b", "c", "d", "e"].map(task));
  assert.equal(h.running().length, 3);
  h.agents("4");
  assert.deepEqual([h.running().length, h.engine.rules.providers], [4, { claude: 4, codex: 1 }], "a provider that could take every place still can");
  h.agents("1");
  assert.equal(h.running().length, 4);
  h.engine.stop("s/a", "x");
  assert.equal(h.running().length, 3, "none takes the free place");
});

test("a value out of range is refused, and the usual one is no change of its own", () => {
  const h = hamlet();
  for (const [setting, value] of [["agents", "0"], ["agents", "31"], ["agents", "2.5"], ["agents", "-1"], ["agents", "x"], ["new-work", "maybe"], ["nothing", "1"]]) assert.throws(() => h.call("set_setting", { setting, value }), /whole number|on or off|setting is one of/, `${setting} ${value}`);
  h.agents("3");
  assert.deepEqual([h.store.setting("set.agents"), h.settings.history(), h.engine.rules === base], [null, [], true]);
  h.agents("2"), h.agents("3");
  assert.deepEqual([h.store.setting("set.agents"), h.page().agents], [null, { now: "3", usual: "3", most: 30 }]);
});

test("a stored value that cannot be used is passed over and shown, and Hamlet starts all the same", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tuning-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = hamlet(join(dir, "h.db"));
  before.store.set("set.agents", "lots"), before.store.set("set.new-work", "perhaps"), before.store.close();
  const h = hamlet(join(dir, "h.db"));
  h.engine.recover();
  h.engine.createSwarm("s", "g", [task("a")]);
  assert.deepEqual([h.engine.rules.slots, h.running(), h.page().ignored.map((i: any) => [i.key, i.value, i.usual])], [3, ["s/a"], [["new-work", "perhaps", "on"], ["agents", "lots", "3"]]]);
  h.agents();
  assert.equal(h.store.setting("set.agents"), null, "and it can be cleared");
  h.store.close();
});

test("each change is kept once with what it was, what it is and who, and undoing it is a change too", () => {
  const h = hamlet();
  h.agents("2");
  h.call("helper", { switch: "off" }, "orchestrator"), h.call("helper", { switch: "off" });
  assert.deepEqual(short(h.settings.history()), [[HELPER, "on", "off", "orchestrator", true], ["Agents at once", "3", "2", "owner", true]], "a switch that stood so already is no change");
  assert.equal(h.store.one("select count(*) n from events where type = 'setting.changed'")!.n, 1);
  h.undo(1), h.undo(1);
  assert.deepEqual(short(h.settings.history()).slice(0, 2), [[HELPER, "off", "on", "owner", true], ["Agents at once", "2", "3", "owner", true]]);
  assert.deepEqual([h.engine.rules.slots, h.page().switches[0].on], [3, true]);
  h.undo(1);
  assert.equal(h.engine.rules.slots, 2, "an undo can be undone");
});

test("a change that something came after is not undone, also when it stands at the same value again", () => {
  const h = hamlet(), first = () => h.settings.history().at(-1)!;
  h.agents("2"), h.agents("1");
  assert.equal(first().undo, false);
  assert.throws(() => h.call("undo_setting", { change: first().seq }), /changed again since/);
  assert.equal(h.engine.rules.slots, 1);
  assert.throws(() => h.call("undo_setting", { change: 999 }), /no such change/);
  h.agents("2");
  assert.equal(first().undo, false);
});

test("undo is not offered when harness.json says something else by now than what it would put back", () => {
  const h = hamlet();
  h.agents("2");
  assert.equal(new Settings(new Engine(h.store, { ...base, slots: 10 }), h.queue).history()[0].undo, false);
});

test("every switch on the page does what its own tool does, and can be undone", () => {
  const h = hamlet();
  assert.deepEqual(h.page().switches.map((s: any) => s.id), ["helper", "focus-first", "undrawn"]);
  for (const { id, tool, argument } of h.page().switches) {
    const on = () => h.page().switches.find((s: any) => s.id === id).on, seen = [on()];
    h.call(tool, { [argument]: "off" }), seen.push(on()), h.call(tool, { [argument]: "on" }), seen.push(on());
    assert.deepEqual([seen, h.settings.history()[0].undo, changesSetting(tool, { [argument]: "on" }), changesSetting(tool, {})], [[true, false, true], true, true, false], id);
    h.undo();
    assert.equal(on(), false, id);
  }
});

test("the orchestrator is not given the settings, and landing is left open to sessions", () => {
  const h = hamlet(), names = toolList(h.tools).map((x: any) => x.name);
  assert.equal(names.includes("set_setting") || names.includes("undo_setting"), false);
  assert.throws(() => h.call("set_setting", { setting: "agents", value: "1" }, "orchestrator"), /only [Tt]he owner/);
  assert.deepEqual([changesSetting("switch_power", {}), changesSetting("use_plan", {}), changesSetting("pause_queue", { why: "x" }), changesSetting("toString", {}), changesSetting(undefined, null)], [true, true, false, false, false]);
});

test("a power that was switched is told with the changes, and only its own switch puts it back", () => {
  const h = hamlet(), flip = (on: boolean) => (h.store.set("power.off.undo-live", on ? null : "owner"), h.store.event("power.switched", "undo-live", { was: on ? "off" : "on", now: on ? "on" : "off", by: "owner" }));
  flip(false);
  const [first] = h.settings.history();
  assert.deepEqual([first.label, first.was, first.now, first.power, first.undo], ["Undo a live change", "on", "off", "undo-live", true]);
  assert.throws(() => h.undo(), /switch_power/);
  assert.equal(h.store.setting("power.off.undo-live"), "owner");
  flip(true), h.store.event("power.switched", "of-later", { was: "on", now: "off", by: "owner" });
  assert.deepEqual(h.settings.history().map((c) => [c.now, c.undo]), [["on", true], ["off", false]], "one this version does not know is left out");
});

test("the page shows only the powers that the project has a use for", () => {
  const { settings } = hamlet();
  assert.deepEqual((settings.page(["shelve-items", "undo-live"]) as any).powers, [{ power: "undo-live", label: "Undo a live change", on: true }, { power: "shelve-items", label: "Close or put off tracker items on your answer", on: true }]);
  assert.equal((settings.page(Object.keys(POWERS)) as any).powers.length, Object.keys(POWERS).length, "each power there is has its name on the page");
});
