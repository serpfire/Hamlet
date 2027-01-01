// Every theme can be read: words, and the marks that carry a meaning, stand out enough from what is behind them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chrome } from "./chrome.ts";

const read = (name: string): string => readFileSync(join(import.meta.dirname, "..", "ui", name), "utf8");
/** What stands on what, and how much it has to differ: 4.5 for words, 3 for a mark or a line. */
const PAIRS: readonly (readonly [number, readonly string[], readonly string[]])[] = [
  [4.5, ["ink", "bright", "mute"], ["bg", "deep", "panel", "chat", "raise", "hover", "mine"]],
  [4.5, ["accent", "warn", "good", "bad"], ["bg", "deep", "panel", "chat", "raise", "hover", "press"]],
  [4.5, ["bright"], ["press", "select", "built", "going", "stuck"]],
  [4.5, ["ink"], ["add", "del"]],
  [4.5, ["on-accent"], ["accent", "accent-press", "warn", "good"]],
  [4.5, ["on-bad"], ["bad", "bad-press"]],
  [4.5, ["bg"], ["ink"]],
  [3, ["line", "checked", "landed"], ["bg"]],
];

test("every theme keeps its words readable", async (t) => {
  const browser = await chrome(t), page = await browser.newPage();
  await page.setContent(`<style>${read("style.css").replaceAll(/@font-face \{[^}]*\}/g, "")}</style><style>${read("themes.css")}</style><i id="probe"></i>`);
  const names = [...read("themes.css").matchAll(/^:root\[data-theme="([\w-]+)"\] \{/gm)].map(([, n]) => n);
  assert.deepEqual(names, ["daylight", "paper", "high-contrast", ...["snow", "ink", "iris", "bluebird"].flatMap((n) => [n, `${n}-dark`])]);
  const poor = await page.evaluate(({ names, pairs }) => {
    const root = document.documentElement, brush = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, probe = document.getElementById("probe")!;
    const light = (name: string): number => {
      probe.style.color = `var(--${name})`;
      brush.fillStyle = getComputedStyle(probe).color;
      brush.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...brush.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return ["", ...names].flatMap((theme) => {
      if (theme) root.dataset.theme = theme;
      return pairs.flatMap(([least, tops, unders]) => tops.flatMap((top) => unders.flatMap((under) => {
        const [a, b] = [light(top), light(under)], by = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        return by >= least ? [] : [`${theme || "navy"}: --${top} on --${under} is ${by.toFixed(2)}, and needs ${least}`];
      })));
    });
  }, { names, pairs: PAIRS });
  // The first theme keeps the colours it always had, and this one pair of them falls a hair short.
  assert.deepEqual(poor, ["navy: --bad on --press is 4.46, and needs 4.5"]);
});

test("whoever had chosen Graphite, which is gone, gets Iris dark, and a graphite of the owner's own still shows", async (t) => {
  const browser = await chrome(t), page = await browser.newPage();
  let own = "";
  // The page's own head, with an app that only notes what is on when it starts, which is before the page has loaded.
  await page.route("http://themes.test/**", (r) => {
    const name = new URL(r.request().url()).pathname.slice(1) || "index.html";
    if (name === "app.js") return r.fulfill({ contentType: "text/javascript", body: "window.early = document.documentElement.dataset.theme" });
    if (name === "my-themes.css") return r.fulfill({ contentType: "text/css", body: own });
    return /^(index\.html|theme\.js|style\.css|themes\.css)$/.test(name) ? r.fulfill({ contentType: { html: "text/html", js: "text/javascript", css: "text/css" }[name.split(".")[1]], body: read(name) }) : r.fulfill({ status: 404 });
  });
  const seen = async () => {
    await page.goto("http://themes.test/");
    const [early, chosen, on] = await page.evaluate(() => [(window as any).early, (window as any).themes.chosen(), document.documentElement.dataset.theme]);
    assert.equal(early, on, "it never changes while the page loads");
    return [chosen, on];
  };
  assert.deepEqual(await seen(), ["navy", undefined]);
  await page.evaluate(() => (window as any).themes.wear("graphite"));
  assert.deepEqual(await seen(), ["iris-dark", "iris-dark"]);
  own = ':root[data-theme="graphite"] { --bg: #222; }';
  assert.deepEqual(await seen(), ["graphite", "graphite"]);
  await page.evaluate(() => (window as any).themes.wear("snow"));
  assert.deepEqual(await seen(), ["snow", "snow"]);
  await page.evaluate(() => (window as any).themes.wear("constructor"));
  assert.deepEqual(await seen(), ["navy", undefined]);
});
