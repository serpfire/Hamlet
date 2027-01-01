// What a person with a phone meets on a screen, as far as a script can judge it. look.ts asks it in every window narrower than PHONE.
// A page that slides sideways and words squeezed to a letter or two are wrong whatever the page does next, so a change that brings them is stopped.
// All else may be meant so or be gone a moment later, as what an open menu lies over is, so it is only told or not looked for.

/** From this width on, a window is no phone's. */
export const PHONE = 500;
/** How `measure` in look.ts says it of every width. */
export const SLIDES = "the page scrolls sideways by";

const SAYS = {
  page: SLIDES,
  wide: SLIDES,
  little: "words in so narrow a place that a letter or two shows at a time, or none:",
  moves: "most of the page is a box that is told to scroll sideways, which suits a board and not a page to read:",
  cut: "words cut off at the side, where nothing scrolls to the rest:",
  gone: "an open menu or window goes on past the edge, and no scrolling gets to these in it:",
  low: "lower than 24px, so hard to hit with a thumb:",
};
type Kind = keyof typeof SAYS;
const STOPS: readonly Kind[] = ["page", "wide", "little"];
/** What was found, by what is wrong with it: names, or how many px. */
export type Found = Readonly<Record<Kind, readonly string[]>>;

/** What was found, in words. `before` are looks at the same screen without the change, and `untouched` says that this is one itself.
    Where a screen had a fault of a kind before, none of that kind stops the change: the words on a page are other ones an hour later,
    so nothing tells the old fault from a new one. Where nobody looked before, nothing tells whether it is the change's at all. */
export function inWords(found: Found, before: readonly Found[], untouched = false): { blocks: string[]; problems: string[] } {
  const blocks: string[] = [], problems: string[] = [], plain = (name: string): string => name.replace(/\d+/g, "0");
  for (const kind of Object.keys(SAYS) as Kind[]) {
    const slides = kind === "page" || kind === "wide", had = before.flatMap((f) => (slides ? [...f.page, ...f.wide] : f[kind]));
    const names = STOPS.includes(kind) ? found[kind] : found[kind].filter((n) => !had.some((o) => plain(o) === plain(n)));
    if (names.length === 0) continue;
    const said = `${SAYS[kind]} ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}`;
    if (untouched) problems.push(`on this screen before your change: ${said}`);
    else if (!STOPS.includes(kind)) problems.push(said);
    else if (had.length > 0) problems.push(`on this screen before your change too, so it does not stop you: ${said}`);
    else if (before.length > 0) blocks.push(`${said}. It was not so before your change`);
    // A page that slides as a whole has always stopped a change, at every width.
    else if (kind === "page") blocks.push(said);
    else problems.push(`${said}. No look of yours shows this page as it was before your change, so this may be older. Mend it if it is yours`);
  }
  return { blocks, problems };
}

/** Measures it. Runs in the browser, so it uses nothing from this file. It presses nothing, and the page stands afterwards as it stood. */
export function onPhone(): Found {
  const css = (e: Element): CSSStyleDeclaration => getComputedStyle(e), box = (e: Element): DOMRect => e.getBoundingClientRect(), root = document.documentElement, { body } = document;
  const hides = (o: string): boolean => o === "hidden" || o === "clip", rolls = (o: string): boolean => o === "auto" || o === "scroll", placed = (e: Element): boolean => /absolute|fixed/.test(css(e).position);
  const own = (e: Element): Text[] => [...e.childNodes].filter((n): n is Text => n.nodeType === 3 && n.textContent!.trim() !== "");
  const lines = (n: Text, from = 0, to = n.length): DOMRect[] => { const r = document.createRange(); r.setStart(n, from); r.setEnd(n, to); return [...r.getClientRects()]; };
  const short = (w: string): string => `"${w.replace(/\s+/g, " ").trim().slice(0, 40)}"`, which = (e: Element): string => [e.tagName.toLowerCase(), ...[...e.classList].slice(0, 3)].join(".");
  const all = [...body.querySelectorAll("*")].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.closest("script, style, noscript, svg, [inert], [aria-hidden=true]") && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  // The page's own way of scrolling is set on the body, unless the element above it has one. Then the body is a box like any other.
  const inner = css(root).overflowX !== "visible", still = hides(css(inner ? root : body).overflowX);

  /** The boxes that hold an element, from the inside out. One that is placed on its own passes by those that do not place it. */
  const holders = (e: Element): Element[] => {
    const held: Element[] = [], up = (a: Element): Element | null => a.assignedSlot ?? a.parentElement ?? (a.getRootNode() as ShadowRoot).host ?? null;
    let { position } = css(e);
    for (let a = up(e); a && a !== root && (a !== body || inner); a = up(a)) {
      const s = css(a), places = s.transform !== "none" || s.translate !== "none" || s.filter !== "none" || s.backdropFilter !== "none" || s.containerType !== "normal";
      if (!places && (position === "fixed" || (position === "absolute" && s.position === "static"))) continue;
      held.push(a);
      ({ position } = s);
    }
    return held;
  };
  const fixed = (held: readonly Element[]): boolean => held.some((a) => a !== body && css(a).position === "fixed");
  /** By how many px a thing is cut off at a side that nothing scrolls to, and by what. Null when none of it is in view, as of a closed
      drawer and the next slide, and when it ends there on purpose: in dots, in a fade, or on a strip that is moved along. */
  const cutOff = (e: Element, { left, right }: { left: number; right: number } = box(e)): { by: number; at: string } | null => {
    const held = holders(e), whole = { by: 0, at: "" };
    for (const [i, a] of held.entries()) {
      const s = css(a), l = box(a).left + a.clientLeft, r = l + a.clientWidth, by = Math.max(l - left, right - r);
      if (rolls(s.overflowX) && a.scrollWidth > a.clientWidth) return whole;
      if (s.overflowX === "visible") continue;
      if (a.clientWidth <= 2 || a.clientHeight <= 2 || right <= l + 1 || left >= r - 1) return null;
      if (by > 2) return s.textOverflow === "ellipsis" || s.maskImage !== "none" || held.slice(0, i).some((h) => (css(h).transform !== "none" || css(h).translate !== "none") && h.scrollWidth > r - l + 1) ? null : { by, at: which(a) };
    }
    const by = Math.max(-left, still || fixed([e, ...held]) ? right - innerWidth : 0);
    return by <= 2 ? whole : right <= 1 || left >= innerWidth - 1 ? null : { by, at: "the window" };
  };

  // Where the page scrolls in a box of its own, that box is the page. One that is only told to scroll down gets both ways from the
  // browser, so with that taken away it shows whether anybody asked for sideways.
  const asked = (e: HTMLElement): boolean => {
    const was = e.style.getPropertyValue("overflow-y"), how = e.style.getPropertyPriority("overflow-y");
    e.style.setProperty("overflow-y", "visible", "important");
    const sideways = rolls(css(e).overflowX);
    e.style.setProperty("overflow-y", was, how);
    return sideways;
  };
  const slides = still ? 0 : root.scrollWidth - innerWidth, page = slides > 1 ? undefined : [...(inner ? [body] : []), ...all].find((e) => rolls(css(e).overflowX) && e.scrollWidth > e.clientWidth + 1 && e.clientWidth >= innerWidth * 0.9 && e.clientHeight >= innerHeight / 2 && css(e).scrollSnapType === "none" && (e.matches("main, [role=main]") || e.querySelector("main, h1") !== null));
  const over = page ? [`${page.scrollWidth - page.clientWidth}px`] : [], meant = page !== undefined && asked(page);

  const cut = all.flatMap((e) => {
    const r = own(e).length === 0 || box(e).width <= 2 ? [] : css(e).overflowX === "visible" ? own(e).flatMap((n) => lines(n)) : [box(e)];
    const out = r.length === 0 ? null : cutOff(e, { left: Math.min(...r.map((b) => b.left)), right: Math.max(...r.map((b) => b.right)) });
    return out && out.by > 0 ? [`${short(e.innerText)} by ${Math.round(out.by)}px in ${out.at}`] : [];
  });
  const pressed = "a[href], button, select, textarea, summary, input:not([type=hidden]), [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=combobox]";
  /** What was squeezed, from a name outwards: a box with no width may have left none to what is in it. Null when it was given none, as what is
      folded away is, or has no neighbour that took it. */
  const squeezed = (e: HTMLElement): HTMLElement | null => {
    let it = e;
    for (let a: HTMLElement | null = e; a && box(a).width <= 2; a = a.parentElement) {
      const s = css(a);
      if (placed(a) || s.maxWidth === "0px" || (s.flexGrow === "0" && s.flexBasis === "0px") || /^0(px|%)$/.test(String(a.computedStyleMap().get("width")))) return null;
      it = a;
    }
    return box(it).width > 2 || [...it.parentElement!.children].some((n) => n !== it && box(n).width > 2) ? it : null;
  };
  // One or two letters before the dots or in a field, or a word broken into pieces of one or two. A small button shows its picture and not its name.
  const little = all.filter((e) => {
    const s = css(e), field = e instanceof HTMLInputElement && /^(text|email|url|search|tel|number)$/.test(e.type), dots = s.textOverflow === "ellipsis" && hides(s.overflowX), size = parseFloat(s.fontSize);
    const w = field ? e.value : dots ? e.innerText.trim() : "", pads = parseFloat(s.paddingLeft) + parseFloat(s.paddingRight), around = e.parentElement!.closest(pressed);
    const few = w.length > 3 && e.scrollWidth > e.clientWidth + 1 && (e.clientWidth - pads - (dots ? size : 0)) / ((e.scrollWidth - pads) / w.length) < 2.5;
    const broken = (n: Text): boolean => [...n.data.matchAll(/[0-9A-Za-z\u00c0-\u024f\u0370-\u04ff]{5,}/g)].some((m) => new Set(lines(n, m.index, m.index + m[0].length).map((r) => Math.round(r.top))).size > Math.max(2, m[0].length / 3));
    if (!few && !(box(e).width < size * 4 && s.writingMode === "horizontal-tb" && own(e).some(broken))) return false;
    const it = around && box(around).width > 2 && box(around).width < 100 ? null : squeezed(e);
    return it !== null && cutOff(it)?.by === 0;
  });

  const buttons = all.filter((e) => e.matches(pressed) && !e.matches(":disabled, [aria-disabled=true]") && css(e).pointerEvents !== "none" && box(e).width > 2 && box(e).height > 2 && cutOff(e) !== null);
  const called = (e: HTMLElement): string => { const name = e.getAttribute("aria-label") || e.innerText || (e as HTMLInputElement).placeholder || (e as HTMLInputElement).labels?.[0]?.innerText || e.title; return name ? short(name) : `one with no name (${which(e)} in ${which(e.parentElement!)})`; };
  /** In a box that is placed on its own and partly in view, and past an edge that nothing scrolls beyond: the top of what scrolls, or for what
      stays in the window also its lower edge. One that begins in the lower half may be a sheet that is pulled up. */
  const gone = buttons.filter((e) => {
    const held = holders(e), at = held.findIndex((a) => rolls(css(a).overflowY)), near = at < 0 ? held : held.slice(0, at), it = near.find(placed), b = box(e), middle = (b.top + b.bottom) / 2, stays = fixed(near);
    if (!it || near.some((a) => css(a).overflowY !== "visible" && (b.top >= box(a).bottom || b.bottom <= box(a).top))) return false;
    const top = stays ? 0 : at < 0 ? -scrollY : box(held[at]).top - held[at].scrollTop;
    return box(it).bottom > top + 2 && (middle < top || (stays && middle > innerHeight && box(it).top < innerHeight / 2));
  });
  /** How high the place is that takes a press: the button, its label, what lies in it, and what lies around it that can be pressed and holds no other. */
  const high = (e: HTMLElement): number => {
    const around: Element[] = [e, ...e.querySelectorAll("*"), ...((e as HTMLInputElement).labels ?? [])];
    for (let a = e.parentElement; a && css(a).cursor === "pointer" && a.querySelectorAll(pressed).length === 1; a = a.parentElement) around.push(a);
    const more = ["::before", "::after"].map((p) => getComputedStyle(e, p)).filter((s) => s.content !== "none" && s.position === "absolute").map((s) => (css(e).position === "static" ? Infinity : box(e).height - parseFloat(s.top) - parseFloat(s.bottom)));
    return Math.max(...around.map((a) => box(a).height), ...more);
  };
  const low = buttons.filter((e) => high(e) < 23.5 && !(css(e).display.startsWith("inline") && own(e.parentElement!).some((n) => /\p{L}{2}/u.test(n.data))));

  const once = (names: readonly string[]): string[] => [...new Set(names)];
  return { page: slides > 1 ? [`${slides}px`] : [], wide: meant ? [] : over, moves: meant ? over : [], little: once(little.map((e) => short(e.innerText || (e as HTMLInputElement).value))), cut: once(cut), gone: once(gone.map(called)), low: once(low.map((e) => `${called(e)} ${Math.round(high(e))}px`)) };
}
