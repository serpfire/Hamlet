// What the tests of rulings share: a small project with a rule of its own, and a Hamlet that works on it. The tests stand in two files,
// since one took more than its 10 seconds.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { Checks } from "../src/checks.ts";
import { Engine } from "../src/engine.ts";
import { needs } from "../src/needs.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Queue } from "../src/queue.ts";
import { Repo } from "../src/repo.ts";
import { Rulings } from "../src/rulings.ts";
import { Runner } from "../src/runner.ts";
import { Store } from "../src/store.ts";

// Stands for the project's own rule: it reads the change, and asks by what is in it.
const RULE = `for f in $(git diff --name-only "$1" "$2"); do git show "$2:$f" | grep -q DELETE && { echo "ask: deletes-data $f — adds 1 line with DELETE"; bad=1; }; git show "$2:$f" | grep -q login && { echo "ask: auth $f — changes the sign-in path"; bad=1; }; done; [ -z "\${bad:-}" ] && echo "no ask" || exit 1`;
export const ASKS = { script: "rule.sh", classes: { auth: { part: "access", clear: true }, "deletes-data": { part: "data", clear: false }, outbound: null }, migrations: ["db/**"] };

export function rig(t: TestContext, writes: Record<string, (turn: number) => string>, judge: (prompt: string) => object, extra: object = {}, files: Record<string, string> = {}) {
  const file = (id: string): string => files[id] ?? id.slice(2);
  const dir = mkdtempSync(join(tmpdir(), "rulings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (cwd: string, path: string, text: string): void => (mkdirSync(dirname(join(cwd, path)), { recursive: true }), writeFileSync(join(cwd, path), text));
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
  put(join(dir, "repo"), "rule.sh", RULE);
  git(join(dir, "repo"), "add", "-A"), git(join(dir, "repo"), "commit", "-qm", "start"), git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node"], asks: ASKS, rules: { oneWay: { touches: [], paths: ["guard/**"] } }, reviewers: [{ name: "reads", provider: "claude", focus: "", paths: [] }, { name: "guard", provider: "claude", focus: "", paths: [], guards: true }], ...extra }));
  const project = readProject(join(dir, "harness.json"));
  let now = 1000;
  const store = new Store(":memory:", () => now), engine = new Engine(store, project.rules), repo = new Repo(project), checks = new Checks(store, repo), queue = new Queue(engine, repo, checks);
  engine.onDone = (id, nothing) => queue.join(id, nothing);
  const turns = new Map<string, number>(), asked: string[] = [], read: string[] = [], lines: string[] = [];
  const run = async (call: WorkerCall) => {
    if (call.mode === "review") {
      const second = /:judge-/.test(call.attempt);
      (second ? asked : read).push(second ? call.prompt : call.attempt);
      return { ok: true, tokens: 1, turns: 1, text: JSON.stringify(second ? judge(call.prompt) : { findings: [] }) };
    }
    const key = call.attempt.replace(/#.*/, ""), n = (turns.get(key) ?? 0) + 1;
    turns.set(key, n), put(call.cwd, file(key), writes[key](n));
    return { ok: true, tokens: 1, turns: 1, text: "built" };
  };
  const ports = makePorts({ engine, project, repo, checks, workers: { claude: { run, steer: async () => false } } });
  const rulings = new Rulings(engine, queue, repo, ports.reviews);
  const chat = async (e: any) => (lines.push(JSON.parse(e.data).text), engine.finish(e.key, () => {}));
  const runner = new Runner(engine, ports, { land: (e, s) => queue.carry(e, s), prove: (e, s) => queue.prove(e, s), line: (e, s) => queue.line.fit(e, s), early: (e, s) => queue.line.early(e, s), judge: (e, s) => rulings.carry(e, s), chat });
  engine.createSwarm("s", "g", Object.keys(writes).map((id) => ({ key: id.slice(2), title: `Do ${id}`, brief: "b", deps: [], files: [file(id)], checks: ["node -e 1"] })));
  const state = (id: string) => store.one("select state from cars where task = ?", id)?.state;
  const owner = (text: string, from = "owner", on?: string) => store.event("chat.line", "orchestrator", { from, text, ...(on ? { on } : {}) });
  return { dir, store, engine, queue, repo, rulings, runner, state, owner, asked, read, lines, needs: () => needs(engine, queue), later: () => (now += 3_600_000) };
}
export const yes = () => ({ ok: true, why: "it only refuses more" }), no = () => ({ ok: false, why: "it lets a new group in" });
