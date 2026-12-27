import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Engine, Refused } from "../src/engine.ts";
import { Looks, outsideFault } from "../src/look.ts";
import { showsOn } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const SERVER = `const it = require("http").createServer((q, s) => { if (q.url === "/deaf") return s.end(), it.close(), it.closeAllConnections(), setInterval(() => {}, 1000); if (q.url === "/favicon.ico") return s.writeHead(204).end(); s.writeHead(200, { "Content-Type": "text/html" }).end(require("fs").readFileSync("page.html")); }).listen(Number(process.argv[2]), "127.0.0.1")`;
const page = (body: string): string => `<!doctype html><html lang="en"><meta charset="utf-8"><title>t</title><body style="margin:0;font-size:16px;background:#fff;color:#111">${body}</body></html>`;

test("a screen must be looked at as it is, at least twice, and not be broken", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "look-"));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(dir, "repo", "server.cjs"), SERVER);
  writeFileSync(join(dir, "repo", "page.html"), page("start"));
  git(join(dir, "repo"), "add", "-A");
  git(join(dir, "repo"), "commit", "-qm", "start");
  git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", preview: { run: "node server.cjs PORT", sizes: ["1600x600"], most: 4 } }));
  const project = readProject(join(dir, "harness.json"));
  const engine = new Engine(new Store(":memory:", () => 0), project.rules);
  const repo = new Repo(project);
  const looks = new Looks(engine, repo);
  t.after(async () => (await looks.close(), rmSync(dir, { recursive: true, force: true })));
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const { path } = await repo.open("s/a", []);
  const show = async (body: string) => (writeFileSync(join(path, "page.html"), page(body)), (await looks.take("s/a", "s/a#1", [{ path: "/" }]))[0]);
  const verdict = async () => (await looks.problems("s/a", await repo.snapshot("s/a"))).join();

  assert.match(await verdict(), /have not looked at it/);
  const bad = await show(`<p style="font-size:11px">tiny words</p><p style="color:#bbb">faint words</p><p>${"long words here ".repeat(30)}</p><div style="width:2000px">wide</div><script>console.error("boom")</script>`);
  assert.match(bad.problems.join(), /under 16px: "tiny words"[\s\S]*contrast under 4\.5:1: "faint words"[\s\S]*lines too long to read easily: "long words/);
  assert.match(bad.blocks.join(), /sideways by 400px[\s\S]*boom/);
  assert.match(await verdict(), /sideways/);

  const good = await show("<h1>Fine</h1>");
  assert.deepEqual([good.problems, good.blocks], [[], []]);
  assert.equal(await verdict(), "", "nothing has to be asked");
  assert.match((await looks.problems("s/a", await repo.snapshot("s/a"), false, true)).join(), /ask_on_screen/, "while the owner is up, the owner is shown it");
  // A thing that shows up late is found, by its words, its name or a selector, and one that is hidden or absent is not.
  writeFileSync(join(path, "page.html"), page(`<h1>Fine</h1><button aria-label="Send Top pages">x</button><p hidden>Secret</p><script>setTimeout(() => document.body.append(Object.assign(document.createElement("p"), { textContent: "Late words" })), 900)</script>`));
  assert.deepEqual(await looks.missing("s/a", ["Fine", "late words", "send top pages", "body > h1", "Secret", "Nowhere"].map((on) => ({ path: "/", on })), 3000), [4, 5]);
  writeFileSync(join(path, "page.html"), page("<h1>Fine</h1>"));
  engine.store.event("tour.made", "s/a", {});
  assert.deepEqual(await looks.problems("s/a", await repo.snapshot("s/a"), false, true), []);
  assert.equal(await verdict(), "");
  writeFileSync(join(path, "page.html"), page("changed since"));
  assert.match(await verdict(), /have not looked at it/);

  await looks.goBack("s/a", "s/a#1", 2);
  assert.match(readFileSync(join(path, "page.html"), "utf8"), /Fine/);
  assert.equal(await verdict(), "");
  await show("three");
  await show("four");
  await assert.rejects(show("five"), Refused);
  assert.equal((await looks.take("s/a", "s/a#2", [{ path: "/" }]))[0].file, "5-1-1600x600.png", "a new try can look again, and its pictures are numbered on");

  // Another site's missing picture is not the page's fault, and its own missing picture is.
  const other = createServer((_, response) => void response.writeHead(404, { "content-type": "image/png" }).end()).listen(0, "127.0.0.1");
  t.after(() => other.close());
  await new Promise((r) => other.once("listening", r));
  const there = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const icons = await looks.take("s/a", "s/a#icons", [{ path: (writeFileSync(join(path, "page.html"), page(`<h1>Fine</h1><img src="${there}/icon.png?of=a" alt="" onerror="this.remove()">`)), "/") }]);
  assert.deepEqual(icons[0].blocks, []);
  writeFileSync(join(path, "page.html"), page(`<h1>Fine</h1><script src="${there}/part.js"></script>`));
  assert.match((await looks.take("s/a", "s/a#icons", [{ path: "/" }]))[0].blocks.join(), /404.*part\.js/, "a script it needs is another matter");

  // What is typed is saved once, at the first size, and a field that is not there says so.
  const form = `<label>Name <input id="n"></label><button onclick="o.textContent='Saved '+n.value">Save</button><p id="o"></p>`;
  writeFileSync(join(path, "page.html"), page(form));
  const typed = await looks.take("s/a", "s/a#7", [{ path: "/", steps: [{ type: "zz check", into: "Name" }, { click: "Save" }] }]);
  assert.equal(typed.length, 1);
  assert.equal(typed[0].path, "/");
  await assert.rejects(looks.take("s/a", "s/a#7", [{ path: "/", steps: [{ type: "x", into: "Colour" }] }]), /no field on \/ is named "Colour"/);
  await assert.rejects(looks.take("s/a", "s/a#7", [{ path: "/", steps: [{ click: "Saved zz check" }] }]), /could be clicked/);
  await assert.rejects(looks.take("s/a", "s/a#7", [{ path: "/", steps: [{ into: "Name" } as any] }]), /a step is a click/);
  await looks.take("s/a", "s/a#7", [{ path: "/", steps: [{ type: "zz check", into: "Name" }, { click: "Save" }, { click: "Saved zz check" }] }]);

  // A server that runs on but no longer listens is replaced, and one that answers is kept.
  const first = await looks.address("s/a");
  assert.equal(await looks.address("s/a"), first);
  await fetch(`http://127.0.0.1:${first}/deaf`).catch(() => {});
  const both = await Promise.all([looks.address("s/a"), looks.address("s/a")]);
  assert.ok(both[0] !== first && both[0] === both[1], `${first} became ${both}`);
  assert.equal((await fetch(`http://127.0.0.1:${both[0]}/`)).status, 200);
  assert.equal(await looks.address("s/a"), both[0], "the end of the old one does not lose the new one");

  // So is one whose packages were put in place anew, unless they are the same shared set.
  const packages = (from: string) => (rmSync(join(path, "node_modules"), { recursive: true, force: true }), mkdirSync(join(path, "node_modules")), writeFileSync(join(path, "node_modules/.from"), from));
  packages("set 1");
  const onFirst = await looks.address("s/a");
  assert.notEqual(onFirst, both[0]);
  packages("set 1");
  assert.equal(await looks.address("s/a"), onFirst);
  packages("set 2");
  assert.notEqual(await looks.address("s/a"), onFirst);
  rmSync(join(path, "node_modules"), { recursive: true });

  // More looks come from the lead, and one this harness spoiled is not counted.
  engine.store.event("looks.given", "s/a#1", { looks: 1 });
  await show("five");
  await assert.rejects(show("six"), /ask_lead/);
  engine.store.run("update events set data = json_set(data, '$.spoiled', json('true')) where seq = (select max(seq) from events where type = 'look.taken' and ref = 's/a#1')");
  await show("six");
  await assert.rejects(show("seven"), Refused);

  // An app that logs an answer this harness stopped is not broken. Its other errors still are, and so are the same words when nothing was stopped.
  writeFileSync(join(dir, "access.mjs"), `export const settings = () => ({}); export const open = async (context, base) => ({ origin: base, said: ["GET /keys was stopped"] });`);
  const guarded = new Looks(engine, new Repo({ ...project, preview: { ...project.preview!, access: join(dir, "access.mjs") } }));
  t.after(() => guarded.close());
  const stopped = `<h1>Fine</h1><script>console.error("[keys] failed: Error: Stopped by the harness: it shows keys.")</script>`;
  const guardedShot = async (body: string) => (writeFileSync(join(path, "page.html"), page(body)), (await guarded.take("s/a", "s/a#guarded", [{ path: "/" }]))[0]);
  const told = await guardedShot(stopped);
  assert.deepEqual([told.problems, told.blocks], [["GET /keys was stopped"], []]);
  assert.match((await guardedShot(`${stopped}<script>console.error("boom")</script>`)).blocks.join(), /^the console shows an error: boom$/);
  assert.match((await looks.take("s/a", "s/a#open", [{ path: "/" }]))[0].blocks.join(), /Stopped by the harness/);
  // One look is enough when the change draws nothing.
  engine.store.run("delete from looks where task = 's/a'");
  await looks.take("s/a", "s/a#once", [{ path: (writeFileSync(join(path, "page.html"), page("<h1>Fine</h1>")), "/") }]);
  const tree = await repo.snapshot("s/a");
  assert.match((await looks.problems("s/a", tree)).join(), /1 of at least 2/);
  assert.deepEqual(await looks.problems("s/a", tree, true), []);

  // A change to a file that is on no screen leaves the look standing, and one to the screen does not.
  const only = new Looks(engine, new Repo({ ...project, preview: { ...project.preview!, paths: ["page.html"] } }));
  t.after(() => only.close());
  const says = async () => (await only.problems("s/a", await repo.snapshot("s/a"), true)).join();
  await only.take("s/a", "s/a#kept", [{ path: "/" }]);
  writeFileSync(join(path, "api.js"), "1");
  assert.equal(await says(), "");
  writeFileSync(join(path, "page.html"), page("<h1>Other</h1>"));
  assert.match(await says(), /have not looked at it/);

  // A look that only a fault from outside spoiled does not replace a good one of the same screen, and says so when it is the only one.
  const now = await repo.snapshot("s/a");
  engine.store.run("insert into looks (task, look, tree, outside, path, size, file, problems, blocks, at) values ('s/a', 90, ?, 1, '/', '1x1', 'x', '[]', '[\"the console shows an error: 504\"]', 0)", now);
  assert.match(await says(), /504[\s\S]*not from your change/);
  assert.equal(await only.outside("s/a", now), true);
  engine.store.run("insert into looks (task, look, tree, path, size, file, problems, blocks, at) values ('s/a', 89, ?, '/', '1x1', 'x', '[]', '[]', 0)", now);
  assert.equal(await says(), "");
  assert.equal(await only.outside("s/a", now), false);
});

test("a fault from outside is told from one of the change's own", () => {
  const failed = (status: number, url: string): string => `the console shows an error: Failed to load resource: the server responded with a status of ${status} (Some Words) (${url})`;
  const here = "https://app.test", is = (...blocks: string[]): boolean => outsideFault(blocks, here);
  assert.equal(is(failed(504, "https://app.test/node_modules/.vite/deps/marked.js")), true);
  assert.equal(is(failed(503, "https://api.test/api/orders"), "the console shows an error: could not load orders"), true);
  assert.equal(is(failed(500, "https://app.test/src/App.vue")), false, "its own file does not compile");
  assert.equal(is(failed(404, "https://api.test/api/orders")), false);
  assert.equal(is(failed(503, "https://api.test/api/orders"), "the page scrolls sideways by 40px"), false);
  assert.equal(is("the page threw: x is not defined"), false);
  assert.equal(is(), false);
});

test("a component whose scripts alone changed draws what it drew before", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "script-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: join(dir, "repo"), encoding: "utf8" }).trim();
  mkdirSync(join(dir, "repo"));
  git("init", "-q", "-b", "main");
  const at = (files: Record<string, string>): string => (Object.entries(files).forEach(([f, text]) => writeFileSync(join(dir, "repo", f), text)), git("add", "-A"), git("commit", "-qm", "x"), git("rev-parse", "HEAD"));
  const vue = (script: string, html: string): string => `<script setup>\n${script}\n</script>\n\n<template>\n  <p>${html}</p>\n</template>\n`;
  const was = at({ "A.vue": vue("a()", "one"), "B.vue": vue("a()", "one"), "c.css": "p{}" });
  const is = at({ "A.vue": vue("a()\nb()", "one"), "B.vue": vue("b()", "two"), "c.css": "p{top:0}", "New.vue": vue("a()", "one") });
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", preview: { run: "x PORT", steers: ["a.js", "b.js"] } }));
  const repo = new Repo(readProject(join(dir, "harness.json")));
  assert.deepEqual(await Promise.all(["A.vue", "B.vue", "c.css", "New.vue"].map((f) => repo.scriptOnly(was, is, f))), [true, false, false, false]);
  const js = at({ "a.js": `go("x")` }), moved = at({ "a.js": `go(X)`, "b.js": `export const X = "x"` }), more = at({ "a.js": `go(X, "Saved")` });
  assert.deepEqual([await repo.drawsTheSame(was, is, ["A.vue"]), await repo.drawsTheSame(was, is, ["A.vue", "c.css"]), await repo.drawsTheSame(js, moved, ["a.js", "b.js"]), await repo.drawsTheSame(js, moved, ["a.js"]), await repo.drawsTheSame(moved, more, ["a.js"])], [true, false, true, false, false]);
});

test("a component that no page has yet draws nothing, and one that a script brings in is new on that page", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "loose-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: join(dir, "repo"), encoding: "utf8" }).trim();
  mkdirSync(join(dir, "repo"));
  git("init", "-q", "-b", "main");
  const at = (files: Record<string, string>): string => (Object.entries(files).forEach(([f, text]) => writeFileSync(join(dir, "repo", f), text)), git("add", "-A"), git("commit", "-qm", "x"), git("rev-parse", "HEAD"));
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", preview: { run: "x PORT" } }));
  const repo = new Repo(readProject(join(dir, "harness.json")));
  const same = (from: string, to: string, ...paths: string[]): Promise<boolean> => repo.drawsTheSame(from, to, paths);
  const page = (script: string): string => `<script setup>\n${script}\n</script>\n<template><component :is="part" /></template>\n`;
  const start = at({ "Page.vue": page("const part = null"), "docs.js": `import.meta.glob("./docs/*.md")` });
  // Row is held by Panel alone, and Panel by nothing but its test.
  const loose = at({ "Row.vue": "<template><p>Row</p></template>", "Panel.vue": page(`import part from "./Row.vue"`), "Panel.test.js": `import Panel from "./Panel.vue"` });
  assert.equal(await same(start, loose, "Row.vue", "Panel.vue"), true);
  const held = at({ "Page.vue": page(`import part from "./Panel.vue"`) });
  assert.equal(await same(start, held, "Row.vue", "Panel.vue"), false, "a page has one, and through it the other");
  assert.equal(await same(loose, held, "Page.vue"), false, "a script that brings a component in draws it");
  assert.equal(await same(held, at({ "Page.vue": page(`import part from "./Panel.vue"\nload()`) }), "Page.vue"), true);
  assert.equal(await same(held, at({ "Page.vue": page(`import part from './Panel.vue'`) }), "Page.vue"), true, "other quotes bring nothing in");
  const edited = at({ "Row.vue": "<template><p>Rows</p></template>" });
  assert.equal(await same(held, edited, "Row.vue"), false, "a component that was there before");
  const alone = at({ "Lone.vue": "<template><p>Lone</p></template>" });
  assert.equal(await same(edited, alone, "Lone.vue"), true);
  assert.equal(await same(edited, at({ "all.js": `import.meta.glob("./*.vue")` }), "Lone.vue"), false, "code that loads components by a pattern can load any");
  assert.equal(await same(edited, at({ "all.js": "export const load = (n) => import(`./${n}.vue`);" }), "Lone.vue"), false, "and so can a name put together");
});

test("a file that only feeds a screen is on it but does not draw on it", () => {
  const preview = { paths: ["web/**"], behind: ["web/stores/**"] };
  const seen = (path: string) => [showsOn(path, preview), showsOn(path, preview, true)];
  assert.deepEqual(["web/stores/a.js", "web/views/A.vue", "web/views/a.test.js", "api/a.js", "**"].map(seen), [[true, false], [true, true], [false, false], [false, false], [false, false]]);
  assert.equal(showsOn("web/views/A.vue", null), false);
});

test("a preview that is asked for while its worktree is made again waits for it, and opens with its packages", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "look-"));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  const at = join(dir, "repo");
  writeFileSync(join(at, "server.cjs"), `require("./node_modules/part.cjs"); ${SERVER}`);
  writeFileSync(join(at, "page.html"), page("start"));
  writeFileSync(join(at, ".gitignore"), "node_modules\n");
  git(at, "add", "-A");
  git(at, "commit", "-qm", "start");
  git(at, "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "setup.cjs"), `const fs = require("fs"); fs.mkdirSync("node_modules", { recursive: true }); fs.writeFileSync("node_modules/part.cjs", "")`);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", setup: [`node ${join(dir, "setup.cjs")}`], preview: { run: "node server.cjs PORT", sizes: ["1600x600"], most: 4 } }));
  const project = readProject(join(dir, "harness.json"));
  const engine = new Engine(new Store(":memory:", () => 0), project.rules);
  const repo = new Repo(project), looks = new Looks(engine, repo);
  t.after(async () => (await looks.close(), rmSync(dir, { recursive: true, force: true })));
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const { path } = await repo.open("s/a", []);
  await looks.address("s/a");
  writeFileSync(join(path, "page.html"), page("changed"));
  git(path, "add", "-A");
  git(path, "commit", "-qm", "work");
  const sha = git(path, "rev-parse", "HEAD");
  // As it stands partway through: git takes the files first and the mark that the worktree is set up last. Then main is slow to fetch.
  const inner = repo as unknown as { clear(path: string): Promise<void> }, clear = inner.clear.bind(repo);
  let begun = (): void => {};
  const half = new Promise<void>((r) => (begun = r));
  inner.clear = async (p) => {
    rmSync(join(p, "node_modules"), { recursive: true, force: true });
    begun();
    await new Promise((r) => setTimeout(r, 1500));
    await clear(p);
  };
  looks.end("s/a");
  const redone = repo.redo("s/a", sha, []);
  await half;
  const port = await looks.address("s/a");
  await redone;
  assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /changed/);
  assert.equal(await looks.address("s/a"), port, "it is not started twice");
});
