import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addFiles } from "../src/bench.ts";
import { aloneCommand, asked, failedFiles, failurePart, passedAlone, redPart, starved } from "../src/flaky.ts";

test("a run whose tests all passed while its workers were kept waiting is no verdict, and any real failure still is", () => {
  const wait = 'Error: [vitest-worker]: Timeout calling "onTaskUpdate"\n ❯ Object.onTimeoutError x.js:53:10\n';
  const end = (files: string, tests: string, errors: string): string => `\n Test Files  ${files}\n      Tests  ${tests}\n${errors}   Start at  12:29:35\n`;
  const passed = end("90 passed (90)", "1200 passed (1200)", "     Errors  1 error\n");
  assert.equal(starved(wait + passed), true);
  assert.equal(starved(`\x1b[31m${wait}\x1b[39m` + passed.replace("Errors", "\x1b[2mErrors\x1b[22m")), true);
  assert.equal(starved(wait + end("1 failed | 89 passed (90)", "1 failed | 1199 passed (1200)", "     Errors  1 error\n")), false, "a test failed");
  assert.equal(starved(wait + "TypeError: x is not a function\n" + end("90 passed (90)", "1200 passed (1200)", "     Errors  2 errors\n")), false, "another error came with it");
  assert.equal(starved("TypeError: x is not a function\n" + passed), false, "it was not the workers");
  assert.equal(starved(wait + end("1 failed | 89 passed (90)", "1200 passed (1200)", "     Errors  1 error\n")), false, "a file did not load");
  assert.equal(starved("all good\n" + end("90 passed (90)", "1200 passed (1200)", "")), false);
});

test("failed files are read whole from what a run printed, or not at all", () => {
  const vitest = (n: number, more = ""): string => `\n FAIL  src/a.test.js > shows > the total\nAssertionError: x\n FAIL  src/a.test.js > other\nError: y\n\n Test Files  ${n} failed | 9 passed (10)\n      Tests  2 failed | 80 passed (82)\n${more}`;
  assert.deepEqual(failedFiles(vitest(1)), ["src/a.test.js"]);
  assert.equal(failedFiles(vitest(2)), null, "it counts a file it does not name");
  assert.equal(failedFiles(vitest(1, "     Errors  1 error\n")), null, "an error outside any test");
  assert.deepEqual(failedFiles(`Error: [vitest-worker]: Timeout calling "onTaskUpdate"\n${vitest(1, "     Errors  1 error\n")}`), ["src/a.test.js"]);
  assert.equal(failedFiles(`${vitest(1)}  FAIL    other-check   exit 1\n`, ["worker-suite"]), null, "a step that is no test failed");
  assert.deepEqual(failedFiles(`${vitest(1)}  FAIL    worker-suite     exit 1 in 40.1s\n`, ["worker-suite"]), ["src/a.test.js"]);
  assert.equal(failedFiles(`${vitest(1)}  FAIL    worker-suite  exit 1\n  FAIL    worker-shared-suite  exit 1\n`, ["worker-suite", "worker-shared-suite"]), null, "one suite was cut short");
  const node = "\u2139 pass 1\n\u2139 fail 2\n\u2139 cancelled 0\n\ntest at t/n.test.mjs:2:29\n\ntest at t/n.test.mjs:9:1\n";
  const gate = (n: number): string => `\n FAIL  tests/a.test.js > it holds\nAssertionError: x\n\n[gate] 1 test(s) failed, ${n} test file(s) failed\n  FAIL    worker-suite  exit 1\n`, counted = "^\\[gate\\] \\d+ test\\(s\\) failed, (\\d+) test file\\(s\\) failed";
  assert.deepEqual(failedFiles(gate(1), ["worker-suite"], counted), ["tests/a.test.js"]);
  assert.equal(failedFiles(gate(1), ["worker-suite"]), null, "its own words count only where the project says so");
  assert.equal(failedFiles(gate(2), ["worker-suite"], counted), null);
  assert.equal(failedFiles(`${gate(1)}  FAIL    worker-shared-suite  exit 1\n`, ["worker-suite", "worker-shared-suite"], counted), null, "one suite's words were cut off");
  assert.deepEqual(failedFiles(node), ["t/n.test.mjs"]);
  assert.equal(failedFiles(node.replace("cancelled 0", "cancelled 1")), null);
  assert.equal(failedFiles("SyntaxError: bad\n"), null);
});

test("a file passed alone only when its tests really ran", () => {
  assert.equal(passedAlone(" Test Files  1 passed (1)\n      Tests  4 passed (4)\n"), true);
  assert.equal(passedAlone("No test files found, exiting with code 0\n"), false);
  assert.equal(passedAlone(" Test Files  1 skipped (1)\n      Tests  4 skipped (4)\n"), false);
  assert.equal(passedAlone("\u2139 pass 0\n\u2139 fail 0\n\u2139 cancelled 0\n"), false);
});

test("one file is run by the closest rule, and a name that is no plain path is not run", () => {
  const rules = [{ check: "npm test", run: "npm test -- FILE", wrappers: [] }, { check: "npm test -- --slow", run: "npm run slow FILE", wrappers: [] }];
  assert.equal(aloneCommand("npm test -- --shard=1/2", "a.test.js", rules), "npm test -- a.test.js");
  assert.equal(aloneCommand("npm test -- --slow", "a.test.js", rules), "npm run slow a.test.js");
  assert.equal(aloneCommand("npm testing", "a.test.js", rules), null);
  assert.equal(aloneCommand("npm test", "-rf", rules), null);
});

test("the judge sees the failure and not the thousands of lines before it", () => {
  const long = "ok\n".repeat(50_000) + "\u23af\u23af Failed Tests 1 \u23af\u23af\n FAIL  a.test.js > x\nTimeout\n";
  assert.match(failurePart(long), /^\S+ Failed Tests 1/);
  const { state } = asked({ command: "c", output: long, alone: [{ file: "a.test.js", output: "passed" }], changed: ["b.js"], reached: [] });
  assert.ok(JSON.stringify(state).length < 2_000);
});

test("what is kept of a failed run names every failed file, says why, shows its end, and is never long", () => {
  const long = "ok\n".repeat(50_000), why = "\u23af\u23af Failed Tests 1 \u23af\u23af\n FAIL  tests/a.test.js > waits\nError: Test timed out in 30000ms.\n";
  const got = redPart(`${long}${why}${long} FAIL  tests/b.test.js > other\n${long}suite FAILED\n`);
  assert.match(got, /^ FAIL  tests\/a\.test\.js\n FAIL  tests\/b\.test\.js\n/);
  assert.match(got, /timed out in 30000ms/);
  assert.match(got, /suite FAILED$/);
  const names = Array.from({ length: 2_000 }, (_, i) => ` FAIL  tests/some/long/path/file-${i}.test.js > x`).join("\n");
  assert.ok(redPart(`${names}\n${long}`).length < 18_100);
  assert.equal(redPart("no such command\n"), "no such command");
});

test("a proof's files never go through a link out of the worktree, nor over what is there", () => {
  const dir = mkdtempSync(join(tmpdir(), "added-")), tree = join(dir, "tree"), shared = join(dir, "shared");
  try {
    [tree, shared].forEach((d) => mkdirSync(d));
    symlinkSync(shared, join(tree, "node_modules")), writeFileSync(join(tree, "a.js"), "1");
    const add = (path: string): boolean => addFiles(tree, [{ path, text: "2" }]);
    assert.deepEqual([add("node_modules/x/evil.js"), add("a.js"), add("../b.js"), add("tests/deep/b.js")], [false, false, false, true]);
    assert.deepEqual([readdirSync(shared), readFileSync(join(tree, "a.js"), "utf8")], [[], "1"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
