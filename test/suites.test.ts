import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { wholeSuite } from "../src/suites.ts";

const WHOLE = [
  "npx vitest run --configLoader runner --root api --config vitest.pure.config.js --shard=1/3 --maxWorkers=2",
  "cd api && npx vitest run --config vitest.pure.config.js --maxWorkers 4 2>&1 | tail -40",
  "npm --prefix api run test:pure", "npm test", "cd frontend && npm test -- --pool=forks", "env TEST_WORKERS=4 npm --prefix api test",
  "npm --prefix api run test:pure -- --shard=2/4 tests/pure/a.test.js", "FOO=1 timeout 600 node_modules/.bin/vitest run --reporter=dot > /tmp/out.txt",
  "npm exec -- vitest run", "(npx vitest run --shard 1/2 &\nnpx vitest run --shard 2/2 &\nwait)", "npx vitest", "node node_modules/vitest/vitest.mjs run",
];
const NARROW = [
  "npm --prefix api run test:pure -- tests/pure/a.test.js", "npx vitest run --config vitest.pure.config.js tests/pure/copy-queue --maxWorkers=4",
  "npx vitest run --configLoader runner --dir /tmp/p", "npx vitest run --config x.js $(cat list.txt)", "npx --prefix frontend vitest run src/a.test.js",
  "grep -rn \"vitest run\" package.json", "npm view vitest version", "npm run lint", "node --test test/a.test.ts", "npx vitest list --config x.js", "git log --oneline | head", "cat vitest.config.js",
  "npm exec vitest run tests/pure/a.test.js",
];

test("a whole suite and its shards are told from a run of named files", () => {
  assert.deepEqual(WHOLE.filter((c) => !wholeSuite(c)), []);
  assert.deepEqual(NARROW.filter((c) => wholeSuite(c)), []);
});

test("before a command runs, a whole suite is refused with what to do instead, and any other gets no word", () => {
  const ask = (command: string) => execFileSync(process.execPath, [join(import.meta.dirname, "../src/suites.ts")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), encoding: "utf8" });
  const said = JSON.parse(ask("npm test")).hookSpecificOutput;
  assert.deepEqual([said.permissionDecision, /each by its name/.test(said.permissionDecisionReason), ask("ls")], ["deny", true, ""]);
});
