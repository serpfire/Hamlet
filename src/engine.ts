// The engine: every decision about what happens next, in plain code. It never calls a model. Commands change the
// store; the runner carries out the effects they leave, through the ports it is given.
import type { Clock } from "./clock.ts";
import { callHelper, helperEnded, isHelper, type HelperRules } from "./helper.ts";
import { held, letGo } from "./hold.ts";
import { isNone, NO_TEST, SAME, unmarked, withWords } from "./marks.ts";
import { apartIn, apartWords, keepApart, keptFor } from "./apart.ts";
import { aheadKey, focusFirst, NOTHING, placesOf } from "./order.ts";
import { link, numbersIn } from "./pulls.ts";
import { apartProblems, chainLengths, doneFiles, neverKey, unlocks, pathsOverlap, planProblems, type TaskPlan } from "./plan.ts";
import { LEADS, OWNERS, PARTS } from "./rule.ts";
import { LEFT, Store, type Row } from "./store.ts";
import type { How, Last } from "./stuck.ts";
import { tuned, workPaused } from "./tuning.ts";
import { isDue } from "./wakes.ts";
import { EDITED } from "./owners-words.ts";
import { answerTold, isRelay, isSession, LEADS_SQL, named, ownersWord } from "./who.ts";

const chainKey = (task: string): string => `chain.${task}`;

export type Message = Readonly<{ id: number; from: string; kind: string; body: string; replyTo: number | null }>;
export type TurnInput = Readonly<{
  key: string; attempt: string; task: string; swarm: string; provider: string; turn: number; first: boolean;
  /** True when this turn may have begun before a restart: the worker must resume it, never start it afresh. */
  resumed: boolean;
  title: string; brief: string; files: readonly string[]; checks: readonly string[]; messages: readonly Message[];
}>;
/** `finished`: run the checks. `waiting`: it asked something and stopped. `error`: the worker itself failed. */
/** `limited`: the provider's usage ran out. The turn is kept and goes on once the limit resets. */
export type TurnResult = Readonly<{ outcome: "finished" | "waiting" | "error" | "limited" | "blocked"; summary: string }>;
/** `nothing`: the work was there already, so there is no change to review or land. */
export type CheckResult = Readonly<{ ok: boolean; failures: readonly string[]; nothing?: boolean;
  /** What failed came from outside the work, or for the reason given here, so the turn that follows is not counted. */
  free?: boolean | string;
  /** It changes how a screen looks by more than a nudge. */
  screen?: boolean;
  /** What this computer refuses, so that nothing can be checked now. The check waits until it can be done. */
  refused?: string;
  /** The exact code that failed. Left out where the failure is not about the code as it stands. */
  tree?: string }>;
/** `send` goes back to the builder. `stuck` is still open after its fix, so it needs someone to decide. Neither: it passed. */
export type ReviewResult = Readonly<{ reviewed: boolean; why?: string; send?: string; stuck?: string }>;
export type Ports = Readonly<{
  turn(input: TurnInput, signal: AbortSignal): Promise<TurnResult>;
  check(input: Readonly<{ key: string; task: string; attempt: string; checks: readonly string[] }>, signal: AbortSignal): Promise<CheckResult>;
  /** Left out, a task whose checks pass is done. */
  review?(input: Readonly<{ key: string; task: string; attempt: string }>, signal: AbortSignal): Promise<ReviewResult>;
}>;
export type Rules = Readonly<{
  slots: number;
  providers: Readonly<Record<string, number>>;
  /** Task kind to provider; a kind with no row goes to `mainProvider`. */
  routes: Readonly<Record<string, string>>;
  mainProvider: string;
  attempts: number;
  turns: number;
  turnMs: number;
  /** Who takes over a task whose review problems outlast its builders. Null for nobody. */
  helper: HelperRules | null;
  /** `touches` are what an agent can say its choice affects. A change to one of `paths` is never small, and its guards review it. */
  oneWay: Readonly<{ touches: readonly string[]; paths: readonly string[] }>;
}>;
export const RULES: Rules = Object.freeze({
  slots: 6,
  providers: { claude: 6, codex: 2 },
  routes: {},
  mainProvider: "claude",
  attempts: 3,
  turns: 8,
  turnMs: 30 * 60_000,
  helper: null,
  oneWay: { touches: ["migration", "login", "tenant", "billing", "deletion", "spending"], paths: [] },
});

/** What is put to the owner: the question, what each option does for the people who use the app, in the options' order, what was
    looked up first, and which part of the rule makes it the owner's. `covers` are changes that go live when the owner picks `go`.
    `closes` are the tracker's items that the answer may finish, which it does when it says what `passes` asks for (finish.ts). */
export type ForOwner = Readonly<{ about: string; question: string; options: readonly string[]; recommended: string; effects: readonly string[]; checked: string; part: string;
  covers?: readonly string[]; go?: string; closes?: readonly string[]; passes?: string }>;

/** How the reason starts when the agent itself says so, and when its work failed as before with nothing changed. */
export const BLOCKED = "the agent says it cannot be done: ", UNCHANGED = "it failed as before, and nothing in it had changed: ";
/** Whether starting over could end any other way while what stopped it stands. */
export const retryHelps = (why: string): boolean => ![BLOCKED, UNCHANGED].some((start) => why.startsWith(start));

/** Why nothing new starts while the owner has paused all new work. */
export const PAUSED = "The owner paused all new work, and it starts when the owner lifts that";

/** Something code could not settle, as the orchestrator reads it. What the owner sees of it is in needs.ts. */
/** `how` is what to do about it in the list of what is stuck. `since` and `last` say when it began, where the last step of `ref` does not. */
export type Attention = Readonly<{ ref: string; what: string; action: string; how?: How; since?: number; last?: Last | null }>;

export class Refused extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(problems.join("\n"));
    this.name = "Refused";
    this.problems = problems;
  }
}

const asMessage = (m: Row): Message => ({ id: m.id, from: m.sender, kind: m.kind, body: m.body, replyTo: m.reply_to });
const list = (json: string): string[] => JSON.parse(json);
/** The one who acted, at the start of a sentence. */
const told = (by: string): string => { const who = named(by); return `${who[0].toUpperCase()}${who.slice(1)}${isRelay(by) ? "," : ""}`; };
/** The start of a text as a title: it ends at a whole word, and says so when there was more. */
export function shortened(text: string, most: number): string {
  if (text.length <= most) return text;
  const start = text.slice(0, most - 1), end = start.lastIndexOf(" ");
  return `${(end > most / 2 && text[most - 1] !== " " ? start.slice(0, end) : start).trimEnd()}…`;
}
/** A line to the orchestrator that a builder waits on: a question, or a choice it put to it. */
const OF_BUILDER = "(json_extract(e.data, '$.question') is not null or json_extract(e.data, '$.decision') is not null)";
/** How many lines of builders may go before another line that was there first. */
const IN_A_ROW = 3;
const MESSAGE_KINDS =["question", "answer", "contract", "conflict", "blocker", "note"];

/** A focus lets its own swarm through, and quick changes, which are too small to be worth holding. */
export const inFocus = (task: string, focus: string): boolean => task.startsWith(`${focus}/`) || task.startsWith("quick-");

export class Engine {
  readonly store: Store;
  /** The rules of harness.json alone. */
  readonly base: Rules;
  /** Set by the service: whether finished work is reviewed, and what joins the land queue in the same step it is done. */
  reviews = false;
  /** `nothing` is a task that ended with no change of its own to land. */
  onDone: (task: string, nothing: boolean) => void = () => {};
  /** Whether a finished screen still waits for the owner to look at it. Set by the service. */
  awaitsLook: (task: string) => boolean = () => false;
  /** Told of each answer the owner gives or a session passes on, inside its transaction. Set by the service, which lets go what the answer covers. */
  onAnswer: (decision: Row, answer: string, by: string) => void = () => {};
  /** Why this machine should not start more work now, or null. Set by the service. */
  crowded: () => string | null = () => null;
  /** What refuses it when this computer cannot save an agent's work, or null. No turn and no check begins meanwhile. Set by the service. */
  cannotSave: string | null = null;
  /** Called after a message reaches a task that is mid-turn, so a worker that can take it now does. */
  onMail: (task: string) => void = () => {};
  /** How long an attempt's session has done no work at all, or null when that is not known. Set by the service. */
  idle: (attempt: string) => number | null = () => null;
  /** The clock of each step whose own time is limited, by its attempt. */
  readonly clocks = new Map<string, Clock>();
  /** The provider the orchestrator uses, and those the reviewers use. Set by the service. */
  chatProvider = "";
  reviewProviders: readonly string[] = [];
  /** The plans each effect being carried out began with. A restart begins them again, so memory is enough. */
  private readonly begunOn = new Map<string, ReadonlyMap<string, string>>();
  /** Ends an effect that is being carried out now. Set by the runner. */
  onStop: (key: string) => void = () => {};

  constructor(store: Store, rules: Rules = RULES) {
    this.store = store;
    this.base = rules;
  }

  /** The same with what the owner set over them. */
  get rules(): Rules {
    return tuned(this.store, this.base);
  }

  // ---- Swarms and tasks ----

  /** A draft is a swarm that starts paused, so its graph can be read and changed first. `also` is done in the same step, or neither is. */
  createSwarm(id: string, goal: string, tasks: readonly TaskPlan[], draft = false, also: () => void = () => {}): void {
    const problems = [...planProblems(tasks), ...apartProblems([], tasks)];
    if (problems.length > 0) throw new Refused(problems);
    this.store.tx(() => {
      if (this.store.one("select 1 from swarms where id = ?", id)) throw new Refused([`swarm ${id} already exists`]);
      this.store.run("insert into swarms (id, goal, state) values (?, ?, ?)", id, goal, draft ? "paused" : "running");
      tasks.forEach((t) => this.insertTask(id, t));
      tasks.forEach((t) => t.deps.forEach((d) => this.store.run("insert into deps (task, needs) values (?, ?)", `${id}/${t.key}`, `${id}/${d}`)));
      this.store.event("swarm.created", id, { goal, tasks: tasks.map((t) => t.key) });
      also();
      this.schedule();
    });
  }

  private insertTask(swarm: string, t: TaskPlan): void {
    this.store.run(
      "insert into tasks (id, swarm, key, title, brief, files, checks, kind, source, state) values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')",
      `${swarm}/${t.key}`, swarm, t.key, t.title, t.brief, JSON.stringify(t.files), JSON.stringify(t.checks), t.kind ?? "build", t.source ?? null,
    );
    if (t.ahead) this.store.set(aheadKey(`${swarm}/${t.key}`), t.ahead);
    if (t.never_lands && !isNone(t.never_lands)) this.store.set(neverKey(`${swarm}/${t.key}`), t.never_lands);
    if (t.apart?.length) keepApart(this.store, `${swarm}/${t.key}`, t.apart);
    if (t.long_chain && !isNone(t.long_chain)) this.store.set(chainKey(`${swarm}/${t.key}`), t.long_chain);
    const from = /^pull:(\d+)$/.exec(t.source ?? "")?.[1];
    link(this.store, `${swarm}/${t.key}`, [...(from ? [Number(from)] : []), ...((t.pull && numbersIn(t.pull)) || [])]);
  }

  /** What is taken in gets a builder as soon as a check fails, so it is new work too. */
  mayTake(): void {
    if (workPaused(this.store)) throw new Refused(["The owner paused all new work, so nothing is taken in until that is lifted"]);
  }

  /** Takes in a change that is already made, as a swarm of one: it goes straight to its checks, and to an agent only if it has to. */
  adopt(id: string, goal: string, task: TaskPlan): void {
    this.store.tx(() => {
      this.mayTake();
      this.store.run("insert into swarms (id, goal, state) values (?, ?, 'running')", id, goal);
      this.insertTask(id, task);
      const at = `${id}/${task.key}`, attempt = `${at}#1`;
      this.store.event("swarm.created", id, { goal, tasks: [task.key] });
      this.store.event("task.ready", at);
      this.store.run("insert into attempts (id, task, n, provider, turns, state) values (?, ?, 1, ?, 1, 'checking')", attempt, at, this.rules.mainProvider);
      this.store.run("update tasks set state = 'checking', attempt = 1 where id = ?", at);
      this.store.event("task.started", at);
      this.effect(`${attempt}:check:1`, "check", attempt);
    });
  }

  /** One small change with no planning turn. It may touch any file; its size is measured once it is made. */
  quick(ask: string, checks: readonly string[], source?: string, ahead?: string, pull?: string, also: (task: string) => void = () => {}): string {
    const n = this.store.one("select count(*) n from swarms where id like 'quick-%'")!.n + 1;
    const title = shortened(ask.trim().split("\n")[0], 90);
    this.createSwarm(`quick-${n}`, title, [{ key: "change", title, brief: `${ask.trim()}\n\nThis is a quick change: do exactly this, in as few lines as it takes. If it turns out to need more, do what is right, but nothing that is named as out of scope; the harness measures the result.`, deps: [], files: ["**"], checks, kind: "quick", ...(source ? { source } : {}), ...(ahead ? { ahead } : {}), ...(pull ? { pull } : {}) }], false, () => also(`quick-${n}/change`));
    return `quick-${n}/change`;
  }

  /** Adds work found along the way. The whole graph, with the new tasks in it, must still pass the plan rules. */
  addTasks(swarm: string, added: readonly TaskPlan[]): void {
    this.store.tx(() => {
      this.needSwarm(swarm);
      const plan = this.planOf(swarm), problems = [...planProblems([...plan, ...added]), ...apartProblems(plan, added)];
      if (problems.length > 0) throw new Refused(problems);
      added.forEach((t) => this.insertTask(swarm, t));
      added.forEach((t) => t.deps.forEach((d) => this.store.run("insert into deps (task, needs) values (?, ?)", `${swarm}/${t.key}`, `${swarm}/${d}`)));
      this.store.run("update swarms set state = 'running', hidden = null where id = ? and state = 'done'", swarm);
      this.store.event("tasks.added", swarm, { tasks: added.map((t) => t.key) });
      // One that has begun has had its brief already. While it is checked it is not woken for this, and reads it if it has to go on.
      for (const other of new Set(added.flatMap((t) => (t.apart ?? []).map((a) => `${swarm}/${a.with}`)))) {
        const { state } = this.needTask(other);
        if (state === "running" || state === "waiting") this.deliver("orchestrator", other, "note", apartWords(this.store, other));
        else if (state === "checking") this.post(swarm, "harness", other, "note", apartWords(this.store, other), null);
      }
      this.schedule();
    });
  }

  pause(swarm: string, by = "owner"): void {
    this.moveSwarm(swarm, "running", "paused", { by });
  }

  resume(swarm: string): void {
    this.moveSwarm(swarm, "paused", "running");
  }

  private moveSwarm(swarm: string, from: string, to: string, data?: object): void {
    this.store.tx(() => {
      this.needSwarm(swarm);
      if (this.store.run("update swarms set state = ?, hidden = null where id = ? and state = ?", to, swarm, from) === 0) throw new Refused([`swarm ${swarm} is not ${from}`]);
      this.store.event(`swarm.${to}`, swarm, data);
      this.schedule();
    });
  }

  /** Ends a task's work now. It waits, with the reason, until it is retried, changed or dropped. */
  stop(task: string, why: string): void {
    this.store.tx(() => {
      const row = this.needTask(task);
      if (!["running", "waiting", "checking"].includes(row.state)) throw new Refused([`${task} is ${row.state}, so there is nothing to stop`]);
      const attempt = `${task}#${row.attempt}`;
      const live = this.store.all("select key from effects where ref = ? and state != 'done'", attempt).map((e) => e.key as string);
      live.forEach((key) => this.store.run("update effects set state = 'done', ended = ?, outcome = 'stopped' where key = ?", this.store.now(), key));
      this.failAttempt(attempt, why, true);
      queueMicrotask(() => live.forEach((key) => this.onStop(key)));
      this.schedule();
    });
  }

  /** Changes a task. One that is being worked on goes on, and its agent is told what changed; what it builds on and who builds it
      are settled by then. The whole graph must still pass the plan rules. */
  edit(task: string, change: Readonly<Partial<Omit<TaskPlan, "key">> & { provider?: string }>, by = "orchestrator"): void {
    this.store.tx(() => {
      const row = this.needTask(task);
      const going = row.state === "running" || row.state === "waiting";
      if (!going && row.state !== "open" && row.state !== "failed") throw new Refused([`${task} is ${row.state}: ${row.state === "checking" ? "wait for its checks, or stop it first" : "send it back, or add a task"}`]);
      if (going && (change.deps !== undefined || change.provider !== undefined)) throw new Refused([`${task} is ${row.state}: stop it first to change what it builds on or who builds it`]);
      const { provider, ...plan } = change;
      if (provider !== undefined && !(provider in this.rules.providers)) throw new Refused([`${provider} is not set up: use ${Object.keys(this.rules.providers).join(" or ")}`]);
      const next = this.planOf(row.swarm).map((t) => (t.key === row.key ? { ...t, ...plan } : t));
      const problems = planProblems(next);
      if (problems.length > 0) throw new Refused(problems);
      const now = next.find((t) => t.key === row.key)!;
      this.store.run("update tasks set title = ?, brief = ?, files = ?, checks = ?, kind = ?, provider = coalesce(?, provider) where id = ?",
        now.title, now.brief, JSON.stringify(now.files), JSON.stringify(now.checks), now.kind ?? "build", provider ?? null, task);
      this.store.run("delete from deps where task = ?", task);
      now.deps.forEach((d) => this.store.run("insert into deps (task, needs) values (?, ?)", task, `${row.swarm}/${d}`));
      this.store.event("task.edited", task, change);
      if (going) this.deliver(by, task, "note", [EDITED,
        ...(plan.title ? [`Title: ${now.title}`] : []), ...(plan.brief ? [now.brief] : []),
        ...(plan.files ? [`Files you may change:\n${now.files.map((f) => `- ${f}`).join("\n")}`] : []), ...(plan.checks ? [`Checks that must pass:\n${now.checks.map((c) => `- ${c}`).join("\n")}`] : [])].join("\n\n"));
      this.schedule();
    });
  }

  /** Gives a task more files to change, unless another unfinished task that could run beside it may change them too. */
  takeFiles(task: string, files: readonly string[], why: string): void {
    this.store.tx(() => {
      const row = this.needTask(task);
      const open = new Set(this.store.all("select key from tasks where swarm = ? and state not in ('done','dropped')", row.swarm).map((t) => t.key));
      const wanted = [...new Set([...list(row.files), ...files])];
      const plan = this.planOf(row.swarm).filter((t) => open.has(t.key)).map((t) => ({ ...t, deps: t.deps.filter((d) => open.has(d)), files: t.key === row.key ? wanted : t.files }));
      const problems = planProblems(plan).filter((p) => p.startsWith(`${row.key}:`) || p.startsWith(`${row.key} and `) || p.includes(` and ${row.key} could`));
      if (problems.length > 0) throw new Refused([...problems, "Ask that task's agent to make the change, or build on it once it is done."]);
      this.store.run("update tasks set files = ? where id = ?", JSON.stringify(wanted), task);
      this.store.event("task.files", task, { added: files, why });
    });
  }

  /** Takes a task out of its swarm. One that other open work needs stays until that work is changed. */
  drop(task: string): void {
    this.store.tx(() => {
      const row = this.needTask(task);
      if (row.state !== "open" && row.state !== "failed") throw new Refused([`${task} is ${row.state}: stop it first, then drop it`]);
      const needed = this.store.all("select t.id from deps d join tasks t on t.id = d.task where d.needs = ? and t.state not in ('done','dropped') order by t.id", task).map((t) => t.id);
      if (needed.length > 0) throw new Refused([`${needed.join(", ")} still ${needed.length === 1 ? "needs" : "need"} ${task}`]);
      this.store.run("update tasks set state = 'dropped' where id = ?", task);
      this.store.run("delete from wakes where task = ?", task);
      this.store.all("select id from decisions where task = ? and answer is null", task).forEach((d) => {
        this.store.run("update decisions set answer = '', by = 'dropped' where id = ?", d.id);
        this.store.event("decision.withdrawn", d.id, { why: "its task was dropped" });
      });
      this.store.event("task.dropped", task);
      this.endSwarm(row.swarm);
    });
  }

  private endSwarm(swarm: string): void {
    const left = this.store.one("select count(*) n from tasks where swarm = ? and state not in ('done','dropped')", swarm)!.n;
    if (left === 0 && this.store.run("update swarms set state = 'done' where id = ? and state != 'done'", swarm) > 0) this.store.event("swarm.done", swarm);
  }

  /** Gives a failed task a fresh set of attempts. */
  retry(task: string): void {
    this.store.tx(() => {
      const row = this.needTask(task);
      if (row.state !== "failed") throw new Refused([`${task} is ${row.state}, not failed`]);
      this.store.run("update tasks set state = 'open' where id = ?", task);
      this.store.event("task.reopened", task);
      this.schedule();
    });
  }

  private needSwarm(id: string): Row {
    const row = this.store.one("select * from swarms where id = ?", id);
    if (!row) throw new Refused([`no swarm ${id}`]);
    if (row.hidden === "deleted") throw new Refused([`swarm ${id} was deleted`]);
    return row;
  }

  private needTask(id: string): Row {
    const row = this.store.one("select * from tasks where id = ?", id);
    if (!row) throw new Refused([`no task ${id}`]);
    return row;
  }

  /** The swarm's tasks in plan form, finished ones without files: nothing can clash with work already done. */
  planOf(swarm: string): TaskPlan[] {
    const apart = apartIn(this.store, swarm), chains = keptFor(this.store, "chain", swarm);
    const deps = this.store.all("select d.task, n.key from deps d join tasks n on n.id = d.needs where n.swarm = ? order by n.key", swarm);
    return this.store.all("select * from tasks where swarm = ? and state != 'dropped' order by key", swarm).map((t) => ({
      key: t.key, title: t.title, brief: t.brief, kind: t.kind, checks: list(t.checks),
      files: t.state === "done" ? doneFiles(t.key) : list(t.files),
      ...(t.state !== "done" && apart.has(t.key) ? { apart: apart.get(t.key)! } : {}), long_chain: chains.get(t.key),
      deps: deps.filter((d) => d.task === t.id).map((d) => d.key),
    }));
  }

  // ---- Scheduling. Always inside a transaction. ----

  /** The place of each planned task's area in the owner's order, 0 for the first. While no areas are set, only what was let go ahead has one. */
  private places(): ReadonlyMap<string, number> {
    const { store } = this, areas = JSON.parse(store.setting("areas") ?? "[]");
    if (areas.length === 0) return focusFirst(store) ? new Map(this.ready().filter((t) => store.setting(aheadKey(t.id)) !== null).map((t) => [t.id as string, -1])) : new Map();
    const needs = Map.groupBy(store.all("select task, needs from deps"), (d) => d.task as string);
    const tasks = store.all("select t.id, t.swarm, t.source, t.attempt from tasks t join swarms s on s.id = t.swarm where s.state = 'running' and t.state != 'dropped'");
    return placesOf(areas, JSON.parse(store.setting("areas.inside") ?? "null") ?? NOTHING, tasks.map((t) => ({ id: t.id, swarm: t.swarm, source: t.source, begun: t.attempt > 0, needs: (needs.get(t.id) ?? []).map((d) => d.needs as string), ahead: store.setting(aheadKey(t.id)) !== null })), focusFirst(store));
  }

  /** The tasks that only wait for a free agent. */
  private ready(): Row[] {
    return this.store.all(`select t.* from tasks t join swarms s on s.id = t.swarm where t.state = 'open' and s.state = 'running'
      and not exists (select 1 from deps d join tasks n on n.id = d.needs where d.task = t.id and n.state != 'done')`);
  }

  /** Ready tasks in the order they start: by the owner's areas, with work in none after them, then quick repairs, then what unlocks the most, then the longest chain, then swarm and key, so the order never varies. */
  private inOrder(ready: readonly Row[]): Row[] {
    const plans = new Map([...new Set(ready.map((t) => t.swarm as string))].map((s) => [s, this.planOf(s)]));
    const behind = new Map([...plans].map(([s, plan]) => [s, unlocks(plan)])), chains = new Map([...plans].map(([s, plan]) => [s, chainLengths(plan)]));
    const more = (a: Row, b: Row, by: ReadonlyMap<string, ReadonlyMap<string, number>>): number => (by.get(b.swarm)?.get(b.key) ?? 0) - (by.get(a.swarm)?.get(a.key) ?? 0);
    const places = ready.length > 1 ? this.places() : new Map<string, number>(), place = (t: Row): number => places.get(t.id) ?? 0;
    const byPlace = (a: Row, b: Row): number => place(a) - place(b), byQuick = (a: Row, b: Row): number => Number(b.kind === "quick") - Number(a.kind === "quick");
    const [one, two] = focusFirst(this.store) ? [byPlace, byQuick] : [byQuick, byPlace];
    return [...ready].sort((a, b) => one(a, b) || two(a, b) || more(a, b, behind) || more(a, b, chains) || (a.id < b.id ? -1 : 1));
  }

  /** What starts next, in order, for the first screen: under a focus its own swarm first. `early` is one that was let go before the rest. */
  get upNext(): readonly Readonly<{ task: string; early: boolean }>[] {
    const order = this.inOrder(this.ready()), now = (t: Row): boolean => this.focus === null || inFocus(t.id, this.focus);
    return [...order.filter(now), ...order.filter((t) => !now(t))].map((t) => ({ task: t.id as string, early: this.store.setting(aheadKey(t.id)) !== null }));
  }

  /** Starts every ready task there is room for, in that order. */
  schedule(): void {
    const { store, rules, focus } = this;
    // Every new try begins here, a retry and a helper's too, so this alone holds all new work back.
    const crowded = this.crowded() !== null || workPaused(store);
    const busy = store.all("select provider, count(*) n from attempts where state in ('running','checking') group by provider");
    const used = new Map<string, number>(busy.map((b) => [b.provider, b.n]));
    let free = rules.slots - busy.reduce((sum, b) => sum + b.n, 0);
    const ready = this.ready();
    ready.filter((t) => !store.one("select 1 from events where type = 'task.ready' and ref = ? and seq > coalesce((select max(seq) from events where type = 'task.started' and ref = ?), 0)", t.id, t.id)).forEach((t) => store.event("task.ready", t.id));
    const order = free > 0 && !crowded ? this.inOrder(ready) : [];
    const out = this.resting();
    for (const task of order) {
      if (free <= 0 || crowded) return;
      if (focus !== null && !inFocus(task.id, focus)) continue;
      const provider = isHelper(store, `${task.id}#${task.attempt + 1}`) ? rules.mainProvider : task.provider ?? rules.routes[task.kind] ?? rules.mainProvider;
      if (out.has(provider)) continue;
      if ((used.get(provider) ?? 0) >= (rules.providers[provider] ?? 0)) continue;
      this.startAttempt(task, provider);
      used.set(provider, (used.get(provider) ?? 0) + 1);
      free -= 1;
    }
  }

  /** The one swarm that starts and lands now, or null for all of them. */
  get focus(): string | null {
    return this.store.setting("focus");
  }

  setFocus(swarm: string | null): void {
    this.store.tx(() => {
      if (swarm !== null) this.needSwarm(swarm);
      this.store.set("focus", swarm);
      this.store.event("focus.set", swarm ?? "everything");
      this.schedule();
    });
  }

  /** Providers whose usage has run out, each with when it comes back. A limit whose reset has passed no longer counts. */
  limited(): ReadonlyMap<string, number> {
    const now = this.store.now();
    const rows = this.store.all("select key, value from settings where key like 'limit.%'").map((r) => ({ provider: r.key.split(".")[1], ...JSON.parse(r.value) }));
    // A limit on a plan that is no longer used holds nothing back.
    return new Map(rows.filter((r) => r.blocked && (r.plan ?? "main") === this.store.plan(r.provider) && (r.resetsAt ?? 0) * 1000 > now).map((r) => [r.provider, r.resetsAt * 1000]));
  }

  /** Providers no new work goes to now, each with why. One plan of a provider is used at a time, so after a switch the
      new plan's work waits for what is still going on the old one. */
  resting(): ReadonlyMap<string, string> {
    const going = this.store.all(`select key from effects where state = 'started' and ${LEFT}`).flatMap((e) => [...(this.begunOn.get(e.key) ?? [])]);
    const why = (provider: string): string | null => {
      const plan = this.store.plan(provider), back = this.limited().get(provider);
      const left = going.filter(([p, on]) => p === provider && on !== plan).length;
      return plan === "" ? "no plan is in use, so its work waits until you start it again"
        : back !== undefined ? `its plan has run out until ${new Date(back).toISOString()}; its work goes on by itself then`
        : left > 0 ? `${left === 1 ? "one session is" : `${left} sessions are`} finishing on the last plan, and new work waits for that` : null;
    };
    return new Map(Object.keys(this.rules.providers).flatMap((p) => { const w = why(p); return w === null ? [] : [[p, w] as const]; }));
  }

  /** The providers an effect uses. */
  private uses(effect: Row): readonly string[] {
    return ["turn", "reply"].includes(effect.kind) ? [effect.provider] : effect.kind === "chat" ? [this.chatProvider] : ["review", "judge", "close"].includes(effect.kind) ? this.reviewProviders : [];
  }

  /** Ends everything a provider is doing now. Each piece goes back in line and is begun again when it has a plan. */
  putDown(provider: string): void {
    const going = this.store.all("select e.*, a.provider from effects e left join attempts a on a.id = e.ref where e.state = 'started'").filter((e) => this.uses(e).includes(provider)).map((e) => e.key as string);
    going.forEach((key) => this.store.run("update effects set state = 'pending' where key = ?", key));
    queueMicrotask(() => going.forEach((key) => this.onStop(key)));
  }

  private startAttempt(task: Row, provider: string): void {
    const n = task.attempt + 1;
    const id = `${task.id}#${n}`;
    this.store.run("insert into attempts (id, task, n, provider, state) values (?, ?, ?, ?, 'running')", id, task.id, n, provider);
    this.store.run("update tasks set state = 'running', attempt = ? where id = ?", n, task.id);
    this.store.event("attempt.started", id, { provider });
    this.store.event("task.started", task.id);
    this.queueTurn(id);
  }

  /** Queues the attempt's next turn with every message not yet given to one; at the turn budget it fails instead. */
  private queueTurn(attempt: string): void {
    const row = this.store.one("select * from attempts where id = ?", attempt)!;
    // A turn that ended to wait for an answer is not one spent on the work, up to as many again, so nobody can ask without end.
    const asked = this.store.one("select count(*) n from events where type = 'turn.ended' and ref glob ? and json_extract(data, '$.outcome') = 'waiting'", `${attempt}:turn:*`)!.n;
    // Nor is one lost to a broken preview, a fault of the live API or a rollback, with the same bound.
    const free = this.store.one("select count(*) n from events where type = 'turn.free' and ref = ?", attempt)!.n;
    if (row.turns - Math.min(asked, this.rules.turns) - Math.min(free, this.rules.turns) >= this.rules.turns) return this.failAttempt(attempt, `it used all ${this.rules.turns} turns without finishing`, true);
    const key = `${attempt}:turn:${row.turns + 1}`;
    this.store.set(`looking.${attempt}`, null);
    this.store.run("update messages set turn = ? where recipient = ? and turn is null", key, row.task);
    this.store.run("update attempts set turns = turns + 1, state = 'running' where id = ?", attempt);
    this.store.run("update tasks set state = 'running' where id = ?", row.task);
    this.effect(key, "turn", attempt, { turn: row.turns + 1 });
  }

  effect(key: string, kind: string, ref: string, data: unknown = {}): void {
    this.store.run("insert into effects (key, kind, ref, data, state, queued) values (?, ?, ?, ?, 'pending', ?)", key, kind, ref, JSON.stringify(data), this.store.now());
  }

  /** Ends an attempt. The next one starts with the reason, up to the attempt limit; past it, or when final, the task waits for help. */
  private failAttempt(attempt: string, why: string, final = false, helped = false): void {
    const row = this.store.one("select a.*, t.swarm from attempts a join tasks t on t.id = a.task where a.id = ?", attempt)!;
    this.store.run("update attempts set state = 'failed', note = ? where id = ?", why, attempt);
    this.store.event("attempt.failed", attempt, { why });
    const since = this.store.one("select coalesce(max(seq), 0) s from events where type = 'task.reopened' and ref = ?", row.task)!.s;
    const tried = this.store.one("select count(*) n from events where type = 'attempt.failed' and seq > ? and ref like ? escape '\\'", since, `${row.task.replace(/[\\%_]/g, "\\$&")}#%`)!.n;
    const give = final || isHelper(this.store, attempt) || (!helped && tried >= this.rules.attempts);
    helperEnded(this.store, row, false);
    this.store.run("update tasks set state = ? where id = ?", give ? "failed" : "open", row.task);
    // What the failed attempt was told goes to the next one too, after why it failed.
    this.store.run("update messages set turn = null where recipient = ? and turn like ? escape '\\'", row.task, `${attempt.replace(/[\\%_]/g, "\\$&")}:%`);
    this.post(row.swarm, "harness", row.task, "note", `The last attempt failed: ${why}`, null);
    // Its change may have landed while this attempt went on, as when it was put back in line as it was.
    if (this.store.one("select 1 from cars where task = ? and state = 'landed'", row.task)) {
      this.store.run("update tasks set state = 'failed' where id = ?", row.task);
      return this.landed(row.task);
    }
    if (give) this.store.event("task.failed", row.task, { why });
  }

  // ---- Messages ----

  private post(swarm: string, from: string, to: string, kind: string, body: string, replyTo: number | null): number {
    const row = this.store.one("insert into messages (swarm, sender, recipient, kind, body, reply_to) values (?, ?, ?, ?, ?, ?) returning id", swarm, from, to, kind, body, replyTo)!;
    this.store.event("message.sent", String(row.id), { from, to, kind });
    return row.id;
  }

  /** Sends a message between tasks, or from the owner or the orchestrator to one. A waiting or finished recipient is woken. */
  send(from: string, to: string, kind: string, body: string, replyTo: number | null = null): number {
    return this.store.tx(() => this.deliver(from, to, kind, body, replyTo));
  }

  /** The same, inside a transaction. */
  private deliver(from: string, to: string, kind: string, body: string, replyTo: number | null = null): number {
    if (!MESSAGE_KINDS.includes(kind)) throw new Refused([`${kind} is not a message kind: use ${MESSAGE_KINDS.join(", ")}`]);
    const task = this.needTask(to);
    if (kind === "question" && task.attempt === 0) throw new Refused([`${to} has not started, so it cannot answer: ask the orchestrator`]);
    const id = this.post(task.swarm, from, to, kind, body, replyTo);
    this.wake(task);
    this.schedule();
    if (task.state === "running") queueMicrotask(() => this.onMail(task.id));
    return id;
  }

  /** Tells a builder what it should know and has nothing to do about. One at work hears it now, any other with its next turn, if it gets
      one: this never gives it one. */
  tell(task: string, body: string): void {
    const row = this.needTask(task);
    this.post(row.swarm, "harness", task, "note", body, null);
    if (row.state === "running") queueMicrotask(() => this.onMail(task));
  }

  /** A builder's question for the orchestrator. Its answer comes back as a reply to it, in this turn when the turn is still going. */
  askLead(task: string, question: string): number {
    return this.store.tx(() => {
      const row = this.needTask(task), id = this.post(row.swarm, task, "orchestrator", "question", question, null);
      this.toLead({ question: id, text: `[question ${id} from the agent on ${task}] ${question}\n\nYour whole reply goes to that agent as its answer, and it is working now, so answer it plainly from the code, the plan and what the owner has already decided. If its files, checks or brief are wrong, change them first with edit_task, which works while it runs. If only the owner can settle it, put it to the owner with ask_owner and tell the agent to go on with the rest.` });
      return id;
    });
  }

  /** One line to the orchestrator, inside a transaction. `data` says what its reply is for. */
  toLead(data: Readonly<{ text: string; question?: number; decision?: string; by?: string; on?: string; about?: string }>): void {
    const n = this.store.one("select count(*) n from effects where kind = 'chat'")!.n + 1;
    this.effect(`chat:${n}`, "chat", "orchestrator", data);
  }

  /** Gives a builder the orchestrator's words, inside a transaction. An answer that never came is said too, so nobody waits on it. */
  answerLead(id: number, words: string): void {
    const asked = this.store.one("select sender from messages where id = ?", id)!;
    if (this.store.one("select 1 from messages where reply_to = ?", id) || this.testing("question", id)) return;
    this.deliver("orchestrator", asked.sender, "answer", words, id);
  }

  /** Whether the orchestrator started a test for this question or choice whose result it has not read. Its answer comes after that.
      Only a line that brings a result has `about`. */
  private testing(what: "question" | "decision", id: number | string): boolean {
    return this.store.one(`select 1 from effects where ((kind = 'test' and state != 'done') or (kind = 'chat' and state = 'pending' and json_extract(data, '$.about') is not null)) and json_extract(data, '$.${what}') = ?`, id) !== undefined;
  }

  /** The messages a running task has not been given, and the turn they would join. */
  undelivered(task: string): Readonly<{ turn: string; messages: readonly Message[] }> | null {
    const row = this.needTask(task);
    const effect = this.store.one("select key from effects where ref = ? and kind = 'turn' and state = 'started'", `${task}#${row.attempt}`);
    const messages = this.store.all("select * from messages where recipient = ? and turn is null order by id", task).map(asMessage);
    return effect && messages.length > 0 ? { turn: effect.key, messages } : null;
  }

  /** Marks messages as given to a turn that took them midway. */
  delivered(turn: string, ids: readonly number[]): void {
    this.store.tx(() => ids.forEach((id) => this.store.run("update messages set turn = ? where id = ? and turn is null", turn, id)));
  }

  /** Keeps words for a finished task whose change cannot be touched now. They wake nobody: the queue sends it back later. `from` wrote them. */
  keepFor(task: string, words: string, from = "harness"): void {
    this.post(this.needTask(task).swarm, from, task, "later", words, null);
    this.store.event("words.kept", task, {});
  }

  /** Sends a finished task back to its worker with what went wrong after it was done. `free` is a turn that is no fault of its work, and `from` wrote
      what went wrong. Somebody's own words reach a worker that is at it already too, and are not lost. */
  sendBack(task: string, why: string, free: string | null = null, from = "harness"): void {
    const row = this.needTask(task);
    if (row.state !== "done") return void (why !== "" && from !== "harness" && this.deliver(from, task, "note", why));
    if (why !== "") this.post(row.swarm, from, task, "note", why, null);
    this.store.run("update swarms set state = 'running', hidden = null where id = ? and state = 'done'", row.swarm);
    this.store.event("task.sent-back", task, { why });
    if (free !== null) this.store.event("turn.free", `${task}#${row.attempt}`, { why: free });
    this.queueTurn(`${task}#${row.attempt}`);
  }

  /** A failed task whose change is in main all the same is done: there is nothing left to finish. Call inside a transaction. */
  landed(task: string): void {
    const row = this.needTask(task);
    if (row.state !== "failed") return;
    this.store.run("update tasks set state = 'done' where id = ?", task);
    this.store.event("task.settled", task, { why: "its change has landed" });
    this.endSwarm(row.swarm);
  }

  /** Puts a failed task whose change is still there through its checks and review again, with no new turn. Call inside a transaction. */
  recheck(task: string): boolean {
    const row = this.needTask(task), attempt = `${task}#${row.attempt}`;
    if (row.state !== "failed" || !this.store.one("select 1 from commits where task = ? and base != ''", task)) return false;
    const n = this.store.one("select count(*) n from effects where kind = 'check' and ref = ?", attempt)!.n;
    this.store.run("update attempts set state = 'checking' where id = ?", attempt);
    this.store.run("update tasks set state = 'checking' where id = ?", task);
    this.store.run("update swarms set state = 'running', hidden = null where id = ? and state = 'done'", row.swarm);
    this.store.event("task.rechecked", task);
    this.effect(`${attempt}:check:again:${n}`, "check", attempt);
    return true;
  }

  looking(task: string): boolean {
    const row = this.needTask(task);
    return row.state === "waiting" && this.store.setting(`looking.${task}#${row.attempt}`) !== null;
  }

  /** Lets a screen that waited for the owner's look go on when nothing on it is open any more. Call inside a transaction. */
  looked(task: string): void {
    if (!this.looking(task) || this.awaitsLook(task)) return;
    const attempt = `${task}#${this.needTask(task).attempt}`, n = this.store.one("select count(*) n from effects where kind = 'check' and ref = ?", attempt)!.n;
    this.store.set(`looking.${attempt}`, null);
    this.store.run("update attempts set state = 'checking' where id = ?", attempt);
    this.store.run("update tasks set state = 'checking' where id = ?", task);
    this.effect(`${attempt}:check:looked:${n}`, "check", attempt);
  }

  lookedAll(): void {
    this.store.all("select id from tasks where state = 'waiting'").forEach((t) => this.looked(t.id));
  }

  openQuestion(task: string): boolean {
    return this.store.one("select 1 from messages q where q.sender = ? and q.kind = 'question' and not exists (select 1 from messages r where r.reply_to = q.id)", task) !== undefined;
  }

  private wake(task: Row): void {
    if (task.state !== "waiting" && task.state !== "done") return;
    const attempt = `${task.id}#${task.attempt}`;
    if (task.state === "waiting") return this.queueTurn(attempt);
    // A finished task answers without being reopened: its state stays done, and nothing it may say changes its code.
    const n = this.store.one("select count(*) n from effects where kind = 'reply' and ref = ?", attempt)!.n + 1;
    const open = this.store.one("select key from effects where kind = 'reply' and ref = ? and state = 'pending'", attempt);
    const key = open?.key ?? `${attempt}:reply:${n}`;
    // A reply cannot change code, so words that ask for a change are not used up by one.
    this.store.run("update messages set turn = ? where recipient = ? and turn is null and kind != 'later'", key, task.id);
    if (!open) this.effect(key, "reply", attempt);
  }

  // ---- Decisions ----

  /** A choice an agent cannot settle. It goes to the orchestrator, which answers it or puts it to the owner, and the answer comes back
      as a message. */
  ask(task: string, question: string, options: readonly string[], recommended: string, touches: readonly string[] = []): string {
    return this.store.tx(() => {
      const row = this.needTask(task);
      if (options.length < 2 || !options.includes(recommended)) throw new Refused(["give at least two options, with the recommended one among them"]);
      const id = this.newDecision(task), message = this.post(row.swarm, task, "orchestrator", "question", question, null);
      this.store.run("insert into decisions (id, task, question, options, recommended, one_way, message, stage, touches) values (?, ?, ?, ?, ?, 0, ?, 'lead', ?)",
        id, task, question, JSON.stringify(options), recommended, message, JSON.stringify(touches));
      this.store.event("decision.asked", id, { oneWay: false, touches });
      this.putToLead(id);
      return id;
    });
  }

  private newDecision(task: string): string {
    return `${task}?${this.store.one("select count(*) n from decisions where task = ?", task)!.n + 1}`;
  }

  private needDecision(id: string): Row {
    const row = this.store.one("select * from decisions where id = ?", id);
    if (!row) throw new Refused([`no decision ${id}`]);
    return row;
  }

  private putToLead(id: string): void {
    const d = this.needDecision(id), touches = list(d.touches);
    this.store.run("update decisions set asks = asks + 1 where id = ?", id);
    this.toLead({ decision: id, text: `[choice ${id} from the agent on ${d.task}] ${d.question}\n\nIts options:\n${list(d.options).map((o) => `- ${o}${o === d.recommended ? " (it would take this)" : ""}`).join("\n")}${touches.length > 0 ? `\nIt says this touches: ${touches.join(", ")}.` : ""}${d.asks > 0 ? "\n\nYou were asked this before and left it open." : ""}

Settle it now with settle_choice, from what the owner has already decided, the code and the live data. Look first, and say what you found. These are yours: ${LEADS}. Only when it is one of these does it go to the owner, with ask_owner:
${OWNERS}
What you write here reaches nobody: use one of the two tools.` });
  }

  /** Called when the orchestrator's turn on a choice is over. One it left open is put to it once more. Left open again, code settles
      it so that nobody waits for ever: the owner gets it when its agent said it touches what is the owner's, and else its own option is taken. */
  leadDone(id: string): void {
    const d = this.needDecision(id);
    if (d.answer !== null || d.stage !== "lead" || this.testing("decision", id)) return;
    if (d.asks < 2) return this.putToLead(id);
    if (list(d.touches).length === 0) return this.settle(id, d.recommended, "rule");
    this.store.run("update decisions set stage = 'owner', one_way = 1, checked = 'Nothing: the orchestrator left it open twice.' where id = ?", id);
    this.store.event("decision.open", id);
  }

  /** The orchestrator's answer to a builder's choice, or a session's, with why. The owner can read both and choose otherwise. */
  settleChoice(id: string, answer: string, why: string, by = "orchestrator"): void {
    this.store.tx(() => {
      const d = this.needDecision(id);
      if (d.answer !== null) throw new Refused([`${id} is already answered`]);
      if (d.stage !== "lead") throw new Refused([`${id} is with the owner now, so only the owner answers it`]);
      if (answer.trim() === "" || why.trim() === "") throw new Refused(["give the answer, and why, with what you checked"]);
      this.store.run("update decisions set why = ? where id = ?", why, id);
      this.settle(id, answer, by);
      this.schedule();
    });
  }

  /** Puts a question to the owner: a builder's choice, or one of the orchestrator's own about a task. It is refused until the homework is in it. */
  askOwner(ask: ForOwner, by = "orchestrator"): string {
    return this.store.tx(() => {
      const { about, question, options, recommended, effects, checked, part, covers = [], go, closes = [], passes = "" } = ask;
      const choice = this.store.one("select * from decisions where id = ?", about);
      if (choice && (choice.answer !== null || choice.stage !== "lead")) throw new Refused([`${about} is ${choice.answer !== null ? "already answered" : "with the owner already"}`]);
      const task = this.needTask(choice?.task ?? about);
      const problems = [
        ...(Object.hasOwn(PARTS, part) ? [] : [`part is one of ${Object.keys(PARTS).join(", ")}. If it is none of them, it is yours to settle`]),
        ...(options.length >= 2 && options.length <= 4 && new Set(options).size === options.length && options.includes(recommended) ? [] : ["give two to four different options, with the recommended one among them"]),
        ...(effects.length === options.length && effects.every((e) => e.trim() !== "") ? [] : ["effects says what each option does for the people who use the app, one for each, in the same order"]),
        ...(checked.trim().length >= 20 ? [] : ["checked says what you looked up and what you found: do that first"]),
        ...(/\b(?:I|we) (?:have not|haven't|did not|didn't) (?:check|look|trace|verif|confirm)/i.test(`${question} ${checked}`) ? ["something in it is not checked yet: look it up first, or say plainly that it cannot be known and why"] : []),
        ...(covers.length > 0 && !options.includes(go ?? "") ? ["go is the option that lets those changes go live"] : []),
        ...(closes.length > 0 && passes.trim().length < 10 ? ["passes says what the answer has to say for the items in closes to be done, with the limit they set"] : []),
        ...covers.filter((c) => !this.store.one("select 1 from tasks where id = ?", c)).map((c) => `no task ${c}`),
      ];
      if (problems.length > 0) throw new Refused(problems);
      const id = choice?.id ?? this.newDecision(task.id);
      if (!choice) this.store.run("insert into decisions (id, task, question, options, recommended, one_way, message) values (?, ?, ?, ?, ?, 1, ?)", id, task.id, question, "[]", recommended, this.post(task.swarm, isSession(by) ? by : "orchestrator", "owner", "question", question, null));
      const held = covers.map((c) => ({ task: c, print: null, core: null, ...this.store.one("select print, core from commits where task = ?", c) }));
      this.store.run("update decisions set question = ?, options = ?, recommended = ?, one_way = 1, stage = 'owner', effects = ?, checked = ?, part = ?, covers = ?, go = ?, closes = ? where id = ?",
        question, JSON.stringify(options), recommended, JSON.stringify(effects), checked, part, JSON.stringify(held), go ?? null, closes.length > 0 ? JSON.stringify({ items: closes, passes: passes.trim() }) : null, id);
      if (!choice) this.store.event("decision.asked", id, { oneWay: true, by });
      this.store.event("decision.open", id, { part });
      return id;
    });
  }

  /** The orchestrator takes back a question of its own that nobody has answered. One a builder waits on is not its own to take back, or it
      could settle in the next breath what it had just said is the owner's. It is kept as closed, with the reason, and the owner is told. */
  withdraw(id: string, why: string): void {
    this.store.tx(() => {
      const d = this.needDecision(id), words = why.trim();
      if (d.answer !== null) throw new Refused([`${id} is ${d.by === "dropped" ? "closed already" : "answered, and an answer stands"}`]);
      if (d.stage !== "owner") throw new Refused([`${id} is not with the owner. It is a builder's choice: settle_choice`]);
      const sender = this.store.one("select sender from messages where id = ?", d.message)?.sender ?? "";
      if (sender !== "orchestrator") throw new Refused([`${id} is not your own question: ${isSession(sender) ? named(sender) : `the agent on ${d.task}`} waits for the owner's answer to it`]);
      if (words.length < 10) throw new Refused(["why says what makes the question needless, for the owner to read"]);
      this.store.run("update decisions set answer = '', by = 'dropped', why = ? where id = ?", words, id);
      this.store.event("decision.withdrawn", id, { why: words, by: "orchestrator" });
      this.store.event("chat.note", "orchestrator", { text: `A question to you was taken back: “${shortened(d.question.split("\n")[0], 200)}”. ${words}`, head: "Question taken back", rows: [] });
      this.schedule();
    });
  }

  /** The owner's answer, or one that a session passes on, which the owner can still change. Changing one that was taken without the owner tells the task,
      or files follow-up work when the task is already done. */
  answer(id: string, answer: string, by = "owner"): void {
    this.store.tx(() => {
      const row = this.needDecision(id);
      if (row.by === "owner" || row.by === "dropped" || (by !== "owner" && isRelay(row.by ?? ""))) throw new Refused([`${id} is already ${row.by === "dropped" ? `closed: ${row.why ?? "its task was dropped"}` : "answered"}`]);
      if (answer.trim() === "") throw new Refused(["the answer is empty"]);
      const task = this.needTask(row.task);
      if (row.answer !== null && row.answer !== answer && task.state === "done") {
        this.store.run("update decisions set answer = ?, by = ? where id = ?", answer, by, id);
        this.store.event("decision.changed", id, { answer, by });
        this.redo(task, row, answer, by);
      } else {
        this.settle(id, answer, by);
      }
      this.onAnswer(row, answer, by);
      // What the answer may finish is seen to at once, so that nobody has to ask for it. One that was passed on proves nothing by itself.
      if (by === "owner" && row.closes) (JSON.parse(row.closes).items as string[]).forEach((item) => this.effect(`close:${id}:${item}`, "close", id, { item }));
      this.schedule();
    });
  }

  private settle(id: string, answer: string, by: string): void {
    const row = this.store.one("select d.*, t.swarm, m.sender from decisions d join tasks t on t.id = d.task join messages m on m.id = d.message where d.id = ?", id)!;
    this.store.run("update decisions set answer = ?, by = ? where id = ?", answer, by, id);
    this.store.event("decision.answered", id, { answer, by });
    if (row.answer === answer) return;
    const words = `${row.question}\nAnswer: ${ownersWord(by) ? answerTold(answer) : answer}${by !== "owner" && !isRelay(by) && by !== "rule" && row.why ? `\nWhy: ${row.why}` : ""}`;
    // What the orchestrator asked for itself comes back to it. Its task's agent did not ask, and may be long done.
    if (row.sender === "orchestrator" || isSession(row.sender)) {
      this.post(row.swarm, by, "orchestrator", "answer", words, row.message);
      return this.toLead({ by: "harness", text: `[harness] ${told(by)} answered what ${row.sender === "orchestrator" ? "you" : named(row.sender)} asked about ${row.task} (${id}): ${words}\n\nAct on it.${by === "owner" && row.closes ? ` Hamlet itself sees now whether this finishes ${JSON.parse(row.closes).items.join(", ")}, closes what it does, and tells you.` : row.closes ? ` It was passed on, so it closes none of ${JSON.parse(row.closes).items.join(", ")} by itself.` : ""}` });
    }
    this.post(row.swarm, by === "rule" ? "harness" : by, row.task, "answer", words, row.message);
    const task = this.needTask(row.task);
    this.wake(task);
    if (task.state === "running") queueMicrotask(() => this.onMail(task.id));
  }

  private redo(task: Row, decision: Row, answer: string, by: string): void {
    const n = this.store.one("select count(*) n from tasks where swarm = ? and kind = 'redo'", task.swarm)!.n + 1;
    const files = list(task.files);
    const clash = this.planOf(task.swarm).filter((t) => t.files.some((f) => files.some((g) => pathsOverlap(f, g))));
    // What freed the first work from proving itself was not said of this, which is meant to change something.
    const plan: TaskPlan = {
      key: `redo-${n}`, title: `Change ${task.title} to the new answer`, kind: "redo", files, checks: list(task.checks), deps: [],
      brief: withWords(unmarked(task.brief, [SAME, NO_TEST]), `This was built on "${decision.answer}". ${told(by)} has changed the answer.\n${decision.question}\nAnswer: ${ownersWord(by) ? answerTold(answer) : answer}`),
    };
    this.insertTask(task.swarm, plan);
    // Nothing waits on a redo yet, so waiting on whatever shares its files cannot make a loop.
    clash.forEach((t) => this.store.run("insert into deps (task, needs) values (?, ?)", `${task.swarm}/${plan.key}`, `${task.swarm}/${t.key}`));
    this.store.run("update swarms set state = 'running', hidden = null where id = ? and state = 'done'", task.swarm);
    this.store.event("tasks.added", task.swarm, { tasks: [plan.key] });
  }

  // ---- Effects: claimed, carried out by the runner, then recorded. ----

  /** Puts back whatever a crash left half done. The turn's input will say it may have begun before. */
  recover(): number {
    return this.store.tx(() => {
      const n = this.store.run("update effects set state = 'pending' where state = 'started'");
      letGo(this.store, "Hamlet started");
      if (n > 0) this.store.event("service.recovered", "service", { effects: n });
      this.schedule();
      return n;
    });
  }

  claim(): Row | undefined {
    return this.store.tx(() => {
      const out = this.resting();
      // The orchestrator is one conversation in one folder, so its lines are answered one after another. The owner's go first, then those
      // of builders, who stand still until they have their answer. None begins during a hold.
      const talking = held(this.store) || this.store.one("select 1 from effects where kind = 'chat' and state = 'started'") !== undefined;
      // Its tests go one at a time too, as they did inside its turns, so that they never take more of the machine.
      // So do long looks at the live app, and the steps there.
      const alone = this.store.all("select distinct kind from effects where kind in ('test', 'look', 'live') and state = 'started'").map((e) => e.kind);
      const found = this.store.all(`select e.*, a.provider from effects e left join attempts a on a.id = e.ref where e.state = 'pending'
        order by case when e.kind != 'chat' then 2 when coalesce(json_extract(e.data, '$.by'), '') = 'owner' then 0 when ${OF_BUILDER} then ? else 2 end, e.rowid`, !talking && this.othersTurn() ? 3 : 1)
        .find((e) => !(e.kind === "chat" && talking) && !(this.cannotSave !== null && ["turn", "check"].includes(e.kind)) && !alone.includes(e.kind) && !this.uses(e).some((p) => out.has(p)));
      if (!found) return undefined;
      const row = found.kind === "chat" ? this.withDue(found) : found;
      this.begunOn.set(row.key, new Map(this.uses(row).map((p) => [p, this.store.plan(p)])));
      this.store.run("update effects set state = 'started', starts = starts + 1, began = coalesce(began, ?) where key = ?", this.store.now(), row.key);
      return { ...row, starts: row.starts + 1 };
    });
  }

  /** After so many lines of builders in a row, the oldest other line goes before the next one, so none waits for ever. The owner's do not count. */
  private othersTurn(): boolean {
    const last = this.store.all(`select ${OF_BUILDER} builder from effects e where e.kind = 'chat' and e.began is not null and coalesce(json_extract(e.data, '$.by'), '') != 'owner' order by e.began desc, e.rowid desc limit ?`, IN_A_ROW);
    return last.length === IN_A_ROW && last.every((l) => l.builder === 1);
  }

  /** Waits whose time has come are read in one turn: the first takes in all that are in line behind it. It holds their words from
      then on, so a turn that is cut off begins again with every one of them. Call inside a transaction. */
  private withDue(row: Row): Row {
    if (!isDue(JSON.parse(row.data))) return row;
    const rest = this.store.all("select key, data from effects where kind = 'chat' and state = 'pending' and key != ? order by rowid", row.key).filter((e) => isDue(JSON.parse(e.data)));
    if (rest.length === 0) return row;
    const data = JSON.stringify({ ...JSON.parse(row.data), text: [row, ...rest].map((e) => JSON.parse(e.data).text).join("\n\n") });
    this.store.run("update effects set data = ? where key = ?", data, row.key);
    // They are read now, which the chat shows beside each. `joined` tells them from turns of their own.
    rest.forEach((e) => this.store.run("update effects set state = 'done', began = ?, ended = ?, outcome = 'joined' where key = ?", this.store.now(), this.store.now(), e.key));
    this.store.event("chat.joined", "orchestrator", { into: row.key, lines: rest.map((e) => e.key) });
    return { ...row, data };
  }

  turnInput(effect: Row): TurnInput {
    const a = this.store.one("select a.*, t.swarm, t.title, t.brief, t.files, t.checks from attempts a join tasks t on t.id = a.task where a.id = ?", effect.ref)!;
    const inherited = this.store.all("select d.needs, a.note from deps d join tasks t on t.id = d.needs join attempts a on a.task = t.id and a.n = t.attempt where d.task = ? order by d.needs", a.task);
    const results = inherited.map((r) => `- ${r.needs}: ${r.note}`).join("\n");
    const turn = JSON.parse(effect.data).turn ?? 0, beside = apartWords(this.store, a.task);
    return {
      key: effect.key, attempt: a.id, task: a.task, swarm: a.swarm, provider: a.provider, turn, first: turn === 1, resumed: effect.starts > 1,
      title: a.title, brief: [a.brief, ...(beside === "" ? [] : [beside]), ...(results === "" ? [] : [`Results this builds on:\n${results}`])].join("\n\n"), files: list(a.files), checks: list(a.checks),
      messages: this.store.all("select * from messages where turn = ? order by id", effect.key)
        .map(asMessage),
    };
  }

  turnEnded(key: string, result: TurnResult): void {
    if (result.outcome === "limited") {
      this.store.tx(() => {
        if (this.store.run("update effects set state = 'pending' where key = ? and state = 'started'", key) > 0) this.store.event("turn.limited", key, { why: result.summary });
      });
      return;
    }
    this.finish(key, (effect) => {
      const attempt = this.store.one("select * from attempts where id = ?", effect.ref)!;
      this.store.event("turn.ended", key, { outcome: result.outcome, said: result.summary.slice(0, 600) });
      if (effect.kind === "reply" || attempt.state !== "running") return;
      if (result.outcome === "error") return this.failAttempt(attempt.id, result.summary);
      // What an agent cannot do as it was asked, the next one cannot either. The orchestrator settles it, and then it goes on.
      if (result.outcome === "blocked") return this.failAttempt(attempt.id, result.summary, true);
      const unread = this.store.one("select 1 from messages where recipient = ? and turn is null", attempt.task);
      if (unread) return this.queueTurn(attempt.id);
      if (result.outcome === "finished") {
        this.store.run("update attempts set state = 'checking', note = ? where id = ?", result.summary, attempt.id);
        this.store.run("update tasks set state = 'checking' where id = ?", attempt.task);
        return this.effect(`${attempt.id}:check:${attempt.turns}`, "check", attempt.id);
      }
      if (!this.openQuestion(attempt.task)) return this.failAttempt(attempt.id, "it stopped to wait, but had asked nothing");
      this.store.run("update attempts set state = 'waiting' where id = ?", attempt.id);
      this.store.run("update tasks set state = 'waiting' where id = ?", attempt.task);
    }, result.outcome === "error" ? "failed" : "ok");
  }

  checked(key: string, result: CheckResult): void {
    // No fault of the work, so nothing is said to its agent. It is checked as it stands once this computer lets it be saved.
    if (result.refused !== undefined) {
      this.store.tx(() => {
        if (this.store.run("update effects set state = 'pending' where key = ? and state = 'started'", key) > 0) this.store.event("check.refused", key, { why: result.refused!.slice(0, 2000) });
      });
      return;
    }
    this.finish(key, (effect) => {
      const attempt = this.store.one("select a.*, t.swarm from attempts a join tasks t on t.id = a.task where a.id = ?", effect.ref)!;
      if (attempt.state !== "checking") return;
      const before = this.store.one("select data from events where type = 'checks.ended' and ref glob ? order by seq desc limit 1", `${attempt.id}:check:*`);
      const failed = { ok: result.ok, failures: result.failures, ...(result.tree === undefined ? {} : { tree: result.tree }) };
      this.store.event("checks.ended", key, failed);
      if (!result.ok) {
        // Its agent was told and changed nothing, so more turns would only repeat it. Words from the owner or the orchestrator can still change that.
        if (result.tree !== undefined && !result.free && before?.data === JSON.stringify(failed) && !this.unheard(attempt.task)) return this.failAttempt(attempt.id, `${UNCHANGED}${result.failures.join("\n")}`, true);
        this.post(attempt.swarm, "harness", attempt.task, "note", `These checks failed:\n${result.failures.join("\n")}`, null);
        if (result.free) this.store.event("turn.free", attempt.id, { why: typeof result.free === "string" ? result.free : "what failed came from outside the work" });
        return this.queueTurn(attempt.id);
      }
      if (this.unheard(attempt.task)) return this.queueTurn(attempt.id);
      if (result.screen && this.awaitsLook(attempt.task)) {
        // It holds no place while it waits. A comment wakes its agent; once nothing is left to look at, it goes on from here.
        this.store.set(`looking.${attempt.id}`, "1");
        this.store.run("update attempts set state = 'waiting' where id = ?", attempt.id);
        this.store.run("update tasks set state = 'waiting' where id = ?", attempt.task);
        return this.store.event("look.waits", attempt.task);
      }
      if (this.reviews && !result.nothing) return this.effect(`${attempt.id}:review:${attempt.turns}`, "review", attempt.id);
      this.pass(attempt, result.nothing === true);
    }, result.ok ? "ok" : "failed");
  }

  /** A review that did not happen is never a pass: it is run again, then put in front of someone. */
  reviewed(key: string, result: ReviewResult): void {
    this.finish(key, (effect) => {
      const attempt = this.store.one("select a.*, t.swarm from attempts a join tasks t on t.id = a.task where a.id = ?", effect.ref)!;
      if (attempt.state !== "checking") return;
      this.store.event("review.ended", key, result);
      if (!result.reviewed) {
        const n = this.store.one("select count(*) n from effects where kind = 'review' and ref = ?", attempt.id)!.n;
        if (n >= this.rules.turns) return this.failAttempt(attempt.id, `the review did not finish: ${result.why ?? "no reason given"}`, true);
        return this.effect(`${attempt.id}:review:${attempt.turns}.${n}`, "review", attempt.id);
      }
      if (result.stuck !== undefined) {
        const helped = callHelper(this.store, this.rules.helper, this.rules.mainProvider, attempt.task, `${attempt.task}#${attempt.n + 1}`);
        return this.failAttempt(attempt.id, result.stuck, !helped, helped);
      }
      if (result.send === undefined) return this.unheard(attempt.task) ? this.queueTurn(attempt.id) : this.pass(attempt);
      this.post(attempt.swarm, "reviewer", attempt.task, "note", result.send, null);
      this.queueTurn(attempt.id);
    }, !result.reviewed ? "failed" : result.send !== undefined || result.stuck !== undefined ? "found problems" : "ok");
  }

  /** Words from the owner, the orchestrator or a session that came while the work was checked or reviewed. It is not done until its agent has read them. */
  private unheard(task: string): boolean {
    return this.store.one(`select 1 from messages where recipient = ? and turn is null and ${LEADS_SQL}`, task) !== undefined;
  }

  private pass(attempt: Row, nothing = false): void {
    this.store.run("update attempts set state = 'passed' where id = ?", attempt.id);
    helperEnded(this.store, attempt, true);
    this.store.run("update tasks set state = 'done' where id = ?", attempt.task);
    this.store.event("task.done", attempt.task);
    this.onDone(attempt.task, nothing);
    this.endSwarm(attempt.swarm);
  }

  /** What a model's step cost. A step with several calls adds up. */
  spent(key: string, tokens: number, model: string): void {
    this.store.run("update effects set tokens = coalesce(tokens, 0) + ?, model = ? where key = ?", tokens, model, key);
  }

  /** Records an effect's result once: a second report of the same key changes nothing. */
  finish(key: string, apply: (effect: Row) => void, outcome = "ok"): void {
    this.store.tx(() => {
      if (this.store.run("update effects set state = 'done', ended = ?, outcome = ? where key = ? and state = 'started'", this.store.now(), outcome, key) === 0) return;
      apply(this.store.one("select * from effects where key = ?", key)!);
      this.schedule();
    });
  }

  // ---- Reads for the UI and the orchestrator ----

  /** Only what code could not resolve, each with what to do about it. */
  attention(): Attention[] {
    return [
      ...this.store.all("select * from decisions where answer is null order by rowid").map((d) => ({ ref: d.id, what: d.question, action: d.stage === "lead" ? "yours: settle_choice, or ask_owner" : `The owner answers: ${list(d.options).join(" | ")}`,
        how: d.stage === "lead" ? { class: "look" as const, next: "settle_choice, or ask_owner when it is the owner's" } : { class: "wait" as const, on: "The owner" as const, next: "nothing: only the owner answers it" } })),
      ...this.store.all("select t.id, a.note from tasks t join attempts a on a.task = t.id and a.n = t.attempt where t.state = 'failed' and not exists (select 1 from wakes w where w.task = t.id) order by t.id")
        .map((t) => ({ ref: t.id, what: `failed: ${t.note}`, action: "retry, or change the plan", how: { class: "look" as const, next: "evidence, then retry_task with advice, or edit_task" } })),
      ...this.quiet().map((q) => ({ ref: q.task, what: `Its agent has done nothing for ${Math.round(q.ms / 60_000)} minutes.`, action: "wait, message it, or stop it", since: this.store.now() - q.ms, how: { class: "agent" as const, next: "message_task to ask where it stands, or stop_task" } })),
    ];
  }

  /** Tasks mid-turn whose agent has gone quiet for a third of its time and is not busy either: a long test says nothing
      while it runs. At the full time code ends the turn itself. */
  private quiet(): Readonly<{ task: string; ms: number }>[] {
    const now = this.store.now();
    // By range and not by pattern, so the index answers: a pattern reads the whole log, which stops everything for seconds.
    return this.store.all("select id task, id || '#' || attempt attempt from tasks where state = 'running' order by id").flatMap((t) => {
      const at = this.store.one("select max(at) at from (select at from events where ref = ? union all select at from events where ref > ? and ref < ?)", t.attempt, `${t.attempt}:`, `${t.attempt};`)!.at;
      return at === null ? [] : [{ ...t, at } as Row];
    }).map((r) => ({ task: r.task, ms: Math.min(now - r.at, this.idle(r.attempt) ?? Infinity) })).filter((r) => r.ms > this.rules.turnMs / 3);
  }

  /** Why a task is where it is. */
  explain(task: string): string {
    const row = this.needTask(task);
    if (row.state === "open") {
      const waits = this.store.all("select n.id from deps d join tasks n on n.id = d.needs where d.task = ? and n.state != 'done' order by n.id", task).map((n) => n.id);
      if (waits.length > 0) return `waiting for ${waits.join(", ")}`;
      return this.needSwarm(row.swarm).state === "paused" ? "its swarm is paused"
        : workPaused(this.store) ? PAUSED
        : this.focus !== null && !inFocus(task, this.focus) ? `the focus is on ${this.focus}; it goes on when that is lifted`
        : this.crowded() ?? "ready, waiting for a free slot";
    }
    if (this.cannotSave !== null && ["running", "checking"].includes(row.state)) return "this computer refuses to save work; it goes on by itself once that is over";
    const provider = this.store.one("select provider from attempts where id = ?", `${task}#${row.attempt}`)?.provider, back = this.limited().get(provider);
    if (row.state === "running" && back !== undefined) return `its provider's usage ran out; it goes on at ${new Date(back).toISOString()}`;
    if (row.state === "running" && this.store.plan(provider) === "") return `${provider}: ${this.resting().get(provider)}`;
    if (row.state !== "waiting") return `${row.state}, attempt ${row.attempt}`;
    if (this.looking(task)) return "built and checked, and waiting for the owner to look at its screen";
    const decision = this.store.one("select question, stage from decisions where task = ? and answer is null order by stage = 'owner' desc", task);
    return decision ? `waiting for ${decision.stage === "lead" ? "the orchestrator" : "The owner"}: ${decision.question}` : "waiting for an answer from another agent";
  }

  /** Everything that must come out the same however often the service restarted. */
  outcome(): unknown {
    return {
      swarms: this.store.all("select * from swarms order by id"),
      tasks: this.store.all("select id, state, attempt from tasks order by id"),
      attempts: this.store.all("select id, turns, state, note from attempts order by id"),
      messages: this.store.all("select sender, recipient, kind, body, turn from messages order by sender, recipient, kind, body, turn"),
      decisions: this.store.all("select id, answer, by from decisions order by id"),
      effects: this.store.all("select key, state from effects order by key"),
    };
  }
}
