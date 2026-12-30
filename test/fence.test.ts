import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { Bench } from "../src/bench.ts";
import { guarded } from "../src/exec.ts";
import { readProject, type Project } from "../src/project.ts";
import { Repo } from "../src/repo.ts";

const temp = (t: TestContext): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fence-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const never = new AbortController().signal;

async function rig(t: TestContext, setup: string[] = [], writes: string[] = []) {
  const dir = temp(t), repo = join(dir, "repo");
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(repo, "a.txt"), "one");
  git(repo, "add", "a.txt"), git(repo, "commit", "-qm", "x"), git(repo, "push", "-q", "origin", "HEAD:main");
  const project = { repo, work: join(dir, "work"), remote: "origin", main: "main", setup, setupWrites: writes, follow: [], room: {} } as unknown as Project, it = new Repo(project);
  return { dir, repo, it, bench: new Bench(it), path: (await it.open("s/a", [])).path };
}

test("a command in the fence reads none of the sign-ins that a home folder holds", (t) => {
  const home = temp(t), work = join(home, "work");
  mkdirSync(work);
  const files = [".ssh/id", ".aws/credentials", ".azure/token", ".kube/config", ".docker/config.json", ".gnupg/key", ".git-credentials", ".netrc", ".npmrc", ".config/gh/hosts.yml", ".config/git/credentials",
    ".claude.json", ".claude/.credentials.json", ".codex/auth.json", ".zsh_history", "Library/Keychains/x.db", "Library/Application Support/Google/Chrome/Default/Cookies", "Library/Safari/History.db"];
  for (const f of [...files, "plain.txt"]) (mkdirSync(dirname(join(home, f)), { recursive: true }), writeFileSync(join(home, f), "SEEN"));
  // The list is made from the home folder when it is loaded, so it is asked by a process whose home is the one above.
  const ask = `import { spawnSync } from "node:child_process"; import { guarded } from ${JSON.stringify(join(import.meta.dirname, "../src/exec.ts"))};
    for (const f of JSON.parse(process.argv[1])) { const [c, a] = guarded("/bin/cat", [f], process.argv[2]); if (String(spawnSync(c, a).stdout) === "SEEN") console.log(f); }`;
  const seen = execFileSync(process.execPath, ["--input-type=module", "-e", ask, JSON.stringify([...files, "plain.txt"].map((f) => join(home, f))), work], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.deepEqual(seen.trim().split("\n"), [join(home, "plain.txt")], "only the file that is no sign-in is read, which shows that the others were there to be read");
});

test("a sign-in is not read either where the owner moved Claude's or Codex's folder", (t) => {
  const home = temp(t), work = join(home, "work"), env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, "c"), CODEX_HOME: join(home, "link") };
  const files = ["c/.credentials.json", "c/.claude.json", "c/history.jsonl", "x/auth.json", "c/plain.txt"].map((f) => join(home, f));
  mkdirSync(work);
  for (const f of files) (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, "SEEN"));
  symlinkSync(join(home, "x"), join(home, "link"));
  const ask = `import { spawnSync } from "node:child_process"; import { guarded } from ${JSON.stringify(join(import.meta.dirname, "../src/exec.ts"))};
    for (const f of JSON.parse(process.argv[1])) { const [c, a] = guarded("/bin/cat", [f], process.argv[2]); if (String(spawnSync(c, a).stdout) === "SEEN") console.log(f); }`;
  assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", ask, JSON.stringify([...files, join(home, "link/auth.json")]), work], { encoding: "utf8", env }).trim(), join(home, "c/plain.txt"));
});

test("Git goes by the folder this service made, whatever a worktree says of its own", async (t) => {
  const { it, path, repo } = await rig(t);
  writeFileSync(join(path, "a.txt"), "two");
  const tree = await it.snapshot("s/a");
  rmSync(join(path, ".git"));
  git(path, "init", "-q");
  assert.equal(await it.snapshot("s/a"), tree, "the repository put in its place is not used");
  assert.match(git(repo, "cat-file", "-t", tree), /tree/, "and what is kept goes to the real one");
  await assert.rejects(it.git(join(dirname(path), "stranger"), "status"), /not a worktree of this repo/);
});

test("a program that Git starts in a worktree is in the fence, and cannot change how Git works outside it", async (t) => {
  const { it, path, repo, dir } = await rig(t), out = join(dir, "outside.txt");
  // An alias stands for any program that Git could be made to start.
  for (const at of [join(repo, ".git/config"), join(repo, ".git/hooks/pre-push")]) await assert.rejects(it.git(path, "-c", `alias.x=!echo bad >> "${at}"`, "x"), /not permitted|read-only file system/i, at);
  assert.equal(readFileSync(join(repo, ".git/config"), "utf8").includes("bad"), false);
  assert.equal(existsSync(join(repo, ".git/hooks/pre-push")) || existsSync(out), false);
});

test("a repo's hooks do not run for the service's own commits", async (t) => {
  const { it, path, repo } = await rig(t), said = join(path, "hooked");
  writeFileSync(join(repo, ".git/hooks/post-index-change"), `#!/bin/sh\ntouch "${said}"\n`, { mode: 0o755 });
  writeFileSync(join(path, "a.txt"), "three");
  await it.snapshot("s/a");
  assert.equal(existsSync(said), false);
});

test("a project's setup writes in its own worktree and nowhere else", async (t) => {
  const { bench, path, dir } = await rig(t, ["node setup.mjs"]), out = join(process.env.HOME!, `.fence-test-${process.pid}`);
  t.after(() => rmSync(out, { force: true }));
  writeFileSync(join(path, "setup.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync("made.txt", "x"); try { writeFileSync(${JSON.stringify(out)}, "x"); } catch (e) { writeFileSync("refused.txt", e.code); }`);
  assert.equal(await bench.setUp(path, never), null);
  assert.deepEqual([existsSync(join(path, "made.txt")), readFileSync(join(path, "refused.txt"), "utf8"), existsSync(out)], [true, process.platform === "darwin" ? "EPERM" : "EROFS", false], dir);
});

test("what is open can hold a part that stays shut", (t) => {
  const dir = temp(t), shut = join(dir, "shut");
  mkdirSync(shut);
  const write = (at: string): number | null => { const [c, a] = guarded("/usr/bin/touch", [at], dir, false, [], [shut]); return spawnSync(c, a).status; };
  assert.deepEqual([write(join(dir, "a")), write(join(shut, "a"))], [0, 1]);
});

test("a setup writes in a shared folder only when the project's settings name it", async (t) => {
  // In the home folder, since temp folders are always open.
  const shared = mkdtempSync(join(process.env.HOME!, ".fence-test-")), made = join(shared, "set");
  t.after(() => rmSync(shared, { recursive: true, force: true }));
  for (const [writes, there] of [[[], false], [[shared], true]] as const) {
    const { bench, path } = await rig(t, ["node setup.mjs"], [...writes]);
    writeFileSync(join(path, "setup.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(made)}, "x");`);
    assert.equal((await bench.setUp(path, never)) === null, there);
    assert.equal(existsSync(made), there);
  }
  const settings = join(temp(t), "harness.json"), read = (setupWrites: unknown) => (writeFileSync(settings, JSON.stringify({ name: "t", repo: "r", work: "w", setupWrites })), readProject(settings));
  for (const bad of [["/"], ["/Users/me"], ["packages"], ["/Users/me/a/../.."], "x"]) assert.throws(() => read(bad), /setupWrites/, JSON.stringify(bad));
  assert.deepEqual(read(["/Users/me/packages"]).setupWrites, ["/Users/me/packages"]);
});
