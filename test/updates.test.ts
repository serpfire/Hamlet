import assert from "node:assert/strict";
import { test } from "node:test";
import type { Checks } from "../src/checks.ts";
import { Engine, RULES } from "../src/engine.ts";
import { needs } from "../src/needs.ts";
import type { Project } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";
import { answering, status, update, words } from "../src/updates.ts";

test("updates tell what changed, once and together, speak up now and then in a long stretch, and are silent when nothing runs", () => {
  let now = 1_000_000;
  const store = new Store(":memory:", () => now), engine = new Engine(store, RULES);
  const queue = new Queue(engine, { project: { deploys: [], buildChecks: [], landChecks: [], batch: 6 } as unknown as Project } as unknown as Repo, {} as Checks);
  let seen = 0, last = now;
  const post = (): string | null => { const u = update(engine, queue, needs(engine, queue), seen, last); if (u) [seen, last] = [u.seen, now]; return u && words(u); };
  assert.equal(post(), null);
  assert.equal(status(engine, queue), "Idle: nothing is being worked on.");

  engine.createSwarm("s", "Links open fast", ["a", "b"].map((key) => ({ key, title: `Title ${key}`, brief: "b", deps: key === "b" ? ["a"] : [], files: [key], checks: ["true"] })));
  now += 5_000;
  assert.equal(post(), null, "it waits a moment for what comes with it");
  now += 20_000;
  assert.equal(post(), "0 of 2 built · nothing needs you\nStarted: Links open fast\nWorking on: Title a");
  assert.equal(post(), null, "and is not told twice");
  assert.equal(status(engine, queue), "Working normally: 1 being built.");

  now += 4 * 60_000;
  assert.equal(post(), null);
  now += 2 * 60_000;
  assert.equal(post(), "0 of 2 built · nothing needs you\nWorking on: Title a, being built, 6 min so far");

  const [turn] = store.all("select key from effects where kind = 'turn'");
  engine.claim();
  engine.turnEnded(turn.key, { outcome: "finished", summary: "built" });
  const check = engine.claim()!;
  engine.checked(check.key, { ok: true, failures: [] });
  store.run("insert into batches (id, cars, state) values (1, '[\"s/a\"]', 'checking')");
  store.event("batch.moved", "1", { state: "checking" });
  engine.askOwner({ about: "s/b", question: "Blue or green?", options: ["Blue", "Green"], recommended: "Blue", effects: ["It is blue", "It is green"], checked: "Looked at the screens around it.", part: "screen" });
  now += 60_000;
  assert.equal(post(), "1 of 2 built · 1 thing needs you\nNeeds you: Blue or green?\nBuilt: Title a\nWorking on: Title b\nLanding: 1 change being tested before landing, 1 min so far");

  engine.stop("s/b", "enough");
  store.run("update batches set state = 'done'");
  now += 60_000;
  assert.match(post()!, /\nFailed: Title b/);
  now += 60 * 60_000;
  assert.equal(post(), null, "nothing runs, so nothing is said");
});

test("while the owner waits for an answer the chat says since when, and what is being done about it", () => {
  let now = 1_000_000;
  const store = new Store(":memory:", () => now);
  const line = (key: string, by: string, state: string, began: number | null) => store.run("insert into effects (key, kind, ref, data, state, began) values (?, 'chat', 'orchestrator', ?, ?, ?)", key, JSON.stringify({ by, text: "x" }), state, began);
  const said = (text: string) => store.event("worker.said", "orchestrator", { text });
  assert.equal(answering(store), null);
  line("chat:1", "session", "started", now), said("words to a session");
  assert.equal(answering(store), null, "another's turn is not told");
  line("chat:2", "owner", "pending", null);
  assert.deepEqual(answering(store), { since: 0, turn: false, earlier: 0, steps: [] });
  store.run("update effects set state = 'done' where key = 'chat:1'");
  now += 5_000;
  store.run("update effects set state = 'started', began = ? where key = 'chat:2'", now);
  assert.deepEqual(answering(store), { since: now, turn: true, earlier: 0, steps: [] }, "nor what was said before");
  const used = (text: string) => store.event("worker.used", "orchestrator", { text });
  const began = now, seen = () => answering(store)!.steps.map(({ words, did }) => ({ words, did }));
  now += 1;
  used("Bash cat secret-looking-file | head"), used("Bash ls");
  assert.deepEqual(seen(), [{ words: "Reading your message and the code", did: ["Looked through the code, 2 times"] }], "no command is shown");
  said("**I've read** all four items.\n\nMore of it."), used("mcp__harness__create_swarm "), used("mcp__harness__lift_focus "), store.event("worker.said", "s/a", { text: "an agent" });
  assert.deepEqual(seen()[1], { words: "I've read all four items.", did: ["Started a swarm", "lift focus"] });
  for (const n of [3, 4, 5, 6]) said(`Step ${n}`);
  assert.deepEqual([answering(store)!.since, answering(store)!.earlier, seen().map((x) => x.words)], [began, 2, ["Step 3", "Step 4", "Step 5", "Step 6"]]);
  store.run("update effects set state = 'done' where key = 'chat:2'");
  assert.equal(answering(store), null);
});
