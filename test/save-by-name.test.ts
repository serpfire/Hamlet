// A machine may have a guard around Git that refuses to stage a whole tree at once. Work is saved there all the same.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { Repo } from "../src/repo.ts";

const PATH = process.env.PATH!, dir = realpathSync(mkdtempSync(join(tmpdir(), "by-name-"))), repo = join(dir, "repo"), log = join(dir, "adds.log"), gone = join(dir, "goes-away"), back = join(dir, "comes-back");
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", maxBuffer: 50_000_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (at: string, files: Readonly<Record<string, string>>): void => Object.entries(files).forEach(([f, text]) => (mkdirSync(dirname(join(at, f)), { recursive: true }), writeFileSync(join(at, f), text)));
const STARTED = { "same.txt": "same", "edit.txt": "one", "gone.txt": "gone", "old name.txt": "a text that moves\n".repeat(9), "folder/in.txt": "in", "turns": "a file", "was/in.txt": "x", ".gitignore": "*.log\nout/\n", "out/kept.txt": "tracked, though ignored" };
let it: Repo;

/** What a task's saved work holds against its base, as `git diff --name-status` says it. */
async function saved(task: string, change: (path: string) => void): Promise<string[]> {
  const { path, base } = await it.open(task, []);
  change(path);
  assert.deepEqual(await it.strays(task, base, ["**"]), [], "all of it is the task's own");
  const sha = await it.seal(task, base, "work");
  assert.equal(git(path, "status", "--porcelain"), "", "nothing is left behind");
  return sha === null ? [] : git(path, "-c", "core.quotepath=off", "diff", "--name-status", "--no-renames", "-z", base, sha).split("\0").filter(Boolean).reduce<string[]>((all, s, i, a) => (i % 2 === 0 ? [...all, `${s} ${a[i + 1]}`] : all), []).sort();
}

before(() => {
  // The first Git there is now goes on doing the work: this one only says no, and notes each add.
  const real = PATH.split(delimiter).map((p) => join(p, "git")).find((p) => existsSync(p))!, bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh
adds= names=
for a in "$@"; do
  # A file that goes between the look at what changed and the add, as a dev server's own files do.
  if [ -n "$adds" ] && [ -e '${gone}' ]; then rm -f "$(cat '${gone}')" '${gone}'; fi
  if [ -n "$adds" ] && [ -e '${back}' ]; then echo "back again" > "$(cat '${back}')"; rm -f '${back}'; fi
  if [ -n "$names" ]; then case "$a" in :*) ;; *[[*?]*) echo "guard: refused '$a': it may be a pattern" >&2; exit 2 ;; esac; continue; fi
  if [ -n "$adds" ]; then case "$a" in --) names=1 ;; --all|-A|-u|.) echo "guard: refused '$a': it stages every change in the tree" >&2; exit 2 ;; esac; fi
  case "$a" in worktree) break ;; add|rm) adds=1 ;; esac
done
[ -n "$adds" ] && echo $# >> '${log}'
# With the PATH there was, since a Git that is itself a guard may look for its own files by it.
PATH='${PATH}' exec '${real}' "$@"
`);
  chmodSync(join(bin, "git"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  put(repo, STARTED);
  git(repo, "add", "--force", "--", ...Object.keys(STARTED)), git(repo, "commit", "-qm", "first"), git(repo, "push", "-q", "origin", "HEAD:main");
  it = new Repo({ repo, work: join(dir, "work"), remote: "origin", main: "main", setup: [], room: {}, follow: [] } as never);
});
after(() => {
  process.env.PATH = PATH;
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

test("the guard of this test refuses a whole tree, as the one it stands for does", () => {
  assert.throws(() => git(repo, "add", "--all"), /guard: refused '--all'/);
});

test("new, changed, deleted and renamed files are saved, and an ignored one is not", async () => {
  assert.deepEqual(await saved("s/kinds", (at) => {
    put(at, { "edit.txt": "two", "new.txt": "new", "deep/er/new.txt": "new", "debug.log": "ignored", "out/new.txt": "ignored", "out/kept.txt": "changed" });
    rmSync(join(at, "gone.txt")), renameSync(join(at, "old name.txt"), join(at, "new name.txt"));
  }), ["A deep/er/new.txt", "A new name.txt", "A new.txt", "D gone.txt", "D old name.txt", "M edit.txt", "M out/kept.txt"]);
});

test("a file that became a folder is saved, and a folder that became a file", async () => {
  assert.deepEqual(await saved("s/swap", (at) => {
    rmSync(join(at, "turns")), put(at, { "turns/in.txt": "now a folder" });
    rmSync(join(at, "was"), { recursive: true }), put(at, { was: "now a file" });
  }), ["A turns/in.txt", "A was", "D turns", "D was/in.txt"]);
});

test("a link in place of a folder is saved as the link", async () => {
  assert.deepEqual(await saved("s/link", (at) => {
    rmSync(join(at, "was"), { recursive: true }), symlinkSync("folder", join(at, "was"));
  }), ["A was", "D was/in.txt"]);
});

test("a link in place of a folder is saved too when a look had staged the folder's files before", async () => {
  const { path, base } = await it.open("s/looked", []);
  put(path, { "was/in.txt": "edited", "fresh/in.txt": "new" });
  await it.snapshot("s/looked");
  for (const f of ["was", "fresh"]) rmSync(join(path, f), { recursive: true }), symlinkSync("folder", join(path, f));
  const sha = (await it.seal("s/looked", base, "work"))!;
  assert.deepEqual(git(path, "diff", "--name-status", "--no-renames", base, sha).split("\n"), ["A\tfresh", "A\twas", "D\twas/in.txt"]);
  assert.equal(readFileSync(join(path, "folder/in.txt"), "utf8"), "in", "what the link leads to is left as it is");
});

test("a name is taken as it is, whatever is in it", async () => {
  const names = ["with space.txt", " leads.txt", "ends ", "-dash.txt", "--all", "*.txt", "[ab].txt", "pages/[id].vue", "a?.txt", ":(exclude)x", ":!x", "!x", "#x", "café.txt", "日本語.txt", "📄.txt", 'quo"te', "back\\slash", "new\nline"];
  assert.deepEqual(await saved("s/names", (at) => put(at, Object.fromEntries(names.map((n) => [n, "text"])))), names.map((n) => `A ${n}`).sort());
});

test("what its agent staged itself is saved too, a deletion and a rename with it", async () => {
  assert.deepEqual(await saved("s/staged", (at) => {
    put(at, { "edit.txt": "two", "new.txt": "new", "later.txt": "later" });
    git(at, "add", "--", "edit.txt", "new.txt"), git(at, "rm", "-q", "gone.txt"), git(at, "mv", "old name.txt", "new name.txt"), git(at, "add", "--intent-to-add", "--", "later.txt");
    put(at, { "edit.txt": "three" }), rmSync(join(at, "new.txt"));
  }), ["A later.txt", "A new name.txt", "D gone.txt", "D old name.txt", "M edit.txt"]);
});

test("a file that goes away while the work is saved does not stop the rest", async () => {
  assert.deepEqual(await saved("s/brief", (at) => {
    put(at, { "new.txt": "new", "passing.tmp": "soon gone" });
    writeFileSync(gone, join(at, "passing.tmp"));
  }), ["A new.txt"]);
  assert.equal(existsSync(gone), false, "it did go away meanwhile");
});

test("a file that comes back while the work is saved is saved as it is now", async () => {
  assert.deepEqual(await saved("s/back", (at) => {
    rmSync(join(at, "edit.txt")), rmSync(join(at, "gone.txt"));
    writeFileSync(back, join(at, "edit.txt"));
  }), ["D gone.txt", "M edit.txt"]);
  assert.equal(existsSync(back), false, "it did come back meanwhile");
});

test("work with no change in it is no work, and Git is asked to add nothing", async () => {
  const count = (): number => Number(execFileSync("wc", ["-l", log], { encoding: "utf8" }).trim().split(" ")[0]), was = count();
  assert.deepEqual(await saved("s/none", () => {}), []);
  assert.equal(count(), was);
});

test("more files than one command line holds are saved, their names whole", async () => {
  const names = Array.from({ length: 6000 }, (_, i) => `many/${"é".repeat(90)}-${i}.txt`);
  assert.ok(names.reduce((n, f) => n + Buffer.byteLength(f), 0) > 1_048_576, "a Mac takes 1 MB in all");
  assert.deepEqual(await saved("s/many", (at) => put(at, Object.fromEntries(names.map((n) => [n, "x"])))), names.map((n) => `A ${n}`).sort());
});

test("conflicts are settled as the files stand, for the agent that is to end them", async () => {
  const { path, base } = await it.open("s/clash", []);
  put(path, { "edit.txt": "theirs" }), rmSync(join(path, "gone.txt"));
  const sha = (await it.seal("s/clash", base, "theirs"))!;
  put(repo, { "edit.txt": "ours", "gone.txt": "changed meanwhile" });
  git(repo, "add", "--", "edit.txt", "gone.txt"), git(repo, "commit", "-qm", "ours"), git(repo, "push", "-q", "origin", "HEAD:main");
  const again = await it.redo("s/clash", sha, []);
  assert.equal(again.fits, false);
  assert.equal(git(again.path, "ls-files", "--unmerged"), "");
  assert.deepEqual(await it.marked("s/clash", again.base), ["edit.txt"]);
});
