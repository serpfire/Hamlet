import assert from "node:assert/strict";
import { test } from "node:test";
import { failedFiles, kept, namedFailed } from "../src/flaky.ts";
import { spread, telling } from "../src/many.ts";

const rider = (task: string, paths: string[]) => ({ task, commit: task, paths, needs: [] });

test("every failed file and every count outlive the cut, also after a file with hundreds of failed tests", () => {
  const files = [...Array(50)].map((_, i) => `tests/f${i}.test.js`);
  const lines = files.flatMap((f, i) => [...Array(i === 0 ? 900 : 3)].map((_, n) => ` FAIL  ${f} > test ${n}`));
  const out = `${lines.join("\n")}\n Test Files  50 failed | 9 passed (59)\n${"ok, and so on\n".repeat(4000)}`;
  const short = kept(out, 20_000);
  assert.deepEqual([failedFiles(short), namedFailed(short)], [files, files]);
  assert.ok(short.split("\n").filter((l) => l.startsWith(" FAIL")).length <= 400, "the room is the same as before");
});

test("a line that is no test file does not hide the ones that are", () => {
  const out = "FAIL    a  exit 1 in 1ms\n FAIL  tests/a.test.js > holds\n FAIL  tests/a.test.js > again\n FAIL  |shared| tests/b.test.js > holds\n Test Files  2 failed (2)";
  assert.equal(failedFiles(out), null);
  assert.deepEqual(namedFailed(out), ["tests/a.test.js", "tests/b.test.js"]);
  assert.deepEqual(namedFailed("test at pipeline/x.test.js:4:1\n✖ holds"), ["pipeline/x.test.js"]);
});

test("the files that fewest changes could have broken are asked first, one of each kind, and one nothing touches last", () => {
  const reach: Record<string, string[]> = { all1: ["a", "b", "c"], all2: ["a", "b", "c"], onlyB: ["b"], none: ["z"] };
  const riders = [rider("A", ["a"]), rider("B", ["b"]), rider("C", ["c"])];
  assert.deepEqual(telling(["none", "all1", "all2", "onlyB"], riders, (f) => new Set(reach[f])), ["onlyB", "all1", "none"]);
  assert.deepEqual([spread([1, 2, 3], 5), spread([...Array(10).keys()], 5)], [[1, 2, 3], [0, 2, 4, 6, 8]]);
});
