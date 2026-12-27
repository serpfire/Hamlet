// The comment layer on a preview. Turn it on, click a spot or drag over an area, and write: the agent building the
// screen gets the words and the place. Or draw on the page, and it gets a picture of both. It lives in a shadow root, so the page's styles and its own never mix.
import { copyPage } from "./copy.js";
import { beside, GRIP, hides, inside, movable, stays } from "./place.js";
import { makeTour, TOUR_STYLE } from "./tour.js";

const STATE = { kept: "Sent. This change is on its way live, and the agent starts on your comment right after.", sent: "Sent", working: "Being fixed", done: "Done" };
const host = document.createElement("harness-comments");
const root = host.attachShadow({ mode: "open" });
root.innerHTML = `<style>
  :host { all: initial; color-scheme: light; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; font: 16px/1.45 system-ui, sans-serif; color: #14161a; }
  * { box-sizing: border-box; font: inherit; }
  button, textarea { color: inherit; }
  .bar, .box, .pin, .catch { pointer-events: auto; }
  .bar { position: fixed; right: 16px; bottom: 16px; max-width: calc(100vw - 32px); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; align-items: center; padding: 8px; border-radius: 12px; background: #14161a; color: #fff; box-shadow: 0 6px 24px rgb(0 0 0 / .35); }
  .bar span { padding: 0 8px; }
  button { min-height: 44px; padding: 4px 16px; border: 0; border-radius: 8px; background: #2d313a; color: #fff; cursor: pointer; }
  button.main, button[aria-pressed=true] { background: #1f4fd8; font-weight: 600; }
  :focus-visible { outline: 3px solid #8fb0ff; outline-offset: 2px; }
  .board { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; background: none; pointer-events: auto; }
  .catch { position: fixed; inset: 0; cursor: crosshair; touch-action: none; }
  .area { position: fixed; border: 3px solid #1f4fd8; background: rgb(31 79 216 / .12); border-radius: 4px; pointer-events: none; }
  .pin { position: fixed; width: 32px; height: 32px; min-height: 0; margin: -16px 0 0 -16px; padding: 0; border: 3px solid #fff; border-radius: 99px; background: #1f4fd8; font-size: 15px; font-weight: 700; line-height: 1; filter: drop-shadow(0 1px 3px rgb(0 0 0 / .45)); }
  .pin::before, .pin::after { content: ""; position: absolute; left: 50%; top: 50%; width: 12px; height: 20px; margin: -10px 0 0; background: #fff; clip-path: polygon(0 0, 100% 50%, 0 100%); transform-origin: 0 50%; transform: rotate(var(--to)) translateX(13px); }
  .pin::after { width: 8px; height: 12px; margin-top: -6px; background: inherit; transform: rotate(var(--to)) translateX(12px); }
  .pin.faint { opacity: .35; } .pin.faint:is(:hover, :focus-visible) { opacity: 1; }
  .pin.done { background: #11703c; } .pin.working { background: #8a4b00; }
  .box { position: fixed; width: min(380px, calc(100vw - 24px)); padding: 14px; border: 1px solid #d3d7de; border-radius: 12px; background: #fff; box-shadow: 0 8px 30px rgb(0 0 0 / .35); display: grid; gap: 10px; max-height: calc(100dvh - 24px); overflow: auto; padding-top: 0; }
  .box.said { width: min(560px, calc(100vw - 24px)); } .box .top { position: sticky; top: 0; display: flex; gap: 8px; align-items: center; margin: 0 -14px; padding: 10px 14px 4px; background: #fff; } .box .top button { background: #e9ebef; color: #14161a; }
  .top { cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none; } .top > p { flex: 1; } .moving .top, .moving .top .move { cursor: grabbing; }
  .top button.move { flex: none; display: grid; place-content: center; min-height: 36px; padding: 0 8px; background: none; cursor: grab; } .move svg { width: 20px; height: 12px; fill: none; stroke: #565c68; stroke-width: 3; stroke-linecap: round; }
  .box p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; } .box .mute { color: #565c68; }
  textarea { width: 100%; min-height: 90px; padding: 10px; border: 1px solid #a9afbb; border-radius: 8px; background: #fff; resize: vertical; }
  .row { display: flex; gap: 8px; } .row button:not(.main) { background: #e9ebef; color: #14161a; } .bad { color: #b3261e; }
  .sure { width: min(440px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); padding: 20px; border: 1px solid #d3d7de; border-radius: 12px; background: #fff; color: #14161a; box-shadow: 0 8px 30px rgb(0 0 0 / .35); pointer-events: auto; }
  .sure::backdrop { background: rgb(20 22 26 / .5); } .sure h2, .sure p { margin: 0 0 12px; } .sure h2 { font-size: 20px; font-weight: 650; } .sure .row { flex-wrap: wrap; margin-top: 4px; }
${TOUR_STYLE}
  [hidden] { display: none !important; }
</style><div class="pins"></div><div class="catch" hidden></div><div class="area" hidden></div><div class="layer"></div>
<div class="bar"><span role="status"></span><button type="button" class="asks" hidden></button><button type="button" class="marks" hidden></button><button type="button" class="note" aria-pressed="false">Comment</button><button type="button" class="draw">Draw</button><button type="button" class="leave main">Done</button></div>`;
document.documentElement.append(host);
const $ = (q) => root.querySelector(q);
const [pins, sheet, area, layer, note, asks, marks, toggle, pen, out, bar] = [".pins", ".catch", ".area", ".layer", ".bar span", ".bar .asks", ".bar .marks", ".bar .note", ".bar .draw", ".bar .leave", ".bar"].map($);

let state = null, on = false, from = null, writing = false, board = null, told = null, thing = null, bare = sessionStorage.getItem("harness.numbers") === "no";

/** A selector that finds the element again: its test id or id, else its path from the nearest ancestor that has one. */
function selectorOf(el) {
  const steps = [];
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    const named = e.dataset?.testid ? `[data-testid="${CSS.escape(e.dataset.testid)}"]` : e.id ? `#${CSS.escape(e.id)}` : null;
    if (named && document.querySelectorAll(named).length === 1) return [named, ...steps].join(" > ");
    const same = [...(e.parentElement?.children ?? [])].filter((s) => s.tagName === e.tagName);
    steps.unshift(e.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ""));
  }
  return steps.join(" > ").slice(-480) || "body";
}
/** The words on it, never what someone typed into it. */
const wordsOf = (el) => (el.closest("input, textarea, select, [contenteditable]") ? "" : (el.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 120));

const under = (x, y) => {
  sheet.hidden = true;
  if (board) board.hidden = true;
  const el = document.elementFromPoint(x, y) ?? document.body;
  sheet.hidden = !on;
  if (board) board.hidden = false;
  return el;
};
/** Where something was said: the page, its window, the element it is on and the place on that element. */
const spotOf = (el, r, x, y, w, h, at = { x: x + w / 2, y: y + h / 2 }) => ({ path: location.pathname + location.search + location.hash, selector: selectorOf(el), words: wordsOf(el), width: innerWidth, height: innerHeight, x, y, w, h,
  dx: r.width ? (at.x - r.left) / r.width : 0.5, dy: r.height ? (at.y - r.top) / r.height : 0.5 });
/** Whose preview this page is. Its port may go to another one while the tab stays open, and nothing may reach that one from here. */
const owner = document.querySelector("script[data-harness-task]")?.dataset.harnessTask, mine = owner ? { "X-Harness-Task": encodeURIComponent(owner) } : {};
async function post(what, body) {
  const reply = await fetch(`/__harness/${what}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Harness": "1", ...mine }, body: JSON.stringify(body) });
  if (!reply.ok) throw new Error(await reply.text());
  return reply.json();
}
/** Where a comment is now: on its element if that is still there, else where it was made. */
function place(c) {
  let el = null;
  try { el = document.querySelector(c.selector); } catch { /* A selector the page no longer fits falls back to the spot. */ }
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 ? { x: r.left + c.dx * r.width, y: r.top + c.dy * r.height } : { x: c.x, y: c.y };
}
const put = (box, p) => void Object.assign(box.style, { left: `${p.x}px`, top: `${p.y}px` });
/** Beside what it is about where that hides none of it, else at the spot itself. */
const near = (box, x, y, r) => {
  const p = r && beside(box, r, 14);
  put(box, p && hides(p.x, p.y, box.offsetWidth, box.offsetHeight, r) === 0 ? p : inside(box, x + 14, y + 14));
};
const PIN = 16, AWAY = 26;
/** Where the circle of a comment goes: beside its spot, pointing at it. While a question is open it stays off the thing the
 *  question is about, and off the other circles. With no room for that it is see-through. */
function seat(at, taken) {
  const box = (x, y) => [x - PIN, y - PIN, 2 * PIN, 2 * PIN], out = at.x < 0 || at.y < 0 || at.x > innerWidth || at.y > innerHeight;
  const round = (r) => Array.from({ length: 6 }, (_, i) => i * 2.3 * PIN).flatMap((by) => {
    const x = Math.max(r.left, Math.min(at.x, r.right)), y = Math.max(r.top, Math.min(at.y, r.bottom));
    return [[x + by, r.top - AWAY, x + by, r.top], [r.right + AWAY, y + by, r.right, y + by], [r.left - AWAY, y + by, r.left, y + by], [x + by, r.bottom + AWAY, x + by, r.bottom]];
  });
  const free = ([x, y]) => x >= PIN && y >= PIN && x <= innerWidth - PIN && y <= innerHeight - PIN && !taken.some((t) => Math.hypot(t.x - x, t.y - y) < 2 * PIN) && (!thing || hides(...box(x, y), thing) === 0);
  const point = { left: at.x, right: at.x, top: at.y, bottom: at.y }, first = [at.x, at.y - AWAY, at.x, at.y];
  const within = thing && at.x >= thing.left && at.x <= thing.right && at.y >= thing.top && at.y <= thing.bottom;
  const [x, y, tx, ty] = (out ? null : (within ? round(thing) : [...round(point).slice(0, 4), ...(thing ? round(thing) : round(point))]).find(free)) ?? first;
  return { x, y, to: Math.atan2(ty - y, tx - x), faint: Boolean(thing) && hides(...box(x, y), thing) > 0 };
}
const clear = () => ((writing = false), layer.replaceChildren(), (area.hidden = true));

/** Marks a place on the page: the element a comment would be about, or the area drawn for it. */
const mark = (x, y, w, h) => (Object.assign(area.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` }), (area.hidden = false));

function box(...children) {
  clear();
  const el = document.createElement("div");
  el.className = "box";
  el.setAttribute("role", "dialog");
  el.append(...children);
  layer.append(el);
  movable(el, ".top", (p) => put(el, p));
  stays(el, (p) => put(el, p));
  return el;
}
/** The first line of a small window, which it is dragged by. */
function head(...children) {
  const top = make("div", "", "top"), grip = Object.assign(make("button", "", "move"), { type: "button", title: "Drag to move", innerHTML: GRIP });
  grip.setAttribute("aria-label", "Move this window. Use the arrow keys");
  top.append(grip, ...children);
  return top;
}
const make = (tag, text, name = "") => Object.assign(document.createElement(tag), { textContent: text, className: name });

function write(x, y, w, h) {
  const el = under(x + w / 2, y + h / 2), r = el.getBoundingClientRect();
  const text = document.createElement("textarea"), send = make("button", "Send to the agent", "main"), stop = make("button", "Cancel"), wrong = make("p", "", "bad"), row = make("div", "", "row");
  text.setAttribute("aria-label", "Your comment");
  row.append(send, stop);
  const about = wordsOf(el).slice(0, 60);
  const b = box(head(make("p", w > 0 ? "About the area you marked" : about ? `About “${about}”` : "About the part you clicked", "mute")), text, wrong, row);
  b.setAttribute("aria-label", "New comment");
  if (w > 0) mark(x, y, w, h);
  else mark(r.left, r.top, r.width, r.height);
  writing = true;
  near(b, x + w, y + h, w > 0 ? new DOMRect(x, y, w, h) : r);
  text.focus();
  stop.onclick = clear;
  const go = async () => {
    if (!text.value.trim()) return;
    send.disabled = true;
    try {
      const next = await post("comments", { ...spotOf(el, r, x, y, w, h), text: text.value });
      clear();
      take(next);
    } catch (error) {
      wrong.textContent = `Not sent: ${error.message}`;
      send.disabled = false;
    }
  };
  send.onclick = go;
  // Added as a listener: an `onkeydown` that gives back false, as `&&` does for every plain letter, stops the letter.
  text.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") return clear();
    if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), go());
  });
}

function draw() {
  const here = location.pathname + location.search + location.hash, said = state.comments.filter((c) => c.path === here), taken = [];
  marks.hidden = said.length === 0;
  marks.textContent = bare ? "Show numbers" : "Hide numbers";
  pins.hidden = bare;
  pins.replaceChildren(...said.map((c) => {
    const at = seat(place(c), taken), pin = make("button", c.n, `pin ${c.state}${at.faint ? " faint" : ""}`);
    taken.push(at);
    pin.setAttribute("aria-label", `Comment ${c.n}, ${STATE[c.state].split(".")[0]}`);
    Object.assign(pin.style, { left: `${at.x}px`, top: `${at.y}px` });
    pin.style.setProperty("--to", `${at.to}rad`);
    pin.onclick = () => {
      // At the top and always in sight, since an agent's answer can be longer than the window.
      const shut = make("button", "✕ Close"), top = head(make("p", `Comment ${c.n}`, "mute"), shut);
      shut.setAttribute("aria-label", "Close");
      const b = box(top, make("p", c.text.replace(/\[\[file:\d+ [^\]]+\]\]\n?/g, "")), make("p", STATE[c.state], "mute"), ...(c.said ? [make("p", `The agent: ${c.said}`)] : []));
      b.classList.add("said");
      b.onkeydown = (e) => void (e.key === "Escape" && (e.stopPropagation(), clear()));
      near(b, at.x, at.y);
      shut.onclick = clear;
      shut.focus();
    };
    return pin;
  }));
}

function take(next) {
  const moved = state !== null && next.version !== state.version;
  state = next;
  tour.take(state);
  tell();
  draw();
  // The agent has finished a round. Show it, unless something is being written.
  if (moved && !writing && !board && !tour.writing) location.reload();
}
/** The bar: what to do while a comment is being placed, else how the work stands. */
function tell() {
  asks.hidden = tour.open || !state.tour;
  // On a phone the bar keeps to one row while a question is open, which needs the room.
  note.hidden = innerWidth < 600 && tour.open && !on && !(told && Date.now() < told.until);
  asks.textContent = tour.left > 0 ? `Questions (${tour.left})` : "Questions";
  if (on) return void (note.textContent = "Click a thing, or drag over an area");
  // Kept for a while: the bar is written anew every time the page asks how the work stands.
  if (told && Date.now() < told.until) return void (note.textContent = told.words);
  const open = state.comments.filter((c) => c.state !== "done").length;
  if (state.comments.some((c) => c.state === "kept")) return void (note.textContent = "Sent. The agent starts on it once this change is live");
  note.textContent = open > 0 ? (open === 1 ? "1 comment being fixed" : `${open} comments being fixed`) : ["running", "checking"].includes(state.state) ? "Being built" : "";
}
const tour = makeTour({ root, make, head, post, spotOf, take, fresh: tell, about: (r) => ((thing = r), state && draw()), leave: () => (unsent() ? sure() : leave()) });
/** Closes the tab, which a browser allows for one that Hamlet opened. In a tab opened another way the preview goes, and a page
   that says it is closed takes its place. */
function leave() {
  window.close();
  const how = matchMedia("(pointer: coarse)").matches ? "." : ` with ${/Mac/.test(navigator.platform) ? "⌘W" : "Ctrl+W"}.`;
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Preview closed</title>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;padding:24px;font:18px/1.5 system-ui,sans-serif;background:#fff;color:#10203a">
<h1 style="font-size:32px;margin:0 0 8px">This preview is closed</h1><p style="margin:0">What you said is with Hamlet. You can close this tab${how}</p></body></html>`;
  // A page of its own, so that nothing the app does can bring the preview back.
  setTimeout(() => location.replace(URL.createObjectURL(new Blob([page], { type: "text/html" }))), 300);
}
const unsent = () => tour.writing || Boolean(root.querySelector(".box textarea")?.value.trim());

/** Asks before the preview closes, and says what is left open, so nobody loses words or wonders where a question went. */
function sure() {
  const ask = make("dialog", "", "sure"), row = make("div", "", "row"), left = tour.left, many = left === 1 ? "1 question" : `${left} questions`;
  const press = (words, then, name = "") => Object.assign(make("button", words, name), { onclick: () => (ask.close(), then()) });
  row.append(press("Yes, close it", leave, "main"), press("Keep looking", () => {}), ...(left > 0 ? [press(left === 1 ? "Answer the question" : "Answer the questions", () => (tour.show(), tell()))] : []));
  const title = make("h2", "Are you done with this preview?");
  title.id = "sure";
  ask.setAttribute("aria-labelledby", "sure");
  ask.append(title,
    ...(unsent() ? [make("p", "The words you typed here are not sent yet. They are lost if you close it.", "bad")] : []),
    make("p", left > 0 ? `You have not answered ${many} yet. Close it if you like: you can open this screen again from Hamlet.` : "Nothing here is waiting for you."), row);
  ask.onclose = () => ask.remove();
  root.append(ask);
  ask.showModal();
}
out.onclick = sure;
asks.onclick = () => (tour.show(), tell());
marks.onclick = () => ((bare = !bare), sessionStorage.setItem("harness.numbers", bare ? "no" : "yes"), draw());
const read = async () => {
  try {
    const reply = await fetch("/__harness/comments", { headers: mine });
    if (reply.ok) take(await reply.json());
    else if (reply.status === 409) note.textContent = await reply.text();
  } catch {
    note.textContent = "Not connected";
  }
};

const text64 = (data) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result.split(",")[1]); r.onerror = () => reject(r.error); r.readAsDataURL(new Blob([data])); });

/** The drawing board, see-through over the page, until the drawing is sent or cancelled. */
function drawOn() {
  if (on) toggle.onclick();
  board = Object.assign(document.createElement("iframe"), { className: "board", src: "/__harness/draw/?over=page&send=Send%20to%20the%20agent", title: "Drawing board" });
  root.append(board);
  bar.hidden = true;
  tour.quiet(true);
}
const putAway = () => (board.remove(), (board = null), (bar.hidden = false), tour.quiet(on));
addEventListener("message", async (e) => {
  if (!board || e.source !== board.contentWindow || e.data?.from !== "draw") return;
  const d = e.data;
  if (d.is === "ready") board.contentWindow.focus();
  if (d.is === "closed") putAway();
  if (d.is !== "done") return;
  try {
    const at = (x, y) => under(Math.min(innerWidth - 1, Math.max(0, x)), Math.min(innerHeight - 1, Math.max(0, y)));
    const main = d.points[0] ?? { x: d.x + d.w / 2, y: d.y + d.h / 2 }, el = at(main.x, main.y);
    const next = await post("drawings", { ...spotOf(el, el.getBoundingClientRect(), d.x, d.y, d.w, d.h, main), text: d.words.join("; ").slice(0, 4000), png: await text64(d.png), page: copyPage(host),
      points: d.points.map((p) => { const on = at(p.x, p.y); return { ...p, selector: selectorOf(on), words: wordsOf(on) }; }) });
    putAway();
    take(next);
  } catch (error) {
    board.contentWindow.postMessage({ to: "draw", wrong: `Not sent: ${error.message}` }, location.origin);
  }
});
pen.onclick = drawOn;

toggle.onclick = () => {
  on = !on;
  toggle.setAttribute("aria-pressed", on);
  toggle.textContent = on ? "Stop commenting" : "Comment";
  sheet.hidden = !on;
  clear();
  tour.quiet(on);
  if (state) tell();
};
sheet.onpointerdown = (e) => ((from = { x: e.clientX, y: e.clientY }), sheet.setPointerCapture(e.pointerId), clear());
sheet.onpointermove = (e) => {
  if (from) return void mark(Math.min(from.x, e.clientX), Math.min(from.y, e.clientY), Math.abs(e.clientX - from.x), Math.abs(e.clientY - from.y));
  if (writing) return;
  // What a click here would be about, before it is made.
  const r = under(e.clientX, e.clientY).getBoundingClientRect();
  mark(r.left, r.top, r.width, r.height);
};
sheet.onpointerup = (e) => {
  const [w, h] = [Math.abs(e.clientX - from.x), Math.abs(e.clientY - from.y)];
  const big = w > 12 && h > 12;
  write(big ? Math.min(from.x, e.clientX) : from.x, big ? Math.min(from.y, e.clientY) : from.y, big ? w : 0, big ? h : 0);
  from = null;
};
sheet.addEventListener("wheel", (e) => scrollBy(e.deltaX, e.deltaY), { passive: true });
addEventListener("scroll", () => state && draw(), { passive: true, capture: true });
addEventListener("resize", () => state && draw());
read();
setInterval(read, 2500);
