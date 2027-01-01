import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkerCall } from "../src/ports.ts";
import { ask } from "../src/requests.ts";

test("a builder's question reaches the orchestrator at once, and the answer reaches it in the same turn and stays out of the owner's chat", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "service-")));
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(dir, "home"));
  git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git");
  git(dir, "clone", "--quiet", "origin.git", "repo");
  writeFileSync(join(dir, "repo/x.txt"), "0");
  git(join(dir, "repo"), "add", "."), git(join(dir, "repo"), "commit", "--quiet", "-m", "x"), git(join(dir, "repo"), "push", "--quiet", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  mkdirSync(join(dir, "agents")), writeFileSync(join(dir, "agents/orchestrator.md"), "- Call every new thing after a river.\n"), writeFileSync(join(dir, "agents/builder.md"), "- Sing while you build.\n");
  const steered: string[] = [], lines: string[] = [], briefs: string[] = [], efforts: [string, string | undefined][] = [];
  let took: () => void = () => {}, held: Promise<void> | undefined;
  const answered = new Promise<void>((resolve) => (took = resolve)), done = { ok: true, tokens: 1, turns: 1 };
  const claude = {
    run: async (call: WorkerCall) => {
      if (call.mode === "orchestrate") return (lines.push(call.prompt), efforts.push([call.prompt, call.effort]), await held, { ...done, text: call.prompt.includes("[session] It is fixed.") ? "Noted.\n\n**For the owner:** It is fixed." : "Name it b." });
      briefs.push(call.prompt);
      service.engine.askLead("s/a", "What should it be called?");
      await answered;
      writeFileSync(join(call.cwd, "a.txt"), "b");
      return { ...done, text: "made" };
    },
    steer: async (_: string, text: string) => (steered.push(text), took(), true),
  };
  const service = await start(join(dir, "harness.json"), { workers: { claude } });
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const { store } = service.engine;
  service.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.txt"], checks: ["node --version"] }]);
  for (let i = 0; i < 400 && store.one("select state from cars")?.state !== "landed"; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(git(join(dir, "origin.git"), "show", "main:a.txt"), "b");
  assert.match(lines[0], /You are the orchestrator[\s\S]*question \d+ from the agent on s\/a\] What should it be called\?/);
  assert.match(lines[0], /This project adds the following\.[^\n]*\n- Call every new thing after a river\./);
  assert.match(briefs[0], /^You are one agent in a swarm\.[^]*\n- Sing while you build\.\n\n[^]*# Task s\/a: a/);
  assert.match(steered[0], /from orchestrator, answer\]\nName it b\./);
  assert.deepEqual([store.one("select turns from attempts")!.turns, store.one("select count(*) n from events where type = 'chat.reply'")!.n], [1, 0]);

  // What the harness tells the orchestrator is not a line of the owner's chat. Neither is a session's word, nor the answer to either, unless it is for the owner.
  store.event("task.failed", "s/a", { why: "a long report" });
  const door = new URL(service.url), cookie = `harness=${door.searchParams.get("key")}`;
  await fetch(`${door.origin}/api/chat`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify({ from: "session", text: "It is fixed." }) });
  for (let i = 0; i < 200 && store.one("select count(*) n from events where type = 'chat.reply'")!.n < 2; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.ok(lines.some((l) => /\[harness\] s\/a has failed[\s\S]*a long report/.test(l)) && lines.some((l) => l.includes("[session] It is fixed.")));
  const page = await (await fetch(`${door.origin}/api/chat?before=999999`, { headers: { cookie } })).json() as { lines: { from?: string; reply: boolean; note: boolean; text: string }[] };
  assert.deepEqual(page.lines.filter((l) => !l.note).map((l) => [l.reply, l.text]), [[true, "It is fixed."]]);

  // Only a line of the owner's own gets more thought. A session's, the harness's and an agent's go as before.
  await fetch(`${door.origin}/api/chat`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify({ text: "What is slow?" }) });
  for (let i = 0; i < 200 && !efforts.some(([l]) => l.includes("What is slow?")); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(efforts.length >= 4, true);
  for (const [said, effort] of efforts) assert.equal(effort, said.endsWith("What is slow?") ? "high" : undefined, said.slice(-80));

  // The slow lists give what they last said at once, and nothing before they were read.
  const work = async (query = ""): Promise<unknown> => (await fetch(`${door.origin}/api/sources${query}`, { headers: { cookie } })).json();
  assert.deepEqual([await work("?last"), await work(), await work("?last")], [{ last: null }, [], { last: [] }]);

  // A session writes down a change to Hamlet, and only the owner takes one back.
  const press = async (tool: string, args: object, from?: string): Promise<number> => (await fetch(`${door.origin}/api/do`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify({ from, tool, args }) })).status;
  assert.deepEqual([await press("record_change", { title: "Louder bells" }, "session"), await press("take_back_change", { change: "change-1", why: "too loud" }, "session"), await press("take_back_change", { change: "change-1", why: "too loud" })], [200, 400, 200]);
  const progress = await (await fetch(`${door.origin}/api/progress`, { headers: { cookie } })).json() as { changes: { result: { state: string } }[] }, one = await (await fetch(`${door.origin}/api/task?id=s/a`, { headers: { cookie } })).json() as { run: { end: string } };
  assert.deepEqual([progress.changes[0].result.state, one.run.end], ["undoing", "Live"]);

  // What the owner writes with a button is kept as the owner's, also when the act is refused. What a session writes there is not.
  const pressed = store.one("select max(seq) s from events")!.s;
  assert.equal(await press("hold_change", { task: "s/a", why: "a session's words" }, "session"), 400);
  assert.equal(await press("hold_change", { task: "s/a", why: "no, not live yet" }), 400);
  assert.deepEqual(store.all("select data from events where type = 'owner.wrote' and seq > ?", pressed).map((e) => JSON.parse(e.data)), [{ by: "owner", tool: "hold_change", words: "no, not live yet" }]);

  // The Agents screen has nothing in hand once the only change is live, and the sums still come.
  const agents = (await (await fetch(`${door.origin}/api/agents`, { headers: { cookie } })).json()) as { hands: unknown[]; room: { waiting: number }; day: { who: string }[] };
  assert.deepEqual([agents.hands, agents.room.waiting, agents.day.map((d) => d.who)], [[], 0, ["builders", "reviewers", "hamlet"]]);

  // A task is being reviewed only while a review of its newest attempt has not ended.
  const reviewing = async (): Promise<number> => ((await (await fetch(`${door.origin}/api/state`, { headers: { cookie } })).json()) as { tasks: { reviewing: number }[] }).tasks[0].reviewing;
  const mark = (state: string): number => store.run("insert into effects (key, kind, ref, data, state) values ('seen', 'review', (select id from attempts), '{}', ?) on conflict do update set state = excluded.state", state);
  const said = [await reviewing(), (mark("started"), await reviewing()), (mark("done"), await reviewing())];
  assert.deepEqual(said, [0, 1, 0]);

  // All tasks there ever were are in this answer, so of a finished one it holds no more than the lists show.
  const [over] = ((await (await fetch(`${door.origin}/api/state`, { headers: { cookie } })).json()) as { tasks: Record<string, unknown>[]; cars: unknown[] }).tasks;
  assert.deepEqual([over.state, over.car, over.said, "files" in over, "note" in over], ["done", "landed", null, false, false]);

  // Of the updates with no news only the newest shows, and it goes once there is news.
  const notes = async (): Promise<string[]> => ((await (await fetch(`${door.origin}/api/chat?before=999999`, { headers: { cookie } })).json()) as typeof page).lines.filter((l) => l.note).map((l) => l.text);
  const before = await notes();
  for (const text of ["still 1", "still 2"]) store.event("chat.note", "orchestrator", { text, quiet: true });
  assert.deepEqual(await notes(), [...before, "still 2"]);
  store.event("chat.note", "orchestrator", { text: "live" });
  assert.deepEqual(await notes(), [...before, "live"]);

  // The owner's line goes before what the harness said first, and is marked as read once the orchestrator has it, not before.
  let release: () => void = () => {};
  held = new Promise((resolve) => (release = resolve));
  const post = (body: object) => fetch(`${door.origin}/api/chat`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify(body) });
  const read = async () => ((await (await fetch(`${door.origin}/api/chat?before=999999`, { headers: { cookie } })).json()) as { lines: { text: string; read?: number | null }[] }).lines.find((l) => l.text === "Are you there?")?.read;
  const until = async (is: () => boolean) => { for (let i = 0; i < 200 && !is(); i += 1) await new Promise((r) => setTimeout(r, 50)); assert.ok(is()); };
  const from = lines.length;
  await post({ from: "session", text: "one" });
  await until(() => lines.length === from + 1);
  await post({ from: "session", text: "two" }), await post({ text: "Are you there?" });
  assert.equal(await read(), null);
  release();
  await until(() => lines.length === from + 3);
  assert.deepEqual(lines.slice(from).map((l) => l.split("\n").at(-1)), ["[session] one", "Are you there?", "[session] two"]);
  assert.ok((await read())! > 0);

  // An emoji of the orchestrator's stands on the line it answers. A thumbs up starts no turn and is told with the next line; a thumbs down is told at once.
  const act = async (args: object) => (await fetch(`${door.origin}/api/do`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify({ tool: "rate", args }) })).status;
  const page2 = async () => ((await (await fetch(`${door.origin}/api/chat?before=999999`, { headers: { cookie } })).json()) as { lines: { seq: number; text: string; emoji?: string[] }[] }).lines;
  await until(() => store.one("select 1 from effects where kind = 'chat' and state != 'done'") === undefined);
  const line = (await page2()).find((l) => l.text === "Are you there?")!.seq, turns = lines.length;
  assert.equal(await act({ thumb: "up", words: "Are you", line }), 200);
  assert.equal(await act({ thumb: "sideways", words: "x" }) === 200, false);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual([lines.length, (await page2()).find((l) => l.seq === line)!.emoji], [turns, ["👍"]]);
  assert.equal(await act({ thumb: "down", words: "Name it b.", task: "s/a" }), 200);
  await until(() => lines.length === turns + 1);
  assert.match(lines.at(-1)!, /thumbs up to: "Are you"\. It asks for nothing and is a yes to nothing\.\n\n> Name it b\.\n\n👎 \(about s\/a\)$/);
  await until(() => store.one("select 1 from effects where kind = 'chat' and state != 'done'") === undefined);
  await post({ text: "next" });
  await until(() => lines.length === turns + 2);
  assert.doesNotMatch(lines.at(-1)!, /thumbs up to/, "it is told once");

  // On a question of the orchestrator's own it is a yes, told at once and only once. The same words in the owner's line are not.
  await until(() => store.one("select 1 from effects where kind = 'chat' and state != 'done'") === undefined);
  const then = lines.length;
  store.event("chat.reply", "orchestrator", { text: "It is built.\n\n1. Start `the fix`, so it is safe?" });
  const at = store.one("select max(seq) seq from events where type = 'chat.reply'")!.seq;
  assert.equal(await act({ thumb: "up", words: "Start the fix, so it is safe", line: at }), 200);
  await until(() => lines.length === then + 1);
  assert.ok(lines.at(-1)!.endsWith("> Start the fix, so it is safe?\n\n👍"));
  assert.doesNotMatch(lines.at(-1)!, /thumbs up to/, "it is not told a second time as a note");
  assert.equal(await act({ thumb: "up", words: "It is built.", line: at }), 200);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(lines.length, then + 1, "a thumbs up on anything else starts no turn");

  // What the owner asks beside something on the Progress screen goes to the orchestrator with what that page shows, and its answer stands with it.
  const beside = async (on: string) => ((await (await fetch(`${door.origin}/api/chat?on=${on}`, { headers: { cookie } })).json()) as { lines: { text: string; reply: boolean }[] }).lines.map((l) => [l.reply, l.text]);
  const idea = service.engine.store.one("select id, title from improvements order by id desc limit 1")!, on = `ask-${idea.id}`;
  assert.equal((await post({ text: "Why?", on: "ask-999" })).status === 200, false);
  await post({ text: "Why?", on });
  await until(() => lines.length === then + 2);
  assert.match(lines.at(-1)!, /The page shows this of it[\s\S]*Why: [Tt]he owner wants this change to Hamlet undone: too loud[\s\S]*\n\n> #\d+ Take back: Louder bells\n\nWhy\?$/);
  await until(() => store.one("select 1 from effects where kind = 'chat' and state != 'done'") === undefined);
  assert.deepEqual([await beside(on), await beside("progress")], [[[false, `> #${idea.id} Take back: Louder bells\n\nWhy?`], [true, "Name it b."]], []]);
  // It goes on after the thing has left the page.
  store.run("update improvements set state = 'declined' where id = ?", idea.id);
  await post({ text: "And now?", on });
  await until(() => lines.length === then + 3);
  assert.match(lines.at(-1)!, /no longer on the page[\s\S]*> #\d+ Take back: Louder bells\n\nAnd now\?$/);

  // What the orchestrator asked the owner to do stands on the page until the owner answers its card. Another line leaves that to the orchestrator, which is reminded of it.
  const idle = () => until(() => store.one("select 1 from effects where kind = 'chat' and state != 'done'") === undefined);
  const asked = async () => ((await (await fetch(`${door.origin}/api/state`, { headers: { cookie } })).json()) as { needs: { request?: number }[] }).needs.flatMap((n) => n.request ?? []);
  await idle();
  const step = ask(store, { what: "Sign in to the host", how: "The deploy needs it: run `host login`." });
  assert.deepEqual([await asked(), (await page2()).at(-1)!.seq, (await page2()).at(-1)!.text], [[step], step, "**Sign in to the host**\n\nThe deploy needs it: run `host login`."]);
  await post({ text: "What is slow?" }), await idle();
  assert.match(lines.at(-1)!, /still stand on [Tt]he owner's page: \d+ “Sign in to the host”[^\n]*\n\nWhat is slow\?$/);
  await post({ from: "session", text: "I did it", request: step }), await idle();
  assert.deepEqual(await asked(), [step], "a session's word takes no card away");
  await post({ text: "> Sign in to the host\n\nDone.", request: step });
  assert.deepEqual(await asked(), []);
  await idle();
  assert.ok(lines.at(-1)!.endsWith("> Sign in to the host\n\nDone.") && !lines.at(-1)!.includes("still stand"));
  assert.ok(lines.at(-1)!.includes(`This answers your request ${step}, and its card is gone`), "or it would think that the card still stands");
});

test("a thumbs up is a yes only to the question it stands on", async () => {
  const { questionIn } = await import("../src/service.ts");
  const text = "Two yeses needed, both of which I recommend:\n1. Start `blue-button` and `short-menu`, so the page is easier to read?\n2. For bd-12.3, make the footer links underlined?\n\nThe settings page is live.";
  const first = "Start blue-button and short-menu, so the page is easier to read?", second = "For bd-12.3, make the footer links underlined?";
  assert.equal(questionIn(text, first.slice(0, -1)), first);
  assert.equal(questionIn(text, "make the footer link"), second);
  assert.equal(questionIn(text, `1. ${first}\n2. ${second}`), `${first}\n${second}`);
  assert.equal(questionIn(text, "The settings page is live."), null);
  assert.equal(questionIn(text, "s"), null, "words that fit both questions say yes to neither");
  assert.equal(questionIn(text, ""), null);
  assert.equal(questionIn("It is live. Is it right? Good.", "It is live."), null);
});

test("what stands after For the owner: is shown, wherever an answer says it, and nothing of an answer to the owner is lost", async () => {
  const { forOwner } = await import("../src/service.ts");
  for (const [words, own, shown] of [["For the owner: a", false, "a"], ["**For the owner:** a\n\nb", false, "a\n\nb"], ["Noted.\nFor the owner: a", false, "a"], ["I told them it is for the owner: a", false, "I told them it is for the owner: a"], ["For the owner: a", true, "a"], ["First.\n\nFor the owner: a", true, "First.\n\na"], ["Settled it. For the owner: a", false, "a"], ["**For the owner**: a", false, "a"], ["- For the owner: a", false, "a"], ["Ask it for the owner: a", false, "Ask it for the owner: a"], ["That did not work: x\nFor the owner: a", true, "That did not work: x\n\na"], ["Plain", true, "Plain"]] as const) assert.equal(forOwner(words, own).replace(/\n{3,}/g, "\n\n"), shown, words);
});
