import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { claudeArgs } from "../src/claude.ts";
import { examFolder, hiddenFree, hiddenOnce, hideToo, holdRooms, isHidden, laterThan, room, roomsFree, sealed, shutLater, signedInApart, signIn } from "../src/exam.ts";
import { guarded, ROOMS, secretsFor, shutTo } from "../src/exec.ts";

function home(t: TestContext): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "exam-"))), was = { home: process.env.HARNESS_HOME, shut: process.env.HARNESS_SHUT };
  process.env.HARNESS_HOME = join(dir, "home");
  t.after(() => {
    for (const [name, value] of [["HARNESS_HOME", was.home], ["HARNESS_SHUT", was.shut]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test("one task in three is hidden, always the same ones, and what gives one away can be hidden too", (t) => {
  home(t);
  const tasks = Array.from({ length: 300 }, (_, i) => `s/t${i}`), hidden = tasks.filter((x) => isHidden("p", x));
  assert.ok(hidden.length > 70 && hidden.length < 130, String(hidden.length));
  assert.deepEqual(tasks.filter((x) => isHidden("p", x)), hidden);
  const open = tasks.find((x) => !hidden.includes(x))!;
  hideToo("p", [open]);
  assert.equal(isHidden("p", open), true);
  assert.equal(statSync(examFolder("p", "bank")).mode & 0o777, 0o700);
});

test("hidden cases are asked once for two versions, and only what was cut off is ended later", (t) => {
  home(t);
  const much = { cases: 20, times: 1 }, [a, b, c] = [{ commit: "a" }, { commit: "b" }, { commit: "c" }];
  hiddenOnce("p", "replay", [a, b], much), hiddenOnce("p", "replay", [a, b], much), hiddenOnce("p", "replay", [a, c], much), hiddenOnce("p", "bank", [a, b], { cases: 5, times: 3 });
  for (const [sides, more] of [[[a, b], { ...much, times: 2 }], [[a, b], { ...much, cases: 40 }], [[b, a], { ...much, times: 2 }]] as const) (assert.equal(hiddenFree("p", "replay", sides, more), false), assert.throws(() => hiddenOnce("p", "replay", sides, more), /asked about these two versions already/));
  assert.deepEqual([[b, a], [b, c]].map(([x, y]) => hiddenFree("p", "replay", [x, y], much)), [true, true]);
});

test("a room is one run's at a time, and free again when that has ended or was killed", (t) => {
  const dir = home(t), free = holdRooms(3, 4), at = join(dir, "home/exam");
  assert.throws(() => holdRooms(5, 4), /at work in room 4: the program with the number/);
  assert.deepEqual(readdirSync(at).sort(), ["room-3", "room-4", "rooms.db"], "one that could get only half takes nothing");
  assert.throws(() => roomsFree(5, 4), /at work in room 4/);
  free(), free();
  assert.deepEqual(readdirSync(at), ["rooms.db"]);
  // The parent of this test lives, and the other one has ended.
  writeFileSync(join(at, "room-1"), String(process.ppid)), writeFileSync(join(at, "room-2"), String(spawnSync("true").pid)), writeFileSync(join(at, "room-3"), String(process.pid));
  assert.throws(() => holdRooms(1), /room 1/);
  roomsFree(2, 3);
  assert.deepEqual(readdirSync(at).sort(), ["room-1", "room-2", "room-3", "rooms.db"], "who only asks takes none, not even for a moment");
  holdRooms(2, 3)();
  assert.deepEqual(readdirSync(at).sort(), ["room-1", "rooms.db"]);
});

test("programs that reach for a room at the same moment do not both get it, and the others are told who has it", async (t) => {
  const dir = home(t), at = join(dir, "home/exam"), rooms = 60, dead = String(spawnSync("true").pid);
  mkdirSync(at, { recursive: true });
  for (let n = 1; n <= rooms; n += 1) writeFileSync(join(at, `room-${n}`), dead);
  // Each reaches for the next room at the same tick of the clock as the others, and keeps what it got until all are done.
  const code = `import { holdRooms, NotNow } from ${JSON.stringify(join(import.meta.dirname, "../src/exam.ts"))};
    process.stdin.once("data", (from) => {
      const got = [], odd = [];
      for (let n = 1; n <= ${rooms}; n += 1) {
        while (Date.now() < Number(from) + n * 8);
        try { holdRooms(n), got.push(n); } catch (error) { if (!(error instanceof NotNow)) odd.push(String(error)); }
      }
      console.log(JSON.stringify({ got, odd }));
    });
    process.stdin.once("end", () => process.exit());
    console.log("ready");`;
  const all = Array.from({ length: 4 }, () => spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], { stdio: ["pipe", "pipe", "inherit"] })), says = all.map((p) => createInterface(p.stdout)[Symbol.asyncIterator]());
  t.after(() => all.forEach((p) => p.kill("SIGKILL")));
  for (const s of says) assert.equal((await s.next()).value, "ready");
  const from = String(Date.now() + 50);
  all.forEach((p) => p.stdin.write(from));
  const did = await Promise.all(says.map(async (s) => JSON.parse((await s.next()).value))), ended = all.map((p) => once(p, "exit"));
  all.forEach((p) => p.stdin.end()), await Promise.all(ended);
  assert.deepEqual([did.flatMap((d) => d.odd), did.flatMap((d) => d.got).sort((a, b) => a - b)], [[], Array.from({ length: rooms }, (_, i) => i + 1)]);
});

test("an exam's sign-in lies where no agent can read, also behind a link", (t) => {
  const dir = home(t), was = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; });
  mkdirSync(join(dir, "home/claude"), { recursive: true }), mkdirSync(join(dir, "open")), symlinkSync(join(dir, "open"), join(dir, "home/link"));
  delete process.env.CLAUDE_CONFIG_DIR;
  assert.throws(() => signedInApart(), /a Claude sign-in of its own/);
  for (const [folder, why] of [["none", /there is no folder/], ["open", /where no agent can read/], ["home/link", /where no agent can read/]] as const) assert.throws(() => signIn(join(dir, folder)), why);
  signIn(join(dir, "home/claude"));
  assert.equal(process.env.CLAUDE_CONFIG_DIR, join(dir, "home/claude"));
  assert.ok(secretsFor(`${dir}/room`).some((p) => process.env.CLAUDE_CONFIG_DIR!.startsWith(`${p}/`)));
});

test("a command ends its work when it is stopped or its terminal closes", async (t) => {
  const dir = home(t), file = join(dir, "c.ts");
  writeFileSync(file, `import { untilStopped } from ${JSON.stringify(join(import.meta.dirname, "../src/door.ts"))};
    const stop = untilStopped(), busy = setInterval(() => {}, 1000);
    stop.addEventListener("abort", () => { console.log("ending its agents"); setTimeout(() => (clearInterval(busy), process.exitCode = 7), 50); });
    console.log("ready");`);
  for (const signal of ["SIGHUP", "SIGTERM", "SIGINT"] as const) {
    const child = spawn(process.execPath, [file], { stdio: ["ignore", "pipe", "inherit"] });
    await once(child.stdout, "data");
    // As when a terminal is gone: nobody reads what it prints.
    child.stdout.destroy(), child.kill(signal);
    assert.deepEqual(await once(child, "exit"), [7, null], signal);
  }
});

test("Hamlet's own folder is shut also where it was moved, with the rooms and what an exam names, and never the folder someone works in", (t) => {
  const dir = home(t), env = { HARNESS_HOME: join(dir, "home"), HARNESS_SHUT: `${dir}/log:relative:${dir}/work` };
  assert.deepEqual(shutTo(`${dir}/work/tree`, env), [join(dir, "home"), ROOMS, `${dir}/log`]);
  assert.deepEqual(shutTo("/elsewhere", {}), [ROOMS]);
  assert.ok(!shutTo(join(ROOMS, "1/tree"), {}).includes(ROOMS), "a room is open to who works in it");
  const now = { repo: `${dir}/app`, work: `${dir}/hamlet`, follow: [], decided: [`${dir}/decided.jsonl`], answers: null, agents: `${dir}/set/agents` };
  shutLater(now);
  const project = laterThan(now), once = process.env.HARNESS_SHUT;
  shutLater({ ...now, follow: [`${dir}/new`] });
  assert.equal(process.env.HARNESS_SHUT, `${once}:${dir}/new`, "asked again it takes only what is new, or a long run would fill its environment");
  assert.ok(project.every((p) => secretsFor(`${dir}/room`).includes(p)));
  const args = claudeArgs({ attempt: "a", cwd: `${dir}/room`, prompt: "p", session: null, save: () => {}, mode: "build", onEvent: () => {}, onLimit: () => {}, about: "x" }, false, { toolsUrl: () => "http://127.0.0.1:9/" }).join(" ");
  assert.ok(args.includes(`${dir}/hamlet`) && args.includes(`${dir}/home`));
});

test("another clone beside the settings, a worktree of the project and a copy of the log are shut too, and what the checks need stays open", (t) => {
  const dir = home(t), set = join(dir, "hamlet/app"), repo = join(set, "repo"), git = (cwd: string, ...args: string[]): Buffer => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
  for (const d of [repo, join(set, "work"), join(set, "packages"), join(set, "agents"), join(dir, "hamlet/before-one"), join(dir, "hamlet/code")]) mkdirSync(d, { recursive: true });
  git(repo, "init", "--quiet", "--initial-branch=main"), git(repo, "commit", "--quiet", "--allow-empty", "-m", "one");
  git(repo, "worktree", "add", "--quiet", join(dir, "elsewhere")), git(set, "clone", "--quiet", "repo", "live");
  writeFileSync(join(dir, "hamlet/before-one/harness.db"), ""), writeFileSync(join(set, "work/harness.db"), "");
  const shut = laterThan({ repo, work: join(set, "work"), follow: [], decided: [], answers: null, agents: join(set, "agents") });
  assert.deepEqual(shut.filter((p) => p.startsWith(dir)).sort(), [join(dir, "elsewhere"), join(dir, "hamlet/before-one"), join(set, "live"), repo, join(set, "work")].sort());
});

test("a worker that is alone has none of Hamlet's tools, and its fence stays", (t) => {
  const dir = home(t), call = { attempt: "a", cwd: `${dir}/room`, prompt: "p", session: null, save: () => {}, mode: "build", onEvent: () => {}, onLimit: () => {}, about: "x" } as const, options = { toolsUrl: () => "http://127.0.0.1:9/", reviewTools: true };
  const args = (alone: object): string[] => claudeArgs({ ...call, ...alone }, false, options), servers = (all: string[]): object => JSON.parse(all[all.indexOf("--mcp-config") + 1]).mcpServers;
  assert.deepEqual([Object.keys(servers(args({}))), servers(args({ alone: true }))], [["harness"], {}]);
  assert.deepEqual(args({ alone: true }).filter((x) => !x.includes("mcpServers")), args({}).filter((x) => !x.includes("mcpServers")));
});

test("one who only answers from what the question holds has no tool at all, neither Hamlet's nor one that reads a file or a page", (t) => {
  const call = { attempt: "a", cwd: `${home(t)}/room`, prompt: "p", session: null, save: () => {}, mode: "review", onEvent: () => {}, onLimit: () => {}, about: "x", schema: { type: "object" } } as const, options = { toolsUrl: () => "http://127.0.0.1:9/", reviewTools: true, sites: ["nodejs.org"] };
  const args = claudeArgs({ ...call, bare: true }, false, options), of = (name: string): string => args[args.indexOf(name) + 1];
  assert.deepEqual([of("--tools"), JSON.parse(of("--mcp-config")).mcpServers], ["", {}]);
  assert.notEqual(claudeArgs(call, false, options)[args.indexOf("--tools") + 1], "");
});

test("a command in the fence reads none of it", (t) => {
  const dir = home(t), room = join(dir, "room");
  mkdirSync(join(dir, "log")), mkdirSync(room), mkdirSync(join(dir, "home"));
  writeFileSync(join(dir, "log/x"), "the answer"), writeFileSync(join(dir, "home/x"), "a key"), writeFileSync(join(room, "x"), "open");
  process.env.HARNESS_SHUT = join(dir, "log");
  const read = (at: string) => { const [program, args] = guarded("cat", [at], room); return spawnSync(program, [...args], { encoding: "utf8", cwd: room }); };
  const own = read(join(room, "x"));
  if (own.status !== 0) return t.skip(`no fence can run here: ${own.stderr.slice(0, 200)}`);
  assert.equal(own.stdout, "open");
  assert.notEqual(read(join(dir, "log/x")).status, 0);
  assert.notEqual(read(join(dir, "home/x")).status, 0);
});

test("a room is empty each time, and all of them are there before an agent starts in one", (t) => {
  const rooms = join(home(t), "rooms"), one = room(1, rooms);
  mkdirSync(join(one, "left/deep"), { recursive: true });
  const made = statSync(one, { bigint: true }).birthtimeNs;
  assert.deepEqual([readdirSync(room(1, rooms)), readdirSync(rooms)], [[], ["1", "2", "3", "4", "5", "6", "7", "8"]]);
  assert.equal(statSync(one, { bigint: true }).birthtimeNs, made, "a fence that starts in the room beside it never finds it gone");
});

test("a sealed repository holds the commits asked for and what came before, and nothing later", async (t) => {
  const dir = home(t), repo = join(dir, "repo"), git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  mkdirSync(repo), git(repo, "init", "--quiet", "--initial-branch=main");
  const commit = (text: string): string => (writeFileSync(join(repo, "a.txt"), text), git(repo, "add", "."), git(repo, "commit", "--quiet", "-m", text), git(repo, "rev-parse", "HEAD"));
  const first = commit("1"), base = commit("2");
  // The change was never on a branch that is still there.
  const change = commit("bug");
  git(repo, "reset", "--quiet", "--hard", base);
  const mend = commit("mended"), to = join(dir, "room.git");
  await sealed(repo, to, { main: base, change });
  assert.equal(git(to, "rev-parse", "main"), base);
  assert.deepEqual(git(to, "log", "--all", "--format=%H").split("\n").sort(), [first, base, change].sort());
  assert.throws(() => git(to, "cat-file", "-e", mend));
});
