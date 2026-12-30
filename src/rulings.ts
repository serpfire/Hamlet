// How a change held for what it does gets settled without a press from the owner, and never by one model alone. Either the
// orchestrator says why it does none of what is the owner's, or it points to words the owner wrote, which code finds in the chat. In both
// a second reader, who sees the change itself, has to agree. A finding a builder disputes gets its second opinion here too.
import { coreOf, flagsOf, inCore, printOf, said, type Flag } from "./asks.ts";
import { blocks } from "./blocks.ts";
import { Refused, type Engine } from "./engine.ts";
import { ownerParts, since, spokeAfter, type Later } from "./owners-words.ts";
import { needPower, usedPower } from "./powers.ts";
import type { Queue } from "./queue.ts";
import type { Repo } from "./repo.ts";
import type { Reviews, Verdict } from "./review.ts";
import { LEADS, OWNERS, PARTS } from "./rule.ts";
import type { Row, Store } from "./store.ts";
import { isRelay, LONGEST, named, split, unquoted } from "./who.ts";

/** Named anew whenever changes in line have to be read again. */
const RULE = "2026-12-23c";
/** How a note began under the rule that held a change for the name of a file. */
const OLD_NOTE = "This change touches something you asked to approve first";
const flat = (text: string): string => text.replace(/[*_`>]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
/** `by` is who passed the words on, when that was not the owner in this chat, `card` the question they answered, and `seq` the event that holds them. */
type Words = Readonly<{ words: string; before: string; by?: string; card?: string; seq?: number }>;

/** A yes of the owner's to something that is no change in the queue: the owner's words, what they answered, and the event that holds them. */
export type OwnersYes = Readonly<{ seq: number; at: number; words: string; before: string; card?: string }>;
/** What this refuses, or null. */
function refusalOf(act: () => void): string | null {
  try {
    act();
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

export class Rulings {
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly queue: Queue;
  private readonly repo: Repo;
  private readonly reviews: Reviews;

  constructor(engine: Engine, queue: Queue, repo: Repo, reviews: Reviews) {
    this.engine = engine;
    this.store = engine.store;
    this.queue = queue;
    this.repo = repo;
    this.reviews = reviews;
    queue.onHeld = (task) => this.held(task);
    engine.onAnswer = (decision, answer, by) => this.answered(decision, answer, by);
  }

  private newest(): number {
    return this.store.one("select coalesce(max(seq), 0) seq from events")!.seq;
  }

  /** When the change was planned. What the owner wrote from then on may be about it: while it was built, once it was held, and what no turn has
      read yet. Where words have no date of their own, a no may so be older than they are. Then the reader holds the change and the owner is asked. */
  private plannedAt(task: string): number {
    return this.store.one("select min(e.seq) seq from events e join tasks t on t.swarm = e.ref where t.id = ? and e.type = 'swarm.created'", task)?.seq ?? 0;
  }

  /** `seq` is where what the owner has written since begins. A reading that is asked for again keeps it, so that no line of the owner's between the two is missed. */
  private queueJudge(ref: string, data: object): void {
    const n = this.store.one("select count(*) n from effects where kind = 'judge' and ref = ?", ref)!.n + 1;
    const now = this.newest();
    this.engine.effect(`judge:${ref}:${n}`, "judge", ref, { seq: this.plannedAt(ref), ...data, after: now });
  }

  /** The orchestrator hears of a held change once, with what holds it. Words of the owner's given before for this task are tried first. */
  private held(task: string): void {
    const words = this.store.setting(`words.${task}`);
    if (words !== null) return this.queueJudge(task, { what: "yes", ...JSON.parse(words) });
    this.tell(`${task} is finished and held, because of what it does:\n${this.lines(task)}\n\nSettle it now. Look at the change with read_task first.\n- the owner has said yes to it already, in this chat: release_on_yes, with the owner's own words.\n- It does none of what is the owner's (${LEADS} are yours): clear_change, with why. A second reader checks that.\n- Otherwise: ask_owner about this task, with it in \`covers\`. Ask about changes that belong together in one question.`);
  }

  private lines(task: string): string {
    return this.queue.flags(task).map((f) => `- ${f.path === "" ? "" : `${f.path}: `}${f.why}${Object.hasOwn(PARTS, f.part) ? ` (${f.part})` : ""}${f.clear ? "" : ". Only the owner can settle this one"}`).join("\n");
  }

  private tell(text: string): void {
    this.engine.toLead({ by: "harness", text: `[harness] ${text}` });
  }

  private needHeld(task: string): Flag[] {
    const car = this.store.one("select state from cars where task = ?", task), flags = this.queue.flags(task);
    if (car?.state !== "held") throw new Refused([`${task} is ${car ? car.state : "not in the queue"}, not held`]);
    if (flags.length === 0) throw new Refused([`${task} does nothing that is the owner's: use release_change`]);
    if (this.store.one("select 1 from effects where kind = 'judge' and ref = ? and state != 'done'", task)) throw new Refused([`a second reader is on ${task} now. You are told what it says`]);
    return flags;
  }

  /** The orchestrator says a held change does none of what is the owner's. */
  clear(task: string, why: string, by = "orchestrator"): string {
    return this.store.tx(() => {
      const firm = this.needHeld(task).filter((f) => !f.clear);
      if (firm.length > 0) throw new Refused([`only the owner can settle this: ${said(firm)}. Use ask_owner, or release_on_yes when the owner has said yes to it`]);
      if (why.trim().length < 20) throw new Refused(["say why it does none of what is the owner's, from what the change itself does"]);
      this.queueJudge(task, { what: "clear", why, by });
      return "A second reader checks it now. If it agrees, the change goes in line by itself. If not, you are told.";
    });
  }

  /** The owner's line in the chat that holds these words, the newest first, with what the owner was answering. */
  private found(words: string): Readonly<{ seq: number; line: Words }> {
    const wanted = flat(words);
    if (wanted === "") throw new Refused(["give the owner's words exactly as they stand in the chat"]);
    const lines = this.store.all("select seq, data from events where ref = 'orchestrator' and type = 'chat.line' and json_extract(data, '$.from') = 'owner' order by seq desc");
    // What the owner writes beside one thing on the Progress screen has the page's name for it above. That name is not the owner's word, and
    // may even be the orchestrator's, so it goes with what was answered and never with the answer.
    const line = lines.flatMap((l) => { const one = split(l.data); return one === null ? [] : [{ seq: l.seq as number, ...one }]; }).find((l) => flat(unquoted(l.text)).includes(wanted));
    if (!line) throw new Refused(["The owner has written no such words in this chat. What a session or you wrote does not count, and neither does what you remember"]);
    if (line.text.length > LONGEST) throw new Refused([`that message of the owner's is longer than ${LONGEST} letters, so a second reader would see a part of it only. Put it to the owner with ask_owner`]);
    // A yes there answers what was last said about that one thing, and never a question about another.
    const before = this.store.one("select data from events where ref = 'orchestrator' and type = 'chat.reply' and seq < ? and json_extract(data, '$.from') is null and (? is null or json_extract(data, '$.on') = ?) order by seq desc limit 1", line.seq, line.on, line.on);
    return { seq: line.seq, line: { seq: line.seq, words: line.text, before: [line.about && `The owner wrote this on the Progress screen, beside:\n${line.about}`, before ? String(JSON.parse(before.data).text) : ""].filter(Boolean).join("\n\n").slice(0, 6000) } };
  }

  /** The owner's own words in the chat, or the owner's answer to a card on the page, for something other than a held change. Only one of the two. */
  yesFor(words: string, card: string): OwnersYes {
    if ((words === "") === (card === "")) throw new Refused(["give either words, what the owner wrote in this chat, or card, the card the owner answered"]);
    if (card === "") {
      const { seq, line } = this.found(words);
      return { seq, at: this.store.one("select at from events where seq = ?", seq)!.at, words: line.words, before: line.before };
    }
    const d = this.store.one("select * from decisions where id = ?", card);
    if (!d) throw new Refused([`no card ${card}`]);
    if (!this.ownerAnswered(d)) throw new Refused([`${card} was not answered by the owner on the page, and only that counts`]);
    const seq = this.answeredAt(card), effects: string[] = JSON.parse(d.effects ?? "[]");
    return { seq, at: this.store.one("select at from events where seq = ?", seq)!.at, words: d.answer, card, before: `${d.question}\n\nWhat each option does:\n${(JSON.parse(d.options) as string[]).map((o, i) => `- ${o}${effects[i] ? `: ${effects[i]}` : ""}`).join("\n")}`.slice(0, 6000) };
  }

  /** Refuses when a card has been answered otherwise since, or the owner has written a line that this second reader was not shown: `to` is
      how far its own `since` went. */
  sameYes(yes: OwnersYes, { to }: Later): void {
    if (yes.card && (this.answeredAt(yes.card) !== yes.seq || this.store.one("select answer from decisions where id = ?", yes.card)?.answer !== yes.words)) throw new Refused([`The owner has answered ${yes.card} otherwise since`]);
    if (spokeAfter(this.store, Math.max(yes.seq, to))) throw new Refused(["The owner has written something while this was looked at. Read it first, and ask for the step again if it still holds"]);
  }

  since(seq: number): Later {
    return since(this.store, seq);
  }

  /** A yes from before the owner's last no lets nothing go. */
  private needNewer(task: string, seq: number): void {
    if (this.store.one("select 1 from events where seq > ? and ref = ? and type = 'change.refused'", seq, task)) throw new Refused([`The owner has said no to ${task} since those words. Only a newer yes lets it go`]);
  }

  /** The same for a card a session answers with a line of the owner's in this chat, when that answer lets its changes go. */
  needNewerCard(card: string, answer: unknown, line: number): void {
    const d = this.store.one("select go, covers from decisions where id = ?", card);
    if (d && d.go !== null && answer === d.go) JSON.parse(d.covers ?? "[]").forEach(({ task }: { task: string }) => this.needNewer(task, line));
  }

  /** Lets every one of these changes go on the owner's own words, each once a second reader finds that they cover it. */
  onYes(tasks: readonly string[], words: string, by = "orchestrator"): string {
    return this.store.tx(() => {
      if (tasks.length === 0) throw new Refused(["name the changes it covers"]);
      const { seq, line: said } = this.found(words), line: Words = { ...said, ...(isRelay(by) ? { by } : {}) };
      tasks.forEach((t) => this.needNewer(t, seq));
      const held = tasks.filter((t) => this.store.one("select 1 from cars where task = ? and state = 'held'", t));
      const unknown = tasks.filter((t) => !this.store.one("select 1 from tasks where id = ?", t));
      if (unknown.length > 0) throw new Refused(unknown.map((t) => `no task ${t}`));
      held.forEach((t) => this.needHeld(t));
      // Kept with the task, so a change that is sent back and altered, or is not finished yet, is judged by the same words.
      tasks.forEach((t) => this.store.set(`words.${t}`, JSON.stringify(line)));
      held.forEach((t) => this.queueJudge(t, { what: "yes", ...line }));
      return `Found. ${held.length === 0 ? "None of them is held now" : `A second reader checks now that the owner's words cover ${held.length === 1 ? "this change" : `each of the ${held.length} held changes`}`}${held.length < tasks.length ? ", and the rest are judged by the same words when they are finished" : ""}.`;
    });
  }

  passedOn(task: string, words: string, by: string, line: number | null = null): string {
    return this.store.tx(() => {
      if (line !== null) this.needNewer(task, line);
      this.needHeld(task);
      const kept = { words, before: "", by, seq: line ?? this.plannedAt(task) };
      this.store.set(`words.${task}`, JSON.stringify(kept));
      this.queueJudge(task, { what: "yes", ...kept });
      return "A second reader checks now that these words cover the change. Then it goes in line by itself.";
    });
  }

  /** The orchestrator lets a held change go on an answer the owner gave to a card about related work. Only a card that the owner answered on the page
      counts, and only for the same part of the rule. A second reader has to find that the change does what that card described. */
  onCard(task: string, card: string, why: string, by: string): string {
    return this.store.tx(() => {
      needPower(this.store, "card-answers", by);
      const flags = this.needHeld(task), d = this.store.one("select * from decisions where id = ?", card);
      if (!d) throw new Refused([`no card ${card}`]);
      if (!this.ownerAnswered(d)) throw new Refused([`${card} was not answered by the owner on the page${d.answer === null ? ": it is still open" : d.by === "owner" ? ", as far as the records show" : ""}. Only that counts`]);
      this.needNewer(task, this.answeredAt(card));
      if (d.go !== null && d.answer !== d.go) throw new Refused([`The owner did not pick the answer to ${card} that lets anything go`]);
      const other = flags.filter((f) => f.part !== d.part);
      if (other.length > 0 || !Object.hasOwn(PARTS, d.part ?? "")) throw new Refused([`that card was about ${d.part ?? "no part of the rule"}, and this change also does something else that is the owner's: ${said(other.length > 0 ? other : flags)}. Ask about it with ask_owner`]);
      if (why.trim().length < 20) throw new Refused(["why says how this change does what that card described"]);
      const print = this.store.one("select print from commits where task = ?", task)?.print ?? null;
      this.queueJudge(task, { what: "card", card, seq: this.answeredAt(card), print, words: d.answer, before: [d.question, `What each option does:\n${(JSON.parse(d.effects ?? "[]") as string[]).map((e, i) => `- ${JSON.parse(d.options)[i]}: ${e}`).join("\n")}`, d.checked ?? ""].join("\n\n"), why });
      return `A second reader checks now that this change does what ${card} described. If it does, the change goes in line by itself. If not, you are told.`;
    });
  }

  /** Whether the answer that stands was pressed on the owner's own page. One from before that was kept does not count. */
  private ownerAnswered(d: Row): boolean {
    if (d.by !== "owner" || !d.answer) return false;
    return this.store.one("select json_extract(data, '$.by') by from events where ref = ? and type = 'decision.channel' and seq < ? order by seq desc limit 1", d.id, this.answeredAt(d.id))?.by === "owner";
  }

  /** Why this is no longer the change that was held against a card, or null. It may have been sent back and altered before the reader began. */
  private notAsAsked(task: string, { card, print }: Readonly<{ card: string; print: string | null }>): string | null {
    const part = this.store.one("select part from decisions where id = ?", card)?.part, other = this.queue.flags(task).filter((f) => f.part !== part);
    if (other.length > 0) return `it also does something else that is the owner's by now: ${said(other)}`;
    return (this.store.one("select print from commits where task = ?", task)?.print ?? null) === print ? null : "it was changed since you asked. Look at it again first";
  }

  private answeredAt(card: string): number {
    return this.store.one("select seq from events where ref = ? and type in ('decision.answered', 'decision.changed') order by seq desc limit 1", card)?.seq ?? 0;
  }

  /** The owner picked an answer. When it is the one that lets changes go, those that are still what the owner was asked about go at once. */
  private answered(decision: Row, answer: string, by: string): void {
    const covers: readonly { task: string; print: string | null; core?: string | null }[] = JSON.parse(decision.covers ?? "[]");
    // What the orchestrator had let go on this very answer is held again, unless it is live.
    if (decision.answer !== null && decision.answer !== answer) this.store.all("select distinct ref from events where type = 'change.settled' and seq > 0 and json_extract(data, '$.card') = ?", decision.id).forEach(({ ref }) => {
      if (this.queue.takeYesBack(ref, by, "orchestrator") === "too late") this.tell(`${decision.id} was answered otherwise now, and ${ref} went live or is on its way there on the answer before. Tell the owner now, and ask whether it is to be undone.`);
    });
    if (decision.go === null) return;
    if (answer !== decision.go) return covers.forEach(({ task }) => this.noAfterAll(task, decision.id, by));
    for (const { task, print, core } of covers) {
      const has = this.store.one("select print, core from commits where task = ?", task), now = has?.print ?? null, car = this.store.one("select state from cars where task = ?", task)?.state;
      // The same change, or one that differs in its test files alone and in nothing that holds it.
      const same = now !== null && (now === print || (has!.core !== null && has!.core === core && this.queue.flags(task).every(inCore)));
      if (!isRelay(by) && car === "held" && same) this.let(task, "owner", `answered "${answer}" to: ${decision.question.split("\n")[0]}`);
      else if (car !== "landed") {
        // It was not finished then, or has changed since, so a second reader sees whether the answer still covers it.
        const words = { words: answer, before: `${decision.question}\n\n${decision.effects ? `What each option does: ${(JSON.parse(decision.effects) as string[]).join(" / ")}` : ""}`, ...(isRelay(by) ? { by } : {}), card: decision.id, seq: isRelay(by) ? Math.min(this.answeredAt(decision.id), this.plannedAt(task)) : this.answeredAt(decision.id) };
        this.store.set(`words.${task}`, JSON.stringify(words));
        if (car === "held") this.queueJudge(task, { what: "yes", ...words });
      }
    }
  }

  /** The answer to a card is not the one that lets this go, though there may have been a yes before, to the card or in words. The owner's own no
      ends every earlier yes, and one that was passed on ends those that were passed on. */
  private noAfterAll(task: string, card: string, by: string): void {
    const words = JSON.parse(this.store.setting(`words.${task}`) ?? "{}");
    if (by === "owner" || words.card === card || isRelay(words.by ?? "")) this.store.set(`words.${task}`, null);
    if (by === "owner") this.store.event("change.refused", task, { card, by });
    this.store.run("update effects set state = 'done', ended = ?, outcome = 'stopped' where kind = 'judge' and ref = ? and state = 'pending' and coalesce(json_extract(data, '$.what'), '') != 'finding' and (? = 'owner' or json_extract(data, '$.card') = ? or json_extract(data, '$.by') glob 'relay:*')", this.store.now(), task, by, card);
    const now = this.queue.takeYesBack(task, by);
    if (now === "too late") this.tell(`${card} was answered by ${named(by)} otherwise than before, and ${task} went live or is on its way there on that. If it gets no further it is held. Tell the owner now, and ask whether it is to be undone.`);
  }

  private let(task: string, by: string, words: string, more: object = {}): void {
    this.queue.settleFlags(task, by, words);
    this.store.run("update cars set state = 'queued', note = '' where task = ? and state = 'held'", task);
    this.store.event("change.settled", task, { by, words, ...more });
    this.queue.next();
  }

  /** Asks someone who did not raise a finding whether the evidence against it holds. */
  second(finding: number, evidence: string): string {
    return this.store.tx(() => {
      const f = this.store.one("select * from findings where id = ?", finding);
      if (!f || !["proven", "unproven"].includes(f.state)) throw new Refused([`finding ${finding} is ${f ? `already ${f.state}` : "not there"}`]);
      const row = this.store.one("select t.state, c.sha from tasks t join commits c on c.task = t.id where t.id = ?", f.task);
      if (row?.state !== "failed") throw new Refused([`${f.task} is ${row?.state}: its own agent answers findings while it is being worked on`]);
      if (evidence.trim().length < 20) throw new Refused(["say what in the code or in a run shows it is wrong"]);
      this.store.run("update findings set answer = ? where id = ?", evidence, finding);
      this.queueJudge(f.task, { what: "finding", finding });
      return "A second reviewer reads it now. You are told what it says.";
    });
  }

  async carry(effect: Row, signal: AbortSignal): Promise<void> {
    const task = effect.ref as string, data = JSON.parse(effect.data), commit = this.store.one("select sha, print, base from commits where task = ?", task);
    // What the owner has written since the words this rests on, or since it was asked for, is shown to the reader too.
    const later = this.since(data.seq ?? data.after ?? 0);
    let verdict: Verdict | null = null, trouble = "";
    try {
      if (!commit) throw new Error("its change is not there any more");
      verdict = data.what === "finding" ? await this.reviews.second(task, this.store.one("select * from findings where id = ?", data.finding)!, signal)
        : await this.reviews.judge(task, commit.sha, data.what === "clear" ? this.askClear(task, data.why, later) : data.what === "card" ? this.askCard(task, data, later) : this.askYes(task, data, later), signal);
    } catch (error) {
      trouble = (error as Error).message;
    }
    if (signal.aborted && signal.reason?.name === "AbortError") return;
    this.engine.finish(effect.key, () => {
      this.store.event("judge.ended", task, { what: data.what, ok: verdict?.ok ?? null, why: verdict?.why ?? trouble });
      const now = this.store.one("select print from commits where task = ?", task)?.print;
      if (data.what === "finding") return this.findingJudged(task, data.finding, verdict, trouble);
      if (this.store.one("select state from cars where task = ?", task)?.state !== "held") return;
      // The owner may have said no while this was read, or a card may have been answered otherwise, which takes the words away that were passed on.
      if (this.store.one("select 1 from events where seq > ? and ref = ? and type = 'change.refused'", data.after ?? 0, task)) return this.held(task);
      if (isRelay(data.by ?? "") && this.store.setting(`words.${task}`) === null) return this.held(task);
      if (data.card && this.store.one("select answer from decisions where id = ?", data.card)?.answer !== data.words) return this.held(task);
      if (now !== commit?.print) return this.held(task);
      // A line that came while it was read may take the yes back, so it is read once more with that line.
      if (verdict?.ok && spokeAfter(this.store, later.to)) return this.queueJudge(task, data);
      if (verdict?.ok && data.what === "card") {
        // The owner may have switched the power off while this was read, and others may have used up the day.
        const no = refusalOf(() => needPower(this.store, "card-answers", "orchestrator")) ?? this.notAsAsked(task, data);
        if (no !== null) return this.tell(`${task} stays held, though the second reader agrees that ${data.card} covers it: ${no}`);
        const words = `The owner's answer to ${data.card} covers it: “${data.words}”. ${data.why}`;
        usedPower(this.store, "card-answers", task, words, { card: data.card });
        return this.let(task, "orchestrator", `${words}\nThe second reader: ${verdict.why}`, { card: data.card });
      }
      if (verdict?.ok) return this.let(task, data.by ?? (data.what === "yes" ? "owner" : "orchestrator"), data.what === "yes" ? data.words : `${data.why}\nThe second reader: ${verdict.why}`);
      // Words that do not cover it are not tried again each time it is altered.
      if (data.what === "yes" && verdict) this.store.set(`words.${task}`, null);
      this.tell(verdict ? `${task} stays held. The second reader does not agree that ${data.what === "yes" ? "The owner's words cover it" : data.what === "card" ? `The owner's answer to ${data.card} covers it` : "it does none of what is the owner's"}: ${verdict.why}\n\nPut it to the owner with ask_owner, or send it back to be changed. Do not ask for another reading of the same thing.` : `${task} stays held: the second reader could not be asked (${trouble}). Try once more later.`);
    }, verdict === null ? "failed" : verdict.ok ? "ok" : "found problems");
  }

  private findingJudged(task: string, finding: number, verdict: Verdict | null, trouble: string): void {
    if (verdict?.ok) this.store.run("update findings set state = 'answered', verdict = ? where id = ?", `a second reviewer: ${verdict.why}`, finding);
    const left = this.store.one("select count(*) n from findings where task = ? and shadow = 0 and state in ('proven','unproven')", task)!.n;
    const again = verdict?.ok === true && left === 0 && this.engine.recheck(task);
    this.tell(`Finding ${finding} on ${task}: ${verdict === null ? `the second reviewer could not be asked (${trouble})` : `${verdict.ok ? "the second reviewer agrees that it is wrong" : "the second reviewer finds that it stands"}: ${verdict.why}`}${again ? "\n\nNothing else is open on it, so it goes on by itself." : left > 0 ? `\n\n${left} still open.` : ""}`);
  }

  private askClear(task: string, why: string, later: Later): string {
    return `Some things are only for the owner to decide:
${OWNERS}

These are not: ${LEADS}.

This change was held because of what is below. The one who planned it says it does none of what is the owner's. Judge that from the change and the code around it, and not from what is said of it.

${blocks([["What held it", this.lines(task)], ["What the planner says", why], ...ownerParts(null, later)])}

ok is true only when the owner has not asked since to hold this back, and you are sure that, once this is live, nobody can reach more than before, nobody signs in another way, no data that is there is altered or deleted, no price, plan, trial or cost changes, and no website or its data passes to someone else. When you are not sure, ok is false. why: one or two plain sentences on what the change does that decides it.`;
  }

  private askYes(task: string, said: Words, later: Later): string {
    return `This change is held until the owner says yes to it. Judge whether the owner already has. Below are what holds it, the words the owner wrote, and what the owner was answering.

${blocks([["What holds it", this.lines(task)], ...ownerParts(said, later)])}

ok is true only when these words plainly say yes to what this change does, or to a named group it clearly belongs to, the change does nothing of that kind beyond it, and nothing the owner wrote since takes it back or puts it off. A yes to something else, a question, a condition that is not met, or words that could be read two ways is not a yes. why: one or two plain sentences.`;
  }

  private askCard(task: string, said: Words & { why: string }, later: Later): string {
    return `This change is held until the owner says yes to it. The owner answered a question about other, related work. The one who planned this change says that the answer covers this change too. Judge that from the change and the code around it, and not from what is said of it.

${blocks([["What holds it", this.lines(task)], ["What the planner says", said.why], ...ownerParts(said, later)])}

ok is true only when that answer is a plain yes to exactly the kind of thing this change does, for the same data, people or costs, and the change does nothing of what is the owner's beyond what the question described, and nothing the owner wrote since takes it back or puts it off. That it is alike, follows from it or would surely be wanted is not enough. When you are not sure, ok is false. why: one or two plain sentences.`;
  }

  /** Changes that were finished before their own content was read are read now. One that was held only for the name of a file goes on. */
  async refresh(): Promise<void> {
    if (this.repo.project.asks === null) return;
    // What was read by an earlier rule is read again. A yes that was given stays, since it is kept by what the change is.
    if (this.store.setting("asks.rule") !== RULE) this.store.tx(() => {
      // One that the rule held is marked as such, so it goes on if the rule no longer holds it. One held by hand keeps its own words.
      this.store.all("select c.task, c.note from cars c join commits m on m.task = c.task where c.state = 'held' and m.asks is not null").filter((c) => c.note !== "" && c.note === said(this.queue.flags(c.task))).forEach((c) => this.store.run("update cars set note = ? where task = ?", OLD_NOTE, c.task));
      this.store.run("update commits set asks = null where asks is not null and task in (select task from cars where state in ('held','queued'))");
      this.store.set("asks.rule", RULE);
    });
    const old = this.store.all("select c.task, c.sha, c.base from commits c join cars r on r.task = c.task where c.asks is null and r.state in ('held','queued')");
    const still: string[] = [], free: string[] = [];
    for (const { task, sha } of old) {
      const files = await this.repo.diff(`${sha}^`, sha), flags = await flagsOf(this.repo.project, this.repo, `${sha}^`, sha, files);
      this.store.tx(() => {
        this.store.run("update commits set asks = ?, print = ?, core = ? where task = ? and sha = ? and asks is null", JSON.stringify(flags), printOf(files), coreOf(files), task, sha);
        const car = this.store.one("select state, note from cars where task = ?", task)!;
        const holds = this.queue.flags(task).length > 0;
        if (car.state === "queued" && holds) this.store.run("update cars set state = 'held', note = ? where task = ?", said(this.queue.flags(task)), task);
        else if (car.state !== "held" || !car.note.startsWith(OLD_NOTE)) return;
        else if (holds) this.store.run("update cars set note = ? where task = ?", said(this.queue.flags(task)), task);
        else return this.store.run("update cars set state = 'queued', note = '' where task = ?", task), this.store.event("change.settled", task, { by: "rule", words: "it does nothing that is the owner's" }), void free.push(task);
        still.push(task);
      });
    }
    this.store.tx(() => {
      if (still.length > 0) this.tell(`The rule for what is held has changed: a change is held for what it does, and no longer for the name of a file. ${free.length > 0 ? `These went in line by themselves: ${free.join(", ")}. ` : ""}These are still held:\n${still.map((t) => `${t}\n${this.lines(t)}`).join("\n")}\n\nSettle each one. The owner may have said yes to some already: release_on_yes. Those that do none of what is the owner's: clear_change. Put the rest to the owner with ask_owner, those that belong together in one question.`);
      this.queue.next();
    });
  }
}
