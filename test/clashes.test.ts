// Whether finished work still fits on main. It has to say what the land queue would find: a false clash costs a builder a turn and the
// tests again, and a missed one costs a whole batch.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";

const START = mkdtempSync(join(tmpdir(), "clashes-start-"));
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const TEXT = (middle: string): string => `top\n${middle}\nend\n`;
after(() => rmSync(START, { recursive: true, force: true }));
before(() => {
  git(START, "init", "-q", "--bare", "-b", "main", "origin.git"), git(START, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(START, "repo/a.txt"), TEXT("one")), writeFileSync(join(START, "repo/b.txt"), "one\n");
  git(join(START, "repo"), "add", "-A"), git(join(START, "repo"), "commit", "-qm", "start"), git(join(START, "repo"), "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(START, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work" }));
});

function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "clashes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(START, dir, { recursive: true });
  const at = join(dir, "repo"), start = (git(at, "remote", "set-url", "origin", join(dir, "origin.git")), git(at, "rev-parse", "HEAD"));
  /** A commit on another with these files, as a builder's work or as something on main. */
  const commit = (on: string, files: Record<string, string>): string => {
    git(at, "checkout", "-q", "--detach", on), Object.entries(files).forEach(([f, text]) => writeFileSync(join(at, f), text));
    return (git(at, "add", "-A"), git(at, "commit", "-qm", "x"), git(at, "rev-parse", "HEAD"));
  };
  /** Main as it is after these, each made anew as the land queue does: the same change with another id. */
  const main = (...files: Record<string, string>[]): void => {
    const other = commit(start, { "b.txt": "other work\n" });
    const head = files.reduce((on, f) => commit(on, f), other);
    git(at, "push", "-q", "-f", "origin", `${head}:main`), git(at, "fetch", "-q", "origin");
  };
  return { repo: new Repo(readProject(join(dir, "harness.json"))), start, commit, main };
}

test("work built on a task that landed meanwhile does not clash with that task", async (t) => {
  const { repo, start, commit, main } = rig(t), base = commit(start, { "a.txt": TEXT("base") }), mine = commit(base, { "a.txt": TEXT("base and mine") });
  main({ "a.txt": TEXT("base") });
  assert.deepEqual(await repo.clashes(mine), []);
});

test("work built on a task that has not landed yet fits, with that task before it", async (t) => {
  const { repo, start, commit, main } = rig(t), base = commit(start, { "a.txt": TEXT("base") }), mine = commit(base, { "a.txt": TEXT("base and mine") });
  main();
  assert.deepEqual(await repo.clashes(mine, [base]), []);
});

test("a real clash is found, with and without a task it builds on, landed or not", async (t) => {
  const { repo, start, commit, main } = rig(t), base = commit(start, { "a.txt": TEXT("base") }), mine = commit(base, { "a.txt": TEXT("base and mine") }), alone = commit(start, { "a.txt": TEXT("mine") });
  main({ "a.txt": TEXT("theirs") });
  assert.deepEqual(await repo.clashes(alone), ["a.txt"], "built on nothing");
  assert.deepEqual(await repo.clashes(mine, [base]), ["a.txt"], "what it builds on does not fit itself");
  const both = commit(start, { "0.txt": "base\n" }), over = commit(both, { "a.txt": TEXT("mine") });
  main({ "0.txt": "theirs\n", "a.txt": TEXT("theirs") });
  assert.ok((await repo.clashes(over, [both])).includes("a.txt"), "a clash of its own is not hidden by one of what it builds on");
  main({ "a.txt": TEXT("base") }, { "a.txt": TEXT("base, then theirs") });
  assert.deepEqual(await repo.clashes(mine), ["a.txt"], "its base landed, and then someone changed the same line");
  main({ "a.txt": TEXT("base") }, { "a.txt": TEXT("one") });
  assert.deepEqual(await repo.clashes(mine), ["a.txt"], "its base landed and was taken out again");
});

test("work that touches other lines fits", async (t) => {
  const { repo, start, commit, main } = rig(t);
  main({ "a.txt": TEXT("theirs") });
  assert.deepEqual(await repo.clashes(commit(start, { "c.txt": "new\n" })), []);
});

test("a worktree is made, and main fetched, while another Git is only half done writing down a worktree of its own", async (t) => {
  const { repo, start, commit, main } = rig(t), half = join(repo.project.repo, ".git/worktrees/half");
  main({ "a.txt": TEXT("newer") });
  const newest = git(repo.project.repo, "rev-parse", "origin/main");
  commit(start, { "a.txt": TEXT("else") }), git(repo.project.repo, "update-ref", "refs/remotes/origin/main", start);
  // What `git worktree add` has written at that moment: the last file is there and still empty.
  mkdirSync(half, { recursive: true });
  for (const [f, text] of Object.entries({ gitdir: join(half, "gone/.git"), locked: "initializing", HEAD: start, commondir: "" })) writeFileSync(join(half, f), text);
  assert.throws(() => git(repo.project.repo, "worktree", "add", "--detach", join(half, "../../other"), start), /half\/commondir/, "Git itself gives up there");
  const whole = setTimeout(() => writeFileSync(join(half, "commondir"), "../..\n"), 400);
  t.after(() => clearTimeout(whole));
  const [made, fetched] = await Promise.all([repo.at("one", start), repo.fetchMain()]);
  assert.deepEqual([git(made, "rev-parse", "HEAD"), fetched], [start, newest]);
});
