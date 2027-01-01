// Whether two items are one piece of work. Code says so by itself where it is plain. In the gray between, Jev (jev.ts) is
// asked, about one pair at a time and with nothing but the two texts, and code decides by the chance it gives. Every answer
// is kept with how alike the two were, so that each pair is asked about once, and so that the lines can be set anew by what
// the owner combined and what the owner kept apart.
import { createHash } from "node:crypto";
import { copies, NEAR, within, type Thing } from "./alike.ts";
import { cut } from "./blocks.ts";
import { chances, NoKey, type Asked } from "./jev.ts";
import type { Store } from "./store.ts";

/** Two items and how alike they are in words (alike.ts). `close` is how near they are in meaning, and with `meant` that alone is reason to ask Jev. */
export type Two = Readonly<{ a: Thing; b: Thing; score: number; close?: number; meant?: boolean }>;
/** What came of it, and what decided: how alike they are, Jev, or for want of Jev's answer the line that code draws through the gray. `part` is the chance that two which
    are not one still ask for some of the same. */
export type Verdict = Readonly<{ one: boolean; by: "words" | "jev" | "line"; sure?: number; part?: number }>;
/** The chance from 0 to 1 that these two are one piece of work, and that they have a part of it in common. It throws when it cannot say. */
export type Compare = (a: Thing, b: Thing, signal: AbortSignal) => Promise<number | Readonly<{ same: number; part: number }>>;

/** From CLEAR on two are one when one is a copy of the other, and Jev is asked about the rest. Under NEAR they are not, unless they mean nearly the same:
    such a pair is one if Jev says so, and never by code alone, since other work on the same page means nearly the same too. Where Jev has not answered, the
    line between is LINE: read by hand on the same real tracker, most of the groups over it were one piece of work written down twice. */
export const CLEAR = 0.6, LINE = 0.4;
/** Parts of one epic share its words, since one hand wrote them in one go. So they are gray from LINE on only, and have to be this alike to be one without Jev. */
const CLEAR_PARTS = 0.7;
/** What Jev has to give. A miss costs more than a look, since nothing is combined without the owner. It was not tried on answers that are known yet. */
export const YES = 0.5;
/** From where on nobody has to read the two before many are combined with one press. */
export const SURE = 0.8;
/** What Jev has to give for two that are not one to be shown as two that share some of their work. */
export const SHARE = 0.8;
/** How many are asked about side by side, how many in all when somebody waits for it and how many of those side by side, and how long Jev is left alone after it did not answer. */
const AT_ONCE = 4, FEW = 20, HURRY = 10, REST_MS = 600_000;
/** What Jev reads of one item. Over about 32,000 letters in all it is slower and less exact. */
const LONG = 12_000;

export const asked = (a: Thing, b: Thing): Asked => ({
  state: { first: { title: a.title, text: cut(a.text, LONG) }, second: { title: b.title, text: cut(b.text, LONG) } },
  questions: { same: {
    type: "noul",
    instructions: "first and second are two items on the list of work for one app. Would one change, made once, do what both of them ask for? Judge by what is to be changed and what for, not by how alike the words are.",
    criteria: {
      true: "They are one piece of work, written down twice: the same thing is to change for the same reason, and once either is done, nothing or only a small detail of the other is left",
      false: "They are two pieces of work: they change different things, or one asks for what the other says not to do, or a real part of one is left once the other is done. Two that only share a page, a file or a topic are two",
    },
  }, part: {
    type: "noul",
    instructions: "first and second are two items on the list of work for one app. Each may ask for several things. Is there at least one change that both of them ask for, so that it would be made twice if each were done by somebody who had not read the other?",
    criteria: {
      true: "At least one thing that is to be changed is asked for in both, in whatever words: once one of the two is done, that part of the other is done too",
      false: "Nothing that either asks for is done by doing the other. They may still share a page, a file, a topic, a cause, or the place where somebody found them",
    },
  } },
});
/** How near two are in words and in meaning together, to put the likeliest first. */
export const nearness = (m: Readonly<{ score: number; close?: number }>): number => m.score + (m.close ?? 0);
/** Asks Jev (jev.ts). */
export const jevSame: Compare = (a, b, signal) => chances(asked(a, b), signal).then(({ same, part }) => ({ same, part }));

export class Same {
  private readonly store: Store;
  private readonly compare: Compare;
  private readonly prints = new WeakMap<Thing, string>();
  private readonly going = new Map<string, Promise<void>>();
  private said: Map<string, Readonly<{ sure: number; part: number | null }>> | null = null;
  private restsUntil = 0;
  /** Why Jev could not be asked when it was last tried, or null. */
  trouble: string | null = null;
  /** Whether that is only for want of a key, which not everybody wants to keep. */
  keyless = false;

  constructor(store: Store, compare: Compare = jevSame) {
    this.store = store;
    this.compare = compare;
  }

  /** From where on two are gray, and from where on a copy is one without Jev. */
  private band({ a, b }: Two): readonly [from: number, clear: number] {
    return a.parent && a.parent === b.parent ? [LINE, CLEAR_PARTS] : [NEAR, CLEAR];
  }

  /** What stands for these two texts, whichever comes first. When a word of either changes, it is another pair. */
  private print({ a, b }: Two): string {
    const [x, y] = [a, b].map((t) => { let p = this.prints.get(t); if (!p) this.prints.set(t, (p = createHash("sha256").update(JSON.stringify([t.title, t.text])).digest("hex"))); return p; }).sort();
    return `${x} ${y}`;
  }

  /** What Jev has answered, by the print of the pair. It is looked up many times for each pair of a long list, so all of it is kept at hand. */
  private answers(): Map<string, Readonly<{ sure: number; part: number | null }>> {
    return (this.said ??= new Map(this.store.all("select print, sure, part from alikes").map((r) => [r.print, { sure: r.sure, part: r.part }])));
  }

  verdict(two: Two): Verdict {
    const [from, clear] = this.band(two);
    if (within(two.a, two.b) || within(two.b, two.a)) return { one: false, by: "words" };
    const { sure, part } = this.answers().get(this.print(two)) ?? {};
    // How alike two are moves with the whole list, so a no of Jev's to these very words stands.
    if (two.score >= clear && (sure === undefined || sure >= YES) && copies(two.a, two.b)) return { one: true, by: "words" };
    if (sure !== undefined) return { one: sure >= YES, by: "jev", sure, ...(sure < YES && typeof part === "number" ? { part } : {}) };
    return two.score < from && !two.meant ? { one: false, by: "words" } : { one: two.score >= (clear === CLEAR ? LINE : clear), by: "line" };
  }

  /** The same as a number, to weigh several together: what Jev said for sure, and else how alike they are. */
  weight(two: Two): number {
    const { one, by } = this.verdict(two);
    return by === "jev" ? Number(one) : two.score;
  }

  /** Whether Jev has still to say if two are one, or with `parts` also if two that it answered about before it was asked for that have a part in common. */
  private owes(two: Two, parts: boolean): boolean {
    const { one, by, part } = this.verdict(two);
    return by === "line" || (parts && by === "jev" && !one && part === undefined);
  }

  /** Those of them that Jev has still to be asked about, the most alike first, and after them those where only their parts are still open. */
  left(twos: readonly Two[], parts = false): Two[] {
    const first = (t: Two): number => Number(this.verdict(t).by === "line");
    return twos.filter((t) => this.owes(t, parts)).sort((x, y) => first(y) - first(x) || nearness(y) - nearness(x));
  }

  /** Has Jev asked about the most alike of these, for as long as somebody can wait. What it has not answered by then is decided by code's own line. */
  async ask(twos: readonly Two[], ms = 10_000, most = FEW): Promise<void> {
    const left = this.left(twos).slice(0, most), signal = AbortSignal.timeout(ms);
    // One of them may be asked about already, by who had more time.
    if (left.length > 0) await Promise.race([this.settle(left, signal, HURRY), new Promise((go) => signal.addEventListener("abort", go))]);
  }

  /** Has Jev asked about all of these, a few at a time. It stops at the first that fails, and is not tried again for a while. */
  async settle(twos: readonly Two[], signal: AbortSignal = AbortSignal.timeout(3_600_000), atOnce = AT_ONCE, parts = false): Promise<void> {
    const left = this.left(twos, parts);
    await Promise.all(Array.from({ length: atOnce }, async () => {
      for (let two = left.shift(); two && !signal.aborted && this.store.now() >= this.restsUntil; two = left.shift()) if (this.owes(two, parts)) await this.about(two, signal);
    }));
  }

  private about(two: Two, signal: AbortSignal): Promise<void> {
    const print = this.print(two), before = this.going.get(print);
    if (before) return before;
    const [a, b] = [two.a, two.b].sort((x, y) => (x.id < y.id ? -1 : 1));
    const mine = this.compare(a, b, signal).then((said) => {
      const { same, part } = typeof said === "number" ? { same: said, part: 0 } : said, had = this.answers().get(print);
      (this.trouble = null), (this.keyless = false);
      // What it said first of these very words stands, and only what it was not asked then is added.
      this.store.run("insert into alikes (print, a, b, score, close, sure, part, at) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict do update set part = coalesce(part, excluded.part)", print, a.id, b.id, two.score, two.close ?? null, same, part, this.store.now());
      this.answers().set(print, { sure: had?.sure ?? same, part: had?.part ?? part });
    }, (error: Error) => {
      // Whoever waited had no more time. That says nothing of Jev.
      if (signal.aborted) return;
      if (this.trouble !== error.message) console.error("Jev was not asked whether two items are the same:", error.message);
      (this.trouble = error.message), (this.keyless = error instanceof NoKey), (this.restsUntil = this.store.now() + REST_MS);
    }).finally(() => this.going.delete(print));
    this.going.set(print, mine);
    return mine;
  }
}
