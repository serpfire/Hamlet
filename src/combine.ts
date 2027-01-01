// Takes items of the tracker that ask for the same work into one of them, which stays open and gets every word of the others.
// Nothing is deleted: the others are closed with a note that says where they went, what waited on them waits on the one that
// stays, and split_item takes one out again. The owner does it with a button on the Work page. The orchestrator does it only on a
// plain yes that the owner wrote in the chat, and code checks that: no model decides what is combined.
import { inTurns } from "./alike.ts";
import { cut } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import { called, names, takenIn, UNFINISHED, type Gather, type Group, type Taken } from "./gather.ts";
import type { Piece } from "./order.ts";
import { asksOf, coreOfTold, lessOf, outWords, takenWords, takesIn, told } from "./parts.ts";
import type { Point, Points } from "./points.ts";
import { needPower, usedPower } from "./powers.ts";
import type { OwnersYes, Rulings } from "./rulings.ts";
import { BY_TYPE, type Store } from "./store.ts";
import type { Sources } from "./sources.ts";
import { unquoted } from "./who.ts";

type Item = Awaited<ReturnType<Sources["toCombine"]>>;
type Finishing = readonly Readonly<{ id: string; state: string; source: string }>[];
/** `take` are the points that the owner picked of those that only one of them has (points.ts), and `print` the words they were picked from. Without it all of them come along. */
type Asked = Readonly<{ keep: string; items: readonly string[]; words: string; why: string; take?: readonly string[]; print?: string }>;
type Link = readonly [waits: string, on: string];
/** The most that is taken into one item at a time, by the owner and by anybody else, and the most letters of what is written on the one that goes. */
const MOST = 6, OWNERS = 30, NOTE = 20_000;
/** How long the page names what was combined, and how many of them. One press can combine a whole list, and each of those has to be there to be taken out again. */
const LATELY_MS = 14 * 86_400_000, LATELY = 500;
/** All the words that a plain yes may be made of, beside the items it names, and of which it has to hold one. With any other word there is more to it than a
    yes, such as which of them or not yet. That is not for code to weigh, so then the owner does it on the Work page. */
const AGREED = ["yes", "yep", "yeah", "yup", "ok", "okay", "sure", "go", "do", "combine", "merge", "approve", "approved", "agreed", "fine", "good", "great", "perfect", "correct"];
const PLAIN = new Set([...AGREED, ..."ahead it that this them these those all of both please sounds looks thanks thank you and the into with in to together one bead beads item items issue issues group groups duplicate duplicates let lets s for me now".split(" ")]);
/** What in something the owner wrote after a yes may take it back. */
const BACK = /\b(no|not|never|stop|wait|hold|undo|keep|leave|apart|separate|different|instead|combin\w*|merg\w*)\b|n['’]t\b/i;
const PAGE = "The owner combines them on the Work page, under To sort, with Clean up under Possible duplicates";
const named = (i: Readonly<{ id: string; title: string }>): string => `${called(i.id)} "${i.title}"`;

/** The states of a task that has done its work, and of which nothing can be changed any more. */
const FINISHED = ["done", "checking"];
const line = ([waits, on]: Link): string => `${waits} ${on}`;
/** The open items by their ids, with what each waits on, what waits on each, and what is inside each. */
type Links = Readonly<{ by: ReadonlyMap<string, Piece>; waits: ReadonlyMap<string, readonly string[]>; behind: ReadonlyMap<string, readonly string[]>; inside: ReadonlyMap<string, readonly string[]> }>;
export function linksOf(pieces: readonly Piece[]): Links {
  const waits = new Map(pieces.map((p) => [p.id, p.deps.filter((d) => d.open).map((d) => d.id)])), behind = new Map<string, string[]>(), inside = new Map<string, string[]>();
  const add = (to: Map<string, string[]>, id: string, one: string): void => { const had = to.get(id); if (had) had.push(one); else to.set(id, [one]); };
  for (const p of pieces) if (waits.get(p.id)!.forEach((on) => add(behind, on, p.id)), p.parent) add(inside, p.parent, p.id);
  return { by: new Map(pieces.map((p) => [p.id, p])), waits, behind, inside };
}
/** What each one that goes brings: `needs` are the links by which the order stays, so what waited on it waits on the one that stays, which itself waits for
    what it waited for, and `add` those of them that are not there yet. Null when they can only be done one after the other, since another item stands between
    two of them, or an epic: what is inside one waits for all that the epic waits for, and an epic is done only with all that is inside it. */
export function relinked({ by, waits, behind, inside }: Links, keep: string, gone: readonly string[]): readonly Readonly<{ id: string; needs: Link[]; add: Link[] }>[] | null {
  const those = new Set([keep, ...gone]);
  const above = (id: string): string[] => { const out: string[] = []; for (let up = by.get(id)?.parent; up && !out.includes(up); up = by.get(up)?.parent) out.push(up); return out; };
  const inherited = (id: string): string[] => above(id).flatMap((up) => waits.get(up) ?? []);
  if ([...those].some((id) => inherited(id).some((on) => those.has(on)))) return null;
  const seen = new Set<string>(), more = [...those].flatMap((id) => [...(waits.get(id) ?? []), ...inherited(id)]).filter((id) => !those.has(id));
  while (more.length > 0) {
    const id = more.pop()!;
    if (those.has(id)) return null;
    if (!seen.has(id)) seen.add(id), more.push(...(waits.get(id) ?? []), ...inherited(id), ...(inside.get(id) ?? []));
  }
  const added = new Set<string>();
  return gone.map((id) => {
    const needs: Link[] = [...(behind.get(id) ?? []).filter((p) => !those.has(p)).map((p): Link => [p, keep]), ...(waits.get(id) ?? []).filter((on) => !those.has(on)).map((on): Link => [keep, on])];
    const add = needs.filter((l) => !waits.get(l[0])!.includes(l[1]) && !added.has(line(l)));
    return add.forEach((l) => added.add(line(l))), { id, needs, add };
  });
}

/** What was set in the tracker for all that one item took in: the links that were not there before, and its priority before and since. It is written down
    before anything is done, so that also what stopped half way is known. */
function setFor(store: Store, home: string): Readonly<{ links: ReadonlySet<string>; was?: number; now?: number }> {
  const links = new Set<string>();
  let was: number | undefined, now: number | undefined;
  for (const e of store.all(`select type, data from events where type in ('item.combining', 'item.split') and ${BY_TYPE} order by seq`)) {
    const d = JSON.parse(e.data);
    if ((e.type === "item.split" ? d.from : d.into) !== home) continue;
    if (e.type === "item.split") d.removed.forEach((l: Link) => links.delete(line(l))), (now = d.priority ?? now);
    else {
      d.links.forEach((l: Link) => links.add(line(l)));
      // One that somebody has set anew since is the one to go back to.
      if (d.higher !== undefined) (was = d.priority === now ? was : d.priority), (now = d.higher);
    }
  }
  return { links, was, now };
}

/** What was begun to be taken into another and never got through, since something failed between the steps: the one it was to go into may hold its words, and it is still open. */
function halfIn(store: Store): ReadonlyMap<string, Pick<Taken, "into" | "title" | "needs" | "by" | "at">> {
  const half = new Map<string, Pick<Taken, "into" | "title" | "needs" | "by" | "at">>();
  for (const e of store.all(`select at, type, ref, data from events where type in ('item.combining', 'item.combined', 'item.split') and ${BY_TYPE} order by seq`)) {
    const before = half.get(e.ref), d = JSON.parse(e.data);
    half.delete(e.ref);
    // Each press writes down only the links that were not there yet.
    if (e.type === "item.combining") half.set(e.ref, { into: d.into, title: d.title ?? e.ref, by: d.by ?? "owner", at: e.at, needs: [...(before?.into === d.into ? before!.needs : []), ...d.links] });
  }
  return half;
}
/** Points as a list, and the few words that name them in a sentence. */
const listed = (points: readonly string[]): string => points.map((p) => `- ${p.replace(/\n/g, "\n  ")}`).join("\n"), inShort = (points: readonly string[]): string => points.map((p) => `"${cut(p.replace(/\s+/g, " "), 120)}"`).join(", ");

export class Combine {
  private readonly engine: Engine;
  private readonly sources: Sources;
  private readonly gather: Gather;
  private readonly rulings: Pick<Rulings, "yesFor" | "since">;
  private readonly points: Points;
  /** What is being written to the tracker now, so that two presses do not write over each other. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(engine: Engine, sources: Sources, gather: Gather, rulings: Pick<Rulings, "yesFor" | "since">, points: Points) {
    this.engine = engine;
    this.sources = sources;
    this.gather = gather;
    this.rulings = rulings;
    this.points = points;
  }

  /** Whether there is a tracker here that can take one item into another. */
  get works(): boolean {
    return this.sources.combines;
  }

  private after<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work);
    this.last = mine.catch(() => {});
    return mine;
  }

  /** Combines them. `words` are the owner's yes in the chat, for the orchestrator. The owner's own press needs none. */
  put(asked: Asked, by: string): Promise<string> {
    return this.after(() => this.together(asked, by));
  }

  /** Takes one out again: it is open as before, and the other says that it no longer holds it. */
  back(item: string, why: string, by: string): Promise<string> {
    return this.after(() => this.out(item, why, by));
  }

  private async together({ keep, items, words, why, take, print }: Asked, by: string): Promise<string> {
    const { store } = this.engine, alone = by === "owner";
    if (!alone) needPower(store, "combine-items", by);
    const into = this.sources.idOf(keep), ids = [...new Set(items.map((id) => this.sources.idOf(id)))].filter((id) => id !== into);
    const most = alone ? OWNERS : MOST;
    if (ids.length === 0 || ids.length > most) throw new Refused([`items names 1 to ${most} others to take into ${into}`]);
    const [keeper, ...others] = await Promise.all([into, ...ids].map((id) => this.sources.toCombine(id))), taken = takenIn(store);
    // One that is in it already is passed over, so that what stopped half way can be asked for again as it was.
    const guests = others.filter((g) => g.status !== "closed" || taken.get(g.id)?.into !== into), gone = guests.map((g) => g.id), had = others.filter((g) => !guests.includes(g));
    if (guests.length === 0) throw new Refused([`${had.map((g) => called(g.id)).join(", ")} ${had.length === 1 ? "is" : "are"} combined into ${called(into)} already`]);
    const yes = alone ? null : await this.yes(words, [into, ...gone]), { brings, task } = await this.look(keeper, guests);
    const day = new Date(store.now()).toISOString().slice(0, 10), on = yes ? ` on the owner's yes of ${new Date(yes.at).toISOString().slice(0, 10)} in the chat` : " by the owner", [how, shares] = await Promise.all([this.gather.marksOf([into, ...gone]), this.points.share([keeper, ...guests])]);
    if (take && print !== shares.print) {
      this.points.forget();
      throw new Refused([`${[into, ...gone].map(called).join(" or ")} changed since you picked, or comparing them gave something else this time. Nothing is combined. Look at the group again`]);
    }
    // While the tracker was read the owner may have written more, or turned this off.
    if (yes) needPower(store, "combine-items", by), this.stands(yes, [into, ...gone]);
    // Each thing stands there once: what the one that stays asks for too is not added, and of two others that say the same the first brings it.
    const texts = (all: readonly Point[], id: string): string[] => all.filter((p) => p.item === id).map(told), picked = await this.points.settle(shares, take), dropped = picked.dropped.map(told);
    if (picked.came.length === 0 && dropped.length > 0 && picked.dropped.length === texts(shares.points, into).length) throw new Refused([`with all of that left out ${called(into)} would ask for nothing. Pick at least one thing that comes along`]);
    const done: string[] = [];
    let priority = keeper.priority;
    try {
      for (const g of guests) {
        const { needs, add } = brings.get(g.id)!, higher = g.priority !== undefined && priority !== undefined && g.priority < priority ? g.priority : undefined, came = texts(picked.came, g.id), left = texts(picked.left, g.id);
        // What it asks for and did not bring, since it stood there. Should that be taken out again with another one, this one asks for it still.
        const twins = texts(shares.points.filter((p) => !picked.came.includes(p) && !picked.left.includes(p)), g.id);
        const words = takenWords(named(g).replace(" ", ", "), day, { came, left, dropped }, [shares.titles.includes(g.id) ? "Its title has a word that stands nowhere else here, so read that too." : "", shares.outsiders.includes(g.id) ? `Comments by people who cannot push here were not carried over. They stand under ${called(g.id)}.` : ""].filter(Boolean).join(" "));
        store.tx(() => store.event("item.combining", g.id, { into, title: g.title, by, links: add, ...(higher === undefined ? {} : { priority, higher }) }));
        await this.sources.combine(into, g.id, { words, note: cut(`Combined into ${named(keeper)}${on}. ${left.length === 0 ? "All that it asks for stands there now." : `What was picked of it stands there now. Left out on purpose:\n${listed(left)}`}${why.trim() ? ` ${why.trim()}` : ""}`, NOTE), links: add, ...(higher === undefined ? {} : { priority: higher }) });
        store.tx(() => {
          store.event("item.combined", g.id, { into, title: g.title, text: listed(came), needs, twins, left: left.length, ...(dropped.length > 0 ? { dropped } : {}), ...(g.priority === undefined ? {} : { own: g.priority }), by, how } satisfies Omit<Taken, "at"> & { how: object[] });
          if (!alone) usedPower(store, "combine-items", g.id, `"${g.title}" is combined into "${keeper.title}" in the tracker, on your answer "${yes!.words.slice(0, 80)}"`);
          // Its brief was written before, so whoever builds it hears of what was added.
          if (task && came.length + dropped.length > 0) this.engine.tell(task, `Your task's item ${into} took in ${named(g)}, and what it asks for has changed. Do what was added too, in this same change, and claim what files it needs. If it does not belong in this change, say so with ask_lead.\n\n${words.join("\n\n")}`);
        });
        if (higher !== undefined) priority = higher;
        done.push(called(g.id));
      }
    } catch (error) {
      const next = called(guests[done.length].id), on = take ? "Look at what is left of the group and pick again, and it goes on" : "Ask for the same again, and it goes on";
      throw new Refused([`${done.length > 0 ? `${done.join(", ")} ${done.length === 1 ? "is" : "are"} combined into ${called(into)}, and then it stopped` : "it stopped half way"}: ${(error as Error).message}. ${called(into)} may ask for what ${next} asks for already, and ${next} is still open. ${on}. Or take ${next} out again, with Undo under Combined lately or with split_item`]);
    } finally {
      this.gather.forget(), this.points.forget();
    }
    const areas = this.sources.areas().filter((a) => gone.some((id) => a.items.includes(id)) && !a.items.includes(into)).map((a) => a.name);
    return `${done.join(", ")} ${done.length === 1 ? "is" : "are"} combined into ${called(into)}, which asks for each thing once. split_item takes one out again.${task ? ` ${task} is told, since it finishes ${into}.` : ""}${areas.length > 0 ? ` ${areas.join(" and ")} named one that is closed now, so put ${into} there with set_areas.` : ""}`;
  }

  /** What stopped half way can be asked for again too: each step is passed over where it is done. One that was never wholly combined, since that stopped half way, can be taken out as well. */
  private async out(item: string, why: string, by: string): Promise<string> {
    const { store } = this.engine, id = this.sources.idOf(item), taken = takenIn(store), mine: Pick<Taken, "into" | "needs" | "dropped"> | undefined = taken.get(id) ?? halfIn(store).get(id);
    if (why.trim() === "") throw new Refused(["say why it comes out again"]);
    if (!mine) throw new Refused([`${id} was not combined from here, so it is not taken out from here`]);
    const { into } = mine, further = taken.get(into);
    // Its words went on with those of the one it is in.
    if (further) throw new Refused([`${called(into)}, which took it in, is itself combined into ${called(further.into)}. Take ${called(into)} out of that first`]);
    const [gone, home, { name }] = await Promise.all([this.sources.toCombine(id), this.sources.toCombine(into), this.gather.pieces()]), others = [...taken].filter(([other, t]) => t.into === into && other !== id);
    // What one of the others brought as well stays, and so does what was there before or was changed by hand since.
    const set = setFor(store, into), needed = new Set(others.flatMap(([, t]) => t.needs.map(line))), removed = mine.needs.filter((l) => set.links.has(line(l)) && !needed.has(line(l)));
    const least = set.was === undefined || set.now === undefined || home.priority !== set.now ? undefined : Math.min(set.was, ...others.flatMap(([, t]) => t.own ?? [])), priority = least === home.priority ? undefined : least;
    // What another one asks for as well may have stood there only with this one's words. It goes on under the other's name, once for all of them, and is written first, so that whatever stops this half way loses none of it.
    const kept: string[] = [], day = new Date(store.now()).toISOString().slice(0, 10);
    for (const [other, t] of others) {
      const still = await this.points.lost(home, id, { id: other, title: t.title }, t.twins ?? [], kept);
      if (still.length === 0) continue;
      for (const some of takenWords(`${called(other)}, "${t.title}"`, day, { came: still, left: [], dropped: [] })) await this.sources.tell(into, some);
      store.tx(() => store.event("item.kept", other, { into, points: still }));
      kept.push(...still);
    }
    await this.sources.split(into, id, { words: [outWords(named(gone).replace(" ", ", "), `It is an item of its own again: ${why.trim()}`)], note: `Taken out of ${named(home)} again: ${why.trim()}`, links: removed, ...(priority === undefined ? {} : { priority }) });
    // What it asks for with and without this one, since whoever builds it has a brief with the one, and what was left out for this one need not be there again.
    const said = (home.comments ?? []).filter((c) => !c.outsider), asks = (some: typeof said): string[] => asksOf(home.own ?? home.text, some).map(told), was = asks(said), now = [...asks(lessOf(said, [called(id)])), ...kept];
    const less = (all: readonly string[], those: readonly string[]): string[] => { const there = new Set(those.map(coreOfTold)); return all.filter((p) => !there.has(coreOfTold(p))); }, fewer = less(was, now), again = less(now, was), gaps = less(mine.dropped ?? [], now), held = others.filter(([, t]) => less(gaps, t.dropped ?? []).length < gaps.length), away = less(gaps, less(gaps, held.flatMap(([, t]) => t.dropped!))), builders = this.tasksFor(`${name}:${into}`), over = builders.filter((t) => FINISHED.includes(t.state)), at = builders.filter((t) => !over.includes(t));
    store.tx(() => {
      store.event("item.split", id, { from: into, why, by, removed, ...(priority === undefined ? {} : { priority }) });
      for (const t of at) if (fewer.length + again.length > 0) this.engine.tell(t.id, `${named(gone)} was taken out of your task's item ${into} again and is an item of its own, so what ${into} asks for has changed.${fewer.length > 0 ? `\n\nThis is no part of it any more. Do not do it here, and if you have done some of it already, say so with ask_lead:\n\n${listed(fewer)}` : ""}${again.length > 0 ? `\n\nIt asks for this again:\n\n${listed(again)}` : ""}`);
    });
    this.gather.forget(), this.points.forget();
    await this.gather.apart([into, id], why, by);
    return [`${called(id)} is open again, and ${called(into)} no longer asks for it.`, at.length > 0 && fewer.length + again.length > 0 ? `${at.map((t) => t.id).join(", ")} is told, since it finishes ${into}.` : "", over.length > 0 ? `${over[0].id} has finished its work on ${into} already, so what ${called(id)} asks for may be done. Look before it is built again.` : "",
      away.length > 0 ? `${called(into)} still leaves out ${inShort(away)}, since that was left out for ${held.map(([other]) => called(other)).join(", ")} too. Take ${held.length === 1 ? "that" : "those"} out as well and it comes back, or ask for it as new work.` : ""].filter(Boolean).join(" ");
  }

  /** The owner's yes to combining these very items. It has to be a yes and no more, and each item has to be named in it or in what it answers. Those that
      the owner did not name also have to be one piece of work by the lists (gather.ts), so that no yes to a long list joins two of different groups. */
  private async yes(words: string, ids: readonly string[]): Promise<OwnersYes> {
    const yes = this.rulings.yesFor(words, ""), said = unquoted(yes.words), rest = ids.toSorted((a, b) => b.length - a.length).reduce((t, id) => t.replaceAll(id, " "), said).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], unnamed = ids.filter((id) => !names(`${said}\n${yes.before}`, id));
    if (!rest.some((w) => AGREED.includes(w)) || !rest.every((w) => PLAIN.has(w))) throw new Refused([`only a plain yes counts here, and there is more to what the owner wrote. ${PAGE}`]);
    if (unnamed.length > 0) throw new Refused([`neither the owner's words nor what they answer name ${unnamed.map(called).join(", ")}. ${PAGE}`]);
    this.stands(yes, ids);
    if (ids.some((id) => !names(said, id)) && !(await this.gather.groups()).groups.some((g) => !g.part && ids.every((id) => g.items.some((i) => i.id === id)))) throw new Refused([`${ids.map(called).join(", ")} are not in one group of similar_items. ${PAGE}, or the owner names each of them in the chat`]);
    return yes;
  }

  /** What the owner wrote since may take the yes back. */
  private stands(yes: OwnersYes, ids: readonly string[]): void {
    // A line that begins with a bracket was written about something else, such as a card or a builder's task.
    const lines = this.rulings.since(yes.seq).text.split("\n").map((l) => l.replace(/^- [\d-]+T[\d:.]+Z: /, ""));
    if (lines.some((l) => ids.some((id) => names(l, id)) || (!/^\((?!\d)/.test(l.replace(/^- /, "")) && BACK.test(l)))) throw new Refused([`The owner has written more since that yes, which may change it. ${PAGE}`]);
  }

  /** What was combined lately and is still so, the newest first, for the page, with what only got half way. */
  lately(): readonly Readonly<{ id: string; title: string; into: string; by: string; at: number; half?: true }>[] {
    const { store } = this.engine, since = store.now() - LATELY_MS;
    return [...[...takenIn(store)].map(([id, t]) => ({ id, t, half: false })), ...[...halfIn(store)].map(([id, t]) => ({ id, t, half: true }))].filter(({ t }) => t.at > since).sort((a, b) => b.t.at - a.t.at).slice(0, LATELY).map(({ id, t: { title, into, by, at }, half }) => ({ id, title, into, by, at, ...(half ? { half: true as const } : {}) }));
  }

  /** For each group, why it cannot be combined now into the one it names first, or null, so that the page says so before the press. The press looks again. */
  async hindered(groups: readonly Group[]): Promise<readonly (string | null)[]> {
    const { name, pieces } = await this.gather.pieces(), links = linksOf(pieces), split = new Set(pieces.filter((p) => p.split).map((p) => p.id)), read = (id: string) => ({ status: "open", openParts: split.has(id) ? [{ id, status: "open" }] : [] });
    const said = (wrong: readonly string[]): string | null => (wrong.length > 0 ? wrong.join(". ") : null), those = (g: Group): string[] => g.items.map((i) => i.id).filter((id) => id !== g.keep), look = this.weighed.bind(this, links);
    // Read once for all, since one item for itself takes as long as all of them.
    const busy = Map.groupBy(this.tasksFor(), (t) => t.source), tasks = (id: string): Finishing => busy.get(`${name}:${id}`) ?? [];
    return inTurns((function* (): Generator<void, (string | null)[]> { const all: (string | null)[] = []; for (const g of groups) all.push(said(look(g.keep, those(g), tasks, read).wrong)), yield; return all; })());
  }

  /** What each of them brings, and the task that finishes the one that stays. Refused is what is closed, set aside, has parts, is being built, or stands in a line with another of them. */
  private async look(keep: Item, gone: readonly Item[]): Promise<Readonly<{ brings: ReadonlyMap<string, Readonly<{ needs: Link[]; add: Link[] }>>; task: string | null }>> {
    // Read anew, and once for all that this press asks of the tracker.
    this.gather.forget();
    const { name, pieces } = await this.gather.pieces(), by = new Map([keep, ...gone].map((i) => [i.id, i]));
    const { wrong: first, brings, task } = this.weighed(linksOf(pieces), keep.id, gone.map((g) => g.id), (id) => this.tasksFor(`${name}:${id}`), (id) => by.get(id)!), wrong = [...first];
    // The words of one that went only half into another stand there already, and with this they would stand in two. So do those of one that came only half out again, or that somebody opened by hand.
    const open = new Set(pieces.map((p) => p.id)), { store } = this.engine, half = [...[...halfIn(store)].map(([id, { into }]) => ({ id, into, how: "stopped half way into" })), ...[...takenIn(store)].filter(([id, { into }]) => open.has(id) && open.has(into)).map(([id, { into }]) => ({ id, into, how: "is open, and what it asks for still stands in" }))];
    for (const { id, into, how } of half) if (gone.some((g) => g.id === into) || (by.has(id) && into !== keep.id)) {
      const there = by.get(into) ?? await this.sources.toCombine(into);
      if (takesIn((there.comments ?? []).filter((c) => !c.outsider), called(id))) wrong.push(`${called(id)} ${how} ${called(into)}. Combine it into ${called(into)}, or take it out again with Undo under Combined lately or with split_item, before anything else is done with it`);
    }
    if (wrong.length > 0) throw new Refused(wrong);
    return { brings, task };
  }

  /** The unfinished tasks that finish an item, those of one or all there are. */
  private tasksFor(source?: string): Finishing {
    return this.engine.store.all(`select t.id, t.state, t.source from tasks t left join cars c on c.task = t.id where ${source ? "t.source = ?" : "t.source is not null"} and ${UNFINISHED} order by t.rowid`, ...(source ? [source] : [])) as unknown as Finishing;
  }

  /** The same by the tracker's lists alone, with what is known of an item itself where it was read. */
  private weighed(all: Links, keep: string, gone: readonly string[], tasks: (id: string) => Finishing, read: (id: string) => Pick<Item, "status" | "openParts"> | null = () => null): Readonly<{ wrong: readonly string[]; brings: ReadonlyMap<string, Readonly<{ needs: Link[]; add: Link[] }>>; task: string | null }> {
    const { by: known } = all, wrong: string[] = [];
    for (const id of [keep, ...gone]) {
      const item = read(id);
      if (!known.has(id)) wrong.push(`${id} is ${item && ["closed", "deferred"].includes(item.status) ? item.status : "not one of the open items that may be worked on"}`);
      else if (known.get(id)!.epic || (item?.openParts.length ?? 0) > 0) wrong.push(`${id} has parts of its own. Combine the parts that are the same`);
    }
    for (const id of gone) for (const t of tasks(id)) wrong.push(`${t.id} finishes ${id}. Keep ${id} and take the others into it, or settle that task first`);
    const home = tasks(keep), late = home.filter((t) => FINISHED.includes(t.state)), task = home[0]?.id ?? null;
    // It would close the item once it is live, with what was added undone.
    if (late.length > 0) wrong.push(`${late[0].id} has finished its work on ${keep}, so nothing can be added to it any more`);
    if (wrong.length > 0) return { wrong, brings: new Map(), task };
    const links = relinked(all, keep, gone);
    if (links === null) wrong.push("other work has to be done between these, so they cannot become one item");
    else if (home.length > 0 && links.some(({ add }) => add.some(([waits]) => waits === keep))) wrong.push(`${task} is at work on ${keep}, and one of these waits for something that is not done yet`);
    return { wrong, brings: new Map((links ?? []).map((l) => [l.id, l])), task };
  }
}
