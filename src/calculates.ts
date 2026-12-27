// Whether a change to a plain script only touches calculations: nothing it adds, drops or alters holds a word, a class, a style,
// a format or a drawing call. It is read from the lines that changed. What cannot be told counts as drawn.
import { parse } from "@babel/parser";
import { DRAWN_FILE, DRAWS, isNode, type Node, type Script } from "./unseen.ts";

/** Parts of a name that say it holds something a person sees. */
const SEEN = new Set(["label", "labels", "title", "titles", "caption", "captions", "tooltip", "tooltips", "placeholder", "heading", "headings", "headline", "message", "messages", "toast", "wording", "icon", "icons", "class", "classes", "css", "style", "styles", "color", "colors", "colour", "colours", "fill", "stroke", "font", "opacity", "padding", "margin", "border", "width", "height", "legend", "html", "svg", "show", "shows", "shown", "hide", "hides", "hidden", "visible", "format", "formats", "formatted", "formatter", "formatters", "copy", "words", "sentence", "sentences", "phrase", "phrases", "note", "notes", "notice", "notices", "tone", "tones", "variant", "display", "radius", "tension", "thickness", "theme"]);
/** Calls that write a number or a date as text, and ways out of a calculation. */
const REACHES = new Set(["toFixed", "toPrecision", "toLocaleString", "toLocaleDateString", "toLocaleTimeString", "toUpperCase", "Intl", "document", "window", "location", "history", "navigator", "router", "alert", "confirm", "globalThis"]);
/** One word that styles rather than names a field. */
const STYLES = new Set(["hidden", "visible", "block", "inline", "flex", "grid", "auto", "absolute", "relative", "fixed", "sticky", "static", "bold", "italic", "underline", "uppercase", "lowercase", "capitalize", "truncate", "solid", "dashed", "dotted", "transparent", "black", "white", "red", "green", "blue", "yellow", "orange", "purple", "pink", "gray", "grey", "amber", "teal", "left", "right", "center", "top", "bottom", "pointer"]);
const EQUALS = new Set(["===", "!==", "==", "!=", "<", ">", "<=", ">=", "in", "instanceof"]);
/** Calls whose text finds or parts something and is not kept. */
const FINDS = new Set(["includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "has", "get", "delete", "split"]);
/** A call for its refusal alone, such as requireList(value, "name of the caller"). Its words go in an error. */
const GUARDS = /^(?:require|assert|check|ensure)(?:[A-Z]|$)/;
const DECLARES = new Set(["ImportDeclaration", "ExportNamedDeclaration", "ExportDefaultDeclaration", "VariableDeclaration", "FunctionDeclaration"]);
const OWN_CODE = /^(?:\.{1,2}\/|@\/|vue$)/;
const LEFT_OUT = new Set(["loc", "start", "end", "leadingComments", "trailingComments", "innerComments", "extra", "errors"]);

const named = (node: unknown): string => (isNode(node) && node.type === "Identifier" ? (node.name as string) : "");
const inside = (node: Node): [string, Node][] => Object.entries(node).filter(([k]) => !LEFT_OUT.has(k)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).filter(isNode).map((n): [string, Node] => [k, n]));
/** An error for the programmer who passed the wrong thing. A plain Error's words are often shown to the person. */
const refuses = (node: Node): boolean => node.type === "ThrowStatement" && /^(?:Type|Range)Error$/.test(named((node.argument as Node).callee));
const bare = (node: Node): Node => (node.type === "ExportNamedDeclaration" && isNode(node.declaration) ? node.declaration : node);
const written = (node: unknown): string => JSON.stringify(node, (k, v) => (LEFT_OUT.has(k) ? undefined : typeof v === "bigint" ? `${v}n` : v));

const nameIsSeen = (name: string): boolean => DRAWS.has(name) || REACHES.has(name) || /(?:^|_)TEXTS?(?:_|$)/.test(name)
  || name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().split(/[_$]+/).some((w) => SEEN.has(w));
/** The name of a field or a choice, or no text at all. Anything with a space, a dash or a first capital can be wording or a class. */
const isKey = (text: string): boolean => text === "" || (/^[a-z][A-Za-z\d]*(?:_[a-z\d]+)*$/.test(text) && !STYLES.has(text) && !nameIsSeen(text));
const isQuery = (text: string): boolean => /^\s*(?:SELECT|WITH)\s[\s\S]*\sFROM\s/.test(text);
const isText = (node: Node): boolean => node.type === "StringLiteral" || node.type === "TemplateLiteral";

/** Functions and values of the file's own that only its errors use. One it exports can be shown by another file. */
function onlyInErrors(body: readonly Node[], shared: ReadonlySet<string>): ReadonlySet<string> {
  const thrown = new Set<string>();
  const look = (node: Node, on: boolean): void => {
    if (on && node.type === "Identifier") thrown.add(node.name as string);
    for (const [, child] of inside(node)) look(child, on || refuses(node));
  };
  body.forEach((n) => look(n, false));
  const own: string[] = [], find = (node: Node): void => {
    if (node.type === "FunctionDeclaration" || node.type === "VariableDeclarator") own.push(named(node.id));
    inside(node).forEach(([, child]) => find(child));
  };
  body.forEach(find);
  let left = new Set(own.filter((n) => thrown.has(n) && !shared.has(n)));
  for (;;) {
    const used = new Set<string>();
    const visit = (node: Node): void => {
      if (refuses(node)) return;
      if ((node.type === "FunctionDeclaration" || node.type === "VariableDeclarator") && left.has(named(node.id))) return;
      if (node.type === "Identifier") used.add(node.name as string);
      for (const [, child] of inside(node)) visit(child);
    };
    body.forEach(visit);
    const next = new Set([...left].filter((n) => !used.has(n)));
    if (next.size === left.size) return left;
    left = next;
  }
}

/** The same with those inside one statement, as in: const at = `rows[${i}]`. Another function may use such a name for something else. */
const errorsIn = (n: Node, errors: ReadonlySet<string>): ReadonlySet<string> => new Set([...errors, ...onlyInErrors([n], new Set(gives(n)))]);

/** Whether a statement holds anything a person could see. `worded` are the file's own names that stand for such a thing. */
function holdsSeen(statement: Node, errors: ReadonlySet<string>, worded: ReadonlySet<string> = new Set()): boolean {
  /** `quiet`: this text is compared, looked up or thrown, and goes no further. `alone`: nobody takes the answer of this call. */
  const seen = (node: Node, quiet = false, alone = false): boolean => {
    if (refuses(node)) return false;
    if ((node.type === "FunctionDeclaration" || node.type === "VariableDeclarator") && errors.has(named(node.id))) return false;
    if (node.type === "Identifier") return nameIsSeen(node.name as string) || worded.has(node.name as string);
    if (node.type === "StringLiteral") return !quiet && !isKey(node.value as string);
    if (isNode(node.source)) {
      const from = node.source.value as string;
      if (DRAWN_FILE.test(from) || !OWN_CODE.test(from) || (node.type === "ImportDeclaration" && (node.specifiers as Node[]).length === 0)) return true;
    }
    if (node.type === "TemplateLiteral") {
      const text = (node.quasis as Node[]).map((q) => (q.value as { raw: string }).raw);
      if (!quiet && text.some((t) => t !== "") && !isQuery(text.join("x"))) return true;
    }
    const call = named((node.callee as Node | undefined)?.property), given = node.arguments as Node[] | undefined;
    const guard = alone && node.type === "CallExpression" && GUARDS.test(named(node.callee));
    return inside(node).some(([key, child]) => {
      if (key === "source") return false;
      // The size of a list is a number, and the size among the settings of a button is a look.
      if (key === "key" && ["size", "grid"].includes(named(child))) return true;
      const first = key === "arguments" && given?.[0] === child;
      const unkept = isText(child) && ((node.type === "BinaryExpression" && EQUALS.has(node.operator as string)) || (node.type === "SwitchCase" && key === "test")
        || (guard && key === "arguments")
        || (first && (FINDS.has(call) || (call === "set" && given.length === 2 && child.type === "StringLiteral" && isKey(child.value as string)) || (call === "join" && child.value === ","))));
      return seen(child, unkept, (node.type === "ExpressionStatement") || (first && call === "forEach") || (alone && node.type === "ArrowFunctionExpression" && key === "body"));
    });
  };
  return seen(statement);
}

/** Every name a statement gives to the rest of its file. */
const gives = (node: Node): string[] => node.type === "FunctionDeclaration" ? [named(node.id)] : node.type === "VariableDeclaration" ? (node.declarations as Node[]).map((d) => named(d.id)) : node.type === "ImportDeclaration" ? (node.specifiers as Node[]).map((s) => named(s.local)) : [];
/** The file's own names that stand for something seen, through one another too: to pick another of them is to show something else. */
function wordedIn(body: readonly Node[], errors: ReadonlySet<string>): ReadonlySet<string> {
  let worded: ReadonlySet<string> = new Set();
  for (;;) {
    const next = new Set(body.filter((n) => n.type !== "ImportDeclaration" && holdsSeen(n, errorsIn(n, errors), worded)).flatMap(gives).filter((n) => n !== "" && !errors.has(n)));
    if (next.size === worded.size) return worded;
    worded = next;
  }
}
/** Whether making this value does nothing else. */
const isPlain = (node: unknown): boolean => !isNode(node) || /^(?:ArrowFunction|Function)Expression$/.test(node.type) || (node.type === "CallExpression" && named((node.callee as Node).object) === "Object" && named((node.callee as Node).property) === "freeze" ? (node.arguments as Node[]).every(isPlain)
  : !/^(?:Call|OptionalCall|New|Assignment|Update|Await|TaggedTemplate|Import|Class)Expression$/.test(node.type) && inside(node).every(([, n]) => isPlain(n)));

/** Whether a statement that is gone was of no more use to its file. Whatever used it elsewhere had to change too, and is judged there. */
function wasUnused(node: Node, now: string): boolean {
  const names = gives(node);
  return names.length > 0 && names.every((n) => n !== "" && !now.includes(word(n))) && (node.type !== "VariableDeclaration" || (node.declarations as Node[]).every((d) => isPlain(d.init)));
}
const word = (name: string): string => `"name":${JSON.stringify(name)}`;

/** Whether all that changed in a script is calculation. A file that is new may hold nothing else, and one that is gone never passes. */
export function onlyCalculates({ path, was, is }: Script): boolean {
  if (is === null) return false;
  const shared = new Set<string>();
  const read = (code: string): Node[] => ((parse(code, { sourceType: "module", plugins: /ts$/.test(path) ? ["typescript"] : [] }).program as unknown as Node).body as Node[]).map((n) => {
    if (n.type.startsWith("Export") && isNode(n.declaration)) gives(n.declaration).forEach((name) => shared.add(name));
    return bare(n);
  });
  let before: Node[], after: Node[];
  try {
    [before, after] = [was === null ? [] : read(was), read(is)];
  } catch {
    return false;
  }
  // The same name from another file can stand for other words.
  const from = (body: readonly Node[]): Map<string, string> => new Map(body.filter((n) => n.type === "ImportDeclaration").flatMap((n) => (n.specifiers as Node[]).map((s): [string, string] => [named(s.local), written([(n.source as Node).value, s])])));
  const [had, has] = [from(before), from(after)];
  if ([...has].some(([name, what]) => had.has(name) && had.get(name) !== what)) return false;
  const texts = after.map(written), old = renamed(before, after, texts), now = texts.join("\n");
  // What stayed must also have stayed in its order, since a script runs from top to bottom.
  const stayed = (all: readonly string[], other: readonly string[]): string => JSON.stringify(all.filter((s) => other.includes(s)));
  if (stayed(old, texts) !== stayed(texts, old)) return false;
  const calculates = (body: readonly Node[], all: readonly string[], other: readonly string[], gone: boolean): boolean => {
    const errors = onlyInErrors(body, shared), worded = wordedIn(body, errors);
    return body.every((n, i) => other.includes(all[i]) || (gone && wasUnused(n, now)) || (DECLARES.has(n.type) && !holdsSeen(n, errorsIn(n, errors), worded)));
  };
  return calculates(before, old, texts, true) && calculates(after, texts, old, false);
}

/** The statements as they were, with each value that only got another name under its new one. */
function renamed(before: readonly Node[], after: readonly Node[], texts: readonly string[]): string[] {
  const values = (body: readonly Node[]): { name: string; value: string }[] => body.flatMap((n) => {
    const all = n.type === "VariableDeclaration" && n.kind === "const" ? (n.declarations as Node[]) : [];
    return all.length === 1 && named(all[0].id) !== "" ? [{ name: named(all[0].id), value: written(all[0].init) }] : [];
  });
  const now = values(after), all = texts.join("\n"), old = before.map(written), then = old.join("\n");
  return values(before).reduce((statements, { name, value }) => {
    const same = now.filter((n) => n.value === value && !then.includes(word(n.name)));
    return same.length === 1 && !all.includes(word(name)) ? statements.map((s) => s.replaceAll(word(name), word(same[0].name))) : statements;
  }, old);
}
