// The parts of an app that nobody has named yet, from its folders and the names of its files alone. They are the first map that somebody sees who brings an app
// of their own, until they have its parts named (app-map.ts). Apps keep their code in two ways: a folder for each thing the app does, or a folder for each kind
// of code, such as models, controllers and views, with a file for each thing in all of them. Of the second sort the things are the parts as well, since an
// issue says "orders" and never "controllers".
import { ofTests } from "./bites.ts";
import type { Layout, Spot } from "./places.ts";

/** A name in the words a sentence would use: gift-cards and GiftCards are both gift cards. It stands between spaces, so that a word is only found whole.
    Not split at its capitals, iOS and GitHub are the words that people write for the folders ios and github. */
export const plain = (text: string, split = true): string => ` ${(split ? text.replace(/(?<=[a-z0-9])(?=[A-Z])/g, " ") : text).toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, " ").trim()} `;
/** One of what a name says there are many of. */
export const single = (name: string): string => (/(?:ss|us|is)$|^.{0,3}$/.test(name) ? name : name.replace(/([^aeiou])ies$/, "$1y").replace(/(ss|sh|ch|x)es$/, "$1").replace(/s$/, ""));

/** Words that stand in the titles of every kind of issue, so that one of them in a title is not the folder of that name. In front of a colon or in a label it is. */
export const EVERYDAY = new Set("app application lib public static bin common shared core base main index test spec page view model component type util helper image style asset data system request form screen tool template layout resource general misc other src source add new list show edit update delete remove create error file code support change".split(" "));
/** What says of a file which kind of code it is, and not what it is about. */
const KINDS = new Set([...EVERYDAY, ..."controller service handler middleware route router hook use store schema migration fixture mailer job config constant provider context adapter fragment activity repository entity dto serializer factory url admin manage management command init setup wsgi asgi api ui get set post id slug icon font css js ts py php rb locale seed module package feature interface impl types utils res drawable value mock story stories".split(" ")]);
/** Folders that only hold others. */
const HOLDS = /(?:^|\/)(?:src|source|sources|app|apps|packages|internal|cmd|pkg|crates|libs|services|modules|features|main|java|kotlin)\/$/i;
/** Tests by the customs of other languages than ours, which alone goes by ofTests: spec/, MyAppTests/, x_test.go, x_spec.rb, test_x.py, XTest.kt. */
const TESTS = /(?:^|\/)(?:spec|specs|e2e|cypress|androidTest|[\w-]*Tests)\/|_(?:test|spec)\.\w+$|(?:^|\/)(?:tests?|conftest|test_[^/]*)\.\w+$|[a-z0-9]Tests?\.(?:kt|java|swift|cs|scala|php)$/;
/** Whether a file is code of the app itself, and not a test, a plan or a page of documentation. Those name what they are about as well, but count only where nothing else does. */
export const isCode = (file: string): boolean => !ofTests(file) && !TESTS.test(file) && !/^(docs|plans)\/|\.mdx?$/.test(file);
/** What sets the tools up, or is one, by its name: package.json, Dockerfile, next.config.js, bin/rails. It makes no part by itself. */
const SETTINGS = /(?:^|\/)(?:\.[^/]*|[^/.]+)$|\.(?:json|ya?ml|toml|lock|ini|cfg|txt|sum|mod|properties|plist|ico|png|svg|jpe?g|d\.ts|config\.\w+)$/;
const SHORT: Readonly<Record<string, string>> = { api: "API", ui: "UI", ios: "iOS", db: "Database", sdk: "SDK", cli: "CLI", css: "CSS", sql: "SQL" };
const shown = (words: string): string => SHORT[words] ?? words.replace(/^./, (c) => c.toUpperCase());

/** What a file or a folder is about by its name, or nothing when that only says what kind of code it is: orders_controller.rb is about orders, page.tsx about nothing. */
function about(name: string): string {
  const words = plain(name.replace(/(?<=.)\..*$/, "")).trim().split(" "), dull = (w: string | undefined): boolean => w !== undefined && (KINDS.has(w) || KINDS.has(single(w)) || /^\d*$/.test(w));
  while (dull(words[0])) words.shift();
  while (dull(words.at(-1))) words.pop();
  return words.join(" ");
}

type Part = Readonly<{ name: string; paths: readonly string[]; files: readonly string[] }>;
/** How much of a folder has to be in one that it holds for that to say nothing, how much of it has to be in others for these to stand for it, how many parts one
    folder may come to, and how many things have to run through the kinds of code. */
const NEARLY_ALL = 0.75, MOST = 0.6, MANY = 30, THREE = 3;
/** When a folder with a dot in front is more than the settings of a tool: with so much of the code in it, and no fewer files than these. */
const MUCH = 0.05, SOME = 10;
/** With less code than this the documents are what the repository is about. */
const HARDLY = 0.2;

/** Two that come to one name, such as api and Api or order and orders, are one. It has the name that most of its files have. */
function once(all: readonly Part[]): Part[] {
  return [...Map.groupBy(all, (p) => single(p.name.toLowerCase())).values()].map((same) => ({ name: same.toSorted((a, b) => b.files.length - a.files.length || b.name.length - a.name.length)[0].name, paths: same.flatMap((p) => p.paths), files: same.flatMap((p) => p.files) }));
}

/** What is in a folder: the folders in it, and its own files as well where most of it is not in any. One that is called src, or that holds nearly all of the
    one it is in, says nothing, so what is in it counts, and with `rest` what lies in it beside that as a part with its name. One that is named by an id, or by
    what stands in for one, is none. */
function inside(base: string, of: readonly string[], rest = false): Part[] {
  const held = [...Map.groupBy(of.filter((f) => f.slice(base.length).includes("/")), (f) => `${base}${f.slice(base.length).split("/")[0]}/`)].filter(([path]) => !/(?:^|\/)(?:[0-9a-f-]{16,}|\[[^/]*\]|:[^/]*)\/$/i.test(path));
  const folders = held.flatMap(([path, files]): Part[] => {
    const it = { name: shown(plain(path.split("/").at(-2)!).trim()) || path, paths: [`/${path}`], files }, its = files.length >= NEARLY_ALL * of.length || HOLDS.test(path) ? inside(path, files, rest) : [], there = new Set(its.flatMap((p) => p.files));
    if (its.length === 0 || its.length > MANY || there.size < MOST * files.length) return [it];
    const beside = files.filter((f) => !there.has(f));
    return rest && beside.some((f) => !SETTINGS.test(f)) ? [...its, { ...it, files: beside }] : its;
  });
  const own = of.filter((f) => !f.slice(base.length).includes("/") && !SETTINGS.test(f)), named = own.length <= (1 - MOST) * of.length ? [] : [...Map.groupBy(own, (f) => about(f.split("/").at(-1)!))].filter(([name]) => name.length > 1).map(([name, files]) => ({ name: shown(name), paths: files.map((f) => `/${f}`), files }));
  return once([...folders, ...(named.length > 1 && named.length + folders.length <= MANY ? named : [])]);
}

/** Parts for a project that names none. Folders with a dot in front are the settings of tools, unless much of the code is in one. */
export function fromFolders(files: readonly string[]): Layout {
  const code = files.filter(isCode), all = code.filter((f) => !SETTINGS.test(f)).length < HARDLY * files.length ? files : code, dots = Map.groupBy(all.filter((f) => f.startsWith(".") && f.includes("/")), (f) => f.split("/")[0]);
  const parts = inside("", all.filter((f) => !f.startsWith(".") || (dots.get(f.split("/")[0])?.length ?? 0) >= Math.max(SOME, MUCH * all.length)), true).map((p) => ({ ...p, parts: p.paths.every((x) => x.endsWith("/")) ? once(p.paths.flatMap((x) => inside(x.slice(1), p.files.filter((f) => `/${f}`.startsWith(x))))) : [] }));
  // What runs through several of them is a part of its own, with a smaller one for each of those: orders, with its models and its views.
  const key = (p: Part): string => single(p.name.toLowerCase()), runs = new Map([...Map.groupBy(parts.flatMap((p) => p.parts.map((s) => ({ s, p }))), ({ s }) => key(s))].filter(([k, its]) => !KINDS.has(k) && (its.length > 1 || parts.some((p) => key(p) === k && p !== its[0].p)))), pulled = runs.size >= THREE ? runs : new Map<string, never>();
  const things = [...pulled].map(([k, its]) => { const whole = parts.find((p) => key(p) === k), all = its.map(({ s }) => s); return { ...once([...all, ...(whole ? [whole] : [])])[0], parts: once([...(whole?.parts ?? []).filter((s) => key(s) !== k), ...its.filter(({ p }) => p !== whole).map(({ s, p }) => ({ ...s, name: p.name }))]) }; });
  const rest = parts.filter((p) => !pulled.has(key(p))).map((p) => ({ ...p, parts: p.parts.filter((s) => !pulled.has(key(s))), left: p.files.length - p.parts.filter((s) => pulled.has(key(s))).reduce((n, s) => n + s.files.length, 0) })).filter((p) => p.left > 0);
  const spot = ({ name, paths }: Part): Spot => ({ name, paths });
  return { folders: true, parts: [...things, ...rest].map((p) => ({ ...spot(p), ...(p.parts.length > 0 ? { parts: p.parts.map(spot) } : {}) })) };
}

/** What the parts, the folders and the files of an app are called, each with the part that it means: for the name of a part that one, and for any other that with
    most of those which go by it, or the whole part. What is all over the app means none, and then stands for null. */
export function things(files: readonly string[], parts: readonly string[], ofFile: (file: string) => string | null): ReadonlyMap<string, string | null> {
  const votes = new Map<string, string[]>(), out = new Map<string, string | null>(), top = (at: string): string => at.split("/")[0];
  for (const file of files) {
    const at = isCode(file) && !SETTINGS.test(file) && !/(?:^|\/)migrat\w+\//.test(file) ? ofFile(file) : null;
    if (at !== null) for (const name of new Set(file.split("/").map((x) => single(about(x))))) if (name.length > 2) votes.get(name)?.push(at) ?? votes.set(name, [at]);
  }
  const most = (all: readonly string[], where: (at: string) => string): string | null => { const [at, its] = [...Map.groupBy(all, where)].sort((a, b) => b[1].length - a[1].length)[0]; return its.length >= MOST * all.length ? at : null; };
  for (const [name, all] of votes) out.set(name, most(all, (at) => at) ?? most(all, top));
  for (const [name, same] of Map.groupBy(parts, (at) => single(plain(at.split("/").at(-1)!).trim()))) if (!EVERYDAY.has(name)) out.set(name, same.find((at) => !at.includes("/")) ?? (same.length === 1 ? same[0] : new Set(same.map(top)).size === 1 ? top(same[0]) : null));
  return out;
}
/** How many words the name of a thing may have that is looked for in a title. */
export const LONGEST = 3;
