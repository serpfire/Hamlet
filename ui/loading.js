// What a preview shows until its page has drawn, so that it is never just white. It runs before anything else of the page and
// stands over it: first that the preview is loading, then, when nothing comes, what went wrong and a way to try again. It also
// tells the harness how long the page took and what failed on it. A plain script and not a module, since a module waits its turn.
(() => {
  // `task`: whose preview this is. `wait`: there is no page yet, only this script. `said`: what went wrong before there was one.
  const { harnessTask: task, wait, said } = document.currentScript.dataset;
  const QUIET = 20_000, QUIET_AFTER_ERROR = 4_000, MOST_WAIT = 120_000, LOOK_EVERY = 200;
  const SINCE = "harness-waits-since", OWNER = "harness-preview", from = Date.now();
  const kept = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* A browser that keeps nothing loses only this tab's memory of who it belonged to. */ } } };

  const host = document.createElement("harness-loading"), root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host { all: initial; color-scheme: light; position: fixed; inset: 0; z-index: 2147483646; display: grid; place-items: center; padding: 24px; background: #f4f6fa; color: #14161a; font: 18px/1.55 system-ui, sans-serif; animation: come 0s 0.25s both; }
    @keyframes come { from { visibility: hidden; } to { visibility: visible; } }
    main { box-sizing: border-box; width: min(560px, 100%); max-height: 100%; overflow: auto; padding: 32px; border: 1px solid #d3d7de; border-radius: 14px; background: #fff; }
    h1 { margin: 0 0 8px; font-size: 24px; line-height: 1.3; font-weight: 650; } p { margin: 0 0 12px; overflow-wrap: anywhere; } p:last-child { margin: 0; }
    [role=status] + .mute { margin-top: 12px; color: #565c68; } .why { padding: 12px 16px; border-radius: 8px; background: #fdeeed; color: #8c1d18; }
    .turn { width: 28px; height: 28px; margin-bottom: 16px; border: 3px solid #d3d7de; border-top-color: #1f4fd8; border-radius: 50%; animation: turn 0.9s linear infinite; }
    @keyframes turn { to { rotate: 1turn; } } @media (prefers-reduced-motion: reduce) { .turn { animation-duration: 6s; } }
    .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; } button { min-height: 44px; padding: 4px 18px; border: 0; border-radius: 8px; background: #e9ebef; color: #14161a; font: inherit; cursor: pointer; }
    button.main { background: #1f4fd8; color: #fff; font-weight: 600; } :focus-visible { outline: 3px solid #1f4fd8; outline-offset: 2px; }
    [hidden], :host([hidden]) { display: none; }
  </style><main><div class="turn" aria-hidden="true"></div><div role="status"><h1></h1><p class="say"></p><p class="why" hidden></p></div><p class="mute"></p><div class="row" hidden></div></main>`;
  // The comment layer waits until there is a page to say something about. It would stand over what is said here.
  host.append(Object.assign(document.createElement("style"), { textContent: "html:has(harness-loading:not([hidden])) harness-comments { visibility: hidden; }" }));
  const $ = (q) => root.querySelector(q), put = (q, words) => (($(q).textContent = words), ($(q).hidden = !words));
  const show = (title, say, why, mute, buttons) => {
    $(".turn").hidden = buttons.length > 0;
    put("h1", title), put(".say", say), put(".why", why && why[0].toUpperCase() + why.slice(1)), put(".mute", mute);
    $(".row").hidden = buttons.length === 0;
    $(".row").replaceChildren(...buttons.map(([words, onclick], i) => Object.assign(document.createElement("button"), { type: "button", textContent: words, onclick, className: i === 0 ? "main" : "" })));
  };
  const again = ["Try again", () => (kept.set(SINCE, null), location.reload())];
  document.documentElement.append(host);

  if (said !== undefined) return void (kept.set(SINCE, null), show("This preview could not open", "", said, "", [again]));

  // A tab whose preview gave up its port comes back by itself, and would show another task's screen under the old one's name.
  const arrived = performance.getEntriesByType("navigation")[0], owner = kept.get(OWNER);
  if (owner && owner !== task && !arrived?.redirectCount) return void show("Another preview is here now", "This tab showed a different screen, and its place was needed. Open that one from Hamlet again.", "", "", [["Show the one that is here now", () => (kept.set(OWNER, task), location.reload())]]);
  kept.set(OWNER, task);

  if (wait !== undefined) {
    const since = Number(kept.get(SINCE)) || from;
    kept.set(SINCE, since);
    show("Loading the preview", "Its server is starting. This page opens by itself when it is ready.", "", "", []);
    const ask = async () => {
      const late = Date.now() - since > MOST_WAIT;
      try {
        const reply = await fetch("/__harness/ready", { signal: AbortSignal.timeout(40_000) }), now = await reply.json();
        if (now.said) return (kept.set(SINCE, null), show("This preview could not open", "", now.said, "", [again]));
        if (now.ready && !late) return location.reload();
      } catch { /* No answer is no word either way, and the time limit below speaks for it. */ }
      if (late) return show("This preview could not open", "Its server has not answered for two minutes.", "", "You can also ask Hamlet to start this preview afresh.", [again]);
      setTimeout(ask, 500);
    };
    return void ask();
  }
  kept.set(SINCE, null);

  // What the page asks for, and what goes wrong with it.
  let files = 0, heard = from, bad = null, told = false;
  const errors = [], blocked = new Set(), here = (address) => URL.canParse(address, location.href) && new URL(address, location.href).origin === location.origin;
  const wrong = (words) => (errors.length < 5 && errors.push(String(words).replace(/\s+/g, " ").trim().slice(0, 300)), (heard = Date.now()));
  // Vite adds the time to an address, which says nothing to a reader.
  const file = (address) => new URL(address, location.href).pathname;
  new PerformanceObserver((list) => list.getEntries().forEach((e) => {
    // The comment layer asks for its comments every few seconds, which is no sign of the page.
    if (here(e.name) && file(e.name).startsWith("/__harness/")) return;
    files += 1;
    heard = Date.now();
    if (e.responseStatus >= 400 && here(e.name) && !file(e.name).startsWith("/api/") && ["script", "other"].includes(e.initiatorType)) bad ??= `${file(e.name)} did not load (${e.responseStatus}).`;
  })).observe({ type: "resource", buffered: true });
  addEventListener("error", (e) => {
    if (e.target instanceof HTMLScriptElement) return void (here(e.target.src) && wrong(`${file(e.target.src)}, or a file it needs, did not load.`));
    if (e.message) wrong(e.message.replace(/^Uncaught (Error: )?/, ""));
  }, true);
  addEventListener("unhandledrejection", (e) => wrong(e.reason?.message ?? e.reason ?? "something failed without saying what"));
  document.addEventListener("securitypolicyviolation", (e) => blocked.size < 10 && blocked.add(`${e.effectiveDirective} ${URL.canParse(e.blockedURI) ? new URL(e.blockedURI).host : e.blockedURI}`.slice(0, 120)));

  const tell = (ms) => fetch("/__harness/drew", { method: "POST", headers: { "Content-Type": "application/json", "X-Harness": "1", "X-Harness-Task": encodeURIComponent(task) }, body: JSON.stringify({ path: (location.pathname + location.search).slice(0, 500), ms, files, errors: bad ? [bad, ...errors].slice(0, 5) : errors, blocked: [...blocked] }) }).catch(() => {});
  const words = (e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim() !== "");
  /** Whether there is anything on the page to see: words, a picture or something to press. Vite's own report of an error counts. */
  const drawn = () => {
    if (document.querySelector("vite-error-overlay")) return true;
    return [...(document.body?.querySelectorAll("*") ?? [])].some((e) => (e.matches("img, svg, canvas, video, iframe, input, button, textarea, select") || (!e.matches("script, style, noscript, template") && words(e))) && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  };
  const bare = () => document.body && words(document.body) && document.body.innerText.trim() !== "";

  show("Loading the preview", "Getting the page.", "", "", []);
  const look = setInterval(() => {
    if (drawn() || bare()) {
      clearInterval(look);
      host.remove();
      const ms = Date.now() - from;
      // What fails right after the first words is part of how the page opened.
      return void setTimeout(() => tell(ms), 3000);
    }
    if (told) return;
    const quiet = Date.now() - heard;
    if (quiet > (bad || errors.length ? QUIET_AFTER_ERROR : QUIET) || Date.now() - from > MOST_WAIT) {
      told = true;
      show("This preview came up blank", "", bad ?? errors[0] ?? `The page loaded ${files} files and then drew nothing. It gave no error.`, "Hamlet has a note of this. If the page still comes, this message goes away.", [again, ["Show the page as it is", () => (host.hidden = true)]]);
      tell(null);
    } else if (files > 0) put(".mute", `${files} files so far`);
  }, LOOK_EVERY);
})();
