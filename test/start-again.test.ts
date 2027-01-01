// How Hamlet is started, started again and stopped: start.sh with a made-up Hamlet, and with the real main.ts around a made-up service.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { put } from "./queue-rig.ts";

const top = join(import.meta.dirname, ".."), START = [join(top, "start.sh"), join(top, "public/files/start.sh")].find((f) => existsSync(f))!;
/** A folder with start.sh and all that it looks for. */
function rig(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "start-"))), bin = join(dir, "bin"), env: Record<string, string | undefined> = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: dir, HARNESS_HOME: join(dir, "home"), DISPLAY: "", WAYLAND_DISPLAY: "" };
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  for (const k of ["PORT", "HARNESS_AGAIN"]) delete env[k];
  for (const f of ["claude", "bwrap", "socat", "open"]) (put(dir, `bin/${f}`, "#!/bin/sh\n"), execFileSync("chmod", ["+x", join(bin, f)]));
  symlinkSync(process.execPath, join(bin, "node")), cpSync(START, join(dir, "start.sh"));
  put(dir, "package.json", '{ "type": "module" }'), put(dir, "package-lock.json", "{}"), put(dir, "node_modules/.draw/draw.js", ""), put(dir, "node_modules/.package-lock.json", "{}"), put(dir, "s.json", '{ "name": "x" }'), mkdirSync(join(dir, "home"));
  return { dir, env };
}

test("start.sh starts Hamlet again after 75, and ends as Hamlet does after anything else", (t) => {
  const { dir, env } = rig(t);
  // Each start takes the next number as its end. The first one puts a new start.sh in the place of the one that runs.
  put(dir, "src/main.ts", `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";\nconst at = (f) => new URL(f, import.meta.url);\nconst [end, ...rest] = readFileSync(at("../ends"), "utf8").split(" ");\nwriteFileSync(at("../ends"), rest.join(" ")), writeFileSync(at("../home/x.url"), "link"), writeFileSync(at("../start.sh"), "exit 9\\n".repeat(2000)), appendFileSync(at("../starts"), [...process.argv.slice(2), process.env.HARNESS_AGAIN].join(" ") + "\\n");\nif (end.startsWith("wait")) (process.once("SIGTERM", () => process.exit(Number(end.slice(4)))), process.kill(process.ppid, "SIGTERM"), setInterval(() => {}, 1000));\nelse process.exitCode = Number(end);\n`);
  const script = readFileSync(join(dir, "start.sh"), "utf8");
  const ran = (ends: string): [number | null, number] => {
    writeFileSync(join(dir, "ends"), ends), writeFileSync(join(dir, "starts"), ""), writeFileSync(join(dir, "start.sh"), script);
    const { status } = spawnSync("sh", [join(dir, "start.sh"), join(dir, "s.json")], { env, stdio: "ignore" }), starts = readFileSync(join(dir, "starts"), "utf8").trim().split("\n");
    // Hamlet is told that it is started again, or it would not end for a new version.
    assert.deepEqual([...new Set(starts)], [`${join(dir, "s.json")} 7340 1`]);
    return [status, starts.length];
  };
  assert.deepEqual([ran("75 75 0"), ran("0"), ran("1"), ran("wait3")], [[0, 3], [0, 1], [1, 1], [3, 1]]);
  // Stopped while it was about to start again, it stays off.
  assert.deepEqual(ran("wait75 0"), [0, 1]);
});

describe("the real main.ts", { concurrency: 6 }, () => {
  const inOrder = "on\nstopping\nstopped\n", atOnce = "on\nstopping\n";
  /** Sends these signals to a whole process group, as a service manager or a terminal does, and gives how Hamlet ended and what it did until then. With "again" before them it first wants to be started again, as after a change that was put in. */
  const ended = async (t: TestContext, by: "start.sh" | "node", ...what: (NodeJS.Signals | "again")[]): Promise<[number | string | null, string]> => {
    const signals = what.filter((s) => s !== "again"), again = what.length > signals.length;
    const { dir, env } = rig(t), said = join(dir, "said"), told = (): string => (existsSync(said) ? readFileSync(said, "utf8") : "");
    cpSync(join(top, "src/main.ts"), join(dir, "src/main.ts"));
    put(dir, "src/project.ts", 'export const readProject = () => ({ name: "x" });\n');
    put(dir, "src/service.ts", `import { appendFileSync, existsSync } from "node:fs";\nif (${again} && !existsSync(${JSON.stringify(said)})) import(${JSON.stringify(join(top, "src/self-build.ts"))}).then((m) => m.startAgain());\nconst say = (what) => appendFileSync(${JSON.stringify(said)}, what + "\\n"), on = setInterval(() => {}, 1000);\nexport const start = async () => ({ url: "x", port: 1, warm: async () => setImmediate(() => say("on")), stop: async () => { say("stopping"); await new Promise((ok) => setTimeout(ok, 700)); clearInterval(on), say("stopped"); } });\n`);
    const child = by === "node" ? spawn(process.execPath, [join(dir, "src/main.ts"), join(dir, "s.json")], { env, stdio: "ignore", detached: true }) : spawn("sh", [join(dir, "start.sh"), join(dir, "s.json")], { env, stdio: "ignore", detached: true }), over = once(child, "exit");
    t.after(() => { try { process.kill(-child.pid!, "SIGKILL"); } catch {} });
    const heard = async (what: string): Promise<void> => { while (!told().includes(what) && child.exitCode === null && child.signalCode === null) await new Promise((ok) => setTimeout(ok, 5)); };
    await heard(again ? "stopped\non" : "on");
    for (const s of signals) {
      process.kill(-child.pid!, s);
      // The next one comes while it stops, and after start.sh has passed this one on.
      await heard("stopping"), await new Promise((ok) => setTimeout(ok, 150));
    }
    const [code, signal] = await over;
    return [code ?? signal, told()];
  };
  test("one that wants to be started again stops in order, and start.sh does it", { timeout: 9000 }, async (t) => {
    assert.deepEqual(await ended(t, "start.sh", "again", "SIGTERM"), [0, inOrder + inOrder]);
  });
  for (const by of ["start.sh", "node"] as const) {
    test(`TERM to the group stops it in order, also when it comes again: ${by}`, { timeout: 9000 }, async (t) => {
      assert.deepEqual(await Promise.all([ended(t, by, "SIGTERM"), ended(t, by, "SIGTERM", "SIGTERM"), ended(t, by, "SIGINT", "SIGTERM")]), [[0, inOrder], [0, inOrder], [0, inOrder]]);
    });
    test(`one Control-C stops it in order, and a second one ends it at once: ${by}`, { timeout: 9000 }, async (t) => {
      assert.deepEqual(await Promise.all([ended(t, by, "SIGINT"), ended(t, by, "SIGINT", "SIGINT")]), [[0, inOrder], [by === "node" ? "SIGINT" : 130, atOnce]]);
    });
  }
});
