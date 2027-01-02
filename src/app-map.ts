// The map of the app: what is open, being worked on and done in each part of it, and which parts each piece of work in hand
// touches. An item counts in one part only, so that the parts add up to the whole, and names the others that its files are
// in. Work in hand shows in every part it touches. The list of parts is the project's own. For an app that has none yet, its
// folders stand in, and the orchestrator reads the app and writes the list when the owner asks for it. With a tracker of ten
// thousand items all of it is done a little at a time, and an item is placed again only when something of it changed.
import type { Part, Tally } from "./areas.ts";
import { inTurns } from "./alike.ts";
import type { Tools } from "./control.ts";
import { Refused, type Engine } from "./engine.ts";
import { UNFINISHED, type Gather } from "./gather.ts";
import { ALONE, holdsPart, keyOf, PART, partOf, placed, setAside, type Area, type Piece } from "./order.ts";
import { touches } from "./overlap.ts";
import { fromFolders, isCode } from "./folders.ts";
import { layoutProblems, Places, topOf, type Layout, type Placed, type Said, type Wrote } from "./places.ts";
import type { Repo } from "./repo.ts";
import { calledPart, handOf, type Listed, type Sources } from "./sources.ts";
import type { Store } from "./store.ts";

/** Who the tracker says has an item that Hamlet itself has in hand. */
const HARNESS = "harness";

/** Where the work on an open item stands: what Hamlet does with it, `begun` when somebody else has it in hand, `ready` when it could start now, `waits` when
    something else has to be done first, and `aside` when it was put off. */
export type Stands = "going" | "stuck" | "built" | "begun" | "ready" | "waits" | "aside";
/** What one part holds. `lately` is what went live in the last days, `live` the work in hand that touches it, by its place in the list of that, and `up` how much of what is left to start
    (`ready` and `waits`) is up next, for each of the owner's areas that has some of it. */
export type Count = Tally & Readonly<{ at: string; name: string; begun: number; aside: number; lately: number; up: readonly (readonly [area: number, ready: number, waits: number])[]; live: readonly number[] }>;
/** One of the owner's areas, in their order, with what is left to start in it. What is in two of them counts in the first, as when work is taken. `part` is the part of the app that it is, and
    `gone` whether that is there no more. `kind` is what it is else: an epic or what has parts as one does, one item, or several. `before` is how much of it is in none of these, and has to be done
    first for what is. `hand` is how much of it is being worked on, and `above` how much of what is left to start counts in an area before this one. */
export type Up = Readonly<{ name: string; items: readonly string[]; by: string | null; part: string | null; gone: boolean; kind: "part" | "epic" | "item" | "several"; ready: number; waits: number; before: readonly [ready: number, waits: number]; hand: number; above: number }>;
/** A piece of work in hand: its task, the item it finishes, the outermost epic that this is in, where it stands, the part it is about and all that it touches. */
export type Live = Readonly<{ task: string; title: string; item: string | null; epic: string | null; state: string; stands: Exclude<Stands, "begun" | "ready" | "waits" | "aside"> | "planned"; at: string | null; touches: readonly string[] }>;
/** The whole map. `loose` is what no sign places, and `begun` what somebody has in hand outside Hamlet, the latest first. `named` is who names the parts: the project's own file, Hamlet after it read
    the app, or nobody, so that they are its folders. `file` is whether the project has a list of its own, which counts only as long as Hamlet wrote none. `epics` is the same work once more, by the
    outermost epic that each item is in, `apart` what is in none, and `landed` the epic of each task that went live in the last days. */
export type AppView = Readonly<{ next: readonly Up[]; parts: readonly (Count & Readonly<{ parts: readonly Count[] }>)[]; loose: Count; epics: readonly Count[]; apart: Count; landed: Readonly<Record<string, string>>; live: readonly Live[]; begun: readonly Readonly<{ id: string; title: string; at: string | null }>[]; named: "project" | "hamlet" | "folders"; file: boolean; tracker: string | null; days: number; at: number }>;
export type InPart = Readonly<{ id: string; title: string; at: string | null; stands: Stands; task: string | null; priority: number | null; next: number | null; by: Placed["by"]; also: readonly string[]; epic: Readonly<{ id: string; title: string }> | null; status: string }>;
/** One part from near: its open items, those from elsewhere that touch it, and what went live there in the last days. `next` is the area of the owner's that an item is up next in. */
export type PartView = Readonly<{ at: string; open: readonly InPart[]; near: readonly InPart[]; done: readonly Readonly<{ id: string; title: string; task: string | null; closed: number }>[] }>;
/** One item from near, for its popup: where its work stands, or null once it is closed, what it waits for, itself or by what it is in, and the parts it can be put in. */
export type ItemView = Omit<InPart, "stands"> & Readonly<{ stands: Stands | null; waits: readonly Readonly<{ id: string; title: string }>[]; parts: readonly Readonly<{ at: string; name: string; parts: readonly Readonly<{ at: string; name: string }>[] }>[] }>;

/** An epic from near, or several items that are one area: what is in each epic inside, and the items that are in none of those. `path` is what it is in itself, the outermost first. */
export type EpicView = Omit<PartView, "near"> & Readonly<{ name: string; path: readonly Readonly<{ at: string; name: string }>[]; parts: readonly Count[] }>;

const DAYS = 14, LATELY_MS = DAYS * 86_400_000, PLACE = "place.", PARTS = "parts";
/** Where the parts are kept by which work was sorted last, so that what names one of them can follow its code, also over a restart. */
const LAST = "parts.last";
/** Where the parts are kept that are in the list no more while an area or something put by hand still names one, so that these find their code again in a part that is named later. */
const GONE = "parts.gone";
/** With so much of a whole part's code in one smaller part, that is what it is now. */
const NEARLY = 0.9;
/** How long somebody else's claim counts as work in hand when nothing of the item changes, as long as it holds against being taken over (sources.ts). */
const BEGUN_MS = 2 * 86_400_000;
/** How long after a change is live the tracker may still show its item as open. */
const TOLD_MS = 86_400_000;
/** How many of what touches it from elsewhere one part shows, and how many lines a model is told. */
const NEAR = 60, TOLD = 80;
/** How the address of an epic's board begins, with its id after it. Several items that are one area have a + between them. */
const EPIC = "epic:";
/** And that of what one of the owner's areas waits for, with what the area is made of after it. */
const BEFORE = "before:";
const ORDER: readonly string[] = ["going", "stuck", "built", "planned"];
/** A heading in front of a title that was cut from the first line of what is to be done, such as GOAL. */
const HEADED = /^[A-Z]{3,}[.:]\s+/;

/** A file that more of the items name than this is in a standing line of theirs, and says nothing of any one of them. With fewer items than ENOUGH nothing is. */
const STANDING = 0.25, ENOUGH = 60;

/** What was worked out of an item, for as long as nothing of it changes. */
type Kept = { readonly text: string; readonly wrote: Wrote; said: Said; title?: string; signs?: string; placed?: Placed };
type Read = Awaited<ReturnType<Gather["tracker"]>>;
/** `over` is what has something in it that is not closed: that stands for it, so it counts for nothing itself. */
type Sorted = Readonly<{ of: Read; places: Places; moved: string; at: ReadonlyMap<string, Placed>; over: ReadonlySet<string> }>;

export class AppMap {
  private readonly store: Store;
  private readonly sources: Sources;
  private readonly gather: Pick<Gather, "works" | "tracker" | "forget">;
  private readonly repo: Pick<Repo, "listMain">;
  private readonly project: Layout | null;
  private written: Readonly<{ text: string; layout: Layout }> | null = null;
  private places: Readonly<{ files: readonly string[]; by: Layout | null; places: Places }> | null = null;
  private kept = new Map<string, Kept>();
  private last: Sorted | null = null;
  /** The parts that what names one was brought up to last. */
  private followed: Places | null = null;
  /** Items that the tracker gave as open and its list of all did not have, though it was read anew for them. */
  private unlisted = new Set<string>();
  private sorting: Promise<unknown> = Promise.resolve();

  /** `layout` is what the project says of its parts. Without one its folders stand for them. */
  constructor(engine: Engine, sources: Sources, gather: Pick<Gather, "works" | "tracker" | "forget">, repo: Pick<Repo, "listMain">, layout: Layout | null) {
    this.store = engine.store;
    this.sources = sources;
    this.gather = gather;
    this.repo = repo;
    this.project = layout;
  }

  /** The list of parts that Hamlet wrote, or else the project's own, or null when nobody named them. */
  private get layout(): Layout | null {
    const text = this.store.setting(PARTS);
    if (!text) return this.project;
    if (this.written?.text !== text) this.written = { text, layout: JSON.parse(text) };
    return this.written!.layout;
  }

  /** The parts for these files. A list that holds the same files as the last one changes nothing, and it is read again with every task that is planned. */
  private placesFor(files: readonly string[]): Places {
    const by = this.layout, was = this.places;
    if (was && was.by === by && (was.files === files || (was.files.length === files.length && was.files.every((f, i) => f === files[i])))) return was.places;
    this.places = { files, by, places: new Places(by ?? fromFolders(files), files) };
    return this.places.places;
  }

  private moved(): ReadonlyMap<string, string> {
    return new Map(this.store.all("select key, value from settings where key like ?", `${PLACE}%`).map((r) => [r.key.slice(PLACE.length) as string, r.value as string]));
  }

  /** Every item with its part. Whoever asks while it is being worked out waits for that, and then finds it done. */
  private sorted(): Promise<Sorted> {
    const mine = this.sorting.then(() => this.sort());
    return (this.sorting = mine.catch(() => {})), mine;
  }

  private async sort(): Promise<Sorted> {
    const of: Read = this.gather.works ? await this.gather.tracker() : { name: "", listed: new Map(), pieces: new Map(), code: { files: await this.repo.listMain().catch(() => this.places?.files ?? []) } };
    const places = this.placesFor(of.code.files ?? []);
    if (this.followed !== places && this.store.tx(() => this.follow()) !== null) this.reorder();
    const by = this.moved(), moved = JSON.stringify([...by]), was = this.last;
    if (was?.of === of && was.places === places && was.moved === moved) return was;
    // A list of parts that somebody wrote says the same whatever is on main. Only which file a bare name means may be another then.
    const same = was?.places === places, before = same || (was && !places.layout.folders && was.places.layout === places.layout) ? this.kept : new Map<string, Kept>(), kept = new Map<string, Kept>(), at = new Map<string, Placed>(), known = new Set(places.all), touched = this.touched(of.name), items = [...of.listed.values()], naming = new Map<string, number>();
    await inTurns((function* (): Generator<void, void> {
      for (const { id, text } of items) {
        const had = before.get(id), wrote = had?.text === text ? had.wrote : places.written(text), one: Kept = had?.text !== text ? { text, wrote, said: places.known(wrote) } : same ? had : { ...had, said: places.known(wrote) };
        for (const f of one.said.files) naming.set(f, (naming.get(f) ?? 0) + 1);
        kept.set(id, one), yield;
      }
    })());
    const standing = new Set(items.length < ENOUGH ? [] : [...naming].filter(([, n]) => n > STANDING * items.length).map(([f]) => f));
    const one = (i: Listed, up: string | null): Placed => {
      const had = kept.get(i.id)!, files = had.said.files.filter((f) => !standing.has(f)), changed = touched?.get(i.id) ?? [], signs = JSON.stringify([i.labels ?? [], files, changed, up]), own = by.get(i.id);
      if (had.title !== i.title || had.signs !== signs) [had.title, had.signs, had.placed] = [i.title, signs, places.of({ title: i.title, text: i.text, said: { ...had.said, files }, labels: i.labels, changed }, up)];
      const placed = had.placed!;
      return own !== undefined && known.has(own) ? { at: own, by: "owner", also: [...new Set([placed.at, ...placed.also])].filter((x): x is string => x !== null && x !== own) } : placed;
    };
    await inTurns((function* (): Generator<void, void> {
      for (const item of items) {
        // What is above it is placed first, since an item that says nothing of itself is where its epic is.
        const line: Listed[] = [];
        for (let i: Listed | undefined = item; i && !at.has(i.id) && !line.includes(i); i = of.listed.get(parentOf(of, i.id) ?? "")) line.push(i);
        for (const i of line.reverse()) at.set(i.id, one(i, at.get(parentOf(of, i.id) ?? "")?.at ?? null)), yield;
      }
    })());
    this.kept = kept;
    return (this.last = { of, places, moved, at, over: new Set(items.flatMap((i) => (i.status === "closed" ? [] : [parentOf(of, i.id) ?? [], ...(of.pieces.get(i.id)?.above?.map((a) => a.id) ?? [])].flat()))) });
  }

  /** The files that the work on each item has changed. What a task is only to change does not count: an item that is up next by its words would leave that place by being planned. */
  private touched(name: string): ReadonlyMap<string, readonly string[]> {
    const all = new Map<string, string[]>();
    for (const t of this.store.all("select t.source, c.paths from tasks t join commits c on c.task = t.id where t.source like ? and t.state != 'dropped' order by t.rowid", `${name}:%`)) { const id = t.source.slice(name.length + 1); all.set(id, [...new Set([...(all.get(id) ?? []), ...JSON.parse(t.paths)])]); }
    return all;
  }

  /** The work in hand, what is being built first, with every part that it touches. */
  private live(sorted: Sorted): Live[] {
    const { of, places, at } = sorted, prefix = `${of.name}:`, rows = this.store.all(`select t.id, t.title, t.source, t.state, t.files, t.brief, c.state car, m.paths from tasks t left join cars c on c.task = t.id left join commits m on m.task = t.id where ${UNFINISHED} order by t.rowid`);
    return rows.map((t): Live => {
      const item = of.name !== "" && t.source?.startsWith(prefix) ? t.source.slice(prefix.length) : null, placed = item === null ? undefined : at.get(item), changed: string[] = t.paths ? JSON.parse(t.paths) : [];
      const files = places.ofFiles(t.state === "done" && changed.length > 0 ? changed : [...touches(JSON.parse(t.files), t.brief), ...changed]), main = placed?.at ?? files[0] ?? places.of({ title: t.title, text: t.brief, said: places.read(t.brief) }).at, all = [...new Set([...(main === null ? [] : [main]), ...files])];
      // A whole part says less than a smaller one of it that is there as well.
      return { task: t.id, title: places.bare(of.listed.get(item ?? "")?.title ?? t.title).replace(HEADED, ""), item, epic: item === null ? null : epicAbove(sorted, item), state: t.state === "done" ? t.car ?? "done" : t.state, stands: handOf(t.state, t.car) ?? "planned", at: main, touches: all.filter((a) => a === main || a.includes("/") || !all.some((b) => b.startsWith(`${a}/`))) };
    }).sort((a, b) => ORDER.indexOf(a.stands) - ORDER.indexOf(b.stands));
  }

  /** Where each item stands that is not closed and has nothing open inside it. An epic is the sum of what is in it. */
  private standing({ of, over }: Sorted, live: readonly Live[]): Map<string, Stands> {
    const inHand = new Map([...foremost(live)].map(([id, n]) => [id, live[n].stands])), ended = of.name === "" ? new Map<string, never>() : this.sources.hands(of.name), now = this.store.now(), out = new Map<string, Stands>();
    /** What holds an item: itself or anything it is in was put off, or waits for something open. */
    const held = (piece: Piece): "aside" | "waits" | null => {
      let waits = false;
      for (let p: Piece | undefined = piece, seen = new Set<string>(); p && !seen.has(p.id); p = of.pieces.get(p.parent ?? "")) {
        if (setAside(p)) return "aside";
        seen.add(p.id), (waits ||= p.deps.some((d) => d.open));
      }
      return waits ? "waits" : null;
    };
    /** Whether what was built for it is still on its way. Once that is live the tracker is told, so an item that is open later than that is open again. */
    const landing = (i: Listed): boolean => {
      const live = ended.get(i.id) !== "built" ? null : (this.store.one("select max(e.at) at from events e join tasks t on t.id = e.ref where e.type = 'car.live' and t.source = ?", `${of.name}:${i.id}`)?.at ?? null);
      return ended.get(i.id) === "built" && (live === null || (now - live < TOLD_MS && (i.touched ?? 0) <= live));
    };
    for (const i of of.listed.values()) {
      const p = of.pieces.get(i.id), mine = inHand.get(i.id);
      // What is planned in Hamlet is not put off, though the tracker may say so for as long as Hamlet has it.
      if (over.has(i.id)) continue;
      if (p === undefined) { if (!["closed", "open", "in_progress"].includes(i.status)) out.set(i.id, mine === "planned" ? "ready" : mine ?? "aside"); continue; }
      // What Hamlet filed or planned itself is nobody else's, though the tracker says that it was begun.
      const begun = mine === undefined && p.assignee !== HARNESS && p.status === "in_progress" && (i.touched === undefined || i.touched === null || now - i.touched < BEGUN_MS);
      // A task that has ended holds nothing up any more: what it built is on its way out, or the item is open again.
      const holds = held(p);
      out.set(i.id, mine !== undefined && mine !== "planned" ? mine : mine === undefined && landing(i) ? "built" : begun ? "begun" : mine === "planned" && holds === "aside" ? "ready" : holds ?? "ready");
    }
    return out;
  }

  /** The whole map: each part with its smaller parts, what is unsorted, and the work in hand. */
  async view(): Promise<AppView> {
    const sorted = await this.sorted(), { of, places, at, over } = sorted, live = this.live(sorted), stands = this.standing(sorted, live), now = this.store.now(), known = new Set(places.all);
    const counts = new Map([...places.all, ""].map((a) => [a, empty(a, a.split("/").at(-1)!)]));
    /** Counts it where it is, and in the part that this is in. */
    const add = (a: string | null, each: (c: Sum) => void): void => new Set(a === null ? [""] : [a, topOf(a)]).forEach((x) => counts.has(x) && each(counts.get(x)!));
    const epics = new Map<string | null, Sum>([[null, empty(EPIC, "In no epic")]]);
    /** Counts it in the outermost epic that it is in. */
    const inEpic = (id: string | null, each: (c: Sum) => void): void => { if (!epics.has(id)) epics.set(id, empty(`${EPIC}${id}`, places.bare(of.listed.get(id!)!.title))); each(epics.get(id)!); };
    const both = (id: string, each: (c: Sum) => void): void => (add(at.get(id)?.at ?? null, each), inEpic(epicAbove(sorted, id), each));
    for (const [id, s] of stands) both(id, (c) => c[s]++);
    const { areas, within, before, holds } = this.chosen(sorted), chosen = areas.map(() => ({ ready: 0, waits: 0, before: [0, 0] as [number, number], hand: 0, above: 0 }));
    for (const [id, s] of stands) {
      const n = within(id);
      if (n === null || s === "aside") continue;
      if (s !== "ready" && s !== "waits") { if (!before(id)) chosen[n].hand++; continue; }
      chosen[n][s]++, before(id) && chosen[n].before[s === "ready" ? 0 : 1]++, both(id, (c) => upNext(c, n, s));
      for (let m = n + 1; m < areas.length; m++) if (holds(m, id)) chosen[m].above++;
    }
    const next = areas.map(({ name, items, by }, n): Up => { const part = partOf(items[0]), one = of.listed.get(items[0]); return { name, items, by, part, gone: part !== null && !known.has(whole(part)), kind: part !== null ? "part" : items.length > 1 ? "several" : one?.epic || over.has(items[0]) ? "epic" : "item", ...chosen[n] }; });
    for (const i of of.listed.values()) if (i.status === "closed" && i.live && !i.epic) both(i.id, (c) => (c.done++, i.closedAt !== null && now - i.closedAt < LATELY_MS && c.lately++));
    live.forEach((l, n) => new Set(l.touches.length === 0 ? [""] : l.touches.flatMap((a) => [a, topOf(a)])).forEach((a) => counts.get(a)?.live.push(n)));
    const landed: Record<string, string> = {};
    for (const t of of.name === "" ? [] : this.store.all("select t.id, t.source from tasks t join cars c on c.task = t.id join events e on e.ref = t.id and e.type = 'car.live' where c.state = 'landed' and t.source like ? and e.at > ?", `${of.name}:%`, now - LATELY_MS)) {
      const epic = epicAbove(sorted, t.source.slice(of.name.length + 1));
      if (epic !== null) landed[t.id] = epic, inEpic(epic, () => {});
    }
    live.forEach((l, n) => inEpic(l.epic, (c) => c.live.push(n)));
    const shown = new Set(Object.values(landed)), apart = epics.get(null)!;
    return { epics: [...epics].filter(([id, c]) => id !== null && (shown.has(id) || c.live.length + c.going + c.stuck + c.built + c.begun + c.ready + c.waits + c.aside + c.lately > 0)).map(([, c]) => c), apart, landed, next, parts: places.layout.parts.map((p) => ({ ...counts.get(p.name)!, parts: (p.parts ?? []).map((s) => counts.get(`${p.name}/${s.name}`)!) })), loose: { ...counts.get("")!, name: "Not sorted" }, live, begun: [...stands].filter(([, s]) => s === "begun").map(([id]) => of.listed.get(id)!).sort((a, b) => (b.touched ?? 0) - (a.touched ?? 0)).map((i) => ({ id: i.id, title: places.bare(i.title), at: at.get(i.id)?.at ?? null })), named: this.layout === null ? "folders" : this.layout === this.project ? "project" : "hamlet", file: this.project !== null, tracker: of.name || null, days: DAYS, at: now };
  }

  /** The owner's areas in their order, the one that an open item counts in, which is the first that it is in or that waits for it, whether it is there only since it has to be done before, and whether an
      area has it at all. */
  private chosen({ of, at, over }: Sorted): Readonly<{ areas: readonly Area[]; within: (id: string) => number | null; before: (id: string) => boolean; holds: (area: number, id: string) => boolean }> {
    const areas = of.name === "" ? [] : this.sources.areas();
    if (areas.length === 0) return { areas, within: () => null, before: () => false, holds: () => false };
    const { at: in_, inside } = placed([...of.pieces.values()].map((p) => ({ ...p, part: over.has(p.id) ? undefined : at.get(p.id)?.at ?? undefined })), areas), within = (id: string): number | null => { const n = in_.get(id) ?? -1; return n < 0 ? null : n; };
    return { areas, within, before: (id) => { const n = within(id); return n !== null && !inside[n].has(id); }, holds: (area, id) => inside[area].has(id) };
  }

  /** One part from near, or with no name what is unsorted. A whole part gives only what is in none of its smaller ones. */
  async part(name: string): Promise<PartView> {
    const sorted = await this.sorted(), { of, places, at } = sorted, live = this.live(sorted), stands = this.standing(sorted, live), here = name === "" ? null : name;
    if (here !== null && !places.all.includes(here)) throw new Refused([`there is no part ${name.slice(0, 80)}`]);
    const shown = this.shown(sorted, live, here === null);
    const open = [...stands].filter(([id]) => (at.get(id)?.at ?? null) === here), near = here === null ? [] : [...stands].filter(([id, s]) => s !== "aside" && at.get(id)?.also.includes(here));
    return { at: name, open: sortedBy(open.map(([id, s]) => shown(id, s))), near: sortedBy(near.map(([id, s]) => ({ ...shown(id, s), title: of.listed.get(id)!.title }))).slice(0, NEAR), done: this.finished(sorted, [...of.listed.values()].filter((i) => (at.get(i.id)?.at ?? null) === here)) };
  }

  /** What of these went live in the last days, the latest first. */
  private finished({ of, places }: Sorted, items: readonly Listed[]): PartView["done"] {
    const now = this.store.now();
    return items.filter((i) => i.status === "closed" && i.live && !i.epic && i.closedAt !== null && now - i.closedAt < LATELY_MS).sort((a, b) => b.closedAt! - a.closedAt!).map((i) => ({ id: i.id, title: places.bare(i.title), task: this.finishedBy(of, i.id), closed: i.closedAt! }));
  }

  /** The task here whose change finished it, if one did. */
  private finishedBy(of: Read, id: string): string | null {
    return (this.store.one("select id from tasks where source = ? and state = 'done' order by rowid desc limit 1", `${of.name}:${id}`)?.id as string | undefined) ?? null;
  }

  /** One item from near, open or closed. */
  async item(written: string): Promise<ItemView> {
    const sorted = await this.sorted(), { of, places } = sorted, id = this.sources.idOf(written);
    if (!of.listed.has(id)) throw new Refused([`${id.slice(0, 80)} is not in the tracker`]);
    const live = this.live(sorted), stands = this.standing(sorted, live).get(id) ?? null, { stands: _, ...i } = this.shown(sorted, live, false)(id, stands ?? "begun"), waits = new Set<string>();
    for (let p = of.pieces.get(id), seen = new Set<string>(); p && !seen.has(p.id); p = of.pieces.get(p.parent ?? "")) seen.add(p.id), p.deps.forEach((d) => d.open && waits.add(d.id));
    return { ...i, task: i.task ?? this.finishedBy(of, id), stands, waits: [...waits].map((w) => ({ id: w, title: places.bare(of.listed.get(w)?.title ?? w) })), parts: places.layout.parts.map((p) => ({ at: p.name, name: p.name, parts: (p.parts ?? []).map((s) => ({ at: `${p.name}/${s.name}`, name: s.name })) })) };
  }

  /** What an address of the board asks for: an epic, what has to be done before one of the owner's areas, or a part. */
  near(at: string): Promise<PartView | EpicView> {
    return at.startsWith(BEFORE) ? this.before(at, at.slice(BEFORE.length)) : at === EPIC ? this.apart() : at.startsWith(EPIC) ? this.epic(at.slice(EPIC.length).split("+").map((id) => this.sources.idOf(id))) : this.part(at);
  }

  /** What is in no epic. */
  private async apart(): Promise<PartView> {
    const sorted = await this.sorted(), live = this.live(sorted), shown = this.shown(sorted, live, false), none = (id: string): boolean => epicAbove(sorted, id) === null;
    return { at: EPIC, open: sortedBy([...this.standing(sorted, live)].filter(([id]) => none(id)).map(([id, s]) => shown(id, s))), near: [], done: this.finished(sorted, [...sorted.of.listed.values()].filter((i) => none(i.id))) };
  }

  /** What an area waits for that is in none of its items or parts. An area that is there no more waits for nothing. */
  private async before(at: string, key: string): Promise<PartView> {
    const sorted = await this.sorted(), live = this.live(sorted), { areas, within, before } = this.chosen(sorted), n = areas.findIndex((a) => keyOf(a) === key), shown = this.shown(sorted, live, false);
    return { at, open: sortedBy([...this.standing(sorted, live)].filter(([id, s]) => (s === "ready" || s === "waits") && within(id) === n && before(id)).map(([id, s]) => shown(id, s))), near: [], done: [] };
  }

  /** An epic from near, or several items that are one area of the owner's, wherever in the app each thing in them is. An epic inside it is a step of its own. */
  async epic(ids: readonly string[]): Promise<EpicView> {
    const sorted = await this.sorted(), { of, places } = sorted, lost = ids.filter((id) => !of.listed.has(id));
    if (ids.length === 0 || lost.length > 0) throw new Refused([`${lost.join(", ") || "nothing"} is not in the tracker`]);
    const live = this.live(sorted), stands = this.standing(sorted, live), shown = this.shown(sorted, live, false), { within } = this.chosen(sorted), inside = await this.sources.inside(ids), kids = Map.groupBy(inside, (p) => p.parent), name = (id: string): string => places.bare(of.listed.get(id)?.title ?? id);
    const under = (id: string): string[] => { const all = new Set<string>(); for (const more = [id]; more.length > 0;) { const x = more.pop()!; if (!all.has(x)) all.add(x), more.push(...(kids.get(x) ?? []).map((k) => k.id)); } return [...all]; };
    const tops = ids.length > 1 ? [...ids] : (kids.get(ids[0]) ?? []).map((k) => k.id), now = this.store.now(), handed = foremost(live);
    const count = (id: string, its: readonly string[]): Sum => {
      const c = empty(`${EPIC}${id}`, name(id));
      for (const x of its) {
        const s = stands.get(x), i = of.listed.get(x), n = within(x);
        if (s !== undefined) (c[s]++, n !== null && (s === "ready" || s === "waits") && upNext(c, n, s));
        if (i?.status === "closed" && i.live && !i.epic) c.done++, i.closedAt !== null && now - i.closedAt < LATELY_MS && c.lately++;
        if (handed.has(x)) c.live.push(handed.get(x)!);
      }
      return c;
    };
    const path: { at: string; name: string }[] = [];
    if (ids.length === 1) for (let up = parentOf(of, ids[0]), seen = new Set(ids); up && !seen.has(up); up = parentOf(of, up)) { seen.add(up); if (of.listed.has(up)) path.unshift({ at: `${EPIC}${up}`, name: name(up) }); }
    // One that has nothing open in it any more, or never had, is a piece of work itself.
    const alone = [...(ids.length === 1 ? ids.filter((id) => stands.has(id)) : []), ...tops.filter((id) => !kids.has(id))];
    return { at: `${EPIC}${ids.join("+")}`, name: ids.map(name).join(", "), path, parts: tops.filter((id) => kids.has(id)).map((id) => count(id, under(id))).filter((c) => c.going + c.stuck + c.built + c.begun + c.ready + c.waits + c.aside + c.lately > 0), open: sortedBy(alone.flatMap((id) => { const s = stands.get(id); return s === undefined ? [] : [shown(id, s)]; })), done: this.finished(sorted, alone.flatMap((id) => of.listed.get(id) ?? [])) };
  }

  /** How an open item is shown, with what it is in and where else it belongs. */
  private shown(sorted: Sorted, live: readonly Live[], whole: boolean): (id: string, s: Stands) => InPart {
    const { of, places, at } = sorted, { within } = this.chosen(sorted), tasks = new Map([...foremost(live)].map(([id, n]) => [id, live[n].task]));
    const epicOf = (id: string): InPart["epic"] => { for (let up = parentOf(of, id), seen = new Set([id]); up && !seen.has(up); up = parentOf(of, up)) { const e = of.listed.get(up); if (e?.epic) return { id: e.id, title: places.bare(e.title) }; seen.add(up); } return null; };
    const shown = (id: string, s: Stands): InPart => { const i = of.listed.get(id)!, { by, also } = at.get(id)!, next = s === "ready" || s === "waits" ? within(id) : null; return { id, title: whole ? i.title : places.bare(i.title), at: at.get(id)!.at, stands: s, task: tasks.get(id) ?? null, priority: of.pieces.get(id)?.priority ?? null, next, by, also, epic: epicOf(id), status: i.status }; };
    return shown;
  }

  /** The part that each item is in, for an area of the owner's that is a part of the app (sources.ts). `open` are the items that it is asked for: with one among them that came since the tracker was
      read, it is read anew, as what is in no area then is not looked for again. */
  async at(open: readonly string[] = []): Promise<ReadonlyMap<string, string>> {
    const fresh = (of: Read): string[] => open.filter((id) => !of.listed.has(id) && !this.unlisted.has(id));
    let sorted = await this.sorted();
    if (this.gather.works && fresh(sorted.of).length > 0) this.gather.forget(), (sorted = await this.sorted()), fresh(sorted.of).forEach((id) => this.unlisted.add(id));
    return new Map([...sorted.at].flatMap(([id, { at }]) => (at === null || sorted.over.has(id) ? [] : [[id, at] as const])));
  }

  async has(part: string): Promise<boolean> {
    return (await this.sorted()).places.all.includes(whole(part));
  }

  /** All that is in these parts and not an epic, open or live, each under its part as an item is under its epic, and a smaller part under the whole one. */
  async inside(parts: readonly string[]): Promise<Part[]> {
    if (parts.length === 0) return [];
    const { of, places, at } = await this.sorted(), alone = parts.filter((p) => p.endsWith(ALONE)), known = new Set(places.all.filter((a) => parts.some((p) => !p.endsWith(ALONE) && holdsPart(p, a))));
    const nodes = [...known, ...alone].map((a): Part => ({ id: `${PART}${a}`, title: calledPart(a), closed: false, parent: a.includes("/") && known.has(topOf(a)) && !a.endsWith(ALONE) ? `${PART}${topOf(a)}` : null, at: null }));
    return [...nodes, ...[...of.listed.values()].flatMap((i): Part[] => { const a = at.get(i.id)?.at; return !a || i.epic || (i.status === "closed" && !i.live) ? [] : [...(known.has(a) ? [a] : []), ...alone.filter((p) => holdsPart(p, a))].map((p) => ({ id: i.id, title: i.title, closed: i.status === "closed", parent: `${PART}${p}`, at: i.closedAt })); })];
  }

  /** Keeps it that these items belong in this part, whatever they say of themselves. With no part they go by their own signs again. */
  async put(ids: readonly string[], to: string, by: string): Promise<string> {
    const { of, places } = await this.sorted(), those = [...new Set(ids.map((id) => this.sources.idOf(id)))], lost = those.filter((id) => !of.listed.has(id));
    if (those.length === 0) throw new Refused(["name an item"]);
    if (lost.length > 0) throw new Refused([`${lost.join(", ")} ${lost.length === 1 ? "is" : "are"} not in the tracker`]);
    if (to !== "" && !places.all.includes(to)) throw new Refused([`there is no part ${to.slice(0, 80)}`]);
    this.store.tx(() => {
      those.forEach((id) => this.store.set(`${PLACE}${id}`, to === "" ? null : to));
      this.store.event("items.placed", those[0], { items: those, to: to || null, by });
    });
    this.reorder();
    const what = those.length === 1 ? `${those[0]} is` : `${those.length} items are`;
    return to === "" ? `${what} sorted by what ${those.length === 1 ? "it says of itself" : "they say of themselves"} again.` : `${what} in ${to.replace("/", ", ")} now.`;
  }

  /** What is open, in hand and finished lately in every part, or the open items of one, in few enough words for a model. */
  async work(name = ""): Promise<object> {
    if (name !== "") { const { open, near, done } = await this.part(name), some = (all: readonly InPart[]): object[] => all.slice(0, TOLD).map(({ id, title, stands, task, epic }) => ({ id, title, stands, ...(task ? { task } : {}), ...(epic ? { epic: epic.id } : {}) })); return { open: some(open), ...(open.length > TOLD ? { more: open.length - TOLD } : {}), touches_it_from_elsewhere: some(near.slice(0, 20)), finished_last: done.slice(0, 10) }; }
    const { parts, loose, live, begun } = await this.view(), told = ({ done: _, live: on, at: __, parts: ___, up, ...c }: Count & { readonly parts?: readonly Count[] }): object => ({ ...Object.fromEntries(Object.entries(c).filter(([, x]) => x !== 0)), ...(up.length > 0 ? { up_next: up.reduce((n, [, r, w]) => n + r + w, 0) } : {}), ...(on.length > 0 ? { tasks: on.map((n) => live[n].task) } : {}) });
    return { in_hand: live.map(({ task, title, state, touches }) => ({ task, title, state, touches })), begun_elsewhere: begun.slice(0, TOLD), parts: [...parts, { ...loose, parts: [] as readonly Count[] }].map((p) => ({ ...told(p), ...(p.parts.length > 0 ? { parts: p.parts.filter((s) => s.ready + s.waits + s.aside + s.begun + s.going + s.stuck + s.built + s.live.length > 0).map(told) } : {}) })) };
  }

  /** What of the code is in no part, by its folders, and how much is. */
  private covers({ places, of }: Sorted): string {
    const code = (of.code.files ?? []).filter(isCode), out = code.filter((f) => places.ofFile(f) === null), folders = [...Map.groupBy(out, (f) => f.split("/").slice(0, -1).slice(0, 4).join("/") || "the root")].sort((a, b) => b[1].length - a[1].length);
    if (code.length === 0) return "";
    return ` ${Math.floor(((code.length - out.length) / code.length) * 100)} in 100 code files are in a part.${folders.length === 0 ? "" : ` In none are ${folders.slice(0, 12).map(([f, its]) => `${f} (${its.length})`).join(", ")}${folders.length > 12 ? ` and ${folders.length - 12} more folders` : ""}.`}`;
  }

  /** The list of parts as it stands, or all that is set for one of them. */
  async parts(name = ""): Promise<object> {
    const sorted = await this.sorted(), { parts } = sorted.places.layout, own = this.layout;
    if (name === "") return { named: own === null ? "nobody has named the parts, so these are the folders of the code" : own === this.project ? "in a file of the project" : "with set_parts", parts: parts.map((p) => ({ name: p.name, ...(p.parts?.length ? { parts: p.parts.map((s) => s.name) } : {}) })), code: this.covers(sorted).trim() };
    const part = parts.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!part) throw new Refused([`there is no part ${name.slice(0, 80)}. The parts are ${parts.map((p) => p.name).join(", ")}`]);
    return part;
  }

  /** Changes the list of parts. One that is given takes the place of the one with its name, or is new. With nothing at all the project's own list counts again. */
  async setParts({ parts = [], gone = [], ...more }: Readonly<{ parts?: readonly any[]; gone?: readonly string[]; routes?: string; leaves?: string }>, by: string): Promise<string> {
    // What the list is comes after the wait, as another call may have changed it meanwhile.
    const { places } = await this.sorted(), was = this.layout, old = { places, files: this.places!.files }, lines = Object.entries(more).filter(([k, x]) => x !== undefined && ["routes", "leaves"].includes(k)), reset = parts.length === 0 && gone.length === 0 && lines.length === 0, lost = gone.filter((g) => !was?.parts.some((p) => p.name === g));
    if (lost.length > 0) throw new Refused([`there is no part ${lost.join(", ")} to leave out`]);
    const given = new Map(parts.map((p) => [p?.name, p])), kept = (was?.parts ?? []).filter((p) => !gone.includes(p.name)), next = { ...(was ?? {}), ...Object.fromEntries(lines), parts: [...kept.map((p) => given.get(p.name) ?? p), ...parts.filter((p) => !kept.some((k) => k.name === p?.name))] };
    // An empty line takes the setting away.
    for (const [k, x] of lines) if (x === "") delete (next as Record<string, unknown>)[k];
    const problems = reset ? [] : layoutProblems(next);
    if (problems.length > 0) throw new Refused(problems);
    const left = this.store.tx(() => {
      this.store.set(PARTS, reset ? null : JSON.stringify(next));
      this.placesFor(old.files);
      const { carried, left } = this.follow(old.places) ?? { carried: 0, left: [] };
      this.store.event("parts.set", PARTS, { parts: parts.map((p) => p.name), gone, reset, by, ...(carried > 0 ? { carried } : {}), ...(reset && was && was !== this.project ? { was } : {}) });
      return left;
    });
    this.reorder();
    const sorted = await this.sorted(), all = sorted.places.layout.parts, inside = all.reduce((n, p) => n + (p.parts?.length ?? 0), 0), unled = (await this.view()).next.filter((a) => a.gone).map((a) => a.name);
    return `The board has ${all.length} ${all.length === 1 ? "part" : "parts"} with ${inside} smaller ${inside === 1 ? "one" : "ones"} now.${this.covers(sorted)}${left.length === 0 ? "" : ` the owner put ${left.length === 1 ? "an item" : `${left.length} items`} by hand in ${[...new Set(left.map(([, at]) => at))].join(", ")}, which is no part now, so ${left.length === 1 ? "it is" : "they are"} sorted by what ${left.length === 1 ? "it says" : "they say"} until there is a part with that name or with its code.`}${unled.length === 0 ? "" : ` Up next on the board has ${unled.join(", ")}, and no part has most of that code now. So no work is taken for ${unled.length === 1 ? "it" : "them"} until there is one, or the owner chooses anew. Tell the owner if it stays so.`}`;
  }

  /** Brings all that names a part up to the parts as they are now, when these are others than work was sorted by last: what the owner put in one by hand, and the owner's areas. The list may be written anew,
      the project may change its own, and folders stand for other parts once the code has grown. `left` is what the owner put in a part that no code leads on from. Null when nothing has changed. */
  private follow(old?: Places): Readonly<{ carried: number; left: readonly (readonly [id: string, at: string])[] }> | null {
    const { files, places } = this.places!;
    // Without its files nobody can tell where a part went, and then it waits until they can be read again.
    if (files.length === 0) return null;
    const now = JSON.stringify(places.layout), was = this.store.setting(LAST);
    this.followed = places;
    if (was === now) return null;
    if (!old && !was) return this.store.set(LAST, now), null;
    const before = old ?? new Places(JSON.parse(was!), files), kept: Layout["parts"] = JSON.parse(this.store.setting(GONE) ?? "[]"), since = this.since(before, new Places({ parts: kept }, files)), there = new Set(places.all), lost = [...this.moved()].filter(([, at]) => !there.has(at)), to = lost.flatMap(([id, at]) => { const next = since(at); return next === null ? [] : [[id, whole(next)] as const]; });
    for (const [id, at] of to) this.store.set(`${PLACE}${id}`, at);
    this.sources.partsBecame(since);
    this.store.set(LAST, now);
    const named = new Set([...this.moved().values(), ...this.sources.areas().flatMap((a) => partOf(a.items[0]) ?? [])].map(whole).filter((at) => !there.has(at)).map(topOf)), all = new Map([...kept, ...before.layout.parts].map((p) => [p.name, p]));
    this.store.set(GONE, named.size === 0 ? null : JSON.stringify([...named].flatMap((n) => all.get(n) ?? [])));
    return { carried: to.length, left: lost.filter(([id]) => !to.some(([x]) => x === id)) };
  }

  /** What a part is called in the list as it stands now: the same while it is there, else the part that has more than half of its code, and null when none has. A smaller part whose code is in a
      whole one now, and in none of its smaller ones, is what is about that as a whole: else its area would hold all that is in the others too. */
  private since(old: Places, gone: Places): (part: string) => string | null {
    const { files, places: now } = this.places!, there = new Set(now.all), known = new Map<string, string | null>();
    // A list is often written a few parts at a time, and what was put in a folder's part waits for the one that gets its code.
    let folders = old.layout.folders ? old : null;
    const became = (part: string): string | null => {
      const base = whole(part), by = [old, gone].find((p) => p.all.includes(base)) ?? (folders ??= new Places(fromFolders(files), files)), all = files.filter((f) => { const of = by.ofFile(f); return of !== null && (of === base || topOf(of) === base); });
      const own = part === base ? [] : all.filter((f) => by.ofFile(f) === base), its = own.length > 0 ? own : all, code = its.filter(isCode), those = code.length > 0 ? code : its;
      const most = (where: (at: string) => string): readonly [at: string, share: number] => { const [at, n] = [...Map.groupBy(those, (f) => { const at = now.ofFile(f); return at === null ? "" : where(at); })].map(([at, x]) => [at, x.length] as const).sort((a, b) => b[1] - a[1])[0] ?? ["", 0]; return [at, n / those.length]; };
      const [top, much] = most(topOf), [small, share] = most((at) => at), one = part === base && !base.includes("/");
      if (top === "" || much <= 0.5) return null;
      if (small.includes("/") && (one ? share >= NEARLY : share > 0.5)) return small;
      return one || !now.all.some((a) => a.startsWith(`${top}/`)) ? top : `${top}${ALONE}`;
    };
    return (part) => {
      if (there.has(whole(part))) return part;
      if (!known.has(part)) known.set(part, became(part));
      return known.get(part)!;
    };
  }

  /** Items may be in another area of the owner's now. Planned tasks start in the order of these, and nobody waits for that to be read. */
  private reorder(): void {
    void this.sources.placeTasks(true).catch((error) => console.error("areas:", error));
  }
}

export const mapTools = (map: AppMap): Tools => ({
  work_by_part: { about: "What is open, being worked on, waiting, put off and finished lately in each part of the app, as the board shows it, with the tasks that touch each. With part, such as Shop/Basket, the open items of that one.", args: { part: { type: "string", about: "one part, by its whole name", optional: true } }, run: (a) => map.work(a.part) },
  read_parts: { about: "The parts of the app that the board sorts all work by, with how much of the code is in one. With part, all that is set for that one.", args: { part: { type: "string", about: "the name of one part", optional: true } }, run: (a) => map.parts(a.part) },
  set_parts: { about: "Write or change the list of the app's parts, by which the board sorts all work. Do it when the owner asks for it. Read the app first: its menu, its pages and their addresses, and its folders. Name the parts as they are seen on the screen, in plain words and not as folders: 5 to 20 parts, each with up to 20 smaller ones, which are its screens and features. What has no screen, such as the database, the jobs or the tests, is a part too. A part you give takes the place of the one with the same name, and the others stay, so give a few at a time. One that gets another name keeps the old one in names, as titles still say that. The answer says which code is in no part yet: go on until nearly all of it is. Work is taken by these parts too where the owner put one in Up next: such an area goes along with its code when its part gets another name. With nothing given, the project's own list counts again.",
    args: { parts: { type: "parts", about: "the parts to add or to replace", optional: true }, gone: { type: "strings", about: "names of parts to leave out", optional: true }, routes: { type: "string", about: "how the line begins in which an item says what page it is on, when the project's items have one, such as Page:", optional: true }, leaves: { type: "string", about: "how a block begins that lists files which are only read, when the project's items have one", optional: true } },
    run: (a, by) => map.setParts(a, by) },
  place_items: { about: "Put tracker items in a part of the board by hand, whatever they say of themselves.", ownerOnly: true, args: { items: { type: "strings", about: "their ids" }, part: { type: "string", about: "the part, such as Shop/Basket; left out, they are sorted by what they say again", optional: true } }, run: (a, by) => map.put(a.items.map(String), a.part ?? "", by) },
});

/** A part's name without the end that leaves its smaller ones out. */
const whole = (part: string): string => (part.endsWith(ALONE) ? part.slice(0, -ALONE.length) : part);
/** The piece of work in hand that says where each item stands, by its place in the list. With a second task for the same item that is the one that has come further, which is first there. */
const foremost = (live: readonly Live[]): ReadonlyMap<string, number> => new Map(live.flatMap((l, n) => (l.item === null ? [] : [[l.item, n] as const])).toReversed());

/** A count that is being made, and the one a part begins with. */
type Sum = { -readonly [K in keyof Count]: Count[K] extends readonly number[] ? number[] : Count[K] extends readonly (readonly [number, number, number])[] ? [number, number, number][] : Count[K] };
const empty = (at: string, name: string): Sum => ({ at, name, done: 0, built: 0, going: 0, stuck: 0, begun: 0, ready: 0, waits: 0, aside: 0, lately: 0, up: [], live: [] });
const upNext = (c: Sum, area: number, s: "ready" | "waits"): void => {
  let had = c.up.find(([n]) => n === area);
  if (!had) c.up.push((had = [area, 0, 0]));
  had[s === "ready" ? 1 : 2]++;
};
const RANK: readonly Stands[] = ["going", "stuck", "built", "begun", "ready", "waits", "aside"];
const sortedBy = (all: InPart[]): InPart[] => all.sort((a, b) => RANK.indexOf(a.stands) - RANK.indexOf(b.stands) || (a.priority ?? 9) - (b.priority ?? 9));

/** What an item is in. The list of all items may leave that out, and then it is known for the open ones only. */
const parentOf = (of: Read, id: string): string | null => of.pieces.get(id)?.parent ?? of.listed.get(id)?.parent ?? null;
/** The outermost epic that an item is in, or that it is itself, where what has something open in it counts as one. */
const epicAbove = ({ of, over }: Sorted, id: string): string | null => {
  let top: string | null = null;
  for (let at: string | null = id, seen = new Set<string>(); at !== null && !seen.has(at); at = parentOf(of, at) ?? of.listed.get(at)?.under ?? null) seen.add(at), of.listed.has(at) && (of.listed.get(at)!.epic || over.has(at)) && (top = at);
  return top;
};
