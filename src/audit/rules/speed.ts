import { at } from "../../measure.ts";
import { facts, task, type Rule } from "../rule.ts";

export default {
  name: "Speed",
  definition: "The typical time from when a task was made until it was first live: half took less, half took more. It includes waiting for other tasks, which the times from ready to live further down leave out.",
  read: ({ finished }) => ({ figure: { value: finished.length === 0 ? null : at(finished.map((t) => t.live - t.made), 0.5), unit: "ms", of: finished.length, note: finished.length === 0 ? "No task went live in this time." : "Waiting included." } }),
  cases: [
    { says: "the middle one of three", facts: facts({ finished: [task({ live: 10 }), task({ live: 500 }), task({ made: 100, live: 130 })] }), want: { figure: { value: 30, unit: "ms", of: 3, note: "Waiting included." } } },
    { says: "nothing finished is not zero", facts: facts(), want: { figure: { value: null, unit: "ms", of: 0, note: "No task went live in this time." } } },
  ],
} satisfies Rule;
