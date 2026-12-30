// Which part of Hamlet a suggested change is about, so that the owner finds it in the list on Progress. Whoever writes one down
// names its group. One that has none, such as what the owner asks for on the page, is sorted by the words of its title.
export const GROUPS: Readonly<Record<string, string>> = {
  live: "The live app", questions: "Your yes and questions to you", screens: "Screens and previews", building: "Building", reviewing: "Reviewing",
  testing: "Testing", landing: "Landing", tracker: "The tracker", room: "Room on the computers", hamlet: "Hamlet's own pages and tools",
};
const WORDS: readonly (readonly [group: string, words: RegExp])[] = [
  ["live", /\blive (?:error|step|app)|look_up|account\b/i],
  ["tracker", /tracker|shelve|track_work|follow-up/i],
  ["questions", /The owner's (?:own )?(?:yes|answer|word|ok)\b|question|\bcard\b|needs you|release_on|asks? The owner/i],
  ["screens", /\blooks?\b|screen|preview|draws?\b/i],
  ["reviewing", /review|finding/i],
  ["room", /\bload (?:line|reading)|free places/i],
  ["testing", /\btests?\b|\bchecks?\b|journeys/i],
  ["landing", /\bland(?:s|ed|ing)?\b|batch|queue|merge|migration/i],
  ["building", /task|builder|agent|worktree|package|swarm/i],
];
export const groupOf = (title: string, given: string | null = null): string => (given !== null && Object.hasOwn(GROUPS, given) ? given : WORDS.find(([, words]) => words.test(title))?.[0] ?? "hamlet");
