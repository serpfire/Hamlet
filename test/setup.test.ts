import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Bench } from "../src/bench.ts";
import { Checks } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { Looks } from "../src/look.ts";
import { makePorts } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

test("a worktree has its packages before its agent or its preview starts, also once it is made again", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "setup-")), repoDir = join(dir, "repo"), log = join(dir, "log");
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(repoDir, ".gitignore"), "packages.cjs\n");
  // The server cannot start without what the setup makes, as vite could not.
  writeFileSync(join(repoDir, "server.cjs"), `require("./packages.cjs"); require("http").createServer((q, s) => s.end("up")).listen(process.argv[2], "127.0.0.1")`);
  writeFileSync(join(repoDir, "make.cjs"), `const fs = require("fs"); fs.appendFileSync(process.argv[2], "once\\n"); setTimeout(() => fs.writeFileSync("packages.cjs", ""), 200)`);
  git(repoDir, "add", "-A");
  git(repoDir, "commit", "-qm", "start");
  git(repoDir, "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", setup: [`node make.cjs ${log}`], preview: { run: "node server.cjs PORT", sizes: ["800x600"] } }));
  const project = readProject(join(dir, "harness.json")), engine = new Engine(new Store(":memory:", () => 0), project.rules), repo = new Repo(project), looks = new Looks(engine, repo);
  t.after(async () => (await looks.close(), rmSync(dir, { recursive: true, force: true })));
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const runs = (): number => readFileSync(log, "utf8").trim().split("\n").length;
  const up = async (): Promise<string> => fetch(`http://127.0.0.1:${await looks.address("s/a")}/`).then((r) => r.text());

  const { path } = await repo.open("s/a", []);
  const [said] = await Promise.all([up(), new Bench(repo).setUp(path, new AbortController().signal)]);
  assert.equal(said, "up");
  assert.equal(runs(), 1, "two that ask at once share one setup");

  looks.end("s/a");
  await repo.redo("s/a", git(path, "rev-parse", "HEAD").trim(), []);
  assert.equal(existsSync(join(path, "packages.cjs")), false);
  assert.equal(await up(), "up");
  assert.equal(runs(), 2);

  looks.end("s/a");
  await repo.redo("s/a", git(path, "rev-parse", "HEAD").trim(), []);
  let there = false;
  const run = async () => ((there = existsSync(join(path, "packages.cjs"))), { ok: true, text: "done", tokens: 1, turns: 1 });
  const ports = makePorts({ engine, project, repo, checks: new Checks(engine.store, repo), workers: { claude: { run, steer: async () => false } } });
  await ports.turn({ key: "k", attempt: "s/a#1", task: "s/a", swarm: "s", provider: "claude", turn: 1, first: true, resumed: false, title: "A", brief: "b", files: ["a"], checks: ["true"], messages: [] }, new AbortController().signal);
  assert.equal(there, true, "its agent starts with the packages in place");
});
