// Who acted, as it is kept and as it is told. The owner, the orchestrator and Claude sessions all reach the same tools, and a
// session holds the same key as the owner's page. It is never kept, shown or counted as the owner's own.
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";

/** What a session passes on: the owner's exact words, and the message of the owner's that holds them. `line` is all of that message, where it can be read. */
export type Relay = Readonly<{ said: string; message: string; line?: string }>;
export type Actor = Readonly<{ by: string; relay: Relay | null }>;

export const isRelay = (by: string): boolean => by.startsWith("relay:");
export const isSession = (by: string): boolean => by.startsWith("session:") || isRelay(by);
/** Whether it rests on the owner's own word: said here, or passed on. */
export const ownersWord = (by: string): boolean => by === "owner" || isRelay(by);
/** Who that is, in a sentence. */
export function named(by: string): string {
  if (by === "owner") return "The owner";
  if (by === "orchestrator") return "the orchestrator";
  if (by === "rule" || by === "harness") return "the harness";
  if (!isSession(by)) return by;
  const id = by.slice(by.indexOf(":") + 1), who = id === UNNAMED ? "a Claude session" : `Claude session ${id}`;
  return isRelay(by) ? `${who}, passing on the owner's words` : who;
}
/** In SQL: whether a message came from someone who leads the work, and not from another builder. */
export const LEADS_SQL = "(sender in ('owner', 'orchestrator') or sender glob 'session:*' or sender glob 'relay:*')";

const UNNAMED = "unnamed";
/** The owner's words are never cut, since how they end may turn them round. Longer ones are refused. */
export const LONGEST = 6000;
const flat = (text: string): string => text.replace(/[*_`>]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The owner's own words in one line of the chat, or null when that line is not the owner's. What the owner writes on the Progress screen stands under
    the name of a part of it, which is not the owner's word. */
export function ownersLine(store: Store, seq: number): string | null {
  const kept = store.one("select data from events where seq = ? and type = 'chat.line' and json_extract(data, '$.from') = 'owner'", seq);
  if (!kept) return null;
  const { text, on } = JSON.parse(kept.data);
  return on ? String(text).split("\n\n").slice(1).join("\n\n") : String(text);
}

/** What the owner wrote in a message, without the lines the owner quotes from someone else, and without how it ends. */
const own = (line: string): string => flat(line.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n")).replace(/[\s.!]+$/, "");

/** The words a session passes on, or null when it passes on none. A message in this chat is looked up, and has to be those words. One
    from elsewhere cannot be: it is kept as it was given, and shown to the owner. */
function relayOf(store: Store, sent: any): Relay | null {
  if (sent.said === undefined && sent.message === undefined) return null;
  const said = typeof sent.said === "string" ? sent.said.trim() : "", message = String(sent.message ?? "").trim();
  if (said === "") throw new Refused(["`said` is missing: the owner's exact words"]);
  if (said.length > LONGEST) throw new Refused([`\`said\` is ${said.length} letters and the most is ${LONGEST}, and the owner's words are not cut: ask the owner for a short yes`]);
  if (/^\d{1,15}$/.test(message)) {
    const line = ownersLine(store, Number(message));
    if (line === null) throw new Refused([`line ${message} of this chat is not one of the owner's`]);
    // All of it, since a part can say the opposite of the whole, and no rule can tell where a part may be cut.
    if (own(line) === "" || own(line) !== own(said)) throw new Refused([`those are not all of the owner's words in line ${message}. Pass on the whole message, without what it quotes`]);
    if (line.length > LONGEST) throw new Refused([`line ${message} is longer than ${LONGEST} letters, and the owner's words are not cut: ask the owner for a short yes`]);
    return { said, message, line };
  } else if (!/^(?:https:\/\/[^\s"<>]{4,400}|cmsg_\w{10,80})$/.test(message)) {
    throw new Refused(["`message` is missing: the message of the owner's that holds these words, as its number in this chat, its id or its https link"]);
  }
  return { said, message };
}

/** Who is at the door. A browser itself marks what a page of this very address sends, so what is not marked is a session's, also when it
    does not say so. This keeps honest programs apart, and catches one that forgets to say what it is. It is no lock: a session that writes
    the mark itself, or drives the browser the owner is signed in with, is taken for the owner, since it can read the same key from this disk. */
export function actorOf(store: Store, headers: Readonly<Record<string, string | string[] | undefined>>, sent: any): Actor {
  if (headers["sec-fetch-site"] === "same-origin" && sent.from !== "session") return { by: "owner", relay: null };
  const id = typeof sent.session === "string" && /^[\w.-]{1,80}$/.test(sent.session) ? sent.session : UNNAMED, relay = relayOf(store, sent);
  return { by: `${relay ? "relay" : "session"}:${id}`, relay };
}
