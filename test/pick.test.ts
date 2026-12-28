import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Repo } from "../src/repo.ts";

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

test("a commit that is there already is passed over, one that began empty is kept, and one that conflicts is not taken", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pick-"))), repo = join(dir, "repo");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  const commit = (file: string, text: string, name: string): string => (writeFileSync(join(repo, file), text), git(repo, "add", "."), git(repo, "commit", "-qm", name), git(repo, "rev-parse", "HEAD"));
  const first = commit("a.txt", "one", "first");
  git(repo, "push", "-q", "origin", "HEAD:main");
  const there = commit("a.txt", "two", "there"), next = commit("b.txt", "b", "next");
  git(repo, "commit", "-q", "--allow-empty", "-m", "empty");
  const empty = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "--detach", first);
  const other = commit("a.txt", "three", "other");
  // The same change by another commit, so Git has to find out that nothing of it is left.
  git(repo, "checkout", "-q", "--detach", first), commit("c.txt", "c", "before"), git(repo, "cherry-pick", there);
  const at = git(repo, "rev-parse", "HEAD"), it = new Repo({ repo, work: join(dir, "work"), remote: "origin", main: "main", setup: [], room: {} } as never);
  const { path, head } = await it.stack("s", at, [there, next, empty]);
  assert.deepEqual(git(path, "log", "--format=%s", `${at}..${head}`).split("\n"), ["empty", "next"]);
  assert.equal(git(path, "status", "--porcelain", "--untracked-files=no"), "", "and nothing is left half done");
  assert.equal(readFileSync(join(path, "a.txt"), "utf8"), "two");
  assert.equal((await it.stack("s2", at, [other])).head, null);
});
