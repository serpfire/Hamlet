import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Engine } from "../src/engine.ts";
import { busyWith, Looks, type Step } from "../src/look.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

test("what keeps a page loading is named, the longest open first, without what an address carries", () => {
  const at = (what: string, from: number, end: number | null = null) => ({ what, at: from, end });
  assert.equal(busyWith([at("GET /a", 1000), at("GET /b", 0), at("GET /c", 0, 10)], 9000), ": still open: GET /b (for 9 seconds), GET /a (for 8 seconds)");
  assert.equal(busyWith([at("GET /poll", 0, 1), at("GET /poll", 2, 3), at("GET /poll", 4, 5)], 9000), ": asked again and again: GET /poll (3 times)");
  assert.match(busyWith(Array.from({ length: 7 }, (_, i) => at(`GET /${i}`, i)), 9000), /GET \/4 \(for 9 seconds\) and 2 more$/);
  assert.equal(busyWith([], 9000), "");
});

test("a look waits for words to come or go, says how long that took, and names what a page still loads", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "look-waits-"));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  // /api/slow answers after 1.6 seconds, past the 0.6 a page has here to come to rest. /api/never does not answer.
  writeFileSync(join(dir, "repo", "server.cjs"), `require("http").createServer((q, s) => { const html = (b) => s.writeHead(200, { "Content-Type": "text/html" }).end('<!doctype html><html lang="en"><title>t</title><body style="font-size:16px;background:#fff;color:#111">' + b);
    if (q.url === "/favicon.ico") return s.writeHead(204).end();
    if (q.url.startsWith("/api/slow")) return setTimeout(() => s.end("Total 7"), 1600);
    if (q.url.startsWith("/api/never")) return;
    if (q.url === "/late") return html('<p id="x">Loading</p><script>setTimeout(() => { x.textContent = "Total 7" }, 900)</script>');
    html('<p id="x">Loading</p><script>fetch("/api/' + (q.url === "/slow" ? "slow" : "never") + '?key=secret").then((r) => r.text()).then((w) => { x.textContent = w })</script>'); }).listen(Number(process.argv[2]), "127.0.0.1")`);
  git(join(dir, "repo"), "add", "-A");
  git(join(dir, "repo"), "commit", "-qm", "start");
  git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", preview: { run: "node server.cjs PORT", sizes: ["1200x600"], most: 20 } }));
  const project = readProject(join(dir, "harness.json")), engine = new Engine(new Store(":memory:", () => 0), project.rules), repo = new Repo(project), looks = new Looks(engine, repo);
  t.after(async () => (await looks.close(), rmSync(dir, { recursive: true, force: true })));
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  await repo.open("s/a", []);
  looks.rest = 600;
  const look = async (path: string, ...steps: Step[]) => (await looks.take("s/a", "s/a#1", [{ path, steps }]))[0];

  const came = await look("/late", { wait_for: "Total" }, { wait_gone: "Loading" });
  assert.deepEqual(came.blocks, []);
  assert.match(came.problems.join("\n"), /^"Total" was there after a wait of \d\.\d seconds\n"Loading" was gone after a wait of 0\.\d seconds$/);
  assert.deepEqual((await look("/late", { wait_for: "Nowhere", seconds: 0.5 })).blocks, ['the page never showed "Nowhere" in 0.5 seconds']);

  // The usual time is not enough for this page, and the wait it asks for is. Without one it fails as before.
  const [waited, not, never] = [await look("/slow", { wait_for: "Total 7", seconds: 10 }), await look("/slow"), await look("/never", { wait_gone: "Loading", seconds: 1 })];
  assert.deepEqual(waited.blocks, []);
  assert.match(not.blocks.join(), /^the page never stopped loading: still open: GET http:\/\/127\.0\.0\.1:\d+\/api\/slow \(for \d seconds\)$/);
  assert.match(never.blocks.join("\n"), /^the page never stopped showing "Loading" in 1\.\d seconds\nthe page never stopped loading: still open: GET \S+\/api\/never \(for \d+ seconds\)$/);

  for (const bad of [{ wait_for: "" }, { wait_for: "x", click: "y" }, { wait_gone: "x", seconds: 0 }, {}]) await assert.rejects(look("/late", bad), /a step is a click/);
});
