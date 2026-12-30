// Takes an item of the tracker that the owner decided against out of the work: closed, or parked. Only on an answer of the owner's that
// code finds and a second reader agrees covers this very item, since a card seldom names one. Nothing is deleted, the item
// says whose answer it was and when, and unshelve_item takes it back. One that is only for later is put off until a day, and
// Hamlet brings it back then, since the tracker itself leaves it put off for good. While it is away it counts in no area.
import { blocks, cut } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import { ownerParts, type Later } from "./owners-words.ts";
import { needPower, usedPower } from "./powers.ts";
import type { Reviews } from "./review.ts";
import type { OwnersYes, Rulings } from "./rulings.ts";
import type { Shelving, Sources, Whole } from "./sources.ts";
import type { Row } from "./store.ts";

const HOW: Readonly<Record<Exclude<Shelving, "done">, string>> = { close: "closed", park: "parked", later: "put off" };
/** The longest something may be put off. A longer one is parked. */
const LONGEST_MS = 366 * 86_400_000;
/** `until` is the day a later one comes back, as YYYY-MM-DD. */
type Asked = Readonly<{ item: string; how: string; until?: string; words: string; card: string; why: string }>;

export class Shelf {
  private readonly engine: Engine;
  private readonly sources: Sources;
  private readonly rulings: Pick<Rulings, "yesFor" | "sameYes" | "since">;
  private readonly reviews: Pick<Reviews, "judgeText">;

  constructor(engine: Engine, sources: Sources, rulings: Pick<Rulings, "yesFor" | "sameYes" | "since">, reviews: Pick<Reviews, "judgeText">) {
    this.engine = engine;
    this.sources = sources;
    this.rulings = rulings;
    this.reviews = reviews;
  }

  /** The way an item was last shelved here, or null when it was not or is back. */
  private last(id: string): Row | null {
    const row = this.engine.store.one("select type, data from events where ref = ? and type in ('item.shelved', 'item.back') order by seq desc limit 1", id);
    return row?.type === "item.shelved" ? JSON.parse(row.data) : null;
  }

  async put({ item, how, until, words, card, why }: Asked, by: string): Promise<string> {
    const { store } = this.engine;
    needPower(store, "shelve-items", by);
    if (!Object.hasOwn(HOW, how)) throw new Refused([`how is one of ${Object.keys(HOW).join(", ")}`]);
    const day = until && /^\d{4}-\d\d-\d\d$/.test(until) ? Date.parse(`${until}T00:00:00`) : NaN;
    if (how === "later" && !(day > store.now() && day < store.now() + LONGEST_MS)) throw new Refused(["until is a day after today and within a year, as YYYY-MM-DD. For no day at all, use park"]);
    if (how !== "later" && until) throw new Refused(["until goes with later"]);
    const done = `${HOW[how as keyof typeof HOW]}${until ? ` until ${until}` : ""}`;
    if (why.trim().length < 20) throw new Refused(["why says how the owner's answer covers this item"]);
    const yes = this.rulings.yesFor(words, card), was = await this.free(item), later = this.rulings.since(yes.seq);
    const { ok, why: said } = await this.reviews.judgeText(`shelve:${was.id}`, this.question(was, done, why, yes, later), AbortSignal.timeout(this.engine.rules.turnMs));
    if (!ok) throw new Refused([`a second reader does not agree that the owner's answer covers this: ${said}`]);
    // While it was read someone may have begun on it, and the owner may have switched this off or written. The owner's word is looked at last.
    await this.free(item);
    needPower(store, "shelve-items", by);
    this.rulings.sameYes(yes, later);
    const note = `${done} on the owner's answer of ${new Date(yes.at).toISOString().slice(0, 10)}${yes.card ? ` to the card ${yes.card}` : " in the chat"}: "${yes.words.replace(/\s+/g, " ").slice(0, 600)}". ${why.trim()}`.replace(/^./, (c) => c.toUpperCase());
    await this.sources.shelve(was.id, how as Shelving, note, until);
    store.tx(() => (store.event("item.shelved", was.id, { how, note, by, ...(until ? { day } : {}) }), usedPower(store, "shelve-items", was.id, `"${was.title}" is ${done} in the tracker, on your answer "${yes.words.slice(0, 80)}"`)));
    return `${was.id} is ${done}. unshelve_item takes it back.${was.away.length > 0 ? ` These parts of it stay as they are: ${was.away.join("; ")}. Settle each on its own if the owner's answer covers it.` : ""}`;
  }

  async back(item: string, why: string, by: string): Promise<string> {
    const { store } = this.engine, { id, title } = await this.sources.whole(item), was = this.last(id);
    if (why.trim() === "") throw new Refused(["say why it comes back"]);
    if (was === null) throw new Refused([`${id} was not shelved from here, so it is not taken back from here`]);
    await this.sources.unshelve(id, was.how, `Taken back: ${why.trim()}`);
    this.stuck.delete(id);
    store.tx(() => (store.event("item.back", id, { why, by }), usedPower(store, "shelve-items", id, `"${title}" is open again in the tracker: ${why.trim()}`)));
    return `${id} is open again.`;
  }

  /** Put-off items that could not be brought back, so that each is told of once and tried again every time. */
  private readonly stuck = new Set<string>();

  /** Brings back what was put off until a day that has come, unless somebody has moved it since. One that fails holds up no other. */
  async due(): Promise<void> {
    const { store } = this.engine;
    for (const { ref } of store.all("select ref, json_extract(data, '$.day') day, type, max(seq) from events where type in ('item.shelved', 'item.back') group by ref having type = 'item.shelved' and day <= ?", store.now())) {
      try {
        if ((await this.sources.whole(ref)).status === "deferred") await this.back(ref, "the day it was put off until has come", "harness");
        else store.event("item.back", ref, { why: "somebody has moved it since", by: "harness" });
        this.stuck.delete(ref);
      } catch (error) {
        if (this.stuck.has(ref)) continue;
        this.stuck.add(ref);
        console.error(`${ref} was put off until today and could not be brought back:`, error);
        store.tx(() => this.engine.toLead({ by: "harness", text: `[harness] ${ref} was put off until a day that has come, and could not be brought back: ${(error as Error).message.slice(0, 400)}. It is tried again every minute. See what became of it in the tracker, and tell the owner if it is gone.` }));
      }
    }
  }

  /** The item, when nothing is in hand on it or inside it: an answer about one item says nothing of its parts. `away` names the parts that
      are not done, which are put off or stand under one that is. */
  async free(item: string, done = false): Promise<Whole & Readonly<{ away: readonly string[] }>> {
    const found = await this.sources.whole(item);
    if (found.status === "closed" || (found.status === "deferred" && !done)) throw new Refused([`${found.id} is ${found.status} already`]);
    const open = found.openParts.filter((p) => p.status !== "deferred");
    if (open.length > 0) throw new Refused([`${found.id} has open parts: ${open.map((p) => p.id).join(", ")}. Shelve those that the owner's answer covers, one by one`]);
    // A part that was put off, or one under it, may have been begun again here.
    const parts = await this.sources.within(found.id);
    for (const { id } of [found, ...parts]) {
      const task = this.engine.store.one("select t.id, case when t.state = 'done' then 'finished but not live' else t.state end state from tasks t left join cars c on c.task = t.id where t.source like ? and (t.state not in ('done', 'dropped') or (t.state = 'done' and c.state in ('queued', 'held', 'batched', 'ejected')))", `%:${id}`);
      if (task) throw new Refused([`${task.id} is ${task.state} and finishes ${id}. Settle that task first`]);
    }
    return { ...found, away: parts.filter((p) => !p.closed).map((p) => `${p.id}, ${JSON.stringify(p.title)}`) };
  }

  private question(item: Readonly<{ id: string; title: string; text: string; away: readonly string[] }>, done: string, why: string, yes: OwnersYes, later: Later): string {
    return `An item of the project's tracker is taken out of the work only on an answer of the owner. Judge whether the owner's answer below covers this item.
ok is true only when it is plain that the owner decided that this item is not to be done, or not for now, and that it be ${done}. An answer about other work, about part of the item, or one that the owner took back since is none. When in doubt, ok is false. why: one or two plain sentences.

${blocks([[`The item, which would be ${done}`, `${item.id}: ${item.title}\n\n${cut(item.text, 12_000)}`], ["Its parts that are put off, which stay so and may come back", item.away.join("\n")], ["What the orchestrator says", why], ...ownerParts(yes, later)])}`;
  }
}
