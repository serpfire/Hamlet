// The bank's readings: the reviewers read a past change again, in a room that knows nothing of what came later, and code says whether they
// found its bug, or sent back a clean one. Each reading is one line in a file, so a run that was stopped goes on where it was.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { openRecords } from "../audit/facts.ts";
import { Bench } from "../bench.ts";
import { Checks } from "../checks.ts";
import { Engine } from "../engine.ts";
import { examFolder, hiddenFree, hiddenOnce, holdRooms, isHidden, room, sealed, shutLater, signedInApart, type Exam, type Panel, type PanelSide, type PanelsCompared, type Trial } from "../exam.ts";
import { cleanEnv, ROOMS } from "../exec.ts";
import { modelWorkers, Spent, printOf, type Meter } from "../model-use.ts";
import { paired } from "../paired.ts";
import type { Worker } from "../ports.ts";
import type { Project } from "../project.ts";
import { Repo } from "../repo.ts";
import { castOf, joins, type Proof, Reviews } from "../review.ts";
import { BY_TYPE, Store } from "../store.ts";
import { commits, inUse, type Case } from "./cases.ts";
import { asSwitched, isOff, printFor, projectFor, sound, still, type Told } from "./panel.ts";
import { proofTool, type ProofTool } from "./proof-tool.ts";

type Finding = Awaited<ReturnType<Reviews["first"]>>[number];
/** One reading. `hit`: a proof passes after the repair, a finding that no proof can settle stands at the bug's place or,
   where there is no bug, the change was sent back. What counts as found is settled when it is counted (`caught`). One with an
   `error` broke off, and counts for nothing. */
export type Round = Readonly<{ panel: string; case: string; n: number; at: number; minutes: number; tokens: number; ran: readonly string[]; hit: boolean; /** In minutes, with its room made and its proofs tried. There since 2027-01-01. */ took?: number; findings: readonly Readonly<{ reviewer: string; shadow: boolean; state: string; file: string; line: number; problem: string; seen?: string | null; proof?: Proof | null }>[]; error?: string }>;
type Job = Readonly<{ project: Told; panel: string; case: Case; n: number }>;
export type Reading = Omit<Round, "panel" | "case" | "n" | "at">;
/** What a test puts in place of the models, of the rooms, or of a whole reading. */
export type How = Readonly<{ workers: (meter: Meter, toolsUrl: ProofTool["url"]) => Readonly<Record<string, Worker>>; rooms: string; read: (job: Job, at: string, workers: Readonly<Record<string, Worker>>, signal: AbortSignal, tool: ProofTool) => Promise<Reading> }>;

/** How far from the bug's own lines a finding may point and still mean it. */
const NEAR = 10;
/** When so many new cases one after another could not be read, it is not the cases: the sign-in is gone, or the machine is. The rest of the yes is kept for later. */
const BROKEN = 3;
/** From so many readings on, the next are guessed by these. */
const ENOUGH = 6;
/** Two changes are read at once, each in a room of its own. */
const LANES = [1, 2];
export const roundsFile = (name: string): string => join(examFolder(name, "bank"), "rounds.jsonl");
const written = (name: string): string => (existsSync(roundsFile(name)) ? readFileSync(roundsFile(name), "utf8") : "");
/** A line that was cut off, as when the machine loses power, is passed over: that reading is then made again. */
const readRounds = (name: string): Round[] => written(name).split("\n").flatMap((l) => { try { return [JSON.parse(l) as Round]; } catch { return []; } });
/** Whether a finding would have sent the work back: review.ts keeps it, and asks for these. */
const sends = (f: Finding): boolean => !f.shadow && (f.state === "proven" || f.state === "unproven");

/** One change, read by every reviewer whose it is, told and equipped as in a real first review. `at` is an empty room. Whoever reads is told nothing of what the case is, by no name either. */
export async function read({ project, case: c }: Job, at: string, workers: Readonly<Record<string, Worker>>, signal: AbortSignal, tool?: ProofTool): Promise<Reading> {
  const here = { ...project, repo: join(at, "repo"), work: join(at, "work"), follow: [], decided: [], answers: null }, id = `read-${randomUUID()}`, origin = join(at, "origin.git");
  await sealed(commits(project.name), origin, { [project.main]: c.base, change: c.change });
  const repo = new Repo(here), store = new Store(":memory:", Date.now), engine = new Engine(store, project.rules), checks = new Checks(store, repo), over = new AbortController(), ends = AbortSignal.any([signal, over.signal]);
  for (const key of project.off ?? []) store.set(key, "off");
  try {
    await repo.git(at, "clone", "--quiet", "--no-checkout", "--origin", project.remote, `file://${origin}`, here.repo);
    const files = await repo.diff(c.base, c.change), cwd = await repo.at("change", c.change), setup = await new Bench(repo).setUp(cwd, ends);
    if (setup !== null) throw new Error(setup);
    const from = Date.now();
    let why: unknown;
    // Each reader has a review of its own, so that this waits for all of them: the room is emptied next, or holds the repair. What the plan asks of one
    // of them alone, such as a test for each of its cases, is asked of the same one as in a real review (Reviews.first).
    const cast = castOf(project.reviewers.filter((r) => !r.pictures && joins(r, files, project.rules.oneWay.paths)), isOff(project)), one = cast.find((r) => !r.shadow);
    const each = await Promise.all(cast.map(async (r): Promise<Finding[]> => {
      const mine = new Reviews(engine, new Repo({ ...here, reviewers: [r] }), checks, workers, () => () => {}), call = `${id}:${r.name}`;
      const leave = tool?.serve(call, (proof, late) => mine.tryProof(call, proof, AbortSignal.any([late, ends]), c.change));
      try {
        // Each at the effort of its version, also a small change, or two versions would read those alike.
        return [...await mine.first(id, c.change, c.about, files, false, cwd, ends, [], r === one ? c.plan : "")];
      } catch (error) {
        why ??= error, over.abort(error);
        return [];
      } finally {
        leave?.();
      }
    }));
    signal.throwIfAborted();
    if (why !== undefined) throw why;
    const minutes = (Date.now() - from) / 60_000, findings = each.flat().map((f) => ({ ...f, file: relative(cwd, resolve(cwd, f.file)) })), said = store.all("select data from events where type = 'worker.review'").map((e) => JSON.parse(e.data)), counts = findings.filter(sends);
    let hit = c.mend === null && counts.length > 0;
    if (c.mend !== null && counts.length > 0) {
      await repo.git(here.repo, "fetch", "--quiet", "--no-tags", `file://${commits(project.name)}`, c.mend);
      const reviews = new Reviews(engine, repo, checks, workers, () => () => {});
      for (const [i, f] of counts.entries()) {
        // Where the repair cannot run the proof, the place it names is all there is to go by.
        const then = f.state !== "proven" ? "none" : await reviews.prove(c.mend, `mend-${i}`, f.proof, signal, true).then((p) => p.state, () => "none");
        signal.throwIfAborted();
        if ((hit = then === "refuted" || (then === "none" && near(f, c)))) break;
      }
    }
    return { minutes, tokens: said.reduce((n, s) => n + s.tokens, 0), ran: [...new Set(said.map((s) => s.setup.model as string))], hit, findings: findings.map(({ reviewer, shadow, state, file, line, problem, seen = null, proof }) => ({ reviewer, shadow, state, file, line, problem, seen, proof })) };
  } finally {
    over.abort();
    store.close();
  }
}

const near = (f: Pick<Finding, "file" | "line">, c: Case): boolean => c.lines.some((l) => l.file === f.file && f.line >= l.from - NEAR && f.line <= l.to + NEAR);

/** Whether the bug was found. At the bug's own place such a finding counts, as one without a proof does. */
const caught = (r: Round, c: Case): boolean => r.hit || (c.mend !== null && r.findings.some((f) => !f.shadow && f.state === "proven" && near(f, c)));

/** The cases of a trial: the bugs first, then the clean ones, each in the order they were kept. */
export function chosen(name: string, { hidden, cases: most }: Pick<Trial<Panel>, "hidden" | "cases">): Case[] {
  const all = inUse(name).filter((c) => isHidden(name, c.task) === hidden);
  // Read without it they would show how reviewers do who are told less than the real ones.
  if (all.some((c) => c.plan === undefined)) throw new Error("some cases do not say yet what their tasks asked for, as a reviewer is told. Add that, without a model, with: pick");
  return [...all.filter((c) => c.mend !== null), ...all.filter((c) => c.mend === null)].slice(0, most);
}

/** The numbers of the readings that a trial goes by. */
const turns = ({ times, after = 0 }: Pick<Trial<Panel>, "times" | "after">): number[] => Array.from({ length: times }, (_, i) => after + i + 1);
/** Each reading begins by emptying its room, so no other run may read meanwhile. */
const alone = async (does: () => Promise<void>): Promise<void> => {
  const leave = holdRooms(...LANES);
  try { await does(); } finally { leave(); }
};
/** Agents run tests by themselves, several at once, so each run gets few workers, as in Hamlet itself. */
const real = (project: Project) => (meter: Meter, toolsUrl: ProofTool["url"]): Readonly<Record<string, Worker>> => {
  const { widthEnv, testWidth } = project.room;
  return modelWorkers(meter, { toolsUrl, reviewTools: true, env: () => cleanEnv(widthEnv ? { [widthEnv]: String(Math.ceil(testWidth / 2)) } : {}) });
};

export function exam(project: Project, how: Partial<How> = {}): Exam<Panel, PanelsCompared> & Readonly<{ /** The readings that a trial still needs. */ left: (trial: Trial<Panel>) => number; /** Whether it may ask the hidden cases, if it does. */ free: (trial: Trial<Panel>) => boolean; /** Whether its two versions are the same reviewers under two names. */ same: (trial: Trial<Panel>) => boolean; /** What `compared` goes by now: a short name for these reviewers, these cases and those of them that were read, and when the last of it was read. */ basis: (trial: Trial<Panel>) => Readonly<{ by: string; last: number }> }> {
  const { name } = project, { workers: made = real(project), rooms = ROOMS, read: one = read } = how;
  const keyOf = (panel: string, id: string, n: number): string => `${panel} ${id} ${n}`, rounds = (broke = false): Map<string, Round> => new Map(readRounds(name).filter((r) => (r.error !== undefined) === broke).map((r) => [keyOf(r.panel, r.case, r.n), r]));
  const note = (r: Round): void => appendFileSync(roundsFile(name), `${/[^\n]$/.test(written(name)) ? "\n" : ""}${JSON.stringify(r)}\n`, { mode: 0o600 });
  // What each version is told is settled when a run begins, and what is counted afterwards is about the same.
  let settled = new Map<string, Told>();
  /** Hamlet's own log, where there is one. */
  const inLog = <T>(does: (log: ReturnType<typeof openRecords>) => T): T | null => {
    const db = join(project.work, "harness.db");
    if (!existsSync(db)) return null;
    const log = openRecords(db, Date.now());
    try { return does(log); } finally { log.close(); }
  };
  const today = (p: Panel): Told => { const all = projectFor(project, p); return inLog((log) => asSwitched(all, log)) ?? all; };
  const told = (p: Panel): Told => settled.get(JSON.stringify(p)) ?? today(p), sidesOf = (trial: Trial<Panel>) => [printFor(told(trial.was)), printFor(told(trial.now))] as const;
  /** Readings that are left out count as asked, or those after them would be a second try. */
  const much = ({ cases, times, after = 0 }: Trial<Panel>) => ({ cases, times: after + times });
  /** What is not read yet, one case after another and the two versions by turns, so that both meet the same hours and a run cut short has whole
      cases. What broke off before comes last, so that it never keeps a run from getting further. */
  const missing = (trial: Trial<Panel>): Job[] => {
    const had = rounds(), broke = rounds(true), both = new Map([trial.was, trial.now].map(told).map((p) => [printFor(p), p]));
    return chosen(name, trial).flatMap((c) => turns(trial).flatMap((n) => [...both].map(([panel, p]): Job => ({ project: p, panel, case: c, n })))).map((j) => ({ ...j, key: keyOf(j.panel, j.case.id, j.n) })).filter((j) => !had.has(j.key)).sort((a, b) => Number(broke.has(a.key)) - Number(broke.has(b.key)));
  };

  /** The cases that both versions have read as often as asked. */
  const counted = (trial: Trial<Panel>) => {
    const had = rounds(), sides = sidesOf(trial), all = chosen(name, trial), of = (panel: string, c: Case): Round[] => turns(trial).map((n) => had.get(keyOf(panel, c.id, n))).filter((r) => r !== undefined);
    return { of, sides, all, both: all.filter((c) => sides.every((p) => of(p, c).length === trial.times)) };
  };

  return {
    left: (trial) => missing(trial).length,

    free: (trial) => !trial.hidden || hiddenFree(name, "bank", sidesOf(trial), much(trial)),

    guess: (trial) => {
      const jobs = missing(trial), calls = jobs.reduce((sum, { project: p, case: c }) => sum + castOf(p.reviewers.filter((r) => c.reviewers.includes(r.name)), isOff(p)).length, 0);
      // Today's reviewers say it best, once they have read enough here: one who can try a proof takes longer than those in the log did.
      const now = today({ name: "now" }), print = printFor(now), had = [...rounds().values()].filter((r) => r.panel === print), each = (of: (r: Round) => number): number => (jobs.length * had.reduce((n, r) => n + of(r), 0)) / had.length;
      if (had.length >= ENOUGH) return { calls, tokens: Math.round(each((r) => r.tokens)), hours: each((r) => r.took ?? r.minutes) / LANES.length / 60, from: `the average of its last ${had.length} readings` };
      return inLog((log) => {
        // A second look at the same change is a short one, and the bank has none.
        const { n, tokens, ms } = log.one(`select count(*) n, avg(json_extract(data, '$.tokens')) tokens, avg(json_extract(data, '$.ms')) ms from events where ${BY_TYPE} and type = 'worker.review' and json_extract(data, '$.again') = 0`)!;
        return n === 0 ? null : { calls, tokens: Math.round(calls * tokens), hours: (calls * ms) / LANES.length / 3_600_000, from: `the average of ${n} first readings in Hamlet's log, two changes at once and their reviewers counted one after another` };
      });
    },

    run: (trial, meter, signal) => alone(async () => {
      settled = new Map([trial.was, trial.now].map((p) => [JSON.stringify(p), sound(still(today(p)))]));
      if (trial.hidden) signedInApart(), hiddenOnce(name, "bank", sidesOf(trial), much(trial));
      shutLater(project);
      // What broke off before tells nothing about the machine now, and may be all that is left.
      const earlier = new Set(rounds(true).keys()), jobs = missing(trial), tool = await proofTool(), workers = made(meter, tool.url), broke = new Set<string>();
      let stop: unknown;
      const lane = async (n: number): Promise<void> => {
        for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
          for (let tries = 1; tries <= 2 && stop === undefined; tries += 1) {
            const { panel, case: { id }, n: time } = job, key = { panel, case: id, n: time };
            const from = Date.now(), got = await one(job, room(n, rooms), workers, signal, tool).catch((error: unknown) => {
              // What was read of it is lost, but it is no fault of the reviewers.
              if (signal.aborted || error instanceof Spent) stop ??= signal.aborted ? signal.reason : error;
              else note({ ...key, at: Date.now(), minutes: 0, tokens: 0, ran: [], hit: false, findings: [], error: error instanceof Error ? error.message : String(error) }), earlier.has(keyOf(panel, id, time)) || broke.add(id);
              return null;
            });
            if (got !== null) { note({ ...key, at: Date.now(), ...got, took: (Date.now() - from) / 60_000 }), broke.clear(); break; }
            if (broke.size >= BROKEN) stop ??= new Spent(`${BROKEN} cases one after another could not be read, and why stands in ${roundsFile(name)}`);
          }
          if (stop !== undefined) return;
        }
      };
      // One that is still at work when the other stops may end what it has begun: it is paid for.
      await Promise.all(LANES.map((n) => lane(n).catch((error) => void (stop ??= error))));
      await tool.close();
      LANES.forEach((n) => room(n, rooms));
      if (stop !== undefined) throw stop;
    }),

    same: (trial) => { const [was, now] = sidesOf(trial); return was === now && JSON.stringify(trial.was) !== JSON.stringify(trial.now); },

    basis: (trial) => { const { of, sides, all, both } = counted(trial); return { by: printOf([sides, ...[all, both].map((some) => some.map((c) => c.id))]), last: Math.max(...sides.flatMap((p) => both.flatMap((c) => of(p, c))).map((r) => r.at)) }; },

    compared: (trial) => {
      const { of, sides, all, both } = counted(trial), bugs = both.filter((c) => c.mend !== null), clean = both.filter((c) => c.mend === null);
      if (both.length === 0) return null;
      const hits = (p: string, some: readonly Case[]): number => some.flatMap((c) => of(p, c).filter((r) => caught(r, c))).length;
      const side = (p: string): PanelSide => {
        const mine = both.flatMap((c) => of(p, c));
        // A bug that nobody saw and one that was called minor need different reviewers. The place is all there is to tell by, so it can have been about something else there.
        const named = bugs.flatMap((c) => of(p, c).filter((r) => !caught(r, c)).map((r) => r.findings.filter((f) => !f.shadow && near(f, c)).map((f) => f.state))), slight = named.filter((states) => states.includes("minor")).length;
        return { bugs: bugs.length * trial.times, found: hits(p, bugs), narrow: bugs.flatMap((c) => of(p, c).filter((r) => !r.hit && caught(r, c))).length, slight, unshown: named.filter((states) => states.includes("false") && !states.includes("minor")).length, clean: clean.length * trial.times, alarms: hits(p, clean), tokens: mine.reduce((n, r) => n + r.tokens, 0), minutes: mine.reduce((n, r) => n + r.minutes, 0), ran: [...new Set(mine.flatMap((r) => r.ran))].sort() };
      };
      const share = (some: readonly Case[], missed: boolean) => sides.map((p) => some.map((c) => { const got = hits(p, [c]) / trial.times; return missed ? 1 - got : got; }));
      const [was, now] = sides.map(side), [missedWas, missedNow] = share(bugs, true), [alarmWas, alarmNow] = share(clean, false);
      return { was, now, missed: paired(missedWas, missedNow), alarms: paired(alarmWas, alarmNow), left: all.length - both.length };
    },
  };
}
