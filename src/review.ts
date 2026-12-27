// Review: which reviewers read a change, what their findings are worth, and what happens to each. A finding is worth
// its proof: code runs it, and only code decides what blocks. A serious finding is fixed or answered, never dropped.
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { addFiles } from "./bench.ts";
import { tail, type Checks } from "./checks.ts";
import { Clock } from "./clock.ts";
import type { Engine, ReviewResult } from "./engine.ts";
import { pathsOverlap } from "./plan.ts";
import { SAME } from "./marks.ts";
import { CASES, SCOPE } from "./planning.ts";
import { keepSession, sessionOf } from "./plans.ts";
import { HOW_TO_SEARCH, STEERED, steered, type Limit, type Worker, type WorkerCall, type WorkerReply } from "./ports.ts";
import { commandsFor, idle } from "./proofs.ts";
import { checkProblem, type Project, type Reviewer } from "./project.ts";
import type { FileDiff, Repo } from "./repo.ts";
import type { Row, Store } from "./store.ts";
import { LEADS_SQL, named } from "./who.ts";

/** Who wrote or chose something, at the start of a line. */
const who = (by: string): string => named(by).replace(/^./, (c) => c.toUpperCase());

export type Proof = Readonly<{ files: readonly Readonly<{ path: string; text: string }>[]; command: string }>;
export type Raised = Readonly<{ severity: "serious" | "minor"; file: string; line: number; problem: string; harm: string; proof: Proof | null; /** The problem in one line for the owner, who does not read code. */ short?: string }>;
type Settled = Readonly<{ id: number; settled: boolean; why: string }>;
/** What a second reader says: whether it is so, and why. */
export type Verdict = Readonly<{ ok: boolean; why: string }>;
type Shown = Readonly<{ state: "shown" | "refuted" | "none"; why: string; out: string }>;
type Job = Readonly<{ key: string; task: string; attempt: string }>;

const MOST_TRIES = 6;
const text = { type: "string" };
const object = (properties: object) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const RAISED = { type: "array", items: object({
  severity: { type: "string", enum: ["serious", "minor"] }, file: text, line: { type: "integer" }, short: text, problem: text, harm: text,
  proof: { anyOf: [{ type: "null" }, object({ files: { type: "array", items: object({ path: text, text }) }, command: text })] },
}) };
const FIRST = object({ findings: RAISED });
const SECOND = object({ settled: { type: "array", items: object({ id: { type: "integer" }, settled: { type: "boolean" }, why: text }) }, findings: RAISED });

/** Asked of every reviewer: the line a task's timeline shows. */
const SHORT = "- short: the problem in one plain line of at most 14 words, for a person who does not read code: what goes wrong for whoever uses it. No file, function or variable names.";

const VERDICT = object({ ok: { type: "boolean" }, why: text });

const isRaised = (f: any): boolean =>
  (f?.severity === "serious" || f?.severity === "minor") && [f.file, f.problem, f.harm].every((v) => typeof v === "string") && Number.isInteger(f.line) &&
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
      nothing was tested shows nothing, whatever it ended with. */
  private async prove(sha: string, name: string, given: Proof | null, signal: AbortSignal, again = false): Promise<Shown> {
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
      let out = "", failed = false;
      for (const command of commandsFor(this.project, proof.command, proof.files.map((f) => f.path))) {
        const ran = await this.checks.once(path, command, signal, { sha: whole, files: proof.files }), empty = idle(ran.out);
        out = `${out}$ ${command}\n${tail(ran.out)}\n`;
        if (ran.passed === null) return none("it did not finish", out);
        if (empty !== null) return none(empty, out);
        failed ||= !ran.passed;
      }
      return failed ? { state: "shown", why: "it fails", out } : { state: "refuted", why: "it passes", out };
    } finally {
      await this.repo.drop(path);
    }
  }

  /** Lets a reviewer try a proof before it files it. `call` is its own, such as s/a#1:security. */
  async tryProof(call: string, proof: Proof, signal: AbortSignal): Promise<string> {
    const task = call.slice(0, call.lastIndexOf("#")), sha = this.store.one("select sha from commits where task = ?", task)?.sha;
    if (!sha) return "There is no finished change to try it on.";
    const n = this.tries.get(call) ?? 0;
    if (n >= MOST_TRIES) return `You have tried ${MOST_TRIES} proofs, which is the most. File what you have, with proof null where nothing shows it.`;
    this.tries.set(call, n + 1);
    // Its time stands still until it has the answer, since most of that is waiting for room.
    const goOn = this.clocks.get(call)?.hold();
    const { state, why, out } = await this.prove(sha, `try-${call.replace(/[^a-z0-9]+/gi, "-")}-${n}`, proof, signal).finally(goOn);
    return `${state === "shown" ? "It fails on this change, as a proof should. Read below that it fails for your reason." : state === "refuted" ? "It passes on this change, so it proves nothing." : `It is no proof as it stands: ${why}.`}\n\n${out}`;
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
    const reviewer = this.guard(not), n = ++this.judged, row = this.store.one("select title, brief, attempt from tasks where id = ?", task)!;
    const files = await this.repo.diff(`${sha}^`, sha), path = await this.repo.at(`judge-${task.replace("/", "-")}-${n}`, sha);
    try {
      const worker = this.workers[reviewer.provider], call = `${task}#${row.attempt}:judge-${this.store.now()}-${n}`;
      if (!worker) throw new Error(`no worker is set up for ${reviewer.provider}`);
      const reply = await this.turn(reviewer.provider, worker, { attempt: call, mode: "review", cwd: path, model: reviewer.model, effort: reviewer.effort, session: null, save: () => {}, schema: VERDICT, about: "Second reader",
        prompt: `${question}\n\nRead the code around the change before you answer. You cannot edit it. Descriptions and comments are claims, not evidence. ${HOW_TO_SEARCH}\n\n# What the work was for\n\n${row.title}\n\n${row.brief}${this.decided(task)}\n\n# The change\n\n${files.map((f) => f.patch).join("")}`,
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

  /** One question to a reader in a copy of the code, about work that has no change yet. */
  async readAt(call: string, who: Readonly<{ provider: string; model?: string; effort?: string }>, prompt: string, schema: object, cwd: string, about: string, signal: AbortSignal): Promise<Readonly<{ value: any; tokens: number }>> {
    const worker = this.workers[who.provider];
    if (!worker) throw new Error(`no worker is set up for ${who.provider}`);
    const reply = await this.turn(who.provider, worker, { attempt: call, mode: "review", cwd, prompt, model: who.model, effort: who.effort, session: null, save: () => {}, schema, about, onEvent: (kind, said) => this.store.event(`worker.${kind}`, call, { text: said.slice(0, 2000) }) }, signal);
    return { value: read("the reader", reply), tokens: reply.tokens };
  }

  /** Whether the evidence against a finding holds, by a reviewer who did not raise it. */
  async second(task: string, f: Row, signal: AbortSignal): Promise<Verdict> {
    const { sha } = this.store.one("select sha from commits where task = ?", task)!, ran = f.proof === null ? null : await this.prove(sha, `second-${f.id}`, JSON.parse(f.proof), signal, true);
    return this.judge(task, sha, `Another reviewer raised the finding below, and the author says with evidence that it is wrong. You raised neither. Settle it from the code.
ok is true when the finding is wrong, already fixed, or its proof fails for a reason that is no fault of this change. ok is false when the defect is really there. why: one or two plain sentences with the file and line that decide it.

${words(f)}

The author's evidence: ${f.answer}${ran === null ? "" : `\n\nIts proof was run again just now, and ${ran.why}:\n${ran.out}`}`, signal, f.reviewer);
  }

  /** What was settled for this task while it was built. Where its plan leaves something out, that has what the owner and the orchestrator
      wrote to its builder too, who may have let it do that after all. */
  private decided(task: string): string {
    const rows = this.store.all("select question, answer, by, why from decisions where task = ? and answer is not null and by != 'dropped' order by rowid", task);
    const told = this.store.one("select 1 from tasks where id = ? and instr(brief, ?) > 0", task, SCOPE) === undefined ? []
      : this.store.all(`select m.sender, m.body, q.body asked from messages m left join messages q on q.id = m.reply_to where m.recipient = ? and ${LEADS_SQL.replaceAll("sender", "m.sender")} and m.kind in ('answer', 'note') and m.body not like 'Your task was changed.%' order by m.id desc limit 10`, task).reverse();
    // A yes says nothing without what was asked.
    const short = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 600);
    const messages = told.length === 0 ? "" : `\n\n# Written to its builder while it was built\n\n${told.map((m) => `- ${m.asked && !m.body.includes(m.asked) ? `Its builder asked: ${short(m.asked)} ` : ""}${who(m.sender)}: ${short(m.body)}`).join("\n")}`;
    return messages + (rows.length === 0 ? "" : `\n\n# Settled while it was built\n\n${rows.map((d) => `- ${d.question.split("\n")[0]} ${who(d.by)} chose: ${d.answer}${d.why ? ` (${d.why})` : ""}`).join("\n")}`);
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
      schema: again ? SECOND : FIRST, about: `Reviewer: ${reviewer.name}`, onEvent: (kind, text) => this.store.event(`worker.${kind}`, call, { text: text.slice(0, 2000) }),
    }, signal);
    // A replay has no step of its own, so there is nothing to add its cost to.
    const step = this.store.one("select key from effects where kind = 'review' and ref = ? and state = 'started'", id)?.key;
    if (step) this.engine.spent(step, reply.tokens, reviewer.model ?? `${reviewer.provider} default`);
    this.store.event("worker.review", id, { reviewer: reviewer.name, shadow: reviewer.shadow === true, again, tokens: reply.tokens, turns: reply.turns, ms: this.store.now() - from });
    return parse(reviewer.name, reply);
  }

  /** The pictures of the version under review, one per page and size. */
  private pictures(task: string, sha: string): Promise<string[]> {
    return this.repo.treeOf(sha).then((tree) => this.store.all("select file from looks where task = ? and tree = ? and look = (select max(look) from looks where task = ? and tree = ?) order by rowid", task, tree, task, tree)
      .map((l) => join(this.project.work, "looks", task.replace("/", "--"), l.file)));
  }

  private pictureAsk(reviewer: Reviewer, about: string, shots: readonly string[]): string {
    return `Judge how this screen looks and reads. ${reviewer.focus}
You did not build it and you are not shown the code. Open every picture below, at each size, before you judge.
- serious: a person would miss the main thing, misread something, get stuck, or see something broken or careless. Anything else is minor.
- file: the picture's name. line: 0. proof: null.
${SHORT}
- problem: what you see and where. harm: what it costs the person, and the change that would fix it.

# What the screen is for

${about}

# Pictures

${shots.join("\n")}`;
  }

  private firstAsk(reviewer: Reviewer, about: string, patch: string, cases: boolean, scope: boolean, same: boolean): string {
    return `Review this change. ${reviewer.focus}
Report everything you suspect. Read the code around it, its callers included, and run what you need; you cannot edit it.
- The harness runs the test suites itself. Run only the test files that bear on this change, each by its name, one run at a time and with at most 4 workers. A whole suite or a shard of one is refused: it starves every other test on this machine.
- ${HOW_TO_SEARCH}
- serious: it gives a wrong result, loses or exposes data, or breaks something that worked. Anything else is minor.
- proof: a command that FAILS because of the defect and would pass once it is fixed, with any new test file it needs. It must start with one of: ${this.project.allowChecks.join(", ")}. Try it with try_proof before you file it, if you have that tool: it puts your file in place and runs it the right way. A proof in which no test runs is none. Use null when no command can show it.
${SHORT}
${this.checks.lists.files.length > 0 ? `- The harness writes these files itself, once the change is laid on main: ${this.checks.lists.files.join(", ")}. That one of them is not part of the change, or is out of date in your worktree, is no problem.\n` : ""}- A second copy of something the repo already has is serious: name the file that has it. So is code that asks which provider or service it has instead of using their shared interface.
${cases ? `- Under "${CASES}" below stand the cases that were asked for. Look for a test of each, new or there before, that would fail if the case went wrong. A case without one is serious: name the case, and use null as proof. The other reviewers leave this to you.\n` : ""}${scope ? `- After "${SCOPE}" below stands what is not part of this work. A change that does any of it is serious, however good it is: name the lines, and use null as proof. What the work itself cannot do without is no part of that, nor is what a message from the owner or the orchestrator asked for. The other reviewers leave this to you.\n` : ""}${same ? `- After "${SAME}" below stands why nobody should notice this work, and so its tests were not held to fail without it. Anything it does change for who uses the app or calls the code is serious: say what, with a proof where one can show it. The other reviewers leave this to you.\n` : ""}- Descriptions, comments and commit messages are claims, not evidence. Judge what the code does.

# What the author says it is for

${about}

# The change

${patch}`;
  }

  /** Reads one change from the start. The replay on past commits uses this with no task behind it. */
  async first(id: string, sha: string, about: string, files: readonly FileDiff[], small: boolean, cwd: string, signal: AbortSignal, shots: readonly string[] = []): Promise<Readonly<Raised & { reviewer: string; shadow: boolean; state: string }>[]> {
    const cast = this.project.reviewers.filter((r) => (r.pictures ? shots.length > 0 : joins(r, files, this.engine.rules.oneWay.paths)));
    const patch = files.map((f) => f.patch).join("");
    // One of them looks for the tests of the cases, for what is out of scope and for what was not to change, or each would raise the same missing one.
    const one = cast.find((r) => !r.pictures && !r.shadow), asks = (words: string, rule: string): boolean => about.includes(words) && this.store.setting(`planning.off.${rule}`) === null;
    const cases = asks(CASES, "cases"), scope = asks(SCOPE, "scope"), same = asks(SAME, "bites");
    const each = await Promise.all(cast.map(async (r) => {
      const { findings } = await this.ask(r, id, r.pictures ? this.pictureAsk(r, about, shots) : this.firstAsk(r, about, patch, cases && r === one, scope && r === one, same && r === one), false, small, cwd, signal);
      const judged = [];
      for (const [i, f] of (findings as Raised[]).entries()) {
        const proof = f.severity === "minor" ? "none" : (await this.prove(sha, `${id.replace(/[^a-z0-9]+/gi, "-")}-${r.name}-${i}`, f.proof, signal)).state;
        const state = f.severity === "minor" ? "minor" : proof === "shown" ? "proven" : proof === "refuted" ? "false" : "unproven";
        judged.push({ ...f, reviewer: r.name, shadow: r.shadow === true, state });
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
    const task = store.one("select title, brief from tasks where id = ?", input.task)!;
    const open = store.all("select * from findings where task = ? and shadow = 0 and state in ('proven','unproven') order by id", input.task);
    if (open.length > 0) return this.again(input, commit, open, signal);
    // The very same code is not reviewed twice: what was open on it has been settled since.
    if (store.setting(`reviewed.${input.task}`) === commit.sha) return { reviewed: true };
    const files = await this.repo.diff(commit.base, commit.sha);
    const found = await this.first(input.attempt, commit.sha, `${task.title}\n\n${task.brief}${this.decided(input.task)}${steered(files.map((f) => f.path), this.project) ? `\n\n${STEERED}` : ""}`, files, Boolean(commit.small), this.repo.tree(input.task), signal, await this.pictures(input.task, commit.sha));
    // One that was stopped keeps nothing: its proofs were cut short, and the next round raises the same findings again.
    signal.throwIfAborted();
    store.tx(() => (store.set(`reviewed.${input.task}`, commit.sha), found.forEach((f) => this.keep(input.task, commit.sha, f))));
    const blocks = store.all("select * from findings where task = ? and shadow = 0 and state in ('proven','unproven') order by id", input.task);
    if (blocks.length === 0) return { reviewed: true };
    return { reviewed: true, send: `The review found ${blocks.length === 1 ? "a problem" : `${blocks.length} problems`}. Fix each one, or if it is wrong use answer_finding with evidence: when its own reviewer does not accept that, a second one judges it.\n\n${blocks.map(words).join("\n\n")}` };
  }

  private keep(task: string, sha: string, f: Raised & { reviewer: string; shadow: boolean; state: string }): void {
    this.store.run("insert into findings (task, sha, reviewer, shadow, severity, file, line, problem, harm, proof, state, short) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      task, sha, f.reviewer, f.shadow ? 1 : 0, f.severity, f.file, f.line, f.problem, f.harm, f.proof === null ? null : JSON.stringify(f.proof), f.state, f.short?.trim() || null);
    this.store.event("finding.raised", task, { reviewer: f.reviewer, shadow: f.shadow, state: f.state, file: f.file, problem: f.problem, ...(f.short?.trim() ? { short: f.short.trim() } : {}) });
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
    const fresh: (Raised & { reviewer: string; shadow: boolean; state: string })[] = [];
    const patch = (await this.repo.diff(open[0].sha, commit.sha)).map((f) => f.patch).join("");
    const shots = await this.pictures(input.task, commit.sha);
    for (const [name, mine] of Map.groupBy(open, (o) => o.reviewer as string)) {
      const reviewer = this.project.reviewers.find((r) => r.name === name);
      const unproven = mine.filter((o) => o.state === "unproven" || empty.has(o.id));
      if (!reviewer) {
        unproven.forEach((o) => verdicts.set(o.id, { state: "unproven", why: `${name} is no longer set up to judge it` }));
        continue;
      }
      const about = store.one("select title, brief from tasks where id = ?", input.task)!;
      const prompt = `The author has answered your review. Read only what changed since, below. For each finding by id, say whether it is settled: fixed, or shown to be wrong by the author's evidence. Add a finding only for a defect this fix itself brought in.
${SHORT}

${mine.map((o) => `${words(o)}${empty.has(o.id) ? `\nThat proof is none: ${empty.get(o.id)}. Judge from the code.` : ""}\nThe author's answer: ${o.answer ?? "none; look for a fix"}`).join("\n\n")}

# What the work is for, as it stands now

${about.title}

${about.brief}${this.decided(input.task)}

# What changed since your review

${reviewer.pictures ? `New pictures:\n${shots.join("\n")}` : patch}`;
      const reply = await this.ask(reviewer, input.attempt, prompt, true, Boolean(commit.small), this.repo.tree(input.task), signal);
      const settled: Settled[] = Array.isArray(reply.settled) ? reply.settled : [];
      unproven.forEach((o) => {
        const said = settled.find((s) => s.id === o.id);
        verdicts.set(o.id, said?.settled === true ? { state: o.answer === null ? "fixed" : "answered", why: said.why } : { state: "unproven", why: said?.why ?? "the reviewer did not say it was settled" });
      });
      for (const [i, f] of (reply.findings as Raised[]).entries()) {
        const shown = f.severity === "serious" && (await this.prove(commit.sha, `new-${input.task.replace("/", "-")}-${name}-${i}`, f.proof, signal)).state === "shown";
        fresh.push({ ...f, reviewer: name, shadow: false, state: shown ? "proven" : "minor" });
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
    return { reviewed: true, stuck: `${left.length === 1 ? "A finding is" : `${left.length} findings are`} still open after the fix:\n${left.map((f) => `- ${f.file}:${f.line} ${f.problem} (${f.verdict ?? "new in the fix"})`).join("\n")}` };
  }
}

export function words(f: Row): string {
  const proof = f.state === "proven" ? `Shown by: ${JSON.parse(f.proof).command}${JSON.parse(f.proof).files.map((p: any) => `\n  with ${p.path}:\n${p.text.length > 12_000 ? `${p.text.slice(0, 12_000)}\n(cut: read_finding gives all of it)` : p.text}`).join("")}` : "No proof ran for this one.";
  return `[finding ${f.id}] ${f.file}:${f.line}\n${f.problem}\nHarm: ${f.harm}\n${proof}`;
}
