// The routine for a new model: what the service and the page have of it. Its steps are a command (model-day.ts), so nothing here starts one.
import type { Loop, Part } from "./loop.ts";
import { ADVICE, examsOf, type Exams, look } from "./model-day.ts";
import { MISSED } from "./model-day/advice.ts";
import { goOn, KEY, lessonTools, moved, tapped, unproven } from "./model-day/unproven.ts";
import { BY_TYPE, type Row } from "./store.ts";

/** The page asks at every change of anything, and what it is told is worked out from thousands of lines. So each half is kept until its key is another. */
function kept<T>(make: () => T): (...key: readonly unknown[]) => T {
  let had: Readonly<{ key: string; made: T }> | null = null;
  return (...key) => { const k = JSON.stringify(key); if (had?.key !== k) had = { key: k, made: make() }; return had.made; };
}
const MINUTE = 60_000;

export function modelDayPart({ engine: { store }, project, uses, learning: { tests } }: Loop, exams: () => Exams = () => examsOf(project)): Part {
  const words = (list: readonly Row[]) => list.map((m) => ({ id: m.id as number, text: m.text as string }));
  const day = kept(() => { const d = look(project, uses.list(), exams()); return d && { ...d, missed: MISSED, said: ADVICE[d.advice.do], reviewers: { ...d.reviewers, said: ADVICE[d.reviewers.do] } }; });
  const old = kept(() => { const last = moved(store), { lessons, cannot } = unproven(store, last); return { lessons: words(lessons), cannot: words(cannot), tapped: tapped(store, last) }; });
  return {
    tools: lessonTools(store, tests),
    page: () => {
      // The runs are programs beside this one, so only the clock says that there may be new results. The lessons depend on what builders ran on, which the newest turn says.
      const all = uses.list().filter((u) => u.kind === "model-day"), seen = all.length === 0 ? null : day(Math.floor(store.now() / MINUTE), all.map((u) => [u.id, u.state, u.began]));
      const proven = old(store.one(`select max(seq) n from events where ${BY_TYPE} and type = 'worker.turn'`)!.n, store.setting(KEY), store.all("select id, state, tested from memory where kind = 'lesson'"));
      return seen === null && proven.lessons.length === 0 && proven.cannot.length === 0 ? {} : { day: seen, ...proven, testing: tests.on };
    },
    looked: () => goOn(store, tests),
  };
}
