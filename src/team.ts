// What the orchestrator and the builders can find out for themselves: live data, what the owner decided before, and how one test ends.
// The harness holds the sign-ins and does the asking, one question at a time, so no agent ever sees a key. Every question is logged,
// without its answer.
import { existsSync, readFileSync } from "node:fs";
import { clean } from "./answers.ts";
import type { Checks } from "./checks.ts";
import { tail } from "./checks.ts";
import { timedBy, type Clock } from "./clock.ts";
import { Refused, type Engine } from "./engine.ts";
import { cleanEnv, run } from "./exec.ts";
import { commandWords, type Lookup, type Project } from "./project.ts";
import { idle, testCommand } from "./proofs.ts";
import type { Repo } from "./repo.ts";
import type { Row } from "./store.ts";

export type Who = "orchestrator" | "builder";
/** The most lines of an answer that are given on, and the most letters. */
const LINES: Readonly<Record<Who, number>> = { orchestrator: 100, builder: 30 };
const LETTERS = 20_000, REFUSED = 1500, NAMES = 12_000, LOOKUP_MS = 60_000, FOUND = 12;
/** How long one test may wait for room, and then run. Together they stay under the 20 minutes an agent waits for a tool (TOOL_MS in claude.ts). */
const ROOM_MS = 5 * 60_000, TEST_MS = 14 * 60_000;
/** How long a test of the orchestrator's may wait for room. Its turn is over, so it need not come back empty after five
    minutes, but someone may still wait for what it shows. */
const LATER_MS = 15 * 60_000;
/** How much of the message a test was started for is given again with its result. */
const ABOUT = 3000;
const COMMON = new Set("the and for with that this from what when which should would could does have has are was were will can not you your our its any all how why who yes".split(" "));

/** What a question that was not answered is told. The database's own tool names the columns there are after a wrong one, and for a few wide
    tables that is long, so then the start is kept, where the error stands, and not only the end. */
const refusal = (out: string): string => (/no such column/i.test(out) ? (out.length > NAMES ? `${out.slice(0, NAMES)}\n(cut: there is more. Ask for the columns of one table by itself)` : out) : out.slice(-REFUSED));

type Past = Readonly<{ at: string; question: string; answer: string; note?: string }>;
const words = (text: string): Set<string> => new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) ?? []).filter((w) => !COMMON.has(w)));

/** What a lookup says that was answered with nothing. */
export const NO_ROWS = "It answered, and there is nothing: no rows.";

export class Team {
  private readonly engine: Engine;
  private readonly project: Project;
  private readonly repo: Repo;
  private readonly checks: Checks;
  private asking: Promise<unknown> = Promise.resolve();
  /** Takes a look that is too long for one turn (live.ts). */
  long: ((lookup: Lookup, question: string) => string) | null = null;

  constructor(engine: Engine, repo: Repo, checks: Checks) {
    this.engine = engine;
    this.project = repo.project;
    this.repo = repo;
    this.checks = checks;
  }

  /** Whether every finished change goes through checks of the project's own, besides those its plan names. */
  get hasGuards(): boolean {
    return this.project.buildChecks.length > 0;
  }

  lookups(who: Who): readonly Lookup[] {
    return this.project.lookups.filter((l) => l.for.includes(who));
  }

  /** What each lookup is for, as the tool's own description says it. */
  about(who: Who): string {
    return `Ask one read-only question of live data. The harness asks it and gives you at most ${LINES[who]} lines. Ask for counts and a few rows, never for a whole table, and put no user's data in code, tests, messages or memory.\n${this.lookups(who).map((l) => `- ${l.name}: ${l.about}`).join("\n")}`;
  }

  /** One at a time, since the live database serves the app too. */
  lookUp(name: string, question: string, who: Who, ref: string): Promise<string> {
    const found = this.lookups(who).find((l) => l.name === name);
    if (!found) throw new Refused([`${name} is not one of: ${this.lookups(who).map((l) => l.name).join(", ") || "(none are set up)"}`]);
    if (question.trim() === "" || question.length > 4000 || question.trim().startsWith("-")) throw new Refused(["ask one question of at most 4,000 characters, which does not begin with a dash"]);
    if (found.later !== undefined) {
      if (this.long === null) throw new Refused([`${name} takes too long to be asked here`]);
      return Promise.resolve(this.long(found, question.trim()));
    }
    const mine = this.asking.then(async () => {
      const [program, ...args] = commandWords(found.run), ran = await run(program, [...args, question.trim()], { cwd: this.project.repo, env: cleanEnv(), signal: AbortSignal.timeout(LOOKUP_MS), about: { what: `Looking up: ${name}`, ref } });
      const lines = ran.stdout.trimEnd().split("\n").filter((l) => l !== "");
      this.engine.store.event("lookup.ran", ref, { name, question: clean(question.trim()), code: ran.code, lines: lines.length, ms: ran.ms });
      if (ran.stopped) throw new Refused(["it took over a minute, so it was stopped. Ask for less: name the site and the dates, or count"]);
      if (ran.code !== 0) throw new Refused([`it was not answered: ${clean(refusal(ran.out.trim())) || `it ended with ${ran.code}`}`]);
      const given = clean(lines.slice(0, LINES[who]).join("\n")), cut = lines.length > LINES[who] || given.length > LETTERS;
      return lines.length === 0 ? NO_ROWS : `${given.slice(0, LETTERS)}${cut ? `\n(cut: there is more than is shown. ${lines.length} lines in all)` : ""}`;
    });
    this.asking = mine.catch(() => {});
    return mine;
  }

  /** Runs one test file as its suite does, in the same fence, where a test may open a port on this machine. `clock` is that of the
      turn which asks: it stands still while the test waits for room. With no room soon it says so, since an agent that sat out its
      wait and got nothing asked again, at the back of the line. */
  async test(path: string, file: string, ref: string, clock?: Clock, wait = ROOM_MS, stop?: AbortSignal): Promise<string> {
    const late = AbortSignal.timeout(wait + TEST_MS), limit = stop ? AbortSignal.any([stop, late]) : late, signal = clock ? timedBy(limit, clock) : limit;
    const command = testCommand(this.project, file);
    if (command === null) throw this.noTest(file);
    if (!existsSync(`${path}/${file}`)) throw new Refused([`${file} is not there`]);
    const { passed, out, noRoom } = await this.checks.once(path, command, signal, undefined, false, wait, TEST_MS), empty = idle(out);
    this.engine.store.event("test.ran", ref, { file, passed: empty === null ? passed : null, ...(noRoom ? { noRoom } : {}) });
    if (noRoom) return `$ ${command}\n\nThere was no room for it on the machine, so it did not run, and that says nothing about the code.${clock ? " The wait took none of your time. Do not ask for it again and again: go on with what is left, and when your work is done, stop. The harness then runs your task's checks as soon as there is room." : ""}`;
    return `$ ${command}\n${tail(out)}\n\n${passed === null ? "It did not finish, which says nothing about the code." : empty !== null ? `It says nothing: ${empty}.` : passed ? "It passed." : "It failed."}`;
  }

  /** The same for the orchestrator, which has no worktree: on a task's work as it stands, or on main. */
  async testAt(file: string, task: string | null, clock?: Clock, wait?: number, stop?: AbortSignal): Promise<string> {
    if (task !== null) {
      if (!existsSync(this.repo.tree(task))) throw new Refused([`${task} has no worktree now`]);
      return this.test(this.repo.tree(task), file, task, clock, wait, stop);
    }
    const path = await this.repo.at(`test-${process.pid}-${Date.now()}`, await this.repo.fetchMain());
    try {
      return await this.test(path, file, "orchestrator", undefined, wait, stop);
    } finally {
      await this.repo.drop(path);
    }
  }

  /** The checks that every finished change goes through (`buildChecks`), on a task's work as it stands, in a copy that is
     taken away again. */
  async guards(task: string, clock?: Clock): Promise<string> {
    const { buildChecks } = this.project, sha = await this.repo.asItStands(task);
    if (sha === null) return "Your work has changed nothing yet, so there is nothing for them to read.";
    const late = AbortSignal.timeout(ROOM_MS + TEST_MS), signal = clock ? timedBy(late, clock) : late;
    const path = await this.repo.at(`guards-${process.pid}-${Date.now()}`, sha);
    try {
      // The lists are written first, as they are for the check at the end.
      if (this.checks.lists.files.length > 0) await this.checks.lists.dress(path, sha, await this.repo.changed(sha), signal);
      const said: string[] = [];
      let red = false, unsure = false;
      for (const command of buildChecks) {
        const { passed, out } = await this.checks.once(path, command, signal, undefined, false, ROOM_MS, TEST_MS);
        [red, unsure] = [red || passed === false, unsure || passed === null];
        said.push(`$ ${command}\n${tail(out)}`);
      }
      this.engine.store.event("guards.asked", task, { passed: unsure ? null : !red });
      return `${red ? "They refuse this work as it stands, and would send it back." : unsure ? "They did not finish, which says nothing about your work. Go on: they run again when you stop." : "They have nothing to refuse in this work as it stands. They run again when you stop."}\n\n${said.join("\n\n")}`;
    } finally {
      await this.repo.drop(path);
    }
  }

  /** Starts a test for the orchestrator and gives its turn back at once. It is a step in the store, so a restart loses none,
     and the engine begins one at a time. */
  later(file: string, task: string | null): string {
    const { store } = this.engine;
    if (testCommand(this.project, file) === null) throw this.noTest(file);
    if (task !== null && !existsSync(this.repo.tree(task))) throw new Refused([`${task} has no worktree now`]);
    if (task !== null && !existsSync(`${this.repo.tree(task)}/${file}`)) throw new Refused([`${file} is not there`]);
    return store.tx(() => {
      const turn = store.one("select key, data from effects where kind = 'chat' and state = 'started'"), { text = "", about = text.slice(0, ABOUT), line, ...whose } = JSON.parse(turn?.data ?? "{}");
      const same = store.one("select 1 from effects where kind = 'test' and state = 'pending' and json_extract(data, '$.turn') is ? and json_extract(data, '$.file') = ? and json_extract(data, '$.task') is ?", turn?.key ?? null, file, task);
      if (!same) this.engine.effect(`test:${store.one("select count(*) n from effects where kind = 'test'")!.n + 1}`, "test", "orchestrator", { ...whose, turn: turn?.key ?? null, about, file, task });
      return `${same ? "It is in line already" : "It runs as soon as there is room"}. The result comes to you as a new message, so do not wait for it or ask again: start what else you need, then end this turn.${whose.question !== undefined || whose.decision !== undefined ? " The builder is not answered yet: you answer it in the turn that brings the result." : ""}`;
    });
  }

  /** Runs one of those. The results of all that one turn asked for are told together, once the last has ended. */
  async carry(effect: Row, signal: AbortSignal): Promise<void> {
    const { store } = this.engine, { file, task } = JSON.parse(effect.data);
    let said: string, ran = true;
    try {
      said = await this.testAt(file, task, undefined, LATER_MS, signal);
    } catch (error) {
      ran = false;
      said = `It could not be run: ${error instanceof Refused ? error.problems.join("; ") : (error as Error).message}`;
    }
    // Hamlet is stopping: the next start runs it again.
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(effect.key, () => {
      store.run("update effects set data = json_set(data, '$.said', ?) where key = ?", said, effect.key);
      const { turn, about, file: _file, task: _task, ...whose } = JSON.parse(effect.data), ofTurn = "kind = 'test' and json_extract(data, '$.turn') is ?";
      if (store.one(`select 1 from effects where ${ofTurn} and state != 'done'`, turn)) return;
      const done = store.all(`select key, data from effects where ${ofTurn} and json_extract(data, '$.said') is not null order by rowid`, turn).map((e) => ({ key: e.key, ...JSON.parse(e.data) }));
      done.forEach((d) => store.run("update effects set data = json_remove(data, '$.said') where key = ?", d.key));
      const results = done.map((d) => `# ${d.file}, on ${d.task === null ? "main" : `the work of ${d.task}`}\n\n${d.said}`).join("\n\n");
      // It takes the place in line of the message it was asked for, and its answer goes where that one's would.
      this.engine.toLead({ ...whose, about, text: `[harness] ${done.length === 1 ? "The test you started has" : `The ${done.length} tests you started have`} ended.\n\n${results}${about === "" ? "" : `\n\nYou started ${done.length === 1 ? "it" : "them"} for the message below. Finish that now, and do nothing a second time.\n\n${about}`}` });
    }, ran ? "ok" : "failed");
  }

  private noTest(file: string): Refused {
    return new Refused([`${file} is not a test file this project says how to run. Give its path in the repo, under one of: ${this.project.tests.map((t) => t.under).join(", ") || "(none are set)"}`]);
  }

  /** What the owner answered before that shares the most telling words with a question. It is what was decided, and predicts nothing. */
  past(about: string): readonly Past[] {
    const there = this.project.decided.filter((file) => existsSync(file));
    // One log that is not there is told in the log of this harness and leaves the others to answer. With none, silence would read as "never decided".
    if (there.length === 0) throw new Refused(["no log of past decisions is there now, so this cannot be looked up"]);
    this.project.decided.filter((file) => !there.includes(file)).forEach((file) => this.engine.store.event("decided.missing", "orchestrator", { file }));
    const asked = words(about), all = there.flatMap((file) => this.read(file)), common = new Map<string, number>();
    if (asked.size === 0) throw new Refused(["say what it is about, in a few telling words"]);
    const sets = all.map((p) => words(`${p.question} ${p.answer} ${p.note ?? ""}`));
    sets.forEach((s) => s.forEach((w) => asked.has(w) && common.set(w, (common.get(w) ?? 0) + 1)));
    const score = (s: Set<string>): number => [...asked].filter((w) => s.has(w)).reduce((n, w) => n + 1 / Math.log2(2 + common.get(w)!), 0);
    // The newer of two that fit as well comes first, since a later answer replaces an earlier one.
    return all.map((p, i) => ({ p, n: score(sets[i]) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.p.at.localeCompare(a.p.at)).slice(0, FOUND).map((x) => x.p);
  }

  private read(file: string): Past[] {
    return readFileSync(file, "utf8").split("\n").flatMap((line) => {
      if (line.trim() === "") return [];
      const e = JSON.parse(line), ownersOwn = "given_by_owner" in e ? e.given_by_owner === true : e.overnight !== true;
      const answer = Array.isArray(e.answer) ? e.answer.join(", ") : e.answer;
      return ownersOwn && typeof e.question === "string" && typeof answer === "string" && answer !== "" ? [{ at: String(e.answered_at ?? e.ts ?? ""), question: clean(e.question.slice(0, 1200)), answer: clean(answer.slice(0, 1200)), ...(typeof e.note === "string" && e.note !== "" ? { note: clean(e.note.slice(0, 600)) } : {}) }] : [];
    });
  }
}
