import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer as web } from "node:http";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { bridge } from "../src/bridge.ts";
import { guarded, run, scratch } from "../src/exec.ts";

const LINUX = { skip: process.platform !== "linux" && "only Linux gives the fence a network of its own" };
const temp = (t: TestContext, at = tmpdir()): string => {
  const dir = realpathSync(mkdtempSync(join(at, "linux-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};
const free = async (): Promise<number> => {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address() as AddressInfo;
  s.close();
  return port;
};
const until = async (so: () => unknown): Promise<void> => {
  for (let i = 0; i < 100 && !(await so()); i += 1) await new Promise((r) => setTimeout(r, 100));
};

/** A server behind the bridge, as a preview runs one. */
async function behind(t: TestContext, code: string) {
  const cwd = temp(t), { path, drop } = scratch(), port = await free(), way = await bridge(path, port), end = new AbortController();
  const [first, ...rest] = way.wrap(["node", "-e", code, String(port)]);
  const going = run(...guarded(first, rest, cwd, false, [path], [path]), { cwd, signal: end.signal });
  t.after(async () => (end.abort(), await going, way.close(), drop()));
  return { port, way, path, going, cwd };
}

test("a server in the fence is reached from outside, many at once, with large answers and with sockets that stay open", LINUX, async (t) => {
  const { port, way } = await behind(t, `const h = require("http").createServer((q, s) => { if (q.method === "POST") return q.pipe(s); s.end("x".repeat(3e6) + q.url); });
    h.on("upgrade", (q, s) => (s.write("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: x\\r\\n\\r\\n"), s.pipe(s))); h.listen(process.argv[1], "127.0.0.1");`);
  await until(way.answers);
  const got = await Promise.all(Array.from({ length: 60 }, (_, i) => fetch(`http://127.0.0.1:${port}/${i}`, { headers: { connection: "close" } }).then((r) => r.text())));
  assert.ok(got.every((g, i) => g.length === 3e6 + String(i).length + 1 && g.endsWith(`/${i}`)));
  const body = "y".repeat(2e6);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body })).text(), body);
  const live = connect(port, "127.0.0.1");
  live.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n");
  assert.match(String((await once(live, "data"))[0]), /101/);
  live.write("ping");
  assert.equal(String((await once(live, "data"))[0]), "ping");
  live.destroy();
});

test("a server that is not up yet, has stopped listening or has gone is told as that", LINUX, async (t) => {
  const { way, port } = await behind(t, `const h = require("http").createServer((q, s) => (s.end("ok"), q.url === "/deaf" && (h.close(), h.closeAllConnections()), q.url === "/end" && process.exit(0)));
    setTimeout(() => h.listen(process.argv[1], "127.0.0.1"), 1500); setInterval(() => {}, 1000)`);
  assert.equal(await way.answers(), false);
  await until(way.answers);
  assert.equal(await way.answers(), true);
  await fetch(`http://127.0.0.1:${port}/deaf`).catch(() => {});
  assert.equal(await way.answers(), false);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
});

test("the bridge is a way in and no way out, and what is in the fence cannot turn it to another program", LINUX, async (t) => {
  const other = web((_, s) => s.end("the owner's own")).listen(0, "127.0.0.1");
  await once(other, "listening");
  t.after(() => other.close());
  const there = (other.address() as AddressInfo).port;
  const { way, port, path } = await behind(t, `const fs = require("fs"), at = process.env.AT ?? fs.readFileSync("/proc/1/cmdline", "utf8").split("\\0").find((a) => /\\/r-[^/]+\\/s$/.test(a)), said = [];
    for (const go of [() => fs.unlinkSync(at), () => fs.renameSync(at, at + "2"), () => fs.symlinkSync("/run/docker.sock", at + "3")]) { try { go(); said.push("DID"); } catch (e) { said.push(e.code); } }
    const s = require("net").connect(${there}, "127.0.0.1").on("connect", () => said.push("OUT")).on("error", (e) => said.push(e.code)).on("close", () => require("http").createServer((q, r) => r.end(said.join())).listen(process.argv[1], "127.0.0.1"));`);
  await until(way.answers);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), "EROFS,EROFS,EROFS,ECONNREFUSED");
  assert.ok(existsSync(join(path, "s")));
});
