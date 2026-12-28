import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, Refused, RULES } from "../src/engine.ts";
import { claudeLevels, codexLevels, keepSession, Plans, sessionOf } from "../src/plans.ts";
import { ANTHROPIC } from "../src/keys.ts";
import { Store } from "../src/store.ts";

const ROOM = { widthEnv: "SLOTS", testWidth: 8 } as never;
const make = (apiKeys: string[] = [], key: () => string | null = () => null) => {
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  return { engine, plans: new Plans(engine, { room: ROOM, rules: RULES, apiKeys }, key) };
};

test("Claude's usage page is read by its own lines, and nothing is guessed", () => {
  assert.deepEqual(claudeLevels("Current session: 41% used \u00b7 resets Dec 21 at 9pm\nCurrent week (all models): 11% used \u00b7 day 2 of 7 \u00b7 resets Dec 27\nSomething new: 4"), [
    { name: "Session", used: 41, resets: "Dec 21 at 9pm" }, { name: "Week (all models)", used: 11, resets: "Dec 27" }]);
  assert.deepEqual(claudeLevels("a new layout"), []);
});

test("Codex's windows are named by their length", () => {
  const levels = codexLevels({ rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 0 }, secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: 86400 } } });
  assert.deepEqual(levels, [{ name: "Current 5 hours", used: 30, resets: "" }, { name: "Current week", used: 5, resets: "1970-01-02T00:00:00.000Z" }]);
});

test("without a key each command keeps its own sign-in, and no key reaches it", () => {
  const was = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "from-the-shell";
  try {
    const { plans } = make([], () => "from-the-keychain");
    for (const p of ["claude", "codex"]) assert.equal(plans.envNow(p).ANTHROPIC_API_KEY, undefined);
    assert.equal(plans.envNow("claude").SLOTS, "4");
  } finally {
    if (was === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = was;
  }
});

test("with a key, Claude alone gets it and keeps it from the commands an agent runs", () => {
  const { plans } = make(["claude"], () => "k");
  const env = plans.envNow("claude");
  assert.deepEqual([env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB], ["k", process.platform === "linux" ? undefined : "1"]);
  assert.equal(plans.envNow("codex").ANTHROPIC_API_KEY, undefined);
  assert.equal(JSON.stringify(plans.list()).includes('"k"'), false, "the key is never shown");
});

test("a missing key stops Claude and says what to run, and never falls back on the plan", async () => {
  let key: string | null = null;
  const { engine, plans } = make(["claude"], () => key);
  assert.throws(() => plans.envNow("claude"), new RegExp(ANTHROPIC));
  await (plans as unknown as { read(p: string): Promise<void> }).read("claude");
  assert.match(engine.resting().get("claude")!, /no plan is in use/);
  assert.throws(() => plans.use("claude", "main"), process.platform === "darwin" ? /security add-generic-password/ : /node ".*keys\.ts" hamlet-anthropic-api-key/);
  key = "k";
  await (plans as unknown as { read(p: string): Promise<void> }).read("claude");
  plans.use("claude", "main");
  assert.equal(engine.resting().has("claude"), false);
});

test("there is one sign-in for each provider, and no way to go from one account to another", () => {
  const { engine, plans } = make();
  assert.deepEqual(plans.list().map((p) => [p.provider, p.name]).sort(), [["claude", "main"], ["codex", "main"]]);
  assert.throws(() => plans.use("claude", "second"), Refused);
  keepSession(engine.store, "claude", "s/a#1")("first");
  assert.equal(sessionOf(engine.store, "claude", "s/a#1"), "first");
});

test("stopping a provider puts its work down until it is started again", async () => {
  const { engine, plans } = make();
  engine.chatProvider = "claude";
  const stopped: string[] = [];
  engine.onStop = (key) => void stopped.push(key);
  engine.effect("chat:1", "chat", "orchestrator", { text: "hello" });
  assert.equal(engine.claim()!.key, "chat:1");
  plans.rest("claude");
  await Promise.resolve();
  assert.deepEqual([stopped, engine.claim()], [["chat:1"], undefined]);
  plans.use("claude", "main");
  assert.equal(engine.claim()!.key, "chat:1");
});
