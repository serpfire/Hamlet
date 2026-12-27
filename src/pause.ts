// Who paused landing, until when, and which stops pass by themselves. A pause is one row of words in the store, as it always was;
// beside it stands how it came about, so that nothing lifts a pause but what may.
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";
import { clock } from "./wakes.ts";
import { named, ownersWord } from "./who.ts";

const WORDS = "queue.paused", HOW = "queue.paused.how", PASSED = "queue.passed";
export const LONGEST_PAUSE = 24 * 60;
/** How long one resume counts against its cause when nothing lands meanwhile. */
export const ONCE_MS = 6 * 3_600_000;

/** What landing was doing when it stopped by itself, in words for the owner. */
export const STOPS: Readonly<Record<string, string>> = {
  building: "its changes could not be put on current main", checking: "its tests could not finish", blaming: "the change at fault could not be found",
  pushing: "it could not be pushed", deploying: "its deploy did not go through", reverting: "it could not be taken back out",
};

/** Someone as who.ts names them, or `fault`. */
export type By = string;
/** `until` ends it by itself. `over` is who had paused landing already when a fault stopped it too, and `cause` names a fault that is
    known to pass by itself. */
type How = Readonly<{ words: string; by: By; until: number | null; over: By | null; cause: string | null }>;
export type Pause = How & Readonly<{ fault: Readonly<{ state: string; batch: number; more: string }> | null }>;

const stopOf = (words: string): Pause["fault"] => {
  const at = /^(\w+) batch (\d+): ([\s\S]*)$/.exec(words);
  return at && Object.hasOwn(STOPS, at[1]) ? { state: at[1], batch: Number(at[2]), more: at[3] } : null;
};

/** The pause that stands. One with nothing kept beside it was set by an older version: by its words a fault, or else taken for the owner's. */
export function pauseOf(store: Store): Pause | null {
  const words = store.setting(WORDS);
  if (words === null) return null;
  const kept: How | null = JSON.parse(store.setting(HOW) ?? "null"), fault = stopOf(words);
  if (kept?.words !== words) return { words, by: fault ? "fault" : "owner", until: null, over: null, cause: null, fault };
  return { ...kept, fault: kept.by === "fault" ? fault : null };
}

const keep = (store: Store, how: How): void => (store.set(WORDS, how.words), store.set(HOW, JSON.stringify(how)));
export const lift = (store: Store): void => (store.set(WORDS, null), store.set(HOW, null));

/** Landing stopped by itself. Whoever had paused it before is remembered, since their pause is not over with the fault. The cause is
    read from the whole error, since the words that are kept hold only its end. `cut` says that a test run was stopped or starved. */
export function stopped(store: Store, state: string, words: string, error: string, cut: boolean): void {
  const was = pauseOf(store);
  keep(store, { words, by: "fault", until: null, over: was === null ? null : was.by === "fault" ? was.over : was.by, cause: causeOf(state, error, cut) });
}

/** Someone pauses landing. Without the owner's word a pause takes the place of none but one's own: whoever lifts it later would else lift another's too. */
export function pauseBy(store: Store, why: string, by: string, minutes: number | null, owes: boolean): string {
  const now = pauseOf(store);
  if (now !== null && !ownersWord(by) && now.by !== by) throw new Refused([`landing stands still already, ${now.by === "fault" ? "stopped by a fault" : `paused by ${named(now.by)}`}: ${now.words}. That stays as it is`]);
  if (minutes !== null && !(Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= LONGEST_PAUSE)) throw new Refused([`minutes is a whole number from 1 to ${LONGEST_PAUSE}`]);
  if (minutes !== null && (now?.by === "fault" || owes)) throw new Refused(["landing has stopped on a fault, and a pause that ends by itself would lift that too. Pause it without minutes"]);
  const until = minutes === null ? null : store.now() + minutes * 60_000;
  keep(store, { words: `${why.trim() || "paused by hand"}${until === null ? "" : ` (it ends by itself ${clock(until)})`}`, by, until, over: null, cause: null });
  return until === null ? "Landing is paused until it is resumed." : `Landing is paused, and goes on by itself ${clock(until)}.`;
}

/** Whether the pause that stands has had its time. Any other pause, and a fault, took its end away with it. */
export const isOver = (store: Store): boolean => {
  const until = pauseOf(store)?.until ?? null;
  return until !== null && until <= store.now();
};

const SAY: Readonly<Record<string, string>> = {
  "cut-short": "a test run ended with no verdict, as on a busy machine", network: "GitHub could not be reached", store: "the harness's own store was busy",
};
/** Only a cause that is over once its moment has passed, and only while nothing of the batch has left this machine: a push or a
    deploy that failed may have gone out in part. What no line here names is never resumed unread. */
function causeOf(state: string, error: string, cut: boolean): string | null {
  if (!["building", "checking", "blaming"].includes(state)) return null;
  if (cut) return "cut-short";
  if (/^git (?:fetch|ls-remote) [^\n]*\(exit \d+\): /.test(error) && /could not resolve host|connection (?:reset|timed out|refused)|operation timed out|early eof|remote end hung up|cannot lock ref/i.test(error)) return "network";
  return /^database is locked\b/.test(error) ? "store" : null;
}

function usedOf(store: Store): Record<string, Readonly<{ at: number; seq: number }>> {
  return JSON.parse(store.setting(PASSED) ?? "{}");
}

/** What a standstill is waiting for, and whether resume_if_passing would take it now. `no` says why not. */
export function mayPass(store: Store, owes: boolean): Readonly<{ cause: string | null; say: string; no: string | null }> {
  const now = pauseOf(store), not = (no: string) => ({ cause: null, say: "", no });
  if (now === null) return not("landing is not paused");
  if (now.fault === null) return not(`${named(now.by)} paused landing, and no fault did: ${now.words}`);
  if (now.over !== null) return not(`${named(now.over)} had paused landing before this fault stopped it too, so it is not to go on by itself: ${now.words}`);
  if (owes || now.cause === null) return not(`this is no cause that is known to pass by itself, so read it first: ${now.words}`);
  const { cause } = now, say = SAY[cause], used = usedOf(store), last = Object.hasOwn(used, cause) ? used[cause] : null;
  const landed = last !== null && store.one("select 1 from events where type = 'car.landed' and seq > ? limit 1", last.seq) !== undefined;
  const no = last === null || landed || store.now() - last.at >= ONCE_MS ? null : `it was resumed once for this cause (${say}) ${clock(last.at)}, and nothing has landed since, so it is not passing by itself: ${now.words}`;
  return { cause, say, no };
}

/** Counts a resume against its cause. Call in the same transaction that lifts the pause. */
export function countPass(store: Store, cause: string): void {
  store.set(PASSED, JSON.stringify({ ...usedOf(store), [cause]: { at: store.now(), seq: store.one("select coalesce(max(seq), 0) seq from events")!.seq } }));
}
