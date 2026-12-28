import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, ".."), pages = ["README.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
const read = (f: string): string => readFileSync(join(root, f), "utf8");
/** The name GitHub gives a heading in a link, or the one it was given. */
const anchors = (text: string): Set<string> => new Set([...[...text.matchAll(/^#+ (.+)$/gm)].map(([, h]) => h.toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-")), ...[...text.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)]);

test("every link and picture in the guide leads somewhere", () => {
  for (const page of pages) {
    for (const [, to] of read(page).matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
      const [file, part] = to.split("#"), at = file === "" ? join(root, page) : resolve(root, dirname(page), file);
      assert.ok(existsSync(at), `${page}: ${to}`);
      if (part) assert.ok(anchors(readFileSync(at, "utf8")).has(part), `${page}: ${to} has no such heading`);
    }
  }
});

test("the settings page names every setting there is, and none that is not", () => {
  const source = read("src/project.ts"), page = read("docs/5-settings.md");
  const known = ["name", "repo", "work", ...[.../^const DEFAULTS = \{(.*)\};$/m.exec(source)![1].replace(/\{[^{}]*\}|\[[^\]]*\]/g, "0").matchAll(/(\w+):/g)].map(([, k]) => k)];
  const told = new Set([...page.matchAll(/^\| `(\w+)[`.]/gm)].map(([, k]) => k));
  assert.deepEqual(known.filter((k) => !told.has(k) && !page.includes(`\`${k}.`)), []);
  const parts = ["run", "paths", "slow", "long", "only", "off"];
  assert.deepEqual([...told].filter((k) => !known.includes(k) && !parts.includes(k)), []);
});

test("every example of settings is JSON that can be read", () => {
  for (const page of pages) for (const [, block] of read(page).matchAll(/```json\n([\s\S]*?)```/g)) {
    const text = block.trim();
    assert.doesNotThrow(() => JSON.parse(text.startsWith('"') ? `{${text}}` : text), `${page}: ${text.slice(0, 80)}`);
  }
});
