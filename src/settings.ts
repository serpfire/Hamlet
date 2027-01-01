// The Settings page: the few things the owner may want to change, and the history of those changes, each of which can be undone. A switch
// that was there before keeps its own tool, its own rule on who may use it, and its own event in the log.
import { Refused, type Engine } from "./engine.ts";
import type { News } from "./news.ts";
import { helperOff, switchHelper } from "./helper.ts";
import { focusFirst, switchFocusFirst } from "./order.ts";
import type { Queue } from "./queue.ts";
import { BY_TYPE } from "./store.ts";
import { isKey, type Key, KEYS, look, MOST, problem, rowOf } from "./tuning.ts";
import { switchUndrawn, undrawnOn } from "./undrawn.ts";

const LABELS: Readonly<Record<Key, string>> = { "new-work": "New work", agents: "Agents at once" };
/** One switch: `on` is how it stands, `turn` does what its own tool does, and `argument` is what that tool calls on or off. */
type Switch = Readonly<{ id: string; label: string; about: string; tool: string; argument: string; event: string; on: () => boolean; turn: (on: boolean, by: string) => void }>;
type Kept = Readonly<{ seq: number; at: number; id: string; was: string; now: string; by: string | null; back: string | null }>;
/** `power` names one of the powers: its undo is a press on its own switch. */
export type Change = Readonly<{ seq: number; at: number; label: string; was: string; now: string; by: string | null; undo: boolean; power?: string }>;
const word = (on: boolean): string => (on ? "on" : "off");

/** The tools that change what is on the page, with the argument that makes it a change where they can also only tell. */
const CHANGES: Readonly<Record<string, string | null>> = {
  set_setting: null, undo_setting: null, skip_version: null, switch_power: null, connect_github: null, show_github: null, switch_connector: null, use_plan: null, stop_plan: null,
  helper: "switch", focus_first: "state", undrawn_rule: "state", new_versions: "state",
};
export const changesSetting = (tool: unknown, args: any): boolean => typeof tool === "string" && Object.hasOwn(CHANGES, tool) && (CHANGES[tool] === null || Boolean(args?.[CHANGES[tool]!]));

const POWERS = { "edit-protected": "Edit protected files", "choose-model": "Choose the model", "card-answers": "Answer your cards", "undo-live": "Undo a live change", "live-errors": "Read the live app's errors", "shelve-items": "Close or put off tracker items on your answer", "combine-items": "Combine tracker items on your answer", "close-done": "Close tracker items that are proven done", "live-steps": "Run live steps you said yes to" } as const;
const SWITCHED = "power.switched", powerOf = (id: string): keyof typeof POWERS | null => (id.startsWith("power.") && Object.hasOwn(POWERS, id.slice(6)) ? (id.slice(6) as keyof typeof POWERS) : null);

export class Settings {
  private readonly engine: Engine;
  private readonly queue: Pick<Queue, "wake">;

  private readonly news: News | null;
  private readonly lookForNews: () => void;

  constructor(engine: Engine, queue: Pick<Queue, "wake">, news: News | null = null, lookForNews: () => void = () => {}) {
    this.engine = engine;
    this.queue = queue;
    this.news = news;
    this.lookForNews = lookForNews;
  }

  /** Sets one, or with null goes back to what is usual here. */
  set(key: string, value: string | null, by: string): void {
    if (!isKey(key)) throw new Refused([`setting is one of ${KEYS.join(", ")}`]);
    const { store, base } = this.engine, to = value === look(store, base, key).usual ? null : value, wrong = to === null ? null : problem(key, to);
    if (wrong !== null) throw new Refused([`${LABELS[key]}: ${wrong}`]);
    store.tx(() => {
      const was = look(store, base, key);
      if (to === was.set && was.bad === null) return;
      store.set(rowOf(key), to);
      store.event("setting.changed", key, { from: was.set, was: was.now, now: to ?? was.usual, by });
      this.engine.schedule();
    });
    // Words about finished work were kept while new work was paused.
    if (key === "new-work") this.queue.wake();
  }

  private switches(): Switch[] {
    const { engine, news } = this, { store } = engine;
    return [
      ...(news === null ? [] : [{ id: "news", label: "Tell me about new versions", about: `A card on Today says when a newer Hamlet is out. Nothing updates by itself. Once a day Hamlet reads one public file on GitHub, and sends nothing about you or your work.${news.on && news.failed !== null ? " The last try to read it did not work. Hamlet tries again within the hour." : ""}`, tool: "new_versions", argument: "state", event: "news.switched", on: () => news.on, turn: (on: boolean, by: string) => (news.switch(on, by), this.lookForNews()) }]),
      ...(engine.rules.helper === null ? [] : [{ id: "helper", label: "A stronger model steps in when reviews keep failing", about: "", tool: "helper", argument: "switch", event: "helper.switched", on: () => !helperOff(store), turn: (on: boolean, by: string) => switchHelper(store, on, by) }]),
      { id: "focus-first", label: "Work in your areas goes first", about: "Off, quick changes go first.", tool: "focus_first", argument: "state", event: "focus.first.switched", on: () => focusFirst(store), turn: (on, by) => (switchFocusFirst(store, on, by), store.tx(() => engine.schedule())) },
      { id: "undrawn", label: "Do not ask you about screen changes nobody can see", about: "", tool: "undrawn_rule", argument: "state", event: "undrawn.switched", on: () => undrawnOn(store), turn: (on, by) => switchUndrawn(store, on, by) },
    ];
  }

  /** Every change there was, oldest first. A switch's event that changed nothing is none, though what came before it is no longer the last word. */
  private kept(switches: readonly Switch[]): Readonly<{ all: Kept[]; last: ReadonlyMap<string, number> }> {
    const stands = new Map<string, boolean>(), last = new Map<string, number>(), all: Kept[] = [], types = ["setting.changed", SWITCHED, ...switches.map((s) => s.event)];
    for (const e of this.engine.store.all(`select seq, at, type, ref, data from events where ${BY_TYPE} and type in (${types.map(() => "?").join()}) order by seq`, ...types)) {
      const data = JSON.parse(e.data), found = switches.find((s) => s.event === e.type), id = found?.id ?? (e.type === SWITCHED ? `power.${e.ref}` : e.ref), before = stands.get(id) ?? true;
      if (!found && !isKey(id) && powerOf(id) === null) continue;
      last.set(id, e.seq);
      stands.set(id, data.on);
      const [was, now, back] = found ? [word(before), word(data.on), word(before)] : [data.was, data.now, data.from ?? null];
      if (was !== now) all.push({ seq: e.seq, at: e.at, id, was, now, by: data.by ?? null, back });
    }
    return { all, last };
  }

  /** Whether a change can be taken back: it is the last of its setting, still holds, and what was before it can still be put back. */
  private takesBack({ id, seq, was, now, back }: Kept, last: ReadonlyMap<string, number>, switches: readonly Switch[]): boolean {
    if (last.get(id) !== seq) return false;
    if (powerOf(id) !== null) return word(this.engine.store.setting(`power.off.${powerOf(id)}`) === null) === now;
    if (!isKey(id)) return word(switches.find((s) => s.id === id)!.on()) === now;
    const stands = look(this.engine.store, this.engine.base, id);
    return stands.now === now && (back === null ? stands.usual === was : problem(id, back) === null);
  }

  /** The changes, newest first. */
  history(most = 50): Change[] {
    const switches = this.switches(), { all, last } = this.kept(switches);
    return all.slice(-most).reverse().map((c) => ({ seq: c.seq, at: c.at, ...(powerOf(c.id) ? { power: powerOf(c.id)! } : {}), label: powerOf(c.id) ? POWERS[powerOf(c.id)!] : isKey(c.id) ? LABELS[c.id] : switches.find((s) => s.id === c.id)!.label, was: c.was, now: c.now, by: c.by, undo: this.takesBack(c, last, switches) }));
  }

  /** Puts back what stood before one change. That is a change of its own. */
  undo(seq: number, by: string): void {
    const switches = this.switches(), { all, last } = this.kept(switches), change = all.find((c) => c.seq === seq);
    if (!change) throw new Refused(["there is no such change"]);
    if (!this.takesBack(change, last, switches)) throw new Refused(["it was changed again since, so nothing is undone"]);
    if (powerOf(change.id) !== null) throw new Refused(["switch it back with switch_power"]);
    if (isKey(change.id)) return this.set(change.id, change.back, by);
    switches.find((s) => s.id === change.id)!.turn(change.back === "on", by);
  }

  /** Stored values that are passed over, each with why. */
  ignored(): Readonly<{ key: Key; label: string; value: string; why: string; usual: string }>[] {
    const { store, base } = this.engine;
    return KEYS.flatMap((key) => { const { bad, usual } = look(store, base, key); return bad === null ? [] : [{ key, label: LABELS[key], value: bad, why: problem(key, bad)!, usual }]; });
  }

  /** All that the page shows. `powers` are those the project has a use for, or null where Hamlet has no tool that switches them. */
  page(powers: readonly string[] | null): object {
    const { store, base } = this.engine, { now, usual } = look(store, base, "agents");
    return {
      agents: { now, usual, most: Math.max(MOST, Number(usual)) },
      switches: this.switches().map(({ id, label, about, tool, argument, on }) => ({ id, label, about, tool, argument, on: on() })),
      powers: powers ? Object.entries(POWERS).filter(([power]) => powers.includes(power)).map(([power, label]) => ({ power, label, on: store.setting(`power.off.${power}`) === null })) : null,
      ignored: this.ignored(),
      history: this.history(),
    };
  }
}
