// A page as it stands in this browser: every element with what it shows now, not what its address would open. The harness
// builds it again with no script running, so nothing in it loads, moves or changes, and pictures that.
const MOST_BOXES = 4000;
const SKIP = "script, noscript, template, base, meta[http-equiv], link:not([rel~=stylesheet])";
const rules = (sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n");

/** A picture's pixels as an address that holds them, or null when the browser may not read them. */
function pixels(source, width, height) {
  try {
    const c = Object.assign(document.createElement("canvas"), { width, height });
    if (source) c.getContext("2d").drawImage(source, 0, 0, width, height);
    return c.toDataURL();
  } catch {
    return null;
  }
}

/** The room a scroll bar takes, as padding. The harness's browser has no scroll bars. */
function bars(e, s) {
  const n = (k) => parseFloat(s[k]) || 0;
  const across = /auto|scroll/.test(s.overflowY) ? e.offsetWidth - e.clientWidth - n("borderLeftWidth") - n("borderRightWidth") : 0;
  const down = /auto|scroll/.test(s.overflowX) ? e.offsetHeight - e.clientHeight - n("borderTopWidth") - n("borderBottomWidth") : 0;
  return `${across > 2 ? `;padding-right:${n("paddingRight") + across}px!important` : ""}${down > 2 ? `;padding-bottom:${n("paddingBottom") + down}px!important` : ""}`;
}

/** The page as a tree, where each thing in the window stands, and how many things on it could not be read. `ours` is left out. */
export function copyPage(ours) {
  const boxes = [];
  let lost = 0;
  const children = (e) => [...e.childNodes].map(node).filter((c) => c !== null);
  const added = (of) => [...of.adoptedStyleSheets].map((s) => ({ tag: "style", attrs: {}, children: [rules(s)] }));
  const node = (e) => {
    if (e.nodeType === Node.TEXT_NODE) return e.data;
    if (e.nodeType !== Node.ELEMENT_NODE || e === ours || e.matches(SKIP)) return null;
    const tag = e.localName, attrs = Object.fromEntries([...e.attributes].filter((a) => !a.name.startsWith("on")).map((a) => [a.name, a.value]));
    const made = { tag, ...(e.namespaceURI === "http://www.w3.org/1999/xhtml" ? {} : { space: e.namespaceURI }), attrs, children: children(e) };
    const flag = (k, is) => { delete attrs[k]; if (is) attrs[k] = ""; };
    if (tag === "input" && ["checkbox", "radio"].includes(e.type)) flag("checked", e.checked);
    else if (tag === "input" && !["password", "file"].includes(e.type)) attrs.value = e.value;
    else if (tag === "textarea") made.children = [e.value];
    else if (tag === "option") flag("selected", e.selected);
    // Rules a script added are in the sheet and not in the text.
    else if (tag === "style" && e.textContent.trim() === "" && e.sheet?.cssRules.length > 0) made.children = [rules(e.sheet)];
    let style = e instanceof HTMLElement ? bars(e, getComputedStyle(e)) : "";
    if (tag === "canvas" && e.width > 0 && e.height > 0) {
      const kept = pixels(e, e.width, e.height);
      if (kept === null || kept === pixels(null, e.width, e.height)) lost += 1;
      if (kept !== null) style += `;background:url(${kept}) 0 0/100% 100% no-repeat`;
    } else if (tag === "img" && e.complete && e.naturalWidth > 0) {
      ["srcset", "sizes", "loading"].forEach((k) => delete attrs[k]);
      // A drawing in lines stays one, and a picture this page may not read is asked for again.
      const from = e.currentSrc;
      attrs.src = (/^data:|\.svg($|\?)/.test(from) ? null : pixels(e, e.naturalWidth, e.naturalHeight)) ?? from;
      made.image = true;
    } else if (["iframe", "video"].includes(tag) && e.getClientRects().length > 0) lost += 1;
    if (tag === "iframe") delete attrs.src, delete attrs.srcdoc;
    if (style) attrs.style = `${attrs.style ?? ""}${style}`;
    if (e.shadowRoot) made.shadow = [...added(e.shadowRoot), ...children(e.shadowRoot)];
    if (e.matches(":modal")) made.top = "modal";
    else if (e.matches(":popover-open")) made.top = "popover";
    if (e.scrollTop !== 0 || e.scrollLeft !== 0) made.scroll = [e.scrollLeft, e.scrollTop];
    const r = e.getBoundingClientRect();
    if (boxes.length < MOST_BOXES && r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) {
      made.box = boxes.length;
      boxes.push([r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10));
    }
    return made;
  };
  const tree = node(document.documentElement);
  tree.children.push(...added(document));
  return { tree, boxes, lost, quirks: document.compatMode !== "CSS1Compat" };
}
