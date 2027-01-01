// What the orchestrator asks the owner to do because only the owner can, such as running a command on the owner's own machine. It is said as a line of
// the chat of its own, at once, so its card on Today can open that line. It stands until the owner answers it there, or the orchestrator has it.
import { Refused } from "./engine.ts";
import type { Reader, Store } from "./store.ts";

/** The most letters of what is asked, since it is the heading of a card. */
const LONGEST = 89;

export type Request = Readonly<{ line: number; what: string; how: string; task: string | null }>;

export const openRequests = (store: Reader): Request[] => store.all("select line, what, how, task from requests where closed is null order by line") as Request[];

/** Says it in the chat and keeps it open. Gives the number of its line. */
export function ask(store: Store, given: Readonly<{ what: string; how: string; task?: string }>): number {
  const what = given.what.trim(), how = given.how.trim();
  return store.tx(() => {
    const same = openRequests(store).find((r) => r.what === what);
    const problems = [
      ...(what === "" || what.length > LONGEST || what.includes("\n") ? [`what is one line of at most ${LONGEST} letters`] : []),
      ...(how.length >= 10 ? [] : ["how says what it is for and exactly what to do, with any command in full"]),
      ...(given.task === undefined || store.one("select 1 from tasks where id = ?", given.task) ? [] : [`no task ${given.task}`]),
      ...(same ? [`you asked that already, as ${same.line}, and it still stands on Today. Do not ask it again`] : []),
    ];
    if (problems.length > 0) throw new Refused(problems);
    store.event("chat.reply", "orchestrator", { text: `**${what}**\n\n${how}` });
    const line = store.one("select max(seq) seq from events")!.seq;
    store.run("insert into requests (line, what, how, task) values (?, ?, ?, ?)", line, what, how, given.task ?? null);
    return line;
  });
}

/** The orchestrator has what it asked for, or needs it no longer. */
export function close(store: Store, line: number, why: string): void {
  if (why.trim() === "") throw new Refused(["why says how you know that you have it, or why it is not needed"]);
  store.tx(() => {
    if (!shut(store, line, why.trim())) throw new Refused([`no request ${line} is open`]);
    store.event("request.closed", "orchestrator", { line, why: why.trim() });
  });
}

/** Inside a transaction. Whether it was still open. The owner may answer one that has just been closed, and those words count all the same. */
export const shut = (store: Store, line: number, why: string): boolean => store.run("update requests set closed = ? where line = ? and closed is null", why, line) > 0;

/** What the orchestrator is told with the owner's answer to one, since the card is gone by then, whatever the answer says. */
export const answered = (line: number): string => `[harness] This answers your request ${line}, and its card is gone from Today. See whether you have what you need. If not, ask again with request_step, or it is missed.\n\n`;

/** What the orchestrator is reminded of before each of its lines, or "". It alone can tell whether a message or an event settles one. */
export function reminder(store: Reader): string {
  const open = openRequests(store);
  return open.length === 0 ? "" : `[harness] These requests of yours still stand on the owner's page: ${open.map((r) => `${r.line} “${r.what}”`).join("; ")}. If what follows, or what you find, settles one, use close_request in this turn.\n\n`;
}
