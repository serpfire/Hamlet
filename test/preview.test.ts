import assert from "node:assert/strict";
import { createServer, request as call, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { AgentTools } from "../src/agent-tools.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Files } from "../src/files.ts";
import { Looks } from "../src/look.ts";
import { Previews } from "../src/preview.ts";
import { readProject } from "../src/project.ts";
import type { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const spot = { path: "/a", selector: "h1", words: "Hello", width: 1440, height: 900, x: 10, y: 20, w: 0, h: 0 };

test("a preview adds the comment layer, keeps the harness's cookie from the agent's code, and sends comments on", async (t) => {
  const seen: (string | undefined)[] = [];
  const dev = createServer((request, response) => {
    seen.push(request.headers.cookie);
    const page = request.url === "/a";
    response.writeHead(200, { "Content-Type": page ? "text/html" : "text/css" }).end(page ? "<body><h1>Hello</h1></body>" : "h1{}");
  });
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const { port: devPort } = dev.address() as { port: number };
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const dir = mkdtempSync(join(tmpdir(), "previews-"));
  const files = new Files(engine.store, dir);
  const laid: unknown[] = [];
  const looks = { address: async () => devPort, front: async () => undefined, under: async (...asked: unknown[]) => (laid.push(asked), { png: Buffer.from([0x89, 0x50, 0x4e, 0x47]), same: true, off: 0, lost: 0 }) } as unknown as Looks;
  const previews = new Previews(engine, looks, files, (r) => r.headers.cookie?.includes("harness=ok") ?? false, (task, words) => void engine.send("owner", task, "note", words));
  t.after(async () => (await previews.close(), dev.close(), rmSync(dir, { recursive: true, force: true })));
  const base = `http://127.0.0.1:${await previews.port("s/a")}`;
  const cookie = "harness=ok; theme=dark";

  assert.equal((await fetch(`${base}/a`)).status, 401);
  assert.equal(await (await fetch(`${base}/a`, { headers: { cookie } })).text(), '<script src="/__harness/loading.js" data-harness-task="s/a"></script><body><h1>Hello</h1><script type="module" src="/__harness/comments.js"></script></body>');
  assert.equal(await (await fetch(`${base}/x.css`, { headers: { cookie } })).text(), "h1{}");
  assert.deepEqual(seen, ["theme=dark", "theme=dark"]);

  const send = (body: object, extra: Record<string, string> = { "x-harness": "1", "sec-fetch-site": "same-origin" }) => fetch(`${base}/__harness/comments`, { method: "POST", headers: { cookie, ...extra }, body: JSON.stringify(body) });
  assert.equal((await send({ ...spot, text: "Make it bigger" }, {})).status, 404);
  assert.equal((await send({ ...spot, text: " " })).status, 400);
  const state = await (await send({ ...spot, text: "Make it bigger" })).json() as any;
  assert.deepEqual([state.comments.length, state.comments[0].state, state.comments[0].n], [1, "sent", 1]);
  assert.match(engine.store.one("select body from messages where sender = 'owner'")!.body, /Make it bigger[\s\S]*\/a, the point 10, 20 in a 1440×900 window, on h1 \("Hello"\)/);

  // A drawing reaches the agent as one picture with the words and the spots in it, and one that names another site is refused.
  const draw = (body: object) => fetch(`${base}/__harness/drawings`, { method: "POST", headers: { cookie, "x-harness": "1", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ ...spot, w: 30, h: 40, text: "Too big", png: "aGk=", page: { tree: { tag: "html", attrs: {}, children: [] }, boxes: [[0, 0, 1, 1]], lost: 0, quirks: false }, points: [{ kind: "arrow", x: 5, y: 6, selector: "h1", words: "Hello" }], ...body }) });
  assert.equal((await draw({ path: "//elsewhere.example/" })).status, 400);
  assert.equal((await draw({ page: undefined })).status, 400);
  assert.equal((await draw({})).status, 200);
  assert.deepEqual((laid as any)[0][2], { png: Buffer.from("hi"), x: 10, y: 20, w: 30, h: 40 });
  assert.match(engine.store.one("select body from messages where sender = 'owner' order by id desc limit 1")!.body, /\[\[file:1 drawing\.png\]\]\nWritten on it: Too big\n- An arrow points at h1 \("Hello"\)/);
  assert.equal((await fetch(`${base}/__harness/draw/`, { headers: { cookie } })).status, 200);
  await assert.rejects(previews.port("s/none"), /has not been started/);
});

test("previews keep to the ports they are given, and the one asked for longest ago gives up its own", async (t) => {
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  engine.createSwarm("s", "g", ["a", "b", "c"].map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  const spare = await Promise.all([0, 0].map(async () => {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return s;
  }));
  const ports = spare.map((s) => (s.address() as { port: number }).port);
  await Promise.all(spare.map((s) => new Promise((r) => s.close(r))));
  const previews = new Previews(engine, { address: async () => 1, front: async () => undefined } as unknown as Looks, {} as Files, () => false, () => {}, ports);
  t.after(() => previews.close());
  assert.deepEqual(await Promise.all([previews.port("s/a"), previews.port("s/b")]), ports);
  assert.equal(await previews.port("s/a"), ports[0]);
  assert.equal(await previews.port("s/c"), ports[1]);
  assert.equal((await fetch(`http://127.0.0.1:${ports[1]}/`)).status, 401);
  assert.equal(await previews.port("s/b"), ports[0]);
});

test("an open tab on an old preview never holds up a new one, and what it says no longer counts for the one in its place", async (t) => {
  const engine = new Engine(new Store(":memory:", () => 0), RULES), keys = ["a", "b", "c", "d"];
  engine.createSwarm("s", "g", keys.map((key) => ({ key, title: key, brief: "b", deps: [], files: [key], checks: ["true"] })));
  engine.store.run("update tasks set attempt = 1");
  const spare = await Promise.all([0, 0].map(async () => {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return s;
  }));
  const ports = spare.map((s) => (s.address() as { port: number }).port);
  await Promise.all(spare.map((s) => new Promise((r) => s.close(r))));
  const ends: Duplex[] = [], dev = createServer((_, r) => void r.end("x")).on("upgrade", (_, socket: Duplex) => {
    ends.push(socket.on("error", () => {}));
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
  });
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  // The third one's dev server never comes up. Nobody waits for it but itself.
  const looks = { address: (task: string) => (task === "s/c" ? new Promise(() => {}) : Promise.resolve((dev.address() as { port: number }).port)), front: async () => undefined, restart: async () => {} } as unknown as Looks;
  const previews = new Previews(engine, looks, {} as Files, () => true, (task, words) => void engine.send("owner", task, "note", words), ports);
  const tab = async (port: number): Promise<Socket> => {
    const socket = connect(port, "127.0.0.1").on("error", () => {});
    socket.write("GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    await new Promise((r) => socket.once("data", r));
    return socket;
  };
  t.after(async () => (await previews.close(), ends.forEach((s) => s.destroy()), dev.close()));
  const quick = async <T>(what: Promise<T>): Promise<T | "too slow"> => Promise.race([what, new Promise<"too slow">((r) => setTimeout(r, 1000, "too slow").unref())]);

  const tabs = [await tab(await previews.port("s/a")), await tab(await previews.port("s/b"))], gone = tabs.map((s) => new Promise((r) => s.once("close", r)));
  assert.deepEqual(await quick(Promise.all([previews.port("s/c"), previews.port("s/d")])), ports);
  await Promise.all(gone);
  assert.deepEqual(engine.store.all("select ref from events where type = 'preview.gave-way'").map((e) => e.ref), ["s/a", "s/b"]);

  const say = (task: string) => fetch(`http://127.0.0.1:${ports[1]}/__harness/comments`, { method: "POST", headers: { "x-harness": "1", "sec-fetch-site": "same-origin", "x-harness-task": encodeURIComponent(task) }, body: JSON.stringify({ ...spot, text: "Bigger" }) }).then((r) => r.status);
  assert.deepEqual([await say("s/b"), await say("s/d")], [409, 200]);

  // Started afresh, it lets go of its own tab and stays where it was.
  const open = await tab(ports[1]), left = new Promise((r) => open.once("close", r));
  await previews.restart("s/d");
  await left;
  assert.equal(await previews.port("s/d"), ports[1]);
  assert.equal((await fetch(`http://127.0.0.1:${ports[1]}/`)).status, 200);
});

test("a preview has the project's other ways to open it beside its link, only where the worktree can do them", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "also-")), tree = (task: string): string => join(dir, "trees", task.replace("/", "--"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(tree("s/a"), "web"), { recursive: true });
  writeFileSync(join(tree("s/a"), "web/new-user.js"), "");
  const read = (also: unknown) => (writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "p", repo: ".", work: "work", preview: { run: "node x PORT", also } })), readProject(join(dir, "harness.json")));
  const engine = new Engine(new Store(":memory:", () => 0), RULES), project = read([{ label: "View as a new user", to: "/?newUser=start", has: "web/new-user.js" }]);
  const looks = new Looks(engine, { project, tree } as unknown as Repo), previews = new Previews(engine, looks, {} as Files, () => true, () => {});
  t.after(() => previews.close());
  assert.equal(previews.words("s/a", "Add [it]"), "[See it: Add it](/preview/s/a)\n\n[View as a new user: Add it](/preview/s/a?to=%2F%3FnewUser%3Dstart)");
  // A builder says with its look whether someone new faces the screen. One that never said has the button.
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  looks.take = async () => [];
  const agents = new AgentTools(engine, Buffer.from("k"), () => [], looks), ask = async (method: string, params?: object) => (await agents.handle("s/a#1", { id: 1, method, params })) as any;
  const tool = (await ask("tools/list")).result.tools.find((x: any) => x.name === "look");
  assert.deepEqual([tool.inputSchema.required, tool.inputSchema.properties.new_user.type], [["pages", "new_user"], "boolean"]);
  const look = async (said: object): Promise<number> => (assert.ok(!(await ask("tools/call", { name: "look", arguments: { pages: [], ...said } })).result.isError), looks.also("s/a").length);
  assert.deepEqual([await look({}), await look({ new_user: false }), await look({}), await look({ new_user: true })], [1, 0, 0, 1]);
  assert.equal(previews.words("s/b", "B"), "[See it: B](/preview/s/b)");
  assert.throws(() => read([{ label: "x", to: "//elsewhere.example", has: "x" }]), /preview\.also/);
});

test("a card has the eye only when its task has a screen that can still be opened", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "eye-")), tree = (task: string): string => join(dir, task.replace("/", "--"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const engine = new Engine(new Store(":memory:", () => 0), RULES), looks = new Looks(engine, { project: {}, tree } as unknown as Repo);
  ["s/seen", "s/unseen"].forEach((task) => mkdirSync(tree(task)));
  for (const task of ["s/seen", "s/tidied"]) engine.store.run("insert into looks (task, look, tree, path, size, file, problems, blocks, at) values (?, 1, 't', '/', 'x', 'x', '[]', '[]', 0)", task);
  assert.deepEqual(["s/seen", "s/unseen", "s/tidied"].map((task) => looks.stands(task)), [true, false, false], "no look was taken of the second, and the third's worktree is gone");
});

test("a signed-in preview opens by a link used once, answers at its own name, and keeps every key from the agent's code", async (t) => {
  const seen: IncomingHttpHeaders[] = [];
  const dev = createServer((request, response) => (seen.push(request.headers), response.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "taken=1" }).end("<body>Hello</body>")));
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const engine = new Engine(new Store(":memory:", () => 0), RULES);
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const front = { host: "app.test", policy: () => "connect-src 'self'", answer: async (q: any, r: any) => q.url.startsWith("/api/") && (r.writeHead(200).end(q.headers.authorization), true) };
  const looks = { address: async () => (dev.address() as { port: number }).port, front: async () => front } as unknown as Looks;
  const previews = new Previews(engine, looks, {} as Files, () => true, () => {});
  t.after(async () => (await previews.close(), dev.close()));
  const port = await previews.port("s/a");
  const get = (path: string, headers: Record<string, string> = {}) => new Promise<IncomingMessage & { body: string }>((done, fail) => call({ host: "127.0.0.1", port, path, headers: { host: `app.test:${port}`, ...headers } }, (r) => {
    let body = "";
    r.on("data", (d) => (body += d)).on("end", () => done(Object.assign(r, { body })));
  }).on("error", fail).end());

  const link = new URL(await previews.link("s/a", "/a?b=1", "mymac", "https")), way = link.pathname + link.search;
  assert.equal(link.hostname, "app.test");
  assert.equal((await get("/a")).statusCode, 401, "being signed in to the harness is not enough");
  assert.equal((await get(way, { host: `mymac:${port}` })).statusCode, 401, "and a link tried at another name is spent");
  const again = new URL(await previews.link("s/a", "/a?b=1", "mymac", "https")), entered = await get(again.pathname + again.search);
  assert.deepEqual([entered.statusCode, entered.headers.location], [303, "/a?b=1"]);
  assert.equal((await get(again.pathname + again.search)).statusCode, 401, "used once");
  const asNew = new URL(await previews.link("s/a", "/?newUser=start", "mymac", "https"));
  assert.equal((await get(asNew.pathname + asNew.search)).headers.location, "/?newUser=start", "the way in for a new user comes through unchanged");
  const away = new URL(await previews.link("s/a", "//elsewhere.example", "mymac", "https"));
  assert.equal((await get(away.pathname + away.search)).statusCode, 401);

  const cookie = `${entered.headers["set-cookie"]![0].split(";")[0]}; __session=secret`, shown = await get("/a", { cookie, authorization: "Bearer secret" });
  assert.match(shown.body, /Hello.*comments\.js/);
  assert.deepEqual([shown.headers["content-security-policy"], shown.headers["set-cookie"]], ["connect-src 'self'", undefined]);
  assert.deepEqual(seen.map((h) => [h.cookie, h.authorization]), [[undefined, undefined]]);
  assert.equal((await get("/api/x", { cookie, authorization: "Bearer mine" })).body, "Bearer mine");
  assert.equal((await get("/a", { cookie, host: `mymac:${port}` })).statusCode, 401);
  assert.equal((await get("/sw.js", { cookie, "service-worker": "script" })).statusCode, 403);
  assert.equal(seen.length, 1);
});
