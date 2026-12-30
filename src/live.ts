// What takes long on the live app: looks that change nothing, such as a long comparison, and the fixed list of live steps that
// the owner may say yes to. Both run by themselves, beside the chat, and their result comes back as a new message. A look only needs room on the
// machine. A step needs the owner's own word each time: code finds it in the chat or on a card, and a second reader, who sees in plain words
// what exactly would be done, has to agree that it covers this. The harness knows no step itself: the settings name them (`steps`), and
// their one script checks what it is asked, says what it would do (`plan`), and does it (`go`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean } from "./answers.ts";
import { blocks } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import { cleanEnv, run, type Ran } from "./exec.ts";
import { needPower, usedPower } from "./powers.ts";
import { commandWords, type Lookup, type Project } from "./project.ts";
import type { Repo } from "./repo.ts";
import type { Reviews, Verdict } from "./review.ts";
import type { OwnersYes, Rulings } from "./rulings.ts";
import { ownerParts, type Later } from "./owners-words.ts";
import type { Row, Store } from "./store.ts";
import type { Enter } from "./zone.ts";

/** `run` is given plan or go, the step's name and what it is to be done with. */
export type Steps = Readonly<{ run: string; list: readonly Readonly<{ name: string; about: string }>[] }>;
type Look = Readonly<{ name: string; question: string }>;
type Step = Readonly<{ step: string; what: string; yes: OwnersYes; went?: true; plan?: string }>;

const PLAN_MS = 3 * 60_000, SHOWN = 12_000, KEPT = 400_000, PAST = 12;
/** What a step is done with: plain words and numbers, never a flag, a path or anything a shell would read. */
const PLAIN = /^[a-z0-9][a-z0-9 ,-]{0,3000}$/;
/** An open step or look of this kind. */
const open = (kind: string): string => `select * from effects where kind = '${kind}' and state != 'done'`;

export class Live {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly project: Project;
  private readonly repo: Repo;
  private readonly rulings: Rulings;
  private readonly reviews: Pick<Reviews, "judgeText">;
  private readonly enter: Enter;
  /** Steps that were stopped by hand, so their end is told as that. */
  private readonly stopped = new Map<string, string>();

  constructor(engine: Engine, repo: Repo, rulings: Rulings, reviews: Pick<Reviews, "judgeText">, enter: Enter) {
    this.engine = engine;
    this.store = engine.store;
    this.project = repo.project;
    this.repo = repo;
    this.rulings = rulings;
    this.reviews = reviews;
    this.enter = enter;
  }

  // ---- Asking ----

  private begin(kind: "look" | "live", data: object): string {
    const key = `${kind}:${this.store.one("select count(*) n from effects where kind = ?", kind)!.n + 1}`;
    this.engine.effect(key, kind, "orchestrator", data);
    return key;
  }

  /** Puts a long look in line. It goes on by itself, also after a restart. */
  look(lookup: Lookup, question: string): string {
    return this.store.tx(() => {
      const same = this.store.all(open("look")).find((e) => { const d: Look = JSON.parse(e.data); return d.name === lookup.name && d.question === question; });
      const key = same?.key ?? this.begin("look", { name: lookup.name, question } satisfies Look);
      return `${same ? "It is in line already" : "It runs as soon as there is room"}, as ${key}. It can take from minutes to hours. The result comes to you as a new message, so do not wait for it or ask again. stop_live ends it.`;
    });
  }

  /** Puts one step in line on the owner's yes. Nothing is done before the second reader has agreed. */
  step(name: string, what: string, words: string, card: string, by: string): string {
    return this.store.tx(() => {
      needPower(this.store, "live-steps", by);
      if (!this.steps.some((s) => s.name === name)) throw new Refused([`step is one of ${this.steps.map((s) => s.name).join(", ")}`]);
      const asked = what.trim();
      if (!PLAIN.test(asked)) throw new Refused(["what holds only small letters, numbers, commas and dashes, as live_steps says for each step"]);
      const other = this.store.one(open("live"));
      if (other) throw new Refused([`one live step at a time: ${other.key} (${JSON.parse(other.data).step}) is not done yet`]);
      const yes = this.rulings.yesFor(words, card), key = this.begin("live", { step: name, what: asked, yes } satisfies Step);
      return `In line as ${key}. First the step says what exactly it would do, and a second reader checks that the owner's words cover it. Then it runs by itself and the owner is told. You hear how it ends as a new message, so do not wait or ask again.`;
    });
  }

  /** Ends one that is in line or going on. What it has done already stays done. */
  stop(key: string, by: string): string {
    const row = this.store.one("select key, kind, state from effects where key = ? and kind in ('look', 'live') and state != 'done'", key);
    if (!row) throw new Refused([`${key} is not in line and not going on. live_steps names what is`]);
    this.store.event("live.stopped", key, { by });
    if (row.state === "pending") {
      this.store.run("update effects set state = 'done', ended = ?, outcome = 'stopped' where key = ? and state = 'pending'", this.store.now(), key);
      return `${key} had not begun, and now it does not.`;
    }
    this.stopped.set(key, by);
    this.engine.onStop(key);
    return `${key} is being stopped. What it did before stays done, and what it began elsewhere may go on there. You are told how it stands.`;
  }

  private get steps(): Steps["list"] {
    return this.project.steps?.list ?? [];
  }

  /** The list, what is in line, and how the last ones ended. */
  list(): object {
    const told = (e: Row): object => { const d = JSON.parse(e.data); return { id: e.key, ...(e.kind === "live" ? { step: d.step, with: d.what, ...(d.went ? {} : { not_run: true }) } : { look: d.name, question: d.question }), state: e.state === "done" ? e.outcome : e.state === "pending" ? "in line" : "going on", began: e.began, ended: e.ended }; };
    return { steps: this.steps, now: this.store.all("select * from effects where kind in ('look', 'live') and state != 'done' order by rowid").map(told), last: this.store.all("select * from effects where kind in ('look', 'live') and state = 'done' order by rowid desc limit ?", PAST).map(told) };
  }

  private file(key: string): string {
    return join(this.project.work, "live", `${key.replace(":", "-")}.txt`);
  }

  /** All that one printed, its end first in line when it is long. */
  output(key: string): string {
    if (!/^(?:look|live):\d+$/.test(key)) throw new Refused(["id is one that live_steps names, such as live:3"]);
    if (!existsSync(this.file(key))) throw new Refused([`nothing is kept of ${key}: it has not ended, or never ran`]);
    return readFileSync(this.file(key), "utf8");
  }

  // ---- Doing ----

  private go(command: string, args: readonly string[], key: string, what: string, signal: AbortSignal): Promise<Ran> {
    const [program, ...rest] = commandWords(command);
    return run(program, [...rest, ...args], { cwd: this.project.repo, env: cleanEnv({ HAMLET_RUN: key }), signal, keep: KEPT, about: { what, ref: key } });
  }

  /** Keeps what was printed, and gives the part that fits in a message. */
  private keep(key: string, out: string): string {
    const all = clean(out.trim());
    mkdirSync(join(this.project.work, "live"), { recursive: true });
    writeFileSync(this.file(key), all, { mode: 0o600 });
    return all.length <= SHOWN ? all : `(The start is left out. live_steps with id ${key} has all of it.)\n${all.slice(-SHOWN)}`;
  }

  private tell(text: string): void {
    this.engine.toLead({ by: "harness", text: `[harness] ${text}` });
  }

  /** How a run ended, in one word and in a sentence. */
  private how(key: string, ran: Ran): Readonly<{ outcome: string; said: string }> {
    const by = this.stopped.get(key);
    this.stopped.delete(key);
    if (by !== undefined) return { outcome: "stopped", said: "was stopped by hand" };
    if (ran.stopped) return { outcome: "failed", said: "ran out of time and was stopped" };
    return ran.code === 0 ? { outcome: "ok", said: "ended well" } : { outcome: "failed", said: ran.code === null ? "was ended from outside" : `failed (${ran.code})` };
  }

  async carryLook(effect: Row, signal: AbortSignal): Promise<void> {
    const { name, question }: Look = JSON.parse(effect.data), { key } = effect, lookup = this.project.lookups.find((l) => l.name === name && l.later);
    let outcome = "failed", said: string;
    const leave = lookup ? await this.enter(lookup.later!, false, signal, `Looking up: ${name}`, key) : null;
    try {
      if (!lookup) said = "it is no longer in the settings";
      else if (this.stopped.has(key)) [outcome, said] = ["stopped", "it was stopped by hand before it began"];
      else if (!leave) said = "there was no room for it on the machine in time";
      else {
        const ran = await this.go(lookup.run, [question], key, `Looking up: ${name}`, signal), end = this.how(key, ran);
        outcome = end.outcome;
        said = `it ${end.said}.\n\n${this.keep(key, ran.out)}`;
      }
    } catch (error) {
      said = `it could not be run: ${clean((error as Error).message)}`;
    } finally {
      leave?.(null);
    }
    this.stopped.delete(key);
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(key, () => {
      this.store.event("lookup.ran", "orchestrator", { name, question: clean(question), code: outcome === "ok" ? 0 : 1, later: key });
      this.tell(`The look you started, ${name} for ${question.slice(0, 300)} (${key}): ${said}`);
    }, outcome);
  }

  async carryStep(effect: Row, signal: AbortSignal): Promise<void> {
    const data: Step = JSON.parse(effect.data), { key } = effect, name = `${data.step} ${data.what}`.slice(0, 300), { run: command } = this.project.steps ?? { run: "" };
    const end = (outcome: string, words: string): void => {
      this.stopped.delete(key);
      // Hamlet is stopping: the next start sees how far it was.
      if (signal.aborted && signal.reason?.name === "AbortError") return;
      this.engine.finish(key, () => (this.store.event("live.ended", key, { step: data.step, what: data.what, outcome }), this.tell(words)), outcome);
    };
    // It is never begun a second time by itself: nobody knows how far the first got.
    if (data.went) return end("cut off", `The live step ${name} (${key}) was cut off by a restart of Hamlet and is not begun again by itself. Some of it may be done. Look how it stands, tell the owner now, and run it again only when the owner's yes still covers that.`);
    let begun = false;
    const no = (why: string): void => end("refused", `The live step ${name} (${key}) was not run: ${why}`);
    try {
      const plan = await this.go(command, ["plan", data.step, data.what], key, `Live step: what ${data.step} would do`, AbortSignal.any([signal, AbortSignal.timeout(PLAN_MS)]));
      if (this.stopped.has(key)) return end("stopped", `The live step ${name} (${key}) was stopped by hand before it began.`);
      if (plan.code !== 0) return no(clean(plan.out.trim().slice(-1500)) || "it could not say what it would do");
      const does = clean(plan.stdout.trim()), later = this.rulings.since(data.yes.seq), verdict = await this.read(key, data, does, later, signal);
      if (this.stopped.has(key)) return end("stopped", `The live step ${name} (${key}) was stopped by hand before it began.`);
      if (!verdict.ok) return no(`the second reader does not find that the owner's words cover it: ${verdict.why}\n\nWhat it would do:\n${does}\n\nPut exactly that to the owner with ask_owner, and do not ask for another reading of the same words.`);
      if (signal.aborted) return end("failed", `The live step ${name} (${key}) ran out of time before it began, so nothing was done.`);
      this.store.tx(() => {
        // The owner may have switched it off or written since the reader began.
        needPower(this.store, "live-steps", "orchestrator");
        this.rulings.sameYes(data.yes, later);
        this.store.run("update effects set data = json_set(data, '$.went', json('true'), '$.plan', ?) where key = ?", does, key);
        usedPower(this.store, "live-steps", key, `Began on your yes: ${does.split("\n")[0]}`, { step: data.step, what: data.what, yes: data.yes, reader: verdict.why });
      });
      begun = true;
      const ran = await this.go(command, ["go", data.step, data.what], key, `Live step: ${name}`, signal), { outcome, said } = this.how(key, ran), out = this.keep(key, ran.out);
      end(outcome, `The live step ${name} (${key}) ${said}. Tell the owner how it ended, in one or two plain sentences${outcome === "ok" ? "" : ", and what that leaves"}.\n\nWhat it was to do:\n${does}\n\nWhat it printed:\n${out}`);
    } catch (error) {
      if (error instanceof Refused) return no(error.problems.join("; "));
      if (!begun && this.stopped.has(key)) return end("stopped", `The live step ${name} (${key}) was stopped by hand before it began.`);
      if (!begun) return end("failed", `The live step ${name} (${key}) was not run, and nothing was done: ${clean((error as Error).message)}`);
      end("failed", `The live step ${name} (${key}) ended with a fault: ${clean((error as Error).message)}. See how it stands before anything else.`);
    }
  }

  /** Whether the owner's words cover this very step. The reader is told what they were used for before, since a yes to one run is no yes to the next. */
  private async read(key: string, { yes }: Step, does: string, later: Later, signal: AbortSignal): Promise<Verdict> {
    const uses = this.store.all("select at, data from events where type = 'power.used' and seq > 0 and json_extract(data, '$.power') = 'live-steps' and json_extract(data, '$.yes.seq') = ? order by seq", yes.seq).map((e) => ({ at: e.at, ...JSON.parse(e.data) }));
    return this.reviews.judgeText(key, `A step on the live app runs only on a yes of the owner. Judge whether the owner has said yes to the step below.
${blocks([["What the step does, by its own words", does], ...ownerParts(yes, later), ["What was already run on these same words", uses.map((u) => `- ${new Date(u.at).toISOString()}: ${u.step} ${u.what}`).join("\n")]])}

ok is true only when these words plainly say yes to doing this now, for exactly these things or this part of the app, or to a named group that this plainly belongs to, and nothing the owner wrote since takes it back or puts it off. A yes to building a tool, to a plan as a whole, to something else, a question, a condition that is not known to be met, or words that could be read two ways is not a yes. When it was run on these words before, ok is true only when they plainly cover running it more than once or in parts, and this is not a part that was done. why: one or two plain sentences.`, signal);
  }
}
