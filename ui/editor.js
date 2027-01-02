// The field of every message box: Tiptap, so that lists, bold, code and quotes show as they will be read. What goes out is the text itself
// with Markdown's marks, since agents read it as text. Plain lines go out letter for letter as they were typed.
import { h, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { sends } from "/keys.js";
import { Bold, Editor, Fragment, HardBreak, Italic, Placeholder, Slice, StarterKit } from "/tiptap.js";

const MARKS = { bold: "**", italic: "*", strike: "~~" };

/** The words of one paragraph. A mark never holds the space at its edge, where Markdown would not read it as one. */
function inline(node) {
  let out = "";
  const open = [];
  const shut = (to) => {
    const space = /\s*$/.exec(out)[0];
    out = out.slice(0, out.length - space.length);
    while (open.length > to) out += MARKS[open.pop()];
    out += space;
  };
  node.forEach((n) => {
    if (n.type.name === "hardBreak") return void (out += "\n");
    const names = n.marks.map((m) => m.type.name), now = names.filter((m) => MARKS[m]), link = n.marks.find((m) => m.type.name === "link")?.attrs.href;
    const same = open.findIndex((m, i) => m !== now[i]);
    if (same !== -1) shut(same);
    const begin = now.slice(open.length), space = begin.length ? /^\s*/.exec(n.text)[0] : "";
    // A space alone carries no mark that shows.
    if (begin.length && space === n.text) return void (out += n.text);
    out += space;
    for (const m of begin) (open.push(m), (out += MARKS[m]));
    const said = n.text.slice(space.length), ticks = "`".repeat(Math.max(0, ...(said.match(/`+/g) ?? []).map((x) => x.length)) + 1);
    const text = names.includes("code") ? `${ticks}${said}${ticks}` : said;
    out += link && link !== said ? `[${text}](${link})` : text;
  });
  shut(0);
  return out;
}

const indent = (text, by) => text.split("\n").map((l, i) => (i && l ? by + l : l)).join("\n");
function block(node) {
  const all = () => node.children.map(block);
  switch (node.type.name) {
    case "bulletList": return all().map((x) => `- ${indent(x, "  ")}`).join("\n");
    case "orderedList": return all().map((x, i) => { const n = `${(node.attrs.start ?? 1) + i}. `; return n + indent(x, " ".repeat(n.length)); }).join("\n");
    case "blockquote": return lines(node).split("\n").map((l) => `> ${l}`).join("\n");
    case "codeBlock": { const fence = node.textContent.includes("```") ? "````" : "```"; return `${fence}${node.attrs.language ?? ""}\n${node.textContent}\n${fence}`; }
    case "listItem": return all().join("\n");
    default: return inline(node);
  }
}
/** Each paragraph is a line, as in a plain box. Beside a list, a quote or code an empty line stands, or Markdown would take the next line for a part of it. */
const lines = (node) => node.children.map((n, i, all) => {
  const last = all[i - 1], apart = last && (n.type.name !== "paragraph" || last.type.name !== "paragraph") && !(last.type.name === "paragraph" && last.childCount === 0) && !(n.type.name === "paragraph" && n.childCount === 0);
  return `${i ? "\n" : ""}${apart ? "\n" : ""}${block(n)}`;
}).join("");

const textOf = (editor) => lines(editor.state.doc);
/** Text from outside goes in as plain lines, an empty one too. */
const plain = (text) => ({ type: "doc", content: text.split(/\r\n?|\n/).map((l) => (l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" })) });
/** Only a copy with something to keep comes in as it looks. Code copied from an editor is only colored, and as HTML it would lose its indents. */
const KEEPS = /<(li|strong|em|a|blockquote|code)[\s>]/i;

// Only stars make bold and italic while typing: __init__ and _this_ are names in code.
const stars = (extension) => extension.extend({ addInputRules() { return this.parent().filter((r) => !r.find.source.includes("_")); }, addPasteRules: () => [] });
const KIT = [
  StarterKit.configure({ bold: false, italic: false, hardBreak: false, heading: false, horizontalRule: false, underline: false, trailingNode: false, link: { autolink: false, openOnClick: false } }),
  stars(Bold), stars(Italic), HardBreak.extend({ addKeyboardShortcuts() { return { "Shift-Enter": () => this.editor.commands.setHardBreak() }; } }),
];

/** The buttons above the words: what the editor calls each, its name here, its keys, what a press does, and its picture. */
const MAC = /Mac/.test(navigator.platform), DOTS = '<path d="M9 5h8M9 10h8M9 15h8"/>';
const BUTTONS = [
  ["bold", "Bold", "B", "toggleBold", '<path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z"/>'],
  ["italic", "Italic", "I", "toggleItalic", '<path d="M8 4h6M6 16h6M11 4 9 16"/>'],
  ["code", "Code", "E", "toggleCode", '<path d="m7 6-4 4 4 4M13 6l4 4-4 4"/>'],
  ["bulletList", "Bulleted list", "Shift+8", "toggleBulletList", `${DOTS}<path d="M4 5h.01M4 10h.01M4 15h.01" stroke-width="3"/>`],
  ["orderedList", "Numbered list", "Shift+7", "toggleOrderedList", `${DOTS}<path d="M3.5 4 5 3v5M3.3 12.6c.3-1.3 2.5-1.2 2.3.2-.1.9-1.4 1.6-2.3 2.700h2.5" stroke-width="1.3"/>`],
  ["blockquote", "Quote", "Shift+B", "toggleBlockquote", '<path d="M4 4v12M9 6h8M9 10h8M9 14h5"/>'],
  ["codeBlock", "Code block", MAC ? "Option+C" : "Alt+C", "toggleCodeBlock", '<rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="m8 7.5-2.5 2.500L8 12.500M12 7.500l2.5 2.5-2.5 2.5"/>'],
];

/** `text` is what is written, and `words` tells of each change to it. */
export const Words = {
  props: { text: String, label: String, hint: String },
  emits: ["words", "focus", "files", "send"],
  setup(props, { emit, expose }) {
    const at = ref(null), on = shallowRef({});
    let editor;
    onMounted(() => {
      editor = new Editor({
        element: { mount: at.value }, injectCSS: false, content: plain(props.text ?? ""),
        coreExtensionOptions: { clipboardTextSerializer: { blockSeparator: "\n" } },
        extensions: [...KIT, Placeholder.configure({ placeholder: () => props.hint ?? "" })],
        editorProps: {
          attributes: () => ({ class: "words", role: "textbox", "aria-multiline": "true", "aria-label": props.label ?? "", "aria-placeholder": props.hint ?? "" }),
          handleKeyDown: (_, e) => sends(e) && (e.preventDefault(), emit("send"), true),
          handlePaste: (view, e) => {
            // `pasteText` below comes by here once more, with nothing in hand.
            if (!e.clipboardData) return false;
            if (e.clipboardData.files.length) return emit("files", [...e.clipboardData.files]), true;
            const text = e.clipboardData.getData("text/plain"), html = e.clipboardData.getData("text/html");
            return Boolean(text && html && !KEEPS.test(html)) && view.pasteText(text);
          },
          // The box around it takes the files.
          handleDrop: (_, e) => e.dataTransfer.files.length > 0,
          clipboardTextParser: (text, $at) => new Slice(Fragment.from(plain(text).content.map((p) => $at.doc.type.schema.nodeFromJSON(p))), 1, 1),
        },
        onUpdate: () => emit("words", textOf(editor)),
        onTransaction: ({ editor: e }) => (on.value = Object.fromEntries(BUTTONS.map(([name]) => [name, e.isActive(name)]))),
        onFocus: () => emit("focus"),
      });
    });
    onUnmounted(() => editor.destroy());
    watch(() => props.text ?? "", (text) => { if (text !== textOf(editor)) editor.commands.setContent(plain(text), { emitUpdate: false }); });
    // The label and the hint are read anew when the editor draws itself.
    watch(() => [props.label, props.hint], () => editor.view.updateState(editor.state), { flush: "post" });
    expose({ focus: () => editor.commands.focus("end") });
    // A press never takes the cursor out of the words, so a phone keeps its keyboard up.
    return () => [
      h("div", { class: "format", role: "toolbar", "aria-label": "Formatting" }, BUTTONS.map(([name, label, keys, does, picture]) => h("button", {
        type: "button", "aria-label": label, title: `${label} (${MAC ? "Command" : "Ctrl"}+${keys})`, "aria-pressed": String(Boolean(on.value[name])),
        onMousedown: (e) => e.preventDefault(), onClick: () => (editor.view.focus(), editor.chain()[does]().run()),
      }, h("svg", { viewBox: "0 0 20 20", "aria-hidden": "true", innerHTML: picture })))),
      h("div", { ref: at }),
    ];
  },
};
