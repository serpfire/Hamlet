// What a look measures at phone width. Each fault stands beside what looks like one and is meant that way.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";
import { Engine, RULES } from "../src/engine.ts";
import { type Ask, Looks, type Step } from "../src/look.ts";
import { type Found, inWords, onPhone } from "../src/phone.ts";
import { UNTOUCHED, type Repo } from "../src/repo.ts";
import { Store } from "../src/store.ts";

const html = (body: string): string => `<!doctype html><html lang="en"><title>t</title><style>body{margin:0;font:16px/1.5 monospace}button,input{font:inherit;min-height:44px}.row{display:flex}.card{overflow:hidden;width:360px}.dots{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style><body>${body}</body></html>`;
const NONE: Found = { page: [], wide: [], little: [], moves: [], cut: [], gone: [], low: [] };
const wide = (w: number): string => `<div style="width:${w}px">wide</div>`, frame = (more: string, inside: string): string => `<main style="height:800px;${more}"><h1>Topics</h1>${inside}</main>`;
/** A name that has `room` px beside a button. */
const beside = (name: string, room = 35): string => `<div class="row" style="width:300px;margin:16px"><p class="dots" style="min-width:0;margin:0">${name}</p><button style="flex:0 0 ${300 - room}px">Resend</button></div>`;
const NAME = "Emergency roof repair", squeezed: Partial<Found> = { little: [`"${NAME}"`] };
const CASES: readonly (readonly [what: string, body: string, found: Partial<Found>])[] = [
  // The page slides sideways.
  ["a page that is too wide", wide(500), { page: ["110px"] }],
  ["the box an app's page scrolls down in", frame("overflow-y:auto", wide(500)), { wide: ["110px"] }],
  ["the same as the body, in a page that hides what is past it", `<style>html{overflow:hidden;height:100%}body{overflow-y:auto;height:100%}</style><h1>Topics</h1>${wide(500)}`, { wide: ["110px"] }],
  ["a board that is told to scroll sideways, and steps that stop one by one", frame("overflow:auto", wide(500)), { moves: ["110px"] }],
  ["steps that stop one by one", frame("overflow-x:auto;scroll-snap-type:x mandatory", wide(500)), {}],
  ["a table and a note that scroll by themselves", `<div style="overflow-y:auto;height:200px"><h1>Note</h1>${wide(500)}</div><div style="overflow-x:auto;height:500px"><p style="width:900px">28K a month</p><p style="width:420px;text-align:right">9K a month</p></div>`, {}],
  // Squeezed to nothing.
  ["dots after a letter", beside(NAME), squeezed],
  ["the same where sideways scrolling is off", `<style>body{overflow-x:hidden}</style>${beside(NAME)}`, squeezed],
  ["the same in a window that stays", `<div style="position:fixed;inset:0">${beside(NAME)}</div>`, squeezed],
  ["a name with no room at all", beside(NAME, 0), squeezed],
  ["ordinary dots", beside(NAME, 150), {}],
  ["names that were put away: with no width, with none allowed, in a folded panel or column, for screen readers, in a closed drawer, and in a button with a picture", `<nav style="position:absolute;left:-400px">${beside(NAME)}</nav><div class="row"><div style="width:0;overflow:hidden"><p class="dots">${NAME}</p></div><p class="dots" style="max-width:0">${NAME}</p><div style="flex:0 1 0px;min-width:0"><p class="dots">${NAME}</p></div><p>Here</p></div>
    <div style="display:grid;grid-template-columns:0fr"><p class="dots" style="min-width:0">${NAME}</p></div><span class="dots">${NAME}</span><span class="dots" style="position:absolute;width:1px;height:1px">${NAME}</span>
    <button class="row" style="width:48px"><i style="flex:0 0 32px"></i><span class="dots" style="flex:1;min-width:0">Archive</span></button>`, {}],
  ["a name of one letter on each line", `<h1 style="width:12px;overflow-wrap:anywhere;font-size:16px">Northside</h1>`, { little: [`"Northside"`] }],
  ["numbers over a total, a name in two pieces, and a language with a word for each sign", `<p style="width:50px;overflow-wrap:anywhere">Northside</p><p style="width:60px">1<br>2<br>3<br>4<br>Total</p><p style="width:34px">\u6bcf\u6708\u6709\u673a\u641c\u7d22\u6d41\u91cf</p>`, {}],
  ["a field that shows two letters of its value, and one that shows most", `<input aria-label="Color" value="#1a73e8" style="width:34px;padding:8px"><input aria-label="Page" value="https://example.com/blog/your-post" style="width:200px">`, { little: [`"#1a73e8"`] }],
  ["a page with a formula", `<h1>Formula</h1><div class="card"><p style="width:420px;text-align:right"><math><mi>x</mi><mo>=</mo><mn>123456</mn></math></p></div>`, {}],
  // Cut off at the side.
  ["a figure that a card cuts off", `<div class="card tall"><div class="row" style="width:420px"><p style="flex:1">Clicks</p><p>28K a month</p></div></div>`, { cut: [`"28K a month" by 60px in div.card.tall`] }],
  ["a row that the window cuts off", `<style>body{overflow-x:hidden}</style><p style="width:430px;text-align:right">many words in one line</p>`, { cut: [`"many words in one line" by 40px in the window`] }],
  ["a figure past the side of a window that stays", `<div style="position:fixed;left:0;width:460px"><p style="text-align:right">28K a month</p></div>`, { cut: [`"28K a month" by 70px in the window`] }],
  ["a closed drawer, the next slide, names that move along or fade, words for screen readers and a closed part", `<div class="card" style="position:relative;height:200px"><nav style="position:absolute;left:0;transform:translateX(-100%)"><button>Menu item</button></nav><div class="row"><p style="flex:0 0 360px">Here</p><p>Next slide</p></div></div><div class="card">Card<p style="position:absolute;left:0;width:380px;text-align:right">Held by the page</p></div>
    <div class="card"><div class="row" style="transform:translateX(-30px)"><p style="flex:0 0 200px">First name</p><p style="flex:0 0 200px;text-align:right">Second name</p></div></div><div class="card" style="mask-image:linear-gradient(90deg,#000,transparent)"><p style="width:400px;text-align:right">Fades</p></div>
    <span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">Skip this</span><a href="#a" style="position:absolute;left:-999px">Skip to the page</a><div style="height:0;overflow:hidden;width:360px"><p style="width:420px;text-align:right">A closed part</p></div>`, {}],
  // Past an edge that nothing scrolls beyond.
  ["a window taller than the phone that does not scroll", `<div style="position:fixed;top:0;left:0;right:0"><div style="height:900px">Long</div><button>Save</button></div>`, { gone: [`"Save"`] }],
  ["the same window once it scrolls", `<div style="position:fixed;inset:0;overflow-y:auto"><div style="height:900px">Long</div><button>Save</button></div>`, {}],
  ["a menu that opens out of its page's top", `<div style="height:60px"></div>${frame("overflow-y:auto", `<div style="position:relative"><div style="position:absolute;bottom:50px"><button style="display:block">PDF</button><button style="display:block">Word</button></div></div>`)}`, { gone: [`"PDF"`] }],
  ["a closed sheet, one that is pulled up, a hidden header, a link that shows with the focus, and a page whose body scrolls", `<style>html,body{height:100%;overflow-x:hidden}</style><div style="position:fixed;bottom:0;transform:translateY(100%)"><button>Apply</button></div><div style="position:fixed;top:600px"><div style="height:400px">Pull</div><button>Filter</button></div>
    <header style="position:fixed;top:-60px"><button>Menu</button></header><a href="#a" style="position:absolute;top:-40px">Skip</a><div style="height:1200px"></div><button>Terms</button>`, {}],
  ["a window whose own part scrolls behind the words that are put in it", `<x-box style="position:fixed;inset:0"><div style="height:900px">Long</div><button>Save</button></x-box><script>document.querySelector("x-box").attachShadow({ mode: "open" }).innerHTML = '<div style="height:100%;overflow-y:auto"><slot></slot></div>'</script>`, {}],
  // Low for a thumb.
  ["buttons of several heights", `<style>button,input{min-height:0}.by{position:relative}.by::after{content:"";position:absolute;inset:-9px}</style><button style="height:20px;padding:0">Low</button><button style="height:30px">High enough</button><p>Read <a href="#a">our terms</a> first.</p><label style="display:block;padding:14px"><input type="checkbox"> I agree</label><label for="all" style="display:block;line-height:2">All</label><div class="row"><input type="checkbox" id="all"><button class="x" style="height:20px"></button></div>
    <div style="cursor:pointer;padding:14px"><a href="#b" style="display:block;line-height:1">A whole row</a></div><a href="#c" class="by" style="display:block;width:80px;line-height:1">Near</a><button disabled style="height:20px">Off</button>`, { low: [`"Low" 20px`, "one with no name (button.x in div.row) 20px"] }],
];

test("a phone's width shows a page that slides and words with no room, and leaves alone what is meant so", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "phone-")), pages: Record<string, string> = {};
  const dev = createServer((q, s) => void s.writeHead(q.url! in pages ? 200 : 204, { "Content-Type": "text/html" }).end(q.url! in pages ? html(pages[q.url!]) : undefined));
  await new Promise<void>((r) => dev.listen(0, "127.0.0.1", r));
  const browser = await chrome(t, () => (dev.close(), rmSync(dir, { recursive: true, force: true })));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  for (const [what, is, found] of CASES) {
    await page.setContent(html(is));
    assert.deepEqual(await page.evaluate(onPhone), { ...NONE, ...found }, what);
  }
  await page.setContent(html(frame("overflow-y:auto", `${wide(500)}<div style="height:3000px"></div>`)));
  const stands = (): Promise<unknown[]> => page.evaluate(() => { const m = document.querySelector("main")!; return [m.scrollTop, m.scrollLeft, getComputedStyle(m).overflowY]; });
  await page.evaluate(() => document.querySelector("main")!.scrollTo(50, 300));
  await page.evaluate(onPhone);
  assert.deepEqual(await stands(), [300, 50, "auto"], "the page stands as it stood");

  // These pages load nothing later, so none is waited for.
  const opens = browser.newContext.bind(browser);
  browser.newContext = async (how) => { const context = await opens(how); context.on("page", (p) => void (p.waitForLoadState = async () => {})); return context; };
  const store = new Store(":memory:", () => 0), preview = { sizes: ["390x844"], scheme: "light", most: 20, looks: 1, minText: 16 };
  let tree = "main", main = "main";
  // A tree with a change in it has another name than main, and so has an older main.
  const repo = { project: { work: dir, preview }, snapshot: async () => tree, drawn: async (_: string, of: string) => (of === main ? UNTOUCHED : of), live: async () => [] };
  const looks = new Looks(new Engine(store, RULES), repo as unknown as Repo);
  Object.assign(looks, { server: async () => ({ port: (dev.address() as AddressInfo).port }), open: async () => browser });
  const look = async (...asks: readonly (string | Ask)[]) => (await looks.take("s/a", "s/a#1", asks.map((a) => (typeof a === "string" ? { path: a } : a)))).map((s) => ({ blocks: s.blocks, problems: s.problems.filter((p) => !p.startsWith("words cut off: ")) }));
  const LITTLE = "words in so narrow a place that a letter or two shows at a time, or none:", SLIDES = "the page scrolls sideways by", ON = "on this screen before your change", OLDER = "No look of yours shows this page as it was before your change, so this may be older. Mend it if it is yours";

  // Before its change a task is stopped by nothing that stands there.
  Object.assign(pages, { "/new": "<style>@media (pointer: fine) { h1 { width: 600px } }</style><h1>Made for a thumb</h1>", "/old": wide(500) + beside("Storm damage, seen 2 minutes ago"), "/down": "<h1>Up</h1>" });
  const [fine, old] = await look("/new", "/old", "/down");
  assert.deepEqual(fine, { blocks: [], problems: [] });
  assert.deepEqual(old, { blocks: [], problems: [`${ON}: ${SLIDES} 110px`, `${ON}: ${LITTLE} "Storm damage, seen 2 minutes ago"`] });
  // After it, what is new stops it. What was there does not, whatever its words are by now, and neither does what no look shows to be new.
  tree = "changed";
  Object.assign(pages, { "/new": frame("overflow-y:auto", wide(500)) + beside(NAME), "/old": wide(520) + beside(NAME) + `<button>Filter</button>`, "/down": `${beside(NAME)}<script>throw new Error("down")</script>` });
  const [brings, had, opened, came] = await look("/new", "/old", { path: "/old", steps: [{ click: "Filter" }] }, "/down");
  assert.deepEqual(brings, { blocks: [`${SLIDES} 110px. It was not so before your change`, `${LITTLE} "${NAME}". It was not so before your change`], problems: [] });
  assert.deepEqual(had, { blocks: [], problems: [`${ON} too, so it does not stop you: ${SLIDES} 130px`, `${ON} too, so it does not stop you: ${LITTLE} "${NAME}"`] });
  assert.deepEqual(opened, { blocks: [`${SLIDES} 130px`], problems: [`${LITTLE} "${NAME}". ${OLDER}`] }, "a page that slides as a whole stops a change as it always did, unless it was seen to");
  assert.deepEqual(came, { blocks: ["the page threw: down"], problems: [`${LITTLE} "${NAME}". ${OLDER}`] }, "a page that did not come up well is set beside nothing");
  assert.deepEqual(store.all("select path, phone is null bad from looks where look = 2 group by path").map((r) => [r.path, r.bad]), [["/down", 1], ["/new", 0], ["/old", 0]], "and nothing beside it later");
  assert.match((await looks.problems("s/a", "changed")).join(), /\/new at 390x844: the page scrolls sideways by 110px\. It was not so/);
  // On a newer main, the looks at the older one tell nothing. A page on which this cannot be measured is seen all the same.
  main = "newer";
  pages["/new"] = `<script>Element.prototype.checkVisibility = () => { throw new Error("not here") }</script>${beside(NAME)}`;
  const [moved, odd] = await look("/old", "/new");
  assert.deepEqual(moved.problems, [`${LITTLE} "${NAME}". ${OLDER}`]);
  assert.deepEqual(odd, { blocks: [], problems: ["what a phone shows badly could not be measured here: Error: not here"] });
  // What is typed is typed once, in the first window. Whoever has not seen that page on a phone is told so.
  preview.sizes = ["800x600", "390x844"];
  pages["/form"] = `<label>Name <input></label>`;
  const typed = { path: "/form", steps: [{ type: "x", into: "Name" } satisfies Step] }, once = { blocks: [], problems: ["you typed on this page, so it was seen at 800x600 only. Look at it once more without typing, to see it on a phone"] }, quiet = { blocks: [], problems: [] };
  assert.deepEqual([await look(typed), await look(typed, "/form"), await look(typed)], [[once], [quiet, quiet, quiet], [quiet]]);
});

test("what is only told is told once it is new, and a long list is cut short", () => {
  assert.deepEqual(inWords({ ...NONE, cut: [`"9 min" by 12px in div`, `"Name" by 8px in div`], low: [..."abcdefgh"] }, [{ ...NONE, cut: [`"2 min" by 10px in div`] }]),
    { blocks: [], problems: [`words cut off at the side, where nothing scrolls to the rest: "Name" by 8px in div`, "lower than 24px, so hard to hit with a thumb: a, b, c, d, e, f and 2 more"] });
  // A page that slid in its own frame and now slides as a whole has the same fault as before.
  assert.deepEqual(inWords({ ...NONE, page: ["90px"] }, [{ ...NONE, wide: ["100px"] }]).blocks, []);
});
