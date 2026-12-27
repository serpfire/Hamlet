// A task on the files of a screen, for the tests of what nobody can see (the undrawn-*.test.ts files).
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, type TestContext } from "node:test";
import { asleep, rest } from "../src/awake.ts";
import { Checks } from "../src/checks.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine } from "../src/engine.ts";
import { Looks } from "../src/look.ts";
import { makePorts, type WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { settled, tourOf } from "../src/tour.ts";
import { Store } from "../src/store.ts";

export const TWICE = /at least 2 versions/, OWNER = /[Tt]he owner is there now/;
/** Holds a word a person could read, so code alone cannot clear a change to it. */
export const LABELS = `export const nameOf = (kind) => (kind === "a" ? "All orders" : "None");\n`;
export const OPTION = `export const nameOf = (kind, { short = false } = {}) => (short ? "All" : kind === "a" ? "All orders" : "None");\n`;

/** A question to the owner, and a change that a mark can clear. */
export const ASK = { path: "/reports", on: "All orders", ask: "Is the short name clear?" }, STORE = { "web/labels.js": OPTION };

/** The app's repository, made once for the file and copied for each test. */
const START = mkdtempSync(join(tmpdir(), "undrawn-start-"));
after(() => rmSync(START, { recursive: true, force: true }));
before(() => {
  const repoDir = join(START, "repo"), git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(START, "init", "-q", "--bare", "-b", "main", "origin.git"), git(START, "clone", "-q", "origin.git", "repo"), git(repoDir, "remote", "set-url", "origin", "../origin.git");
  mkdirSync(join(repoDir, "web"));
  writeFileSync(join(repoDir, "web/labels.js"), LABELS), writeFileSync(join(repoDir, "web/Page.vue"), "<script setup>\nconst a = 1;\n</script>\n<template><p>One</p></template>\n"), writeFileSync(join(repoDir, "web/help.md"), "One\n");
  git(repoDir, "add", "-A"), git(repoDir, "commit", "-qm", "start"), git(repoDir, "push", "-q", "origin", "HEAD:main");
});

/** A task that changed some files of a screen and looked at it once. `says` is what the second reader answers. */
export async function rig(t: TestContext, change: Record<string, string>, says: () => string | Promise<string>) {
  const dir = mkdtempSync(join(tmpdir(), "undrawn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(START, dir, { recursive: true });
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", allowChecks: ["true"], small: { lines: 0, files: 0, risky: [] }, preview: { run: "x PORT", paths: ["web/**"], looks: 2 }, reviewers: [{ name: "contract", provider: "claude", focus: "", paths: ["**"] }] }));
  const project = readProject(join(dir, "harness.json")), store = new Store(":memory:", () => 1000), engine = new Engine(store, project.rules), repo = new Repo(project), asked: string[] = [];
  const run = async (call: WorkerCall) => (asked.push(call.prompt), { ok: true, text: await says(), tokens: 1, turns: 1 });
  engine.awaitsLook = (task) => !asleep(store) && tourOf(engine, task) !== null && !settled(engine, task);
  const ports = makePorts({ engine, project, repo, looks: new Looks(engine, repo), checks: new Checks(store, repo), workers: { claude: { run, steer: async () => false } } });
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["web/**"], checks: ["true"] }]);
  const { path } = await repo.open("s/a", []);
  let look = 0;
  const alter = async (files: Record<string, string>): Promise<void> => {
    Object.entries(files).forEach(([f, text]) => writeFileSync(join(path, f), text));
    store.run("insert into looks (task, look, tree, path, size, file, problems, blocks, at) values ('s/a', ?, ?, '/', '1x1', 'x.png', '[]', '[]', 0)", (look += 1), await repo.snapshot("s/a"));
  };
  await alter(change);
  /** The owner goes to bed, or wakes. */
  const sleep = (on: boolean): void => rest(engine, on, "owner");
  const check = async (): Promise<string> => (await ports.check({ key: "k", attempt: "s/a#1", task: "s/a", checks: ["true"] } as any, new AbortController().signal)).failures.join("\n");
  const tools = makeTools(engine, {} as any, project, {} as any, {} as any), tool = (name: string, args: object, by = "orchestrator") => callTool(tools, name, args, by);
  return { store, engine, repo, ports, asked, sleep, alter, check, tool, path };
}
export const yes = (): string => JSON.stringify({ ok: true, why: "no page passes short" }), WHY = "no page passes the new option yet";
