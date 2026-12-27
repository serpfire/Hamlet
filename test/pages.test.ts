import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { Pages } from "../src/pages.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";

const parts = (pages: Pages, first: string): string[] => {
  const all = [first];
  for (let next; (next = /next_part with answer (\S+) and part (\d+)\)/.exec(all.at(-1)!)); ) all.push(pages.part(next[1], Number(next[2])));
  return all;
};
const body = (part: string): string => part.slice(part.indexOf("\n") + 1);

test("a short answer is given as it was before, and an empty one says done", () => {
  const pages = new Pages(100);
  assert.deepEqual([pages.first("t", "all well"), pages.first("t", { a: 1 }), pages.first("t", []), pages.first("t", undefined)], ["all well", '{"a":1}', "[]", '"done"']);
  assert.equal(pages.first("t", "x".repeat(100)).length, 100);
});

test("a long list comes in parts that are lists themselves, say the total, and lose nothing", () => {
  const pages = new Pages(200), list = Array.from({ length: 40 }, (_, i) => ({ ref: `s/${i}`, what: "waits" })), all = parts(pages, pages.first("whats_stuck", list));
  assert.ok(all.length > 3 && all.every((p) => p.slice(p.indexOf("[")).length <= 200));
  assert.match(all[0], /^\(part 1 of \d+, 40 items in all\. The next: next_part with answer whats_stuck-1 and part 2\)\nItems 1 to \d+:\n\[/);
  assert.match(all.at(-1)!, /This is the last\)\nItems \d+ to 40:/);
  assert.deepEqual(all.flatMap((p) => JSON.parse(p.slice(p.indexOf("[")))), list);
});

test("long text, or a list with an item too long for one part, is cut without losing a letter", () => {
  const text = Array.from({ length: 60 }, (_, i) => `line ${i} 🙂🙂`).join("\n");
  for (const given of [text, "🙂".repeat(333), [{ proof: "y".repeat(900) }, 1], { deep: "z".repeat(700) }]) {
    const pages = new Pages(150), all = parts(pages, pages.first("t", given)), whole = typeof given === "string" ? given : JSON.stringify(given);
    assert.equal(all.map(body).join(""), whole);
    assert.ok(all.every((p) => body(p).length <= 150 && body(p).isWellFormed()) && all[0].includes(`${whole.length} characters in all`));
  }
});

test("a part that is not there, or not kept any more, is refused with what to do", () => {
  const pages = new Pages(10), first = pages.first("t", "x".repeat(35));
  assert.match(first, /part 1 of 4/);
  for (const n of [0, 5, 1.5]) assert.throws(() => pages.part("t-1", n), /has parts 1 to 4/);
  for (let i = 0; i < 12; i += 1) pages.first("u", "x".repeat(35));
  assert.throws(() => pages.part("t-1", 2), /ask the tool again/);
});

test("evidence says how much there is in all, and gives what came before its page", () => {
  const store = new Store(":memory:", () => 1), engine = new Engine(store, { ...RULES, slots: 0 }), tools = makeTools(engine, {} as Queue, {} as Project, {} as Plans, {} as Learning);
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  for (let i = 0; i < 95; i += 1) store.event("worker.used", "s/a#1", { i });
  for (let i = 0; i < 25; i += 1) engine.send("orchestrator", "s/a", "note", `m${i}`);
  const ask = (more: object = {}) => callTool(tools, "evidence", { task: "s/a", ...more }, "orchestrator") as { events: { seq: number; type: string }[]; messages: { id: number }[]; in_all: { messages: number; events: number }; before?: string };
  const total = store.one("select count(*) n from events where ref in ('s/a', 's/a#1')")!.n, seen: number[] = [], notes: number[] = [];
  let page = ask();
  assert.deepEqual([page.in_all, page.events.length, page.messages.length], [{ messages: 25, events: total }, 40, 20]);
  for (;;) {
    seen.push(...page.events.map((e) => e.seq)), notes.push(...page.messages.map((m) => m.id));
    const next = /before_event (\d+) and before_message (\d+)/.exec(page.before ?? "");
    if (!next) break;
    page = ask({ before_event: Number(next[1]), before_message: Number(next[2]) });
  }
  assert.deepEqual([new Set(seen).size, seen.length, new Set(notes).size, notes.length], [total, total, 25, 25]);
});
