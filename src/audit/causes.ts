// The one cause of each setback, by the words Hamlet wrote down for it. What fits no line here is unknown, and is counted as that.
export type Cause = "defect" | "hamlet" | "clash" | "question" | "timeout" | "unknown";

export const CAUSES: Readonly<Record<Cause, Readonly<{ name: string; means: string }>>> = {
  defect: { name: "Real faults in the work", means: "A test, a guard or a reviewer found something wrong with the change." },
  hamlet: { name: "Hamlet's own rules and faults", means: "Hamlet sent it back for one of its own rules, such as a screen nobody looked at, or broke off by itself." },
  clash: { name: "Clashes with newer work", means: "The change no longer fitted on what had landed meanwhile." },
  question: { name: "Questions, and your wishes", means: "The builder waited for an answer, or you asked for something else on its screen." },
  timeout: { name: "Work that ran out of time", means: "The builder used up its time or its turns." },
  unknown: { name: "Cause not known", means: "What was written down fits no rule." },
};

/** The first line that fits decides, so what names a cause more surely stands higher. */
const SIGNS: readonly (readonly [Cause, RegExp])[] = [
  ["timeout", /^(the (review|checks) did not finish: )?([\w-]+: )?it ran out of time|^it used all \d+ turns/m],
  ["defect", /^\$ |\bfail(s|ed)? on current main|your change breaks|passes alone but fails|findings? (is|are) still open|^the review found (a|\d+) problem/im],
  ["clash", /no longer fits|^It clashes with|^Conflict marks are still in/m],
  ["hamlet", /^You changed a screen but|^You have looked at \d+ of|^the owner is there now|^the owner has not been told|^You changed files that|^Your worktree has no change|Prompt is too long|\bENOTEMPTY\b|^git worktree |could not be claimed|^claude ended |the (review|checks) did not finish/m],
  ["question", /^The owner's comment on the screen/m],
];

export function causeOf(type: string, why: string): Cause {
  if (type === "turn.ended") return "question";
  // A try that ends since a check says the same twice has the cause of that check.
  const said = why.replace(/^it failed as before, and nothing in it had changed: /, "");
  return SIGNS.find(([, sign]) => sign.test(said))?.[0] ?? "unknown";
}
