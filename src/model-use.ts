// The one place through which the improvement loop uses a model. A run is asked for with its limits, the owner says yes with a tap, and
// only then can it be started: the same run, never past its limits. All of it stands in one file in the folder that no agent can read
// or write, since a run goes on beside Hamlet, in a program of its own, and may be stopped and taken up again.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { claudeWorker, type ClaudeOptions } from "./claude.ts";
import { codexWorker } from "./codex.ts";
import type { Tools } from "./control.ts";
import { Refused } from "./engine.ts";
import { ownHome } from "./exec.ts";
import type { Worker } from "./ports.ts";

export const KINDS = ["reviewers", "replay", "ideas", "model-day", "search", "self-build"] as const;
export type Kind = (typeof KINDS)[number];
/** The hard limits: calls of a model, tokens as the provider counts them with what is read again, and hours since the run first began. */
export type Most = Readonly<{ calls: number; tokens: number; hours: number }>;
/** `what` is told to the owner, in a sentence or two with the real numbers. `run` is all that the run is to do, as plain data: it is kept with the
    yes, and whoever starts the run takes it from there. So a yes for one run is none for another. */
export type Plan = Readonly<{ kind: Kind; what: string; run: unknown; most: Most }>;
export type Used = Readonly<{ calls: number; tokens: number }>;
export type Use = Plan & Used & Readonly<{ id: number; at: number; state: "asked" | "yes" | "no" | "stopped" | "ended"; began: number | null; note: string;
  /** When it ended, and what it showed as plain data, for the page to draw. */
  over?: number; shows?: unknown;
  /** The plan it ran on then has room again from `until` on, as its provider said at `at`. */
  rests?: Readonly<{ at: number; until: number }> }>;
type Line = Readonly<{ id: number; at: number; type: "asked" | "yes" | "no" | "began" | "used" | "rests" | "stopped" | "ended"; plan?: Plan; until?: number; over?: number; calls?: number; tokens?: number; note?: string; shows?: unknown }>;

/** From this share of the plan on, a run waits: the rest is for the daily work. */
const LEAVE = 0.7, HOUR = 3_600_000, LOOK_MS = 5000;
export const useFile = (name: string): string => join(ownHome(), `${name}.model-use.jsonl`);
/** A short name for plain data, such as all that a version is told: the same data has the same one. */
export const printOf = (data: unknown): string => createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);

function write(file: string, line: Line): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // One short line at a time, so that two programs never write into each other.
  appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Every run that was ever asked for, the oldest first, with what it used so far. One that has had its hours or its tokens is over, so that asking for the same again puts a new one before the owner. */
export function uses(file: string, now = Date.now()): Use[] {
  const all = new Map<number, Use>(), last = new Map<number, number>();
  for (const text of existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []) {
    const l = JSON.parse(text) as Line, had = all.get(l.id);
    if (l.type === "asked") all.set(l.id, { ...l.plan!, id: l.id, at: l.at, state: "asked", began: null, note: "", calls: 0, tokens: 0 });
    else if (had === undefined) throw new Error(`${file}: run ${l.id} was never asked for`);
    else if (l.type === "used") (l.tokens && last.set(l.id, l.at)), all.set(l.id, { ...had, calls: had.calls + (l.calls ?? 0), tokens: had.tokens + (l.tokens ?? 0), shows: l.shows ?? had.shows });
    else if (l.type === "rests") all.set(l.id, { ...had, rests: { at: l.at, until: l.until! } });
    else if (l.type === "began") all.set(l.id, { ...had, began: had.began ?? l.at });
    else all.set(l.id, { ...had, state: l.type, note: l.note ?? "", ...(l.type === "ended" ? { over: l.over ?? had.over ?? l.at, shows: l.shows ?? had.shows } : {}) });
  }
  return [...all.values()].map((u) => (u.state !== "yes" ? u : u.began !== null && now - u.began > u.most.hours * HOUR ? { ...u, state: "ended", over: u.began + u.most.hours * HOUR, note: `it has had its ${u.most.hours} hours` } : u.tokens >= u.most.tokens ? { ...u, state: "ended", over: last.get(u.id)!, note: `it has used its ${u.most.tokens} tokens` } : u));
}

/** What the page and the tools do with it: ask, answer and stop. */
export class ModelUses {
  readonly file: string;
  private readonly now: () => number;
  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
  }

  list(): Use[] {
    return uses(this.file, this.now());
  }

  /** Asked for twice, it is the same run, as long as it can still be used. */
  ask(plan: Plan): number {
    const { kind, what, run, most } = plan, all = this.list();
    const problems = [...(KINDS.includes(kind) ? [] : [`kind is one of ${KINDS.join(", ")}`]), ...(typeof what === "string" && what.trim() !== "" ? [] : ["say what it is for"]), ...(run === undefined || run === null ? ["say what is to be run"] : []), ...(["calls", "tokens", "hours"] as const).filter((k) => !(Number.isFinite(most?.[k]) && most[k] > 0)).map((k) => `most.${k} is a number above 0`)];
    if (problems.length > 0) throw new Refused(problems);
    const same = all.find((u) => ["asked", "yes"].includes(u.state) && u.calls < u.most.calls && fits(u, plan)), id = same?.id ?? (all.at(-1)?.id ?? 0) + 1;
    if (same === undefined) write(this.file, { id, at: this.now(), type: "asked", plan: { kind, what: what.trim(), run, most: { calls: most.calls, tokens: most.tokens, hours: most.hours } } });
    return id;
  }

  /** The owner's own tap. It spends the owner's plan, so words that someone passes on are not enough. */
  answer(id: number, yes: boolean, by: string): void {
    if (by !== "owner") throw new Refused(["only the owner lets a run use a model, with the button on the Progress page"]);
    if (this.one(id).state !== "asked") throw new Refused([`run ${id} does not wait for an answer`]);
    write(this.file, { id, at: this.now(), type: yes ? "yes" : "no" });
  }

  /** For a tap that starts the work itself, such as Build this: the page showed the limits beside the button. */
  allow(plan: Plan, by: string): number {
    if (by !== "owner") throw new Refused(["only the owner starts this, with its button on the page"]);
    const id = this.ask(plan);
    if (this.one(id).state === "asked") this.answer(id, true, by);
    return id;
  }

  /** Anyone may stop one. Its next call is refused, and a call that is going on ends with its next step. */
  stop(id: number, why: string): void {
    if (!["asked", "yes"].includes(this.one(id).state)) throw new Refused([`run ${id} is over`]);
    write(this.file, { id, at: this.now(), type: "stopped", note: why.slice(0, 500) });
  }

  private one(id: number): Use {
    const found = this.list().find((u) => u.id === id);
    if (found === undefined) throw new Refused([`there is no run ${id}`]);
    return found;
  }
}

const fits = (a: Plan, b: Plan): boolean => a.kind === b.kind && JSON.stringify(a.run) === JSON.stringify(b.run) && (["calls", "tokens", "hours"] as const).every((k) => a.most[k] === b.most[k]);

/** Nothing more may be used. The run keeps what it has and says so. */
export class Spent extends Error {}
/** Nothing more may be used just now, and the same run can go on later without anybody doing anything. */
export class Later extends Spent {}
/** How a command of the loop ends then, so that Hamlet starts it again by itself (model-runs.ts). */
export const LATER = 75;
export type Meter = Readonly<{ file: string; id: number; plan: Plan;
  /** Before each call of a model. Throws Spent when it may not be made. */
  begin: () => void;
  /** After each call, or as it goes on. */
  add: (tokens: number) => void;
  left: () => Used;
  /** The plan has too little left until then. Its provider may not say when: half an hour is long enough to look again without many calls for nothing. */
  rest: (until: number | null) => void;
  end: (note?: string, shows?: unknown) => void }>;

/** Starts or takes up a run, and gives what it is to do: `plan.run`. It throws without the owner's yes. Nothing else gives a meter, and no model is reached without one. */
export function openMeter(file: string, id: number, kind: Kind, now: () => number = Date.now): Meter {
  // Read again each time: the owner may stop it, and another program may work on the same run.
  const look = (): Use => {
    const u = uses(file, now()).find((x) => x.id === id);
    if (u === undefined || u.kind !== kind) throw new Spent(`there is no run ${id} of this kind`);
    if (u.state !== "yes") throw new Spent(u.state === "asked" ? `run ${id} waits for the owner's yes on the Progress page` : `run ${id} is over: ${u.state}${u.note ? `, ${u.note}` : ""}`);
    return u;
  };
  const { what, run, most, began } = look();
  if (began === null) write(file, { id, at: now(), type: "began" });
  return {
    file, id, plan: { kind, what, run, most },
    begin: () => {
      const u = look();
      if (u.calls >= u.most.calls) throw new Spent(`run ${id} has made its ${u.most.calls} calls`);
      write(file, { id, at: now(), type: "used", calls: 1 });
    },
    add: (tokens) => {
      if (tokens > 0) write(file, { id, at: now(), type: "used", tokens: Math.round(tokens) });
    },
    left: () => { const u = look(); return { calls: u.most.calls - u.calls, tokens: u.most.tokens - u.tokens }; },
    rest: (until) => write(file, { id, at: now(), type: "rests", until: until ?? now() + HOUR / 2 }),
    end: (note = "", shows) => write(file, ended(id, now(), note, shows)),
  };
}
const ended = (id: number, at: number, note: string, shows: unknown): Line => ({ id, at, type: "ended", note: note.slice(0, 1000), shows });
/** What a run that is over showed, counted anew or for the first time. It uses no model and changes nothing of what was used. */
export function recount(file: string, id: number, note: string, shows: unknown): void {
  const over = uses(file).find((u) => u.id === id)?.over;
  write(file, { ...ended(id, Date.now(), note, shows), ...(over === undefined ? {} : { over }) });
}
/** What a run showed until now. Its hours can pass while it waits, and then nobody is there to count. A Hamlet from before this reads it as a use of nothing. */
export const showed = (file: string, id: number, shows: unknown): void => write(file, { id, at: Date.now(), type: "used", shows });

/** The same workers, held to the meter. Several can run at once: each counts what all of them used, so they stop together. */
export function metered(workers: Readonly<Record<string, Worker>>, meter: Meter): Record<string, Worker> {
  let full = "", until = 0;
  return Object.fromEntries(Object.entries(workers).map(([name, worker]) => [name, { ...worker, run: async (call, signal) => {
    if (full !== "") throw new Later(full);
    meter.begin();
    const over = new AbortController();
    let counted = 0, last = -1;
    const look = (): void => { try { meter.left(); } catch (error) { over.abort(error); } };
    const count = (tokens: number): void => (meter.add(tokens), counted += tokens, look());
    // Not every agent says what it uses as it goes on, and somebody may stop the run meanwhile.
    const looking = setInterval(look, LOOK_MS).unref();
    try {
      const reply = await worker.run({ ...call,
        onContext: (tokens, window) => {
          // One step can be told in several messages, each with the same size.
          if (window === null && tokens !== last) (last = tokens, count(tokens));
          call.onContext?.(tokens, window);
        },
        onLimit: (limit) => {
          const out = limit.blocked || (limit.used ?? 0) >= LEAVE, back = (limit.resetsAt ?? 0) * 1000;
          // Of several limits the last to end counts.
          if (out && (full === "" || back > until)) (until = back, meter.rest(back || null));
          if (out) full = `the plan has ${limit.blocked ? "nothing" : "too little"} left for this now. Start the same run again later`;
          call.onLimit(limit);
        } }, AbortSignal.any([signal, over.signal]));
      // The whole count comes at the end. What the steps did not say is added then.
      meter.add(reply.tokens - counted);
      // One that ended well all the same is kept. The next one is not begun.
      if (over.signal.aborted && !reply.ok) throw over.signal.reason;
      return reply;
    } catch (error) {
      throw over.signal.aborted ? over.signal.reason : error;
    } finally {
      clearInterval(looking);
    }
  } } satisfies Worker]));
}

/** Claude and Codex for a program of its own, such as the reviewer bank. Only this file and the service may make them (test/model-use.test.ts).
    `toolsUrl` is where such a program serves tools of its own, if it does. */
export const modelWorkers = (meter: Meter, { toolsUrl = () => "http://127.0.0.1:9/none", ...options }: Partial<ClaudeOptions> = {}): Record<string, Worker> => {
  return metered({ claude: claudeWorker({ ...options, toolsUrl }), codex: codexWorker({ ...(options.env ? { env: options.env } : {}), toolsUrl }) }, meter);
};

const run = { type: "integer", about: "its number on the Progress page" } as const;
const asJson = (text: string): unknown => { try { return JSON.parse(text); } catch { throw new Refused(["run is not JSON"]); } };
export const modelUseTools = (all: ModelUses): Tools => ({
  ask_model_use: { about: "Ask the owner to let one run of the improvement loop use a model, within hard limits. The commands of the loop do this by themselves.", ownerOnly: true, sessions: true, args: {
    kind: { type: "string", about: KINDS.join(", ") }, what: { type: "string", about: "what it does and what it costs, in plain words" }, run: { type: "string", about: "all that it is to do, as JSON" },
    calls: { type: "integer", about: "calls of a model at most" }, tokens: { type: "integer", about: "tokens at most" }, hours: { type: "integer", about: "hours at most" } },
    run: (a) => String(all.ask({ kind: a.kind, what: a.what, run: asJson(a.run), most: { calls: a.calls, tokens: a.tokens, hours: a.hours } })) },
  answer_model_use: { about: "Let a run use a model, or say no. For the owner's own hand alone.", ownerOnly: true, args: { run, yes: { type: "string", about: "yes or no" } }, run: (a, by) => {
    if (a.yes !== "yes" && a.yes !== "no") throw new Refused(["yes is yes or no"]);
    all.answer(a.run, a.yes === "yes", by);
  } },
  stop_model_use: { about: "Stop a run of the improvement loop. It uses no model after that.", args: { run, why: { type: "string", about: "why", optional: true } }, run: (a) => all.stop(a.run, a.why ?? "") },
});
