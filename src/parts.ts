// What one item of the tracker asks for, point by point, so that two that only partly ask for the same can become one: what
// both ask for stands there once, and the owner picks what else comes along. Most items are a single paragraph, so a point is a
// line of a list where there is a list, and else a sentence. Each point knows where it stands in the text, so that one can be
// taken out and every other word stays as it was written. What came into an item and what was left out of it is written on it
// in plain words, as comments, and read from there again (asksOf), so that whoever opens it in the tracker sees the same as
// Hamlet does.
import { createHash } from "node:crypto";

/** One thing that an item asks for, and the headings and announcing lines that it stands under, such as "Out of scope: Payments". `came` when another item brought it. */
export type Ask = Readonly<{ text: string; under: string; came?: true }>;
/** The same with where it stands in the text. `over` are the places of those headings and lines. */
export type Part = Ask & Readonly<{ from: number; to: number; over: readonly Place[] }>;
type Place = Readonly<{ from: number; to: number }>;
/** A comment as a tracker gives it. */
type Said = Readonly<{ text: string }>;

const HEADING = /^\s{0,3}(#{1,6})\s+(?=\S)/, BOLD = /^\s*(?:\*\*|__|\*|_)(?=\S)[^*_]+(?:\*\*|__|\*|_):?\s*$/;
/** A line under another that makes a heading of it, or that only parts what stands over it from what stands under it. */
const UNDERLINE = /^\s{0,3}(?:(=)=+|--+)\s*$/;
/** Whether a list begins right behind a line, or behind a few empty lines. A short line over a list says what the list is, such as Out of scope, also when it ends with no colon. */
const LISTED = /^[^\S\n]*\n(?:[^\S\n]*\n){0,3}[^\S\n]*(?:[-*+•–]|\(?1[.)]|\(?a[.)])[^\S\n]+\S/;
/** A line that opens a piece of code, and one that can close it. One that holds its own end, such as ```npm test```, opens none. */
const FENCE = /^\s*(`{3,}|~{3,})[^`]*$/, SHUT = /^\s*(`{3,}|~{3,})\s*$/;
/** How a line of a list begins. Whether its box is ticked belongs to its words, since what is done is not asked for any more. */
const MARK = /^(\s*)(?:[-*+•–]|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+(?=\S)/;
/** Points that are numbered inside a paragraph, such as (1) this, (2) that. */
const INLINE = /(?<![\w(])(?:\((\d{1,2})\)|(\d{1,2})\))\s+(?=\S)/g;
/** Where a sentence ends: not behind a letter with a point, such as in e.g. or i.e., nor behind a few words that are written short. */
const END = /(?<![.!?]|\b(?:[A-Za-z]|etc|vs|cf|approx|incl|resp|no|nr|fig|min|max|sec|St|Mr|Ms|Dr))[.!?]+["'”’)\]*_`]*\s+(?=["'“‘(\[*_`]*[\p{Lu}\d/@#])/gu;
/** A sentence that begins so says something of the one before it, and nothing without it. */
const LEANS = /^["'“‘(\[*_`]*(?:this|that|these|those|it|its|they|them|their|he|she|so|but|otherwise|instead|such|because|which|e\.g\.|i\.e\.|for example|for instance|same|here|there)\b(?!-)/i;
/** With fewer words a sentence is no point of its own, and with fewer a heading over nothing asks for nothing, such as "Notes". */
const SHORT = 3, NAMED = 2;
/** What Hamlet itself writes over the part of an item that says when it is done (sources.ts), which asks for nothing where that part begins with a heading of its own. */
export const DONE = "Done when";
/** Whether a line that is set as a heading is one. With a full stop it is a sentence, whatever it is set in, unless it is as short as Out of scope or a list stands right under it (`after`), which it then says something of. */
const names = (line: string, after = ""): boolean => !/[.!?]["'”’*_`]*\s*$/.test(line) || long(line) <= SHORT || LISTED.test(after);
/** How a point begins that was a comment before another item brought it: by whom, and when. */
export const SPOKEN = /^(\S.{0,99}? on \d{4}-\d\d-\d\d): (?=\S)/;
/** The longest line that is taken for a heading over what it announces. A longer one says something itself, so it stays with what it announces as one point. */
const TITLE = 80;

const long = (text: string): number => (text.match(/[\p{L}\p{N}_]+/gu) ?? []).length;
const even = (text: string): string => text.replace(/\r\n?/g, "\n");
/** A heading or an announcing line as it stands before one of its points. */
const title = (line: string): string => bare(line.trim().replace(/^#{1,6}\s+|(?<!\s)\s+#+$/g, "").replace(/^(?:\*\*|__|\*(?=\S)|_)|(?:\*\*|__|\*|_)(?=:?$)|:$/g, "").replace(/:$/, ""));

/** The points of a text, in their order. None stands within another, and every letter is in one of them or in a heading over some. */
export function partsOf(text: string): Part[] {
  const out: Part[] = [], lines = text.split("\n"), shut: Record<string, number> = {};
  lines.forEach((l, i) => { const m = SHUT.exec(l); if (m) shut[m[1][0]] = i; });
  /** What stands over the points to come, from the outermost. 1 to 7 are headings, SAYS is an announcing sentence and LISTS an announcing line of a list, with how deep it stands, by what sign, and how deep the first stands that it announces. */
  type Over = Place & { level: number; name: string; used: boolean; deep: number; sign: string; inner: number | null };
  /** The last point, how deep its line of a list stands, and what stood over it. */
  type Last = { part: Part; list: number | null; over: readonly Over[] };
  const SAYS = 8, LISTS = 9, over: Over[] = [];
  /** What is read now. `list` is how deep a line of a list stands, and null in a paragraph. */
  let block: { from: number; to: number; list: number | null } | null = null;
  /** An announcing sentence that is too long for a heading, until it is known what it announces. `wasList` tells whether the last block was a list. */
  let held: Place | null = null, wasList = false, fence: string | null = null, last: Last | null = null;
  const put = (from: number, to: number, list: number | null = null): void => {
    const said = text.slice(from, to), lead = said.length - said.trimStart().length;
    if (!/[\p{L}\p{N}]/u.test(said)) return;
    const part = { text: said.trim(), from: from + lead, to: from + said.trimEnd().length, under: over.map((o) => o.name).filter(Boolean).join(": "), over: over.map(({ from, to }) => ({ from, to })) };
    out.push(part), (last = { part, list, over: [...over] }), over.forEach((o) => (o.used = true));
  };
  /** Ends headings as long as this says so. One that nothing came under was no heading, and it is a point like any other. */
  const end = (ends: (o: Over) => boolean): void => {
    while (over.length > 0 && ends(over.at(-1)!)) { const o = over.pop()!; if (!o.used && o.name !== DONE && (o.level >= SAYS || long(o.name) >= NAMED)) put(o.from, o.to); }
  };
  const start = (o: Omit<Over, "used" | "inner">): void => void over.push({ ...o, used: false, inner: null });
  const settle = (): void => { if (held) { const { from, to } = held; (held = null), put(from, to); } };
  const close = (): void => {
    if (!block) return;
    const { from, to, list } = block;
    (block = null), (wasList = list !== null);
    if (list !== null) return put(from, to, list);
    const all = sentences(text.slice(from, to));
    for (const [i, [a, b]] of all.entries()) {
      const said = text.slice(from + a, from + b), ends = said.trimEnd();
      // Lines without a full stop can stand before the one that announces.
      const cut = ends.lastIndexOf("\n") + 1, apart = cut > 0 && /^["'“‘(\[*_`]*[\p{Lu}\d]/u.test(ends.slice(cut).trimStart()) ? cut : 0;
      const lists = i === all.length - 1 && apart === cut && ends.length - cut <= TITLE && /\p{L}/u.test(ends.slice(cut)) && !/[.!?,;]["'”’)\]*_`]*$/.test(ends) && LISTED.test(text.slice(from + a + ends.length, from + a + ends.length + 200));
      if (!ends.endsWith(":") && !lists) { put(from + a, from + b); continue; }
      if (apart > 0) put(from + a, from + a + apart);
      const place = { from: from + a + apart, to: from + a + ends.length }, name = title(text.slice(place.from, place.to));
      end((o) => o.level >= SAYS);
      if (name.length <= TITLE) start({ ...place, level: SAYS, name, deep: 0, sign: "" });
      else if (i === all.length - 1) held = place;
      else put(place.from, place.to);
    }
  };
  let at = 0;
  for (const [n, line] of lines.entries()) {
    const from = at, to = at + line.length, inner = line.length - line.trimStart().length, opens = (words: string): string | null => { const m = FENCE.exec(words); return m && (shut[m[1][0]] ?? -1) > n ? m[1] : null; };
    at = to + 1;
    if (fence !== null) {
      const m = SHUT.exec(line);
      block!.to = to;
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      continue;
    }
    const code = opens(line);
    let mark = MARK.exec(line);
    // In the middle of a paragraph a number is most often only a number.
    if (mark && block?.list === null && /^\(?(?:\d|[a-z])/.test(mark[0].trim()) && !/^\(?(?:1|a)[.)]/.test(mark[0].trim())) mark = null;
    if (code !== null) {
      // What is quoted belongs to what stands before it, unless a heading stands between.
      fence = code;
      if (block) block.to = to;
      else if (held) (block = { from: (held as Place).from, to, list: -1 }), (held = null);
      else if (last && over.every((o) => o.used)) { const { part, list, over: above } = last as Last; out.pop(), over.splice(0, over.length, ...above), (last = null), (block = { from: part.from, to, list: list ?? 0 }); }
      else block = { from, to, list: 0 };
    } else if (line.trim() === "") {
      if (block?.list === null) close();
    } else if (block?.list === null && UNDERLINE.test(line) && block.to - block.from <= TITLE && !/\n/.test(text.slice(block.from, block.to)) && names(text.slice(block.from, block.to))) {
      const over = block, level = UNDERLINE.exec(line)![1] ? 1 : 2;
      (block = null), settle(), end((o) => o.level >= level), start({ from: over.from, to, level, name: title(text.slice(over.from, over.to)), deep: 0, sign: "" });
    } else if (HEADING.test(line) || (BOLD.test(line) && names(line, text.slice(to, to + 200)))) {
      close(), settle();
      const level = HEADING.exec(line)?.[1].length ?? 7;
      end((o) => o.level >= level), start({ from, to, level, name: title(line), deep: 0, sign: "" });
    } else if (UNDERLINE.test(line) && (block === null || inner <= Math.max(block.list ?? 0, 0))) {
      const after = block !== null || wasList;
      close(), settle(), (wasList = false);
      if (after) end((o) => o.level >= SAYS && o.used);
    } else if (mark) {
      const deep = mark[1].length, sign = mark[0].trim().replace(/\d+/, "1").replace(/[a-z]/, "a"), rest = line.slice(mark[0].length);
      if (block && block.list !== null && deep > block.list) block.to = to;
      else {
        close();
        if (held) { (block = { from: (held as Place).from, to, list: -1 }), (held = null), (fence = opens(rest)); continue; }
        // The next one beside the line that announced is not among what it announced.
        end((o) => o.level === LISTS && (deep < o.deep || (deep === o.deep && (sign === o.sign || (o.inner ?? deep) > deep))));
        over.forEach((o) => (o.inner ??= deep));
        if (/:\s*$/.test(line) && !/[.!?]\s/.test(rest) && title(rest).length <= TITLE) start({ from, to, level: LISTS, name: title(rest), deep, sign });
        else (block = { from, to, list: deep }), (fence = opens(rest));
      }
    } else if (block && (block.list === null || inner > Math.max(block.list, 0))) block.to = to;
    else {
      const after = block !== null || wasList;
      close(), settle();
      if (after) end((o) => o.level >= SAYS && o.used);
      (block = { from, to, list: null }), (wasList = false);
    }
  }
  close(), settle(), end(() => true);
  return out;
}

/** Where the sentences of a paragraph begin and end, each with those that lean on it. */
function sentences(said: string): (readonly [from: number, to: number])[] {
  const cuts = new Set<number>([0]), numbered = [...said.matchAll(INLINE)], firm = new Set<number>();
  // Only when they count up are they a list. It can begin later than with one, once what stood there was left out.
  if (numbered.length > 1 && numbered.every((m, i) => Number(m[1] ?? m[2]) === Number(numbered[0][1] ?? numbered[0][2]) + i)) numbered.forEach((m) => firm.add(m.index));
  for (const m of said.matchAll(END)) cuts.add(m.index + m[0].length);
  const all = [...new Set([...cuts, ...firm])].sort((a, b) => a - b), out: [number, number][] = [];
  for (const [i, from] of all.entries()) {
    const to = all[i + 1] ?? said.length, one = said.slice(from, to), before = out.at(-1);
    if (before && !firm.has(from) && (LEANS.test(one) || long(one) < SHORT)) before[1] = to;
    else out.push([from, to]);
  }
  return out;
}

/** A point without the sign that its line of a list or a heading begins with, and without a box that is not ticked. Some lines begin with two signs. */
export function bare(text: string): string {
  let left = text.trim();
  for (let less = ""; less !== left; ) (less = left), (left = left.replace(MARK, "").replace(/^(?:\[ \]|#{1,6})\s+(?=\S)/, ""));
  return left;
}
/** A point in full, with what it stands under. */
export const told = (p: Ask): string => (p.under ? `${p.under}: ${bare(p.text)}` : bare(p.text));
/** What a point says, in its order, without what says nothing: who said it and when, capitals, how it is set, the stops between its words, and a, an and the. Two points with the same are one, and code
    calls no others the same, since sign in and sign out, or before and after, differ in one small word. A very long one is known by a print of it. */
export const core = (p: Ask): string => coreOfTold(told(p));
/** The same of a point that is told in full. */
export const coreOfTold = (words: string): string => { const print = BRIEF.exec(words)?.[1], said = print ? "" : plainly(words); return print ?? (said.length > WHOLE ? printOf(said) : said); };
const plainly = (words: string): string => words.replace(SPOKEN, "").normalize("NFKC").replace(/(?<![\p{L}\p{N}_'’-])(?:an?|[Tt]he|An?(?= \p{Ll}))\s+/gu, "").toLowerCase().replace(/\*\*|__|`/g, "").replace(/(?<=^|\s)([*_])(?=[\p{L}\p{N}])([^*_\n]*[\p{L}\p{N}.!?])\1(?=[\s.,;:!?]|$)/gu, "$2").replace(/(?<![.,;:!?])[.,;:!?]+(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
/** With more letters a point goes by its print, and where it only has to be known again, its beginning is written with that. */
const WHOLE = 10_000, FIRST = 500, BRIEF = / … \(\d+ letters in all, ([0-9a-f]{16})\)$/, printOf = (said: string): string => createHash("sha256").update(said).digest("hex").slice(0, 16);
const brief = (p: string): string => { const words = bare(even(p)), said = plainly(words); return BRIEF.test(words) ? words : said.length > WHOLE ? `${words.slice(0, FIRST).trimEnd()} … (${words.length} letters in all, ${printOf(said)})` : words.length > ONE ? words.replace(/\s+/g, " ") : words; };
const cores = (all: readonly string[]): ReadonlySet<string> => new Set(all.map(coreOfTold));

/** A text without these points, each told in full, and without a heading that nothing is left under. Every other word stays as it is. */
export function without(text: string, gone: readonly string[]): string {
  if (gone.length === 0) return text;
  const names = cores(gone), all = partsOf(text), out = all.filter((p) => names.has(core(p))), stay = all.filter((p) => !out.includes(p));
  if (out.length === 0) return text;
  const still = new Set(stay.flatMap((p) => p.over.map((o) => o.from))), cuts = new Map<number, number>(out.map((p) => [p.from, p.to]));
  for (const o of out.flatMap((p) => p.over)) if (!still.has(o.from)) cuts.set(o.from, o.to);
  let left = text;
  for (const [from, to] of [...cuts].sort(([a], [b]) => b - a)) {
    // The whole line goes when nothing else stands on it.
    const before = left.slice(0, from), after = left.slice(to), alone = /(?:^|\n)[^\S\n]*$/.test(before) && /^[^\S\n]*(?:\n|$)/.test(after);
    left = alone ? before.replace(/[^\S\n]*$/, "") + after.replace(/^[^\S\n]*\n?/, "") : before + after.replace(/^[^\S\n]+/, "");
  }
  return left.replace(/\n{3,}/g, "\n\n").trim();
}

/** How the comment begins that brings another item's words, and the one that takes them back. */
const TAKEN_IN = "Combined in from ", TAKEN_OUT = "Taken out again: ";
/** What an item is told first, and the lines over the points that came along, that were left where they were, and that the item itself asked for before. */
const ONCE = "What both ask for stands here once, and all of its own words still stand under it.", CAME = "This item now asks for these of its points too:", LEFT = "Left out on purpose, so no part of this item:", DROPPED = "No longer asked for in this item, on purpose:";
/** Those comments by their whole form, since somebody can begin a comment with the same words. Before 2027 the first one held all words of the other item. */
const IN = /^Combined in from (\S+), "([^]*?)", on \d{4}-\d\d-\d\d\. (What it asks for|What both ask for)[^\n]*/, OUT = /^Taken out again: (\S+), "/;
/** What is written on the one that goes, when it goes and when it comes back. */
const NOTES = /^(?:Combined into \S+ "[^]*" (?:by the owner|on the owner's yes of )|Taken out of \S+ "[^]*" again: )/;
/** Whether Hamlet wrote this comment when it combined two items or took them apart, so that it asks for nothing itself. */
export const ours = (comment: string): boolean => [IN, OUT, NOTES].some((form) => form.test(comment));
/** The most letters of one comment. GitHub takes 65,536, and a program about 130,000 bytes in one word. */
const MOST = 30_000, ONE = 20_000;

/** What takes one item's points back out of another. `named` is the one by its id and its title, such as bd-2, "The order page". */
export const outWords = (named: string, why: string): string => `${TAKEN_OUT}${oneLine(named)}. ${why}`;
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
/** What an item is told when it takes in some points of another: those that come along, those that do not, and those of its own that it no longer asks for. It is more than one comment when it is very long. */
export function takenWords(named: string, day: string, { came, left, dropped }: Readonly<{ came: readonly string[]; left: readonly string[]; dropped: readonly string[] }>, more = ""): string[] {
  /** A point that is too long for one comment goes into several. */
  const pieces = (p: string): string[] => { const words = bare(even(p)).replace(/\n\s*\n/g, "\n"); return words.length <= ONE ? [words] : words.match(new RegExp(`[^]{1,${ONE}}(?=\\s|$)|[^]{1,${ONE}}`, "g"))!.map((t) => t.trim()).filter(Boolean); };
  const head = `${TAKEN_IN}${oneLine(named)}, on ${day}. ${ONCE}`, out = [`${head}${came.length === 0 ? " It adds nothing to this item." : ""}${more && ` ${more}`}`];
  for (const [line, points] of [[CAME, came], [LEFT, left.map(brief)], [DROPPED, dropped.map(brief)]] as const) for (const [i, p] of points.flatMap(pieces).entries()) {
    // Each line of a point after its first is set in, so that none of them can be taken for one of the lines above.
    const said = `- ${p.replace(/\n/g, "\n  ")}`, next = i === 0 ? `\n\n${line}\n\n${said}` : `\n${said}`;
    if (out.at(-1)!.length + next.length > MOST && out.at(-1) !== `${head} It goes on.`) out.push(`${head} It goes on.\n\n${line}\n\n${said}`);
    else out.push(out.pop()! + next);
  }
  return out;
}

/** What one comment brought: the points that came along, or all words of the other, and those that the item no longer asks for. */
type Brought = { readonly id: string; readonly head: string; came: string[]; readonly left: string[]; readonly dropped: string[]; rest: string };
function read(comment: string): Brought | null {
  const words = even(comment), head = IN.exec(words);
  if (!head) return null;
  const got: Brought = { id: head[1], head: head[0], came: [], left: [], dropped: [], rest: "" }, rest: string[] = [];
  if (head[3] === "What it asks for") return { ...got, rest: words.slice(head[0].length).trim() };
  let into: string[] = rest;
  for (const line of words.slice(head[0].length).split("\n")) {
    const l = line.trimEnd(), list = l === CAME ? got.came : l === LEFT ? got.left : l === DROPPED ? got.dropped : null;
    if (list) into = list;
    else if (into === rest) rest.push(l);
    else if (l.startsWith("- ")) into.push(l.slice(2));
    else if (l.startsWith("  ") && into.length > 0) into.push(`${into.pop()!}\n${l.slice(2)}`);
    // Somebody wrote this between the lines, and it is not to be lost.
    else if (l !== "") (into = rest).push(l);
  }
  return { ...got, rest: rest.join("\n").trim() };
}
/** What was brought by these comments and was not taken back since. */
const inside = (comments: readonly Said[]): Brought[] => comments.flatMap((c, i) => { const got = read(c.text); return got && !comments.slice(i + 1).some((d) => OUT.exec(d.text)?.[1] === got.id) ? [got] : []; });

/** An item's own words and what came into it, without what it no longer asks for, and that point by point. Points are cut before something is taken out, so that taking one out never changes another. */
function now(text: string, comments: readonly Said[]): Readonly<{ own: string; all: readonly Brought[]; asks: readonly Ask[] }> {
  const all = inside(comments), asks: Ask[] = [];
  // Most items took nothing in, and then there is nothing to take out.
  if (all.length === 0) return { own: text, all, asks: partsOf(text).map(({ text, under }) => ({ text, under })) };
  /** What is still asked for of these words, when what was dropped from here on is gone. */
  const left = (words: string, from: number): string => {
    const dropped = all.slice(from).flatMap((b) => b.dropped), gone = cores(dropped);
    for (const { text, under } of partsOf(words)) if (!gone.has(core({ text, under }))) asks.push({ text, under });
    return without(words, dropped);
  };
  const own = left(even(text), 0);
  for (const [i, b] of all.entries()) {
    const gone = cores(all.slice(i + 1).flatMap((c) => c.dropped));
    (b.rest = left(b.rest, i + 1)), (b.came = b.came.filter((p) => !gone.has(coreOfTold(p)))), asks.push(...b.came.map((p) => ({ text: p, under: "", came: true as const })));
  }
  return { own, all, asks };
}
/** An item's words with those that came into it and without what it no longer asks for, since whoever builds it, and whoever judges that it is done, has to go by that. */
export function withTakenIn(text: string, comments: readonly Said[]): string {
  if (!comments.some((c) => IN.test(even(c.text)))) return text;
  const { own, all } = now(text, comments), list = (line: string, points: readonly string[]): string => (points.length > 0 ? `${line}\n\n${points.map((p) => `- ${p.replace(/\n/g, "\n  ")}`).join("\n")}` : "");
  return [own, ...all.map((b) => [b.head, b.rest, list(CAME, b.came), list(LEFT, b.left), list(DROPPED, b.dropped)].filter(Boolean).join("\n\n"))].filter(Boolean).join("\n\n");
}
/** What an item asks for now, point by point, also by what came into it. */
export const asksOf = (text: string, comments: readonly Said[] = []): readonly Ask[] => now(text, comments).asks;
/** Whether these comments say that this one was combined in, and not that it was taken out again since. */
export const takesIn = (comments: readonly Said[], id: string): boolean => inside(comments).some((b) => b.id === id);
/** What one item brought by these comments, and what it said that the item no longer asks for, each told in full. */
export const broughtBy = (comments: readonly Said[], id: string): readonly string[] => now("", comments.filter((c) => read(c.text)?.id === id || OUT.exec(c.text)?.[1] === id)).asks.map(told);
export const droppedBy = (comments: readonly Said[], id: string): readonly string[] => inside(comments).flatMap((b) => (b.id === id ? b.dropped : []));
/** What all but this one say that the item no longer asks for since that other one (`since`) came in, by others than it came with. What was left out before says nothing of what that one asks for. */
export function droppedBut(comments: readonly Said[], id: string, since: string): readonly string[] {
  const all = inside(comments), from = all.findIndex((b) => b.id === since), its = cores(all.flatMap((b) => (b.id === since ? b.dropped : [])));
  return all.slice(from + 1).flatMap((b) => (b.id === id || b.id === since ? [] : b.dropped)).filter((p) => !its.has(coreOfTold(p)));
}
/** These comments without what this one brought. */
export const lessOf = <C extends Said>(comments: readonly C[], ids: readonly string[]): C[] => comments.filter((c) => !ids.includes(read(c.text)?.id ?? ""));
/** What is still to be written on an item that takes another one in with these words, should some of it stand there already. What was picked before and never got through is taken back first, and so is what another one had left out since. */
export function toWrite(comments: readonly Said[], id: string, words: readonly string[]): readonly string[] {
  const there = comments.filter((c, i) => read(c.text)?.id === id && !comments.slice(i + 1).some((d) => OUT.exec(d.text)?.[1] === id)).map((c) => even(c.text).trim()), day = (said: string | undefined): string | undefined => said?.trim().replace(/, on \d{4}-\d\d-\d\d\. /, ". ");
  const again = cores(words.flatMap((w) => read(w)?.came ?? [])), since = droppedBut(comments, id, id).some((p) => again.has(coreOfTold(p)));
  if (there.length === 0 || (!since && there.every((t, i) => day(t) === day(words[i])))) return words.slice(there.length);
  return [outWords(`${id}, "${IN.exec(there[0])![2]}"`, "It was picked anew."), ...words];
}
