// The planner's own part of a brief, and the two reasons in it that free work from having to prove itself (bites.ts).
export const HEAD = "\n\n# From the planner\n\n";
/** How the reason begins why a task is meant to change nothing. A reviewer is told to look for it (review.ts). */
export const SAME = "Meant to change nothing that anyone could notice:";
/** How the reason begins why no test can show that a task works. */
export const NO_TEST = "Why no check here runs a test:";

/** A brief as its planner wrote it, without the lists under it. */
export const withoutLists = (brief: string): string => brief.split(HEAD)[0];
export const under = (parts: readonly string[]): string => (parts.length === 0 ? "" : `${HEAD}${parts.join("\n\n")}`);
export const parts = (brief: string): string[] => brief.split(HEAD).slice(1).flatMap((all) => all.split("\n\n")).map((p) => p.trim()).filter((p) => p !== "");
/** Whether the planner's part of a brief gives this reason. The same words in the brief itself are none. */
export const marked = (brief: string, mark: string): boolean => parts(brief).some((p) => p.startsWith(mark));
/** A brief without these reasons, for work they were not given for. */
export const unmarked = (brief: string, marks: readonly string[]): string =>
  (marks.some((m) => marked(brief, m)) ? `${withoutLists(brief).trimEnd()}${under(parts(brief).filter((p) => !marks.some((m) => p.startsWith(m))))}` : brief);
/** A brief with these words at the end of its own part. They may hold what a builder wrote, so nothing in them can pass for the planner's part. */
export const withWords = (brief: string, words: string): string =>
  `${withoutLists(brief).trimEnd()}\n\n${words.replaceAll(HEAD.trim(), "(From the planner)")}${under(parts(brief))}`;
/** Models fill in a field they should leave out with a word such as this. In a change of a task it takes the reason away. */
export const isNone = (text: string): boolean => /^(?:none|no|false|n\/a)\.?$/i.test(text.trim());
