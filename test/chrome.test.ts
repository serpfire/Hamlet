// A Chrome that does not start fails its test in time, and what the test had open is still cleared away, so the run can end.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { chrome } from "./chrome.ts";

test("what a test has open is cleared away when Chrome never starts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "chrome-")), stuck = join(dir, "chrome"), ends: (() => unknown)[] = [], told: string[] = [];
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(stuck, "#!/bin/sh\nexec sleep 2\n"), chmodSync(stuck, 0o755);
  const one = { after: (end: () => unknown) => void ends.push(end) } as unknown as TestContext;
  await assert.rejects(chrome(one, () => told.push("cleared"), { executablePath: stuck, timeout: 300 }), /Timeout 300ms exceeded/);
  for (const end of ends) await end();
  assert.deepEqual(told, ["cleared"]);
});
