import assert from "node:assert/strict";
import { test } from "node:test";
import { misfits } from "../src/fit.ts";
import type { Repo } from "../src/repo.ts";

const main: Readonly<Record<string, string>> = { "api/package.json": JSON.stringify({ scripts: { "test:pure": "vitest run", test: "vitest" } }), "api/tests/old.test.js": "", "api/src/a.js": "", "tools/run.mjs": "" };
const repo = { onMain: async () => Object.keys(main), doc: async (path: string) => ({ path, text: main[path] }) } as unknown as Repo;
const task = (files: string[], checks: string[], key = "a") => ({ key, title: key, brief: "b", deps: [], files, checks });

test("a plan is tried against the code: a check that cannot run and a folder that is not there are said before the work starts", async () => {
  assert.deepEqual(await misfits(repo, [task(["api/src/a.js", "api/src/new/b.js"], ["npm --prefix api test", "npm --prefix api run test:pure -- tests/old.test.js", "node --check tools/run.mjs", "npx --prefix api vitest run tests/old.test.js"])]), []);
  const said = await misfits(repo, [task(["apis/src/a.js"], ["npm --prefix api run gone", "npm --prefix web test", "npm --prefix api run test:pure -- tests/new.test.js"])]);
  assert.equal(said.length, 4);
  for (const [i, part] of [/no folder apis/, /no script gone/, /no web\/package\.json/, /tests\/new\.test\.js, which main does not have/].entries()) assert.match(said[i], part);
});

test("a file a task makes, itself or elsewhere in its swarm, counts as there", async () => {
  const check = ["npm --prefix api run test:pure -- tests/new.test.js"];
  assert.deepEqual(await misfits(repo, [task(["api/tests/new.test.js"], check)]), []);
  assert.deepEqual(await misfits(repo, [task(["api/src/a.js"], check)], ["api/tests/**"]), []);
  assert.deepEqual(await misfits(repo, [task(["api/package.json"], ["npm --prefix api run gone"])]), []);
});
