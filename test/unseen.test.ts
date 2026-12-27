import assert from "node:assert/strict";
import { test } from "node:test";
import { STEERED, steered } from "../src/ports.ts";
import { showsTheSame } from "../src/unseen.ts";

const change = (was: string | null, is: string | null, path = "web/lib/a.js") => ({ path, was, is });
const steers = (path: string): boolean => path.startsWith("web/lib/");
const same = (was: string, is: string, path?: string): boolean => showsTheSame([change(was, is, path)], steers);
const other = (was: string, is: string): boolean => showsTheSame([change(was, is, "web/composables/a.js")], steers);

test("any change to what a script does counts as drawn, unless it is one that only steers", () => {
  const drawn: [string, string, string][] = [
    ["another field in a label", `rows.map((r) => ({ label: r.name }))`, `rows.map((r) => ({ label: r.email }))`],
    ["another number format", `show(formatCount(n))`, `show(formatShare(n))`],
    ["the same name for another format", `import { count as format } from "./f.js";\nshow(format(n))`, `import { share as format } from "./f.js";\nshow(format(n))`],
    ["the same name from another file", `import { format } from "./f.js";\nshow(format(n))`, `import { format } from "./g.js";\nshow(format(n))`],
    ["an import that takes the name of a global", `show(format(n))`, `import { format } from "./f.js";\nshow(format(n))`],
    ["a global in place of an import", `import { format } from "./f.js";\nshow(format(n))`, `show(format(n))`],
    ["a flipped condition", `if (ready) show(x)`, `if (!ready) show(x)`],
    ["a reversed sort", `rows.sort((a, b) => a.n - b.n)`, `rows.sort((a, b) => b.n - a.n)`],
    ["a compared word", `if (a === "x") show()`, `if (a === "y") show()`],
    ["a log that does something", `go()`, `go();\nconsole.log(show())`],
    ["an import that runs", `go()`, `import "./b.js";\ngo()`],
    ["a style sheet", `go()`, `import a from "./a.css";\ngo()`],
  ];
  for (const [what, was, is] of drawn) assert.equal(other(was, is), false, what);
  assert.equal(other(`go(x)`, `import { b } from "@/lib/b.js";\n/** Goes to x. */\nconsole.warn("left", x?.name);\ngo(x);`), true, "a comment, a log and an import");
  assert.equal(other(`import { b } from "./b.js";\ngo(x)`, `go(x)`), true, "an import nothing used");
  assert.equal(showsTheSame([change(null, `export const a = 1;`, "web/composables/new.js")], steers), true, "a new file that only calculates");
});

test("a script change that alters no word, number or drawing leaves the screen as it was", () => {
  assert.equal(same(`go(route.fullPath)`, `import { fresh } from "@/lib/b.js";\n// Loads "again".\ngo(fresh(route.fullPath))`), true);
  assert.equal(same(`if (a === "x") go()`, `if (isX(a)) go()`), true, "what is only compared is not shown");
  assert.equal(same(`go(p)`, `go(p.includes("#") ? q(p) : p)`), true);
  assert.equal(same(`go()`, `console.warn("left", 3); go()`), true, "a log is on no screen");
  assert.equal(same(`const a = (x) => x`, `const a = (x: string): string => x`, "web/lib/a.ts"), true);
  assert.equal(showsTheSame([
    change(`routes = [{ path: "/signup", name: "signup", component: () => import("./S.vue") }];\nif (to.path.startsWith("/signup")) go()`, `import { SIGNUP, isSignup } from "@/lib/s.js";\nroutes = [{ path: "/signup", name: SIGNUP, component: () => import("./S.vue") }];\nif (isSignup(to)) go()`),
    change(null, `export const SIGNUP = "signup";\nexport const isSignup = (r) => r.name === SIGNUP;`, "web/lib/s.js"),
  ], steers), true);
});

test("a script change that can alter what a person sees still counts as drawn", () => {
  const box = `const el = document.createElement("div");\nel.style.cssText = \`color: red;\`;\nel.innerHTML = \`<p>Wait</p>\`;`;
  const drawn: [string, string, string][] = [
    ["a word", `label = "Clicks"`, `label = "Visits"`],
    ["a word more", `go()`, `toast("Saved")`],
    ["a word less", `cols = ["Clicks", "Share"]`, `cols = ["Clicks"]`],
    ["an order", `cols = ["Clicks", "Share"]`, `cols = ["Share", "Clicks"]`],
    ["a size", `chart({ height: 300 })`, `chart({ height: 200 })`],
    ["a switch", `chart({ legend: true })`, `chart({ legend: false })`],
    ["markup", box, box.replace("Wait", "Hold on")],
    ["a colour", box, box.replace("red", "blue")],
    ["a drawing call", `go(el)`, `el.append(note)`],
    ["another page", `load(() => import("./A.vue"))`, `load(() => import("./B.vue"))`],
    ["a style sheet", `go()`, `import "./a.css";\ngo()`],
    ["code that cannot be read", `go()`, `go(<b>hi</b>)`],
  ];
  for (const [what, was, is] of drawn) assert.equal(same(was, is), false, what);
  assert.equal(showsTheSame([change(`go()`, null)], steers), false, "a file that is gone");
  assert.equal(showsTheSame([change(null, `export const title = "Welcome";`)], steers), false, "a new file with words of its own");
  assert.equal(showsTheSame([change(`a = "Clicks"`, `a = b`), change(`b = 1`, `b = 1; c = "Clicks"`, "web/lib/b.js")], steers), false, "a word that moved into a file that was there");
});

test("work on a file that steers is told to check the page it leads to", () => {
  const project = { preview: { steers: ["web/lib/a.js"] } } as unknown as Parameters<typeof steered>[1];
  assert.deepEqual([steered(["web/lib/a.js", "x"], project), steered(["web/lib/b.js"], project), steered(["web/lib/a.js"], { preview: null })], [true, false, false]);
  assert.match(STEERED, /page each changed path leads to/);
});
