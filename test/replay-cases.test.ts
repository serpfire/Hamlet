import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { onlyMadeUp } from "./made-up-claude.ts";

// The rooms and the exam's folder lie in the home folder, so these tests have one of their own.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "past-")));
process.env.HOME = dir;
delete process.env.HARNESS_HOME;
// Making cases asks no model. One that is asked all the same is this one, and leaves a file.
onlyMadeUp(join(dir, "bin"), `#!/bin/sh\ntouch ${dir}/asked\n`);
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { addLine, casesOf, commitsOf, fromLog, linesOf, make, untoldName } = await import("../src/replay/cases.ts");
const { runsOf, treesOf, Untold, whyNot, wrongs } = await import("../src/replay/proof.ts");
const { examFolder, holdRooms, isHidden } = await import("../src/exam.ts");
const { guarded, ROOMS } = await import("../src/exec.ts");
const { readProject } = await import("../src/project.ts");
const { Store } = await import("../src/store.ts");

type Files = Readonly<Record<string, string | null>>;
const never = new AbortController().signal, HOUR = 3_600_000;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const SUM = `import { log } from "./log.js";
/** Adds up all of them. */
export function sum(all) {
  let n = 0;
  for (const x of all) n += x;
  return n;
}
export const name = "sum";
`;
const testOf = (name: string, body: string): string => `import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { ${name} } from "../src/sum.js";\ntest("it", () => {\n  ${body}\n});\n`;
/** Only what is above nothing counts, and an empty list gives nothing at all. */
const FIXED = SUM.replace("for (const x of all) n += x;", "for (const x of all) if (x > 0) n += x;").replace("  let n = 0;", "  if (all.length === 0) return null;\n  let n = 0;");
const GOOD: Files = { "src/sum.js": FIXED, "tests/sum.test.js": testOf("sum", "assert.deepEqual([sum([1, 2, -1]), sum([0, 1]), sum([])], [3, 1, null]);") };

/** A project with its log, and pieces of work that were accepted, each built on the first commit. */
function rig() {
  const at = mkdtempSync(join(dir, "app-")), repo = join(at, "repo"), clock = { now: Date.now() - 100 * HOUR };
  mkdirSync(repo), mkdirSync(join(at, "work")), git(repo, "init", "-q", "-b", "main");
  const put = (files: Files): void => Object.entries(files).forEach(([path, text]) => (text === null ? rmSync(join(repo, path)) : (mkdirSync(dirname(join(repo, path)), { recursive: true }), writeFileSync(join(repo, path), text))));
  put({ "package.json": `{"type":"module"}`, "src/sum.js": SUM, "src/log.js": "export const log = () => {};\n", "tests/sum.test.js": testOf("sum", "assert.equal(sum([1, 2]), 3);") });
  git(repo, "add", "."), git(repo, "commit", "-qm", "base"), git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  const base = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(at, "harness.json"), JSON.stringify({ name: at.split("/").at(-1), repo: "repo", work: "work", allowChecks: ["node --test"], tests: [{ under: "tests/", run: "node --test --test-reporter=spec FILE" }], rules: { oneWay: { touches: [], paths: ["src/guard/**"] } } }));
  const project = readProject(join(at, "harness.json")), store = new Store(join(at, "work/harness.db"), () => clock.now);
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'done')");
  type More = Readonly<{ kind?: string; car?: string; files?: readonly string[]; events?: readonly (readonly [string, object, string?])[]; late?: readonly (readonly [string, object, string?])[]; brief?: string; sha?: string; hidden?: boolean; checks?: readonly string[]; /** Whether it landed and somebody took it back out in Git alone. */ reverted?: true; /** It landed on main, on what is there. */ landed?: true }>;
  let n = 0;
  return { at, repo, base, project, store, clock,
    /** Gives the task's id. */
    did(files: Files, more: More = {}): string {
      let key = "";
      do key = `t${(n += 1)}`; while (isHidden(project.name, `s/${key}`) !== (more.hidden ?? false));
      const id = `s/${key}`, event = (type: string, data: object, ref = id): void => store.event(type, ref, data);
      git(repo, "checkout", "-q", "--detach", base), put(files), git(repo, "add", "-A"), git(repo, "commit", "-qm", id, "--allow-empty");
      const sha = git(repo, "rev-parse", "HEAD");
      git(repo, "update-ref", `refs/harness/task/s--${key}`, sha);
      store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, attempt) values (?, 's', ?, ?, ?, ?, ?, ?, 'done', 1)", id, key, `Work ${key}`, more.brief ?? "Leave out what is below nothing.", JSON.stringify(more.files ?? ["src/sum.js", "tests/sum.test.js"]), JSON.stringify(more.checks ?? ["node --test tests/sum.test.js"]), more.kind ?? "build");
      store.run("insert into commits (task, base, sha) values (?, ?, ?)", id, base, more.sha ?? sha);
      store.run("insert into cars (task, sha, state, landed) values (?, ?, ?, ?)", id, sha, more.car ?? "landed", more.reverted ? sha : null);
      if (more.reverted) git(repo, "commit", "-qm", `Back out\n\nThis reverts commit ${sha}.`, "--allow-empty"), git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
      if (more.landed) {
        git(repo, "checkout", "-q", "refs/remotes/origin/main"), put(files), git(repo, "add", "-A");
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `${id}\n\nTask: ${id}`], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: `@${Math.floor(clock.now / 1000)} +0000` } });
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD"), store.event("swarm.created", "s", { tasks: [key] });
      }
      event("task.started", {});
      (more.events ?? []).forEach(([type, data, ref]) => event(type, data, ref === undefined ? id : `${id}${ref}`));
      store.run("insert into effects (key, kind, ref, data, state, tokens) values (?, 'turn', ?, '{}', 'done', 1000)", `${id}#1:turn:1`, `${id}#1`);
      clock.now += 6 * 60_000;
      event("task.done", {}), event("car.live", { batch: 1 });
      (more.late ?? []).forEach(([type, data]) => event(type, data));
      return id;
    },
    piece: (id: string, bugs: readonly string[] = []) => fromLog(store, new Set(bugs)).find((p) => p.task === id)!.piece };
}

test("the log says which accepted work is none to do again, each with its reason", () => {
  const r = rig(), why = (more: Parameters<typeof r.did>[1], bugs = false): string => { const id = r.did({}, more); return r.piece(id, bugs ? [id] : []) as string; };
  assert.deepEqual([
    why({ car: "reverted" }), why({ late: [["change.undone", {}]] }), why({ late: [["undo.asked", {}]] }), why({}, true), why({ kind: "pull" }), why({ events: [["task.edited", { brief: "Another." }]] }), why({ events: [["lookup.ran", {}, "#1"]] }), why({ sha: "" }),
    why({ files: ["src/a.js"], events: [["task.files", { added: ["src/a.js"] }]] }),
  ], ["it is not live", "it was undone", "it was undone", "a bug got past it", "it took over work that was finished elsewhere", "its brief was changed after the work had begun", "it looked something up in live data", "its commits are gone", "the files it was given cannot be told any more"]);
});

test("a piece of work is as it was handed in, with what it took and whether it had trouble", () => {
  const r = rig(), piece = (more: Parameters<typeof r.did>[1]): any => r.piece(r.did({}, more)), trouble = (...e: [string, object, string?]): boolean => piece({ events: [e] }).trouble;
  const { files, trouble: none, used } = piece({ files: ["src/sum.js", "src/b.js"], events: [["task.files", { added: ["src/b.js"] }], ["task.edited", { provider: "x" }], ["worker.turn", {}, "#1"], ["worker.review", {}, "#1:review:1"], ["planning.read", { tokens: 50 }], ["checks.ended", { ok: true }, "#1:check:1"]] });
  assert.deepEqual([files, none, used], [["src/sum.js"], false, { calls: 3, tokens: 1050, minutes: 6 }]);
  assert.deepEqual([trouble("attempt.failed", {}, "#1"), trouble("task.sent-back", {}), trouble("checks.ended", { ok: false }, "#1:check:1"), trouble("review.ended", { send: "no" }, "#1:review:1"), trouble("review.ended", { reviewed: true }, "#1:review:1")], [true, true, true, true, false]);
});

test("a name in the tests that only the accepted change has is found, and one that was handed in or was there before is not", async () => {
  const was: Files = { "package.json": `{"devDependencies":{"vitest":"1"}}`, "src/a.js": "export const old = 1, two = 2;\nconst inner = 1;\nexport default old;", "src/all.js": `export * from "./a.js";\n// passes on old`, "src/ui/Box.vue": "<script setup>\nconst x = 1;\n</script>" };
  const told = (text: string, brief = "", more: Files = {}): Promise<string | null> => {
    const is: Files = { ...was, "src/new.js": "export const fresh = 1;", "tests/help.js": "", ...more, "tests/a.test.js": text };
    return untoldName(["tests/a.test.js"], ["src/new.js", "tests/help.js", "tests/a.test.js"], brief, new Set(Object.keys(was)), new Set(Object.keys(is)), async (side, path) => (side === "was" ? was : is)[path] ?? "");
  };
  assert.equal(await told(`import { test, vi } from "vitest";\nimport fs from "node:fs";\nimport all, { old } from "../src/a";\nimport * as a from "@/a.js";\nimport Box from "@/ui/Box.vue";\nimport "./help.js";\nimport { old as b } from "../src/all.js";\na.two; vi.mock("../src/a.js"); const { two } = await import("../src/a.js");`), null);
  assert.equal(await told(`import { fresh } from "../src/new.js";`), "src/new.js");
  assert.equal(await told(`import { fresh } from "../src/new.js";`, "Put it in src/new.js."), "fresh of src/new.js");
  assert.equal(await told(`import { fresh } from "../src/new.js";`, "Put fresh() in src/new.js."), null);
  assert.equal(await told(`import { inner } from "../src/a.js";`), "inner of src/a.js", "it is there and not given out");
  assert.equal(await told(`import * as a from "../src/a.js";\na.later();`), "later of src/a.js");
  assert.equal(await told(`const { later } = await import("../src/a.js");`), "later of src/a.js");
  assert.equal(await told(`import type { Later } from "../src/a.js";`.replace("type ", ""), "Later"), null);
  assert.equal(await told(`import x from "left-pad";`), "left-pad");
  assert.equal(await told(`execFileSync("node", ["src/new.js"]);`), "src/new.js", "also one that is started by its name");
});

test("a patch falls into the runs of lines it changes, each where it stands now", () => {
  assert.deepEqual(runsOf("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n-d\n@@ -9 +8,2 @@ f\n e\n+f\n\\ No newline at end of file"), [{ at: 2, gone: ["b"], come: 1 }, { at: 4, gone: ["d"], come: 0 }, { at: 9, gone: [], come: 1 }]);
  assert.deepEqual(runsOf("diff --git a/x b/x\nBinary files a/x and b/x differ"), []);
});

test("two wrong changes can be read, never touch a test, are really another thing, and are the same each time", () => {
  const patch = (body: string, from = "a/x"): string => `--- ${from}\n+++ b/x\n@@ -1 +1,9 @@\n${body}`;
  const is = "import a from \"./a\";\n// says why\nexport const f = (n: number): boolean => {\n  const more = n + 1;\n  return more > 3 && true;\n};\n", all = is.trimEnd().split("\n").map((l) => `+${l}`).join("\n");
  const files = [{ path: "src/x.ts", is, patch: patch(`-export const f = () => false;\n${all}`) }, { path: "tests/x.test.ts", is, patch: patch(all) }, { path: "docs/x.md", is, patch: patch(all) }];
  const seen = new Set(Array.from({ length: 40 }, (_, i) => { const [left, flipped] = wrongs(`s/${i}`, files)!; assert.deepEqual([left, flipped], wrongs(`s/${i}`, files)); return [left, flipped]; }).flatMap(([left, flipped]) => {
    for (const w of [left, flipped]) assert.ok(w.path === "src/x.ts" && treesOf(w.path, w.text!) && w.text !== is);
    assert.equal(left.text, "export const f = () => false;\n");
    return [flipped.text!.split("\n").find((l, i) => l !== is.split("\n")[i])!.trim()];
  }));
  assert.deepEqual([...seen].sort(), ["const more = n + 2;", "const more = n - 1;", "return more <= 3 && true;", "return more > 3 && false;", "return more > 3 || true;", "return more > 4 && true;", "return undefined;"].sort());
  assert.equal(wrongs("s", [{ path: "src/x.ts", is: "// new words\nexport const a = 1;\n", patch: patch("-// old words\n+// new words\n export const a = 1;") }]), null, "words alone are no change");
  const vue = "<script setup>\nconst n = 1;\n</script>\n<template>\n  <b v-if=\"n > 1\">{{ n + 1 }}</b>\n</template>\n", box = wrongs("s", [{ path: "src/B.vue", is: vue, patch: `--- a/x\n+++ b/x\n@@ -1,5 +1,6 @@\n <script setup>\n-const n = 0;\n+const n = 1;\n </script>\n <template>\n-  <b/>\n+  <b v-if="n > 1">{{ n + 1 }}</b>\n </template>` }])!;
  assert.deepEqual(box.map((w) => w.text!.split("\n")[1]), ["const n = 0;", "const n = 2;"]);
  assert.ok(box.every((w) => w.text!.includes("v-if=\"n > 1\"")), "what stands around a component's script stays");
  assert.deepEqual(wrongs("s", [{ path: "src/n.js", is: "export const a = 1;\n", patch: patch("+export const a = 1;", "/dev/null") }]), [{ path: "src/n.js", text: null }, { path: "src/n.js", text: "export const a = 2;\n" }], "a new file is one part");
});

test("red is a test that fails by its name, and a setup that breaks is not", async () => {
  const ok = "✔ it adds up (1ms)\nℹ pass 1\nℹ fail 0\nℹ cancelled 0", red = "ℹ pass 0\nℹ fail 1\n\n✖ failing tests:\n\ntest at tests/a.test.js:4:1\n✖ it adds up (1ms)", said: { passed: boolean | null; out: string; ms?: number }[] = [], put: string[] = [];
  const repo: any = { project: rig().project, at: async (name: string) => (mkdirSync(join(dir, name, "src"), { recursive: true }), join(dir, name)), bring: async () => {}, put: async (_: string, __: string, files: string[]) => put.push(...files), drop: async () => {} };
  const ask = (...outs: readonly (readonly [boolean | null, string, number?])[]): Promise<string | null> => { said.splice(0, said.length, ...outs.map(([passed, out, ms]) => ({ passed, out, ...(ms === undefined ? {} : { ms }) }))); return whyNot(repo, { once: async () => said.shift()! } as any, { task: "s/a", base: "b", sha: "c", tests: ["tests/a.test.js"] }, ["src/a.js", "tests/a.test.js"], [{ path: "src/a.js", text: "1" }, { path: "src/a.js", text: null }], never); };
  assert.equal(await ask([false, red], [true, ok], [true, ok], [false, red], [false, red]), null);
  assert.deepEqual([put, existsSync(join(dir, "after/src/a.js"))], [["src/a.js", "src/a.js"], false], "each wrong change is taken back");
  assert.equal(await ask([false, red], [true, ok], [false, red]), "the accepted change does not pass its own tests each time");
  assert.equal(await ask([false, red], [true, ok], [true, ok], [false, red], [true, ok]), "a wrong change passes its tests too");
  const breaks = [false, "npm error: cannot find a package"] as const;
  await assert.rejects(ask(breaks, breaks), (error) => error instanceof Untold && /failed, and named no test/.test(error.message));
  await assert.rejects(ask([null, "too slow"], [null, "too slow"]), /did not finish/);
  await assert.rejects(ask([true, ""], [true, ""]), Untold, "one that ran no test is no pass");
  assert.equal(await ask(breaks, [true, ok]), "its tests pass without the change", "one that says nothing is asked once more");

  // The accepted change has passed by then, so what a wrong one does is its own doing, unless the tests never ran.
  const slow = [false, red.replace("(1ms)", "(400ms)\n  'test timed out after 400ms'"), 9] as const, good = [[false, red], [true, ok], [true, ok]] as const;
  assert.equal(await ask(...good, slow, slow), "with a wrong change its tests only run out of time");
  assert.equal(await ask(...good, [null, "", 600_000], [null, "", 600_000]), "with a wrong change its tests only run out of time");
  assert.equal(await ask(...good, [false, "Killed", 9], [false, "Killed", 9]), "with a wrong change its tests name none that fails");
  assert.equal(await ask(...good, slow, [false, red], [false, red]), null, "a second time it can say so");
  const starved = [false, "Error: [vitest-worker]: Timeout calling \"onTaskUpdate\"\n Tests  3 passed (3)\n Errors  1 error", 9] as const;
  for (const machine of [breaks, starved]) await assert.rejects(ask(...good, machine, machine), Untold, "a setup that breaks and a busy machine say nothing of the change");
  await assert.rejects(ask(slow, slow), Untold, "and neither does running out of time where nothing has passed yet");
  await assert.rejects(ask([false, red], slow, slow), Untold);
});

test("a line that was cut off as it was written is passed over, and the next one stands by itself", () => {
  const file = join(mkdtempSync(join(dir, "lines-")), "a.jsonl");
  assert.deepEqual(linesOf(file), []);
  addLine(file, { n: 1 }), appendFileSync(file, `{"n":2,"solv`);
  assert.deepEqual(linesOf(file), [{ n: 1 }]);
  addLine(file, { n: 3 }), addLine(file, { n: 4 });
  assert.deepEqual(linesOf(file), [{ n: 1 }, { n: 3 }, { n: 4 }]);
  assert.equal(readFileSync(file, "utf8").split("\n").length, 5);
});

test("cases are made from the log without a model, are proved in a room, and no word of it names one", async (t) => {
  mkdirSync(join(ROOMS, "3"), { recursive: true });
  const [program, args] = guarded("true", [], join(ROOMS, "3")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  if (fence.status !== 0) return t.skip(`no fence can run here: ${fence.stderr.slice(0, 200)}`);
  const r = rig(), sum = (body: string): string => testOf("sum", body);
  const out = {
    "it touches a migration or a guarded path": [r.did({ ...GOOD, "src/guard/x.js": "1" }), r.did({ ...GOOD, "db/migrations/1.sql": "" })],
    "it changes no test": [r.did({ "src/sum.js": FIXED })],
    "it changes more than 8 test files": [r.did({ ...GOOD, ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`tests/${i}.test.js`, "1"])) })],
    "it was undone": [r.did(GOOD, { reverted: true })],
    "nothing says how one of its tests runs by itself (tests)": [r.did({ ...GOOD, "e2e/a.test.js": "x" })],
    "its tests use a name that only the accepted change has": [r.did({ "src/sum.js": `${FIXED}export const more = 1;\n`, "tests/sum.test.js": testOf("more", "assert.equal(more, 1);") })],
    "its commits are gone": [r.did(GOOD, { sha: "1".repeat(40) })],
    "code can make no wrong change of it": [r.did({ "src/sum.js": SUM.replace("all of them", "every one"), "tests/sum.test.js": sum("assert.equal(sum([1]), 1);") })],
    "its tests pass without the change": [r.did({ ...GOOD, "tests/sum.test.js": sum("assert.equal(sum([1, 2]), 3); // more") })],
    "the accepted change does not pass its own tests each time": [r.did({ ...GOOD, "tests/sum.test.js": sum("assert.equal(sum([1, 2]), 4);") })],
    "a wrong change passes its tests too": [r.did({ "src/sum.js": SUM.replace("return n;", "return n > 100 ? 100 : n;").replace("sum(all) {", "sum(every) {\n  const all = every.map((x) => (x > 100 ? 100 : x));"), "tests/sum.test.js": sum("assert.ok(sum([200]) === 100);") })],
  };
  const open = r.did(GOOD, { events: [["attempt.failed", {}, "#1"]] }), hidden = r.did(GOOD, { hidden: true }), refused = r.did(GOOD, { checks: ["npm run old-check"] }), said: string[] = [];
  Object.assign(out, { "one of its checks is not allowed today (allowChecks)": [refused] });
  r.store.close();
  const others = holdRooms(6);
  await assert.rejects(make(r.project, never, () => {}), /another run is at work in room 6/);
  others();
  const making = make(r.project, never, (l) => said.push(l), { open: 2, hidden: 1 });
  for (const n of [3, 4, 5, 6]) assert.throws(() => holdRooms(n), /another run is at work/, "nobody else works in a run's rooms meanwhile");
  await making;
  holdRooms(3, 4, 5, 6)();
  const { name } = r.project, cases = [...casesOf(name, false), ...casesOf(name, true)];
  assert.deepEqual(cases.map((c) => [c.task, c.trouble, c.tests, c.base]), [[open, true, ["tests/sum.test.js"], r.base], [hidden, false, ["tests/sum.test.js"], r.base]]);
  const counts = Object.fromEntries(said.flatMap((l) => { const m = /^ {2}(\d+): (.+)$/.exec(l); return m ? [[m[2], Number(m[1])]] : []; }));
  assert.deepEqual(counts, Object.fromEntries(Object.entries(out).map(([why, all]) => [why, all.length])));
  assert.ok(said.includes("1 open cases, 1 of them with trouble the first time. That is too few: 2 are wanted, and the log holds no more."), said.join("\n"));
  assert.ok(!said.join("\n").includes("s/t"), "no word of it names a task");
  assert.ok(!existsSync(join(dir, "asked")), "no model was asked");
  const at = examFolder(name, "replay");
  assert.deepEqual(readdirSync(at).sort(), ["cases.git", "cases.jsonl", "no-cases.jsonl"]);
  assert.deepEqual(readdirSync(at, { recursive: true, encoding: "utf8" }).map((f) => join(at, f)).filter((f) => statSync(f).isFile() && (statSync(f).mode & 0o077) !== 0), [], "nobody else can read any of it");
  assert.equal(git(commitsOf(name), "for-each-ref", "--format=%(refname)").split("\n").length, 4, "two commits for each case, and none of what fell out");
  assert.deepEqual(readdirSync(join(ROOMS, "3")), [], "the answers do not stay in the room");

  // Started again it proves nothing twice, and what was undone since is a case no more.
  const before = readFileSync(join(at, "cases.jsonl"), "utf8"), again: string[] = [], store = new Store(join(r.at, "work/harness.db"), () => Date.now() - HOUR);
  store.event("change.undone", open, {}), store.close();
  await make(r.project, never, (l) => again.push(l), { open: 2, hidden: 1 });
  assert.deepEqual([readFileSync(join(at, "cases.jsonl"), "utf8"), casesOf(name, false), casesOf(name, true).length], [before, [], 1]);
  assert.ok(again.includes("  2: it was undone"), again.join("\n"));

  // How a test runs is said by today's settings alone, so work that fell out by them is looked at again once they say it.
  const wider = { ...r.project, tests: [...r.project.tests, { under: "e2e/", run: "node --test --test-reporter=tap FILE" }] }, more: string[] = [];
  // In that form Node names no failure in words that are known here. The form it takes by itself is another one in Node 22 than in 24.
  assert.ok(again.includes("  1: nothing says how one of its tests runs by itself (tests)"), again.join("\n"));
  await make(wider, never, (l) => more.push(l), { open: 2, hidden: 1 });
  assert.ok(!more.join("\n").includes("(tests)") && / 1: this machine could not tell this time.* e2e\/a\.test\.js/.test(more.join("\n")), more.join("\n"));

  // Today's settings alone say that a check is not allowed, so a case is not lost by it.
  const strict = { ...r.project, allowChecks: ["npm test"] }, none: string[] = [];
  await make(strict, never, (l) => none.push(l), { open: 0, hidden: 1 });
  assert.ok(none.includes("0 hidden cases, 0 of them with trouble the first time. That is too few: 1 are wanted, and the log holds no more."), none.join("\n"));
  assert.equal(casesOf(name, true).length, 1);
});

test("the cases are half with trouble and half without, no bug that got past is among them, one that only runs out of time is told once, and the log is let go before the first proof", async (t) => {
  mkdirSync(join(ROOMS, "3"), { recursive: true });
  const [program, args] = guarded("true", [], join(ROOMS, "3")), fence = spawnSync(program, [...args], { encoding: "utf8" });
  if (fence.status !== 0) return t.skip(`no fence can run here: ${fence.stderr.slice(0, 200)}`);
  const r = rig(), trouble = { events: [["attempt.failed", {}, "#1"]] } as const, lines = (say: string): string => `export const total = (all) => {\n  let n = 0;\n  for (const x of all) if (x ${say} 0) n += x;\n  return n;\n};\n`;
  const smooth = r.did(GOOD), bug = r.did({ ...GOOD, "src/total.js": lines("<") }, { landed: true });
  const mend = r.did({ "src/total.js": lines("<").replace("let n = 0", "let n = 1 - 1").replace("x < 0", "x > 0").replace("return n", "return n + 0") }, { landed: true, brief: "THE FAULT. The total counts what is below nothing." });
  // With the sign turned around it waits for something that never comes.
  const late = r.did({ "src/sum.js": SUM.replace("export const name", "export function told(done) {\n  const ready = true;\n  if (ready === true) done();\n}\nexport const name"),
    "tests/sum.test.js": `import { test } from "node:test";\nimport * as all from "../src/sum.js";\ntest("it is told", { timeout: 300 }, (t, done) => { const alive = setInterval(() => {}, 50); t.after(() => clearInterval(alive)); if (all.told) all.told(done); else throw new Error("no told"); });\n` }, { brief: "It has a function told in src/sum.js." });
  const first = r.did(GOOD, trouble), second = r.did(GOOD, trouble);
  assert.equal(typeof r.piece(bug), "object", "nothing but the mend speaks against it");

  let busy: unknown;
  const look = setInterval(() => {
    if (busy !== undefined || !existsSync(join(ROOMS, "3/work/trees.noindex/before"))) return;
    const other = new DatabaseSync(join(r.at, "work/harness.db"));
    other.exec("insert into settings (key, value) values ('a', 'b')"), (busy = other.prepare("pragma wal_checkpoint(truncate)").get()!.busy), other.close();
  }, 5);
  t.after(() => clearInterval(look));
  const said: string[] = [], { name } = r.project, tasks = (): string[] => casesOf(name, false).map((c) => c.task), why = (): string[] => linesOf<{ task: string; why: string }>(join(examFolder(name, "replay"), "no-cases.jsonl")).map((l) => `${l.task} ${l.why}`);
  await make(r.project, never, (l) => said.push(l), { open: 2, hidden: 0 });
  assert.equal(busy, 0, "Hamlet can empty the file beside its log while the proofs go on");
  assert.deepEqual([tasks(), casesOf(name, false).map((c) => c.trouble), why()], [[second, smooth], [true, false], [`${late} with a wrong change its tests only run out of time`, `${mend} it changes no test`]]);
  assert.ok(said.includes("  1: a bug got past it"), said.join("\n"));
  await make(r.project, never, () => {}, { open: 3, hidden: 0 });
  assert.deepEqual([tasks().sort(), why().length], [[first, second, smooth].sort(), 2], "it is not tried again, and neither is the bug");
  r.store.close();
});
