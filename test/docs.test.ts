import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { released } from "../src/news.ts";
import { PRACTICE } from "../src/project.ts";

const root = join(import.meta.dirname, ".."), pages = ["README.md", "CHANGELOG.md", "INSTALL.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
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

test("the first page quotes the words the practice site puts in the box", () => {
  const { first, then } = PRACTICE.guide;
  for (const words of [first, then]) assert.ok(read("docs/1-first-change.md").includes(`\n> ${words}\n`), words);
});

test("every place the Guide page leads to is there", () => {
  // A place such as work/board is one view of a page, and the views stand in the page's own file.
  const app = read("ui/app.js"), views = read("ui/work.js"), there = (place: string): boolean => { const [name, view] = place.split("/"); return app.includes(`["${name}", "`) && (view === undefined || (name === "work" && views.includes(`["${view}", "`))); };
  const to = [...read("ui/guide.js").matchAll(/to: "([^"]+)"/g)].map(([, x]) => x);
  assert.ok(to.length > 15);
  for (const x of to) {
    const [page, part] = x.split("#");
    if (page === "") assert.ok(part === "chat" || there(part), x);
    else assert.ok(!part || anchors(read(`docs/${page}`)).has(part), x);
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

test("every part of the changelog has a version and a day, the newest first, and says what to do where something has to be done", () => {
  const [, ...parts] = read("CHANGELOG.md").split(/^## /m), versions = parts.map((part, i) => {
    const [, major, minor, day] = /^(\d+)\.(\d+) · (.+)\n/.exec(part) ?? assert.fail(`not a version and a day: ${part.split("\n")[0]}`);
    assert.ok((i === 0 && day === "not released yet") || (/^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(day) && !Number.isNaN(Date.parse(day))), day);
    const before = part.indexOf("**Before you update**");
    if (before >= 0) assert.match(part.slice(before), /^\*\*Before you update\*\*\n\n- \S/, `${major}.${minor} says nothing under Before you update`);
    const groups = [...part.matchAll(/^\*\*(.+)\*\*$/gm)].map(([, name]) => name);
    assert.deepEqual(groups, [...new Set(groups)], `${major}.${minor} has a group twice`);
    // The card on Today would call something to do that stands under any other name plain news.
    for (const name of groups) assert.ok(["Before you update", "New", "Better", "Changed", "Fixed"].includes(name), `${major}.${minor} has a group "${name}"`);
    return Number(major) * 1000 + Number(minor);
  });
  assert.ok(versions.length > 0);
  // The card on Today reads the same file. What it cannot read, nobody with an older copy hears of.
  const dated = parts.filter((p) => !p.split("\n")[0].endsWith("not released yet")).map((p) => p.split(" ")[0]);
  assert.deepEqual(released(read("CHANGELOG.md")).map((p) => p.version), dated);
  for (const part of parts.filter((p) => !p.startsWith("0.1 "))) assert.match(part, /^.+\n\n\*\*/, `${part.split("\n")[0]} says something outside a group, which the card leaves out`);
  assert.deepEqual(versions, [...new Set(versions)].sort((a, b) => b - a));
});
