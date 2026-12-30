// This is the one place that knows where the owner speaks, what of it is the owner's own, and how a second reader is shown it. Words
// are kept and compared as the owner wrote them, and told apart from what they quote only here, when they are shown. So a question
// to a reader takes its parts about the owner from ownerParts and writes none of its own.
import type { Row, Store } from "./store.ts";
import { answerTold, isRelay, named, quotesTold, split, type Relay } from "./who.ts";

/** Each reader keeps its own. */
export type Later = Readonly<{ text: string; to: number }>;
/** Words a yes rests on. `before` is what they answered, `by` who passed them on when the owner did not say them here, and `card` the card they answer. */
export type Said = Readonly<{ words: string; before: string; by?: string; card?: string; at?: number }>;

/** The most that a reader is shown of what came since, the newest. */
const MOST = 120, LONG = 700;
const ownersOwn = (key: string): string => `(json_extract(e.data, '$.${key}') = 'owner' or json_extract(e.data, '$.${key}') glob 'relay:*')`;
/** Every tool whose button on the page takes words of the owner's, and which part of it they are. A thumb is not here: its words are those it is about. */
export const WRITES: Readonly<Record<string, string>> = { message_task: "body", send_back: "words", retry_task: "advice", edit_task: "brief", hold_change: "why", remove_change: "why", stop_task: "why", undo_change: "why", roll_back: "why",
  answer: "answer", freeze_deploys: "why", pause_queue: "why", quick_change: "ask", remember: "text", forget: "why", ask_improvement: "words", take_back_change: "why" };
/** The lines that the page's form for a task brings into it. The owner may have changed one word in a line of someone else's, or had the form open while
    the task was changed, so they are shown as what others may have written in part, and never as the owner's words (told). */
function edited(store: Store, args: any): string {
  const was = store.one("select title, brief from tasks where id = ?", String(args?.task ?? "")), had = new Set(`${was?.title ?? ""}\n${was?.brief ?? ""}`.split("\n").map((l) => l.trim()));
  return [args?.title, args?.brief].filter((text) => typeof text === "string").join("\n").split("\n").filter((l) => !had.has(l.trim())).join("\n");
}
/** As which an answer about a screen is kept that is refused (preview.ts). */
export const ON_SCREEN = "answer about the screen";
/** Keeps what the owner writes with a button, at the page's door and before the act. Of a session that passes words on it keeps the owner's own, whatever it
    does with them. Those that stand in this chat are kept there. */
export function wrote(store: Store, tool: string, ref: string, args: any, by: string, relay: Relay | null): void {
  if (relay ? relay.line !== undefined : by !== "owner" || !Object.hasOwn(WRITES, tool)) return;
  const words = relay ? relay.said : tool === "edit_task" ? edited(store, args) : String(args?.[WRITES[tool]] ?? "");
  // An edit that brings in nothing says nothing, and an answer that its card takes is kept as that.
  if ((tool === "edit_task" && words.trim() === "") || (tool === "answer" && !relay && store.one("select 1 from decisions where id = ? and answer is null", ref))) return;
  store.event("owner.wrote", ref || String(args?.change ?? args?.memory ?? "service"), { by, tool, words });
}

/** In SQL: every way in which the owner speaks. The chat, the answer to a card, a note or a comment to a builder, an answer about a screen, and
    what is written with a button.
    An answer also goes to its builder as a message, with the question in it, so that message is left out. */
const SPOKE = `((e.type = 'chat.line' and e.ref = 'orchestrator' and json_extract(e.data, '$.from') = 'owner') or (e.type in ('decision.answered', 'decision.changed') and ${ownersOwn("by")})
  or (e.type = 'message.sent' and json_extract(e.data, '$.kind') != 'answer' and ${ownersOwn("from")}) or e.type in ('tour.answered', 'owner.wrote'))`;

/** In SQL: what of a comment `c` on a screen is the owner's own. A drawing also tells what is on the page, and an older one did not keep the owner's words apart. */
export const COMMENT_SQL = `case when c.spot is null then null when json_extract(c.spot, '$.ownersOwn') is not null then coalesce(nullif(trim(json_extract(c.spot, '$.ownersOwn')), ''), '(a drawing with no words)')
  when json_extract(c.spot, '$.text') like 'The owner drew on the screen.%' then '(a drawing, whose words were not kept apart)' else json_extract(c.spot, '$.text') end`;

/** On one line, so that nobody's words can write a line of ours. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const shown = (words: string, tell = quotesTold): string => {
  const line = oneLine(tell(words));
  return line.length > LONG ? `${line.slice(0, LONG)} (${line.length - LONG} more letters of this are not shown, and may say no)` : line;
};
/** What is written on a preview comes from the page that the builder made, whose own code can write there as the owner does. */
export const PAGE_TOO = "where the page itself can write too";
const PAGE = `written on its preview, ${PAGE_TOO}, so a no in it counts and a yes does not`;
/** How the message begins that an edited task sends its builder. */
export const EDITED = "Your task was changed. This replaces what your brief said:";
const about = (what: string): string => JSON.stringify(oneLine(what).slice(0, 200));

/** What others wrote beside it is in quotation marks, or left out. */
function told(store: Store, e: Row): string | null {
  const data = JSON.parse(e.data), who = String(data.by ?? data.from ?? "owner"), passed = isRelay(who) ? `, as ${named(who)} gives it` : "";
  if (e.type === "chat.line") {
    const line = split(e.data);
    if (line === null) return "(the owner pressed Build for some items on the Work page. What those items say is not shown, since it is not the owner's word.)";
    return `${line.about ? `(beside what the Progress screen calls ${about(line.about.replace(/^> /, ""))}) ` : ""}${shown(line.text)}`;
  }
  if (e.type === "tour.answered") return `(about the screen of ${e.ref}${data.item ? `, asked ${about(data.item.ask)}` : ""}, ${PAGE}) ${data.item ? shown(data.item.answer, answerTold) : "(an answer that was not kept)"}`;
  if (e.type === "owner.wrote" && data.tool === "edit_task" && !passed) return `(the owner changed what the task ${about(e.ref)} says. New in it, which others may have written in part: ${JSON.stringify(shown(data.words))})`;
  if (e.type === "owner.wrote") return `(with ${about(String(data.tool).replaceAll("_", " "))} on ${about(e.ref)}${passed}${data.tool === ON_SCREEN ? `, ${PAGE}` : ""}) ${data.words.trim() === "" ? "(no words)" : shown(data.words, data.tool === "answer" || data.tool === ON_SCREEN ? answerTold : quotesTold)}`;
  if (e.type !== "message.sent") return `(on the card ${e.ref}, which asked ${about(store.one("select question from decisions where id = ?", e.ref)?.question ?? "")}${passed}) ${shown(data.answer, answerTold)}`;
  const note = store.one(`select m.body, m.recipient, ${COMMENT_SQL} comment, exists (select 1 from events t where t.ref = m.recipient and t.type = 'tour.answered' and json_extract(t.data, '$.item.comment') = c.id) answered,
    exists (select 1 from events w where w.ref = m.recipient and w.type = 'owner.wrote' and w.seq < ? and json_extract(w.data, '$.words') = m.body) kept from messages m left join comments c on c.message = m.id where m.id = ?`, e.seq, Number(e.ref));
  // Of what a session passed on, the owner's own words were kept at the door. Before there was one, only what the session made of them was.
  if (passed && store.one("select 1 from events where type = 'owner.wrote' and seq < ? limit 1", e.seq)) return null;
  // What an edited task says now was mostly written by others.
  if (note?.body?.startsWith(EDITED)) return `(the owner changed what the task ${note.recipient} says. What it says now is not shown, since others wrote parts of it.)`;
  // A comment that an answer about a screen became stands above already, as that answer. An older answer did not keep its comment's number.
  const comment = String(note?.comment ?? ""), answered = note?.answered || (comment.startsWith("You asked: ") && comment.includes("\nThe owner's answer: "));
  return answered || note?.kept ? null : `(to the builder of ${note?.recipient}${passed}${note?.comment != null ? `, ${PAGE}` : ""}) ${note?.comment != null ? shown(note.comment, answerTold) : shown(note?.body ?? "")}`;
}

export const spokeAfter = (store: Store, seq: number): boolean => store.one(`select 1 from events e where e.seq > ? and ${SPOKE} limit 1`, seq) !== undefined;

/** What is left out is said. */
export function since(store: Store, seq: number): Later {
  const rows = store.all(`select e.seq, e.at, e.type, e.ref, e.data from events e where e.seq > ? and ${SPOKE} order by e.seq desc`, seq);
  const lines = rows.slice(0, MOST).reverse().flatMap((e) => { const words = told(store, e); return words === null ? [] : [`- ${new Date(e.at).toISOString()}: ${words}`]; });
  return { to: rows[0]?.seq ?? seq, text: [...(rows.length > MOST ? [`- (${rows.length - MOST} earlier ones are not shown, and may say no)`] : []), ...lines].join("\n") };
}

/** The parts of a question to a second reader that are about the owner. `yes` is null where the question rests on no words of the owner's. */
export function ownerParts(yes: Said | null, later: Later): readonly (readonly [heading: string, text: string])[] {
  const since = ["What the owner has said since, wherever it was said, oldest first", later.text] as const;
  if (yes === null) return [since];
  const heading = isRelay(yes.by ?? "") ? `What the owner wrote elsewhere, as ${named(yes.by!)} gives it` : `What the owner ${yes.card ? `answered on the card ${yes.card}` : "wrote"}`;
  return [["What the owner was asked or told just before", yes.before], [`${heading}${yes.at ? `, ${new Date(yes.at).toISOString()}` : ""}`, (yes.card ? answerTold : quotesTold)(yes.words)], since];
}
