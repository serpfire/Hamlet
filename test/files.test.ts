import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Refused } from "../src/engine.ts";
import { Files } from "../src/files.ts";
import { Store } from "../src/store.ts";

test("a file is kept under its own number, and an agent is given where to open it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = new Files(new Store(":memory:", () => 0), dir);
  const mark = files.keep("../../etc/Notes [v2].md", Buffer.from("# hi"));
  assert.equal(mark, "[[file:1 Notes  v2 .md]]");
  assert.equal(files.forAgent(`See ${mark} please`), `See [attached file "Notes  v2 .md": open ${join(dir, "files", "1.md")}] please`);
  assert.equal(readFileSync(join(dir, "files", "1.md"), "utf8"), "# hi");
  assert.equal(files.forAgent("[[file:9 gone.pdf]]"), "[[file:9 gone.pdf]]");
  for (const [name, bytes] of [["a.pdf", "%PDF-1.7"], ["a.gif", "GIF89a"], ["a.svg", "<svg xmlns='x'/>"], ["a.webp", "RIFF0000WEBP"]]) files.keep(name, Buffer.from(bytes));
  for (const [name, bytes] of [["a.exe", "MZ"], ["a.png", "not a png"], ["a.txt", "a\0b"], ["a.md", ""], ["", "x"]]) assert.throws(() => files.keep(name, Buffer.from(bytes)), Refused, name);
});
