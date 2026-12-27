// The orchestrator decides everything else, and says what it decided and why where the owner can read it and change it. This is
// the one place the rule is written.

export const PARTS: Readonly<Record<string, string>> = {
  money: "prices, plans, trials and new spending",
  data: "deleting data, or a database change that alters or removes data that is there",
  access: "giving anyone more access, handing an account or its data to someone else, or changing how people sign in",
  scope: "launch scope, priorities, and anything that reverses an earlier decision of the owner's",
  screen: "a real product choice about what a screen offers. How it looks and feels is settled with the owner on the screen itself while it is being built, and by the team while the owner sleeps",
  step: "a step only the owner can do, such as a personal sign-in",
};

export const OWNERS = Object.entries(PARTS).map(([name, what]) => `- ${name}: ${what}`).join("\n");
export const LEADS = "new empty tables, changes that only tighten access, bug fixes, build order and routine deploys";
