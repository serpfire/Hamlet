// Kept lessons that were proven on another model than the builders run on now. A new model may not need them any more, so they can go back
// into the test they came from (lesson-test.ts), a few at a time. That costs no run of its own: every second real task is told them.
import type { Tools } from "../control.ts";
import { Refused } from "../engine.ts";
import { type LessonTests, PER_TASK } from "../lesson-test.ts";
import { switches } from "../setups.ts";
import type { Reader, Row, Store } from "../store.ts";

/** A task in many tests at once is told few lessons, and builders do without all that they are not told. */
const AT_ONCE = 3;
/** The setting that remembers the tap, with the switch it was for. */
export const KEY = "model-day.again";
/** When the builders' model last changed, by the log. The first model there is no change. It reads every turn of the whole log, so it is asked once and handed on. */
export const moved = (store: Reader): Row | undefined => switches(store).findLast((s) => s.id.startsWith("switch-model-") && s.system === "building");

/** `lessons` can be tested again. `cannot` are those that no split of tasks can show, for the planner or on a measure that names no task. */
export function unproven(store: Reader, last: Row | undefined): Readonly<{ lessons: Row[]; cannot: Row[] }> {
  const old = last === undefined ? [] : store.all("select m.*, coalesce((select max(e.at) from events e where e.type = 'lesson.testing' and e.ref = cast(m.id as text)), m.at) began from memory m where m.state = 'active' and m.kind = 'lesson' order by m.id").filter((m) => m.began < last.at);
  const splits = (m: Row): boolean => m.planner !== 1 && PER_TASK.includes(m.measure);
  return { lessons: old.filter((m) => splits(m) && m.tested === "better"), cannot: old.filter((m) => !splits(m)) };
}

/** Puts lessons back into a test, as many as there is room for, and gives how many. */
export function again(store: Store, tests: LessonTests, last: Row | undefined): number {
  if (!tests.on) return 0;
  return store.tx(() => { const some = unproven(store, last).lessons.slice(0, Math.max(0, AT_ONCE - tests.running().length)); some.forEach((m) => tests.begin(m)); return some.length; });
}

/** Whether the owner tapped for the model that builders have now. A tap for one model is none for the next. */
export const tapped = (store: Pick<Store, "setting">, last: Row | undefined): boolean => { const kept = store.setting(KEY); return kept !== null && kept === last?.id; };
/** After each look back: when a test has ended, the next one begins. */
export function goOn(store: Store, tests: LessonTests): void {
  if (store.setting(KEY) === null) return;
  const last = moved(store);
  if (tapped(store, last)) again(store, tests, last);
}

export const lessonTools = (store: Store, tests: LessonTests): Tools => ({
  test_lessons_again: { about: "Test again, three at a time, the lessons that were proven before the builders' model changed. For the owner's own hand alone.", ownerOnly: true, args: {}, run: (_, by) => {
    if (by !== "owner") throw new Refused(["only the owner starts this, with the button on the Progress page"]);
    if (!tests.on) throw new Refused(["the tests of lessons are switched off"]);
    const last = moved(store);
    if (last === undefined || unproven(store, last).lessons.length === 0) throw new Refused(["no lesson waits to be tested again"]);
    store.set(KEY, last.id);
    const began = again(store, tests, last);
    return began === 0 ? `${AT_ONCE} lessons are in a test already. These begin as they end.` : `${began} went into a test. The next begin when these end.`;
  } },
});
