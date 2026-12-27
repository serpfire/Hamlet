// Finds the thing on a page that a question is about. The harness runs this to check a question before it is kept, and the
// person's browser runs it to point at the thing, so what was checked is what is shown. It uses nothing from outside itself.

/** The element that shows these words or carries them as its name, else the one this selector finds. Null when neither is in sight. */
export function findSpot(on) {
  const plain = (s) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase(), want = plain(on);
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }); };
  const whole = (e) => e.closest("button, a, summary, label, [role=button], [role=tab], [role=switch]") ?? e;
  const all = [...document.body.querySelectorAll("*")].filter((e) => !e.closest("script, style, noscript, template"));
  const named = all.find((e) => ["aria-label", "placeholder", "title"].some((a) => plain(e.getAttribute(a)) === want) && seen(e));
  // Of several with the same words the innermost comes first: what holds it may be the whole width of the page.
  const holding = all.map((e) => [e, plain(e.textContent)]).filter(([, t]) => t.includes(want)).reverse().sort((a, b) => a[1].length - b[1].length).map(([e]) => e);
  const worded = want === "" ? null : holding.find((e) => plain(e.textContent) === want && seen(e)) ?? named ?? holding.find(seen);
  if (worded) return whole(worded);
  try {
    return [...document.querySelectorAll(on)].find(seen) ?? null;
  } catch {
    return null; // Words that are on the page nowhere are mostly no selector either.
  }
}

/** Whether an address is the page a question is on. Its settings may differ: the app drops those that are its defaults. */
export const onPage = (path, here = location) => new URL(path, here.origin).pathname === here.pathname;

/** Whether an address also has every setting the question was asked with. The app may have added to them. */
export function asAsked(path, here = location) {
  const now = new URLSearchParams(here.search);
  return onPage(path, here) && [...new URL(path, here.origin).searchParams].every(([k, v]) => now.get(k) === v);
}
