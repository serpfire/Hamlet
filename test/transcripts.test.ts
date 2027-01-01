// What was said and done in past tasks, copied into one folder: a file for each task, whole where there is room, and honest about what is missing.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { sessionId } from "../src/claude.ts";
import { Store } from "../src/store.ts";
import { gather } from "../src/transcripts.ts";

function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "transcripts-")), to = join(dir, "room"), store = new Store(":memory:", () => 1000);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(to), store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')");
  const task = (key: string, tries = 1): string => {
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state) values (?, 's', ?, ?, ?, '[]', '[]', 'build', 'done')", `s/${key}`, key, `Do ${key}`, `The brief of ${key}.`);
    for (let n = 1; n <= tries; n += 1) store.run("insert into attempts (id, task, n, provider, state) values (?, ?, ?, 'claude', 'passed')", `s/${key}#${n}`, `s/${key}`, n);
    return `s/${key}`;
  };
  /** One session as Claude Code leaves it, in the folder of one sign-in. */
  const session = (folder: string, call: string, lines: readonly (object | string)[], part = 0): void => {
    const at = join(dir, folder, "projects/-some-tree");
    mkdirSync(at, { recursive: true }), writeFileSync(join(at, `${sessionId(call, part)}.jsonl`), `${lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n")}\n`);
  };
  const text = (name: string): string => readFileSync(join(to, name), "utf8");
  return { dir, to, store, task, session, text, folders: [join(dir, "one"), join(dir, "two"), join(dir, "gone")] };
}
const said = (text: string): object => ({ type: "assistant", message: { content: [{ type: "text", text }] } }), told = (text: string): object => ({ type: "user", message: { content: text } });

test("each task gets a file with its log and its sessions in order, from the folders of all sign-ins, and unknown lines are left out", (t) => {
  const r = rig(t), a = r.task("a", 2), b = r.task("b");
  r.store.event("task.started", a), r.store.event("checks.ended", `${a}#1:check:1`, { ok: false, failures: ["$ npm test\none test fails"] }), r.store.event("task.sent-back", a, { why: "Say it shorter" });
  r.store.event("worker.review", `${a}#2`, { reviewer: "ux", tokens: 5 }), r.store.event("worker.said", `${a}#1`, { text: "a line the session has too" }), r.store.event("task.started", "s/ab"), r.store.event("task.started", b);
  r.store.set(`part.${a}#1`, "1");
  r.session("one", `${a}#1`, [told("Build a."), { type: "queue-operation" }, "{ half a li", "null", said("I look."), { type: "assistant", message: { content: [{ type: "thinking", thinking: "a secret thought" }, { type: "tool_use", name: "Read", input: { file_path: "x.ts" } }] } }, { type: "user", message: { content: [{ type: "tool_result", content: [{ type: "text", text: "the file" }, { type: "image" }] }] } }]);
  r.session("two", `${a}#1`, [said("The second part.")], 1), r.session("two", `${a}#2`, [said("Try two.")]), r.session("one", `${a}#2:ux`, [said("I review.")]), r.session("one", `${b}#1`, [{ type: "user", message: {} }, said("B is done.")]);
  const got = gather(r.store, r.folders, [a, b], r.to, 100_000);
  assert.deepEqual([got.files, got.missing], [[{ name: "1-s--a.txt", task: a }, { name: "2-s--b.txt", task: b }], []]);
  const text = r.text("1-s--a.txt");
  assert.match(text, /^# s\/a: Do a\n\nThe brief of a\.\n\n# What Hamlet's log says of it\n\n#1 task\.started\n#2 checks\.ended \$ npm test\none test fails\n#3 task\.sent-back Say it shorter\n#4 worker\.review\n\n# Session s\/a#1\n\ntold: Build a\.\nsaid: I look\.\nused Read: \{"file_path":"x\.ts"\}\ngot: the file\n\n\n# Session s\/a#1, part 2\n\nsaid: The second part\.\n\n# Session s\/a#2\n\nsaid: Try two\.\n\n# Session s\/a#2:ux\n\nsaid: I review\.\n$/);
  assert.match(r.text("2-s--b.txt"), /#7 task\.started\n\n# Session s\/b#1\n\nsaid: B is done\.\n$/);
  assert.equal(statSync(join(r.to, "1-s--a.txt")).mode & 0o777, 0o600);
  assert.equal(got.characters, text.length + r.text("2-s--b.txt").length);
});

test("a session that is not there any more is named, and what the log kept of it stands in", (t) => {
  const r = rig(t), a = r.task("a", 2);
  r.store.event("worker.used", `${a}#1`, { text: "Bash npm test" }), r.store.event("worker.said", `${a}#1`, { text: "It is green." });
  r.session("one", `${a}#2`, [said("Here.")]);
  assert.deepEqual(gather(r.store, r.folders, [a], r.to, 100_000).missing, [`${a}#1`]);
  assert.match(r.text("1-s--a.txt"), /# Session s\/a#1\n\nIts transcript is missing\. This is what Hamlet's log kept of it:\nused: Bash npm test\nsaid: It is green\.\n\n# Session s\/a#2\n\nsaid: Here\./);
});

test("one long thing is cut, the whole stays under its limit, and every task keeps its share", (t) => {
  const r = rig(t), tasks = ["a", "b", "c"].map((k) => r.task(k));
  for (const task of tasks) r.session("one", `${task}#1`, [said(`${task} ${"x".repeat(9000)}`), ...Array.from({ length: 40 }, (_, i) => said(`${i} ${"y".repeat(900)}`))]);
  const got = gather(r.store, r.folders, tasks, r.to, 30_000), sizes = readdirSync(r.to).map((n) => r.text(n).length);
  assert.ok(got.characters <= 30_000 && sizes.every((n) => n > 9000 && n <= 10_000), `${got.characters}: ${sizes.join(", ")}`);
  assert.match(r.text("1-s--a.txt"), /x \[cut, \d+ more characters\]\nsaid: 0 y/);
  assert.match(r.text("3-s--c.txt"), /\[The rest is left out here, since there is too much\.\]\n$/);
  // A log that is long by itself leaves half of the share to what was said.
  for (let i = 0; i < 400; i += 1) r.store.event("task.sent-back", tasks[0], { why: `${i} ${"z".repeat(200)}` });
  gather(r.store, r.folders, tasks, r.to, 30_000);
  assert.match(r.text("1-s--a.txt"), /# Session s\/a#1/);
  assert.equal(gather(r.store, r.folders, tasks, r.to, 0).characters, 0);
});

test("all of it goes through what the caller takes out, before it is cut to its size", (t) => {
  const r = rig(t), a = r.task("a");
  r.store.event("task.sent-back", a, { why: "as in s/hidden" }), r.session("one", `${a}#1`, [said("See s/hidden."), said(`${"y".repeat(3997)}s/hidden`)]);
  gather(r.store, r.folders, [a], r.to, 10_000, (text) => text.replaceAll("s/hidden", "another-task"));
  const text = r.text("1-s--a.txt");
  assert.doesNotMatch(text, /hidden|ys\/h/, "nor half of it where one text was cut");
  assert.equal(text.match(/another-task/g)!.length, 2);
});
