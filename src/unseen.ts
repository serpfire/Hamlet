// Whether a change to plain script files leaves all they show as it was. A check that asks for a better-looking second version is
// of no use then. What cannot be told counts as drawn.
import { parse } from "@babel/parser";
import { onlyCalculates } from "./calculates.ts";

/** One file before and after a change. Null where it was not there. */
export type Script = Readonly<{ path: string; was: string | null; is: string | null }>;
export type Node = Readonly<{ type: string; start: number; [key: string]: unknown }>;

export const isScript = (path: string): boolean => /\.[cm]?[jt]s$/.test(path);

/** A test, which no screen shows. */
export const isTest = (path: string): boolean => /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path);

/** What puts something on a page from a script. Adding or dropping one counts as much as a word does. */
export const DRAWS = new Set(["h", "createElement", "createElementNS", "createVNode", "innerHTML", "outerHTML", "insertAdjacentHTML", "textContent", "innerText", "style", "cssText", "classList", "className", "setAttribute", "getContext", "animate", "append", "appendChild", "prepend", "insertBefore", "replaceChildren", "remove", "removeChild"]);
const EQUALS = new Set(["===", "!==", "==", "!="]), ASKS = new Set(["includes", "startsWith", "endsWith", "indexOf", "has"]);
/** An imported file that is itself drawn. Another module is only code. */
export const DRAWN_FILE = /\.(?:vue|svelte|css|scss|less|svg|png|jpe?g|gif|webp|html)(?:\?|$)/;

export const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && typeof (x as Node).type === "string";

/** Every word, number and drawing call of a script in order, without what is only compared, logged or imported as code. Null when it cannot be read. */
export function seenIn(path: string, code: string): string[] | null {
  const found: { at: number; what: string }[] = [];
  const visit = (node: Node, skip: boolean): void => {
    const add = (what: string): void => void (skip || found.push({ at: node.start, what }));
    if (node.type === "StringLiteral") add(`text ${node.value}`);
    else if (node.type === "TemplateElement") add(`text ${(node.value as { raw: string }).raw}`);
    else if (["NumericLiteral", "BigIntLiteral", "BooleanLiteral"].includes(node.type)) add(`value ${node.value}`);
    else if (node.type === "Identifier" && DRAWS.has(node.name as string)) found.push({ at: node.start, what: `draws ${node.name}` });
    const callee = node.callee as Node | undefined, called = callee?.property as Node | undefined;
    const logs = (callee?.object as Node | undefined)?.name === "console", asks = ASKS.has(called?.name as string);
    for (const [key, value] of Object.entries(node)) {
      if (["loc", "leadingComments", "trailingComments", "innerComments", "extra", "directives"].includes(key)) continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (!isNode(child)) continue;
        const literal = child.type.endsWith("Literal") && child.type !== "TemplateLiteral";
        const compared = literal && ((node.type === "BinaryExpression" && EQUALS.has(node.operator as string)) || (node.type === "SwitchCase" && key === "test") || (asks && key === "arguments"));
        const module = key === "source" && child.type === "StringLiteral" && !DRAWN_FILE.test(child.value as string);
        visit(child, skip || compared || module || (logs && key === "arguments"));
      }
    }
  };
  try {
    visit(parse(code, { sourceType: "module", plugins: /ts$/.test(path) ? ["typescript"] : [] }).program as unknown as Node, false);
  } catch {
    return null;
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.what);
}

/** What is in `all` and not in `kept`, when `kept` is `all` with some left out and nothing moved. Null when it is not. */
function leftOut(all: readonly string[], kept: readonly string[]): string[] | null {
  const out: string[] = [];
  let k = 0;
  for (const what of all) (what === kept[k] ? (k += 1) : out.push(what));
  return k === kept.length ? out : null;
}

/** A script's code without what never reaches a screen: comments, plain logs, and which modules it takes code from. `names` says
    where each imported name comes from. Null when it cannot be read. */
function codeOf(path: string, code: string): Readonly<{ body: string; names: ReadonlyMap<string, string> }> | null {
  const names = new Map<string, string>();
  const acts = (node: unknown): boolean => Array.isArray(node) ? node.some(acts) : isNode(node) && (/^(?:Call|OptionalCall|New|Assignment|Update|Await|Yield|TaggedTemplate|Import)Expression$/.test(node.type) || (node.type === "UnaryExpression" && node.operator === "delete") || Object.values(node).some(acts));
  const isLog = (node: unknown): boolean => {
    const call = isNode(node) && node.type === "ExpressionStatement" ? (node.expression as Node) : null;
    return call?.type === "CallExpression" && ((call.callee as Node).object as Node | undefined)?.name === "console" && !acts(call.arguments);
  };
  const plain = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.filter((n) => !isLog(n) && !(isNode(n) && taken(n))).map(plain);
    if (typeof node !== "object" || node === null) return node;
    return Object.fromEntries(Object.entries(node).filter(([k]) => !["loc", "start", "end", "leadingComments", "trailingComments", "innerComments", "extra", "errors"].includes(k)).map(([k, v]) => [k, plain(v)]));
  };
  /** An import by name only gives a name to code, so it is kept apart. One without names runs something, and one of a drawn file is drawn. */
  const taken = (node: Node): boolean => {
    const from = (node.source as Node | undefined)?.value as string, of = node.specifiers as Node[] | undefined;
    if (node.type !== "ImportDeclaration" || !of?.length || DRAWN_FILE.test(from)) return false;
    of.forEach((s) => names.set((s.local as Node).name as string, JSON.stringify([from, s.type, plain(s.imported ?? null)])));
    return true;
  };
  try {
    return { body: JSON.stringify(plain(parse(code, { sourceType: "module", plugins: /ts$/.test(path) ? ["typescript"] : [] }).program)), names };
  } catch {
    return null;
  }
}

/** Whether a script does exactly what it did. Any other change may reach a screen in a way that its code does not tell. */
function doesTheSame({ path, was, is }: Script): boolean {
  if (was === null || is === null) return false;
  const [before, after] = [codeOf(path, was), codeOf(path, is)];
  if (before === null || after === null || before.body !== after.body) return false;
  // A name the code uses must come from where it came from. One that was a global before, or is one now, stands for something else.
  return [...new Set([...before.names.keys(), ...after.names.keys()])].every((name) => before.names.get(name) === after.names.get(name) || !after.body.includes(`"name":${JSON.stringify(name)}`));
}

/** True when nothing a person sees can have changed. Those that `steers` picks were read by a person and only decide where
   someone goes, so in them the logic may change, but nothing that can be shown may be added, dropped, changed or put in
   another order. One thing may move between them: a word taken out of a file into a new one. */
export function showsTheSame(scripts: readonly Script[], steers: (path: string) => boolean = () => false): boolean {
  const gone: string[] = [], fresh: string[] = [];
  for (const script of scripts) {
    const { path, was, is } = script;
    if (!steers(path)) {
      if (!doesTheSame(script) && !onlyCalculates(script)) return false;
      continue;
    }
    const [before, after] = [was, is].map((code) => (code === null ? [] : seenIn(path, code)));
    if (before === null || after === null || is === null) return false;
    if (was === null) fresh.push(...after);
    else {
      const out = leftOut(before, after);
      if (out === null) return false;
      gone.push(...out);
    }
  }
  return JSON.stringify(gone.sort()) === JSON.stringify(fresh.sort());
}
