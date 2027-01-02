// Which part of the app a piece of work is about. The parts are those the owner knows from the screen, each with its own smaller
// parts, named by the pages they are on, by how the paths of their files begin, and by the words they go by. The list is a
// project's own, and nothing here knows any one app: a project has it in a file beside its harness.json or lets Hamlet write
// it (app-map.ts), and until then its folders stand for its parts. No model is asked where an item belongs. What it says of
// itself goes before what is only likely, and one that says nothing stays unsorted and is shown as that.
import { readFileSync } from "node:fs";
import { byName, filesIn, onMain } from "./alike.ts";
import { isCode, LONGEST, plain, single, things } from "./folders.ts";

/** One part: `names` are what the title or a label of an item may call it besides its own name, `routes` the pages it is on, `paths` how the paths of its files
    begin, and `words` what it goes by in a title. A path begins at any folder, so that lib/basket is found in every program of a project, and only at the root
    when a slash is put before it. */
export type Spot = Readonly<{ name: string; names?: readonly string[]; routes?: readonly string[]; paths?: readonly string[]; words?: readonly string[] }>;
/** The whole app. `routes` is how a line begins that says on which page the work is, and `leaves` how a block begins that names files which are only read.
    `folders` is set when nobody named the parts (folders.ts). */
export type Layout = Readonly<{ routes?: string; leaves?: string; folders?: true; parts: readonly (Spot & Readonly<{ parts?: readonly Spot[] }>)[] }>;
const TEXTS = { type: "array", items: { type: "string" } }, SPOT = {
  name: { type: "string", description: "what the owner calls it, in plain words, with no slash" }, names: { ...TEXTS, description: "what the title or a label of an item may call it besides that" }, routes: { ...TEXTS, description: "the addresses of its pages, such as /settings/billing" },
  paths: { ...TEXTS, description: "how the paths of its files begin, from any folder on, such as components/billing/ or lib/invoice. A slash in front means the root" }, words: { ...TEXTS, description: "words that are about it and nothing else when they stand in a title" },
};
/** The form of the list of parts, for the tool that takes it. */
export const PARTS_FORM = { type: "array", description: "the parts, in the order of the menu", items: { type: "object", required: ["name"], additionalProperties: false, properties: { ...SPOT, parts: { type: "array", description: "its smaller parts", items: { type: "object", required: ["name"], additionalProperties: false, properties: SPOT } } } } };
/** What told where an item is: the owner, its title or a label, the page or the files it names, the words of its title, the epic it is in, or all of its text. */
export type Sign = "owner" | "title" | "label" | "route" | "files" | "words" | "epic" | "text";
/** Where an item is, by the names of the part and of the smaller part in it, such as Shop/Basket, and the other parts that its files are in. */
export type Placed = Readonly<{ at: string | null; by: Sign | null; also: readonly string[] }>;
/** What a text says of where it is: the files it names as its own, and the pages. */
export type Said = Readonly<{ files: readonly string[]; pages: readonly string[] }>;
/** The same as it is written. */
export type Wrote = Readonly<{ files: ReturnType<typeof filesIn>; pages: readonly string[] }>;
/** What is known of an item. `changed` are files that the work on it has changed or is to change. */
export type Item = Readonly<{ title: string; text: string; said: Said; labels?: readonly string[]; changed?: readonly string[] }>;

/** The part that a smaller part is in. */
export const topOf = (at: string): string => at.split("/")[0];
const LISTS = ["names", "routes", "paths", "words"] as const, OF_ALL = ["routes", "leaves", "parts"];
const isText = (x: unknown): boolean => typeof x === "string" && x.trim() !== "";

/** What is wrong with a layout, in words. */
export function layoutProblems(layout: any): string[] {
  if (!Array.isArray(layout?.parts) || layout.parts.length === 0) return ["parts is not a list with something in it"];
  const odd = Object.keys(layout).filter((k) => !OF_ALL.includes(k)).map((k) => `${k} is not a setting`), said = ["routes", "leaves"].filter((k) => layout[k] !== undefined && !isText(layout[k])).map((k) => `${k} is not text`);
  const spot = (s: any, inside: boolean): string[] => {
    const name = isText(s?.name) ? s.name : JSON.stringify(s)?.slice(0, 80), known = ["name", ...LISTS, ...(inside ? [] : ["parts"])];
    if (!isText(s?.name) || /[/\n]/.test(s.name)) return [`${name} needs a name with no slash in it`];
    return [...Object.keys(s).filter((k) => !known.includes(k)).map((k) => `${name}: ${k} is not a setting`), ...LISTS.filter((k) => s[k] !== undefined && !(Array.isArray(s[k]) && s[k].every(isText))).map((k) => `${name}: ${k} is not a list of texts`)];
  };
  const names = layout.parts.map((p: any) => p?.name), twice = (all: readonly string[], where: string): string[] => [...new Set(all.filter((n, i) => all.indexOf(n) !== i))].map((n) => `${n} is ${where} twice`);
  const parts = layout.parts.flatMap((p: any) => [...spot(p, false), ...(p?.parts === undefined ? [] : Array.isArray(p.parts) ? [...p.parts.flatMap((s: any) => spot(s, true)), ...twice(p.parts.map((s: any) => s?.name), `in ${p.name}`)] : [`${p.name}: parts is not a list`])]);
  return [...odd, ...said, ...parts, ...twice(names, "there")];
}

/** Reads a layout from its file. Anything wrong with it is said at once, all of it. */
export function readLayout(file: string): Layout {
  const text = readFileSync(file, "utf8");
  let layout: Layout;
  try { layout = JSON.parse(text); } catch (error) { throw new Error(`${file}: ${(error as Error).message}`); }
  const problems = layoutProblems(layout);
  if (problems.length > 0) throw new Error(`${file}:\n${problems.join("\n")}`);
  return layout;
}

/** Where a title names a part, as people write it: "Reports: …", "[Reports] …", "fix(reports): …", and any of these behind the kind of work and a dot. */
const TITLED = /^\s*(?:(?:bug|feature|task|epic|chore|fix)\s*·\s*)?(?:\[([^\]]{2,40})\]:?|[a-z]+\(([^)]{2,40})\)!?:|([^:·]{2,40}):)/i;
/** The kind of work in front of a title, with its dot. */
const KIND = /^\s*(?:bug|feature|task|epic|chore|fix)\s*·\s*/i;
/** How many names with a colon or in brackets may stand in front of a title. */
const FRONTS = 2;
/** What stands before the name in a label that names a part, such as area:reports. */
const LABELLED = /^(?:area|part|component|scope|feature|module|screen|page|app|platform|package|pkg)\s*[:/=]\s*/i;
/** Both ways in which a name is found in a text that is made plain: split at its capitals and not. */
const forms = (name: string): string[] => [...new Set([plain(name), plain(name, false)])];
/** A text to look for names in, both ways. */
const both = (text: string): string => forms(text).join("|");
const ADDRESS = /(?<![\w.])\/[\w:/?=&.-]*/g;
/** What is written as a path or as the name of a file. */
const PATHS = /[\w@.-]*\/[\w@./-]*|\b[\w-]+\.[a-z]{2,4}\b/gi;
/** A heading. In the form that an issue is written in, those are the same in all of them. */
const HEADING = /^\s*(?:#|\*\*.*\*\*:?\s*$|[\w ]{2,30}:\s*$).*$/gm;
/** How often a whole text has to say the words of a part for it to be about that. Once says nothing: "open the app" is in every other issue. */
const OFTEN = 2;

/** What the work on an item changed counts for more than what its text only names: of the files written out in a real tracker's finished items, fewer than half were changed. */
const CHANGED = 3;
/** How many other parts are named beside the one an item is in. */
const ALSO = 6;

export class Places {
  readonly layout: Layout;
  /** Every part, by its name with the part it is in, in the order they are given. */
  readonly all: readonly string[];
  /** Those with no smaller part in them, so that nothing more can be said of where an item is. */
  private readonly ends: ReadonlySet<string>;
  private readonly names = new Map<string, string>();
  /** The longest first, since that is the one meant: /reports/monthly is not /reports. */
  private readonly routes: readonly (readonly [route: string, at: string])[];
  private readonly paths: readonly (readonly [path: string, at: string])[];
  private readonly words: readonly (readonly [words: string, at: string])[];
  private readonly files = new Map<string, string | null>();
  private readonly main: ReadonlyMap<string, readonly string[]> | null;
  /** Where nobody named the parts: what these, their folders and their files are called. */
  private readonly things: ReadonlyMap<string, string | null>;

  /** `files` are those on main, so that a bare name such as reports.ts is known for the one it means. */
  constructor(layout: Layout, files: readonly string[] = []) {
    this.layout = layout;
    const spots = layout.parts.flatMap((p) => [{ at: p.name, spot: p as Spot }, ...(p.parts ?? []).map((spot) => ({ at: `${p.name}/${spot.name}`, spot }))]);
    this.all = spots.map((s) => s.at), this.ends = new Set(this.all.filter((at) => at.includes("/") || !layout.parts.find((p) => p.name === at)!.parts?.length));
    // What a part is said to go by counts first, then the names of the whole parts, and then those of the smaller ones, where just one has it.
    const all = [...spots.flatMap(({ at, spot }) => (spot.names ?? []).map((n) => [n, at] as const)), ...layout.parts.map((p) => [p.name, p.name] as const), ...[...Map.groupBy(spots.filter((s) => s.at.includes("/")), (s) => plain(s.spot.name)).values()].flatMap((same) => (same.length === 1 ? [[same[0].spot.name, same[0].at] as const] : []))];
    for (const [name, at] of all) for (const n of forms(name)) if (!this.names.has(n)) this.names.set(n, at);
    const longest = (of: (s: Spot) => readonly string[]): (readonly [string, string])[] => spots.flatMap(({ at, spot }) => of(spot).map((x) => [x, at] as const)).sort((a, b) => b[0].length - a[0].length);
    this.routes = longest((s) => s.routes ?? []), this.paths = longest((s) => s.paths ?? []), this.words = longest((s) => [...new Set([s.name, ...(s.words ?? [])].flatMap(forms).map((w) => w.trimEnd()))].filter((w) => w !== ""));
    this.main = byName(files);
    this.things = layout.folders ? things(files, this.all, (f) => this.ofFile(f)) : new Map();
  }

  private ofPath(path: string): string | null {
    const from = `/${path}`;
    return this.paths.find(([p]) => (p.startsWith("/") ? from.startsWith(p) : from.includes(`/${p}`)))?.[1] ?? null;
  }

  /** The part a file belongs to: the one with the longest beginning of its path. Where that is a whole part, or none, the words of the path say which smaller one. */
  ofFile(file: string): string | null {
    let at = this.files.get(file);
    if (at === undefined) {
      const by = this.ofPath(file);
      this.files.set(file, (at = by?.includes("/") ? by : this.layout.folders ? by : this.inWords(both(file.replace(/\.\w+$/, "")), by) ?? by));
    }
    return at;
  }

  /** The part whose page an address is. "/" is the first page alone, and not all of them. */
  private ofRoute(route: string): string | null {
    return this.routes.find(([r]) => route === r || (r !== "/" && route.startsWith(r) && (r.endsWith("/") || /[/?#]/.test(route[r.length]))))?.[1] ?? null;
  }

  /** The part with the longest of its words in a text, of those inside `top` when that is given. A word that several parts go by is the one whose whole part is named
      as well, or what all of them are in. And where a whole part is named, so may a smaller one of it be. */
  private inWords(text: string, top: string | null): string | null {
    const found = this.words.filter(([w, at]) => (top === null || (topOf(at) === top && at !== top)) && (text.includes(`${w} `) || text.includes(`${w}s `)));
    if (found.length === 0) return null;
    const word = found[0][0], same = [...new Set(found.filter(([w]) => w === word).map(([, at]) => at))], wholes = [...new Set(same.map(topOf))], clear = same.filter((at) => found.some(([w, h]) => h === topOf(at) && w !== word));
    const at = same.length === 1 ? same[0] : same.find((a) => !a.includes("/")) ?? (clear.length === 1 ? clear[0] : wholes.length === 1 && top === null ? wholes[0] : null);
    return at === null || at.includes("/") ? at : found.find(([, a]) => a.startsWith(`${at}/`))?.[1] ?? at;
  }

  /** The part of the first thing that a title names, of those inside `top` when that is given. What comes first is what a title is about, also when that is in no one part. */
  private inThings(title: string, top: string | null): string | null {
    const all = forms(title).map((t) => t.trim().split(" "));
    for (let from = 0; from < all[0].length; from++) for (const words of all) for (let n = LONGEST; n > 0; n--) {
      const at = this.things.get(single(words.slice(from, from + n).join(" ")));
      if (at !== undefined && (top === null || (at !== null && topOf(at) === top && at !== top))) return at !== null && top === null && !this.ends.has(at) ? this.inThings(title, at) ?? at : at;
    }
    return null;
  }

  /** The part that goes by this name, or whose folder it is. */
  private named(name: string): string | undefined {
    return this.names.get(plain(name)) ?? this.names.get(plain(name, false)) ?? (/^[\w.-]+(?:\/[\w.-]+)+$/.test(name) ? this.ofPath(`${name}/`) ?? undefined : undefined);
  }

  /** The part that a title names, and what is left of the title without it. What stands in front may be the kind of work, as in "[Bug]: Shop: …", and then it is what comes next. */
  private said(title: string): Readonly<{ at: string | undefined; rest: string }> {
    for (let rest = title, n = 0; n < FRONTS; n++) {
      const found = TITLED.exec(rest);
      if (!found) break;
      const at = this.named((found[1] ?? found[2] ?? found[3]).trim());
      rest = rest.slice(found[0].length).trim();
      if (at !== undefined) return { at, rest };
    }
    return { at: undefined, rest: title };
  }

  /** What a title says without its kind and the part it names, for a list that stands under that part. */
  bare(title: string): string {
    return this.said(title).rest.replace(KIND, "").replace(/^./, (c) => c.toUpperCase()) || title;
  }

  /** What a text says of where it is, before the files on main are known: the files it writes out, without those it lists as only read, and the pages. Where no line is known to
      name the page, any address in it that is one of a part's counts. */
  written(text: string): Wrote {
    const { leaves, routes } = this.layout;
    let out = false;
    const own = leaves && text.includes(leaves) ? text.split("\n").filter((l) => !(out = l.startsWith(leaves) || (out && l.trim() !== ""))).join("\n") : text;
    const pages = routes ? text.split("\n").filter((l) => l.startsWith(routes)).flatMap((l) => l.match(ADDRESS) ?? []) : this.routes.length > 0 ? text.replace(/https?:\/\/[^/\s]+/g, " ").match(ADDRESS) ?? [] : [], ends = pages.map((r) => r.replace(/[.:]+$/, ""));
    return { files: filesIn(own), pages: routes ? ends : ends.filter((r) => this.ofRoute(r) !== null) };
  }

  /** The same with the files that are meant on main. */
  known({ files, pages }: Wrote): Said {
    return { files: onMain(files, this.main), pages };
  }

  read(text: string): Said {
    return this.known(this.written(text));
  }

  /** The parts these files are in, that with the most of them first. What is in one whole part counts together, so one file elsewhere is not put before three that lie in several
      of its smaller ones. */
  ofFiles(files: readonly string[], changed: readonly string[] = []): string[] {
    const votes = new Map<string, number>(), all = [...changed.map((f) => [f, CHANGED] as const), ...files.map((f) => [f, 1] as const)], code = all.filter(([f]) => isCode(f));
    for (const [f, n] of code.length > 0 ? code : all) { const at = this.ofFile(f); if (at !== null) for (const a of new Set([at, topOf(at)])) votes.set(a, (votes.get(a) ?? 0) + n); }
    const found = new Set((code.length > 0 ? code : all).map(([f]) => this.ofFile(f)).filter((at) => at !== null)), whole = (at: string): number => votes.get(topOf(at))!, order = [...votes.keys()];
    return [...found].sort((a, b) => whole(b) - whole(a) || order.indexOf(topOf(a)) - order.indexOf(topOf(b)) || Number(b.includes("/")) - Number(a.includes("/")) || votes.get(b)! - votes.get(a)!);
  }

  /** The part whose words a whole text says most often, for one that says nowhere else what it is about. Two that are said as often say nothing, and neither do
      its headings, or the files it names, which were asked before. The names of folders are too common for this. */
  private inText(text: string, top: string | null): string | null {
    if (this.layout.folders) return null;
    const own = text.replace(HEADING, " ").replace(PATHS, " "), said = forms(own), often = new Map<string, number>();
    for (const [w, at] of this.words) if (top === null || topOf(at) === top) { const n = Math.max(...said.map((s) => s.split(`${w} `).length + s.split(`${w}s `).length - 2)); if (n > 0) often.set(at, (often.get(at) ?? 0) + n); }
    const [first, second] = [...often].sort((a, b) => b[1] - a[1]);
    return first && first[1] >= OFTEN && first[1] > (second?.[1] ?? 0) ? first[0] : null;
  }

  /** The part whose page is named. In a line of its own the first is meant. Anywhere in a text only what all of them agree on is, since "log in at /login and go to /orders" names two. */
  private ofPages(title: string, pages: readonly string[], within: (at: string | null) => boolean): string | null {
    const parts = (all: readonly string[]): string[] => [...new Set(all.map((r) => this.ofRoute(r)).filter((at): at is string => within(at)))], first = this.layout.routes ? [] : parts(this.read(title).pages), all = first.length > 0 ? first : parts(pages);
    return this.layout.routes || all.length === 1 ? all[0] ?? null : null;
  }

  /** Where an item is. Its title or a label says in which part, and then the page it is on, the files it is about and its words say where in that part. Without the
      first, any of the others says both. `up` is where the epic it is in is. */
  of({ title, text, said, labels = [], changed = [] }: Item, up: string | null = null): Placed {
    const { at: byTitle, rest } = this.said(title), byLabel = byTitle ?? labels.map((l) => this.named(l.replace(LABELLED, "").trim())).find((at) => at !== undefined);
    const named = byLabel ?? null, by: Sign = byTitle ? "title" : "label";
    let top = named === null ? null : topOf(named);
    const within = (at: string | null | undefined): boolean => Boolean(at) && (top === null || topOf(at!) === top);
    const files = this.ofFiles(said.files, changed), also = (at: string | null): string[] => files.filter((f) => f !== at && !(at !== null && f === topOf(at))).slice(0, ALSO);
    if (named !== null && this.ends.has(named)) return { at: named, by, also: also(named) };
    const signs: Readonly<Partial<Record<Sign, () => string | null | undefined>>> = {
      route: () => this.ofPages(title, said.pages, within),
      words: () => (this.layout.folders ? this.inThings(rest, top) : this.inWords(both(rest), top)),
      files: () => files.find(within),
      epic: () => (within(up) ? up : null),
      text: () => this.inText(text, top),
    };
    let whole: Readonly<{ at: string; by: Sign }> | null = named === null ? null : { at: named, by };
    for (const sign of ORDER) {
      const at = signs[sign]!();
      if (at && this.ends.has(at)) return { at, by: sign, also: also(at) };
      // What comes after it only says where in that part.
      if (at) (whole ??= { at, by: sign }), (top = topOf(at));
    }
    // Where a part has no smaller one for it, the whole part is where it is.
    return { at: whole?.at ?? null, by: whole?.by ?? null, also: also(whole?.at ?? null) };
  }
}

/** Which sign of an item is asked first. In the finished items of a real tracker the files that one names were mostly in a part that its work changed,
    and the words of its title less often. Where the two said otherwise the files were right far more often. */
const ORDER: readonly Sign[] = ["route", "files", "words", "epic", "text"];
