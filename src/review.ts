// Review: which reviewers read a change, what their findings are worth, and what happens to each. A finding is worth
// its proof: code runs it, and only code decides what blocks. A serious finding is fixed or answered, never dropped.
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { blocks } from "./blocks.ts";
import { instructions } from "./agents.ts";
import { addFiles } from "./bench.ts";
import { tail, type Checks } from "./checks.ts";
import { Clock } from "./clock.ts";
import type { Engine, ReviewResult } from "./engine.ts";
import { pathsOverlap } from "./plan.ts";
import { SAME } from "./marks.ts";
import { ofTests } from "./bites.ts";
import { beforeChange, type Before, type Failed, PASSED, toldBefore } from "./proof-before.ts";
import { asked, TRIED_RULE } from "./hard.ts";
import { leftOut } from "./part-test.ts";
import { briefFor, CASES, ruleOn, SCOPE } from "./planning.ts";
import { keepSession, sessionOf } from "./plans.ts";
import { HOW_TO_SEARCH, setupOf, STEERED, steered, type Limit, type Worker, type WorkerCall, type WorkerReply } from "./ports.ts";
import { commandsFor, idle } from "./proofs.ts";
import { checkProblem, type Project, type Reviewer } from "./project.ts";
import { purposeOf, settled, type Purpose } from "./purpose.ts";
import type { FileDiff, Repo } from "./repo.ts";
import type { Row, Store } from "./store.ts";
import { PAGE_TOO } from "./owners-words.ts";

export type Proof = Readonly<{ files: readonly Readonly<{ path: string; text: string }>[]; command: string }>;
export type Raised = Readonly<{ severity: "serious" | "minor"; file: string; line: number; problem: string; harm: string; proof: Proof | null; /** The problem in one line for the owner, who does not read code. */ short?: string; /** What someone who uses the app would see go wrong, or null when nobody would. */ seen?: string | null }>;
type Settled = Readonly<{ id: number; settled: boolean; why: string }>;
/** What a second reader says: whether it is so, and why. */
export type Verdict = Readonly<{ ok: boolean; why: string }>;
export type Shown = Readonly<{ state: "shown" | "refuted" | "none"; why: string; out: string; /** The commands that failed, when it is shown. */ failed?: readonly Failed[] }>;
/** A finding as it is kept: who raised it, whether its proof stood, and what that proof did on the code from before the change. */
type Filed = Readonly<Raised & { reviewer: string; shadow: boolean; state: string; before: Before | null }>;
type Job = Readonly<{ key: string; task: string; attempt: string }>;

const MOST_TRIES = 6;
/** Files of others that a second look is told by name. */
const NAMED = 100;
const text = { type: "string" };
const object = (properties: object) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const RAISED = { type: "array", items: object({
  severity: { type: "string", enum: ["serious", "minor"] }, file: text, line: { type: "integer" }, short: text, seen: { anyOf: [{ type: "null" }, text] }, problem: text, harm: text,
  proof: { anyOf: [{ type: "null" }, object({ files: { type: "array", items: object({ path: text, text }) }, command: text })] },
}) };
/** One format for both looks: another one is another set of tools to the provider, which then reads and bills the whole conversation again. */
const REPLY = object({ settled: { type: "array", description: "For a second look only, one entry for each finding you raised before. Empty on a first look.", items: object({ id: { type: "integer" }, settled: { type: "boolean" }, why: text }) }, findings: RAISED });

/** Asked of every reviewer: the line a task's timeline shows. */
const SHORT = "- short: the problem in one plain line of at most 14 words, for a person who does not read code: what goes wrong for whoever uses it. No file, function or variable names.";

/** Asked of every reviewer of code, whatever it calls the finding. What is seen is asked by itself, and code draws the line
   (weighed). */
const SEEN = "- seen: what a person who uses the app would see go wrong because of this change, in one sentence: who, doing what, sees what. Only one of these counts: they are shown something false, such as a wrong, missing or outdated figure, date, name or message; something they did is lost, undone or done twice; they cannot finish what they came to do; they get an error or an empty screen where there should be none; or a page they wait for gets slower. It counts also when it is rare in time or in number: some hours, some people, the largest accounts. Use null for all else: what was so before this change and is not what it is for; what only could be nicer or clearer, such as a missing confirmation, where the focus goes, spacing or wording that is true; what needs two separate things to go wrong at the same moment; what needs a later change, a caller that is not there, or data nobody has; a second copy, style, a comment, a missing test; and what only a developer or an operator meets. When you are not sure that it happens, use null.";

/** Files whose defects nobody sees in the app: tests, documents, and the project's own tools. */
const BEHIND = /\.(?:md|txt)$|^(?:\.claude|\.github|docs|e2e|plans)\//;
/** A finding with the weight it is given. One that somebody would see go wrong is serious, whatever its reviewer called it. No other
    finding is made heavier, and none lighter, so the rest of the small ones land as before. */
export const weighed = <F extends Raised>(f: F): F => (f.severity === "minor" && visible(f) ? { ...f, severity: "serious" } : f);
/** Whether somebody who uses the app would see it, by its reviewer's own words. */
export const visible = (f: Raised): boolean => (f.seen ?? "").trim() !== "" && !BEHIND.test(f.file) && !ofTests(f.file);

const VERDICT = object({ ok: { type: "boolean" }, why: text });

const NOT_RUN = { state: "none", before: null } as const;

const isRaised = (f: any): boolean =>
  (f?.severity === "serious" || f?.severity === "minor") && [f.file, f.problem, f.harm].every((v) => typeof v === "string") && (f.seen === undefined || f.seen === null || typeof f.seen === "string") && Number.isInteger(f.line) &&
  (f.proof === null || (typeof f.proof?.command === "string" && Array.isArray(f.proof.files) && f.proof.files.every((p: any) => typeof p?.path === "string" && typeof p.text === "string")));

function read(name: string, reply: WorkerReply): any {
  if (!reply.ok) throw new Error(`${name}: ${reply.text}`);
  return JSON.parse(reply.text);
}

function parse(name: string, reply: WorkerReply): any {
  const value = read(name, reply);
  if (!Array.isArray(value.findings) || !value.findings.every(isRaised)) throw new Error(`${name}: its reply did not fit the format`);
  return value;
}

/** Who of these reads, where one of them may be left out, but never the last whose word counts on the code, or the change would land unread. */
export const castOf = (all: readonly Reviewer[], out: (r: Reviewer) => boolean): readonly Reviewer[] =>
  all.reduce((left, r) => (left.some((o) => o !== r && !o.pictures && !o.shadow) && out(r) ? left.filter((o) => o !== r) : left), all);

/** Whether a reviewer reads this change: by the paths it touches, by a line it adds or removes, or since it stands guard over a
    path that is `guarded`. Code decides, never a model. */
export function joins(reviewer: Reviewer, files: readonly FileDiff[], guarded: readonly string[] = []): boolean {
  if (reviewer.guards && files.some((f) => guarded.some((p) => pathsOverlap(p, f.path)))) return true;
  if (reviewer.paths.some((p) => files.some((f) => pathsOverlap(p, f.path)))) return true;
  const lines = reviewer.lines ? new RegExp(reviewer.lines, "i") : null;
  return lines !== null && files.some((f) => f.patch.split("\n").some((l) => /^[+-](?![+-]{2})/.test(l) && lines.test(l)));
}

/** The proof with each file that is already `there` under a name of its own, in the same folder and in the command. */
export function beside(proof: Proof, name: string, there: (path: string) => boolean): Proof {
  return proof.files.filter((f) => there(f.path) && proof.command.includes(basename(f.path))).reduce<Proof>((all, f) => {
    const own = `${name}.${basename(f.path)}`;
    return { ...all, command: all.command.replaceAll(basename(f.path), own), files: all.files.map((g) => (g.path === f.path ? { ...g, path: join(dirname(f.path), own) } : g)) };
  }, proof);
}

export class Reviews {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly project: Project;
  private readonly repo: Repo;
  private readonly checks: Checks;
  private readonly workers: Readonly<Record<string, Worker>>;
  private readonly onLimit: (provider: string) => (limit: Limit) => void;
  private readonly tries = new Map<string, number>();
  private readonly clocks = new Map<string, Clock>();
  private judged = 0;

  constructor(engine: Engine, repo: Repo, checks: Checks, workers: Readonly<Record<string, Worker>>, onLimit: (provider: string) => (limit: Limit) => void) {
    this.engine = engine;
    this.store = engine.store;
    this.project = repo.project;
    this.repo = repo;
    this.checks = checks;
    this.workers = workers;
    this.onLimit = onLimit;
  }

  /** Runs a finding's proof on the change. "shown" means its command fails there, as the reviewer said it would. A run in which
      nothing was tested shows nothing, whatever it ended with. With `only` it runs these of its commands, each on the machine that is named with it. */
  async prove(sha: string, name: string, given: Proof | null, signal: AbortSignal, again = false, only?: readonly Omit<Failed, "out">[]): Promise<Shown> {
    let proof = given;
    const none = (why: string, out = ""): Shown => ({ state: "none", why, out });
    if (proof === null) return none("it has no proof");
    const problem = checkProblem(proof.command, this.project.allowChecks);
    if (problem !== null) return none(problem);
    const path = await this.repo.at(`proof-${name}`, sha);
    try {
      // Its commit holds no list (lists.ts), and a proof that fails only for an old one would show nothing.
      const whole = this.checks.lists.files.length === 0 ? sha : await this.checks.lists.dress(path, sha, await this.repo.changed(sha), signal).catch((error: Error) => {
        // In a re-read "none" would fail the finished work, so there the review starts over.
        if (signal.aborted || again) throw error;
        return error;
      });
      if (whole instanceof Error) return none(whole.message);
      // A fix often keeps the proof as its own test, perhaps changed. The reviewer's own words then run beside it, under a new name.
      if (again) proof = beside(proof, name, (p) => existsSync(join(path, p)));
      // A proof may add files, never change the ones under review.
      if (!addFiles(path, proof.files)) return none("one of its files is there already, or is outside the repo");
      let out = "";
      const failed: Failed[] = [];
      for (const { command, on } of only ?? commandsFor(this.project, proof.command, proof.files.map((f) => f.path)).map((c) => ({ command: c, on: undefined }))) {
        const ran = await this.checks.once(path, command, signal, { sha: whole, files: proof.files, on }), empty = idle(ran.out);
        out = `${out}$ ${command}\n${tail(ran.out)}\n`;
        if (ran.passed === null) return none("it did not finish", out);
        if (empty !== null) return none(empty, out);
        if (!ran.passed) failed.push({ command, out: ran.out, on: ran.on });
      }
      return failed.length > 0 ? { state: "shown", why: "it fails", out, failed } : { state: "refuted", why: "it passes", out };
    } finally {
      await this.repo.drop(path);
    }
  }

  /** Runs a proof on the change and, when it fails there, on the code from before it (proof-before.ts). `ref` is the work it is about. */
  private async both(ref: string, sha: string, name: string, proof: Proof | null, signal: AbortSignal, anew = false): Promise<Shown & Readonly<{ before: Before | null }>> {
    const shown = await this.prove(sha, name, proof, signal);
    return { ...shown, before: shown.failed ? await beforeChange(this.store, this.repo, { ref, sha, proof: proof!, shown, anew }, (at, limit) => this.prove(at, name, proof, limit, false, shown.failed), signal) : null };
  }

  /** Lets a reviewer try a proof before it files it. `call` is its own, such as s/a#1:security. The change is its task's, or the one that is given. */
  async tryProof(call: string, proof: Proof, signal: AbortSignal, sha = this.store.one("select sha from commits where task = ?", call.slice(0, call.lastIndexOf("#")))?.sha as string | undefined): Promise<string> {
    if (!sha) return "There is no finished change to try it on.";
    const n = this.tries.get(call) ?? 0;
    if (n >= MOST_TRIES) return `You have tried ${MOST_TRIES} proofs, which is the most. File what you have, with proof null where nothing shows it.`;
    this.tries.set(call, n + 1);
    // Its time stands still until it has the answer, since most of that is waiting for room.
    const goOn = this.clocks.get(call)?.hold();
    const { state, why, out, before } = await this.both(call, sha, `try-${call.replace(/[^a-z0-9]+/gi, "-")}-${n}`, proof, signal, true).finally(goOn);
    return `${state === "shown" ? `It fails on this change, as a proof should. Read below that it fails for your reason.${before ? ` ${toldBefore(before)}` : ""}` : state === "refuted" ? "It passes on this change, so it proves nothing." : `It is no proof as it stands: ${why}.`}\n\n${out}`;
  }

  /** One reader's turn. The limit is on its own time, so what the rest of a review waits for never takes it. */
  private async turn(provider: string, worker: Worker, call: Omit<WorkerCall, "onLimit">, signal: AbortSignal): Promise<WorkerReply> {
    signal.throwIfAborted();
    const clock = new Clock(this.engine.rules.turnMs);
    this.clocks.set(call.attempt, clock);
    try {
      const reply = await worker.run({ ...call, onLimit: this.onLimit(provider) }, AbortSignal.any([signal, clock.signal]));
      return clock.signal.aborted ? { ...reply, ok: false, text: "it ran out of time" } : reply;
    } finally {
      clock.stop();
      this.clocks.delete(call.attempt);
    }
  }

  /** The reviewer who stands guard, or else the first that reads code. */
  private guard(not?: string): Reviewer {
    const able = this.project.reviewers.filter((r) => !r.pictures && !r.shadow), others = able.filter((r) => r.name !== not), from = others.length > 0 ? others : able;
    const found = from.find((r) => r.guards) ?? from[0];
    if (!found) throw new Error("no reviewer is set up who could judge it");
    return found;
  }

  /** One question about a finished change to a reader who has not seen it, in a session of its own. */
  async judge(task: string, sha: string, question: string, signal: AbortSignal, not?: string): Promise<Verdict> {
    const reviewer = this.guard(not), n = ++this.judged, row = this.store.one("select title, brief, attempt from tasks where id = ?", task)!, brief = briefFor(this.project, this.store, task, row.brief);
    const files = await this.repo.diff(`${sha}^`, sha), path = await this.repo.at(`judge-${task.replace("/", "-")}-${n}`, sha);
    try {
      const worker = this.workers[reviewer.provider], call = `${task}#${row.attempt}:judge-${this.store.now()}-${n}`;
      if (!worker) throw new Error(`no worker is set up for ${reviewer.provider}`);
      const reply = await this.turn(reviewer.provider, worker, { attempt: call, mode: "review", cwd: path, model: reviewer.model, effort: reviewer.effort, session: null, save: () => {}, schema: VERDICT, about: "Second reader",
        prompt: `${question}\n\nRead the code around the change before you answer. You cannot edit it. Descriptions and comments are claims, not evidence. ${HOW_TO_SEARCH}\n\n${blocks([["What the work was for, by its planner", `${row.title}\n\n${brief}`], ["What was settled and said while it was built, each line with who said it as Hamlet kept it", settled(this.store, task, row.brief).trim()], ["The change", files.map((f) => f.patch).join("")]])}`,
        onEvent: (kind, said) => this.store.event(`worker.${kind}`, call, { text: said.slice(0, 2000) }) }, signal);
      const step = this.store.one("select key from effects where kind in ('judge','review','check') and (ref = ? or ref = ?) and state = 'started'", task, `${task}#${row.attempt}`)?.key;
      if (step) this.engine.spent(step, reply.tokens, reviewer.model ?? `${reviewer.provider} default`);
      const said = read("the second reader", reply);
      if (typeof said?.ok !== "boolean" || typeof said.why !== "string") throw new Error("the second reader's reply did not fit the format");
      return said;
    } finally {
      await this.repo.drop(path);
    }
  }

  /** One question to the second reader about something that is no change, in a copy of main. Its session is named as a reviewer's, so it
      holds no tool that changes anything. `step` is the step its cost belongs to, when it has one. */
  async judgeText(ref: string, prompt: string, signal: AbortSignal, step = ref): Promise<Verdict> {
    const cwd = await this.repo.at(`judge-${ref.replace(/[^\w-]/g, "-")}`, await this.repo.fetchMain());
    try {
      const { value, tokens } = await this.readAt(`${ref.replace(":", "-")}#0:judge-${this.store.now()}`, this.guard(), prompt, VERDICT, cwd, "Second reader", signal);
      this.engine.spent(step, tokens, this.guard().model ?? `${this.guard().provider} default`);
      if (typeof value?.ok !== "boolean" || typeof value.why !== "string") throw new Error("the second reader's reply did not fit the format");
      return value;
    } finally {
      await this.repo.drop(cwd);
    }
  }

  /** One question to a reader in a copy of the code, about work that has no change yet. With `bare` it gets no tool, since all it is to go by is in the question. */
  async readAt(call: string, who: Readonly<{ provider: string; model?: string; effort?: string; bare?: true }>, prompt: string, schema: object, cwd: string, about: string, signal: AbortSignal): Promise<Readonly<{ value: any; tokens: number }>> {
    const worker = this.workers[who.provider];
    if (!worker) throw new Error(`no worker is set up for ${who.provider}`);
    const reply = await this.turn(who.provider, worker, { attempt: call, mode: "review", cwd, prompt, model: who.model, effort: who.effort, ...(who.bare ? { bare: true } : {}), session: null, save: () => {}, schema, about, onEvent: (kind, said) => this.store.event(`worker.${kind}`, call, { text: said.slice(0, 2000) }) }, signal);
    return { value: read("the reader", reply), tokens: reply.tokens };
  }

  /** Whether the evidence against a finding holds, by a reviewer who did not raise it. */
  async second(task: string, f: Row, signal: AbortSignal): Promise<Verdict> {
    const { sha } = this.store.one("select sha from commits where task = ?", task)!, ran = f.proof === null ? null : await this.prove(sha, `second-${f.id}`, JSON.parse(f.proof), signal, true);
    return this.judge(task, sha, `Another reviewer raised the finding below, and the author says with evidence that it is wrong. You raised neither. Settle it from the code.
ok is true when the finding is wrong, already fixed, or its proof fails for a reason that is no fault of this change. ok is false when the defect is really there. why: one or two plain sentences with the file and line that decide it.
Work that breaks one of these rules for code is a real defect too, but a matter of style is not, unless its rule says otherwise:
${instructions("code-rules", this.project)}

${blocks([["The finding, by the other reviewer", words(f)], ["The author's evidence", f.answer], ...(ran === null ? [] : [[`Its proof was run again just now, and ${ran.why}`, ran.out] as const])])}`, signal, f.reviewer);
  }

  private async ask(reviewer: Reviewer, id: string, prompt: string, again: boolean, small: boolean, cwd: string, signal: AbortSignal): Promise<any> {
    const worker = this.workers[reviewer.provider];
    if (!worker) throw new Error(`no worker is set up for ${reviewer.provider}`);
    const from = this.store.now();
    const call = `${id}:${reviewer.name}`;
    const session = again ? sessionOf(this.store, reviewer.provider, call) : null;
    const reply = await this.turn(reviewer.provider, worker, {
      attempt: call, mode: "review", cwd, prompt, model: reviewer.model, effort: small ? (reviewer.smallEffort ?? reviewer.effort) : reviewer.effort,
      session, save: keepSession(this.store, reviewer.provider, call),
      schema: REPLY, about: `Reviewer: ${reviewer.name}`, onEvent: (kind, text) => this.store.event(`worker.${kind}`, call, { text: text.slice(0, 2000) }),
    }, signal);
    // A replay has no step of its own, so there is nothing to add its cost to.
    const step = this.store.one("select key from effects where kind = 'review' and ref = ? and state = 'started'", id)?.key;
    if (step) this.engine.spent(step, reply.tokens, reviewer.model ?? `${reviewer.provider} default`);
    this.store.event("worker.review", id, { reviewer: reviewer.name, shadow: reviewer.shadow === true, again, tokens: reply.tokens, turns: reply.turns, ms: this.store.now() - from,
      // A small change may be read with less effort, which says nothing of the others.
      ...(small && reviewer.smallEffort ? {} : { setup: setupOf(reviewer.provider, reply, reviewer.model ?? `${reviewer.provider} default`) }) });
    return parse(reviewer.name, reply);
  }

  /** The pictures of the version under review, one per page and size. */
  private pictures(task: string, sha: string): Promise<string[]> {
    return this.repo.treeOf(sha).then((tree) => this.store.all("select file from looks where task = ? and tree = ? and look = (select max(look) from looks where task = ? and tree = ?) order by rowid", task, tree, task, tree)
      .map((l) => join(this.project.work, "looks", task.replace("/", "--"), l.file)));
  }

  private pictureAsk(reviewer: Reviewer, about: string, shots: readonly string[]): string {
    return `${instructions("screen-reviewer", this.project, { focus: reviewer.focus, one_line_summary: SHORT })}

# What the screen is for

${about}

# Pictures

${shots.join("\n")}`;
  }

  private firstAsk(reviewer: Reviewer, about: string, patch: string, cases: boolean, scope: boolean, same: boolean, hard: boolean): string {
    const lists = this.checks.lists.files;
    const asked = [
      cases ? `- Under "${CASES}" below stand the cases that were asked for. Look for a test of each, new or there before, that would fail if the case went wrong. A case without one is serious: name the case, and use null as proof. The other reviewers leave this to you.` : "",
      hard ? TRIED_RULE.trimEnd() : "",
      scope ? `- After "${SCOPE}" below stands what is not part of this work. A change that does any of it is serious, however good it is: name the lines, and use null as proof. What the work itself cannot do without is no part of that, nor is what a message from the owner or the orchestrator asked for. Of a message from a screen ${PAGE_TOO}, that holds only for what shows on that screen. The other reviewers leave this to you.` : "",
      same ? `- After "${SAME}" below stands why nobody should notice this work, and so its tests were not held to fail without it. Anything it does change for who uses the app or calls the code is serious: say what, with a proof where one can show it. The other reviewers leave this to you.` : "",
    ].filter((a) => a !== "").join("\n");
    return `${instructions("reviewer", this.project, { focus: reviewer.focus, code_rules: instructions("code-rules", this.project), how_to_search: HOW_TO_SEARCH, allowed_checks: this.project.allowChecks.join(", "), one_line_summary: SHORT, what_people_would_see: SEEN, asked_of_this_one: asked,
      written_by_hamlet: lists.length > 0 ? `- The harness writes these files itself, once the change is laid on main: ${lists.join(", ")}. That one of them is not part of the change, or is out of date in your worktree, is no problem.` : "" })}

# What the author says it is for

${about}

# The change

${patch}`;
  }

  /** Reads one change from the start. `why` is what it is for, and `plan` the part of that which its planner wrote (purpose.ts). The bank uses this with no task behind it. */
  async first(id: string, sha: string, why: string, files: readonly FileDiff[], small: boolean, cwd: string, signal: AbortSignal, shots: readonly string[] = [], plan = why): Promise<Filed[]> {
    const task = id.split("#")[0], all = this.project.reviewers.filter((r) => (r.pictures ? shots.length > 0 : joins(r, files, this.engine.rules.oneWay.paths)));
    const cast = castOf(all, (r) => leftOut(this.store, `reviewer:${r.name}`, task));
    const patch = files.map((f) => f.patch).join(""), about = `${why}${steered(files.map((f) => f.path), this.project) ? `\n\n${STEERED}` : ""}`;
    // One of them looks for the tests of the cases, for what is out of scope and for what was not to change, or each would raise the same missing one.
    // That is read from the plan alone: what a builder wrote stands in `about` too, and may hold any words.
    const wanted = ruleOn(this.project, this.store, "hard") ? asked(plan) : [];
    const one = cast.find((r) => !r.pictures && !r.shadow), asks = (words: string, rule: string): boolean => plan.includes(words) && this.store.setting(`planning.off.${rule}`) === null;
    const cases = asks(CASES, "cases"), scope = asks(SCOPE, "scope"), same = asks(SAME, "bites") && !leftOut(this.store, "bites", task), hard = wanted.length > 0;
    const each = await Promise.all(cast.map(async (r) => {
      const { findings } = await this.ask(r, id, r.pictures ? this.pictureAsk(r, about, shots) : this.firstAsk(r, about, patch, cases && r === one, scope && r === one, same && r === one, hard && r === one), false, small, cwd, signal);
      const judged = [];
      for (const [i, said] of (findings as Raised[]).entries()) {
        const f = this.weigh(id, said, r.pictures === true);
        const { state: proof, before } = f.severity === "minor" ? NOT_RUN : await this.both(id, sha, `${id.replace(/[^a-z0-9]+/gi, "-")}-${r.name}-${i}`, f.proof, signal);
        const state = f.severity === "minor" ? "minor" : proof === "shown" ? "proven" : proof === "refuted" ? "false" : "unproven";
        judged.push({ ...f, reviewer: r.name, shadow: r.shadow === true, state, before });
      }
      return judged;
    }));
    return each.flat();
  }

  /** However a review ends, nothing of it goes on: that would cost tokens and write over the next one. */
  async review(input: Job, signal: AbortSignal): Promise<ReviewResult> {
    const over = new AbortController();
    try {
      return await this.round(input, AbortSignal.any([signal, over.signal]));
    } finally {
      over.abort();
    }
  }

  private async round(input: Job, signal: AbortSignal): Promise<ReviewResult> {
    const { store } = this;
    const commit = store.one("select * from commits where task = ?", input.task)!;
    const open = store.all("select * from findings where task = ? and shadow = 0 and state in ('proven','unproven') order by id", input.task);
    if (open.length > 0) return this.again(input, commit, open, signal);
    // The very same code is not reviewed twice: what was open on it has been settled since.
    if (store.setting(`reviewed.${input.task}`) === commit.sha) return { reviewed: true };
    const files = await this.repo.diff(commit.base, commit.sha), { about, plan } = this.purpose(input.task);
    const found = await this.first(input.attempt, commit.sha, about, files, Boolean(commit.small), this.repo.tree(input.task), signal, await this.pictures(input.task, commit.sha), plan);
    // One that was stopped keeps nothing: its proofs were cut short, and the next round raises the same findings again.
    signal.throwIfAborted();
    store.tx(() => (store.set(`reviewed.${input.task}`, commit.sha), found.forEach((f) => this.keep(input.task, commit.sha, f))));
    const blocks = store.all("select * from findings where task = ? and shadow = 0 and state in ('proven','unproven') order by id", input.task);
    if (blocks.length === 0) return { reviewed: true };
    return { reviewed: true, send: `The review found ${blocks.length === 1 ? "a problem" : `${blocks.length} problems`}. Fix each one, or if it is wrong use answer_finding with evidence: when its own reviewer does not accept that, a second one judges it.\n\n${blocks.map(words).join("\n\n")}` };
  }

  private purpose(task: string): Purpose {
    return purposeOf(this.store, task, { shown: (brief) => briefFor(this.project, this.store, task, brief), tried: ruleOn(this.project, this.store, "hard") })!;
  }

  /** The finding as it counts, written down when that is more than its reviewer said, so that how often it happens can be read. */
  private weigh(ref: string, said: Raised, pictures: boolean): Raised {
    const f = pictures || weighed(said) === said || !ruleOn(this.project, this.store, "seen", ref.split("#")[0]) ? said : weighed(said);
    if (f !== said) this.store.event("finding.weighed", ref, { file: f.file, seen: f.seen });
    return f;
  }

  private keep(task: string, sha: string, f: Filed): void {
    this.store.run("insert into findings (task, sha, reviewer, shadow, severity, file, line, problem, harm, proof, state, short, before) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      task, sha, f.reviewer, f.shadow ? 1 : 0, f.severity, f.file, f.line, f.problem, f.harm, f.proof === null ? null : JSON.stringify(f.proof), f.state, f.short?.trim() || null, f.before?.found ?? null);
    this.store.event("finding.raised", task, { reviewer: f.reviewer, shadow: f.shadow, state: f.state, file: f.file, problem: f.problem, ...(f.short?.trim() ? { short: f.short.trim() } : {}), ...(f.before ? { before: f.before.found } : {}) });
  }

  /** What changed since a finding was raised. Once main has moved under the work that holds all that landed meanwhile. Of
     files that are not the work's own only the names are given. Its own are those it changes now or did then, so one that a
     fix took out again is still shown. When they cannot be told, all of it is. */
  private async since(task: string, open: readonly Row[], sha: string): Promise<Readonly<{ patch: string; others: string }>> {
    const from = open[0].sha as string, files = await this.repo.diff(from, sha), all = files.map((f) => f.patch).join("");
    const own = await Promise.all([from, sha].map((s) => this.repo.changed(s))).catch((error: Error) => (this.store.event("review.all-shown", task, { why: error.message.slice(0, 500) }), []));
    if (own.some((of) => of.length === 0) || own.length === 0) return { patch: all, others: "" };
    const mine = new Set([...own.flat(), ...open.map((o) => o.file as string)]), rest = files.filter((f) => !mine.has(f.path)).map((f) => f.path);
    return { patch: files.filter((f) => mine.has(f.path)).map((f) => f.patch).join(""), others: rest.length === 0 ? "" : `
Main has moved on under this work meanwhile. That also changed ${rest.length} files that are not part of it. They are in your folder as they are now, so read one where this work meets it:
${rest.slice(0, NAMED).map((f) => `- ${f}`).join("\n")}${rest.length > NAMED ? `\n- and ${rest.length - NAMED} more: git diff --name-only ${from} ${sha}` : ""}` };
  }

  /** The one re-read after a fix. Proofs are run again; whoever raised an unproven finding judges the fix or the answer to it. */
  private async again(input: Job, commit: Row, open: readonly Row[], signal: AbortSignal): Promise<ReviewResult> {
    const { store } = this;
    const verdicts = new Map<number, Readonly<{ state: string; why: string }>>();
    // One whose proof tests nothing any more, or never did, is judged by its reviewer like one without a proof. No fix could turn such a proof green.
    const empty = new Map<number, string>();
    // A proof that passed on this very code stands when the review has to start over.
    const key = `passed.${input.task}`, before = JSON.parse(store.setting(key) ?? "{}"), passed = new Set<number>(before.sha === commit.sha ? before.ids : []);
    for (const f of open.filter((o) => o.state === "proven")) {
      if (passed.has(f.id)) {
        verdicts.set(f.id, { state: "fixed", why: "its proof now passes" });
        continue;
      }
      const now = await this.prove(commit.sha, `again-${f.id}`, JSON.parse(f.proof), signal, true);
      signal.throwIfAborted();
      if (now.state === "refuted") store.set(key, JSON.stringify({ sha: commit.sha, ids: [...passed.add(f.id)] }));
      if (now.state === "none" && idle(now.out) !== null) empty.set(f.id, now.why);
      else verdicts.set(f.id, now.state === "refuted" ? { state: "fixed", why: "its proof now passes" } : { state: "proven", why: now.state === "shown" ? "its proof still fails" : `its proof could not be run again: ${now.why}` });
    }
    const fresh: Filed[] = [], back = new Set<string>();
    const { patch, others } = await this.since(input.task, open, commit.sha);
    const shots = await this.pictures(input.task, commit.sha);
    for (const [name, mine] of Map.groupBy(open, (o) => o.reviewer as string)) {
      const reviewer = this.project.reviewers.find((r) => r.name === name);
      const unproven = mine.filter((o) => o.state === "unproven" || empty.has(o.id));
      if (!reviewer) {
        unproven.forEach((o) => verdicts.set(o.id, { state: "unproven", why: `${name} is no longer set up to judge it` }));
        continue;
      }
      const prompt = `The author has answered your review. Read only what changed since, below. For each finding by id, say whether it is settled: fixed, or shown to be wrong by the author's evidence. Add a finding only for a defect this fix itself brought in.
${SHORT}${reviewer.pictures ? "" : `\n${SEEN}`}

${mine.map((o) => `${words(o)}${empty.has(o.id) ? `\nThat proof is none: ${empty.get(o.id)}. Judge from the code.` : ""}\nThe author's answer: ${o.answer ?? "none; look for a fix"}`).join("\n\n")}

# What the work is for, as it stands now

${this.purpose(input.task).about}

# What changed since your review

${reviewer.pictures ? `New pictures:\n${shots.join("\n")}` : `${patch}${others}`}`;
      const reply = await this.ask(reviewer, input.attempt, prompt, true, Boolean(commit.small), this.repo.tree(input.task), signal);
      const settled: Settled[] = Array.isArray(reply.settled) ? reply.settled : [];
      unproven.forEach((o) => {
        const said = settled.find((s) => s.id === o.id);
        verdicts.set(o.id, said?.settled === true ? { state: o.answer === null ? "fixed" : "answered", why: said.why } : { state: "unproven", why: said?.why ?? "the reviewer did not say it was settled" });
      });
      for (const [i, said] of (reply.findings as Raised[]).entries()) {
        const f = this.weigh(input.task, said, reviewer.pictures === true), seen = !reviewer.pictures && visible(f) && ruleOn(this.project, store, "seen", input.task);
        const { state: proof, before } = f.severity === "serious" ? await this.both(input.task, commit.sha, `new-${input.task.replace("/", "-")}-${name}-${i}`, f.proof, signal) : NOT_RUN;
        // Without a proof a new one is only noted, or a second look could go on for ever. One that somebody would see goes back all the same, once, unless its own proof shows it wrong.
        const state = proof === "shown" ? "proven" : !seen ? "minor" : proof === "refuted" ? "false" : "unproven";
        fresh.push({ ...f, reviewer: name, shadow: false, state, before });
        if (seen && (state === "proven" || state === "unproven")) back.add(f.problem);
      }
    }
    // What its author disputes with evidence, and its own reviewer still holds to, goes to a reviewer who did not raise it.
    for (const f of open.filter((o) => o.answer !== null && ["proven", "unproven"].includes(verdicts.get(o.id)?.state ?? ""))) {
      const { ok, why } = await this.second(input.task, f, signal), was = verdicts.get(f.id)!;
      verdicts.set(f.id, ok ? { state: "answered", why: `a second reviewer: ${why}` } : { ...was, why: `${was.why}; a second reviewer agrees: ${why}` });
    }
    signal.throwIfAborted();
    store.tx(() => {
      store.set(key, null);
      store.set(`reviewed.${input.task}`, commit.sha);
      verdicts.forEach((v, id) => (store.run("update findings set state = ?, verdict = ? where id = ?", v.state, v.why, id), store.event("finding.judged", input.task, { id, ...v })));
      fresh.forEach((f) => this.keep(input.task, commit.sha, f));
    });
    const left = store.all("select * from findings where task = ? and shadow = 0 and state in ('proven','unproven') order by id", input.task);
    if (left.length === 0) return { reviewed: true };
    // All that was asked is settled, and the fix brought in something new that somebody would see: its builder may mend that once.
    const again = `fresh.${input.task}`;
    if (left.every((f) => !verdicts.has(f.id)) && left.some((f) => back.has(f.problem)) && store.setting(again) !== input.attempt) {
      store.tx(() => store.set(again, input.attempt));
      return { reviewed: true, send: `Your fix settled what was found, and brought in ${left.length === 1 ? "a new problem" : `${left.length} new problems`} that people would see. Fix each one, or if it is wrong use answer_finding with evidence.\n\n${left.map(words).join("\n\n")}` };
    }
    return { reviewed: true, stuck: `${left.length === 1 ? "A finding is" : `${left.length} findings are`} still open after the fix:\n${left.map((f) => `- ${f.file}:${f.line} ${f.problem} (${f.verdict ?? "new in the fix"})`).join("\n")}` };
  }
}

export function words(f: Row): string {
  const proof = f.state === "proven" ? `Shown by: ${JSON.parse(f.proof).command}${JSON.parse(f.proof).files.map((p: any) => `\n  with ${p.path}:\n${p.text.length > 12_000 ? `${p.text.slice(0, 12_000)}\n(cut: read_finding gives all of it)` : p.text}`).join("")}` : "No proof ran for this one.";
  return `[finding ${f.id}] ${f.file}:${f.line}\n${f.problem}\nHarm: ${f.harm}\n${proof}${f.before === "passes" ? `\n${PASSED}` : ""}`;
}
