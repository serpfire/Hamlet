// A made-up Hamlet that is installed as a clone of its own, with made-up agents that build a change to it.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock } from "node:test";
import { callTool } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { keepTools } from "../src/keep.ts";
import { Learning } from "../src/learn.ts";
import type { Loop } from "../src/loop.ts";
import { metered, ModelUses } from "../src/model-use.ts";
import type { WorkerCall } from "../src/ports.ts";
import { Progress } from "../src/progress.ts";
import { Store } from "../src/store.ts";
import { put } from "./queue-rig.ts";

export const TOP = realpathSync(mkdtempSync(join(tmpdir(), "self-"))), MADE = join(TOP, "made");
// A folder no agent can read. The test that reads it can run only outside the fence.
process.env.HARNESS_HOME = join(TOP, "home");
delete process.env.HARNESS_AGAIN;
export const { HOLDS, MOST, SelfBuild, touches } = await import("../src/self-build.ts");
const { guarded } = await import("../src/exec.ts");
after(() => rmSync(TOP, { recursive: true, force: true, maxRetries: 3 }));

export const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
export const commit = (cwd: string, files: Record<string, string>): string => (Object.entries(files).forEach(([f, x]) => put(cwd, f, x)), git(cwd, "add", "-A"), git(cwd, "commit", "-qm", "x"), git(cwd, "rev-parse", "HEAD"));
export const check = (what: string, is: string): string => `import assert from "node:assert/strict";\nimport { existsSync, readFileSync } from "node:fs";\nimport { test } from "node:test";\nimport { a } from "../src/a.ts";\ntest("${what}", () => assert.ok(${is}));\n`;
mkdirSync(MADE), mkdirSync(join(TOP, "home")), writeFileSync(join(TOP, "home/open"), "SEEN");
git(MADE, "init", "-q", "-b", "main");
commit(MADE, { ".gitignore": "node_modules/\n", "package.json": '{ "type": "module" }\n', "package-lock.json": "{}\n", "src/a.ts": "export const a: number = 1;\n", "src/exec.ts": "export {};\n", "src/self-build.ts": "export {};\n", "test/a.test.ts": check("a", "a > 0") });
// It is read, not only looked for: the fence of macOS hides what is in a file, and not that it is there.
const open = `(() => { try { return readFileSync(${JSON.stringify(join(TOP, "home/open"))}, "utf8") === "SEEN"; } catch { return false; } })()`;
/** Two that need what no agent can reach. In the fence one fails, with the change and without it, and the other leaves its test out. */
export const OUT = { "test/out.test.ts": check("out", `a < 5 && ${open}`), "test/part.test.ts": check("part", "a < 5").replace('"part", ', `"part", { skip: !${open} }, `) };
// The fence has a /tmp of its own, and in some containers that is where Node is.
if (process.execPath.startsWith("/tmp/")) (copyFileSync(process.execPath, join(TOP, "node")), (process.execPath = join(TOP, "node")));
const [program, args] = guarded(process.execPath, ["-v"], MADE);
export const skip = spawnSync(program, [...args]).status === 0 ? false : "no fence can run here";

type Say = Readonly<{ findings?: object[]; loosens?: string | null }>;
export const wait = async (is: () => boolean): Promise<void> => { while (!is()) await new Promise((ok) => setTimeout(ok, 5)); };
export const worse = { severity: "serious", file: "src/a.ts", line: 1, problem: "It is wrong.", harm: "It breaks." };
/** What Hamlet printed. The tests run side by side, so each looks for its own folder in it. */
export const printed: string[] = [];
for (const how of ["error", "log"] as const) mock.method(console, how, (...all: unknown[]) => void printed.push(all.join(" ")));
/** `turns` are what the builder does, one after the other, and `readings` what the reader finds. */
export function rig(turns: ((call: WorkerCall, signal: AbortSignal) => unknown)[], readings: Say[] = [], more: Record<string, string> = {}) {
  const dir = mkdtempSync(join(TOP, "r-")), app = join(dir, "app"), calls: WorkerCall[] = [];
  let now = 60_000, restarts = 0;
  cpSync(MADE, app, { recursive: true });
  mkdirSync(join(app, "node_modules"));
  if (Object.keys(more).length > 0) commit(app, more);
  const store = new Store(":memory:", () => (now += 1)), engine = new Engine(store, RULES), learning = new Learning(engine), progress = new Progress(store, learning), uses = new ModelUses(join(dir, "uses.jsonl"), store.now);
  const run = async (call: WorkerCall, signal: AbortSignal) => {
    calls.push(call);
    if (call.session === null) call.save("s1");
    const text = call.mode === "build" ? await turns.shift()!(call, signal) : JSON.stringify({ findings: [], loosens: null, ...readings.shift() });
    return { ok: true, tokens: 1000, turns: 1, text: String(text ?? "Hamlet has two now.") };
  };
  const loop = { engine, learning, progress, uses, project: { name: "t", repo: dir, work: join(dir, "work"), models: { claude: "some-model" } }, workers: (meter: any) => metered({ claude: { run, steer: async () => false } }, meter) } as unknown as Loop;
  const self = SelfBuild.of(loop, app, () => void (restarts += 1))!, tools = { ...self.tools(), ...keepTools(loop) }, id = learning.suggest("Have two", "One is too few");
  learning.settle(id, "accepted", "owner", "yes");
  const stage = (): string[] => { const s = progress.builds.stages().get(id); return s ? [s.stage, s.note ?? ""] : []; };
  /** Whether what runs before a change goes in has begun. */
  const testing = (): boolean => existsSync(join(dir, "work/self/trees.noindex/self-put"));
  return { dir, app, calls, testing, store, engine, learning, progress, uses, loop, self, tools, id, stage, restarts: () => restarts, head: () => git(app, "rev-parse", "HEAD"), later: (ms: number) => (now += ms),
    page: async () => ((await self.page(new URLSearchParams({ build: String(id) }))) as any).build, tap: (tool: string, more: object = {}, by = "owner") => callTool(tools, tool, { improvement: id, ...more }, by) as any };
}
/** What a good builder leaves: the change, and a test for it. The test is left out where it proves nothing here, since each one takes its time. */
export const two = ({ cwd }: WorkerCall): void => put(cwd, "src/a.ts", "export const a: number = 2;\n"), tested = (call: WorkerCall): void => (two(call), put(call.cwd, "test/two.test.ts", check("two", "a === 2")));
export const hangs = (_: WorkerCall, signal: AbortSignal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
