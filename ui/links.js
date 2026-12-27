// Links, and text that holds them. Everything the harness can show has one address, so any mention of it is a real
// link: a click opens it in a popup over the page, and a Cmd-click, a middle click or the popup's own link opens it in a
// tab. What the harness cannot show, such as someone else's site, opens in a tab at once.
import { computed, h, inject } from "/vue.js";
import { lexer } from "/marked.js";

/** The address of a link: { kind, id }. A web page's id is its address, and a "page" is one of the harness's own screens. */
export const hrefOf = (to) => (to.kind === "web" ? to.id : to.kind === "page" ? `/#${to.id}` : `/#open/${to.kind}/${encodeURIComponent(to.id)}`);
export const linkFrom = (kind, id) => ({ kind, id });

export const Go = {
  props: { to: Object, tab: String },
  setup(props, { slots }) {
    const hub = inject("hub");
    const click = (e) => {
      if (props.to.kind === "web" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      hub.open({ ...props.to, tab: props.tab });
    };
    return () => h("a", { href: hrefOf(props.to), target: "_blank", rel: "noopener", draggable: "false", onClick: click }, slots.default?.());
  },
};

const FILE = /\[\[file:(\d+) ([^\]\n]+)\]\]/;
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
const CODE = "(?:[\\w@.-]+/)*[\\w@.-]+\\.(?:tsx?|jsx?|mjs|cjs|vue|css|html|json|md|sql|py|sh|toml|ya?ml)(?::\\d+)?";

/** What a mention can be. Each row finds one kind and says what it links to, or null when it is not one after all. */
const finders = (state) => [
  { find: FILE.source, to: (m) => ({ kind: "file", id: FILE.exec(m)[1], label: FILE.exec(m)[2] }) },
  ...state.marks.map(({ source, mark }) => ({ find: mark, to: (m) => ({ kind: "item", id: `${source}:${m}`, label: m }) })),
  { find: "\\b[a-z0-9][a-z0-9-]*/[a-z0-9-]+\\b(?![/\\w]|\\.\\w)", to: (m) => (state.tasks.some((t) => t.id === m) ? { kind: "task", id: m, label: m } : null) },
  { find: "\\b[Bb]atch \\d+\\b", to: (m) => (state.batches.some((b) => `${b.id}` === m.slice(6)) ? { kind: "batch", id: m.slice(6), label: m } : null) },
  // In running text a file needs its folder, or "Node.js" would be one.
  { find: `(?<![\\w/.:-])(?=[\\w@.-]+/)${CODE}`, to: (m) => ({ kind: "doc", id: m, label: m }) },
];

/** Text split into plain pieces and links. */
export function piecesOf(text, state) {
  const rows = finders(state);
  const all = new RegExp(rows.map((r) => `(${r.find.replace(/\((?!\?)/g, "(?:")})`).join("|"), "g");
  const out = [];
  let from = 0;
  for (const m of text.matchAll(all)) {
    const link = rows[m.slice(1).findIndex((x) => x !== undefined)].to(m[0]);
    if (!link) continue;
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push(link);
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** Where a written link goes: something the harness knows, a file on main, a web page, or nowhere. */
export function linkOf(href, state) {
  const [only, ...rest] = piecesOf(href, state);
  if (rest.length === 0 && typeof only === "object") return only;
  if (/^(https?:|mailto:|\/preview\/)/i.test(href)) return linkFrom("web", href);
  return new RegExp(`^${CODE}$`).test(href) ? linkFrom("doc", href) : null;
}

const chip = (link) => h(Go, { to: link, class: "chip" }, () => (PICTURE.test(link.label) ? h("img", { src: `/api/file?id=${link.id}`, alt: link.label, loading: "lazy" }) : link.label));
const words = (text, state) => piecesOf(text, state).map((p) => (typeof p === "string" ? p : p.kind === "file" ? chip(p) : h(Go, { to: p }, () => p.label)));

/** One piece of parsed text to what is drawn. Nothing in a message is ever read as HTML. */
function draw(t, state) {
  const inside = () => (t.tokens ? t.tokens.map((x) => draw(x, state)) : words(t.text ?? "", state));
  switch (t.type) {
    case "space": case "def": return null;
    case "paragraph": return h("p", inside());
    case "heading": return h("p", h("strong", inside()));
    case "strong": case "em": case "del": case "blockquote": return h(t.type, inside());
    case "br": return h("br");
    case "hr": return h("hr");
    case "code": return h("pre", t.text);
    case "codespan": {
      const link = linkOf(t.text, state);
      return link ? h(Go, { to: link }, () => h("code", t.text)) : h("code", t.text);
    }
    case "checkbox": return h("input", { type: "checkbox", checked: t.checked, disabled: true });
    case "link": {
      const link = linkOf(t.href, state);
      return link ? h(Go, { to: link }, inside) : inside();
    }
    case "image": return h(Go, { to: linkFrom("web", t.href) }, () => t.text || t.href);
    case "list": return h(t.ordered ? "ol" : "ul", t.ordered && t.start !== 1 ? { start: t.start } : {}, t.items.map((i) => h("li", i.tokens.map((x) => draw(x, state)))));
    case "table": return h("div", { class: "scroll" }, h("table", { class: "numbers" }, [
      h("thead", h("tr", t.header.map((c) => h("th", c.tokens.map((x) => draw(x, state)))))),
      h("tbody", t.rows.map((r) => h("tr", r.map((c) => h("td", c.tokens.map((x) => draw(x, state))))))),
    ]));
    case "text": return inside();
    default: return t.raw;
  }
}

/** A message or a document as its writer meant it: lists, bold, code and links. */
export const Rich = {
  props: ["text"],
  setup(props) {
    const hub = inject("hub");
    const parsed = computed(() => lexer(String(props.text ?? ""), { gfm: true, breaks: true }));
    return () => h("div", { class: "rich" }, parsed.value.map((t) => draw(t, hub.state.value)));
  },
};
