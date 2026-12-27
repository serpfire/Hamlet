// A land queue with a real git remote, a real clone and real checks, for queue.test.ts and the lists tests. Only the agents are scripted.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import type { Judge } from "../src/flaky.ts";
import { Checks } from "../src/checks.ts";
import type { Place } from "../src/far.ts";
import { Engine } from "../src/engine.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Runner } from "../src/runner.ts";
import { Sources, type Exec } from "../src/sources.ts";
import { Store } from "../src/store.ts";
import type { Landing } from "../src/zone.ts";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
type Act = (cwd: string, turn: number, prompt: string) => void;
type Script = Readonly<Record<string, Act>>;

export const put = (cwd: string, path: string, text: string): void => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
export const write = (path: string, text: string): Act => (cwd) => put(cwd, path, text);
export const task = (key: string, deps: string[] = [], files = [`${key}.txt`], checks = ["node -e 1"]) => ({ key, title: `Add ${key}`, brief: `do ${key}`, deps, files, checks });
export const states = (s: Store) => Object.fromEntries(s.all("select task, state from cars order by task").map((c) => [c.task.slice(2), c.state]));
// Passes only while bad.txt is absent.
export const NO_BAD = `node -e "process.exit(require('fs').existsSync('bad.txt') ? 1 : 0)"`;

/** A real git remote, a real clone and real checks; only the agents are scripted. */
export function rig(t: TestContext, config: (dir: string) => object, files: Record<string, string>, script: Script) {
  const dir = mkdtempSync(join(tmpdir(), "land-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const peer = join(dir, "peer");
  const land = (message: string, changes: Record<string, string>): void => {
    Object.entries(changes).forEach(([p, c]) => put(peer, p, c));
    git(peer, "add", "-A");
    git(peer, "commit", "-qm", message);
    git(peer, "push", "-q", "origin", "HEAD:main");
  };
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "peer");
  land("start", files);
  git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], ...config(dir) }));
  const project = readProject(join(dir, "harness.json"));
  const boot = (at = ":memory:", exec?: Exec, judge?: Judge, far: (repo: Repo) => Place[] = () => []) => {
    const store = new Store(at, () => 0);
    const engine = new Engine(store, project.rules);
    const repo = new Repo(project);
    const asked: { landing: Landing; what: string }[] = [];
    const checks = new Checks(store, repo, judge, async (_width, landing, _signal, what = "") => (asked.push({ landing, what }), () => {}), far(repo));
    const queue = new Queue(engine, repo, checks);
    engine.onDone = (id, nothing) => queue.join(id, nothing);
    const turns = new Map<string, number>();
    const sources = new Sources(engine, queue, repo, exec);
    const event = store.event.bind(store);
    store.event = (type, ref, data) => (event(type, ref, data), sources.heard(type, ref));
    const run = async (call: WorkerCall) => {
      const key = call.attempt.replace(/#.*/, "").replace(/^s\d*\//, "");
      turns.set(key, (turns.get(key) ?? 0) + 1);
      if (call.session === null) call.save(`session-${key}`);
      script[key](call.cwd, turns.get(key)!, call.prompt);
      return { ok: true, text: `${key} built`, tokens: 1, turns: 1 };
    };
    const ports = makePorts({ engine, project, repo, checks, workers: { claude: { run, steer: async () => false } } });
    return { store, engine, queue, turns, asked, runner: new Runner(engine, ports, { land: (e, signal) => queue.carry(e, signal), prove: (e, signal) => queue.prove(e, signal), line: (e, signal) => queue.line.fit(e, signal), early: (e, signal) => queue.line.early(e, signal), tell: (e) => sources.carry(e), unused: (e, signal) => queue.warn(e, signal), red: (e, signal) => queue.red.carry(e.key, signal), chat: async (e) => void engine.finish(e.key, () => {}) }), sources, repo };
  };
  const main = (path: string): string | null => {
    const listed = git(join(dir, "origin.git"), "ls-tree", "--name-only", "main", "--", path);
    return listed === "" ? null : git(join(dir, "origin.git"), "show", `main:${path}`);
  };
  return { dir, land, boot, main, git, log: () => git(join(dir, "origin.git"), "log", "--format=%s", "main").split("\n") };
}
