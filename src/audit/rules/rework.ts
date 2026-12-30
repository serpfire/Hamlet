import { CAUSES, type Cause } from "../causes.ts";
import type { Setback, Task } from "../facts.ts";
import { costliest, facts, task, total, type Loss, type Rule } from "../rule.ts";

const back = (some: Partial<Setback>): Setback => ({ at: 1, ms: 10, cause: "defect", back: true, why: "", ...some });
const CHECK: Readonly<Record<Cause, string>> = {
  defect: "Nothing sent back should rise, and Quality must not get worse.", hamlet: "Nothing sent back should rise, and Quality must not get worse.", clash: "Nothing sent back should rise.",
  question: "Speed should fall.", timeout: "Nothing sent back should rise.", unknown: "The number of unknown causes should fall.",
};

/** What one cause cost, by the time from each setback until the work was handed in again. */
function lossOf(cause: Cause, finished: readonly Task[]): Loss {
  const tasks = finished.flatMap((t) => { const mine = t.setbacks.filter((s) => s.cause === cause); return mine.length === 0 ? [] : [{ id: t.id, ms: total(mine.map((s) => s.ms)), why: mine.find((s) => s.why !== "")?.why ?? "" }]; });
  return { name: CAUSES[cause].name, ms: total(tasks.map((t) => t.ms)), tasks: costliest(tasks), check: CHECK[cause] };
}

export default {
  name: "Nothing sent back",
  definition: "The share of tasks that went live without ever being sent back by a check, a review or landing, and without a try that failed. A builder's question does not count against it. Each setback has one cause, by the words Hamlet wrote down for it, and what fits no rule is counted as unknown.",
  read: ({ finished }) => {
    const all = finished.flatMap((t) => t.setbacks), clean = finished.filter((t) => !t.setbacks.some((s) => s.back)).length;
    return { figure: { value: finished.length === 0 ? null : clean / finished.length, unit: "share", of: finished.length, note: finished.length === 0 ? "No task went live in this time." : `${clean} of ${finished.length} tasks. A builder's question does not count.` },
      causes: (Object.keys(CAUSES) as Cause[]).map((cause) => ({ cause, ...CAUSES[cause], times: all.filter((s) => s.cause === cause).length })),
      losses: (Object.keys(CAUSES) as Cause[]).filter((c) => c !== "unknown").map((c) => lossOf(c, finished)) };
  },
  cases: [
    { says: "a question alone is nothing sent back", facts: facts({ finished: [task({ setbacks: [back({ cause: "question", back: false })] }), task({ setbacks: [back({})] })] }), want: { figure: { value: 0.5, unit: "share", of: 2, note: "1 of 2 tasks. A builder's question does not count." } } },
    { says: "nothing finished is not a hundred percent", facts: facts(), want: { figure: { value: null, unit: "share", of: 0, note: "No task went live in this time." } } },
  ],
} satisfies Rule;
