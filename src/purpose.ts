// What a reviewer is told a piece of work is for: what its planner wrote, what was settled while it was built, and what its builder tried.
// The bank of past changes (bank/cases.ts) asks for it as it stood before the review, since what was written later may name the bug.
import { triedWords } from "./hard.ts";
import { COMMENT_SQL, EDITED, oneLine, PAGE_TOO } from "./owners-words.ts";
import { SCOPE } from "./planning.ts";
import type { Reader } from "./store.ts";
import { answerTold, isRelay, LEADS_SQL, named, ownersWord, quotesTold } from "./who.ts";

/** `about` is all of it. `plan` is the part that its planner wrote, which alone says what reviewers are asked to look for. */
export type Purpose = Readonly<{ about: string; plan: string }>;
/** Later than any time there is. */
const ALWAYS = Number.MAX_SAFE_INTEGER;
/** Who wrote or chose something, at the start of a line. */
const who = (by: string): string => named(by).replace(/^./, (c) => c.toUpperCase());

/** `shown` leaves out of the plan what this task's reviewers are not shown, and `tried` says whether they are told what its builder tried. With
    `before`, only what was there at that time. Null when there is no such task, or when what it asked for then can't be told any more. */
export function purposeOf(store: Reader, task: string, { shown, tried, before = ALWAYS }: Readonly<{ shown: (brief: string) => string; tried: boolean; before?: number }>): Purpose | null {
  const now = store.one("select title, brief from tasks where id = ?", task);
  if (now === undefined) return null;
  const edits = before === ALWAYS ? [] : store.all("select at, data from events where type = 'task.edited' and ref = ? order by seq", task).map((e) => ({ early: e.at < before, ...JSON.parse(e.data) }));
  // An edit keeps the new words alone. Those it took away stand in the edit before it, or nowhere.
  const [title, brief] = (["title", "brief"] as const).map((k): string | undefined => (edits.some((e) => !e.early && e[k] !== undefined) ? edits.findLast((e) => e.early && e[k] !== undefined)?.[k] : now[k]));
  if (title === undefined || brief === undefined) return null;
  const plan = shown(brief);
  return { plan, about: `${title}\n\n${plan}${settled(store, task, brief, before)}${tried ? triedWords(store, task, plan, before) : ""}` };
}

/** What was settled for this task while it was built. Where its plan leaves something out, that has what the owner and the orchestrator
    wrote to its builder too, who may have let it do that after all. */
export function settled(store: Reader, task: string, brief: string, before = ALWAYS): string {
  const rows = store.all("select id, question, answer, by, why from decisions where task = ? and answer is not null and by != 'dropped' order by rowid", task).flatMap((d) => {
    const said = before === ALWAYS ? [] : store.all("select at, data from events where ref = ? and type in ('decision.answered', 'decision.changed') order by seq", d.id), then = said.findLast((e) => e.at < before);
    // One that was chosen otherwise later is told as it stood then, and one that was first chosen later is not told.
    return said.every((e) => e.at < before) ? [d] : then === undefined ? [] : [{ ...d, ...JSON.parse(then.data) }];
  });
  const told = !brief.includes(SCOPE) ? []
    : store.all(`select m.sender, m.kind, coalesce(${COMMENT_SQL}, m.body) body, q.body asked, c.spot from messages m left join messages q on q.id = m.reply_to left join comments c on c.message = m.id where m.recipient = ? and ${LEADS_SQL.replaceAll("sender", "m.sender")} and m.kind in ('answer', 'note', 'later') and substr(m.body, 1, ?) != ? and not exists (select 1 from events where ref = cast(m.id as text) and type = 'message.sent' and at >= ?) order by m.id desc limit 10`, task, EDITED.length, EDITED, before).reverse();
  // A yes says nothing without what was asked.
  // On one line each, so that none can write a line of ours.
  const by = (whose: string, text: string, tell = quotesTold): string => oneLine(ownersWord(whose) ? tell(text) : text), short = (text: string): string => text.slice(0, 600);
  // An answer had its quotes named when it was given (Engine.settle).
  // A session that passes the owner's words on writes to a builder in its own, so they are named as its own. A comment says what it is about.
  const wrote = (sender: string): string => (isRelay(sender) ? `${named(`session:${sender.slice(sender.indexOf(":") + 1)}`)}, in its own words` : who(sender));
  const spot = (kept: string): string => { const at = JSON.parse(kept); return `, on the screen ${JSON.stringify(oneLine(`${at.path} ${at.selector}`))}${at.asked ? `, asked ${JSON.stringify(short(oneLine(at.asked)))}` : ""}, ${PAGE_TOO}`; };
  const messages = told.length === 0 ? "" : `\n\n# Written to its builder while it was built\n\n${told.map((m) => `- ${m.asked && !m.body.includes(m.asked) ? `Its builder asked: ${short(oneLine(m.asked))} ` : ""}${wrote(m.sender)}${m.spot === null ? "" : spot(m.spot)}: ${short(isRelay(m.sender) || m.kind === "answer" ? oneLine(m.body) : by(m.sender, m.body, m.spot === null ? quotesTold : answerTold))}`).join("\n")}`;
  return messages + (rows.length === 0 ? "" : `\n\n# Settled while it was built\n\n${rows.map((d) => `- ${oneLine(d.question.split("\n")[0])} ${who(d.by)} chose: ${by(d.by, d.answer, answerTold)}${d.why ? ` (${oneLine(d.why)})` : ""}`).join("\n")}`);
}
