import assert from "node:assert/strict";
import { test } from "node:test";
import { onlyCalculates } from "../src/calculates.ts";
import { showsTheSame } from "../src/unseen.ts";

const passes = (was: string | null, is: string | null): boolean => onlyCalculates({ path: "web/lib/a.js", was, is });
const LABELS = `const NAMES = { a: "Visits per day" };\nexport function nameOf(k) { return NAMES[k]; }\n`;

test("new and changed calculations draw nothing", () => {
  const fine: [string, string | null, string][] = [
    ["a new file of sums", null, `import { rate } from "./rate.js";\nexport const KEYS = Object.freeze(["clicks", "sold_items", "priceSum"]);\nexport const sum = (rows) => rows.reduce((n, r) => n + (r["clicks"] ?? 0), 0);\nexport const share = (a, b) => (b > 0 ? rate(a / b) : null);`],
    ["a sum that adds one more field", `export const sum = (r) => r.a;`, `export const sum = (r) => r.a + r.b;`],
    ["a reversed sort", `export const top = (rows) => rows.toSorted((a, b) => a.n - b.n);`, `export const top = (rows) => rows.toSorted((a, b) => b.n - a.n);`],
    ["a sum beside words that stay", `${LABELS}export const sum = (r) => r.a;`, `${LABELS}export const sum = (r) => r.a + r.b;`],
    ["an error's words", `export function f(x) { return x; }`, `const kindOf = (x) => (x === null ? "No value" : "A value");\nexport function f(x) { requireList(x, "f: the rows"); if (!x) throw new TypeError(\`f: rows are missing, got \${kindOf(x)}\`); return x; }`],
    ["a query", null, `import { VIEW } from "./view.js";\nexport const ROWS_SQL = \`\n  SELECT a, SUM(b) AS b\n  FROM \${VIEW}\n  GROUP BY a\`;`],
    ["a new name for the same value, beside words", `const MOST = 3 * 4;\nexport const f = (n) => (n > MOST ? "Too many" : "");`, `export const PICKS_MOST = 3 * 4;\nexport const f = (n) => (n > PICKS_MOST ? "Too many" : "");`],
    ["a key that stands for nothing", `export const NONE = "none";\nexport const f = (m, k) => m.get(k) ?? NONE;`, `export const NONE = "none";\nexport const f = (m, k) => m.get(k.id) ?? NONE;`],
    ["words that nothing used any more", `${LABELS}export const sum = (r) => r.a;`, `export const sum = (r) => r.a;`],
  ];
  for (const [what, was, is] of fine) assert.equal(passes(was, is), true, what);
  assert.equal(showsTheSame([{ path: "web/lib/a.js", was: null, is: fine[0][2] }]), true);
});

test("a script that holds words, looks or drawing, or that cannot be told, counts as drawn", () => {
  const drawn: [string, string | null, string | null][] = [
    ["a file that is gone", `export const a = 1;`, null],
    ["code that cannot be read", null, `export const a = <b>hi</b>;`],
    ["words", null, `export const a = "Visits per day";`],
    ["one word", null, `export const a = "Clicks";`],
    ["built words", null, "export const a = (n) => `${n} clicks`;"],
    ["words behind a condition that changed", `export const f = (n) => (n > 1 ? "Good" : "Bad");`, `export const f = (n) => (n > 2 ? "Good" : "Bad");`],
    ["another field as the label", `export const f = (r) => ({ label: r.name });`, `export const f = (r) => ({ label: r.email });`],
    ["words from a list of them", `export const f = () => COLOUR_TEXT.a;`, `export const f = () => COLOUR_TEXT.b;`],
    ["classes", null, `export const a = "text-red-500 flex";`],
    ["one class", null, `export const a = (on) => (on ? "hidden" : "");`],
    ["a colour", null, `export const a = ["#c33", "#3c3"];`],
    ["a size", `export const a = { width: 10 };`, `export const a = { width: 20 };`],
    ["a switch", `export const SHOW_NOTE = false;`, `export const SHOW_NOTE = true;`],
    ["a format", null, `export const a = (n) => n.toFixed(2);`],
    ["a call for a format", null, `import { formatCount } from "./f.js";\nexport const a = (n) => formatCount(n);`],
    ["a drawing call", null, `import { h } from "vue";\nexport const a = () => h(X);`],
    ["the page itself", null, `export const a = () => document.body;`],
    ["a component", null, `import A from "./A.vue";\nexport const a = A;`],
    ["a component loaded late", null, `export const a = () => import("./A.vue");`],
    ["a style sheet", `export const a = 1;`, `import "./a.css";\nexport const a = 1;`],
    ["a package that may draw", null, `import { Chart } from "chart.js";\nexport const a = Chart;`],
    ["code that runs at once", `export const a = 1;`, `export const a = 1;\nstart(a);`],
    ["another order", `const a = f();\nconst b = g();`, `const b = g();\nconst a = f();`],
    ["an error's words that are shown too", null, `const why = () => "Not a list";\nexport const f = (x) => { if (!x) throw new Error(why()); return why(); };`],
    ["an error's words that the person may read", null, `export const f = (x) => { if (!x) throw new Error("Choose a site first."); };`],
    ["words that another file can show", null, `export const MOST = "Pick at most three";\nexport const f = (x) => { if (!x) throw new TypeError(MOST); };`],
    ["another choice of words that stay", `const GOOD = "Looks good", BAD = "Needs work";\nexport const f = (n) => (n > 1 ? GOOD : BAD);`, `const GOOD = "Looks good", BAD = "Needs work";\nexport const f = (n) => (n > 1 ? BAD : GOOD);`],
    ["words through another function", `const say = (n) => (n > 1 ? "Good" : "Bad");\nconst tell = (n) => say(n);\nexport const f = (n) => tell(n);`, `const say = (n) => (n > 1 ? "Good" : "Bad");\nconst tell = (n) => say(n);\nexport const f = (n) => tell(-n);`],
    ["the same name from another file", `import { a } from "./a.js";\nexport const f = () => a();`, `import { a } from "./b.js";\nexport const f = () => a();`],
    ["a class as a key", null, `export const f = (d) => ({ "text-green-600": d > 0 });`],
    ["words as a key", null, `export const f = (m, r) => m.set("Top items", r);`],
    ["built words as a key", null, "export const f = (m, n, r) => m.set(`Week ${n}`, r);"],
    ["a button's size", null, `export const a = { size: "sm" };`],
    ["a button's kind", null, `export const a = { variant: "ghost" };`],
    ["a chart's points", `export const a = { pointRadius: 0 };`, `export const a = { pointRadius: 5 };`],
    ["a capital letter", null, `export const f = (s) => s[0].toUpperCase() + s.slice(1);`],
    ["a guard whose answer is used", null, `export const f = (x) => checkRows(x, "Not a list");`],
    ["words that were taken out of what is still used", `export const f = () => "Clicks";`, `export const f = (k) => k;`],
  ];
  for (const [what, was, is] of drawn) assert.equal(passes(was, is), false, what);
});
