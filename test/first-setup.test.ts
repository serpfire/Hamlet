import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readProject } from "../src/project.ts";
import { firstSettings } from "../src/setup.ts";

test("the first settings name only what the project has, and Hamlet takes them as they are", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "first-")), file = join(dir, "harness.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (has: { codex: boolean; github: boolean }, main = "main") => (writeFileSync(file, JSON.stringify(firstSettings("app", dir, has, main))), readProject(file));
  assert.deepEqual([read({ codex: false, github: false }).landChecks, read({ codex: false, github: false }).sources], [[], []]);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run", lint: "eslint ." } }));
  writeFileSync(join(dir, "package-lock.json"), "{}");
  assert.deepEqual(read({ codex: true, github: true }).apiKeys, ["claude"], "Claude is paid for by key unless someone says otherwise");
  const full = read({ codex: true, github: true }, "trunk");
  assert.deepEqual([full.landChecks.map((c) => c.run), full.setup, full.main, full.sources], [["npm run lint", "npm test"], ["npm ci"], "trunk", ["issue", "pull"]]);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepEqual(read({ codex: true, github: false }).landChecks, []);
});
