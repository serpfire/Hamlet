import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { readGithub, readsFor } from "../src/github.ts";
import { readProject } from "../src/project.ts";

test("only pages that read are taken, and each goes to a host that serves reads", () => {
  const url = (page: string) => readsFor(page).map((r) => r.url);
  assert.deepEqual(url("https://github.com/vuejs/core/blob/main/README.md"), ["https://raw.githubusercontent.com/vuejs/core/main/README.md"]);
  assert.deepEqual(url("vuejs/core/tree/main/packages/vue"), ["https://api.github.com/repos/vuejs/core/contents/packages/vue?ref=main"]);
  assert.equal(url("github.com/vuejs/core/pull/12").length, 2);
  assert.match(url("vuejs/core/issues?q=keep alive")[0], /q=repo%3Avuejs%2Fcore%20keep%20alive$/);
  for (const bad of ["", "vuejs", "https://evil.com/a/b", "https://github.com@evil.com/a/b", "https://gist.github.com/a/b", "github.com/a/b/issues/new", "github.com/a/b/settings", "github.com/a/b.git/git-receive-pack", `github.com/a/b/blob/main/${"x".repeat(600)}`])
    assert.throws(() => readsFor(bad), /is not a GitHub page this reads/, bad);
});

test("every request is a GET with no sign-in, and a redirect never leaves GitHub", async () => {
  const seen: [string, RequestInit][] = [];
  const answer = (reply: () => Response) => (url: string, init: RequestInit) => (seen.push([url, init]), Promise.resolve(reply()));
  assert.equal(await readGithub("a/b/blob/main/x", answer(() => new Response("words"))), "words");
  await assert.rejects(readGithub("a/b/blob/main/x", answer(() => new Response("", { status: 302, headers: { location: "https://evil.com/x" } }))), /GitHub answered 302/);
  await assert.rejects(readGithub("a/b/blob/main/x", answer(() => new Response("", { status: 302, headers: { location: "/again" } }))), /GitHub answered 302/);
  await assert.rejects(readGithub("a/b", answer(() => new Response("", { status: 404 }))), /no such public page/);
  await assert.rejects(readGithub("a/b", () => Promise.reject(new Error("offline"))), /could not be reached: offline/);
  for (const [url, init] of seen) {
    assert.deepEqual([init.method, init.redirect, init.body, "authorization" in (init.headers as object)], ["GET", "manual", undefined, false]);
    assert.match(url, /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//);
  }
});

test("a project opens GitHub with one setting, and its hosts are refused in the site list", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "github-")), file = join(dir, "harness.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (more: object) => (writeFileSync(file, JSON.stringify({ name: "t", repo: "r", work: "w", ...more })), readProject(file));
  assert.deepEqual([read({}).github, read({ github: true }).github], [false, true]);
  assert.throws(() => read({ github: "yes" }), /github is not true or false/);
  for (const host of ["github.com", "api.github.com", "raw.githubusercontent.com"]) assert.throws(() => read({ internet: [host] }), /would let a builder post there/);
  const names = async (github: boolean) => ((await new AgentTools({} as any, Buffer.from("k"), () => [], undefined, {} as any, github).handle("a", { id: 1, method: "tools/list" })) as any).result.tools.map((x: any) => x.name);
  assert.deepEqual([(await names(true)).includes("read_github"), (await names(false)).includes("read_github")], [true, false]);
});
