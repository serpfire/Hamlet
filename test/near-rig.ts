// A whole Hamlet for near.test.ts and near-moved.test.ts, with a repository of its own and a builder that is a script.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
export const put = (at: string, files: Readonly<Record<string, string>>): void => Object.entries(files).forEach(([path, text]) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text)));
export const says = (what: string): string => `import { readFileSync, existsSync } from "node:fs";\nimport { test } from "node:test";\nconst text = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");\ntest("it holds", () => { if (!(${what})) throw new Error("it does not hold"); });\n`;

/** A Hamlet whose project runs every test in guards/ before a review. `turn` writes the builder's files, by the number of its turn. */
export async function hamlet(t: TestContext, main: Readonly<Record<string, string>>, turn: (n: number, at: string, land: (files: Readonly<Record<string, string>>) => void) => void) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "near-"))), repo = join(dir, "repo"), other = join(dir, "other");
  process.env.HARNESS_HOME = join(dir, "home");
  const { start } = await import("../src/service.ts");
  mkdirSync(join(dir, "home")), git(dir, "init", "--quiet", "--bare", "--initial-branch=main", "origin.git"), git(dir, "clone", "--quiet", "origin.git", "repo"), git(dir, "clone", "--quiet", "origin.git", "other");
  const land = (at: string) => (files: Readonly<Record<string, string>>): void => (put(at, files), git(at, "add", "."), git(at, "commit", "--quiet", "-m", "x"), git(at, "push", "--quiet", "origin", "HEAD:main"));
  land(repo)({ "own.test.mjs": says("true"), "guards.mjs": 'import { spawnSync } from "node:child_process";\nprocess.exitCode = spawnSync("node", ["--test", "guards/*.test.mjs"], { stdio: "inherit" }).status;\n', ...main });
  git(other, "pull", "--quiet", "origin", "main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["node --test"], tests: [{ under: "", run: "node --test FILE" }], planning: { near: "node guards.mjs" }, rules: { providers: { claude: 2 } }, room: { loadPerCore: 1000, freeMemory: 0 } }));
  const prompts: string[] = [];
  const claude = { steer: async () => true, run: async (call: { mode: string; cwd: string; prompt: string }) => {
    if (call.mode === "build") prompts.push(call.prompt), turn(prompts.length, call.cwd, land(other));
    return { ok: true, tokens: 1, turns: 1, text: "made" };
  } };
  const service = await start(join(dir, "harness.json"), { workers: { claude } }), { store } = service.engine;
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  service.engine.createSwarm("s", "g", [{ key: "a", title: "a", brief: "b", deps: [], files: ["**"], checks: ["node --test own.test.mjs"] }]);
  for (let i = 0; i < 400 && store.one("select state from cars")?.state !== "landed"; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.one("select state from cars")?.state, "landed");
  return { prompts, ended: store.all("select data from events where type = 'near.ended' order by seq").map((e) => JSON.parse(e.data)) };
}
