// Closes an item of the tracker as done, on proof alone: code that is live, the owner's own word, or parts that are all closed.
// Code finds the proof, and a second reader who has not seen the work compares it with all that the item asks for. What it
// does not show leaves the item open. A card can name the items its answer may finish, and then they are seen to as soon as
// the owner answers. The proof goes on the item, and unshelve_item opens it again.
import { blocks, cut } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import { ownerParts, spokeAfter, type Later } from "./owners-words.ts";
import { pathsOverlap } from "./plan.ts";
import { needPower, usedPower } from "./powers.ts";
import type { Project } from "./project.ts";
import type { Repo } from "./repo.ts";
import type { Reviews } from "./review.ts";
import type { OwnersYes, Rulings } from "./rulings.ts";
import type { Shelf } from "./shelf.ts";
import type { Sources, Whole } from "./sources.ts";
import type { Part } from "./areas.ts";
import type { Row } from "./store.ts";

/** What a card is asked to prove: the items its answer may finish, and what the answer has to say for that. */
export type Closes = Readonly<{ items: readonly string[]; passes: string }>;
type Kept = Readonly<{ note: string; by: string; words: string }>;
type Asked = Readonly<{ item: string; commits?: readonly string[]; words?: string; card?: string; why: string }>;
/** A commit that is live, with the files in it that no deploy of Hamlet's puts there. */
type Live = Readonly<{ sha: string; at: number; words: string; patch: string; apart: readonly string[] }>;
/** The second reader does not find the item finished. Asking again with the same proof changes nothing. */
class NotShown extends Refused {}
/** The owner wrote while it was read, so it is read once more with that. It is no fault, and counts as no try. */
class Moved extends Refused {}

const MOST = 8, TRIES = 3, WEEK = 7 * 86_400_000, PATCH = 40_000;
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

export class Finish {
  private readonly engine: Engine;
  private readonly project: Pick<Project, "deploys">;
  private readonly repo: Pick<Repo, "fetchMain" | "onMainOf" | "commitOf" | "holds" | "takenBack" | "diff">;
  private readonly sources: Pick<Sources, "whole" | "within" | "shelve" | "note">;
  private readonly shelf: Pick<Shelf, "free">;
  private readonly rulings: Pick<Rulings, "yesFor" | "sameYes" | "since">;
  private readonly reviews: Pick<Reviews, "judgeText">;
  /** The items being read now, so that a card's answer and the orchestrator do not both see to one. */
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(engine: Engine, project: Finish["project"], repo: Finish["repo"], sources: Finish["sources"], shelf: Finish["shelf"], rulings: Finish["rulings"], reviews: Finish["reviews"]) {
    this.engine = engine;
    this.project = project;
    this.repo = repo;
    this.sources = sources;
    this.shelf = shelf;
    this.rulings = rulings;
    this.reviews = reviews;
  }

  /** `step` is the effect it is carried out for. Such a one waits its turn, and the orchestrator is told to. */
  async done(asked: Asked, by: string, signal?: AbortSignal, step?: string): Promise<string> {
    needPower(this.engine.store, "close-done", by);
    const { id } = await this.sources.whole(asked.item);
    while (this.busy.has(id)) {
      if (!step) throw new Refused([`${id} is being looked at already. You are told what comes of it`]);
      await this.busy.get(id)!.catch(() => {});
    }
    signal?.throwIfAborted();
    const work = this.close(id, asked, by, signal, step);
    this.busy.set(id, work);
    try {
      return await work;
    } finally {
      this.busy.delete(id);
    }
  }

  private async close(id: string, { commits = [], words = "", card = "", why }: Asked, by: string, signal?: AbortSignal, step?: string): Promise<string> {
    const { store } = this.engine, before = await this.already(id);
    if (before !== null) return before;
    if (why.trim().length < 20) throw new Refused(["why says how the proof covers all that the item asks for"]);
    const was = await this.whole(id), parts = await this.sources.within(id);
    if (commits.length === 0 && words === "" && card === "" && parts.length === 0) throw new Refused(["give the proof: the commits that finished it, the card the owner answered, or the owner's own words in this chat"]);
    const live = await this.live(commits), yes = words === "" && card === "" ? null : this.rulings.yesFor(words, card);
    const later = this.rulings.since(yes?.seq ?? store.one("select coalesce(max(seq), 0) seq from events where at < ?", store.now() - WEEK)!.seq);
    const limit = AbortSignal.timeout(this.engine.rules.turnMs);
    const { ok, why: said } = await this.reviews.judgeText(`close:${id}`, this.question(was, parts, live, yes, later, why), signal ? AbortSignal.any([signal, limit]) : limit, step);
    if (!ok) throw new NotShown([`${id} stays open. The second reader does not find it finished: ${said}`]);
    // Meanwhile a part may have been opened, the switch turned, a change taken back out, or the owner may have written. The owner's word is looked at last.
    await this.whole(id);
    await this.live(commits);
    needPower(store, "close-done", by);
    if (spokeAfter(store, Math.max(yes?.seq ?? 0, later.to))) throw new Moved(["The owner has written something while this was looked at. Read it first, and ask for the step again if it still holds"]);
    if (yes) this.rulings.sameYes(yes, later);
    const proof = [...(live.length > 0 ? [`Live as ${live.map((c) => c.sha.slice(0, 12)).join(", ")}.`] : []), ...(yes ? [this.answer(yes)] : []), ...(live.length === 0 && !yes ? [`All ${parts.length} of its parts are closed.`] : [])].join(" ");
    const note = `${proof.startsWith("Live") ? "" : "Done. "}${proof} ${oneLine(why)} A second reader compared this with the item: ${oneLine(said)}`;
    const kept: Kept = { note, by, words: `"${was.title}" is closed as done. ${proof}` };
    // Kept first, so that a stop between the two is seen to by the next try.
    store.event("item.closing", id, kept);
    await this.sources.shelve(id, "done", note);
    return this.record(id, kept);
  }

  private record(id: string, { note, by, words }: Kept): string {
    const { store } = this.engine;
    store.tx(() => (store.event("item.shelved", id, { how: "done", note, by }), usedPower(store, "close-done", id, words)));
    return `${id} is closed as done. unshelve_item opens it again.`;
  }

  /** What to say of an item that is closed already, or null. One that was closed here just before a stop is recorded now. */
  private async already(id: string): Promise<string | null> {
    const { status, closed } = await this.sources.whole(id);
    if (status !== "closed") return null;
    const last = this.engine.store.one("select type, data from events where ref = ? and type in ('item.closing', 'item.shelved', 'item.back') order by seq desc limit 1", id);
    if (last?.type === "item.closing" && JSON.parse(last.data).note === closed) return this.record(id, JSON.parse(last.data));
    return `${id} is closed already, so nothing is left to do.`;
  }

  private readonly answer = (yes: OwnersYes): string => `The owner ${yes.card ? `answered the card ${yes.card}` : "wrote in the chat"} on ${day(yes.at)}: "${oneLine(yes.words).slice(0, 600)}".`;

  /** The item, when nothing is in hand on it and no part of it is left, also none that is put off. */
  private async whole(id: string): Promise<Whole> {
    const was = await this.shelf.free(id, true);
    if (was.away.length > 0) throw new Refused([`${id} has parts that are not done: ${was.away.join("; ")}. It stays open until they are`]);
    return was;
  }

  /** The commits, once code has seen that each is on main, that none was taken back out, and that every deploy its files need has put it live. */
  private async live(commits: readonly string[]): Promise<Live[]> {
    if (commits.length === 0) return [];
    if (commits.length > MOST) throw new Refused([`name ${MOST} commits at most, those that finished it`]);
    await this.repo.fetchMain();
    const found = await Promise.all(commits.map((c) => this.repo.commitOf(c))), { store } = this.engine;
    const main = await this.repo.onMainOf(found.map((c) => c.sha));
    return Promise.all(found.map(async ({ sha, at, words }) => {
      const short = sha.slice(0, 12);
      if (!main.has(sha)) throw new Refused([`${short} is not on main`]);
      const back = store.one("select task from cars where state != 'landed' and landed = ?", sha);
      if (back || (await this.repo.takenBack(sha, (batch) => store.one("select base from batches where id = ?", batch)?.base ?? null))) throw new Refused([`${short} was taken back out of the app, or is being worked on again${back ? ` (${back.task})` : ""}. If it landed again, name that commit`]);
      const files = await this.repo.diff(`${sha}^`, sha), { deploys } = this.project;
      const goes = (path: string): string[] => deploys.filter((d) => d.paths.some((p) => pathsOverlap(p, path))).map((d) => d.name);
      for (const name of new Set(files.flatMap((f) => goes(f.path)))) {
        const head = store.one("select json_extract(data, '$.head') head from events where ref = ? and type = 'deploy.live' order by seq desc limit 1", name)?.head;
        if (!head || !(await this.repo.holds(head, sha))) throw new Refused([`${short} is on main and not live yet: no ${name} deploy of Hamlet's has put it there. One made elsewhere does not count`]);
      }
      return { sha, at, words, patch: files.map((f) => f.patch).join(""), apart: files.map((f) => f.path).filter((p) => goes(p).length === 0) };
    }));
  }

  /** Steps on the live app that were run since, which is how some code goes live that no deploy covers. */
  private steps(from: number): string {
    return this.engine.store.all("select at, data from events where type = 'live.ended' and at >= ? order by seq", from).map((e) => { const s = JSON.parse(e.data); return `- ${new Date(e.at).toISOString()}: ${s.step}, ${oneLine(String(s.what)).slice(0, 200)}: ${s.outcome}`; }).join("\n");
  }

  private question(item: Whole, parts: readonly Part[], live: readonly Live[], yes: OwnersYes | null, later: Later, why: string): string {
    const comments = ((item as { comments?: readonly { at: string; by: string; text: string }[] }).comments ?? []).slice(-12), apart = [...new Set(live.flatMap((c) => c.apart))];
    return `An item of the project's tracker is closed as done only on proof. Judge whether what stands below proves that this item is finished. You decide nothing about whether it is wanted.
ok is true only when one of these holds, and the owner has not asked since to keep it open:
- The owner plainly says of this very item, or of the very thing it is about, that it is done or is to be closed. That is enough by itself.
- Everything the item asks for, most of all what it says about when it is done, is shown by the proof: by the live commits, by what the owner found and answered, by its closed parts, or by these together. A limit, such as a number of minutes, is met when the owner's answer is inside it. What was to be tried or seen on the live app is shown by the owner's answer or a record of it, and never by code alone.
A part that is missing or was closed without being done while the item still needs it, an answer about something else, a yes to doing it that does not say it was done, a commit that is only a plan, or a live file that nobody can say is live is no proof. What the orchestrator says is a claim. Comments on the item can narrow or widen what it asks for: a later one goes before an older one. When in doubt, ok is false. why: one or two plain sentences, with what is missing when something is. You stand in a copy of main, so read the code where that decides it.

${blocks([
  ["The item", `${item.id}: ${item.title}\n\n${cut(item.text, 12_000)}`], ["Its newest comments, oldest first", comments.map((c) => `- ${c.at}, ${c.by}: ${cut(oneLine(c.text), 1200)}`).join("\n")],
  ...(parts.length > 0 ? [["Its parts, all closed", parts.map((p) => `- ${p.id}: ${p.title}. Closed as: ${cut(oneLine(p.reason ?? "no reason given"), 300)}`).join("\n")] as const] : []),
  ...live.map((c) => [`A commit that code found on main and live, ${c.sha}`, `${c.words.trim()}\n\n${cut(c.patch, PATCH / live.length)}`] as const),
  ...(apart.length > 0 ? [["Files of these commits that no deploy covers. A test, a plan or a script needs none. Code that runs elsewhere is live only when a step below put it there", apart.slice(0, 200).join("\n")] as const, ["Steps run on the live app since", this.steps(Math.min(...live.map((c) => c.at)))] as const] : []),
  ["What the orchestrator says", why], ...ownerParts(yes, later),
])}`;
  }

  // ---- Items a card's answer may finish ----

  /** The items' own ids. Refuses those that a card cannot close, before the owner is asked. */
  async mayAsk(items: readonly string[]): Promise<string[]> {
    if (items.length > MOST) throw new Refused([`closes names ${MOST} items at most`]);
    const all = await Promise.all(items.map((i) => this.sources.whole(i)));
    for (const { id, status, openParts } of all) {
      if (status === "closed") throw new Refused([`${id} is closed already, so leave it out of closes`]);
      const left = [...new Set([...openParts, ...(await this.sources.within(id)).filter((p) => !p.closed)].map((p) => p.id))];
      if (left.length > 0) throw new Refused([`${id} has open parts, so no answer closes it: ${left.join(", ")}`]);
    }
    return [...new Set(all.map((i) => i.id))];
  }

  /** The owner has answered a card that names this item. It is closed when the answer proves it, and else the answer is written on it. */
  async carry(effect: Row, signal: AbortSignal): Promise<void> {
    const { store } = this.engine, card = effect.ref as string, { item, tries = 1 } = JSON.parse(effect.data);
    const { passes } = JSON.parse(store.one("select closes from decisions where id = ?", card)!.closes) as Closes;
    let words: string, again = false, outcome = "ok", count = tries;
    try {
      words = await this.done({ item, card, why: `This card was put to the owner to prove the item. It is proven when: ${passes}` }, "orchestrator", signal, effect.key);
    } catch (error) {
      if (signal.aborted && signal.reason?.name === "AbortError") return;
      const why = (error as Error).message;
      outcome = error instanceof NotShown ? "found problems" : "failed";
      again = error instanceof Moved || (outcome === "failed" && tries < TRIES);
      words = again ? "" : `${outcome === "failed" ? `${item} could not be closed: ${why}.` : why}${await this.kept(item, card, why)} ${outcome === "failed" ? "See what holds it, and use close_done with this card once it is settled" : "Start what is missing"}.`;
      count = error instanceof Moved ? tries : tries + 1;
    }
    this.engine.finish(effect.key, () => {
      if (again) return this.engine.effect(`close:${card}:${item}:${store.one("select count(*) n from effects where kind = 'close' and ref = ?", card)!.n + 1}`, "close", card, { item, tries: count });
      this.engine.toLead({ by: "harness", text: `[harness] On the owner's answer to ${card}: ${words}` });
    }, outcome);
  }

  /** Writes on an item what the owner answered and why it stays open. Gives what to add for the orchestrator. */
  private async kept(item: string, card: string, why: string): Promise<string> {
    try {
      await this.sources.note(item, `${this.answer(this.rulings.yesFor("", card))} ${oneLine(why)}`);
      return " The answer is written on it.";
    } catch (error) {
      console.error(`${item} could not be told of the answer to ${card}:`, error);
      return ` The answer could not be written on it: ${(error as Error).message.slice(0, 300)}.`;
    }
  }
}
