// What a plan must hold before a builder gets it. Six rules for the plan, and seven that act on what comes of it. No rule can
// keep work from starting: one that cannot be judged lets it go, and so does one that has said the same thing twice.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Refused, type Engine } from "./engine.ts";
import { cleanEnv, guarded, run } from "./exec.ts";
import { asked, HARD, hardProblem, hardWords, NO_HARD } from "./hard.ts";
import { HEAD, isNone, NO_TEST, SAME, under, unmarked, withoutLists } from "./marks.ts";
import { at } from "./measure.ts";
import { leftOut } from "./part-test.ts";
import { pathsIn, pathsOverlap, type TaskPlan, unlocks } from "./plan.ts";
import { commandWords, type Project } from "./project.ts";
import { testCommand } from "./proofs.ts";
import type { Repo } from "./repo.ts";
import type { Row, Store } from "./store.ts";

export const PLAN_RULES = ["tests", "lists", "cases", "scope", "reader", "gaps", "base", "bites", "near", "hard", "seen", "missed", "before"] as const;
export type PlanRule = (typeof PLAN_RULES)[number];
/** Whether a rule is set up in this project and nobody has switched it off. With a task, also that no test leaves it out for that one. Ask with a task last, where the rule would act: that is when the task joins a test (part-test.ts). */
export const ruleOn = (project: Pick<Project, "planning">, store: Store, rule: PlanRule, task?: string): boolean => Boolean(project.planning?.[rule]) && store.setting(`planning.off.${rule}`) === null && (task === undefined || !leftOut(store, rule, task));
/** A brief as the builder and the reviewers of a task are given it. Where the rule of the hard cases is left out or switched off, they are not in it: all else that is asked about them is read from this. */
export const briefFor = (project: Pick<Project, "planning">, store: Store, task: string, brief: string): string =>
  (project.planning?.hard && asked(brief).length > 0 && !ruleOn(project, store, "hard", task) ? unmarked(brief, [HARD]) : brief);
type Ran = Readonly<{ key: string; tests: boolean; missed: readonly string[] }>;

/** How often the same words are said to a planner before the work goes on without them, and for how long that counts. */
const SAID = 2, WHILE = 3_600_000;
const MOST = 8, LONG = 240, LATE = 60_000;
/** Files that no test is about. */
export const WORDS = /\.(?:md|txt|css|svg|png|jpe?g|gif|webp|ico|pdf|woff2?)$/;
const FORM: Readonly<Record<"used_by" | "unverified", string>> = {
  used_by: "search the repo for what else uses the part it changes, and list each file with what it expects. An empty list says that you searched and found nothing",
  unverified: "list what you assumed and did not look up. An empty list says that you looked all of it up",
};

/** How the cases of a task begin in its brief. A reviewer is told to look for them (review.ts). */
export const CASES = "Cases the tests must prove.";

/** How what is not part of a task begins in its brief. A reviewer is told to look for it (review.ts). */
export const SCOPE = "Out of scope:";

/** What a planner is told about each. */
export const USED_BY = "what else uses the part it changes, from a search: each file with what it expects, one short line each and at most 8. An empty list says that you searched and found nothing";
export const UNVERIFIED = "what you assumed and did not look up, one short line each. An empty list says that you looked all of it up";
export const CASES_ABOUT = "two to four cases that its tests must prove, each in one plain sentence: what is done or given, and what must come of it. Take the ones that would hurt most when wrong, and not only the usual one. Leave them out only with untested";
export const OUT_OF_SCOPE = "what is not part of this task, in one line: the nearby work its builder would be most tempted to do too, such as a tidy-up, another screen or a later step. Nothing that the task needs";
export const UNTESTED = "only when no test can show it works: why";
export const SAME_BEHAVIOR = "only for work that is meant to change nothing that anyone who uses the app or calls the code could notice, such as a clean-up, a move or a rename: why that is so, in one line. Its new tests then need not fail without it, and a reviewer sends it back when it does change something. Leave it out for all other work"

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const said = (text: unknown): text is string => typeof text === "string" && text.trim() !== "";
const lines = (all: readonly string[]): string => all.map((l) => `- ${oneLine(l)}`).join("\n");
type Lists = Pick<TaskPlan, "used_by" | "unverified" | "cases" | "out_of_scope" | "untested" | "same_behavior" | "hard">;
/** What each list is called in a brief. The first words are what it is found by when a task is changed. */
const CALLED: Readonly<Record<keyof Lists, readonly string[]>> = {
  used_by: ["What else uses the part you change.", "A search found nothing else"], unverified: ["Not verified."], cases: [CASES], out_of_scope: [SCOPE], untested: [NO_TEST], same_behavior: [SAME], hard: [HARD, NO_HARD],
};
/** A reason that is given, and not only filled in. */
const reason = (text: unknown): text is string => said(text) && !isNone(text);
// With its rule switched off nobody has looked at the form of a list.
const given = (list: unknown): list is readonly string[] => Array.isArray(list) && list.every((l) => typeof l === "string");
const listed = (t: Lists): string[] => {
  const full = (list: unknown): list is readonly string[] => given(list) && list.length > 0;
  return [
    ...(said(t.out_of_scope) ? [`${SCOPE} ${oneLine(t.out_of_scope)}\nDo none of that, also where you are in the same file, unless the owner or the orchestrator tells you to. If your task cannot be done without it, ask with ask_lead.`] : []),
    ...(reason(t.same_behavior) ? [`${SAME} ${oneLine(t.same_behavior)}`] : []),
    ...(full(t.used_by) ? [`${CALLED.used_by[0]} Keep it working:\n${lines(t.used_by)}`] : given(t.used_by) ? [`${CALLED.used_by[1]} that uses the part you change.`] : []),
    ...(full(t.unverified) ? [`${CALLED.unverified[0]} Look each one up in the code before you build on it:\n${lines(t.unverified)}`] : []),
    ...(full(t.cases) ? [`${CASES} Each needs a test that fails without your change, or one that is there already and covers it:\n${lines(t.cases)}`] : []),
    // One that is not in order is left out, since nobody could meet what it asks.
    ...(full(t.hard) && hardProblem(t.hard) === null ? [hardWords(t.hard)] : []),
    ...(reason(t.untested) ? [`${CALLED.untested[0]} ${oneLine(t.untested)}`] : []),
  ];
};
/** A task with its lists in its brief, once each also when the brief was copied from another with lists under it, where builders, reviewers and second readers all see them. */
const withLists = (t: TaskPlan): TaskPlan => {
  const { used_by, unverified, cases, out_of_scope, untested, same_behavior, hard, ...plain } = t;
  return { ...plain, brief: newBrief(t.brief, undefined, { used_by, unverified, cases, out_of_scope, untested, same_behavior, hard }) };
};

/** The brief of a task that is changed. It keeps each list it had, unless a new one is given in its place. */
export function newBrief(old: string, brief: string | undefined, lists: Lists): string {
  const body = brief ?? withoutLists(old), kept = (body.includes(HEAD) ? body : old).split(HEAD)[1]?.split("\n\n") ?? [];
  const replaced = (Object.keys(CALLED) as (keyof Lists)[]).filter((k) => (k === "untested" ? typeof lists[k] === "string" : k === "out_of_scope" || k === "same_behavior" ? said(lists[k]) : given(lists[k]))).flatMap((k) => CALLED[k]);
  return `${withoutLists(body).trimEnd()}${under([...listed(lists), ...kept.filter((part) => !replaced.some((r) => part.startsWith(r)))])}`;
}

/** A task that a builder proposes. Only the orchestrator can say that work is meant to change nothing or draws nothing, or a builder could free its own work from having to prove itself. Nor can it say what kind of work it is, since a pull request is free too. */
export const asProposed = ({ same_behavior: _, kind: __, draws_nothing: ___, ahead: ____, never_lands: _____, pull: ______, source: _______, apart: ________, long_chain: _________, ...t }: TaskPlan): TaskPlan =>
  (typeof t.brief === "string" ? { ...t, brief: unmarked(t.brief, [SAME]) } : t);

/** Whether a brief says that this file goes away or gets another name, so that no check can run it any more. */
const takesAway = (brief: string, file: string): boolean => {
  // Names of files stand as marks, or a file called account-deletion.test.js would say so of itself.
  const name = file.split("/").at(-1)!, marked = withoutLists(brief).replace(/[\w@.+/-]*\.[cm]?[jt]sx?\b/g, (w) => (w === name || w.endsWith(`/${name}`) ? "<IT>" : "<F>"));
  return /(?<!\b(?:no|not|never|cannot|without|\w+n['’]t)\b[^.,;:\n]*)\b(?:delete|remove|rename|move)s?\s+(?:(?:the|its|old|test|tests|files?|and|<F>|[`,])\s*)*<IT>|<IT>`?\s+(?:is|gets|will be)\s+(?:deleted|removed|renamed|moved)\b/i.test(marked);
};

/** Whether tests can be asked of a task: it changes more than words and pictures, and its planner gives no reason why none can show it. */
const provable = (t: TaskPlan): boolean => t.kind !== "docs" && !reason(t.untested) && (t.files.length === 0 || t.files.some((f) => !WORDS.test(f)));

function caseless(tasks: readonly TaskPlan[]): string[] {
  return tasks.filter(provable).flatMap((t) => {
    const list: unknown = t.cases, good = Array.isArray(list) && list.length >= 2 && list.length <= 4 && list.every((c) => typeof c === "string" && c.trim() !== "" && c.length <= LONG);
    return good ? [] : [`${t.key}: cases needs two to four cases that its tests must prove, each in one plain sentence of at most ${LONG} characters: what is done or given, and what must come of it`];
  });
}

const softened = (tasks: readonly TaskPlan[]): string[] => tasks.filter(provable).flatMap((t) => { const wrong = hardProblem(t.hard); return wrong === null ? [] : [`${t.key}: ${wrong}`]; });

const scopeless = (tasks: readonly TaskPlan[]): string[] => tasks.filter((t) => !said(t.out_of_scope) || oneLine(t.out_of_scope).length > LONG)
  .map((t) => `${t.key}: out_of_scope needs one line of at most ${LONG} characters: ${OUT_OF_SCOPE}`);

const unreasoned = (tasks: readonly TaskPlan[]): string[] => tasks.filter((t) => t.same_behavior !== undefined && t.same_behavior !== null && (typeof t.same_behavior !== "string" || oneLine(t.same_behavior).length > LONG))
  .map((t) => `${t.key}: same_behavior is one line of at most ${LONG} characters: ${SAME_BEHAVIOR}`);

export class Planning {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly repo: Repo;
  private readonly project: Project;

  constructor(engine: Engine, repo: Repo) {
    this.engine = engine;
    this.store = engine.store;
    this.repo = repo;
    this.project = repo.project;
  }

  /** Whether a rule is set up here and nobody has switched it off. */
  on(rule: PlanRule): boolean {
    return ruleOn(this.project, this.store, rule);
  }

  rulesOn(): PlanRule[] {
    return PLAN_RULES.filter((r) => this.on(r));
  }

  switch(rule: string, on: boolean, by: string): void {
    if (!PLAN_RULES.includes(rule as PlanRule)) throw new Refused([`rule is one of ${PLAN_RULES.join(", ")}`]);
    if (on && !this.project.planning?.[rule as PlanRule]) throw new Refused([`${rule} is not set up in this project`]);
    this.store.tx(() => (this.store.set(`planning.off.${rule}`, on ? null : by), this.store.event("planning.switched", rule, { on, by })));
  }

  /** Holds new tasks to the rules and gives them back as they are to be kept. Refuses with all that is wrong at once. `swarm`
      is the one they join, whose other tasks may make files that these name. */
  async take(tasks: readonly TaskPlan[], by: string, swarm: string | null = null): Promise<TaskPlan[]> {
    const others = swarm === null ? [] : this.store.all("select files from tasks where swarm = ? and state != 'dropped'", swarm).flatMap((t) => JSON.parse(t.files) as string[]);
    const wrong = [...(this.on("lists") ? await this.unlisted(tasks, others) : []), ...(this.on("cases") ? caseless(tasks) : []), ...(this.on("hard") ? softened(tasks) : []), ...(this.on("scope") ? scopeless(tasks) : []), ...(this.on("bites") ? unreasoned(tasks) : []), ...(await this.untested(tasks))];
    this.refuse(wrong, by, tasks);
    return tasks.map(withLists);
  }

  /** Holds a task that is changed to the first rule, for what the change itself makes wrong. What was so before is no reason to refuse it. */
  async takeEdit(id: string, change: Partial<Pick<TaskPlan, "brief" | "files" | "checks">>, by: string): Promise<void> {
    const row = this.store.one("select title, brief, kind, files, checks from tasks where id = ?", id);
    if (!row) return;
    const as = (brief: string): Pick<TaskPlan, "brief" | "untested"> => ({ brief, untested: brief.split(CALLED.untested[0])[1]?.trim() });
    const old: TaskPlan = { key: id, title: row.title, kind: row.kind, deps: [], files: JSON.parse(row.files), checks: JSON.parse(row.checks), ...as(row.brief) };
    const now: TaskPlan = { ...old, ...change, ...as(change.brief ?? row.brief) }, wrong = await this.untested([now]);
    // Each begins with what is wrong, and has the checks as they stand, or what to do, after it.
    const what = (w: string): string => w.split(/ \(|\. Add this one: /)[0], before = wrong.length === 0 ? [] : (await this.untested([old])).map(what);
    this.refuse(wrong.filter((w) => !before.includes(what(w))), by, [now]);
  }

  /** Whoever is told the same thing a third time cannot do what is asked, or the rule is wrong. The work goes on, and it is written down. */
  private refuse(wrong: readonly string[], by: string, tasks: readonly TaskPlan[]): void {
    if (wrong.length === 0) return;
    // Every quick change has the same key, so what was said is kept with the title of the work it was said about.
    const words = wrong.map((w) => `${tasks.find((t) => w.startsWith(`${t.key}: `))?.title ?? ""} / ${w}`);
    const before = this.store.all("select data from events where type = 'planning.refused' and at >= ?", this.store.now() - WHILE).flatMap((e) => JSON.parse(e.data).problems as string[]);
    const left = wrong.filter((_, i) => before.filter((b) => b === words[i]).length < SAID);
    this.store.event(left.length > 0 ? "planning.refused" : "planning.let-through", by, { problems: words });
    if (left.length > 0) throw new Refused(left);
  }

  private async unlisted(tasks: readonly TaskPlan[], others: readonly string[]): Promise<string[]> {
    const main = new Set(await this.repo.listMain()), roots = new Set([...main].filter((f) => f.includes("/")).map((f) => f.split("/")[0]));
    const made = [...others, ...tasks.flatMap((t) => t.files)].filter((f) => f !== "**");
    return tasks.flatMap((t) => (["used_by", "unverified"] as const).flatMap((name) => {
      const list: unknown = t[name];
      if (!Array.isArray(list) || !list.every((l) => typeof l === "string")) return [`${t.key}: ${name} is missing: ${FORM[name]}`];
      const gone = name === "used_by" ? [...new Set(list.flatMap(pathsIn))].filter((p) => roots.has(p.split("/")[0]) && !main.has(p) && !made.some((m) => pathsOverlap(m, p))) : [];
      return [
        ...(list.length > MOST || list.some((l) => l.length > LONG) ? [`${t.key}: keep ${name} to the ${MOST} that matter most, each in one line of at most ${LONG} characters`] : []),
        ...gone.map((p) => `${t.key}: used_by names ${p}, which main does not have`),
      ];
    }));
  }

  /** What is wrong with the checks. A program that knows this project's tests is asked, and it runs none of them. */
  private async untested(tasks: readonly TaskPlan[]): Promise<string[]> {
    if (!this.on("tests")) return [];
    let ran: readonly Ran[];
    try {
      ran = await this.whatRuns(tasks);
      this.store.set("planning.broken", null);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.store.set("planning.broken", why.slice(0, 500));
      this.store.event("planning.not-checked", "service", { why: why.slice(0, 2000) });
      return [];
    }
    return tasks.flatMap((t) => {
      const seen = ran.find((r) => r.key === t.key), right = seen === undefined ? [] : seen.missed.flatMap((file) => { const command = testCommand(this.project, file); return command === null || t.checks.includes(command) || takesAway(t.brief, file) ? [] : [`${t.key}: no check of it runs ${file}. Add this one: ${command}${t.files.includes(file) ? `. Or, when the task takes that file away, say so in its brief: "Delete ${file}" or "Rename ${file}"` : ""}`]; });
      if (seen === undefined) return [];
      const none = !seen.tests && provable(t) ? [`${t.key}: its checks run no test (${t.checks.join("; ")}). Name the test files that show it works, new ones too, in a check. When no test can show it, say why in untested`] : [];
      return [...none, ...right];
    });
  }

  private async whatRuns(tasks: readonly TaskPlan[]): Promise<readonly Ran[]> {
    // The orchestrator's copy of main is as new as its turn, so none has to be made for this.
    const copy = this.repo.tree("orchestrator"), cwd = existsSync(join(copy, ".git")) ? copy : await this.repo.at("planning", await this.repo.upstreamNow());
    const [program, ...args] = commandWords(this.project.planning!.tests!);
    const input = JSON.stringify({ tasks: tasks.map((t) => ({ key: t.key, checks: t.checks.map(commandWords), files: t.files })) });
    const { code, out, stdout, stopped } = await run(...guarded(program, args, cwd), { cwd, input, env: cleanEnv(), signal: AbortSignal.timeout(LATE), about: { what: "Checking the tests of a plan", ref: "planning" } });
    if (stopped || code !== 0) throw new Error(stopped ? "it took too long" : `it ended with ${code}: ${out.slice(-1500)}`);
    const said = JSON.parse(stdout).tasks;
    if (!Array.isArray(said) || !said.every((t) => typeof t?.tests === "boolean" && Array.isArray(t.missed))) throw new Error("its answer did not fit the form");
    return said;
  }

  /** Writes down which rules a new task was held to, so that its build can be set beside those from before. `by` is the builder that proposed it, if one did. */
  made(tasks: readonly string[], by?: string): void {
    const rules = this.rulesOn();
    if (rules.length > 0) tasks.forEach((t) => this.store.event("planning.made", t, { rules, weight: this.weight(t), ...(by === undefined ? {} : { by }) }));
  }

  /** Why a plan is large or risky, or null. Code decides it, by how many files it may change, whether one of them is guarded, and
      how many tasks wait on it. */
  weight(task: string): string | null {
    const reader = this.project.planning?.reader, row = this.store.one("select swarm, key, files, brief from tasks where id = ?", task);
    if (!reader || !row) return null;
    const planned: string[] = JSON.parse(row.files), files = planned.includes("**") ? [...new Set(pathsIn(withoutLists(row.brief)))] : planned;
    const risky = files.find((f) => this.engine.rules.oneWay.paths.some((p) => pathsOverlap(p, f)));
    if (risky !== undefined) return `it may change ${risky}, which is guarded`;
    if (files.length >= reader.files) return `it may change ${files.length} files`;
    const deps = this.store.all("select d.task, d.needs from deps d join tasks t on t.id = d.task where t.swarm = ?", row.swarm);
    const keys = this.store.all("select id from tasks where swarm = ?", row.swarm).map((t) => ({ key: t.id as string, deps: deps.filter((d) => d.task === t.id).map((d) => d.needs as string) }));
    const waits = unlocks(keys).get(task) ?? 0;
    return waits >= reader.waiting ? `${waits} tasks wait on it` : null;
  }

  /** What nobody would see otherwise: the program that knows the tests does not work, so plans go unchecked. */
  attention(): readonly Readonly<{ ref: string; what: string; action: string }>[] {
    const why = this.on("tests") ? this.store.setting("planning.broken") : null;
    return why === null ? [] : [{ ref: "planning", what: `The checks of new plans are not looked at, because the program that does it failed: ${why}`, action: "suggest_improvement with this" }];
  }

  /** Builds before and after the rules, side by side, and the large or risky ones by whether a second agent read their plan. */
  figures(days: number): object {
    const { store } = this, from = store.now() - days * 86_400_000;
    const done = store.all(`select t.id, (select data from events where type = 'planning.made' and ref = t.id) made, exists (select 1 from events where type = 'planning.read' and ref = t.id) read,
      (select sum(ended - began) from effects where kind = 'turn' and substr(ref, 1, length(t.id) + 1) = t.id || '#' and ended is not null) ms,
      exists (select 1 from events where type = 'review.ended' and ref >= t.id || '#' and ref < t.id || '$' and (json_extract(data, '$.send') is not null or json_extract(data, '$.stuck') is not null)) back
      from tasks t where t.state = 'done' and exists (select 1 from events where type = 'task.done' and ref = t.id and at >= ?)`, from);
    const sum = (rows: readonly Row[]): object => ({ builds: rows.length, sent_back: rows.filter((r) => r.back === 1).length, middle_build_minutes: Math.round(at(rows.map((r) => r.ms ?? 0), 0.5) / 6000) / 10 });
    const after = done.filter((d) => d.made !== null), heavy = after.filter((d) => JSON.parse(d.made).weight !== null), count = (type: string): number => store.one("select count(*) n from events where type = ? and at >= ?", type, from)!.n;
    return { days, before_the_rules: sum(done.filter((d) => d.made === null)), with_the_rules: sum(after), large_or_risky_read: sum(heavy.filter((d) => d.read === 1)), large_or_risky_not_read: sum(heavy.filter((d) => d.read === 0)),
      plans_sent_back_to_the_planner: count("planning.refused"), let_through: count("planning.let-through"), not_checked: count("planning.not-checked"), read_by_a_second_agent: count("planning.read"), failures_not_sent_back_as_they_were_there_before: count("check.known") };
  }
}
