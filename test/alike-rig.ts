// What the tests of items that are alike share: a bakery's tracker in memory, a Jev that says what the test wants, and the harness around both.
import { Combine } from "../src/combine.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Gather } from "../src/gather.ts";
import { NoKey, type Asked } from "../src/jev.ts";
import { Meaning } from "../src/meaning.ts";
import { Points, type Advise } from "../src/points.ts";
import { Queue } from "../src/queue.ts";
import { Rulings } from "../src/rulings.ts";
import { Same } from "../src/same.ts";
import { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";
import { tracker, type Bead } from "./tracker-rig.ts";

export type Given = Partial<Bead> & { id: string; title: string; parent?: string; on?: string[] };
export const NOW = Date.parse("2027-01-10T09:00:00Z");
/** Two that say the same in nearly the same words, two that are somewhat alike, and some that have nothing to do with them. */
export const ITEMS: readonly Given[] = [
  { id: "bd-1", title: "The basket forgets its items after a reload", description: "Reloading the checkout page empties the basket. Keep its items in src/basket/store.ts so that they outlive a reload.", priority: 3 },
  { id: "bd-2", title: "Basket loses its items after a reload", description: "After a reload of the checkout page the basket is empty. src/basket/store.ts has to keep its items over a reload.", priority: 1 },
  { id: "bd-3", title: "Show the oven's temperature on the wall screen", description: "The bakers look at the wall screen. Read the oven's temperature from src/oven/probe.ts every minute and show it there." },
  { id: "bd-4", title: "Warn the bakers when it gets too hot", description: "When src/oven/probe.ts reads over 280 degrees, a red light comes on in the kitchen until somebody presses it." },
  { id: "bd-5", title: "Send the weekly invoice as a PDF", description: "Customers who buy on account get one invoice a week. Make it a PDF in src/invoice/pdf.ts and mail it on Monday." },
  { id: "bd-6", title: "Search finds cakes by their allergens", description: "Typing nuts lists all cakes without nuts. The filter goes into src/search/filter.ts." },
];

/** What the owner can pick of a group as the page shows it: what only one of them asks for. */
export const open = <P extends { twin: string | null }>({ points }: { points: readonly P[] }): P[] => points.filter((p) => p.twin === null);

export function bakery(given: readonly Given[] = ITEMS, more: Readonly<{ project?: object; jev?: ((a: string, b: string) => number | Readonly<{ same: number; part: number }> | Promise<number>) | null; says?: (point: string) => number; advise?: Advise; means?: (text: string) => readonly number[] | Promise<readonly number[]>; defines?: Readonly<Record<string, string>> }> = {}) {
  const at = { now: NOW }, store = new Store(":memory:", () => (at.now += 1)), engine = new Engine(store, { ...RULES, slots: 0 }), t = tracker(given);
  const project = { sources: ["bead"], repo: "/", follow: [], track: null, deploys: [], landChecks: [], buildChecks: [], early: [], allowChecks: ["true"], quickChecks: ["true"], models: {}, rules: engine.rules, liveErrors: null, steps: null, ...more.project };
  const defines = new Map(Object.entries(more.defines ?? {})), repo = { project, listMain: async () => ["src/basket/store.ts", "src/oven/probe.ts", "src/invoice/pdf.ts", "src/search/filter.ts"], upstreamNow: async () => "x", definesMain: async () => defines }, queue = new Queue(engine, repo as never, {} as never);
  const sources = new Sources(engine, queue, repo as never, t.exec), asked: string[] = [];
  const same = new Same(store, async (a, b) => { asked.push(`${a.id} ${b.id}`); if (!more.jev) throw new Error("Jev has no key on this machine"); return more.jev(a.id, b.id); });
  const rulings = new Rulings(engine, queue, repo as never, {} as never), read: string[] = [];
  const meaning = more.means ? new Meaning(store, (texts) => Promise.all(texts.map(async (t) => { read.push(t); const n = await more.means!(t), long = Math.hypot(...n) || 1; return Float32Array.from(n, (x) => x / long); }))) : null;
  const questions: Asked[] = [], points = new Points(engine, sources, { jev: async (ask) => {
    questions.push(ask);
    if (!more.says) throw new NoKey("Jev has no key on this machine");
    return Object.fromEntries(Object.entries(ask.questions).map(([name, q]) => [name, more.says!(/"([^]*)"\. Does/.exec(q.instructions)![1])]));
  }, meaning, ...(more.advise ? { advise: more.advise } : {}) });
  const gather = new Gather(engine, sources, repo, same, meaning), combine = new Combine(engine, sources, gather, rulings, points);
  const tools = makeTools(engine, queue, project as never, {} as never, {} as never, undefined, sources, undefined, undefined, rulings, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, gather, combine);
  const call = async (name: string, args: object, by = "orchestrator"): Promise<any> => callTool(tools, name, args, by);
  const says = (text: string) => store.event("chat.reply", "orchestrator", { text }), owner = (text: string) => store.event("chat.line", "orchestrator", { from: "owner", text });
  const events = (type: string) => store.all("select ref, data from events where type = ? order by seq", type).map((e) => ({ ref: e.ref as string, ...JSON.parse(e.data) }));
  const task = (key: string, source?: string, extra: object = {}) => ({ key, title: `Do ${key}`, brief: `Work on ${key}`, deps: [], files: [`${key}.txt`], checks: ["true"], ...(source ? { source: `bead:${source}` } : {}), ...extra });
  return { ...t, at, store, engine, sources, same, gather, combine, points, questions, tools, call, says, owner, events, task, asked, read };
}
