// The parts of Hamlet, the tests that leave one out or add one, and the ideas for new ones: what the service and the page have of them.
import { ideaTools } from "./ideas.ts";
import { ideaOf, type Loop, type Part } from "./loop.ts";
import { cannotKeep, MOST, PartTests, soFar, told } from "./part-test.ts";
import { register, type RegisterRow } from "./register.ts";
import { BY_TYPE } from "./store.ts";

/** Days the costs and catches of a part are counted over, and for how long the page is shown the same sum: it asks at every change of state. */
const DAYS = 14, SAME_MS = 60_000;
const part = { type: "string", about: "a planning rule, reviewer:<name> or idea:<number>" } as const;

export function registerPart({ engine: { store }, project, learning, progress, planning, uses }: Loop): Part {
  const tests = new PartTests({ store, project, ideaOf, perTask: (measure, since) => learning.perTask(measure, since), escaped: () => progress.escaped(), ...(planning ? { planning } : {}) });
  let kept: Readonly<{ at: number; newest: number; rows: readonly RegisterRow[] }> | null = null;
  const rows = (): readonly RegisterRow[] => {
    const newest = store.one(`select max(seq) seq from events where ${BY_TYPE} and type in ('part.testing', 'part.ended', 'part.kept', 'part.taken-back', 'part.watched', 'planning.switched')`)!.seq ?? 0, now = store.now();
    if (kept === null || kept.newest !== newest || now - kept.at >= SAME_MS) kept = { at: now, newest, rows: register(store, project, tests, DAYS) };
    return kept.rows;
  };
  const title = (key: string): string => (key.startsWith("idea:") ? store.one("select title from improvements where id = ?", Number(key.slice(5)))?.title : rows().find((r) => r.key === key)?.name) ?? key;
  /** Ideas that were built with a part of their own, and whose test has not run to its end. */
  const untried = (): { part: string; title: string }[] => store.all(`select distinct i.id, i.title from events e join improvements i on i.id = cast(e.ref as integer) where e.${BY_TYPE} and e.type = 'idea.written' and i.built is not null and json_extract(e.data, '$.part') = 'idea:' || i.id
    and not exists (select 1 from events where ref = 'idea:' || i.id and type = 'part.ended' and json_extract(data, '$.state') != 'stopped') order by i.id desc`).map(({ id, title }) => ({ part: `idea:${id}`, title }));
  return {
    tools: {
      test_part: { about: "Test a part of Hamlet: every second task goes without it, or has it when it is an idea that was built. For the owner's own hand alone.", ownerOnly: true, args: { part }, run: (a, by) => tests.start(a.part, by) },
      end_part_test: { about: "End the test of a part before its time, or take back a result that was kept. All is then as it was before the test.", ownerOnly: true, args: { part }, run: (a, by) => tests.stop(a.part, by) },
      keep_part: { about: "Keep the result of a test for every task: the part stays out, or the idea stays on. For the owner's own hand alone.", ownerOnly: true, args: { part }, run: (a, by) => tests.keep(a.part, by) },
      ...ideaTools({ store, project, learning, runs: () => uses.list() }),
    },
    page: () => {
      const running = tests.running(), on = new Set(running.map((t) => t.part)), over = tests.results().filter((r) => !on.has(r.part)), ready = untried().filter((i) => !on.has(i.part));
      return {
        days: DAYS, most: MOST, untried: ready.map((i) => ({ ...i, told: over.filter((r) => r.part === i.part).flatMap(told) })),
        running: running.map((t) => { const { figures, ...now } = tests.sides(t); return { part: t.part, title: title(t.part), began: t.at, ...now, told: figures === null ? [] : [soFar(figures)] }; }),
        ended: over.filter((r) => !ready.some((i) => i.part === r.part)).map((r) => ({ part: r.part, title: title(r.part), at: r.at, state: r.state, kept: r.kept, may: !r.kept && r.state !== "stopped" && !cannotKeep(r), told: told(r), model: r.model })),
        rows: rows().map(({ lastTest, ...row }) => ({ ...row, testing: on.has(row.key), last: lastTest === null ? null : { state: lastTest.state, at: lastTest.at, kept: lastTest.kept } })),
      };
    },
    looked: () => tests.judge(),
  };
}
