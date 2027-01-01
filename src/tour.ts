// What the owner is asked about a screen. Its agent says in plain words what the screen is, and asks about things on it, one at a
// time. The preview points at each thing and asks beside it, so nobody has to guess what a comment is wanted on.
import { asleep } from "./awake.ts";
import { Refused, type Engine } from "./engine.ts";
import type { Looks } from "./look.ts";

/** One question. `on` names the thing it is about, and `answers` starts with how it is built now. */
export type Question = Readonly<{ path: string; on: string; ask: string; answers?: readonly string[] }>;
type Kept = Question & Readonly<{ answer?: string; comment?: number }>;
export type Tour = Readonly<{ about: string; items: readonly Kept[] }>;

const MOST = 5;
export const RIGHT = "Looks right";

const text = (description: string) => ({ type: "string", description });
export const ABOUT = "one or two plain sentences for someone who uses the app and has not followed this work: what this screen is and what is different on it now. If nothing looks different, say what to notice, such as that it opens faster";
export const QUESTIONS = {
  type: "array", minItems: 1, maxItems: MOST,
  description: "what is really open about how this screen looks, feels or reads, the most important first. Ask only what looking at it can answer, and only where another answer would change what you build. Never ask whether it still looks the same, or whether the code or the figures are right",
  items: {
    type: "object", additionalProperties: false, required: ["path", "on", "ask"],
    properties: {
      path: text("the page it is on, such as /reports?site=1"), on: text("the thing it is about: the words on it exactly as the screen shows them, or a CSS selector when it has none. The owner sees a ring around it"),
      ask: text("one plain question about that thing, which makes sense with only the screen in sight. No file, task or code names"),
      answers: { type: "array", items: { type: "string" }, description: `two to four short answers, how it is built now first. Left out, the owner can press "${RIGHT}" or write` },
    },
  },
};

const short = (s: unknown, most: number): boolean => typeof s === "string" && s.trim() !== "" && s.length <= most;
function problemsOf(about: unknown, items: unknown): string[] {
  if (!short(about, 400)) return ["about is missing or over 400 characters"];
  if (!Array.isArray(items) || items.length === 0 || items.length > MOST) return [`ask 1 to ${MOST} questions`];
  return items.flatMap((q, i) => [
    ...(short(q?.path, 500) && /^\/(?![/\\])/.test(q.path) ? [] : ["path is a page of this site, such as /reports"]), ...(short(q?.on, 200) ? [] : ["on is missing or too long"]),
    ...(short(q?.ask, 300) && q.ask.trim().endsWith("?") ? [] : ["ask is one question of at most 300 characters, ending in a question mark"]),
    ...(q?.answers === undefined || (Array.isArray(q.answers) && q.answers.length >= 2 && q.answers.length <= 4 && new Set(q.answers).size === q.answers.length && q.answers.every((a: unknown) => short(a, 100))) ? [] : ["answers is two to four different short answers"]),
  ].map((p) => `question ${i + 1}: ${p}`));
}

export function tourOf(engine: Engine, task: string): Tour | null {
  const row = engine.store.one("select about, items from tours where task = ?", task);
  return row ? { about: row.about, items: JSON.parse(row.items) } : null;
}

const keep = (engine: Engine, task: string, { about, items }: Tour): void =>
  void engine.store.run("insert into tours (task, about, items, at) values (?, ?, ?, ?) on conflict do update set about = excluded.about, items = excluded.items, at = excluded.at", task, about, JSON.stringify(items), engine.store.now());

/** Keeps what the owner is to be asked, once every thing it points at was found on its page. A question asked before keeps its answer. */
export async function show(engine: Engine, looks: Looks, task: string, about: unknown, items: unknown): Promise<string> {
  const problems = problemsOf(about, items);
  if (problems.length > 0) throw new Refused(problems);
  if (!engine.store.one("select 1 from tasks where id = ? and attempt > 0", task)) throw new Refused([`${task} has not been started, so there is nothing to see`]);
  const asked = (items as Question[]).map(({ path, on, ask, answers }) => ({ path, on, ask, ...(answers ? { answers } : {}) }));
  const missing = await looks.missing(task, asked);
  if (missing.length > 0) throw new Refused(missing.map((n) => `question ${n + 1}: nothing in sight on ${asked[n].path} is "${asked[n].on}". Give words that are on the page when it opens, or a selector`));
  engine.store.tx(() => {
    const before = tourOf(engine, task)?.items ?? [];
    const same = (a: Question) => (b: Question): boolean => b.ask === a.ask && b.on === a.on && b.path === a.path;
    keep(engine, task, { about: String(about), items: asked.map((q) => ({ ...before.find(same(q)), ...q })) });
    // The questions this replaces are in no table any more, so the event is what remembers them.
    engine.store.event("tour.made", task, { questions: asked.length, items: asked, gone: before.filter((b) => !asked.some(same(b))) });
  });
  return `The owner will be asked ${asked.length === 1 ? "this" : `these ${asked.length} questions`} on the screen itself.`;
}

/** Every question on a screen that still waits for the owner, for whoever sorts them. */
export function waiting(engine: Engine): object[] {
  return engine.store.all("select t.id, t.title, t.state, c.state car from tours r join tasks t on t.id = r.task left join cars c on c.task = t.id order by r.at").filter((t) => !settled(engine, t.id)).map((t) => {
    const { about, items } = tourOf(engine, t.id)!;
    return { task: t.id, title: t.title, state: t.car === "landed" ? "live" : t.state, about, questions: items.flatMap((q, i) => (q.answer === undefined ? [{ n: i + 1, about: `${q.on} on ${q.path}`, ask: q.ask, ...(q.answers ? { answers: q.answers } : {}) }] : [])) };
  }).filter((t) => t.questions.length > 0);
}

/** Closes the questions on a screen that are not the owner's, with what was decided. `mine` are the numbers of those that stay. */
export function closeQuestions(engine: Engine, task: string, mine: readonly number[], why: string): string {
  return engine.store.tx(() => {
    const tour = tourOf(engine, task);
    if (!tour) throw new Refused([`${task} asks nothing on a screen`]);
    if (mine.some((n) => tour.items[n - 1] === undefined)) throw new Refused([`${task} has questions 1 to ${tour.items.length}`]);
    const state = engine.store.one("select state from tasks where id = ?", task)!.state;
    if (["running", "waiting", "checking"].includes(state) && !asleep(engine.store)) throw new Refused([`${task} is still being built, and the owner wants a say in how a screen looks while it is. Leave its questions to the owner`]);
    if (why.trim() === "") throw new Refused(["say how those that close are settled, and why"]);
    const gone = tour.items.filter((q, i) => q.answer === undefined && !mine.includes(i + 1)), left = tour.items.filter((q) => !gone.includes(q));
    if (gone.length === 0) throw new Refused(["none of its open questions would close"]);
    if (left.length > 0) keep(engine, task, { ...tour, items: left });
    else engine.store.run("delete from tours where task = ?", task);
    engine.store.event("tour.closed", task, { gone, why });
    return `${gone.length} closed, ${left.filter((q) => q.answer === undefined).length} left for the owner.`;
  });
}

/** The owner wants no card for this screen. It comes back only with a question that was not on it then. */
export function dismiss(engine: Engine, task: string): void {
  const items = tourOf(engine, task)?.items;
  if (!items) throw new Refused([`${task} asks nothing on a screen`]);
  engine.store.event("tour.dismissed", task, { asks: items.map((q) => q.ask) });
}

/** Nothing on this screen waits for the owner: its work was dropped, every question is answered, or the owner has dismissed it or commented on it since it was last asked about. */
export function settled(engine: Engine, task: string): boolean {
  const items = tourOf(engine, task)?.items ?? [];
  if (items.length > 0 && items.every((q) => q.answer !== undefined)) return true;
  if (engine.store.one("select 1 from tasks where id = ? and state = 'dropped'", task)) return true;
  const gone = engine.store.one("select data from events where type = 'tour.dismissed' and ref = ? order by seq desc limit 1", task);
  const dismissed: readonly string[] = gone ? JSON.parse(gone.data).asks : [];
  if (items.length > 0 && items.every((q) => q.answer !== undefined || dismissed.includes(q.ask))) return true;
  const asked = engine.store.one("select max(at) at from events where type = 'tour.made' and ref = ?", task)!.at ?? 0;
  // An answer that asks for a change is a comment too, and leaves the other questions open.
  const answers = items.map((q) => q.comment);
  return engine.store.all("select id from comments where task = ? and at >= ?", task, asked).some((c) => !answers.includes(c.id));
}

/** Whether an answer leaves the screen as it is, so its agent has nothing to do. */
export const leaves = (q: Question, answer: string): boolean => answer === (q.answers?.[0] ?? RIGHT);

/** Notes the owner's answer, with the comment it became when something is to change. Without one its agent is only told, or it would take the
    question for open and ask again. */
export function answered(engine: Engine, task: string, n: number, answer: string, comment?: number): void {
  const tour = tourOf(engine, task)!;
  const q = tour.items[n], item: Kept = { path: q.path, on: q.on, ask: q.ask, ...(q.answers ? { answers: q.answers } : {}), answer, ...(comment === undefined ? {} : { comment }) };
  keep(engine, task, { ...tour, items: tour.items.map((other, i) => (i === n ? item : other)) });
  engine.store.event("tour.answered", task, { question: n + 1, changes: comment !== undefined, item });
  if (comment === undefined) engine.tell(task, `The owner answered your question on the screen, and nothing is to change for it. Do not ask it again.\nYou asked, about "${q.on}" on ${q.path}: ${q.ask}\nThe owner's answer: ${answer}`);
}
