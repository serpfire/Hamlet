// The colours this browser shows Hamlet in. It is loaded before anything is drawn, and is no module, so the page never flashes in
// other ones. The choice stays in the browser: two projects at two addresses can look different, which tells them apart.
(() => {
  const KEEP = "hamlet.theme", FIRST = "navy", root = document.documentElement, light = matchMedia("(prefers-color-scheme: light)");
  let loaded = false;
  /** Every theme there is: the one style.css starts with, and each that a rule in themes.css or the owner's own file names. */
  const all = () => {
    // The rules of a file that did not load cannot be read, and it brings no theme. The browser has said so in its console.
    const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
    return [...new Set([FIRST, ...rules.flatMap((r) => /^:root\[data-theme="([\w-]+)"\]$/.exec(r.selectorText ?? "")?.[1] ?? [])])];
  };
  /** The theme that shows. One whose rule is not there, taken out of the owner's own file or not loaded this once, gives way to the
      first, and is kept for when it is back. */
  const chosen = () => {
    const name = localStorage.getItem(KEEP) ?? FIRST;
    return !loaded || name === "system" || all().includes(name) ? name : FIRST;
  };
  const draw = () => {
    const name = chosen() === "system" ? (light.matches ? "daylight" : FIRST) : chosen();
    if (name === FIRST) delete root.dataset.theme;
    else root.dataset.theme = name;
  };
  /** The browser's own bar takes the colour of the row at the top. It is known once the styles are there. */
  const bar = () => document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--deep").trim());
  /** Told to the page as well, so that the Settings page shows which one is on. */
  const show = () => (draw(), bar(), dispatchEvent(new Event("theme")));
  const wear = (name) => (localStorage.setItem(KEEP, name), show());
  light.addEventListener("change", show);
  // Another tab on the same project follows.
  addEventListener("storage", (e) => { if (e.key === KEEP) show(); });
  addEventListener("load", () => ((loaded = true), show()));
  draw();
  window.themes = { all, chosen, wear };
})();
