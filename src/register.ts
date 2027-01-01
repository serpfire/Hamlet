// The parts of Hamlet that hold work to something: the rules for plans and the reviewers. For each what it prevents, what it cost and
// what it caught, by what it wrote in the log, and what the last test that left it out showed. Nothing is measured for this.
import type { PartEnd, PartTests } from "./part-test.ts";
import { nameOf, unsplit } from "./part-test.ts";
import { PLAN_RULES, ruleOn, type PlanRule } from "./planning.ts";
import type { Project } from "./project.ts";
import { BY_TYPE, type Reader, type Store } from "./store.ts";

const DAY = 86_400_000;
type About = Readonly<{ name: string; where: string; prevents: string }>;
/** Every planning rule in plain words (planning.ts). */
const RULES: Readonly<Record<PlanRule, About>> = {
  tests: { name: "Checks that run the tests", where: "When a plan is taken in", prevents: "A task whose checks run none of its tests, so that nothing shows it works." },
  lists: { name: "What else uses a part", where: "When a plan is taken in", prevents: "A change that breaks something its planner never looked at, or that is built on a guess." },
  cases: { name: "Cases the tests must prove", where: "When a plan is taken in, and in the review", prevents: "Tests that only try the usual case." },
  scope: { name: "What is out of scope", where: "When a plan is taken in, and in the review", prevents: "Work that nobody asked for." },
  reader: { name: "A second reader of plans", where: "While a large or risky plan waits its turn", prevents: "A plan its builder has to guess at, or that is not as the code is." },
  gaps: { name: "Counting questions to the planner", where: "In the regular look back", prevents: "Plans that keep leaving the same thing out." },
  hard: { name: "Hard cases tried before review", where: "In the brief of a build, before its checks, and in the review", prevents: "Bugs that only show when a step fails halfway, at a large size, or with several of a kind." },
  base: { name: "Failures that were there before", where: "When a check of a build is red", prevents: "Sending a builder back for a test that fails without its change too." },
  bites: { name: "New tests fail without the change", where: "After the checks of a build", prevents: "Tests that would not notice if the change were gone." },
  near: { name: "Nearby tests before the review", where: "After the checks of a build", prevents: "A change that breaks a test its checks do not name, and then holds up a whole batch." },
  missed: { name: "Learning from missed bugs", where: "When a bug that got past is repaired", prevents: "The same kind of bug getting past again, since each one leaves a test and the question that leads to it." },
  seen: { name: "What people would see is serious", where: "In the review", prevents: "A small-looking finding that lands, and that people then see go wrong." },
  before: { name: "Proofs on the code from before", where: "In the review", prevents: "Guesses about whether a change made the difference. Caught counts the findings whose proof passed on the code from before." },
};

/** The entries of a part in the log: those where it acted, and which of them show that it caught something. */
type Entries = Readonly<{ acts: string; caught: string; args?: readonly string[] }>;
const verdict = "json_extract(data, '$.verdict')";
const ENTRIES: Readonly<Partial<Record<PlanRule, Entries>>> = {
  reader: { acts: "type = 'planning.read'", caught: "json_array_length(data, '$.problems') > 0" },
  hard: { acts: "type in ('hard.tried', 'hard.missing')", caught: "type = 'hard.missing'" },
  base: { acts: "type = 'check.known'", caught: "1" },
  bites: { acts: `type = 'bites.ended' and ${verdict} != 'exempt'`, caught: `${verdict} = 'back'` },
  near: { acts: "type = 'near.ended'", caught: `${verdict} = 'back'` },
  missed: { acts: "type = 'missed.ended'", caught: `${verdict} = 'proven'` },
  seen: { acts: "type = 'finding.weighed'", caught: "1" },
  before: { acts: "type in ('proof.before', 'finding.raised') and (type = 'proof.before' or json_extract(data, '$.before') = 'passes')", caught: "type = 'finding.raised'" },
};
/** The rules that send a plan back write no entry of their own, so they are known by their words (planning.ts). */
const SAID: Readonly<Partial<Record<PlanRule, string>>> = { tests: "*: no check of it runs *|*: its checks run no test *", lists: "*: used_by *|*: unverified *|*: keep used_by *|*: keep unverified *", cases: "*: cases needs *", scope: "*: out_of_scope needs *" };

export type Spent = Readonly<{ times: number; cost: Readonly<{ tokens: number; minutes: number }> | null; /** Null when the log cannot show it. */ catches: number | null; lastCatch: number | null }>;
/** What a part did by the log: since a time or after an event, and for some tasks alone when they are given. */
export function spent(store: Reader, part: string, { from = 0, after = 0, tasks }: Readonly<{ from?: number; after?: number; tasks?: readonly string[] }>): Spent {
  const said = SAID[part as PlanRule]?.split("|");
  if (said) {
    const got = store.one(`select count(*) n, max(e.at) last from events e, json_each(e.data, '$.problems') p where e.${BY_TYPE} and e.type = 'planning.refused' and e.at >= ? and e.seq > ? and (${said.map(() => "p.value glob ?").join(" or ")})`, from, after, ...said)!;
    return { times: got.n, cost: null, catches: got.n, lastCatch: got.last };
  }
  const how: Entries | undefined = part.startsWith("reviewer:") ? { acts: "type in ('worker.review', 'finding.raised') and json_extract(data, '$.reviewer') = ?", caught: "type = 'finding.raised' and json_extract(data, '$.state') in ('proven', 'unproven')", args: [part.slice("reviewer:".length)] } : ENTRIES[part as PlanRule];
  if (how === undefined) return { times: 0, cost: null, catches: null, lastCatch: null };
  const got = store.one(`select coalesce(sum(type != 'finding.raised'), 0) times, sum(json_extract(data, '$.tokens')) tokens, sum(json_extract(data, '$.ms')) ms, coalesce(sum(${how.caught}), 0) catches, max(case when ${how.caught} then at end) last
    from events where ${BY_TYPE} and ${how.acts} and at >= ? and seq > ?${tasks === undefined ? "" : " and substr(ref, 1, instr(ref || '#', '#') - 1) in (select value from json_each(?))"}`, ...(how.args ?? []), from, after, ...(tasks === undefined ? [] : [JSON.stringify(tasks)]))!;
  return { times: got.times, cost: got.tokens === null && got.ms === null ? null : { tokens: got.tokens ?? 0, minutes: (got.ms ?? 0) / 60_000 }, catches: got.catches, lastCatch: got.last };
}

/** What the last test that ended worse without a part showed: the builders' model then, when the log names it, and what went up. */
export type Proven = Readonly<{ model: string | null; worse: readonly string[] }>;
export type RegisterRow = About & Spent & Readonly<{ key: string; on: boolean; /** Why no split of tasks can test it, or null. */ unsplit: string | null; lastTest: PartEnd | null; proven: Proven | null }>;

/** One row for each rule and each reviewer, with what it did over so many days. */
export function register(store: Store, project: Pick<Project, "planning" | "reviewers">, tests: Pick<PartTests, "results">, days: number): RegisterRow[] {
  const from = store.now() - days * DAY, last = new Map(tests.results().map((r) => [r.part, r]));
  const row = (key: string, about: About, on: boolean): RegisterRow => ({ key, ...about, on, unsplit: unsplit(store, project, key), ...spent(store, key, { from }), lastTest: last.get(key) ?? null, proven: provenBy(store, key) });
  return [
    ...PLAN_RULES.map((rule) => row(rule, RULES[rule], ruleOn(project, store, rule))),
    ...project.reviewers.map((r) => row(`reviewer:${r.name}`, { name: `The reviewer ${r.name}`, where: r.pictures ? "In the review, by the pictures of a screen" : "In the review", prevents: r.focus }, store.setting(`part.off.reviewer:${r.name}`) === null)),
  ];
}

/** Bugs that got past review show days after a test has ended, and then it ended worse too (part-test.ts). */
function provenBy(store: Reader, part: string): Proven | null {
  for (const e of store.all("select data, (select json_extract(w.data, '$.state') from events w where w.ref = e.ref and w.type = 'part.watched' and json_extract(w.data, '$.test') = json_extract(e.data, '$.test')) bugs from events e where ref = ? and type = 'part.ended' order by seq desc", part)) {
    const end = JSON.parse(e.data) as PartEnd, worse = [...end.guards.filter((g) => g.state === "worse").map((g) => nameOf(g.measure)), ...(e.bugs === "worse" ? ["bugs that got past review"] : [])];
    if (worse.length > 0) return { model: end.model, worse };
  }
  return null;
}
