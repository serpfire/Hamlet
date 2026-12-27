import assert from "node:assert/strict";
import { test } from "node:test";
import { isTest, namedIn, reachedFrom, firstRed } from "../src/blame.ts";

const files = ["api/src/lib/sum.js", "api/tests/sum.test.js", "api/tests/ok.test.js", "web/src/lib/x.ts", "web/src/view.vue", "web/src/lib/tests/x.test.ts"];

test("only a failure's own lines name files, whichever runner printed them", () => {
  const vitest = " \u001b[32m✓\u001b[39m tests/ok.test.js (3 tests)\n \u001b[31mFAIL\u001b[39m  tests/sum.test.js > adds\nAssertionError: expected 1 to be 3\n ❯ src/lib/sum.js:4:9";
  assert.deepEqual([...namedIn(vitest, files)], [["tests/sum.test.js", "api/tests/sum.test.js"], ["src/lib/sum.js", "api/src/lib/sum.js"]]);
  assert.deepEqual([...namedIn("    at add (/work/trees/batch-1/api/src/lib/sum.js:4:9)\n    at node:internal/x.js", files).values()], ["api/src/lib/sum.js"]);
  assert.deepEqual([...namedIn("Error: nothing here is a file of ours, not even other.js", files)], []);
});

test("a test reaches what it imports, by path or by alias, and no further than the code goes", () => {
  const code: Record<string, string> = { "web/src/lib/tests/x.test.ts": 'import { x } from "../x";\nimport "vitest";', "web/src/lib/x.ts": 'const v = import("@/view.vue");', "web/src/view.vue": "" };
  assert.deepEqual([...reachedFrom(["web/src/lib/tests/x.test.ts"], files, (p) => code[p])], ["web/src/lib/tests/x.test.ts", "web/src/lib/x.ts", "web/src/view.vue"]);
  assert.deepEqual(["a/x.test.js", "tests/x.py", "test_x.py", "src/contest.js", "src/latest/x.js"].map(isTest), [true, true, true, false, false]);
});

test("the first red place is found wherever it is, in far fewer tries than there are places", async () => {
  for (const n of [1, 2, 3, 5, 32]) for (let at = 0; at < n; at += 1) for (const few of [1, 2, 3]) {
    const asked: number[] = [];
    assert.equal(await firstRed(n, few, async (i) => (asked.push(i), i >= at)), at);
    assert.equal(new Set(asked).size, asked.length, "no place is asked twice");
    assert.ok(n < 32 || asked.length <= 9, `${asked.length} tries`);
  }
});
