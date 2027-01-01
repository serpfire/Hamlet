// What in the tracker belongs together, for whoever plans work or adds to it. New work is held up when it looks like what is
// there already. For work on one part of the app it names the open items that belong with it, and lays them out in waves.
// Code compares every item with every other by their words and the files they name (alike.ts), and by what they mean where
// the words differ (meaning.ts), and same.ts says which are one piece of work. The orchestrator may go on with what it says
// is other work, but what looks the same stays on the owner's list until the owner has settled it.
import { Alike, FILED, inTurns, NEAR, Reader, type Code, type Match, type Thing } from "./alike.ts";
import { Refused, type Engine } from "./engine.ts";
import { withoutLists } from "./marks.ts";
import { close, type Meaning, type Numbers } from "./meaning.ts";
import { placed, setAside, type Piece } from "./order.ts";
import { touches } from "./overlap.ts";
import { asksOf, core, without } from "./parts.ts";
import { everyTwo, MEANT, pair, PAIRED, pairsIn, splitUp, type Every, type Pair } from "./pairs.ts";
import type { TaskPlan } from "./plan.ts";
import type { Repo } from "./repo.ts";
import { LINE, nearness, Same, SHARE, SURE, type Two, type Verdict } from "./same.ts";
import type { Listed, Sources } from "./sources.ts";
import { BY_TYPE, type Store } from "./store.ts";

/** So many points that two have in common word for word, and this share of the smaller one's, show without Jev that they ask for some of the same. A point that as many items hold as FORMS comes from a form, and one of fewer words than TELLING says too little. */
const COMMON = 2, HALF = 0.5, FORMS = 3, TELLING = 4;
/** How long what the tracker said is gone by, how long after it went live finished work still counts as there, and for how long the owner's first press is remembered. */
const FRESH_MS = 60_000, AGAIN_MS = 5_000, RECENT_MS = 30 * 86_400_000, PRESSED_MS = 3_600_000;
/** How many are named at once, and how many items one task takes in because they change the same files. */
const MOST = 8, IN_ONE = 3;
/** How many items' meanings are read before it is looked whether the tracker was read anew meanwhile. */
const AT_ONCE = 64;
/** How near in meaning two have to be for that alone to be worth a question to Jev. Among all open items that is MEANT (pairs.ts). For one that is new, or that
    somebody asks about, it is the NEAREST from FAR on, since the same in quite other words is not very near: real items that were written anew were mostly among those, and by words alone hardly ever. */
const FAR = 0.25, NEAREST = 12;
/** How many unfinished tasks are asked about beside those, and how many of them for what they mean alone. */
const TASKS = 6, TASKS_MEANT = 3;
/** Two that share few words are worth doing together when words and meaning come to this much. Most such pairs that were read by hand were. */
const TOGETHER = 0.9;
/** How long somebody waits for what their own words mean, or for what changed in the tracker to be read again. */
const READ_MS = 4000;
/** How long the page waits for Jev at least, so that it says at once when there is no key to ask with. */
const KEY_MS = 300;

const NONE: ReadonlyMap<string, string> = new Map();

/** An unfinished task that finishes an item: its id, and in a word where it is. */
type Hand = Readonly<{ task: string; swarm: string; is: string }>;
/** What the items mean, as far as it is read, and the words that was read from. `open` is what the open ones mean, in their order, once all of them are read,
    which `coming` waits for. `left` is how many of those are not yet, and `failed` why they could not be. */
type Means = { readonly numbers: Map<string, Numbers>; readonly words: ReadonlyMap<string, string>; open: readonly (Numbers | null)[]; left: number; coming: Promise<void>; failed: string | null };
/** Where the code itself is looked at. */
type Reads = Pick<Repo, "listMain"> & Partial<Pick<Repo, "definesMain">>;
/** The tracker as it was read. `alike` holds what is compared, with the `first` of it the open items that are no epics. */
type Known = { readonly name: string; readonly alike: Alike; readonly code: Code; readonly first: number; readonly means: Means; readonly listed: ReadonlyMap<string, Listed>; readonly pieces: ReadonlyMap<string, Piece>; pairs: { readonly of: Means["open"]; readonly all: Promise<Pair[]> } | null };
/** Some that are one piece of work, the pair that says it most clearly, and how sure that is. `part` says why two that are not one still ask for some of the same. */
type Grouped = Readonly<{ ids: readonly string[]; first: Pair; sure: number; part?: string }>;
/** That two are different work, and who says so. Only the owner's word takes them off the owner's list. */
type Apart = Readonly<{ why: string; by: string; at: number }>;
/** One item as it is shown: where it stands, who has it here, whether it can start now, and why it is shown. */
export type Seen = Readonly<{ id: string; title: string; status: string; priority: number | null; area: string | null; task: string | null; free: boolean; why: string }>;
/** Items that look like one piece of work, the one first that would best take in the others, and who said that some of them differ. `sure` when every two of
    them are copies or Jev clearly says that they are the same, and nobody says otherwise. The rest somebody has to read. `part` when they are two pieces of work that ask for some of the same. */
export type Group = Readonly<{ keep: string; items: readonly (Seen & Readonly<{ text: string }>)[]; why: string; sure: boolean; part: boolean; said: readonly string[] }>;
/** All of them, the likeliest first. `left` is how many pairs Jev has still to be asked about, `trouble` why it could not be, and `keyless` whether that is only for want of a key. `words_only` says why what the items mean does not count yet. */
export type Groups = Readonly<{ groups: readonly Group[]; left: number; trouble: string | null; keyless: boolean; words_only: string | null }>;
export type Wave = readonly Readonly<{ items: readonly string[]; files: readonly string[] }>[];
export type Near = Readonly<{ look_the_same: readonly Seen[]; belong_with_it: readonly Seen[]; waves: readonly Wave[]; no_file_named: readonly string[]; note: string }>;
/** New work, before it is there. `other` is how it differs from what it looks like, once that was asked. */
export type Fresh = Readonly<{ title: string; text: string; other?: string }>;

const APART = "alike.apart.";
/** What of a task's work is not through yet, for a query of tasks t with their cars c: also what landed and is not live, or is live and its item was not told yet, since only that closes the item. */
export const UNFINISHED = `(t.state not in ('done', 'dropped') or (t.state = 'done' and (c.state in ('queued', 'held', 'batched', 'ejected') or (c.state = 'landed'
  and (not exists (select 1 from events e where e.ref = t.id and e.type = 'car.live') or exists (select 1 from effects f where f.key = 'tell:' || t.source || ':landed' and f.state in ('pending', 'started')))))))`;
/** What was combined from here and is still so (combine.ts): each item that went, the one it went into, its title and what it brought, what the other no longer
    asks for, what it asks for too that stood there already, how much of it was left out, and which links and priority it brought. Before 2027 `text` held all its words, and there were no `twins`. */
export type Taken = Readonly<{ into: string; title: string; text: string; dropped?: readonly string[]; twins?: readonly string[]; left?: number; needs: readonly (readonly [waits: string, on: string])[]; own?: number; by: string; at: number }>;
export function takenIn(store: Store): ReadonlyMap<string, Taken> {
  const now = new Map<string, Taken>();
  for (const e of store.all(`select at, type, ref, data from events where type in ('item.combined', 'item.split', 'item.kept') and ${BY_TYPE} order by seq`)) {
    const d = JSON.parse(e.data), had = now.get(e.ref);
    // What stood there already came under its name once the one that had brought it was taken out again.
    if (e.type === "item.kept") had && now.set(e.ref, { ...had, text: [had.text, listOf(d.points)].filter(Boolean).join("\n"), twins: had.twins?.filter((t) => !d.points.includes(t)) });
    else if (now.delete(e.ref), e.type === "item.combined") now.set(e.ref, { ...d, at: e.at });
  }
  return now;
}
const listOf = (points: readonly string[]): string => points.map((p) => `- ${p.replace(/\n/g, "\n  ")}`).join("\n");
/** What stands between an item's own words and those of each that came into it, so that none of them counts as a part of what the last heading before it says. */
const JOINED = "\n\n- - -\n\n";
/** Where an item's work stands now: in the one it was taken into, or in the one that took that in. */
const homeOf = (taken: ReadonlyMap<string, Taken>, id: string): string => {
  let at = id;
  for (const seen = new Set<string>(); taken.has(at) && !seen.has(at); at = taken.get(at)!.into) seen.add(at);
  return at;
};

/** Whether it went live so lately that asking for it anew may be asking for the same. */
const lately = (i: Listed, now: number): boolean => i.live && i.closedAt !== null && now - i.closedAt < RECENT_MS;
/** Why two are named side by side. */
const because = (m: Pick<Match, "files" | "calls" | "words"> & Readonly<{ meant?: boolean }>): string => [m.meant ? "they come close in meaning, in other words" : m.words.length > 0 ? `both speak of ${m.words.join(", ")}` : "", m.files.length > 0 ? `both touch ${[...m.calls, ...m.files.filter((f) => !m.calls.some((c) => c.endsWith(` in ${f}`)))].slice(0, 3).join(", ")}` : ""].filter(Boolean).join(", and ");
/** What it counts for that two are at work in one place, when those that belong together are put in order: of finished items that named the same file, about half
    had changed one in common, and more when they named the same function too. By similar words alone it was far fewer. */
const inPlace = (m: Match): number => (m.calls.length > 0 ? 1.3 * NEAR : m.files.length > 0 ? NEAR : 0);
/** Whether two are worth doing together, whatever they are named for. */
const goesWith = (m: Match): boolean => !m.meant || (m.files.length > 0 && m.score >= FILED) || nearness(m) >= TOGETHER;
const inTime = <T>(what: Promise<T>, ms: number, otherwise: T): Promise<T> => { let timer: NodeJS.Timeout; return Promise.race([what, new Promise<T>((go) => (timer = setTimeout(go, ms, otherwise).unref()))]).finally(() => clearTimeout(timer)); };

/** Whether a text names this very item, and not one whose id only begins like it. A number alone is no name. */
export const names = (text: string, id: string): boolean => new RegExp(`${/^\d+$/.test(id) ? "(?:#|issue:|/issues/)" : "(?<![\\w.-])"}${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`, "i").test(text);
/** An item's id as it is written in a sentence, so that it can be told from any other number. */
export const called = (id: string): string => (/^\d+$/.test(id) ? `#${id}` : id);
/** What decided that two are one, for whoever reads it. */
const how = ({ by, sure }: Verdict): string => (by === "jev" ? `. Jev gives it ${Math.round(sure! * 100)} in 100` : by === "line" ? ". This goes by their words alone" : "");

/** Lays items out in waves: what is in one wave can be built side by side. `same` are groups that are one piece of work, which one task takes
    on whole. Items that name mostly the same files go into one task too, a few at most, since two tasks could only take turns there. What waits on
    another comes in a later wave, and so does what names a file that a task of this wave has. What the most wait on comes first. */
export function waves(items: readonly Readonly<{ id: string; files: readonly string[]; waitsOn: readonly string[]; behind: number }>[], same: readonly (readonly string[])[] = []): Wave[] {
  let tasks = items.map((i) => ({ items: [i.id], files: [...i.files], waitsOn: new Set(i.waitsOn), behind: i.behind }));
  type Task = (typeof tasks)[number];
  const waits = (a: Task, b: Task): boolean => b.items.some((id) => a.waitsOn.has(id));
  /** Whether a waits on b through at least one other, which could then be in neither. */
  const round = (a: Task, b: Task): boolean => {
    const seen = new Set<Task>([a, b]), more = tasks.filter((t) => t !== a && t !== b && waits(a, t));
    for (let t = more.pop(); t; t = more.pop()) {
      if (seen.has(t)) continue;
      if (waits(t, b)) return true;
      seen.add(t), more.push(...tasks.filter((o) => waits(t!, o)));
    }
    return false;
  };
  const join = (a: Task, b: Task): void => {
    if (a === b || round(a, b) || round(b, a)) return;
    const one = { items: [...a.items, ...b.items], files: [...new Set([...a.files, ...b.files])], waitsOn: new Set([...a.waitsOn, ...b.waitsOn].filter((id) => ![...a.items, ...b.items].includes(id))), behind: a.behind + b.behind };
    tasks = tasks.flatMap((t) => (t === a ? [one] : t === b ? [] : [t]));
  };
  const of = (id: string): Task | undefined => tasks.find((t) => t.items.includes(id));
  for (const group of same) for (const id of group.slice(1)) { const [a, b] = [of(group[0]), of(id)]; if (a && b) join(a, b); }
  for (const [i, { id }] of items.entries()) for (const { id: other } of items.slice(i + 1)) {
    const a = of(id)!, b = of(other)!, both = a.files.filter((f) => b.files.includes(f)).length;
    if (a !== b && !waits(a, b) && !waits(b, a) && a.items.length + b.items.length <= IN_ONE && both > 0 && both * 2 >= new Set([...a.files, ...b.files]).size) join(a, b);
  }
  const out: Task[][] = [], done = new Set<string>();
  for (let left = tasks.sort((a, b) => b.behind - a.behind); left.length > 0;) {
    const wave: Task[] = [];
    for (const t of left) if ([...t.waitsOn].every((id) => done.has(id) || !of(id)) && !wave.some((w) => w.files.some((f) => t.files.includes(f)))) wave.push(t);
    // A ring of items that wait on each other is the tracker's fault to mend, and is put last.
    const now = wave.length > 0 ? wave : left;
    out.push(now), now.forEach((t) => t.items.forEach((id) => done.add(id))), (left = left.filter((t) => !now.includes(t)));
  }
  return out.map((w) => w.map(({ items, files }) => ({ items, files })));
}

export class Gather {
  private readonly store: Store;
  private readonly sources: Sources;
  private readonly repo: Reads;
  private readonly same: Same;
  private readonly meaning: Meaning | null;
  private readonly reader = new Reader();
  private known: Known | null = null;
  private readAt = 0;
  private reading: Promise<Known> | null = null;
  /** Every two that are alike, as they were last held side by side. */
  private every: Every | null = null;
  private readonly told = new WeakMap<Thing, ReadonlySet<string>>();
  /** How many of the items that are compared hold each point, by what they were when it was counted. */
  private held: Readonly<{ of: Alike; count: ReadonlyMap<string, number> }> | null = null;
  /** What is read for its meaning now. */
  private latest: Means | null = null;

  constructor(engine: Engine, sources: Sources, repo: Reads, same = new Same(engine.store), meaning: Meaning | null = null) {
    this.store = engine.store;
    this.sources = sources;
    this.repo = repo;
    this.same = same;
    this.meaning = meaning;
  }

  /** Whether there is a tracker here whose items can be compared. */
  get works(): boolean {
    return this.sources.compares;
  }

  /** The tracker as it is now. Called when something in it was changed from here. */
  forget(): void {
    this.readAt = 0;
    this.reading = null;
  }

  private now(): Promise<Known> {
    if (this.known && this.store.now() - this.readAt < FRESH_MS) return Promise.resolve(this.known);
    if (this.reading) return this.reading;
    const mine: Promise<Known> = this.read().then((known) => {
      // What was asked for before a change says nothing of it.
      if (this.reading === mine) (this.known = known), (this.readAt = this.store.now()), (this.reading = null);
      return known;
    }, (error) => { if (this.reading === mine) this.reading = null; throw error; });
    return (this.reading = mine);
  }

  private async read(): Promise<Known> {
    const { name, items: listed, pieces } = await this.sources.everything(), byId = new Map(pieces.map((p) => [p.id, p])), taken = takenIn(this.store), had = new Map<string, string[]>(), less = new Map<string, string[]>(), was = this.known, now = this.store.now();
    // The tracker's list gives an item's own words only, and it is to be done with those of all that were combined into it.
    for (const { into, title, text, twins, dropped = [] } of taken.values()) {
      // What it no longer asks for since then is gone from what came before too.
      const before = (had.get(into) ?? []).map((t) => without(t, dropped));
      had.set(into, [...before, twins ? text : `${title}\n\n${text}`]), less.set(into, [...(less.get(into) ?? []), ...dropped]);
    }
    // One that went is known by what it asked for, whether it brought that or it stood there already. What was left out on purpose is not there, and its title may speak of that too.
    const gone = (i: Listed): Listed => { const { text, twins, left = 0 } = taken.get(i.id)!; return twins ? { ...i, title: left > 0 ? "" : i.title, text: [text, listOf(twins)].filter(Boolean).join("\n") } : i; };
    const own = new Map(listed.map((i) => [i.id, i])), items = listed.map((i) => (had.has(i.id) && byId.has(i.id) ? { ...i, text: [without(i.text, less.get(i.id)!), ...had.get(i.id)!].filter(Boolean).join(JOINED) } : taken.has(i.id) && !byId.has(i.id) ? gone(i) : i));
    // Work that was done long ago, or never done, is not there already, so nothing is compared with it. In a long list that is most of them.
    const at = (i: Listed): number => (byId.has(i.id) ? (byId.get(i.id)!.epic ? 1 : 0) : ["open", "in_progress", "deferred"].includes(i.status) || taken.has(i.id) || lately(i, now) ? 1 : 2), count = items.filter((i) => at(i) < 2).toSorted((a, b) => at(a) - at(b));
    // One that has not changed stays the very same, so that nothing about it is worked out again.
    const things = count.map((i): Thing => { const parent = byId.get(i.id)?.parent ?? i.parent, had = was?.alike.things.get(i.id); return had && had.title === i.title && had.text === i.text && had.parent === parent ? had : { id: i.id, title: i.title, text: i.text, parent }; });
    // Without the files on main an item still counts by its words and by the paths it writes out.
    const code = await this.code(name), first = count.findIndex((i) => at(i) > 0);
    const base = { name, listed: new Map(items.map((i) => [i.id, { ...i, title: own.get(i.id)!.title }])), pieces: byId, first: first < 0 ? count.length : first, code }, equal = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
    if (was && was.first === base.first && equal([...was.alike.things.values()], things) && was.code === code) return { ...base, alike: was.alike, pairs: was.pairs, means: was.means.failed || (this.latest !== was.means && was.means.numbers.size < things.length) ? await this.means(was.alike, base.first, was.means) : was.means };
    const alike = await Alike.of(things, code, this.reader);
    return { ...base, alike, pairs: null, means: await this.means(alike, base.first, was?.means) };
  }

  /** What is known of the code, the very same while nothing of it has changed: the files on main, where each function is, and what the tasks for an item are to
      change or have changed. What cannot be read is left out. */
  private async code(name: string): Promise<Code> {
    const failed = (error: Error): null => (console.error("the code on main could not be read for comparing items:", error.message), null), was = this.known?.code;
    // A moment in which git does not answer leaves no app without its files.
    const [files, defines] = await Promise.all([this.repo.listMain().catch((error) => (failed(error), was?.files ?? null)), this.repo.definesMain?.().catch(failed)]), there = new Set(files), touched = new Map<string, string[]>();
    for (const t of this.store.all("select t.source, t.state, t.files, t.brief, c.paths from tasks t left join commits c on c.task = t.id where t.source like ? and t.state != 'dropped' order by t.rowid", `${name}:%`)) {
      const id = t.source.slice(name.length + 1), changed: string[] = t.paths ? JSON.parse(t.paths) : [];
      touched.set(id, [...new Set([...(touched.get(id) ?? []), ...(t.state === "done" && changed.length > 0 ? [] : touches(JSON.parse(t.files), t.brief)), ...changed])].filter((f) => there.has(f)));
    }
    const now: Code = { files: files ?? [], defines: defines ?? NONE, touched }, print = (c: Code): string => JSON.stringify([c.files, [...c.touched!]]);
    return was && was.defines === now.defines && print(was) === print(now) ? was : now;
  }

  /** Has what the items mean read, the open ones first. The first time that takes a tenth of a second for each, and later only what changed is read. */
  private async means(alike: Alike, first: number, was?: Means): Promise<Means> {
    const { meaning } = this, things = [...alike.things.values()], numbers = new Map<string, Numbers>(), words = new Map<string, string>();
    const known = function* (): Generator<void, void> {
      for (const t of meaning ? things : []) {
        const text = alike.own(t), n = was?.words.get(t.id) === text ? was.numbers.get(t.id) ?? meaning!.known(text) : meaning!.known(text);
        words.set(t.id, text), n && numbers.set(t.id, n), yield;
      }
    };
    await inTurns(known());
    const front = things.slice(0, first), open = (): (Numbers | null)[] => front.map((t) => numbers.get(t.id) ?? null), unread = (some: readonly Thing[]): Thing[] => (meaning ? some.filter((t) => !numbers.has(t.id)) : []);
    const means: Means = { numbers, words, open: open(), left: unread(front).length, coming: Promise.resolve(), failed: null };
    this.latest = means;
    // It goes on until the tracker is read anew. What was read by then is kept, and the next one goes on from there.
    const read = async (some: readonly Thing[], each: () => void): Promise<void> => {
      for (let i = 0; i < some.length && this.latest === means; i += AT_ONCE) {
        const part = some.slice(i, i + AT_ONCE), got = await meaning!.of(part.map((t) => words.get(t.id)!));
        part.forEach((t, n) => numbers.set(t.id, got[n])), each();
      }
    };
    if (unread(things).length === 0) return means;
    // Meaning says why it could not, and until it can the words of the others count alone. It is tried again when the tracker is read again.
    means.coming = read(unread(front), () => (means.left = unread(front).length)).then(() => { if (means.left === 0) means.open = open(); }, (error: Error) => void ((means.failed = error.message), (means.open = open())));
    void means.coming.then(() => (means.failed ? undefined : read(unread(things), () => {}))).catch(() => {});
    return means;
  }

  /** What each of these means, which may be items or something new, or null where that is not known in time. */
  private async meant(known: Known, things: readonly Thing[]): Promise<readonly (Numbers | null)[]> {
    const { meaning } = this;
    if (!meaning) return things.map(() => null);
    // Each for itself and in this order, so that one that takes long keeps no other from being known.
    const [, ...got] = await Promise.all([inTime(known.means.coming, READ_MS, undefined), ...things.map((t) => (known.alike.things.get(t.id) === t ? null : inTime(meaning.of([known.alike.own(t)]).then(([n]) => n, () => null), READ_MS, null)))]);
    return got.map((n, i) => n ?? known.means.numbers.get(things[i].id) ?? null);
  }

  /** Why what the items mean does not count, or null when it does. */
  private wordsOnly(known: Known): string | null {
    const { left, failed } = known.means, items = left === 1 ? "one item means" : `${left} items mean`;
    if (!this.meaning || left === 0) return null;
    return failed ? `What ${items} could not be read, so ${left === 1 ? "it is" : "they are"} compared by words alone: ${failed}` : `What ${items} is still being read, so for now ${left === 1 ? "it is" : "they are"} compared by words alone.`;
  }

  /** What is like this one in words, and of the rest the nearest in meaning, the nearest in both first. Only what is `among` counts, and with `open` only the open items that are no epics. Those that were
      split on purpose are near in meaning by nature, so for them only the words count. */
  private like(known: Known, t: Thing, means: Numbers | null, among: (id: string) => boolean, { least = NEAR, from = FAR, most = NEAREST, open = false }: Readonly<{ least?: number; from?: number; most?: number; open?: boolean }> = {}): Match[] {
    const { alike, means: { numbers: all } } = known, found = alike.like(t, least, open ? known.first : undefined).filter((m) => among(m.id));
    if (!means) return found;
    const there = new Set([t.id, ...found.map((m) => m.id)]), more: { id: string; close: number }[] = [], split = (id: string): boolean => splitUp(t, alike.things.get(id)!);
    for (let at = 0, end = open ? known.first : alike.ids.length; at < end; at++) {
      const id = alike.ids[at], numbers = open ? known.means.open[at] : all.get(id), near = numbers ? close(means, numbers) : 0;
      if (near >= from && !there.has(id) && among(id) && !split(id)) more.push({ id, close: near });
    }
    const nearest = more.sort((a, b) => b.close - a.close).slice(0, most * 3).map((m): Match => ({ ...alike.beside(t, m.id), close: m.close, meant: true })).sort((a, b) => nearness(b) - nearness(a)).slice(0, most);
    // One that is there only for a file that both name can still say the same in other words.
    const those = found.map((m): Match => { const n = all.get(m.id), near = n ? close(means, n) : 0; return n ? { ...m, close: near, ...(m.score < NEAR && near >= from && !split(m.id) ? { meant: true } : {}) } : m; });
    return [...those, ...nearest].sort((a, b) => nearness(b) - nearness(a));
  }

  /** What unfinished task finishes each item, by what the task has as its source. */
  private hands(): ReadonlyMap<string, Hand> {
    const rows = this.store.all(`select t.id, t.swarm, t.source, t.state from tasks t left join cars c on c.task = t.id where t.source is not null and ${UNFINISHED} order by t.rowid`);
    return new Map(rows.map((t) => [t.source, { task: t.id, swarm: t.swarm, is: t.state === "open" ? "planned" : t.state === "done" ? "finished, not live yet" : t.state === "failed" ? "stopped" : "being built" }]));
  }

  /** The pairs that somebody said are different work, or only those that the owner did. */
  private apartNow(ownersOwnOnly = false): ReadonlyMap<string, Apart> {
    return new Map(this.store.all("select key, value from settings where key like ?", `${APART}%`).map((r) => [r.key.slice(APART.length) as string, JSON.parse(r.value) as Apart] as const).filter(([, a]) => !ownersOwnOnly || a.by === "owner"));
  }

  /** Keeps it that these are different work. Said by the owner, they are off the list. Said by another, that one is not asked about them again, and the owner still sees them.
      The first is kept from each of the others, or with `all` each from each. */
  async apart(ids: readonly string[], why: string, by: string, all = true): Promise<string> {
    const those = [...new Set(ids.map((id) => this.sources.idOf(id)))];
    if (those.length < 2) throw new Refused(["name two items or more"]);
    if (why.trim() === "") throw new Refused(["say how they are different work"]);
    const how = await this.marksOf(those), had = this.apartNow(true), pairs = those.flatMap((a, i) => those.slice(i + 1).filter(() => all || i === 0).map((b) => pair(a, b))).filter((p) => by === "owner" || !had.has(p));
    this.store.tx(() => {
      pairs.forEach((p) => this.store.set(`${APART}${p}`, JSON.stringify({ why: why.trim().slice(0, 400), by, at: this.store.now() } satisfies Apart)));
      this.store.event("alike.apart", those[0], { items: those, why, by, how });
    });
    return `${those.map(called).join(", ")} are kept as different work${by === "owner" ? "" : ". The owner still sees them on the Work page, and settles it there"}.`;
  }

  /** Takes that back, so that they are looked at again. */
  notApart(ids: readonly string[], by: string): string {
    const [a, b, ...more] = ids.map((id) => this.sources.idOf(id));
    if (!a || !b || more.length > 0) throw new Refused(["name two items"]);
    this.store.tx(() => (this.store.set(`${APART}${pair(a, b)}`, null), this.store.event("alike.apart-back", a, { items: [a, b], by })));
    return `${called(a)} and ${called(b)} are no longer kept apart.`;
  }

  /** The open items as they were last read, with what waits on what. */
  async pieces(): Promise<Readonly<{ name: string; pieces: readonly Piece[] }>> {
    const { name, pieces } = await this.now();
    return { name, pieces: [...pieces.values()] };
  }

  /** The whole tracker as it was last read, with what is known of the code, for whoever sorts its items by where in the app they are (app-map.ts). What it gives is the very
      same while the tracker was not read anew. */
  async tracker(): Promise<Pick<Known, "name" | "listed" | "pieces" | "code">> {
    return this.now();
  }

  async kept(): Promise<readonly Readonly<{ items: readonly Readonly<{ id: string; title: string }>[]; why: string; at: number }>[]> {
    const known = await this.now();
    return [...this.apartNow(true)].map(([p, { why, at }]) => ({ items: p.split(" ").filter((id) => known.pieces.has(id)).map((id) => ({ id, title: known.listed.get(id)?.title ?? id })), why, at })).filter((k) => k.items.length === 2).sort((x, y) => y.at - x.at);
  }

  /** How alike each two of these are, with what Jev gave, for whoever settles them. By what is kept of it the lines in same.ts can be set anew. */
  async marksOf(ids: readonly string[]): Promise<object[]> {
    const known = this.works ? await this.now().catch(() => null) : null, things = ids.flatMap((id) => known?.alike.things.get(id) ?? []);
    return things.flatMap((a, i) => things.slice(i + 1).map((b) => { const score = known!.alike.between(a, b), [x, y] = [a, b].map((t) => known!.means.numbers.get(t.id)); return { items: [a.id, b.id], score, ...(x && y ? { close: close(x, y) } : {}), ...this.same.verdict({ a, b, score }) }; }));
  }

  /** The area of the owner's that each open item is in. */
  private async areaOf(known: Known): Promise<(id: string) => string | null> {
    const areas = this.sources.areas(), { at } = placed(await this.sources.parted([...known.pieces.values()]), areas);
    return (id) => areas[at.get(id) ?? -1]?.name ?? null;
  }

  /** Whether it could be started now: open, whole, not set aside, waiting on nothing open but `planned`, and with nobody here. */
  private free(known: Known, id: string, hands: ReadonlyMap<string, Hand>, planned: ReadonlySet<string> = new Set()): boolean {
    const p = known.pieces.get(id);
    return p !== undefined && !p.epic && !setAside(p) && !hands.has(`${known.name}:${id}`) && p.deps.every((d) => !d.open || planned.has(d.id));
  }

  private seen(known: Known, m: Match | (Pick<Match, "id"> & { why: string }), hands: ReadonlyMap<string, Hand>, area: (id: string) => string | null): Seen {
    const i = known.listed.get(m.id)!, p = known.pieces.get(m.id), hand = hands.get(`${known.name}:${m.id}`);
    return { id: m.id, title: i.title, status: hand ? hand.is : i.status, priority: p?.priority ?? null, area: area(m.id), task: hand?.task ?? null, free: this.free(known, m.id, hands), why: "why" in m ? m.why : because(m) };
  }

  /** All pairs of open items that are gray or plainly one piece of work. */
  private pairs(known: Known): Promise<Pair[]> {
    const { alike, means: { open: of } } = known;
    if (known.pairs?.of === of) return known.pairs.all;
    const all = everyTwo(alike, of, this.every).then((every) => ((this.every = every), inTurns(this.worth(pairsIn(every)))));
    return (known.pairs = { of, all }), all;
  }
  private *worth(all: readonly Pair[]): Generator<void, Pair[]> {
    const some: Pair[] = [];
    for (const p of all) { const { one, by } = this.same.verdict(p); if (one || by !== "words") some.push(p); yield; }
    return some;
  }

  /** These pairs in groups, and the pairs that nobody was asked about yet and that keep one out of a group. */
  private *grouped(known: Known, all: readonly Pair[], apart: ReadonlyMap<string, Apart>): Generator<void, Readonly<{ groups: readonly Grouped[]; open: Two[] }>> {
    const two = (a: string, b: string): Two => { const [x, y] = [known.alike.things.get(a)!, known.alike.things.get(b)!]; return { a: x, b: y, score: known.alike.between(x, y), meant: !x.parent || x.parent !== y.parent }; };
    const open = new Map<string, Two>(), there = new Set(all.map((p) => pair(p.a.id, p.b.id))), together = (some: readonly string[], others: readonly string[]): boolean => {
      const twos = some.flatMap((a) => others.map((b) => (apart.has(pair(a, b)) ? null : two(a, b)))), each = twos.map((t) => (t ? this.same.weight(t) : 0));
      if (each.every((w) => w >= NEAR) && each.reduce((sum, w) => sum + w, 0) / each.length >= LINE) return true;
      // One that is said to be other work settles it, whatever comes of the rest.
      if (twos.every((t) => t !== null && (this.same.verdict(t).one || this.same.verdict(t).by === "line"))) this.same.left(twos.flatMap((t) => t ?? [])).forEach((t) => there.has(pair(t.a.id, t.b.id)) || open.set(pair(t.a.id, t.b.id), t));
      return false;
    };
    const ones: { p: Pair; sure: number }[] = [], groups = new Set<Grouped>(), home = new Map<string, Grouped>();
    for (const p of all) { const v = this.same.verdict(p); if (v.one) ones.push({ p, sure: v.sure ?? p.score }); yield; }
    for (const { p, sure } of ones.sort((x, y) => y.sure - x.sure)) {
      const [one, other] = [p.a.id, p.b.id].map((id) => home.get(id) ?? { ids: [id], first: p, sure });
      yield;
      if (one === other || !together(one.ids, other.ids)) continue;
      const both = { ...(one.sure > other.sure ? one : other), ids: [...one.ids, ...other.ids] };
      groups.delete(one), groups.delete(other), groups.add(both), both.ids.forEach((id) => home.set(id, both));
    }
    return { groups: [...groups], open: [...open.values()] };
  }

  /** The open items that look like one piece of work, in groups. One more joins a group when it looks like one of them and is on the whole as like the
      others. Jev is asked about what is gray meanwhile, and `ms` is how long to wait for that. */
  async groups(ms = 0): Promise<Groups> {
    const known = await this.now(), apart = this.apartNow(true);
    await inTime(known.means.coming, Math.max(ms, READ_MS), undefined);
    const all = (await this.pairs(known)).filter((p) => !apart.has(pair(p.a.id, p.b.id)));
    // Jev gets the whole time, whatever the reading took.
    const until = performance.now() + ms, asked = async (some: readonly Two[]): Promise<void> => {
      const asking = this.same.settle(some, undefined, undefined, true).catch((error) => console.error("asking Jev about items that are alike:", error));
      await inTime(asking, ms > 0 ? Math.max(0, until - performance.now()) : KEY_MS, undefined);
    };
    await asked(all);
    let { groups, open } = await inTurns(this.grouped(known, all, apart));
    // Of three that say the same in other words, two can be too far from each other to be asked about before.
    if (open.length > 0) await asked(open), ({ groups, open } = await inTurns(this.grouped(known, all, apart)));
    const area = await this.areaOf(known), parts = await inTurns(this.sharing(known, all, new Set(groups.flatMap((g) => g.ids))));
    return { left: this.same.left([...all, ...open], true).length, trouble: this.same.trouble, keyless: this.same.keyless, words_only: this.wordsOnly(known), groups: [...(await inTurns(this.shown(known, groups, area))), ...(await inTurns(this.shown(known, parts, area)))] };
  }

  /** The pairs that are two pieces of work and still ask for some of the same, the surest first. An item that is in a group or a pair already comes in no other, since with one settled the next looks different. */
  private *sharing(known: Known, all: readonly Pair[], grouped: Set<string>): Generator<void, Grouped[]> {
    const found: Grouped[] = [];
    yield* this.counting(known);
    for (const p of all) {
      const part = this.part(known, p);
      if (part) found.push({ ids: [p.a.id, p.b.id], first: p, ...part });
      yield;
    }
    return found.sort((x, y) => y.sure - x.sure || nearness(y.first) - nearness(x.first)).filter((g) => !g.ids.some((id) => grouped.has(id)) && (g.ids.forEach((id) => grouped.add(id)), true));
  }

  /** Whether two that are not one ask for some of the same, and who says so: Jev, or code where several points stand in both word for word. Parts of one epic were split on purpose, and where
      one waits on the other they are two steps. */
  private part(known: Known, two: Two): Readonly<{ part: string; sure: number }> | null {
    const { a, b } = two, { one, part = 0 } = this.same.verdict(two), waits = (x: Thing, y: Thing): boolean => known.pieces.get(x.id)?.deps.some((d) => d.open && d.id === y.id) ?? false;
    if (one || splitUp(a, b) || waits(a, b) || waits(b, a)) return null;
    const [mine, theirs] = [this.points(a), this.points(b)], least = Math.min(mine.size, theirs.size), both = least >= COMMON ? mine.intersection(theirs) : null;
    if (both && both.size >= COMMON && both.size >= HALF * least) {
      const count = this.held!.count, common = [...both].filter((p) => (count.get(p) ?? 0) < FORMS).length;
      if (common >= COMMON && common >= HALF * least) return { part: `${common} of their points stand in both`, sure: 1 };
    }
    return part >= SHARE ? { part: `Jev gives it ${Math.round(part * 100)} in 100 that they ask for some of the same`, sure: part } : null;
  }
  /** What an item asks for, point by point, as far as its points say enough to be found by their words. */
  private points(t: Thing): ReadonlySet<string> {
    let points = this.told.get(t);
    if (!points) this.told.set(t, (points = new Set(t.text.split(JOINED).flatMap((text) => asksOf(text)).map(core).filter((p) => p.split(" ").length >= TELLING))));
    return points;
  }
  /** Counts how many items hold each point, once for what is known now. One that was combined into another holds the same as that one does, so it counts for nothing. */
  private *counting(known: Known): Generator<void, void> {
    if (this.held?.of === known.alike) return;
    const count = new Map<string, number>(), gone = takenIn(this.store);
    for (const t of known.alike.things.values()) { if (!gone.has(t.id)) for (const p of this.points(t)) count.set(p, (count.get(p) ?? 0) + 1); yield; }
    this.held = { of: known.alike, count };
  }

  /** The groups as the page shows them, the likeliest first, each with the one that would best stay. */
  private *shown(known: Known, groups: readonly Grouped[], area: (id: string) => string | null): Generator<void, Group[]> {
    const hands = this.hands(), waited = this.waited(known), others = [...this.apartNow()].filter(([, a]) => a.by !== "owner"), out: Group[] = [];
    // What is worked on here cannot be taken into another, what somebody else has begun should not be, and of the rest the one in the owner's areas, with the most behind it and the most said in it, is the better home.
    const begun = (id: string): boolean => known.pieces.get(id)!.status === "in_progress";
    const rank = (id: string): number[] => [hands.has(`${known.name}:${id}`) ? 1 : 0, begun(id) ? 1 : 0, area(id) ? 1 : 0, waited.get(id) ?? 0, known.listed.get(id)!.text.length];
    for (const { ids, first, part } of groups.toSorted((a, b) => b.sure - a.sure)) {
      const [keep, ...rest] = ids.toSorted((a, b) => { const [x, y] = [rank(a), rank(b)], n = x.findIndex((v, i) => v !== y[i]); return n < 0 ? (a < b ? -1 : 1) : y[n] - x[n]; });
      const said = others.filter(([p]) => p.split(" ").every((id) => ids.includes(id))).map(([p, a]) => `${p.split(" ").map(called).join(" and ")} are different work, says ${a.by}: ${a.why}`);
      out.push({ keep, items: [keep, ...rest].map((id) => ({ ...this.seen(known, { id, why: "" }, hands, area), text: known.listed.get(id)!.text.slice(0, 4000) })), why: because(first) + (part ? `. ${part}` : how(this.same.verdict(first))), sure: !part && said.length === 0 && !rest.some(begun) && this.plain(known, ids), part: part !== undefined, said });
      yield;
    }
    return out;
  }

  /** Whether every two of these are one piece of work beyond doubt: a copy, or by a clear yes of Jev's. Of two where one waits on the other
      somebody said that they are two steps. */
  private plain(known: Known, ids: readonly string[]): boolean {
    const things = ids.map((id) => known.alike.things.get(id)!), waits = (a: Thing, b: Thing): boolean => known.pieces.get(a.id)!.deps.some((d) => d.open && d.id === b.id);
    return things.every((a, i) => things.slice(i + 1).every((b) => { const { one, by, sure } = this.same.verdict({ a, b, score: known.alike.between(a, b) }); return one && !waits(a, b) && !waits(b, a) && (by === "words" || (by === "jev" && sure! >= SURE)); }));
  }

  /** How many open items wait on each one. */
  private waited(known: Known): ReadonlyMap<string, number> {
    const n = new Map<string, number>();
    for (const p of known.pieces.values()) for (const d of p.deps) if (d.open) n.set(d.id, (n.get(d.id) ?? 0) + 1);
    return n;
  }

  /** Whether these two are one piece of work, as far as is known, and nobody said that they are not. */
  private one(known: Known, a: Thing, b: Thing, apart: ReadonlyMap<string, Apart>, score = known.alike.between(a, b)): boolean {
    return !apart.has(pair(a.id, b.id)) && this.same.verdict({ a, b, score }).one;
  }

  /** The open items inside an epic that have no parts of their own, near or far, or the item itself. */
  private parts(known: Known, id: string): string[] {
    const all = [...known.pieces.values()], out: string[] = [], seen = new Set<string>();
    for (const more = [id]; more.length > 0;) {
      const at = more.pop()!, kids = all.filter((p) => p.parent === at);
      if (seen.has(at)) continue;
      seen.add(at), kids.length > 0 ? more.push(...kids.map((k) => k.id)) : out.push(at);
    }
    return out;
  }

  /** What looks the same as these items, words or files, what belongs with them, and how all of it could be built in waves. An epic stands for its open parts.
      `some` is for what was picked on the page, where one that is not compared, such as an outsider's, is passed over. `ms` is how long Jev may take. */
  async near({ items = [], words = "", files = [] }: Readonly<{ items?: readonly string[]; words?: string; files?: readonly string[] }>, { some = false, ms }: Readonly<{ some?: boolean; ms?: number }> = {}): Promise<Near> {
    const asks = [...new Set(items.map((id) => this.sources.idOf(id)))];
    let known = await this.now();
    // One that was made a moment ago is not in what was read before that.
    if (asks.some((id) => !known.listed.has(id)) && this.store.now() - this.readAt > AGAIN_MS) this.forget(), (known = await this.now());
    const named = asks.filter((id) => known.listed.has(id)), lost = asks.filter((id) => !known.listed.has(id));
    if (lost.length > 0 && (!some || named.length === 0)) throw new Refused(lost.map((id) => `there is no item ${id.slice(0, 80)} to compare`));
    const ids = [...new Set(named.flatMap((id) => this.parts(known, id)))], mine = new Set([...named, ...ids]), asked: Thing[] = ids.map((id) => this.thing(known, id));
    if (words.trim() !== "" || files.length > 0) asked.push({ id: "", title: words.trim().split("\n")[0].slice(0, 200), text: [words, ...files].join("\n") });
    if (asked.length === 0) throw new Refused(["give items, words or files to look near"]);
    const apart = this.apartNow(), same = new Map<string, Match>(), goes = new Map<string, Match>(), thing = (id: string): Thing => this.thing(known, id);
    // A few words are never very like a whole item, so for them the closest are shown, however close they are, and Jev is not asked. Paths alone mean nothing.
    const means = await this.meant(known, asked), among = (id: string): boolean => !mine.has(id) && this.open(known, id) && !known.pieces.get(id)?.epic;
    const found = asked.flatMap((t, i) => this.like(known, t, t.id === "" && words.trim() === "" ? null : means[i], among, { least: t.id === "" ? NEAR / 4 : NEAR }).map((m) => ({ t, m })));
    await this.same.ask(found.filter(({ t }) => t.id !== "").map(({ t, m }) => ({ ...m, a: t, b: thing(m.id) })), ms);
    for (const { t, m } of found) {
      const into = (t.id !== "" || words.trim() !== "") && this.one(known, t, thing(m.id), apart, m.score) ? same : t.id === "" || goesWith(m) ? goes : null;
      if (into && nearness(into.get(m.id) ?? { score: -1 }) < nearness(m)) into.set(m.id, m);
    }
    const most = Math.max(MOST, Math.min(ids.length, MOST * 3)), best = (some: Iterable<Match>): Match[] => [...some].sort((a, b) => nearness(b) + inPlace(b) - nearness(a) - inPlace(a)).slice(0, most);
    const twins = best(same.values()), others = best([...goes.values()].filter((m) => !same.has(m.id))), hands = this.hands(), area = await this.areaOf(known), picked = [...ids, ...twins.map((m) => m.id), ...others.map((m) => m.id)];
    // What waits on one that cannot start cannot either.
    let start = picked;
    for (let was = 0; was !== start.length;) was = start.length, (start = start.filter((id) => this.free(known, id, hands, new Set(start))));
    const filesOf = (id: string): readonly string[] => known.alike.filesOf(thing(id)), waited = this.waited(known), twos = start.flatMap((a, i) => start.slice(i + 1).map((b): readonly [string, string] => [a, b]));
    // One task does what is one piece of work, and two that only partly ask for the same. Of those each goes with one other at the most, or a whole list would hang together by a thread.
    if (twos.length > 0) await inTurns(this.counting(known));
    const together = twos.filter(([a, b]) => this.one(known, thing(a), thing(b), apart)), paired = new Set(together.flat());
    for (const [a, b] of twos) if (!paired.has(a) && !paired.has(b) && !apart.has(pair(a, b)) && this.part(known, { a: thing(a), b: thing(b), score: known.alike.between(thing(a), thing(b)) })) together.push([a, b]), paired.add(a).add(b);
    return {
      look_the_same: twins.map((m) => this.seen(known, m, hands, area)), belong_with_it: others.map((m) => this.seen(known, m, hands, area)),
      waves: waves(start.map((id) => ({ id, files: filesOf(id), waitsOn: known.pieces.get(id)!.deps.filter((d) => d.open).map((d) => d.id), behind: waited.get(id) ?? 0 })), together),
      no_file_named: start.filter((id) => filesOf(id).length === 0),
      note: "Found by words, by meaning and by the files they name, so read an item before you take it in, and leave what does not fit. The waves are a first draft, and each entry is one task. One with several items does all of them: its brief names each, the first is its source, and the others are closed with close_done once it is live. Those under no_file_named do not say which file they change, so look in the code before you place them." + (this.wordsOnly(known) ? ` ${this.wordsOnly(known)}` : ""),
    };
  }

  /** An item as it is compared, also one that was done so long ago that nothing is compared with it. */
  private thing(known: Known, id: string): Thing {
    const { title, text, parent } = known.listed.get(id)!;
    return known.alike.things.get(id) ?? { id, title, text, parent };
  }

  private open(known: Known, id: string): boolean {
    return known.pieces.has(id) || ["open", "in_progress", "deferred"].includes(known.listed.get(id)!.status);
  }

  /** What new work is there already: open items, those that went live lately, and unfinished tasks here that finish no item. Jev is asked about what is gray, for as long as somebody can wait. */
  private async twins(known: Known, fresh: Thing, hands: ReadonlyMap<string, Hand>): Promise<Readonly<{ id: string; line: string }>[]> {
    const now = this.store.now(), found: { two: Two; id: string; line: string }[] = [], taken = takenIn(this.store);
    const moved = (id: string): boolean => homeOf(taken, id) !== id && known.pieces.has(homeOf(taken, id)), counts = (id: string): boolean => moved(id) || (!known.pieces.get(id)?.epic && (this.open(known, id) || lately(known.listed.get(id)!, now)));
    const tasks = this.store.all(`select t.id, t.title, t.brief from tasks t left join cars c on c.task = t.id where t.source is null and ${UNFINISHED}`).map((t) => ({ id: t.id as string, title: t.title as string, b: { id: `task:${t.id}`, title: t.title, text: withoutLists(t.brief) } as Thing }));
    const [mine, ...theirs] = await this.meant(known, [fresh, ...tasks.map((t) => t.b)]);
    for (const m of this.like(known, fresh, mine, counts)) {
      const i = known.listed.get(m.id)!, home = homeOf(taken, m.id), two: Two = { ...m, a: fresh, b: known.alike.things.get(m.id)! };
      // Its own words are compared too, since they are only a part of those of the one that it is in now.
      if (moved(m.id)) {
        found.push({ two, id: home, line: `${known.name}:${home} (open), "${known.listed.get(home)!.title}", which took in ${called(m.id)}, "${i.title}": ${because(m)}` });
        continue;
      }
      const hand = hands.get(`${known.name}:${m.id}`);
      found.push({ two, id: m.id, line: `${known.name}:${m.id} (${hand ? `${hand.is}, by ${hand.task}` : lately(i, now) ? `live since ${new Date(i.closedAt!).toISOString().slice(0, 10)}` : i.status.replace("_", " ")}), "${i.title}": ${because(m)}` });
    }
    const items = found.length, twos = tasks.map(({ b }, n): Two => ({ a: fresh, b, score: known.alike.between(fresh, b), close: mine && theirs[n] ? close(mine, theirs[n]) : 0 }));
    // One that its words or Jev have settled takes no place from one that only its meaning can bring to Jev.
    const nearest = new Set(twos.filter((t) => t.close! >= FAR && this.same.verdict(t).by === "words" && !this.same.verdict(t).one).sort((x, y) => y.close! - x.close!).slice(0, TASKS_MEANT));
    for (const [n, { id, title }] of tasks.entries()) found.push({ two: nearest.has(twos[n]) ? { ...twos[n], meant: true } : twos[n], id, line: `the task ${id}, "${title}"` });
    // Many tasks in hand take no question from the tracker's own items.
    await Promise.all([this.same.ask(found.slice(0, items).map((f) => f.two)), this.same.ask(found.slice(items).map((f) => f.two), undefined, TASKS)]);
    return found.map((f) => ({ ...f, v: this.same.verdict(f.two) })).filter((f) => f.v.one).sort((x, y) => (y.v.sure ?? y.two.score) - (x.v.sure ?? x.two.score)).filter((f, i, all) => all.findIndex((o) => o.id === f.id) === i).slice(0, MOST).map(({ id, line, v }) => ({ id, line: `${line}${how(v)}` }));
  }

  /** Holds work up for what it looks like, each time, until whoever asks says how it differs and names each of these by its id. So nobody goes on without a
      look, and what was said stands for the owner to read. The owner only has to press again. */
  private hold(title: string, ids: readonly string[], other: string, by: string, words: string): void {
    const key = `${title.trim().toLowerCase().replace(/\s+/g, " ")} / ${ids.toSorted().join(" ")}`;
    const on = by === "owner" ? this.store.one("select 1 from events where type = 'alike.held' and at >= ? and json_extract(data, '$.key') = ? and json_extract(data, '$.by') = 'owner'", this.store.now() - PRESSED_MS, key) !== undefined : other.trim().length >= 20 && ids.every((id) => names(other, id));
    this.store.event(on ? "alike.let-through" : "alike.held", ids[0], { key, title: title.slice(0, 200), items: ids, by, ...(other.trim() ? { why: other.trim().slice(0, 400) } : {}) });
    if (!on) throw new Refused([`${words}\n${by === "owner" ? "If it is other work, press again and it goes on" : `If it is other work, ask again with other_work: how it differs, in a sentence that names ${ids.length === 1 ? called(ids[0]) : "each of them"} by its id. The owner reads that beside the two`}`]);
  }

  /** A tracker that does not answer keeps nobody from starting work. It is written down that nothing was compared. */
  private async tried<T>(otherwise: T, look: (known: Known) => T | Promise<T>): Promise<T> {
    if (!this.works) return otherwise;
    let known: Known;
    try {
      known = await this.now();
    } catch (error) {
      console.error("new work was not compared with the tracker:", error);
      this.store.event("alike.not-checked", "service", { why: (error as Error).message.slice(0, 400) });
      return otherwise;
    }
    return look(known);
  }

  /** Holds up a new item that is there already. Gives what it was told of and goes on beside. */
  mayTrack({ title, text, other = "" }: Fresh, by: string): Promise<readonly string[]> {
    return this.tried<readonly string[]>([], async (known) => {
      const found = await this.twins(known, { id: "", title, text }, this.hands()), ids = found.map((f) => f.id);
      if (found.length > 0) this.hold(title, ids, other, by, `this looks like work that is there already:\n${found.map((f) => `- ${f.line}`).join("\n")}\nRead it first. If it is the same work, make no new item: set that one as the source, and put what is new here in the brief. If that one is live and something of it is still wrong, that is other work.`);
      return ids.filter((id) => known.listed.has(id));
    });
  }

  /** Holds up a plan: for an item that another task finishes, for one that is the same as one that another task has, here or in this plan, or that nobody takes in, and for a task without an item when there is one for it. */
  mayPlan(swarm: string | null, tasks: readonly TaskPlan[], other: string, by: string): Promise<void> {
    return this.tried<void>(undefined, async (known) => {
      const hands = this.hands(), prefix = `${known.name}:`, idOf = (source?: string): string | null => (source?.startsWith(prefix) && known.listed.has(source.slice(prefix.length)) ? source.slice(prefix.length) : null), title = (t: TaskPlan): string => t.title || t.brief.trim().split("\n")[0];
      const here = swarm === null ? [] : this.store.all("select source from tasks where swarm = ? and state != 'dropped' and source is not null", swarm).map((t) => t.source as string);
      const mine = new Map(tasks.flatMap((t) => { const id = idOf(t.source); return id ? [[id, t.key] as const] : []; })), planned = [...mine.keys(), ...here.flatMap((s) => idOf(s) ?? [])];
      const apart = this.apartNow(), lines: string[] = [], ids = new Set<string>(), twos: { two: Two; key: string; m: Match }[] = [];
      const things = [...mine.keys()].map((id) => this.thing(known, id)), means = await this.meant(known, things);
      for (const [n, a] of things.entries()) for (const m of this.like(known, a, means[n], (o) => known.pieces.has(o) && !known.pieces.get(o)!.epic && !apart.has(pair(a.id, o)), { from: MEANT, most: PAIRED, open: true }))
        if (!twos.some(({ two }) => two.a.id === m.id && two.b.id === a.id)) twos.push({ two: { ...m, a, b: known.alike.things.get(m.id)! }, key: mine.get(a.id)!, m });
      await this.same.ask(twos.map((t) => t.two));
      const same = twos.map((t) => ({ ...t, v: this.same.verdict(t.two) })).filter((t) => t.v.one);
      for (const { two: { a }, key, m, v } of same) {
        const taken = mine.get(m.id), hand = hands.get(`${prefix}${m.id}`);
        ids.add(m.id), lines.push(`- ${key} finishes ${called(a.id)}, which looks the same as ${called(m.id)}, "${known.listed.get(m.id)!.title}", ${taken ? `which ${taken} finishes` : hand ? `${hand.is} by ${hand.task}` : "which no task takes in"}: ${because(m)}${how(v)}`);
      }
      // An item is set on the task that finishes it and on no other, since the first of two that lands would close it.
      for (const [n, t] of tasks.entries()) {
        const id = idOf(t.source), hand = hands.get(t.source ?? ""), twice = tasks.slice(0, n).find((o) => o.source === t.source);
        if (id && (twice || (hand && hand.is !== "stopped"))) ids.add(id), lines.push(`- ${t.key} finishes ${called(id)}, which ${twice ? `${twice.key} finishes too` : `is ${hand!.is} by ${hand!.task} already`}. An item is the source of its last task only`);
      }
      // Where all work is in the tracker, a task without an item is a step on the way to one that has it.
      if (planned.length === 0 && !this.sources.tracks && !tasks.some((t) => t.source)) for (const t of tasks) for (const f of await this.twins(known, { id: "", title: title(t), text: withoutLists(t.brief) }, hands)) ids.add(f.id), lines.push(`- ${t.key} looks the same as ${f.line}`);
      if (lines.length === 0) return;
      this.hold(tasks.map(title).join(" + ").slice(0, 300), [...ids], other, by, `this looks like work that is there already:\n${lines.join("\n")}${by === "owner" ? "" : "\nRead both first. If they are one piece of work, let one task do all that both ask for, name both in its brief, and tell the owner that the Work page can combine them. What is being built already is not built again."}`);
      // It is not asked about these again. They stay on the owner's list all the same.
      if (by !== "owner") for (const { two: { a, b } } of same) await this.apart([a.id, b.id], other, by);
    });
  }

  /** The open items near a plan that none of its tasks finishes, for whoever made it, or null. They cost least while the same files are open. */
  beside(tasks: readonly TaskPlan[], swarm: string | null): Promise<string | null> {
    return this.tried<string | null>(null, async (known) => {
      const hands = this.hands(), prefix = `${known.name}:`, sources = new Set([...tasks.map((t) => t.source), ...(swarm === null ? [] : this.store.all("select source from tasks where swarm = ? and source is not null", swarm).map((t) => t.source as string))]), area = await this.areaOf(known);
      const found = new Map<string, { m: Match; key: string }>();
      const all = tasks.flatMap((t) => { const item = known.alike.things.get(t.source?.slice(prefix.length) ?? ""); return [...(item ? [{ t, item, it: item }] : []), { t, item, it: { id: "", title: t.title, text: [withoutLists(t.brief), ...t.files.filter((f) => f !== "**")].join("\n") } as Thing }]; }), means = await this.meant(known, all.map((a) => a.it));
      for (const [n, { t, item, it }] of all.entries())
        for (const m of this.like(known, it, means[n], (id) => !sources.has(`${prefix}${id}`) && id !== item?.parent && this.free(known, id, hands))) if (goesWith(m) && nearness(found.get(m.id)?.m ?? { score: -1 }) < nearness(m)) found.set(m.id, { m, key: t.key });
      const best = [...found.values()].sort((a, b) => inPlace(b.m) - inPlace(a.m) || nearness(b.m) - nearness(a.m)).slice(0, MOST);
      if (best.length === 0) return null;
      return `Open items that belong near this work, and that no task here finishes:\n${best.map(({ m, key }) => `- ${prefix}${m.id}, "${known.listed.get(m.id)!.title}"${area(m.id) ? ` (${area(m.id)})` : ""}, near ${key}: ${because(m)}`).join("\n")}\nRead those that may fit. One that changes the same files costs least now: put it in that task, or give it a task built on that one. Take in nothing that holds up what must be released first.`;
    });
  }

  /** For each of these items the ones that look the same and those that belong with it, by their ids, for a list of work that may start. */
  async marks(ids: readonly string[], most = 4): Promise<ReadonlyMap<string, Readonly<{ looks_the_same_as?: readonly string[]; belongs_with?: readonly string[] }>>> {
    const known = await this.now(), apart = this.apartNow(), hands = this.hands();
    return new Map(ids.filter((id) => known.alike.things.has(id)).map((id) => {
      const t = known.alike.things.get(id)!, all = this.like(known, t, known.means.numbers.get(id) ?? null, (o) => known.pieces.has(o) && !known.pieces.get(o)!.epic, { from: MEANT, most: PAIRED, open: true }), same = all.filter((m) => this.one(known, t, known.alike.things.get(m.id)!, apart, m.score));
      const goes = all.filter((m) => !same.includes(m) && goesWith(m) && this.free(known, m.id, hands)).slice(0, most);
      return [id, { ...(same.length > 0 ? { looks_the_same_as: same.slice(0, most).map((m) => m.id) } : {}), ...(goes.length > 0 ? { belongs_with: goes.map((m) => m.id) } : {}) }];
    }));
  }

  /** The words under what the owner picked on the Work page: what belongs near it, and a first draft of its waves. */
  async pressed(ids: readonly string[]): Promise<string> {
    if (!this.works) return "";
    try {
      const { look_the_same, belong_with_it, waves } = await this.near({ items: ids }, { some: true, ms: 2000 }), line = (s: Seen): string => `- ${s.id}, "${s.title}" (${s.task ? `${s.status}, by ${s.task}` : s.free ? "free" : `${s.status}, cannot start now`}): ${s.why}`;
      return look_the_same.length + belong_with_it.length === 0 ? "" : `\n\n# Near these, and not picked\n\nFound by Hamlet. Read those that may fit, and take one in where it is the same work or changes the same files. Leave the rest.\n${[...look_the_same.map((s) => `${line(s)}. It looks like the same work`), ...belong_with_it.map(line)].join("\n")}\n\nA first draft of the waves with them, each task in brackets: ${waves.map((w, i) => `${i + 1}. ${w.map((t) => `[${t.items.join(" and ")}]`).join(" ")}`).join("; ")}`;
    } catch (error) {
      console.error("what belongs near the picked items:", error);
      return "";
    }
  }

  /** Said when places are free: the groups nobody was told of yet. */
  async news(): Promise<string> {
    if (!this.works) return "";
    const key = (g: Group): string => g.items.map((i) => i.id).toSorted().join(" "), groups = (await this.groups(60_000)).groups.filter((g) => !g.part), told = new Set<string>(JSON.parse(this.store.setting("alike.told") ?? "[]")), fresh = groups.filter((g) => !told.has(key(g)));
    if (fresh.length === 0) return "";
    this.store.set("alike.told", JSON.stringify(groups.map(key)));
    return `\n\nItems that look like one piece of work, new since you were last told: ${fresh.length} ${fresh.length === 1 ? "group" : "groups"}${fresh.length > MOST ? `, of which the first ${MOST} are here and all are in similar_items` : ""}. They are on the Work page, where the owner combines them or keeps them apart. Tell the owner in one line that they are there.\n${fresh.slice(0, MOST).map((g) => `- ${g.items.map((i) => `${called(i.id)} "${i.title}"`).join(" and ")}: ${g.why}`).join("\n")}`;
  }
}
