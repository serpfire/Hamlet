// What the person is asked about a screen, on the screen itself: one question at a time, with a ring around the thing it is
// about. The panel keeps to the corner that hides least of that thing.
import { sends } from "./keys.js";
import { inside, movable } from "./place.js";
import { asAsked, findSpot, onPage } from "./spot.js";

const RIGHT = "Looks right", STATE = { kept: "Sent. This change is on its way live, and the agent starts on it right after.", sent: "Sent to the agent.", working: "The agent is changing it now.", done: "The agent has answered." };
const LOST_MS = 15_000;

export const TOUR_STYLE = `
  .ring { position: fixed; border: 3px solid #1f4fd8; border-radius: 8px; box-shadow: 0 0 0 3px #fff, 0 0 0 7px rgb(31 79 216 / .35); pointer-events: none; }
  .ask { position: fixed; width: min(440px, calc(100vw - 24px)); overflow: auto; padding: 0 16px 16px; border: 1px solid #d3d7de; border-radius: 12px; background: #fff; box-shadow: 0 8px 30px rgb(0 0 0 / .35); display: grid; gap: 12px; pointer-events: auto; }
  .ask p, .ask h2 { margin: 0; overflow-wrap: anywhere; } .ask h2 { font-size: 18px; font-weight: 650; line-height: 1.35; } .ask .mute { color: #565c68; }
  .ask .top { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; margin: 0 -16px; padding: 12px 16px 8px; background: #fff; }
  .ask.wide { width: min(680px, calc(100vw - 24px)); } .ask .how { font-size: 14px; } .ask.tight { gap: 6px; font-size: 14px; line-height: 1.35; } .ask.tight h2 { font-size: 16px; } .ask.tight .top { padding: 6px 16px 2px; } .ask.tight .row { gap: 6px; } .ask.tight button { padding: 2px 12px; } .ask summary { cursor: pointer; min-height: 32px; color: #1f4fd8; }
  .ask .row { flex-wrap: wrap; } .ask button:not(.main) { background: #e9ebef; color: #14161a; } .ask button[aria-pressed=true] { background: #1f4fd8; color: #fff; }
  .ask button:disabled { opacity: .5; cursor: default; } .ask textarea { min-height: 64px; }
  @media (max-width: 600px) { .ask { gap: 8px; } .ask textarea { min-height: 48px; } }`;

/** Takes the comment layer's root, how it makes elements, posts and says where a thing is, and what takes the reply. */
export function makeTour({ root, make, head, post, spotOf, take, fresh, about, leave }) {
  const ring = Object.assign(document.createElement("div"), { className: "ring", hidden: true }), panel = Object.assign(document.createElement("section"), { className: "ask", hidden: true });
  panel.setAttribute("aria-label", "What to look at");
  root.append(ring, panel);
  let state = null, at = 0, open = true, quiet = false, drawn = "", since = Date.now(), shown = false, text = null, held = null, tried = 0, reading = false, moved = null, told = "";
  const key = () => `harness.tour.${state.task}`;
  const items = () => state?.tour?.items ?? [];
  /** The thing the question is about. A long page takes a while to search, so it is held once found and not looked for at every scroll. */
  function spot() {
    const q = items()[at];
    if (!q || !onPage(q.path)) return null;
    if (held?.isConnected && held.getBoundingClientRect().width > 0) return held;
    if (Date.now() - tried < 350) return null;
    held = findSpot(q.on);
    tried = Date.now();
    return held;
  }

  const finished = () => !reading && items().length > 0 && items().every((q) => q.answer !== undefined);

  /** The corner where the panel hides least of the thing, the lower left one first. */
  function settle(r) {
    // A window too low for it gets a wider panel, then a tighter one, before anything has to be scrolled.
    // The bar has the lower right corner, and is two rows high on a phone when it holds every button.
    const bar = root.querySelector(".bar"), foot = bar.offsetHeight + 12;
    panel.style.maxHeight = `${innerHeight - foot - 24}px`;
    panel.classList.remove("wide", "tight");
    for (const more of ["wide", "tight"]) if (panel.scrollHeight > panel.clientHeight + 1) panel.classList.add(more);
    const [w, h, m] = [panel.offsetWidth, panel.offsetHeight, 12], [right, low] = [innerWidth - w - m, innerHeight - h - m];
    const over = ([x, y]) => (r ? Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top)) : 0);
    // The lower right corner belongs to the bar, which a phone's whole width shares.
    const corners = [[m, m + w > bar.offsetLeft ? low - foot : low], [right, low - foot], [m, m], [right, m]];
    const [x, y] = corners.map((c) => [c, over(c)]).sort((a, b) => a[1] - b[1])[0][0];
    // Where the person dragged it is where it stays, for as long as this question is open.
    const to = moved ? inside(panel, moved.x, moved.y) : { x: Math.max(m, x), y: Math.max(m, y) };
    Object.assign(panel.style, { left: `${to.x}px`, top: `${to.y}px` });
  }

  movable(panel, ".top", (p) => ((moved = p), follow()));
  /** Says where the thing in question is, each time that changes, so that nothing else is put on it. */
  function tellSpot(r) {
    const now = r ? [r.left, r.top, r.width, r.height].map(Math.round).join() : "";
    if (now !== told) ((told = now), about(r && new DOMRect(r.left - 13, r.top - 13, r.width + 26, r.height + 26)));
  }

  function follow() {
    if (!state || panel.hidden) return ((ring.hidden = true), tellSpot(null));
    if (finished()) return ((ring.hidden = true), settle(null), tellSpot(null));
    const el = spot(), r = el?.getBoundingClientRect(), found = r !== undefined && r.width > 0;
    if (found && !shown) {
      shown = true;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      return void requestAnimationFrame(follow);
    }
    ring.hidden = !found;
    tellSpot(found ? r : null);
    if (found) Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    const where = panel.querySelector(".where"), there = panel.querySelector(".there"), q = items()[at];
    if (where && q) {
      const away = !onPage(q.path), waiting = !away && !found && Date.now() - since < LOST_MS;
      const words = found ? "" : away ? "This one is about another page. You can still answer." : waiting ? "Waiting for the page to show it…" : "The thing this is about is not on the page right now. You can still answer.";
      there.hidden = found || waiting;
      if (where.textContent !== words) where.textContent = words;
      where.hidden = words === "";
    }
    settle(found ? r : null);
  }

  /** Opens a question. Its page is opened again only when it needs other settings than the question before it: the app drops
   *  its defaults from the address, so an address alone cannot say that the page is a wrong one. */
  function go(n) {
    const { path } = items()[n], stay = onPage(path) && (path === items()[at]?.path || asAsked(path));
    [at, shown, since, text, held, tried, moved] = [n, false, Date.now(), null, null, 0, null];
    sessionStorage.setItem(key(), n);
    if (stay) draw(true);
    else location.href = path;
  }

  async function answer(q, words) {
    panel.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const el = spot() ?? document.body, r = el.getBoundingClientRect();
      const place = spotOf(el, r, r.left, r.top, 0, 0, { x: r.left + Math.min(r.width / 2, 40), y: r.top + Math.min(r.height / 2, 40) });
      const next = await post("answers", { n: at, ask: q.ask, answer: words, spot: onPage(q.path) ? place : { ...place, path: q.path } });
      text = null;
      take(next);
      const left = items().findIndex((x) => x.answer === undefined);
      if (left >= 0) return go(left);
      read(false);
      draw(true);
      panel.querySelector(".leave")?.focus();
    } catch (error) {
      draw(true);
      panel.querySelector(".bad").textContent = `Not sent: ${error.message}`;
    }
  }

  const button = (words, press, name = "") => Object.assign(make("button", words, name), { onclick: press });

  /** The question's choices, and the box for an answer in one's own words. */
  function answers(q) {
    const choices = make("div", "", "row"), words = text ?? document.createElement("textarea");
    choices.append(...(q.answers ?? [RIGHT]).map((a, i) => {
      const b = button(q.answers && i === 0 ? `${a} (as it is now)` : a, () => answer(q, a));
      b.setAttribute("aria-pressed", String(q.answer === a));
      return b;
    }));
    const mine = () => words.value.trim() && answer(q, words.value.trim()), send = button("Send this instead", mine, "main");
    const check = () => (send.hidden = !words.value.trim());
    // It must give back nothing: an `onkeydown` that gives back false stops the letter from being typed.
    const key = (e) => {
      e.stopPropagation();
      if (sends(e)) (e.preventDefault(), mine());
    };
    text = Object.assign(words, { placeholder: "Or say what you would change", oninput: check, onkeydown: key });
    words.setAttribute("aria-label", "Your answer in your own words");
    check();
    return [choices, words, send];
  }

  /** Out of sight until the person asks for it again. What was typed stays. */
  function close() {
    open = false;
    sessionStorage.setItem(`${key()}.open`, "no");
    draw(true);
    fresh();
  }

  /** What became of an answer. A long reply is folded, so that the question and its buttons stay in sight. */
  function reply({ state: now, said }) {
    if (!said || said.length <= 200) return [make("p", `${STATE[now]}${said ? ` ${said}` : ""}`, "mute")];
    const whole = make("details");
    whole.append(make("summary", "Read what the agent said"), make("p", said));
    return [make("p", STATE[now], "mute"), whole];
  }

  // Esc belongs to a window of the page's own while one is open, unless the person is in the panel.
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !state || panel.hidden || e.defaultPrevented || root.querySelector(".box, .sure")) return;
    const theirs = [...document.querySelectorAll("dialog[open], [role=dialog], [role=menu], [role=listbox]")].some((d) => d.checkVisibility());
    if (theirs && !root.activeElement) return;
    close();
  }, { capture: true });

  /** Whether the answers are being read again. It is kept, since another question may be on another page. */
  const read = (is) => ((reading = is), sessionStorage.setItem(`${key()}.reading`, is ? "yes" : "no"));

  /** Everything is answered, so the page has done its job: what happens now, and the way out. */
  function finish(top) {
    const asked = items().flatMap((q) => state.comments.filter((c) => c.id === q.comment)), open = asked.filter((c) => c.state !== "done").length;
    const now = asked.some((c) => c.state === "kept") ? "Your answers are sent. This change is on its way live, and the agent starts on them right after. You do not have to wait here."
      : open > 0 ? `The agent has your answers and is making ${open === 1 ? "a change" : `${open} changes`}. You do not have to wait here. If it has something new to ask, this screen comes back in Hamlet.`
      : asked.length > 0 ? "The agent has finished what you asked for. Look it over, then close this preview."
        : "You kept everything as it is, so nothing more is needed from you here.";
    const row = make("div", "", "row");
    row.append(button("Close this preview", leave, "main leave"), button("Keep looking", close), button("See my answers", () => (read(true), go(0))));
    panel.replaceChildren(top, make("h2", "That is everything. Thank you."), make("p", now), row);
    follow();
  }

  function draw(force = false) {
    const all = items(), now = JSON.stringify([state?.tour, state?.comments?.map((c) => [c.id, c.state]), at, location.href]);
    panel.hidden = !open || quiet || !state;
    if (panel.hidden || (!force && now === drawn)) return follow();
    drawn = now;
    const typing = text !== null && root.activeElement === text;
    const top = head(), hide = button("✕ Close", close), how = make("p", "Close this with ✕ or the Esc key. The Questions button at the lower right opens it again.", "how mute");
    hide.setAttribute("aria-label", "Close");
    if (all.length === 0) {
      top.append(make("p", "Nothing is asked here yet", "mute"), hide);
      panel.replaceChildren(top, make("h2", state.title), make("p", "The agent has not said what it wants you to look at. To say something about any part of the page, press Comment and click it."), how);
      return follow();
    }
    if (finished()) return finish(top);
    const q = all[at], left = all.filter((x) => x.answer === undefined).length, where = make("p", "", "where mute"), nav = make("div", "", "row");
    where.setAttribute("role", "status");
    top.append(make("p", `Question ${at + 1} of ${all.length}${left === 0 ? ", all answered" : ""}`, "mute"), hide);
    const said = state.comments.find((c) => c.id === q.comment);
    const given = q.answer === undefined ? [] : [make("p", `You said: ${q.answer}`), ...(said ? reply(said) : [])];
    const back = button("Back", () => go(at - 1)), next = button(q.answer === undefined ? "Skip" : "Next", () => go(at + 1));
    [back.disabled, next.disabled] = [at === 0, at === all.length - 1];
    nav.append(back, next);
    panel.replaceChildren(top, make("p", state.tour.about, "mute"), make("h2", q.ask), where, button("Take me there", () => (location.href = q.path), "there"), ...answers(q), make("p", "", "bad"), ...given, ...(all.length > 1 ? [nav] : []), ...(left === 0 ? [button("Back to the end", () => (read(false), draw(true)), "main")] : []), how);
    if (typing) text.focus();
    follow();
  }

  setInterval(() => state && draw(), 400);
  ["scroll", "resize"].forEach((e) => addEventListener(e, follow, { passive: true, capture: true }));
  return {
    take(next) {
      const first = state === null, was = items()[at]?.on;
      state = next;
      if (next.tour?.items[at]?.on !== was) [held, tried] = [null, 0];
      if (first) {
        const kept = Number(sessionStorage.getItem(key()) ?? -1);
        at = items()[kept] ? kept : Math.max(0, items().findIndex((q) => q.answer === undefined));
        open = sessionStorage.getItem(`${key()}.open`) !== "no";
        reading = sessionStorage.getItem(`${key()}.reading`) === "yes";
      }
      if (at >= items().length) at = 0;
      draw();
    },
    /** Out of the way while a comment or a drawing is made. */
    quiet(is) {
      quiet = is;
      if (state) draw(true);
    },
    show() {
      [open, shown, moved] = [true, false, null];
      sessionStorage.removeItem(`${key()}.open`);
      draw(true);
    },
    get open() { return open; },
    get left() { return items().filter((q) => q.answer === undefined).length; },
    get writing() { return Boolean(text?.value.trim()); },
  };
}
