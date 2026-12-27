import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Blame } from "../src/blame.ts";
import { searchMany } from "../src/many.ts";

// Main with a change on top is red as it stands, since its list is old, and green as soon as the list is written.
const CHECK = "node check.mjs", signal = new AbortController().signal;
const a = { task: "a", commit: "a", paths: ["src/a"], needs: [] };
const result = (sha: string, command: string) => ({ command, state: sha === "main+a" ? "red" : "ok", output: "Error: the list is out of date" });
const parts = (lists: string[]) => {
  const checks: any = {
    lists: { files: lists, dress: async (_path: string, sha: string) => (lists.length > 0 ? `${sha}, dressed` : sha) },
    kept: async (sha: string, commands: string[]) => (sha === "main+a" ? commands.map((c) => result(sha, c)) : null),
    all: async (_path: string, sha: string, commands: string[]) => commands.map((c) => result(sha, c)),
  };
  const repo: any = { stacked: async (sha: string, on: string[]) => [sha, ...on].join("+"), stack: async (_name: string, base: string, on: string[]) => ({ path: "/nowhere", head: [base, ...on].join("+") }), at: async () => "/nowhere", drop: async () => {}, list: async () => ["t/a.test.mjs"] };
  return { checks, repo };
};

test("a red that was kept while a list could not be written blames nobody later on", async () => {
  const { checks, repo } = parts(["list.txt"]), failed: any = { base: "main", head: "main+a+b", riders: [a], red: [result("main+a", CHECK)], ran: new Set() };
  assert.deepEqual((await new Blame(repo, checks).find(1, failed, "/nowhere", signal)).guilty, []);
  const without = parts([]);
  assert.deepEqual((await new Blame(without.repo, without.checks).find(1, failed, "/nowhere", signal)).guilty.map((g) => g.task), ["a"], "with no lists a kept result still counts");
});

test("one change alone is searched for in many failed files too when a list could not be written", async (t) => {
  const path = mkdtempSync(join(tmpdir(), "many-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const { checks, repo } = parts(["list.txt"]), command = "node --test t/a.test.mjs";
  repo.list = async () => ["a.test.mjs"];
  writeFileSync(join(path, "a.test.mjs"), "");
  const blame: any = { find: async () => { throw new Error("searched"); } };
  const go = (unlisted: boolean) => searchMany({ repo, checks, blame }, 1, { base: "main", head: "main+a", path, riders: [a], tests: new Map([[command, "a.test.mjs"]]), unlisted }, signal);
  assert.deepEqual((await go(false))?.verdict?.guilty.map((g) => g.task), ["a"]);
  await assert.rejects(go(true), /searched/);
});
