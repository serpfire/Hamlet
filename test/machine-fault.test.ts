// When this computer refuses a step of Hamlet's own, no builder is asked to mend it: the step is done once more, and then it waits and the owner hears.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import type { Checks } from "../src/checks.ts";
import { Engine, RULES, type CheckResult } from "../src/engine.ts";
import { needs } from "../src/needs.ts";
import type { WorkerCall } from "../src/ports.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";
import { status } from "../src/updates.ts";

const PATH = process.env.PATH!, dir = realpathSync(mkdtempSync(join(tmpdir(), "machine-"))), refuses = join(dir, "refuses");
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const until = async (what: () => boolean): Promise<void> => { for (let i = 0; i < 1600 && !what(); i += 1) await new Promise((r) => setTimeout(r, 25)); assert.ok(what()); };

before(() => {
  // The first Git there is now does the work. This one refuses each `add` for as long as the file is there.
  const real = PATH.split(delimiter).map((p) => join(p, "git")).find((p) => existsSync(p))!, bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\nif [ -e '${refuses}' ]; then for a in "$@"; do case "$a" in worktree) break ;; add) echo "guard: no saving today" >&2; exit 2 ;; esac; done; fi\nPATH='${PATH}' exec '${real}' "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(dir, "repo/x.txt"), "0"), git(join(dir, "repo"), "add", "x.txt"), git(join(dir, "repo"), "commit", "-qm", "x"), git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
});
after(() => {
  process.env.PATH = PATH;
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** One task whose check does what `check` says at its nth time, on a computer that a trial save finds as `refusal` says. */
function hamlet(check: (n: number) => CheckResult, refusal: string | null = "guard: no saving today") {
  const engine = new Engine(new Store(":memory:", () => 0), RULES), seen: string[] = [];
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a"], checks: ["true"] }, { key: "b", title: "b", brief: "b", deps: ["a"], files: ["b"], checks: ["true"] }]);
  let checks = 0;
  const runner = new Runner(engine, { turn: async (i) => (seen.push(i.task === "s/a" ? i.messages.map((m) => m.body).join("|") : i.brief), { outcome: "finished", summary: `built ${i.task}` }), check: async () => check(++checks) });
  runner.againMs = 1, runner.trial = async () => (engine.cannotSave = refusal);
  return { engine, runner, seen, checks: () => checks, state: () => engine.store.one("select state from tasks where id = 's/a'")!.state };
}
const ok: CheckResult = { ok: true, failures: [] }, breaks = (): never => { throw new Error("git add (exit 2): guard: no saving today"); };

test("a step of Hamlet's own that breaks once is done again, and its builder hears nothing of it", async () => {
  const h = hamlet((n) => (n === 1 ? breaks() : ok));
  await h.runner.untilIdle();
  assert.deepEqual([h.state(), h.seen[0], h.seen.length, h.checks()], ["done", "", 2, 3]);
});

test("where the computer refuses it, the check waits, the owner is told, and it goes on with no new turn of its builder", async () => {
  const h = hamlet((n) => (n <= 2 ? breaks() : ok)), queue = new Queue(h.engine, { project: { buildChecks: [], landChecks: [], deploys: [], batch: 6 } } as unknown as Repo, {} as Checks);
  await h.runner.untilIdle();
  assert.deepEqual([h.state(), h.seen, h.checks()], ["checking", [""], 2]);
  assert.match(h.engine.explain("s/a"), /refuses to save work/);
  const [card, ...others] = needs(h.engine, queue);
  assert.deepEqual([card.id, others], ["save", []]);
  assert.match(card.why, /no saving today/);
  await h.runner.untilIdle();
  assert.equal(h.checks(), 2, "nothing is tried while it is refused");
  h.engine.cannotSave = null;
  await h.runner.untilIdle();
  assert.deepEqual([h.state(), h.seen.length, h.checks(), needs(h.engine, queue)], ["done", 2, 4, []]);
  assert.match(h.seen[1], /s\/a: built s\/a/, "what builds on it is told what its builder said");
});

test("one that breaks twice where the computer can save is its builder's to mend, as when the work itself is at fault", async () => {
  const h = hamlet((n) => (n <= 2 ? breaks() : ok), null);
  await h.runner.untilIdle();
  assert.deepEqual([h.state(), h.checks(), h.seen.length], ["done", 4, 3]);
  assert.match(h.seen[1], /the checks did not finish: git add \(exit 2\)/);
});

test("checks that fail are still the builder's, and are not done twice", async () => {
  const h = hamlet((n) => (n === 1 ? { ok: false, failures: ["lint"] } : ok));
  await h.runner.untilIdle();
  assert.deepEqual([h.seen.slice(0, 2), h.checks()], [["", "These checks failed:\nlint"], 3]);
});

test("a trial save is tried where the project ignores such files too", async () => {
  const at = join(dir, "repo");
  writeFileSync(join(at, ".gitignore"), "*\n"), git(at, "add", "--force", ".gitignore"), git(at, "commit", "-qm", "ignore"), git(at, "push", "-q", "origin", "HEAD:main");
  const repo = new Repo({ repo: at, work: join(dir, "work3"), remote: "origin", main: "main", setup: [], room: {}, follow: [] } as never);
  assert.equal(await repo.cannotSave(), null);
  writeFileSync(refuses, "");
  try { assert.match((await repo.cannotSave())!, /no saving today/); } finally { rmSync(refuses); }
  git(at, "rm", "-q", ".gitignore"), git(at, "commit", "-qm", "as before"), git(at, "push", "-q", "origin", "HEAD:main");
});

test("a trial save says what refuses it, and leaves nothing behind", async () => {
  const repo = new Repo({ repo: join(dir, "repo"), work: join(dir, "work"), remote: "origin", main: "main", setup: [], room: {}, follow: [] } as never);
  assert.equal(await repo.cannotSave(), null);
  writeFileSync(refuses, "");
  try { assert.match((await repo.cannotSave())!, /guard: no saving today/); } finally { rmSync(refuses); }
  assert.equal(git(join(dir, "repo"), "for-each-ref", "refs/harness/trial-save"), "");
  // Taking its own ref away again is no part of saving: work can be saved here all the same.
  const lock = join(dir, "repo/.git/packed-refs.lock");
  writeFileSync(lock, "");
  try { assert.equal(await repo.cannotSave(), null); } finally { rmSync(lock); }
  assert.equal(await repo.cannotSave(), null);
  assert.equal(git(join(dir, "repo"), "for-each-ref", "refs/harness/trial-save"), "", "the next trial takes away what that one had to leave");
  assert.equal(git(join(dir, "repo"), "worktree", "list").split("\n").length, 1);
  assert.deepEqual(readdirSync(join(dir, "work")).flatMap((d) => readdirSync(join(dir, "work", d))), []);
});

test("where work cannot be saved no agent starts, the owner is told, and work begins once it can", async (t) => {
  process.env.HARNESS_HOME = join(dir, "home"), mkdirSync(join(dir, "home"));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work2", landChecks: [], deploys: [], allowChecks: ["node --version"], rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  let built = 0, refuse = false;
  // A folder in the place of the trial's ref: Git itself refuses the last step, and names another commit each time.
  const ref = join(dir, "repo/.git/refs/harness/trial-save/in");
  const claude = { run: async (call: WorkerCall) => { if (call.mode === "build") { built += 1, writeFileSync(join(call.cwd, "a.txt"), `${built}`); if (refuse) writeFileSync(refuses, ""); } return { ok: true, tokens: 1, turns: 1, text: "made" }; }, steer: async () => true };
  const { start } = await import("../src/service.ts");
  writeFileSync(refuses, "");
  const { engine, queue, stop } = await start(join(dir, "harness.json"), { workers: { claude }, trialMs: 300 });
  t.after(async () => { rmSync(refuses, { force: true }); await stop(); });
  engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.txt"], checks: ["node --version"] }]);
  assert.deepEqual([needs(engine, queue).map((n) => n.id), engine.explain("s/a")], [["save"], "this computer refuses to save work"]);
  assert.match(status(engine, queue), /^Work waits until this computer can save it/);
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual([built, engine.store.one("select count(*) n from events where type = 'machine.cannot-save'")!.n], [0, 1], "tried again and again, and told once");
  mkdirSync(ref, { recursive: true }), writeFileSync(join(ref, "x"), "");
  rmSync(refuses);
  await until(() => engine.cannotSave?.includes("update-ref") === true);
  const first = engine.cannotSave;
  await until(() => engine.cannotSave !== first);
  assert.deepEqual([built, engine.store.one("select count(*) n from events where type = 'machine.cannot-save'")!.n], [0, 1], "other words for it are no news either");
  rmSync(join(dir, "repo/.git/refs/harness/trial-save"), { recursive: true });
  await until(() => built === 1);
  assert.deepEqual([engine.cannotSave, needs(engine, queue).filter((n) => n.id === "save")], [null, []]);
  await until(() => engine.store.one("select state from cars")?.state === "landed");

  // The same when it begins while an agent is at work: its check waits, and the agent has no second turn.
  refuse = true;
  engine.createSwarm("t", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["a.txt"], checks: ["node --version"] }]);
  await until(() => engine.store.one("select 1 from events where type = 'check.refused'") !== undefined);
  assert.deepEqual([needs(engine, queue).map((n) => n.id), built], [["save"], 2]);
  rmSync(refuses);
  await until(() => engine.store.one("select state from cars where task = 't/a'")?.state === "landed");
  assert.equal(built, 2);
});
