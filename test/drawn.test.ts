import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { Engine } from "../src/engine.ts";
import { Files } from "../src/files.ts";
import { Looks } from "../src/look.ts";
import { Previews } from "../src/preview.ts";
import { readProject } from "../src/project.ts";
import { Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const CLEAR = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==", "base64");
/** What only this visit shows: opened again, the page has its first words and nothing else, whatever time it is given. */
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/look.css">
<body><div id="list">Loading</div><p id="late"></p><input id="name"><input type="checkbox" id="tick"><canvas id="chart" width="200" height="60"></canvas>
<div id="shade"></div><dialog id="ask"><p>Are you sure?</p></dialog>
<script>
window.arrive = () => {
  list.innerHTML = Array.from({ length: 60 }, (_, i) => "<div class=row>Row " + i + "</div>").join("");
  list.scrollTop = 700;
  // Nested as no parser would keep it.
  const p = document.createElement("p"), d = document.createElement("div"); d.textContent = "A block in a paragraph"; d.className = "row"; p.append("Before", d, "after"); late.append(p);
  document.getElementById("name").value = "typed here"; tick.checked = true;
  const c = chart.getContext("2d"); c.fillStyle = "#c33"; c.fillRect(20, 10, 120, 40);
  shade.attachShadow({ mode: "open" }).innerHTML = "<style>b { color: green; font-size: 30px }</style><b>In the shade</b>";
  const s = document.head.appendChild(document.createElement("style")); s.sheet.insertRule("#late { background: #def; padding: 12px }");
};
</script></body></html>`;
const CSS = "body { margin: 0; font: 16px sans-serif } #list { height: 260px; overflow: auto; border: 1px solid #888 } .row { padding: 6px; border-bottom: 1px solid #ccc }";

test("a drawing's picture shows the page as the person had it, and never one that differs", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "drawn-"));
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  writeFileSync(join(dir, "repo", "server.cjs"), `require("http").createServer((q, s) => { const css = q.url === "/look.css"; s.writeHead(200, { "Content-Type": css ? "text/css" : "text/html" }).end(require("fs").readFileSync(css ? "look.css" : "page.html")); }).listen(Number(process.argv[2]), "127.0.0.1", () => console.log("ready"));`);
  writeFileSync(join(dir, "repo", "page.html"), PAGE);
  writeFileSync(join(dir, "repo", "look.css"), CSS);
  git(join(dir, "repo"), "add", "-A");
  git(join(dir, "repo"), "commit", "-qm", "start");
  git(join(dir, "repo"), "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work", preview: { run: "node server.cjs PORT", sizes: ["900x700"] } }));
  const project = readProject(join(dir, "harness.json"));
  const engine = new Engine(new Store(":memory:", () => 0), project.rules), repo = new Repo(project), looks = new Looks(engine, repo);
  engine.createSwarm("s", "g", [{ key: "a", title: "A", brief: "b", deps: [], files: ["a"], checks: ["true"] }]);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(async () => (await browser.close(), await looks.close(), rmSync(dir, { recursive: true, force: true })));
  const { path } = await repo.open("s/a", []);
  const theirs = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
  await theirs.goto(`http://127.0.0.1:${await looks.address("s/a")}/`);
  const copy = readFileSync(join(import.meta.dirname, "../ui/copy.js")).toString("base64");
  const seen = () => theirs.evaluate(async (code) => (await import(`data:text/javascript;base64,${code}`)).copyPage(document.createElement("harness-comments")), copy) as Promise<any>;
  /** How many of the two pictures' points differ to the eye. */
  const differ = (a: Buffer, b: Buffer): Promise<number> => theirs.evaluate(async (both) => {
    const [x, y] = await Promise.all(both.map(async (b64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${b64}`;
      await image.decode();
      const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d")!;
      c.drawImage(image, 0, 0);
      return c.getImageData(0, 0, image.width, image.height).data;
    }));
    let n = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 40) n += 1;
    return n;
  }, [a.toString("base64"), b.toString("base64")]);
  const spot = async (page: any) => ({ path: "/", width: 900, height: 700, page });

  await theirs.evaluate(() => (window as any).arrive());
  const first = await looks.under("s/a", await spot(await seen()), { png: CLEAR, x: 10, y: 300, w: 100, h: 100 });
  assert.deepEqual([first.same, first.off, first.lost], [true, 0, 0]);
  assert.equal(await differ(await theirs.screenshot(), first.png), 0);
  await theirs.evaluate(() => (document.getElementById("ask") as HTMLDialogElement).showModal());
  const asked = await looks.under("s/a", await spot(await seen()), { png: CLEAR, x: 10, y: 300, w: 100, h: 100 });
  assert.equal(asked.same, true);
  await theirs.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  assert.equal(await differ(await theirs.screenshot(), asked.png), 0, "an open dialog stands over the page as it did");

  // The same from the preview itself: Draw, a rectangle over a row, Send. The agent is told what the mark is on.
  const told: string[] = [], files = new Files(engine.store, dir);
  const previews = new Previews(engine, looks, files, () => true, (task, words) => (told.push(words), void engine.send("owner", task, "note", words)));
  t.after(() => previews.close());
  const drawing = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
  await drawing.goto(`http://127.0.0.1:${await previews.port("s/a")}/`);
  await drawing.evaluate(() => (window as any).arrive());
  await drawing.getByRole("button", { name: "Draw", exact: true }).click();
  const board = drawing.frameLocator("iframe.board");
  await board.locator("label:has([data-testid=toolbar-rectangle])").click();
  await drawing.mouse.move(420, 160), await drawing.mouse.down(), await drawing.mouse.move(700, 230, { steps: 5 }), await drawing.mouse.up();
  await board.getByRole("button", { name: "Send to the agent" }).click({ timeout: 5000 });
  for (let i = 0; i < 100 && told.length === 0; i += 1) await drawing.waitForTimeout(100);
  assert.match(told[0], /as it was on [Tt]he owner's screen\.\n\[\[file:1 drawing\.png\]\][\s\S]*A rectangle is on #list/);

  // The agent changed the styles since: the picture would not be what was drawn on, so it holds the marks alone.
  const before = await seen();
  writeFileSync(join(path, "look.css"), CSS.replace("260px", "120px"));
  const moved = await looks.under("s/a", await spot(before), { png: DOT, x: 10, y: 300, w: 100, h: 100 });
  assert.ok(!moved.same && moved.off > 0);
});
