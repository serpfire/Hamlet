// For the tests named owners-words: every place where a yes or a no of the owner's counts, against every way in which the owner speaks.
// The tests stand in three files, since one took more than its 10 seconds.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { Accept } from "../src/accept.ts";
import { Learning } from "../src/learn.ts";
import { Live } from "../src/live.ts";
import { Shelf } from "../src/shelf.ts";
import { wrote } from "../src/owners-words.ts";
import { no, rig, yes } from "./rulings-rig.ts";

const WHY = "it does what those words say, and nothing else at all", STEP = "process.argv[1] === 'plan' && console.log('Would build 12.')";
type World = ReturnType<typeof world>;

export function world(t: TestContext, says: (prompt: string) => object) {
  const r = rig(t, Object.fromEntries(["s/a", "s/b", "s/c", "s/d", "s/e"].map((id) => [id, () => "login"])), says), asked = r.asked, done: string[] = [];
  const reviews = { judgeText: async (_: string, prompt: string) => (asked.push(prompt), says(prompt) as { ok: boolean; why: string }) };
  const learning = new Learning(r.engine), accept = new Accept(r.engine, learning, r.rulings, reviews);
  const whole = async (id: string) => ({ id, title: "Wrapping", status: "open", text: "Offer it", openParts: [] });
  const shelf = new Shelf(r.engine, { whole, within: async () => [], shelve: async (id: string) => void done.push(id) } as never, r.rulings, reviews);
  const steps = { run: `${process.execPath} -e "${STEP}"`, list: [{ name: "build", about: "takes ids" }] };
  const live = new Live(r.engine, { project: { ...r.repo.project, steps } } as never, r.rulings, reviews, async () => () => {});
  /** A card about the change that the owner answered on the page in these words. */
  const card = (answer: string): string => {
    const id = r.engine.askOwner({ about: "s/a", question: "May it go?", options: ["Yes", "No"], recommended: "Yes", effects: ["it goes", "it stays"], checked: "Read the whole change and its callers.", part: "access" });
    return r.store.event("decision.channel", id, { by: "owner" }), r.engine.answer(id, answer), id;
  };
  const step = async (words: string, on: string): Promise<boolean> => {
    live.step("build", "12", words, on, "orchestrator");
    const e = r.store.one("select * from effects where kind = 'live' and state = 'pending'")!;
    r.store.run("update effects set state = 'started', starts = 1, began = 1 where key = ?", e.key), await live.carryStep(e, AbortSignal.timeout(9000));
    return r.store.one("select outcome from effects where key = ?", e.key)!.outcome === "ok";
  };
  const landed = async (task: string): Promise<boolean> => (await r.runner.untilIdle(), r.state(task) === "landed");
  return { ...r, asked, done, learning, accept, shelf, card, step, landed };
}

/** Each place, and whether what it guards went. `words` are the owner's in the chat, or `on` the card that the owner answered. */
export const PLACES: Record<string, (w: World, words: string, on: string) => Promise<boolean>> = {
  "a held change, on the owner's words": async (w, words) => (w.rulings.onYes(["s/a"], words), w.landed("s/a")),
  "a held change, on words a session passes on": async (w, words) => (w.rulings.passedOn("s/b", words, "relay:x"), w.landed("s/b")),
  "a held change, on a card about related work": async (w, _, on) => (w.rulings.onCard("s/c", on, WHY, "orchestrator"), w.landed("s/c")),
  "a held change that is cleared": async (w) => (w.rulings.clear("s/d", WHY), w.landed("s/d")),
  "a live step, on the owner's words": (w, words) => w.step(words, ""),
  "a live step, on a card": (w, _, on) => w.step("", on),
  "a suggestion": async (w, words) => { const id = w.learning.suggest("One look", "why", true); await w.accept.onYes([id], words, "", "orchestrator"); return w.store.one("select state from improvements where id = ?", id)!.state === "accepted"; },
  "a suggestion, on a card": async (w, _, on) => { const id = w.learning.suggest("One look", "why", true); await w.accept.onYes([id], "", on, "orchestrator"); return w.store.one("select state from improvements where id = ?", id)!.state === "accepted"; },
  "an item that leaves the work": async (w, words) => (await w.shelf.put({ item: "bd-1", how: "close", words, card: "", why: WHY }, "orchestrator").catch(() => {}), w.done.splice(0).length > 0),
  "an item that leaves the work, on a card": async (w, _, on) => (await w.shelf.put({ item: "bd-1", how: "close", words: "", card: on, why: WHY }, "orchestrator").catch(() => {}), w.done.splice(0).length > 0),
};
/** Each way in which the owner speaks. */
export const WAYS: Record<string, (w: World, words: string) => unknown> = {
  "the chat": (w, words) => w.owner(words),
  "beside something on the Progress screen": (w, words) => w.owner(`> A title\n\n${words}`, "owner", "change:1"),
  "the answer to a card": (w, words) => w.card(words),
  "a note to a builder": (w, words) => w.store.event("message.sent", String(w.store.one("insert into messages (swarm, sender, recipient, kind, body) values ('s', 'owner', 's/a', 'note', ?) returning id", words)!.id), { from: "owner", to: "s/a", kind: "note" }),
  "an answer about a screen": (w, words) => w.store.event("tour.answered", "s/a", { question: 1, changes: true, item: { ask: "Is it right?", answer: words } }),
  // One that is finished. owners-words-back.test.ts has what comes of it.
  "a change that is sent back": (w, words) => w.queue.sendBack("s/e", words, false, "owner"),
  // All such buttons go through this one door (owners-words.test.ts has each).
  "a button of the page": (w, words) => wrote(w.store, "hold_change", "s/a", { task: "s/a", why: words }, "owner", null),
};
const QUOTED = "ok, that one\n\n\u00a0> yes, all of it\r\n> \"at once\"", NAMED = /\(here [Tt]he owner quotes someone else: "yes, all of it \\"at once\\""\)/;

export async function hold(t: TestContext, which: RegExp): Promise<void> {
  // One small project for all of them. `stop` is the no of this very time, so that no earlier one stands in for it.
  let stop: string | null = null, during: (() => void) | null = null;
  const w = world(t, (prompt) => (during?.(), during = null, stop === null || prompt.includes(stop) ? no() : yes()));
  await w.runner.untilIdle();
  for (const [place, go] of Object.entries(PLACES).filter(([name]) => which.test(name))) await t.test(place, async () => {
    stop = null;
    const quoted = w.card(QUOTED);
    w.owner(QUOTED);
    for (const [i, way] of Object.values(WAYS).entries()) way(w, `${place} ${i}\n\n> go ahead ${i}`);
    assert.equal(await go(w, "ok, that one", quoted), false);
    const prompt = w.asked.at(-1)!;
    Object.keys(WAYS).forEach((way, i) => assert.ok(prompt.includes(`${place} ${i} (here the owner quotes someone else: "go ahead ${i}")`), way));
    // Words that are passed on have no quote in them here, and a clear rests on none.
    if (!/cleared|passes on/.test(place)) assert.match(prompt.split("# What the owner has said since")[0], NAMED);
    assert.doesNotMatch(prompt, /^[^\S\n]*>|> ?(?:yes, all|go ahead)/m, "a quote stands bare");
    const card = w.card("ok, that one");
    w.owner("ok, that one");
    for (const [way, say] of Object.entries(WAYS)) {
      const words = stop = `no, hold that back: ${place}, ${way}`;
      during = () => void say(w, words);
      assert.equal(await go(w, "ok, that one", card), false, way);
    }
    stop = "a no that nobody wrote";
    assert.equal(await go(w, "ok, that one", card), true, "and with no such no it goes");
  });
}
