import { facts, task, type Rule } from "../rule.ts";

const told = { cached: 80, fresh: 15, written: 5 };

export default {
  name: "Cost",
  definition: "All tokens Hamlet used in this time, for builders, reviews, the orchestrator and work that came to nothing, shared out over the tasks that went live in it. Stored, new and written tokens are counted alike, since how a plan counts them is not known. Only builders' tokens are written down by kind.",
  read: ({ finished, tokens }) => {
    const { told, ...parts } = tokens, all = parts.building + parts.reviewing + parts.orchestrator + parts.other, known = told.cached + told.fresh + told.written, share = (n: number, of: number): number => (of === 0 ? 0 : n / of);
    return { figure: { value: finished.length === 0 || all === 0 ? null : all / finished.length, unit: "tokens", of: finished.length, note: finished.length === 0 ? "No task went live in this time." : all === 0 ? "No tokens were written down." : "The orchestrator, and work that came to nothing, included." },
      parts, kinds: known === 0 ? null : { known: share(known, all), cached: share(told.cached, known), fresh: share(told.fresh, known), written: share(told.written, known) } };
  },
  cases: [
    { says: "the orchestrator's share counts too, and kinds are told only for what is known", facts: facts({ finished: [task(), task()], tokens: { building: 100, reviewing: 60, orchestrator: 40, other: 0, told } }), want: { figure: { value: 100, unit: "tokens", of: 2, note: "The orchestrator, and work that came to nothing, included." }, kinds: { known: 0.5, cached: 0.8, fresh: 0.15, written: 0.05 } } },
    { says: "tokens with nothing finished give no cost for each", facts: facts({ tokens: { building: 9, reviewing: 0, orchestrator: 0, other: 0, told } }), want: { figure: { value: null, unit: "tokens", of: 0, note: "No task went live in this time." } } },
  ],
} satisfies Rule;
