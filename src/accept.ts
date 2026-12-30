// Accepts a suggested change to Hamlet that only the owner can accept, on a yes the owner has given already: in the chat, or on a card
// the owner answered on the page. Code finds the yes and a second reader has to agree that it covers this very suggestion, so the owner
// is not asked the same thing twice, and nobody accepts one alone. Accepting puts it on the list of what is built and
// switches nothing on.
import { blocks } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import type { Learning } from "./learn.ts";
import type { Reviews, Verdict } from "./review.ts";
import { ownerParts, type Later } from "./owners-words.ts";
import type { OwnersYes, Rulings } from "./rulings.ts";
import type { Row } from "./store.ts";

/** So many at once: each is read by itself. */
const MOST = 5;

export class Accept {
  private readonly engine: Engine;
  private readonly learning: Pick<Learning, "settle">;
  private readonly rulings: Pick<Rulings, "yesFor" | "sameYes" | "since">;
  private readonly reviews: Pick<Reviews, "judgeText">;

  constructor(engine: Engine, learning: Pick<Learning, "settle">, rulings: Pick<Rulings, "yesFor" | "sameYes" | "since">, reviews: Pick<Reviews, "judgeText">) {
    this.engine = engine;
    this.learning = learning;
    this.rulings = rulings;
    this.reviews = reviews;
  }

  /** Accepts each of these that the yes covers, and says of every other why it stays open. */
  async onYes(ids: readonly number[], words: string, card: string, by: string): Promise<string> {
    if (by !== "orchestrator") throw new Refused(["this is for the orchestrator, which finds the owner's yes in its own chat and cards. The owner accepts on the page"]);
    const each = [...new Set(ids)];
    if (each.length === 0 || each.length > MOST || each.some((id) => !Number.isInteger(id))) throw new Refused([`improvements names 1 to ${MOST} suggestions by number`]);
    const rows = each.map((id) => this.open(id)), yes = this.rulings.yesFor(words, card), later = this.rulings.since(yes.seq), signal = AbortSignal.timeout(this.engine.rules.turnMs);
    const read = await Promise.allSettled(rows.map((row) => this.reviews.judgeText(`accept:${row.id}`, question(row, yes, later), signal)));
    return rows.map((row, i) => `${row.id}: ${this.settle(row, yes, later, read[i])}`).join("\n");
  }

  private settle(row: Row, yes: OwnersYes, later: Later, read: PromiseSettledResult<Verdict>): string {
    if (read.status === "rejected") return `still open, since the second reader could not be asked (${(read.reason as Error).message}). Try once more later`;
    if (!read.value.ok) return `still open. The second reader does not find that the owner's yes covers it: ${read.value.why} Put it to the owner with ask_owner, and do not ask for another reading of the same words`;
    try {
      // The owner may have written, answered otherwise or settled it on the page while it was read.
      this.rulings.sameYes(yes, later);
      const now = this.open(row.id);
      if (now.title !== row.title || now.why !== row.why) throw new Refused(["it was changed while it was read"]);
      const where = yes.card ? `on the card ${yes.card}` : "in the chat";
      this.learning.settle(row.id, "accepted", "owner", `${where}, ${new Date(yes.at).toISOString().slice(0, 10)}: "${yes.words.replace(/\s+/g, " ").slice(0, 600)}"`);
      this.engine.store.event("improvement.on-yes", String(row.id), { yes, reader: read.value.why });
    } catch (error) {
      if (error instanceof Refused) return `still open: ${error.problems.join("; ")}`;
      throw error;
    }
    return "accepted on the owner's yes. Tell the owner in one line";
  }

  /** The suggestion, while it waits for the owner. */
  private open(id: number): Row {
    const row = this.engine.store.one("select * from improvements where id = ?", id);
    if (!row) throw new Refused([`there is no improvement ${id}`]);
    if (row.state !== "open") throw new Refused([`improvement ${id} is ${row.built !== null ? "built" : row.state} already`]);
    if (row.owner !== 1) throw new Refused([`improvement ${id} loosens nothing, so it is yours to accept with settle_improvement`]);
    return row;
  }
}

const question = (row: Row, yes: OwnersYes, later: Later): string => `A suggested change to Hamlet, the harness that builds this app, waits for a yes of the owner. It would loosen a limit, a review rule or what needs the owner, so nobody else may accept it. Judge whether the owner's words below already say yes to this very suggestion.
${blocks([[`The suggestion, number ${row.id}`, `${row.title}\n\n${row.why}`], ...ownerParts(yes, later)])}

ok is true only when the owner plainly says yes to this suggestion: by its number, by its title, or by an answer to words that described this same change. What the owner was shown has to say all that the suggestion would loosen. A yes to one part of it, to something narrower, like it or next to it, to a list that was not shown, to looking into it, a question, a condition that is not known to be met, words that could be read two ways, or a yes that the owner took back since is not one. When in doubt, ok is false. why: one or two plain sentences.`;
