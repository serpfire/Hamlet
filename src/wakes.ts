// Times the orchestrator asked to be woken at. They are kept in the store, so a restart or a new session loses none, and one
// that passed while the harness was down is told at its next start. One may also end when something happens, with its time as the backup.
import { Refused } from "./engine.ts";
import { BY_TYPE, type Row, type Store } from "./store.ts";

/** A wait hides its task's card, so none may be longer than this. */
const LONGEST_MS = 7 * 86_400_000;

/** `HH:MM` is the next time this machine's clock shows it, and `YYYY-MM-DD HH:MM` is that very time. */
export function timeOf(text: string, now: number): number {
  const found = /^(?:(\d{4})-(\d\d)-(\d\d) )?(\d\d?):(\d\d)$/.exec(text.trim());
  if (!found) throw new Refused(["give the time as HH:MM, or as YYYY-MM-DD HH:MM"]);
  const [y, m, d, hour, minute] = found.slice(1).map(Number), today = new Date(now), dated = found[1] !== undefined;
  const on = (days: number): Date => (dated ? new Date(y, m - 1, d, hour, minute) : new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour, minute));
  const at = dated || on(0).getTime() > now ? on(0) : on(1);
  if (hour > 23 || minute > 59 || (dated && (at.getMonth() !== m - 1 || at.getDate() !== d))) throw new Refused([`${text} is not a time`]);
  if (at.getTime() <= now) throw new Refused([`${text} has passed`]);
  if (at.getTime() - now > LONGEST_MS) throw new Refused(["a wait is a week at most"]);
  return at.getTime();
}

export const clock = (at: number): string => new Date(at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });

/** What can wake it before its time, in the words it is told in, and the events that say so. Each is about the task, but for main. */
const EVENTS = {
  landed: { said: "has landed", where: "ref = ? and type = 'car.landed'", now: "select 1 from cars where task = ? and state = 'landed'" },
  failed: { said: "has failed", where: "ref = ? and type = 'task.failed'", now: "select 1 from tasks where id = ? and state = 'failed'" },
  answered: { said: "has an answer to its question", where: "ref > ? || '?' and ref < ?1 || '@' and type in ('decision.answered', 'decision.changed')", now: "select 1 where not exists (select 1 from decisions where task = ? and answer is null)" },
  "handed-in": { said: "is finished and handed in", where: "ref = ? and type = 'task.done'", now: "select 1 from tasks where id = ? and state = 'done'" },
  "main-red": { said: "main fails its own tests", where: `type = 'main.red' and ${BY_TYPE}`, now: "select 1 from settings where key = 'main.red' and value != '[]'" },
} as const;
type On = keyof typeof EVENTS;
export const WAKE_ON = Object.keys(EVENTS) as readonly On[];
const ofTask = (on: On): boolean => on !== "main-red";

/** Steps of a task, and not what an agent said, which tool it used or who pressed for it. */
export const STEP = "type not like 'worker.%' and type not like 'memory.%' and type not like 'wake.%' and type not like 'message.%' and type not in ('act.done', 'owner.wrote')";
/** A reminder that is set again while nothing changed comes at least twice as late as the last one, up to this. */
const LONGEST_GAP_MS = 12 * 3_600_000;
/** From this many times on it is listed as stuck. */
export const AGAIN = 2;

const seqNow = (store: Store): number => store.one("select coalesce(max(seq), 0) seq from events")!.seq;
/** The words of a reminder without its time of day or date, which differ each time it is set. Any other number says what it is about. */
const plain = (why: string): string => why.toLowerCase().replace(/\b\d{4}-\d\d-\d\d\b|\b\d{1,2}:\d\d(?:\s*[ap]m)?\b|\b\d{1,2}\s*[ap]m\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim() || why.trim();
/** Without a task, words that were told longer ago than this are no sign that the same thing is still waited for. */
const SAME_MS = 24 * 3_600_000;

/** The last reminder for the same thing, when it was told and nothing has changed since it was set: for a task, no step of it or of its
    tries and questions. Without a task the same words of the last day are all there is to go by, until
    something it waited for has happened. */
function toldInVain(store: Store, task: string | null, why: string): Readonly<{ gap: number; again: number }> | null {
  const last = store.one("select at, data from events where type = 'wake.told' and ref = ? and (? is not null or json_extract(data, '$.words') = ?) order by seq desc limit 1", task ?? "orchestrator", task, plain(why));
  if (!last) return null;
  const { gap, again, seq, happened: came } = JSON.parse(last.data);
  if (came || (task === null && store.now() - last.at > SAME_MS)) return null;
  const moved = task !== null && store.one(`select 1 from events where seq > ? and (ref = ? or (ref > ? and ref < ?) or (ref > ? and ref < ?)) and ${STEP} limit 1`, seq, task, `${task}#`, `${task}$`, `${task}?`, `${task}@`) !== undefined;
  return moved ? null : { gap, again };
}

/** A task has one wait: a new one takes the place of the last. With `on` it ends as soon as one of those things happens, and at its time
    at the latest. */
export function wakeAt(store: Store, when: string, why: string, task: string | null, on: readonly string[] = []): string {
  const now = store.now(), asked = timeOf(when, now), odd = on.filter((o) => !Object.hasOwn(EVENTS, o)), kinds = [...new Set(on)] as On[];
  if (odd.length > 0) throw new Refused([`on takes ${WAKE_ON.join(", ")}, and not ${odd.join(", ")}`]);
  return store.tx(() => {
    if (task !== null && !store.one("select 1 from tasks where id = ?", task)) throw new Refused([`there is no task ${task}`]);
    if (task === null && kinds.some(ofTask)) throw new Refused([`name the task: ${kinds.filter(ofTask).join(", ")} is about one`]);
    const already = kinds.filter((k) => store.one(EVENTS[k].now, ...(ofTask(k) ? [task] : [])) !== undefined);
    if (already.length > 0) throw new Refused(already.map((k) => (k === "answered" ? `${task} has no open question to be answered` : `${ofTask(k) ? `${task} ` : ""}${EVENTS[k].said} already, so do not wait for it`)));
    const vain = toldInVain(store, task, why), at = vain === null ? asked : Math.max(asked, now + Math.min(2 * vain.gap, LONGEST_GAP_MS)), again = vain === null ? 0 : vain.again + 1;
    if (task !== null) store.run("delete from wakes where task = ?", task);
    store.run("insert into wakes (at, why, task, happens, seq, gap, again) values (?, ?, ?, ?, ?, ?, ?)", at, why, task, kinds.length === 0 ? null : JSON.stringify(kinds), seqNow(store), at - now, again);
    store.event("wake.set", task ?? "orchestrator", { at, why, ...(kinds.length > 0 ? { on: kinds } : {}), ...(again > 0 ? { again, asked } : {}) });
    return `You will be woken ${kinds.length === 0 ? "" : `as soon as ${kinds.map((k) => `${ofTask(k) ? `${task} ` : ""}${EVENTS[k].said}`).join(", or ")}, and at the latest `}${clock(at)}.${at > asked ? ` That is later than you asked: nothing has changed since the last reminder for this, so each one now waits twice as long. If you wait for something to happen, name it in on.` : ""}`;
  });
}

/** Whether a line to the orchestrator is only such a wait whose time has come, as `wake` says it and the service passes it on. It is
    known by its words, so those that were in line before this was looked at count as well. */
export const isDue = (line: Readonly<{ by?: string; text: string }>): boolean => line.by === "harness" && /^\[harness\] (?:It is past [^\n]{1,40}, when you asked to be woken|You asked to be woken when this happened: )/.test(line.text);

/** What happened since it was set that it waits for, in words, or null. */
function happened(store: Store, w: Row): string | null {
  for (const k of JSON.parse(w.happens ?? "[]") as On[]) {
    if (Object.hasOwn(EVENTS, k) && store.one(`select 1 from events where ${EVENTS[k].where.replace("?", "?1")} and seq > ${ofTask(k) ? "?2" : "?1"} limit 1`, ...(ofTask(k) ? [w.task] : []), w.seq)) return `${ofTask(k) ? `${w.task} ` : ""}${EVENTS[k].said}`;
  }
  return null;
}

/** Tells every wait whose time has come or whose event has. It is told before it is forgotten, so a harness that is cut off between the
    two tells it again rather than never. Events are read from the log, so one that came while the harness was down counts too. */
export function wake(store: Store, tell: (text: string) => void): void {
  for (const w of store.all("select * from wakes where at <= ? or happens is not null order by at, id", store.now())) {
    const what = happened(store, w);
    if (what === null && w.at > store.now()) continue;
    const about = w.task === null ? "" : ` for ${w.task}`;
    tell(what === null ? `It is past ${clock(w.at)}, when you asked to be woken${about}: ${w.why}` : `You asked to be woken when this happened: ${what}. What you noted${about}: ${w.why}`);
    store.tx(() => {
      store.run("delete from wakes where id = ?", w.id);
      // One set by an older version has no gap, and nothing is held against the next.
      if (w.gap !== null) store.event("wake.told", w.task ?? "orchestrator", { words: plain(w.why), gap: w.gap, again: w.again, seq: w.seq, ...(what === null ? {} : { happened: what }) });
    });
  }
}
