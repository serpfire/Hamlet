import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { claudeArgs } from "../src/claude.ts";
import { cleanEnv, guarded, run, scratch } from "../src/exec.ts";
import { fence, LINUX_SECRETS, look, moved, orphans, variable, windowsDrives } from "../src/linux.ts";
import { browserAt } from "../src/look.ts";
import { Repo } from "../src/repo.ts";
import { hasClaude, inFence } from "./claude-stub.ts";

const temp = (t: TestContext, at = tmpdir()): string => {
  const dir = realpathSync(mkdtempSync(join(at, "linux-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};
const until = async (so: () => unknown): Promise<void> => {
  for (let i = 0; i < 100 && !(await so()); i += 1) await new Promise((r) => setTimeout(r, 100));
};

test("the Windows drives of WSL are told from its other mounts, whatever they are called", () => {
  const mounts = `22 1 8:32 / / rw,relatime - ext4 /dev/sdc rw
90 22 0:49 / /mnt/c rw,noatime - 9p C:\\134 rw,dirsync,aname=drvfs;path=C:\\;uid=1000;symlinkroot=/mnt/,mmap,access=client
91 22 0:50 / /my\\040drives/d rw,noatime - 9p D:\\134 rw,aname=drvfs;path=D:\\
92 22 0:51 / /mnt/e rw - virtiofs drvfsaE rw
93 22 0:52 / /usr/lib/wsl/drivers ro - 9p drivers ro,aname=drivers;fmask=222
94 22 0:53 / /home/me/shared rw - 9p share rw,trans=virtio
95 22 0:54 / /run rw - tmpfs none rw`;
  assert.deepEqual(windowsDrives(mounts), ["/mnt/c", "/my drives/d", "/mnt/e"]);
});

test("secrets are also hidden where XDG folders were moved to", () => {
  assert.deepEqual(moved([".config/gh", ".local/share/keyrings", ".ssh"], { XDG_CONFIG_HOME: "/c", XDG_DATA_HOME: "relative" }), ["/c/gh"]);
  assert.deepEqual(moved([".config/gh"], { XDG_CONFIG_HOME: join(homedir(), ".config") }), []);
});

describe("on Linux", { skip: process.platform !== "linux" && "this is the way of Linux" }, () => {
  test("nothing of a browser, a keyring or a shell's history is read in the fence, also behind a link or made anew", (t) => {
    const home = temp(t), work = join(home, "work"), real = join(home, "elsewhere");
    mkdirSync(work), mkdirSync(real), writeFileSync(join(real, "id"), "SEEN");
    symlinkSync(real, join(home, ".ssh"));
    const files = [...LINUX_SECRETS.map((s) => (/history|histfile|smbcredentials/.test(s) ? s : `${s}/x`)), ".harness/keys/hamlet-anthropic-api-key"].map((f) => join(home, f));
    for (const f of [...files, join(home, "plain.txt")]) (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, "SEEN"));
    const ask = `import { spawnSync } from "node:child_process"; import { guarded } from ${JSON.stringify(join(import.meta.dirname, "../src/exec.ts"))};
      const [c, a] = guarded("/bin/sh", ["-c", 'for f in "$@"; do grep -q SEEN "$f" 2>/dev/null && echo "$f"; done; true', "x", ...JSON.parse(process.argv[1])], process.argv[2]); console.log(String(spawnSync(c, a).stdout));`;
    const { stdout } = spawnSync(process.execPath, ["--input-type=module", "-e", ask, JSON.stringify([...files, join(home, ".ssh/id"), join(real, "id"), join(home, "plain.txt")]), work], { encoding: "utf8", env: { ...process.env, HOME: home } });
    assert.equal(stdout.trim(), join(home, "plain.txt"));
  });

  test("no other program is seen, stopped or spoken to from the fence, with the internet or without", async (t) => {
    const cwd = temp(t), others = temp(t, "/tmp"), socket = join(others, "s"), heard: string[] = [];
    const held = spawn(process.execPath, ["-e", "console.log('up'); setInterval(() => {}, 1000)"], { env: { HELD: "sign-in-of-another" } });
    const server = createServer((s) => (heard.push("called"), s.end("hello"))).listen(socket);
    t.after(() => (held.kill("SIGKILL"), server.close()));
    await Promise.all([once(held.stdout, "data"), once(server, "listening")]);
    const code = `const fs = require("fs"), said = [];
      try { said.push(fs.readFileSync("/proc/${held.pid}/environ", "utf8").includes("HELD=") ? "READ" : "other"); } catch (e) { said.push(e.code); }
      said.push(fs.readdirSync("/proc").some((n) => { try { return fs.readFileSync("/proc/" + n + "/environ", "utf8").includes("HELD="); } catch { return false; } }) ? "FOUND" : "none");
      said.push(fs.readdirSync("/run").length, fs.existsSync("/tmp/${others.split("/").at(-1)}"));
      require("net").connect(${JSON.stringify(socket)}).on("connect", () => said.push("SPOKE")).on("error", (e) => said.push(e.code)).on("close", () => console.log(said.join())).resume();`;
    assert.match((await run("node", ["-e", code], { cwd })).out, /^READ,FOUND,\d+,true,SPOKE/, "without the fence it can, so this test looks in the right place");
    const nothing = String(existsSync("/etc/resolv.conf") && realpathSync("/etc/resolv.conf").startsWith("/run/") ? 1 : 0);
    for (const network of [false, true]) assert.equal((await run(...guarded("node", ["-e", code], cwd, network), { cwd })).out.trim(), `ENOENT,none,${nothing},false,ENOENT`);
    assert.equal(heard.length, 1);
    await run(...guarded("node", ["-e", `try { process.kill(${held.pid}, 9) } catch {}`], cwd), { cwd });
    assert.equal(held.exitCode ?? held.signalCode, null);
  });

  test("a Windows drive is gone from the fence, and a project that is on one still has its own folder", async (t) => {
    const drive = temp(t), work = join(drive, "code/work");
    mkdirSync(work, { recursive: true }), writeFileSync(join(drive, "cmd.exe"), "SEEN"), writeFileSync(join(work, "a"), "mine");
    const mounts = `90 22 0:49 / ${drive} rw - 9p C:\\134 rw,aname=drvfs;path=C:\\`;
    const [c, a] = fence("/bin/sh", ["-c", `cat ${drive}/cmd.exe; cat ${work}/a; echo x > ${work}/b`], { open: [work], shut: [], secrets: [], network: false, mounts });
    const { out } = await run(c, a, { cwd: work });
    assert.doesNotMatch(out, /SEEN/);
    assert.match(out, /mine/);
    assert.equal(readFileSync(join(work, "b"), "utf8"), "x\n");
  });

  test("what stays shut cannot be made either, and /tmp in the fence is its own", async (t) => {
    const dir = temp(t), shut = join(dir, "config.worktree"), name = `linux-test-${process.pid}`;
    const write = async (at: string) => (await run(...guarded("/bin/sh", ["-c", `echo bad > "${at}"`], dir, false, [], [shut]), { cwd: dir })).code;
    assert.notEqual(await write(shut), 0);
    assert.equal(readFileSync(shut, "utf8"), "");
    assert.equal(await write(join("/tmp", name)), 0);
    assert.equal(existsSync(join("/tmp", name)), false);
  });

  test("what the fence held is gone with it, also what moved into a group of its own", async (t) => {
    const cwd = temp(t), mark = `linux-mark-${process.pid}`;
    const all = () => look().filter((p) => variable(p.pid, "MARK") === mark);
    const going = run(...guarded("node", ["-e", `require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }).unref(); setInterval(() => {}, 1000)`], cwd), { cwd, signal: AbortSignal.timeout(2500), env: cleanEnv({ MARK: mark }) });
    await until(() => all().length >= 3);
    assert.ok(all().length >= 3, "it is running, with the one it started");
    assert.equal((await going).stopped, true);
    await until(() => all().length === 0);
    assert.deepEqual(all(), []);
  });

  test("a program's use of the processor is what it does now, and its start stays the same", async (t) => {
    const busy = spawn(process.execPath, ["-e", "const end = Date.now() + 1500; while (Date.now() < end); console.log('rests'); setInterval(() => {}, 1000)"]);
    t.after(() => busy.kill("SIGKILL"));
    const now = () => look().find((p) => p.pid === busy.pid)!;
    await new Promise((r) => setTimeout(r, 300));
    const first = now();
    await once(busy.stdout, "data");
    assert.ok(now().cpu > 30, "busy");
    await new Promise((r) => setTimeout(r, 1200));
    now();
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(now().cpu < 5, "at rest, though it was busy for much of its life");
    assert.equal(now().started, first.started);
    assert.ok(first.memory > 1_000_000 && first.parent === process.pid);
  });

  test("a program that lost its parent is found, and one that has it is not", async (t) => {
    const mark = join(temp(t), "lost");
    const code = `const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ${JSON.stringify(mark)}], { detached: true, stdio: "ignore" }); c.unref(); console.log(c.pid)`;
    const pid = Number(spawnSync(process.execPath, ["-e", code], { encoding: "utf8" }).stdout), mine = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", mark]);
    t.after(() => (process.kill(pid, "SIGKILL"), mine.kill("SIGKILL")));
    assert.deepEqual(orphans().filter((p) => p.command.includes(mark)).map((p) => p.pid), [pid]);
  });

  test("a scratch folder that others can write in is not used", (t) => {
    const { path, drop } = scratch();
    t.after(drop);
    const folder = dirname(path), mode = statSync(folder).mode & 0o777;
    chmodSync(folder, 0o777);
    try {
      assert.throws(scratch, /others can write in it/);
    } finally {
      chmodSync(folder, mode);
    }
  });

  test("a key is kept where only its owner reads it, is never shown, and is found again", (t) => {
    const home = temp(t), keys = join(import.meta.dirname, "../src/keys.ts"), env = { ...process.env, HOME: home }, name = "hamlet-anthropic-api-key";
    const kept = spawnSync(process.execPath, [keys, name], { input: "sk-ant-test-1234\n", encoding: "utf8", env }), at = join(home, ".harness/keys", name);
    assert.equal(kept.status, 0, kept.stderr);
    assert.doesNotMatch(kept.stdout + kept.stderr, /sk-ant/);
    assert.deepEqual([statSync(at).mode & 0o777, statSync(dirname(at)).mode & 0o777], [0o600, 0o700]);
    const read = `import { keyNamed } from ${JSON.stringify(keys)}; console.log(keyNamed("${name}"), keyNamed("hamlet-openrouter-api-key"))`;
    assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", read], { encoding: "utf8", env }).stdout.trim(), "sk-ant-test-1234 null");
    assert.equal(spawnSync(process.execPath, [keys, name], { input: "\n", env }).status, 1);
    assert.equal(spawnSync(process.execPath, [keys, "../../x"], { input: "sk-ant-test-1234\n", env }).status, 2);
    assert.match(readFileSync(at, "utf8"), /1234/, "and what is no key takes the place of none");
  });

  test("pictures are taken with Chrome, or with a browser like it that is there", () => {
    assert.deepEqual(browserAt("/my/browser"), { executablePath: "/my/browser" });
    assert.deepEqual(browserAt(null, (p) => p === "/usr/bin/chromium"), { executablePath: "/usr/bin/chromium" });
    assert.deepEqual(browserAt(null, () => true), { channel: "chrome" });
    assert.deepEqual(browserAt(null, () => false), { channel: "chrome" });
  });

  test("the empty files that Claude Code's fence puts in a worktree are no part of the work, and an empty file of the agent's is", async (t) => {
    const dir = temp(t), git = (cwd: string, ...args: string[]): string => String(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).stdout).trim();
    git(dir, "init", "-q", "--bare", "-b", "main", "origin.git"), git(dir, "clone", "-q", "origin.git", "repo");
    const repo = join(dir, "repo");
    writeFileSync(join(repo, "a.txt"), "one"), git(repo, "add", "a.txt"), git(repo, "commit", "-qm", "x"), git(repo, "push", "-q", "origin", "HEAD:main");
    const it = new Repo({ repo, work: join(dir, "work"), remote: "origin", main: "main", setup: [], follow: [], room: {} } as never), { path } = await it.open("s/a", []);
    for (const f of [".bashrc", "pages/[id]*.js"]) (mkdirSync(dirname(join(path, f)), { recursive: true }), writeFileSync(join(path, f), "", { mode: 0o444 }));
    writeFileSync(join(path, "empty.txt"), ""), writeFileSync(join(path, "b.txt"), "two");
    assert.deepEqual((await it.live("s/a")).map((f) => f.path).sort(), ["b.txt", "empty.txt"], "nor of what is shown of it");
    assert.deepEqual(git(repo, "ls-tree", "-r", "--name-only", await it.snapshot("s/a")).split("\n"), ["a.txt", "b.txt", "empty.txt"]);
  });

  test("Claude Code's own fence starts here with Hamlet's settings, and holds", { skip: !hasClaude && "claude is not installed here" }, async (t) => {
    const cwd = temp(t), made = [".ssh", ".mozilla", ".local/share/keyrings", ".config/google-chrome", ".harness/keys"].map((s) => join(homedir(), s, `hamlet-test-${process.pid}`));
    // Only folders that were not there are taken away again.
    const tops = made.map((f) => dirname(f)).filter((d) => !existsSync(d));
    t.after(() => (made.forEach((f) => rmSync(f, { force: true })), tops.forEach((d) => rmSync(d, { recursive: true, force: true }))));
    made.forEach((f) => (mkdirSync(dirname(f), { recursive: true, mode: 0o700 }), writeFileSync(f, "SEEN")));
    const args = claudeArgs({ attempt: "s/a#1", mode: "build", cwd, prompt: "", session: null } as never, false, { toolsUrl: () => "http://127.0.0.1:9/none" });
    const { said, all } = await inFence(args, cwd, cleanEnv(), `for f in ${made.join(" ")}; do cat "$f" 2>/dev/null && echo " OPEN $f"; done; echo x > made.txt && echo wrote; echo x > "$HOME/hamlet-out" 2>/dev/null && echo "OPEN home"; curl -s -m 4 https://example.com >/dev/null && echo "OPEN net"; echo looked`);
    assert.match(said, /wrote[\s\S]*looked/, all.slice(-1500));
    assert.doesNotMatch(said, /SEEN|OPEN/);
    assert.equal(readFileSync(join(cwd, "made.txt"), "utf8"), "x\n");
    assert.equal(existsSync(join(homedir(), "hamlet-out")), false);
  });
});
