import type { Part, Task } from "../facts.ts";
import { costliest, facts, task, total, type Rule } from "../rule.ts";

const BARS: readonly (readonly [name: string, parts: readonly Part[]])[] = [["Waiting for other tasks", ["others"]], ["Landing", ["landing"]], ["Building and fixing", ["building"]], ["Everything else", ["review", "you", "start", "answer"]]];
/** What could be shorter without less being built. Building is no loss by itself: what it repeats stands under its cause. */
const LOSSES: readonly (readonly [part: Part, name: string, check: string])[] = [
  ["others", "Tasks waiting for other tasks", "Speed should fall, and the bar for waiting should get shorter."],
  ["landing", "Getting finished work live", "Speed should fall, and the bar for landing should get shorter. Quality must not get worse."],
  ["you", "Work waiting for you", "Speed should fall, and the bar for everything else should get shorter."],
  ["start", "Work waiting to start", "Speed should fall, and the bar for everything else should get shorter."],
  ["answer", "Waiting for an answer or for help", "Speed should fall, and the bar for everything else should get shorter."],
  ["review", "Reviews", "Speed should fall, and Quality must not get worse."],
];
const spent = (t: Task, part: Part): number => t.time[part].wait + t.time[part].work;
const one = (time: Partial<Task["time"]>) => facts({ finished: [task({ time: { ...task().time, ...time } })] });

export default {
  name: "Where the time goes",
  definition: "Every moment from when a task was made until it was first live, counted once. Landing is the line, the tests of the batch and the deploy. Building and fixing holds the checks after each turn. Everything else is reviews, waiting to start, for an answer or help, and for you. Work waits to start when it was let go and has no agent yet: no place was free, the machine was full, or it was paused.",
  read: ({ finished }) => ({
    bars: BARS.map(([name, parts]) => ({ name, wait: total(finished.flatMap((t) => parts.map((p) => t.time[p].wait))), work: total(finished.flatMap((t) => parts.map((p) => t.time[p].work))) })),
    losses: LOSSES.map(([part, name, check]) => {
      const tasks = costliest(finished.filter((t) => spent(t, part) > 0).map((t) => ({ id: t.id, ms: spent(t, part) })));
      return { name, ms: total(tasks.map((t) => t.ms)), tasks, check };
    }),
  }),
  cases: [
    { says: "waiting and working are kept apart in every bar, and the last bar holds all the rest", facts: one({ landing: { wait: 5, work: 7 }, you: { wait: 3, work: 0 }, review: { wait: 0, work: 2 } }), want: { bars: [{ name: "Waiting for other tasks", wait: 0, work: 0 }, { name: "Landing", wait: 5, work: 7 }, { name: "Building and fixing", wait: 0, work: 0 }, { name: "Everything else", wait: 3, work: 2 }] } },
  ],
} satisfies Rule;
