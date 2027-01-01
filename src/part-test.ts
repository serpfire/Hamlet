// The test of a part of Hamlet: of each two tasks on which it would act, one goes without it, or has it when it is an idea that was
// built. A part is a planning rule, `reviewer:<name>` or `idea:<its improvement's number>`. Both sides run at the same time, split as
// the test of a lesson splits them (lesson-test.ts), and each test has a coin of its own, so that several can run together.
// A split shows whether an idea lowers what it was built to lower. What leaving a part out saves is too little for that, so there it
// only looks for harm, and the saving is read from what the part itself wrote in the log.
import type { Escaped } from "./audit/run.ts";
import { WATCHED } from "./audit/rules/quality.ts";
import { Refused } from "./engine.ts";
import { COUNTED, TIMED } from "./learn.ts";
import { coin, groupFor, PER_TASK, type PerTask } from "./lesson-test.ts";
import type { Idea } from "./loop.ts";
import { chance, LOOKS, LUCK, MOSTLY, type Verdict } from "./luck.ts";
import { PLAN_RULES, ruleOn, type Planning, type PlanRule } from "./planning.ts";
import type { Project } from "./project.ts";
import { spent } from "./register.ts";
import { BY_TYPE, type Reader, type Row, type Store } from "./store.ts";
import { named } from "./who.ts";

export type Place = "plan" | "build" | "check" | "review";
/** The planning rules that act on a task with a number, and where. */
const PLACES: Readonly<Record<string, Place>> = { reader: "plan", hard: "build", base: "check", bites: "check", near: "check", missed: "check", seen: "review", before: "review" };
/** Where an idea is taken to act, by what it is to lower. All others are the builder's. */
const LOWERS: Readonly<Record<string, Place>> = { "red-checks": "check", "review-problems": "review", "review-returns": "review", "false-alarms": "review", "review-minutes": "review", "sent-back": "review" };
/** What neither an idea nor a part that is left out may make worse. */
const GUARDS: readonly (readonly [measure: string, name: string])[] = [["failed-attempts", "failed tries"], ["red-checks", "red checks"], ["sent-back", "changes sent back"], ["review-returns", "builds sent back by a review"]];
/** Tests at once. One for each place, since two at the same place would act on each other's result. */
export const MOST = 3;
const DAY = 86_400_000;
/** A mend that was asked for in time can take this long to land, and only then shows the bug (progress.ts). The service's audit reaches back so far. */
const MEND = DAY, REACH = 30 * DAY;

/** Why no split of tasks can test doing without a part, or null. A reviewer in the shadow blocks nothing and one of pictures reads no code, so neither can stand in for the last one that does. */
export function unsplit(store: Reader, { reviewers }: Pick<Project, "reviewers">, part: string): string | null {
  if (part === "gaps") return "it only counts, in the regular look back, and no task goes through it";
  if (PLAN_RULES.includes(part as PlanRule) && !Object.hasOwn(PLACES, part)) return "it acts before a task has its number, so no task can be given a side";
  const alone = part.startsWith("reviewer:") && !reviewers.some((r) => part !== `reviewer:${r.name}` && !r.pictures && !r.shadow && !store.one("select 1 from settings where key = ?", `part.off.reviewer:${r.name}`));
  return alone ? "no other reviewer reads the code, so every second task would land unread" : null;
}

/** The running test of a part. What it is judged on stands in the event that began it, so nothing written later changes that. */
function testOf(store: Reader, part: string): Row | null {
  const last = store.one("select seq, type from events where ref = ? and type in ('part.testing', 'part.ended') order by seq desc limit 1", part);
  return last?.type === "part.testing" ? last : null;
}

/** Whether a task has the part, or null when it is in no running test. It joins the first time it is asked about, and keeps that side. One that had begun before the test stays out: the part may have acted on it already. */
function sideOf(store: Store, part: string, task: string): boolean | null {
  const test = testOf(store, part)?.seq;
  if (test === undefined) return null;
  const mine = store.one("select json_extract(data, '$.has') has from events where ref = ? and type = 'part.side' and json_extract(data, '$.test') = ?", task, test);
  if (mine) return mine.has === 1;
  if (!store.one("select 1 from tasks where id = ?", task) || store.one("select 1 from events where ref = ? and type = 'task.started' and seq < ?", task, test)) return null;
  const group = groupFor(store, task), before = store.one(`select coalesce(sum(json_extract(data, '$.has')), 0) has, count(*) n from events where ${BY_TYPE} and type = 'part.side' and seq > ? and json_extract(data, '$.test') = ? and json_extract(data, '$.group') = ?`, test, test, group)!;
  const has = coin(`part ${test}`, task, before.has, before.n - before.has);
  store.event("part.side", task, { part, test, has, group });
  return has;
}

/** Whether a part is left out for this task, by a running test or since the owner kept it so. Ask last, where the part would act. */
export const leftOut = (store: Store, part: string, task: string): boolean => store.setting(`part.off.${part}`) !== null || sideOf(store, part, task) === false;
/** Whether an idea that was built is on for this task. It is off for all until its test begins. */
export const partOn = (store: Store, part: string, task: string): boolean => store.setting(`part.on.${part}`) !== null || sideOf(store, part, task) === true;

export type PartTest = Readonly<{ test: number; at: number; part: string; place: Place; /** What an idea is judged on. A part that is left out has none. */ measure?: string; percent?: number }>;
/** One measure, for one task on each side. `rise` is the smallest one that would most likely have shown, as a share: null when these tasks could not have shown any. */
export type Sides = Readonly<{ measure: string; state: Verdict; with: number; without: number; rise: number | null }>;
export type PartFigures = Readonly<{ test: number; each: number; main: Sides | null; guards: readonly Sides[] }>;
export type PartState = "better" | "better, but less than promised" | "mixed" | "worse" | "unsure" | "no harm seen" | "stopped";
export type PartEnd = PartFigures & Readonly<{ state: PartState; at: number; part: string; percent?: number; /** What a part that was left out used on the tasks that had it. */ saved: Readonly<{ tokens: number; minutes: number }> | null; /** The builders' model then. */ model: string | null; why?: string;
  kept: boolean; /** Those that got past review show days after the last of its tasks landed. */ bugs: "later" | "unknown" | Readonly<{ state: Verdict; with: number; without: number }> }>;

type Given = Readonly<{ store: Store; project: Pick<Project, "planning" | "reviewers">; perTask: PerTask; ideaOf: (store: Reader, improvement: number) => Idea | null; planning?: Pick<Planning, "switch">; escaped?: () => Escaped | null }>;
const total = (list: readonly number[]): number => list.reduce((n, x) => n + x, 0);
const isIdea = (part: string): boolean => part.startsWith("idea:");

/** Whether two sides differ by more than luck gives this often. At LUCK it is `verdict` of luck.ts. Each guard gets only its share of that, since any one of them can end a test: at LUCK each, a part that does nothing would look harmful in 1 test of 7. */
function held(was: readonly number[], now: readonly number[], bar: number): Verdict {
  const { low, high } = chance(was, now);
  return low <= bar ? "better" : high <= bar ? "worse" : "unsure";
}
/** How far out a sum lies that luck gives this often, in spreads of what luck deals: LUCKY of luck.ts for any bar (Abramowitz and Stegun, 26.2.23). */
function farOut(bar: number): number {
  const t = Math.sqrt(-2 * Math.log(bar));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t ** 2) / (1 + 1.432788 * t + 0.189269 * t ** 2 + 0.001308 * t ** 3);
}
/** The smallest rise that would most likely have been seen at this bar, as `needed` of luck.ts works out a fall. */
function riseSeen(was: readonly number[], now: readonly number[], bar: number): number | null {
  const all = [...was, ...now], sum = total(all), mean = sum / all.length;
  const far = sum === 0 ? 1 : ((farOut(bar) + MOSTLY) * Math.sqrt((all.length * total(all.map((x) => (x - mean) ** 2))) / (all.length - 1))) / sum;
  return far >= 1 ? null : (2 * far) / (1 - far);
}
/** How much lower a measure was with an idea, in whole percent. */
const fell = (s: Sides): number | null => (s.without > 0 ? Math.round(100 * (1 - s.with / s.without)) : null);

export class PartTests {
  private readonly given: Given;
  private readonly store: Store;

  constructor(given: Given) {
    this.given = given;
    this.store = given.store;
  }

  running(): PartTest[] {
    return this.store.all(`select seq, at, ref, data from events t where ${BY_TYPE} and type = 'part.testing' and not exists (select 1 from events e where e.ref = t.ref and e.type = 'part.ended' and e.seq > t.seq) order by seq`)
      .map((t) => { const { by: _, ...what } = JSON.parse(t.data); return { test: t.seq, at: t.at, part: t.ref, ...what }; });
  }

  /** The owner's own tap: a test takes a check away from every second task, or lets something new act on it. */
  start(part: string, by: string): void {
    if (by !== "owner") throw new Refused(["only the owner starts the test of a part, with its button on the Progress page"]);
    const why = this.refusal(part), now = this.running();
    if (why !== null) throw new Refused([`${part} cannot be tested: ${why}`]);
    if (now.some((t) => t.part === part)) throw new Refused([`${part} is in a test already`]);
    if (now.length >= MOST) throw new Refused([`${MOST} tests run already: ${now.map((t) => t.part).join(", ")}. Stop one, or wait for its end`]);
    const idea = this.idea(part), place = part.startsWith("reviewer:") ? "review" : idea === null ? PLACES[part] : LOWERS[idea.measure] ?? "build", beside = now.find((t) => t.place === place);
    if (beside) throw new Refused([`${beside.part} is in a test at the same place, and two there could not be told apart. Stop it, or wait for its end`]);
    this.store.event("part.testing", part, { by, place, ...(idea === null ? {} : { measure: idea.measure, percent: idea.percent }) });
  }

  /** Ends a test before its time, or takes back a result that was kept. Then all is as it was before the test. */
  stop(part: string, by: string): void {
    const test = this.running().find((t) => t.part === part);
    if (test) return this.end(test, { test: test.test, each: 0, main: null, guards: [] }, "stopped", `${named(by)} stopped it`);
    if (!this.results().some((r) => r.part === part && r.kept)) throw new Refused([`${part} is in no test, and no result of one was kept`]);
    if (by !== "owner") throw new Refused(["only the owner takes back what the owner kept"]);
    this.put(part, false, by);
  }

  /** The owner's own tap. Until then nothing stays as it was in the test. */
  keep(part: string, by: string): void {
    if (by !== "owner") throw new Refused(["only the owner keeps the result of a test, with its button on the Progress page"]);
    const end = this.results().find((r) => r.part === part);
    if (end === undefined || end.state === "stopped" || this.running().some((t) => t.part === part)) throw new Refused([`no test of ${part} has come to its end`]);
    if (end.kept) throw new Refused([`${part} is kept already`]);
    if (cannotKeep(end)) throw new Refused([`the test of ${part} made things worse, so it cannot be kept`]);
    // Another may have been kept out since.
    const why = isIdea(part) ? null : unsplit(this.store, this.given.project, part);
    if (why !== null) throw new Refused([`${part} cannot be left out: ${why}`]);
    this.put(part, true, by);
  }

  private put(part: string, keeps: boolean, by: string): void {
    if (PLAN_RULES.includes(part as PlanRule)) {
      if (this.given.planning === undefined) throw new Refused(["this project holds no plan to rules"]);
      this.given.planning.switch(part, !keeps, by);
    } else this.store.set(`part.${isIdea(part) ? "on" : "off"}.${part}`, keeps ? by : null);
    this.store.event(keeps ? "part.kept" : "part.taken-back", part, { by });
  }

  private idea(part: string): Idea | null {
    return isIdea(part) ? this.given.ideaOf(this.store, Number(part.slice(5))) : null;
  }

  /** Why a part cannot be in a test now, or null. */
  private refusal(part: string): string | null {
    const { store, given: { project } } = this, idea = this.idea(part);
    if (isIdea(part)) {
      const n = part.slice(5), built = store.one("select max(seq) seq from events where ref = ? and type = 'improvement.built'", n)!.seq, written = store.one("select max(seq) seq from events where ref = ? and type = 'idea.written'", n)!.seq;
      if (idea === null) return "nothing was written down of what it should lower and by how much, so there is nothing to judge it on";
      if (idea.part !== part) return idea.part === null ? "it has no part of its own that could be off" : `it takes out ${idea.part}, so test that`;
      if (built === null) return "it is not built yet";
      if (written > built) return "what it should lower was written down only after it was built";
      if (!PER_TASK.includes(idea.measure) || !(idea.percent > 0)) return `no split of tasks can show ${idea.measure}`;
      return store.setting(`part.on.${part}`) === null ? null : "it is on for every task already";
    }
    if (part.startsWith("reviewer:")) return !project.reviewers.some((r) => part === `reviewer:${r.name}`) ? "no reviewer has that name" : store.setting(`part.off.${part}`) !== null ? "it is left out for every task already" : unsplit(store, project, part);
    if (!PLAN_RULES.includes(part as PlanRule)) return "a part is a planning rule, reviewer:<name> or idea:<number>";
    return unsplit(store, project, part) ?? (ruleOn(project, store, part as PlanRule) ? null : "it is not on, so there is nothing to leave out");
  }

  /** The tasks of a test that have finished, on each side in the order they did. A brief that is changed while its task is built goes to the builder whole, hard cases too, so such a task went without them on neither side. */
  private finished(test: number): Readonly<{ has: readonly string[]; not: readonly string[] }> {
    const rows = this.store.all(`select s.ref, json_extract(s.data, '$.has') has, min(d.seq) done from events s join events d on d.ref = s.ref and d.type = 'task.done' and d.seq > s.seq where s.${BY_TYPE} and s.type = 'part.side' and s.seq > ? and json_extract(s.data, '$.test') = ?
      and not (json_extract(s.data, '$.part') = 'hard' and exists (select 1 from events x where x.ref = s.ref and x.type = 'task.edited' and x.seq > s.seq and json_extract(x.data, '$.brief') is not null)) group by s.seq order by done`, test, test);
    return { has: rows.filter((r) => r.has === 1).map((r) => r.ref), not: rows.filter((r) => r.has === 0).map((r) => r.ref) };
  }

  /** What a running test shows on the page: the tasks it has on each side, and what its last look found. */
  sides(t: PartTest): Readonly<{ has: number; not: number; aim: number; figures: PartFigures | null }> {
    const { has, not } = this.finished(t.test), figures = this.looked(t), aim = LOOKS.find((n) => n > (figures?.each ?? 0)) ?? LOOKS.at(-1)!;
    return { has: Math.min(has.length, aim), not: Math.min(not.length, aim), aim, figures };
  }

  private looked(t: PartTest): PartFigures | null {
    const last = this.store.one("select data from events where ref = ? and type = 'part.judged' and seq > ? order by seq desc limit 1", t.part, t.test);
    return last ? JSON.parse(last.data) : null;
  }

  /** Looks at every test that has its tasks, once at each size, and ends those that show something or have all they get. */
  judge(): void {
    this.running().forEach((t) => this.look(t));
    this.watch();
  }

  private look(t: PartTest): void {
    const { store } = this, gone = this.refusal(t.part) ?? (store.one("select 1 from events where ref = ? and type = 'planning.switched' and seq > ?", t.part, t.test) ? "it was switched off and on again while it ran" : null);
    if (gone !== null) return this.end(t, { test: t.test, each: 0, main: null, guards: [] }, "stopped", gone);
    const each = LOOKS.find((n) => n > (this.looked(t)?.each ?? 0)) ?? LOOKS.at(-1)!, { has, not } = this.finished(t.test);
    if (has.length < each || not.length < each) return;
    const of = (measure: string, bar: number): Sides => {
      const cost = this.given.perTask(measure, t.test), [a, b] = [has, not].map((side) => side.slice(0, each).map((task) => cost.get(task) ?? 0));
      // What is done to a task stands second: an idea is given, and any other part is taken.
      const [was, now] = isIdea(t.part) ? [b, a] : [a, b];
      return { measure, state: held(was, now, bar), with: total(a) / each, without: total(b) / each, rise: riseSeen(was, now, bar) };
    };
    const main = t.measure === undefined ? null : of(t.measure, LUCK), guards = GUARDS.filter(([m]) => m !== t.measure).map(([m], _, all) => of(m, LUCK / all.length)), harm = guards.some((g) => g.state === "worse");
    const state: PartState = main === null ? (harm ? "worse" : "no harm seen") : main.state === "worse" ? "worse" : harm ? "mixed" : main.state === "better" && fell(main)! < t.percent! ? "better, but less than promised" : main.state;
    const figures = { test: t.test, each, main, guards };
    if (["unsure", "no harm seen"].includes(state) && each !== LOOKS.at(-1)) return store.event("part.judged", t.part, figures);
    this.end(t, figures, state, undefined, isIdea(t.part) ? null : spent(store, t.part, { after: t.test, tasks: has.slice(0, each) }));
  }

  private end(t: PartTest, figures: PartFigures, state: PartState, why?: string, cost: ReturnType<typeof spent> | null = null): void {
    const ran = this.store.one(`select json_extract(data, '$.setup.model') model from events where ${BY_TYPE} and type = 'worker.turn' and json_extract(data, '$.setup.model') is not null order by seq desc limit 1`);
    this.store.event("part.ended", t.part, { ...figures, state, saved: cost?.cost ? { tokens: cost.cost.tokens, minutes: cost.cost.minutes } : null, model: ran?.model ?? null, ...(t.percent === undefined ? {} : { percent: t.percent }), ...(why === undefined ? {} : { why }) });
  }

  /** The last test of each part that is over, the newest first. */
  results(): PartEnd[] {
    const { store } = this;
    return store.all(`select seq, at, ref, data from events t where ${BY_TYPE} and type = 'part.ended' and seq = (select max(seq) from events where ref = t.ref and type = 'part.ended') order by seq desc`).map((e) => {
      const end = JSON.parse(e.data), rule = PLAN_RULES.includes(e.ref as PlanRule), last = store.one("select type from events where ref = ? and type in ('part.kept', 'part.taken-back') and seq > ? order by seq desc limit 1", e.ref, e.seq)?.type;
      const watched = store.one("select data from events where ref = ? and type = 'part.watched' and json_extract(data, '$.test') = ?", e.ref, end.test), began = store.one("select at from events where seq = ?", end.test)!.at;
      // A rule can be switched on again in the chat, and then it is not left out any more.
      const kept = last === "part.kept" && (!rule || store.setting(`planning.off.${e.ref}`) !== null), bugs = watched ? JSON.parse(watched.data) : store.now() - began > REACH ? "unknown" : "later";
      // Bugs that doing without a part let through are harm like any other, however late they show.
      return { ...end, at: e.at, part: e.ref, kept, bugs, ...(bugs.state === "worse" && !isIdea(e.ref) ? { state: "worse" } : {}) };
    });
  }

  /** The bugs that got past review, by the tasks that brought them, once all the tasks of a test are live and were watched. Written down, since an audit reaches back a month alone. */
  private watch(): void {
    const { store } = this, waits = this.results().filter((r) => r.state !== "stopped" && r.bugs === "later"), got = waits.length === 0 ? null : this.given.escaped?.() ?? null;
    if (got === null) return;
    const over = got.to - WATCHED - MEND;
    for (const r of waits) {
      const { has, not } = this.finished(r.test), [a, b] = [has.slice(0, r.each), not.slice(0, r.each)];
      if (store.one("select at from events where seq = ?", r.test)!.at < got.from || ![...a, ...b].every((task) => this.landed(task, over))) continue;
      const [with_, without] = [a, b].map((side) => side.map((task) => got.bugs.filter((x) => x === task).length)), [was, now] = isIdea(r.part) ? [without, with_] : [with_, without];
      store.event("part.watched", r.part, { test: r.test, state: held(was, now, LUCK / r.guards.length), with: total(with_), without: total(without) });
    }
  }

  /** Whether a task went live before a time, or never will. */
  private landed(task: string, by: number): boolean {
    const at = this.store.one("select coalesce((select min(at) from events where ref = ?1 and type = 'car.live'), (select min(at) from events where ref = ?1 and type = 'car.landed')) at", task)!.at;
    return at === null ? this.store.one("select 1 from cars c join tasks t on t.id = c.task where c.task = ? and t.state <> 'dropped' and c.state in ('queued', 'held', 'batched', 'ejected')", task) === undefined : at <= by;
  }
}

/** Whether a test showed harm, also by the bugs that came to light later. */
export const cannotKeep = (r: PartEnd): boolean => r.state === "worse" || (typeof r.bugs === "object" && r.bugs.state === "worse");

const NAMES: Readonly<Record<string, string>> = Object.fromEntries(GUARDS);
export const nameOf = (measure: string): string => NAMES[measure] ?? [...COUNTED, ...TIMED].find(([m]) => m === measure)?.[1] ?? measure;
const share = (n: number): string => `${Math.round(100 * n)}%`;
const sides = (s: Sides): string => `${nameOf(s.measure)}: ${s.with.toFixed(2)} a task with it, ${s.without.toFixed(2)} without`;

/** What a test that goes on has shown at its last look. */
export const soFar = (f: PartFigures): string => `At ${f.each} tasks a side nothing was clear yet. ${[...(f.main === null ? [] : [f.main]), ...f.guards].map(sides).join(". ")}.`;

/** What came of a test, a line each, for the page. That no harm was seen is never told without what would have shown. */
export function told(r: PartEnd): string[] {
  if (r.state === "stopped") return [`Ended early: ${r.why}.`];
  const { main } = r, [bad, calm] = [true, false].map((up) => r.guards.filter((g) => (g.state === "worse") === up)), seen = calm.filter((g) => g.rise !== null), blind = calm.filter((g) => g.rise === null), less = main && fell(main);
  const rises = [...(seen.length === 0 ? [] : [`The smallest rise that would most likely have been seen is about ${seen.map((g) => `${share(g.rise!)} in ${nameOf(g.measure)}`).join(", ")}. A smaller one can be there.`]), ...(blind.length === 0 ? [] : [`There were too few to show a rise in ${blind.map((g) => nameOf(g.measure)).join(", ")}.`])];
  return [
    ...(main === null ? [] : [`${sides(main)}${less === null ? "" : `, ${Math.abs(less)}% ${less < 0 ? "higher" : "lower"}`}. Promised: ${r.percent}% lower.`]),
    ...bad.map((g) => `Went up ${main === null ? "without" : "with"} it: ${sides(g)}.`),
    [...(bad.length > 0 || r.state === "worse" ? [] : [`${main === null ? "No harm was seen" : "Nothing else was seen to go up"} in ${r.each} tasks a side.`]), ...rises].join(" "),
    ...(r.saved === null ? [] : [`What it used on the ${r.each} tasks that had it: ${(r.saved.tokens / 1e6).toFixed(1)} million tokens and ${Math.round(r.saved.minutes)} minutes.`]),
    r.bugs === "later" ? "Bugs that got past review are not in yet: they show about three days after the last of these tasks landed." : r.bugs === "unknown" ? "How many bugs got past review isn't known for these tasks." : `Bugs that got past review: ${r.bugs.with} with it, ${r.bugs.without} without.${r.bugs.state === "worse" ? " That is more than luck would explain." : ""}`,
  ];
}
