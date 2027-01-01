// How alike pieces of tracked work are, worked out from their words and the files they name, with no model asked. What they
// mean, in whatever words, is measured in meaning.ts, and gather.ts puts the two side by side. Every item is weighed against
// all others, so a word that few of them hold counts for much and one that all of them hold for nothing. No two are left out,
// however long the list is: ten thousand of them take a few seconds the first time, a little at a time, and later only what
// changed is read. What follows from how alike two are is in same.ts.
import { pathsIn } from "./plan.ts";

/** One piece of work. `apart` groups those that were split on purpose, such as the parts of one epic: they are alike and still not the same. */
export type Thing = Readonly<{ id: string; title: string; text: string; parent?: string | null }>;
/** Two of them side by side: how alike in words from 0 to 1, the files both touch, the functions both name, and the words that count most in it. `close` is how near they are in
    meaning, where that is known, and `meant` says that they are named for that, since their words alone would not do. */
export type Match = Readonly<{ id: string; score: number; files: readonly string[]; calls: readonly string[]; words: readonly string[]; close?: number; meant?: true }>;

/** From NEAR on two items are worth doing together. Set on a real tracker: most such pairs whose commits are known changed a file in common, and
    hardly any of all pairs did. */
export const NEAR = 0.25;
/** Two that name the same file mostly changed one in common, whatever their words, so that counts too, unless the words have nothing in common. */
export const FILED = 0.05;
/** What the title counts for beside the rest, and how often its words count within the whole. */
const TITLE = 0.35, TWICE = 3;
/** In how many items a line has to stand to be a form's own and say nothing about any of them. One of more words than BRIEF may as well be a description
    that was copied, so it takes more of them, unless they are parts of one epic, which repeat what the epic says. */
const FORM = 3, COPIED = 6, BRIEF = 8;
/** A file that more items name than this says nothing about two of them, such as the page all routes are in. */
const HUB = 12;
/** Without this many words an item says too little to be told from others by more than its title. */
const FEW = 4;

const STOP = new Set("a an and are as at be been but by can did do does for from had has have if in into is it its no not of on one only or so than that the their then there these they this to too was were when where which while who will with would you your each every still also after before over out up".split(" "));
/** A word without its ending, so that page and pages, or run and running, are one. */
const stem = (w: string): string => (w.length < 4 ? w : w.replace(/ies?$/, "y").replace(/(?<=[a-z]{3})(?:ing|ed|es|s|e)$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1"));
/** Days, ids and commits, which make two items look different or alike for no reason. */
const bare = (text: string): string => text.replace(/\b20\d\d-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d)?Z?)?/g, " ").replace(/\bbd-[a-z0-9.]+/g, " ").replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g, " ");

/** The words of a text as they are compared, small, without endings, and a name such as readPages or read_pages also in its parts, each with how it was written. */
function* spoken(text: string): Generator<readonly [word: string, written: string]> {
  for (const [w] of bare(text).matchAll(/[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*/gu)) {
    const parts = w.split(/[-._]|(?<=[\p{Ll}\p{N}])(?=\p{Lu})/u).filter(Boolean);
    if (parts.length > 1) yield [w.toLowerCase(), w];
    for (const p of parts.map((x) => x.toLowerCase())) if (p.length > 1 && !STOP.has(p) && !/^\d+$/.test(p)) yield [stem(p), p];
  }
}
export const wordsOf = (text: string): string[] => [...spoken(text)].map(([w]) => w);

const lines = (text: string): string[] => text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
const shape = (line: string): string => line.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ");

/** Words that ask for nothing else, whether they are there or not. */
const IDLE = new Set("a an the and is are was were be been it its their your our of for with to at that this these those each every".split(" "));
/** All that a line says, with its numbers, its signs and its small words, in its order. */
const whole = (line: string): string => (line.toLowerCase().match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_.,;:!?'"“”‘’`()]/gu) ?? []).filter((w) => !IDLE.has(w)).map(stem).join(" ");
const wholes = new WeakMap<Thing, Readonly<{ title: string; said: ReadonlySet<string> }>>();
const allOf = (t: Thing): Readonly<{ title: string; said: ReadonlySet<string> }> => { let w = wholes.get(t); if (!w) wholes.set(t, (w = { title: whole(t.title), said: new Set(lines(t.text).map(whole)) })); return w; };
/** Whether one is a copy of the other: their titles say the same, and every line of one stands in the other. How alike two are leaves out numbers, days and small
    words, so batch 1 and batch 2, before and after, or sign in and sign out come out as near as copies do, and are none. */
export function copies(a: Thing, b: Thing): boolean {
  const [x, y] = [allOf(a), allOf(b)];
  return x.title === y.title && (x.said.isSubsetOf(y.said) || y.said.isSubsetOf(x.said));
}

/** What in a text looks like a path, and what looks like a file's name. */
type Written = Readonly<{ paths: readonly string[]; names: readonly string[] }>;
export const filesIn = (text: string): Written => ({ paths: [...new Set(pathsIn(text))], names: [...new Set([...text.matchAll(/(?<![\w./@-])[\w-]+(?:\.[\w-]+)*\.\w{1,5}\b/g)].map(([name]) => name))] });
/** The files on main by their names, or null when they are not known. */
export const byName = (files: readonly string[] | undefined): ReadonlyMap<string, readonly string[]> | null => (files?.length ? Map.groupBy(files, (f) => f.split("/").at(-1)!) : null);
/** The files that are written out in a text. A name alone counts when main has just one such file. */
export function onMain({ paths, names }: Written, known: ReturnType<typeof byName>): readonly string[] {
  if (known === null) return paths;
  return [...new Set([...paths.map((p) => { const at = known.get(p.split("/").at(-1)!)?.filter((f) => f === p || f.endsWith(`/${p}`)); return at?.length === 1 ? at[0] : p; }), ...names.flatMap((name) => { const at = known.get(name); return at?.length === 1 ? at : []; })])];
}

/** What one text holds, whatever else is in the list: its title's words, its lines with their shapes and words, and what looks like a path, a file's name or the name of a function. Words and shapes stand as numbers. */
type Parts = Written & { readonly title: readonly number[]; readonly lines: readonly Readonly<{ said: string; shape: number; words: readonly number[] }>[]; readonly calls: readonly string[]; own?: readonly [without: string, text: string] };
/** Takes texts apart, each once. That is most of the work, so whoever makes a new list when a few items have changed hands over the reader of the last one, and the items that have not changed. */
export class Reader {
  /** Each word's number, how it was first written, to show it by, and how many words each shape of a line has. */
  readonly words = new Map<string, number>();
  readonly written: string[] = [];
  readonly long: number[] = [];
  private readonly shapes = new Map<string, number>();
  private readonly had = new WeakMap<Thing, Parts>();

  /** The words of a text by their numbers. */
  said(text: string): number[] {
    return [...spoken(text)].map(([w, as]) => { let n = this.words.get(w); if (n === undefined) this.words.set(w, (n = this.words.size)), this.written.push(as); return n; });
  }

  of(t: Thing): Parts {
    const before = this.had.get(t);
    if (before) return before;
    const all = `${t.title}\n${t.text}`, shaped = (l: string): number => { const s = shape(l); let n = this.shapes.get(s); if (n === undefined) this.shapes.set(s, (n = this.shapes.size)), this.long.push(s.split(" ").length); return n; };
    const parts: Parts = { title: this.said(t.title), lines: lines(t.text).map((said) => ({ said, shape: shaped(said), words: this.said(said) })), ...filesIn(all), calls: callsIn(all) };
    this.had.set(t, parts);
    return parts;
  }
}

/** Names in a text that may be of a function: with a capital or a low line inside, a bracket behind them, or in backticks. A plain word is a word. */
const callsIn = (text: string): string[] => [...new Set([...text.matchAll(/(`?)(?<![\w$/-])([A-Za-z_$][\w$]{3,})(\(\)`|\(|`)?/g)].filter(([, open, name, end]) => end?.startsWith("(") || (open && end) || /[a-z0-9][A-Z]|[A-Za-z0-9]_[A-Za-z0-9]/.test(name)).map((m) => m[2]))];

/** What is known of the code itself: every file on main, so that a bare name such as reports.ts is known for the one it means, the one file that each function
    is defined in, and the files that the work on an item is to change or has changed. */
export type Code = Readonly<{ files?: readonly string[]; defines?: ReadonlyMap<string, string>; touched?: ReadonlyMap<string, readonly string[]> }>;
/** Where an item is at work: by a file, or by a function and the file it is in. */
type Place = readonly [key: string, file: string];

/** How much each word counts in a text, with the words in the order of their numbers, so that two texts are compared in one walk. */
type Vector = Readonly<{ of: Int32Array; x: Float64Array }>;
/** What the words of an item count for, in their order: of the whole and of the title. */
export type Weights = readonly [whole: Float64Array, title: Float64Array];
/** Which items hold each word, by their place in the list, and what it counts for there: those of word w stand from start[w] on. */
type Posts = Readonly<{ start: Int32Array; holds: Int32Array; counts: Float64Array }>;
const NONE: Posts = { start: new Int32Array(1), holds: new Int32Array(0), counts: new Float64Array(0) };
/** Up to which share of what is asked for the common words may be left for later. */
const SPARE = 0.6;
/** How long a list is worked on before anything else gets its turn. */
const TURN_MS = 12;
/** Does work that can stop between any two steps, a little at a time, so that a long list holds nothing else up. */
export async function inTurns<T>(work: Iterator<unknown, T>, turn = TURN_MS): Promise<T> {
  for (let since = performance.now(); ;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - since > turn) await new Promise((go) => setImmediate(go)), (since = performance.now());
  }
}

export class Alike {
  /** The items it was made of, by their ids. */
  readonly things: ReadonlyMap<string, Thing>;
  readonly ids: readonly string[];
  private readonly list: readonly Thing[];
  private readonly reader: Reader;
  private readonly place = new Map<string, number>();
  private readonly known: ReadonlyMap<string, readonly string[]> | null;
  private readonly forms = new Set<number>();
  /** In how many items each word stands, by its number. One that came later stands in none. */
  private held = new Int32Array(0);
  private readonly full: Vector[] = [];
  private readonly titles: Vector[] = [];
  private readonly code: Code;
  private readonly places: (readonly Place[])[] = [];
  /** Which items hold each word, so that only those with something in common are compared, and the same for the words of the titles alone. */
  private words: Posts = NONE;
  private named: Posts = NONE;
  /** Room to add up in, taken once: how alike each item is in its title, and in what of it is added up so far. */
  private room = { title: new Float64Array(0), whole: new Float64Array(0) };
  private readonly naming = new Map<string, number[]>();
  /** The places that so many are in that it says nothing. */
  private readonly hubs = new Set<string>();

  constructor(things: readonly Thing[], code: Code = {}, reader = new Reader(), later = false) {
    this.things = new Map(things.map((t) => [t.id, t]));
    this.list = [...this.things.values()], this.ids = [...this.things.keys()];
    this.list.forEach((t, at) => this.place.set(t.id, at));
    this.reader = reader;
    this.code = code;
    this.known = byName(code.files);
    if (!later) for (const _ of this.weigh());
  }

  /** The same, made a little at a time. */
  static async of(things: readonly Thing[], code: Code, reader: Reader, turn?: number): Promise<Alike> {
    const all = new Alike(things, code, reader, true);
    await inTurns(all.weigh(), turn);
    return all;
  }

  private *weigh(): Generator<void, void> {
    const { list, reader } = this, all: Parts[] = [];
    for (const t of list) all.push(reader.of(t)), yield;
    const times = new Int32Array(reader.long.length), last = new Int32Array(reader.long.length).fill(-1), copied = new Map<number, Set<string>>();
    all.forEach((p, at) => p.lines.forEach(({ shape: s }) => { if (last[s] !== at) (last[s] = at), times[s]++; }));
    times.forEach((n, s) => { if (n >= COPIED || (n >= FORM && reader.long[s] <= BRIEF)) this.forms.add(s); else if (n >= FORM) copied.set(s, new Set()); });
    if (copied.size > 0) all.forEach((p, at) => p.lines.forEach(({ shape: s }) => copied.get(s)?.add(list[at].parent ?? list[at].id)));
    for (const [s, from] of copied) if (from.size <= times[s] - FORM + 1) this.forms.add(s);
    yield;
    const counted: Vector[] = [], held = (this.held = new Int32Array(reader.words.size));
    for (const p of all) {
      const c = this.counted(p);
      counted.push(c), c.of.forEach((w) => held[w]++), yield;
    }
    for (const [at, p] of all.entries()) {
      const places = this.placesOf(p, list[at].id);
      this.full.push(this.weighed(counted[at])), this.titles.push(this.weighed(tally(p.title))), this.places.push(places), places.forEach(([key]) => push(this.naming, key, at));
      yield;
    }
    for (const [key, at] of this.naming) if (at.length > HUB) this.hubs.add(key);
    (this.words = yield* posts(this.full, held.length)), (this.named = yield* posts(this.titles, held.length));
    this.room = { title: new Float64Array(list.length), whole: new Float64Array(list.length) };
  }

  /** An item in its own words: without the lines that a form puts there, which would make all that came by one form mean the same, and without days and ids. */
  own(t: Thing): string {
    const p = this.reader.of(t), out = p.lines.flatMap((l, i) => (this.forms.has(l.shape) ? [i] : [])).join();
    if (p.own?.[0] !== out) p.own = [out, bare(`${t.title}\n${p.lines.filter((l) => !this.forms.has(l.shape)).map((l) => l.said).join("\n")}`).trim()];
    return p.own[1];
  }

  /** How often each word stands in an item. */
  private counted(p: Parts): Vector {
    return tally(p.lines.flatMap((l) => (this.forms.has(l.shape) ? [] : l.words)), p.title);
  }

  /** What each of them counts for, given how many items hold it. The whole has the length 1. */
  private weighed({ of, x }: Vector): Vector {
    const all = x.map((n, i) => (1 + Math.log(n)) * Math.log(1 + this.list.length / (this.held[of[i]] || 1))), long = Math.sqrt(all.reduce((sum, v) => sum + v * v, 0)) || 1;
    return { of, x: all.map((v) => v / long) };
  }

  /** Tells of each item that is the same in both lists whether all that finds others for it is the same too. Others can change that: the third item with a line makes it
      one of a form's, which counts for none of them, and one more in the same file can be one too many for it to say anything. Both lists have to come from one reader. */
  readAs(other: Alike): (id: string) => boolean {
    const turned = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>): Set<T> => a.symmetricDifference(b), forms = turned(this.forms, other.forms), hubs = turned(this.hubs, other.hubs), code = this.code === other.code;
    return (id) => {
      const at = this.place.get(id)!, here = this.places[at];
      if (forms.size > 0 && this.reader.of(this.list[at]).lines.some((l) => forms.has(l.shape))) return false;
      if (hubs.size > 0 && here.some(([key]) => hubs.has(key))) return false;
      const there = code ? here : other.places[other.place.get(id)!];
      return here.length === there.length && here.every(([key, file], i) => key === there[i][0] && file === there[i][1]);
    };
  }

  /** What each word of an item counts for now, in the whole and in the title. */
  weights(id: string): Weights {
    const at = this.place.get(id)!;
    return [this.full[at].x, this.titles[at].x];
  }
  /** By how much at the most the items that come and go have changed how alike this one is to any other, since it had these weights. It has to hold the same words still. */
  drift(id: string, [whole, title]: Weights): number {
    const now = this.weights(id), far = (a: Float64Array, b: Float64Array): number => { let sum = 0; for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2; return Math.sqrt(sum); };
    return (1 - TITLE) * far(now[0], whole) + TITLE * far(now[1], title);
  }

  /** Where an item stands in the list, or null for something new. */
  private at(t: Thing): number | null {
    return this.things.get(t.id) === t ? this.place.get(t.id)! : null;
  }

  private vectors(t: Thing): readonly [whole: Vector, title: Vector] {
    const at = this.at(t), p = at === null ? this.reader.of(t) : null;
    return p ? [this.weighed(this.counted(p)), this.weighed(tally(p.title))] : [this.full[at!], this.titles[at!]];
  }

  /** The files an item is likely to change: those it writes out, and those that the work on it is to change or has changed. One that only a function led to is
      none of them: the finished items of a real tracker changed about half as many of such files as of those written out. */
  filesOf(t: Thing): readonly string[] {
    return [...new Set(this.where(t).flatMap(([key, file]) => (key === file || key === `work ${file}` ? [file] : [])))];
  }

  private where(t: Thing): readonly Place[] {
    const at = this.at(t);
    return at === null ? this.placesOf(this.reader.of(t), t.id) : this.places[at];
  }

  /** Each file by how the item comes to it: written out, by the work on it, by a function, and by any of them. So two are in one place when both come to it in the
      same way or in different ones, and a file that many tasks change still says something of two items that both write it out. */
  private placesOf(p: Parts, id: string): readonly Place[] {
    const files = onMain(p, this.known), work = this.code.touched?.get(id) ?? [], calls = p.calls.flatMap((c): Place[] => { const file = this.code.defines?.get(c); return file ? [[`${c}()`, file]] : []; });
    return [...files.map((f): Place => [f, f]), ...work.map((f): Place => [`work ${f}`, f]), ...calls, ...[...new Set([...files, ...work, ...calls.map(([, f]) => f)])].map((f): Place => [`any ${f}`, f])];
  }

  /** Those of its places that few enough others are in to say something. */
  private telling(t: Thing): readonly Place[] {
    return this.where(t).filter(([key]) => !this.hubs.has(key));
  }

  /** What is worth a look beside this one, which may be one of them or something new, the closest first. With `first`, only so many from the front of the list are looked at.
      The words that few items hold are added up for all of them. What the common ones can still add has a limit, since every text has the length 1, so only the few that could
      come to enough with it are gone through word by word. That leaves none out, and in a list of ten thousand it saves most of the work. */
  like(t: Thing, least = NEAR, first = this.list.length): Match[] {
    const here = this.at(t), [mine, title] = this.vectors(t), { words, named } = this, both = new Map<number, Place[]>(), found: Match[] = [];
    const titles = this.room.title.fill(0, 0, first), sums = this.room.whole.fill(0, 0, first);
    const add = (into: Float64Array, { start, holds, counts }: Posts, w: number, x: number): void => { for (let n = start[w], end = start[w + 1]; n < end && holds[n] < first; n++) into[holds[n]] += x * counts[n]; };
    title.of.forEach((w, i) => add(titles, named, w, title.x[i]));
    // The rarest first, until what is left is too little to matter for one that has nothing else in common.
    const rare = Array.from(mine.of, (w, i) => [this.held[w] ?? 0, i] as const).sort((a, b) => a[0] - b[0]);
    let left = mine.x.reduce((sum, x) => sum + x * x, 0), rest = Math.sqrt(left);
    for (const [, i] of rare) {
      if ((1 - TITLE) * rest < least * SPARE) break;
      add(sums, words, mine.of[i], mine.x[i]), (left -= mine.x[i] ** 2), (rest = Math.sqrt(Math.max(0, left)));
    }
    for (const place of this.telling(t)) for (const at of this.naming.get(place[0]) ?? []) if (at !== here) push(both, at, place);
    for (let at = 0; at < first; at++) {
      const shared = both.size === 0 ? undefined : both.get(at), from = shared ? Math.min(least, FILED) : least;
      if (at === here || (1 - TITLE) * (sums[at] + rest) + TITLE * titles[at] < from - 1e-9 || this.list[at].id === t.id) continue;
      const score = (1 - TITLE) * dot(mine, this.full[at]) + TITLE * dot(title, this.titles[at]);
      if (score >= from) found.push({ id: this.list[at].id, score, ...split(shared ?? []), words: this.shared(mine, this.full[at]) });
    }
    return found.sort((a, b) => b.score - a.score);
  }

  /** One of them beside this one, however little they have in common. */
  beside(t: Thing, id: string): Match {
    const at = this.place.get(id)!, theirs = new Set(this.places[at].map(([key]) => key));
    return { id, score: this.between(t, this.list[at]), ...split(theirs.size === 0 ? [] : this.telling(t).filter(([key]) => theirs.has(key))), words: this.shared(this.vectors(t)[0], this.full[at]) };
  }

  /** The words both have, those that count most first. */
  private shared(mine: Vector, other: Vector): string[] {
    const both: [word: number, x: number][] = [];
    walk(mine, other, (w, x) => both.push([w, x]));
    return this.shown(both.sort((a, b) => b[1] - a[1]).map(([w]) => w));
  }

  /** The first few words, as they were written, without the parts of a name that is there whole. */
  private shown(words: readonly number[]): string[] {
    const out: string[] = [];
    for (const w of words) {
      const as = this.reader.written[w], low = as.toLowerCase();
      if (out.length === FEW) break;
      if (!out.some((o) => o.toLowerCase().includes(low))) out.push(as);
    }
    return out;
  }

  /** How alike any two are, weighed by the words of all the items here. */
  between(a: Thing, b: Thing): number {
    const [x, xt] = this.vectors(a), [y, yt] = this.vectors(b);
    return (1 - TITLE) * dot(x, y) + TITLE * dot(xt, yt);
  }
}

const push = <K, T>(into: Map<K, T[]>, key: K, one: T): void => { const at = into.get(key); if (at) at.push(one); else into.set(key, [one]); };
/** The places two share, as files and as functions. */
const split = (shared: readonly Place[]): Pick<Match, "files" | "calls"> => ({ files: [...new Set(shared.map(([, file]) => file))], calls: shared.flatMap(([key, file]) => (key.endsWith("()") ? [`${key} in ${file}`] : [])) });
/** How often each word is there. Those of the title count more. */
function tally(words: readonly number[], title: readonly number[] = []): Vector {
  const all = new Map<number, number>();
  for (const w of title) all.set(w, (all.get(w) ?? 0) + TWICE);
  for (const w of words) all.set(w, (all.get(w) ?? 0) + 1);
  const of = Int32Array.from(all.keys()).sort();
  return { of, x: Float64Array.from(of, (w) => all.get(w)!) };
}
/** The items that hold each word, for so many words, from what each item holds. */
function* posts(of: readonly Vector[], words: number): Generator<void, Posts> {
  const start = new Int32Array(words + 1);
  for (const v of of) for (const w of v.of) start[w + 1]++;
  for (let w = 0; w < words; w++) start[w + 1] += start[w];
  yield;
  const next = start.slice(), holds = new Int32Array(start[words]), counts = new Float64Array(start[words]);
  for (const [at, v] of of.entries()) v.of.forEach((w, i) => ((holds[next[w]] = at), (counts[next[w]++] = v.x[i]))), yield;
  return { start, holds, counts };
}
/** Calls it for each word that both have, with what it counts for in both together. */
function walk(a: Vector, b: Vector, each: (word: number, x: number) => void): void {
  for (let i = 0, j = 0; i < a.of.length && j < b.of.length;) {
    const d = a.of[i] - b.of[j];
    if (d === 0) each(a.of[i], a.x[i++] * b.x[j++]);
    else if (d < 0) i++; else j++;
  }
}
const dot = (a: Vector, b: Vector): number => { let sum = 0; walk(a, b, (_, x) => (sum += x)); return sum; };
/** Whether b is a part of a. A part's id begins with that of what it is in, also where the link was lost. */
export const within = (a: Thing, b: Thing): boolean => b.parent === a.id || b.id.startsWith(`${a.id}.`);
