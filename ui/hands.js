// How the changes in hand are told on the Work screen and on a change's own page. No page code in here, so a test can read it as it is.
const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The groups in the order they are shown, each with its words in the first sentence and what it means. */
const GROUPS = [
  ["answer", "Waiting for an answer", "waiting for an answer"],
  ["room", "Waiting for room to test", "waiting for room to test"],
  ["build", "Being built", "being built"],
  ["test", "Running its tests", "running their tests"],
  ["review", "Being reviewed", "being reviewed"],
  ["line", "Being put on the newest code", "being put on the newest code"],
  ["next", "Between two steps", "between two steps"],
];

/** What the owner alone can move, then what is odd, then the rest by what each is doing. A change stands in one place only. */
export function grouped(hands) {
  const longest = (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity), yours = hands.filter((h) => ["owner", "screen"].includes(h.asks));
  const left = hands.filter((h) => !yours.includes(h));
  // Many tokens alone call for nothing: that is said on the row, where it stands.
  const lifts = (h) => h.odd.some((o) => o.kind !== "tokens"), odd = left.filter(lifts).sort((a, b) => (b.doing === "stopped") - (a.doing === "stopped") || b.odd.length - a.odd.length || longest(a, b));
  const rest = GROUPS.map(([doing, name]) => ({ doing, name, hands: left.filter((h) => h.doing === doing && !lifts(h)).sort(longest) })).filter((g) => g.hands.length > 0);
  return { yours, odd, rest };
}

/** Where all of them stand, in one sentence. */
export function headline(hands) {
  const parts = GROUPS.map(([doing, , words]) => [hands.filter((h) => h.doing === doing).length, words]).filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`);
  const stopped = hands.filter((h) => h.doing === "stopped").length, all = stopped > 0 ? [...parts, `${stopped} stopped`] : parts;
  return all.length === 0 ? "Nothing is being worked on." : `${all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`}.`;
}

/** What one change is doing, in a few words. */
export function stands(h) {
  if (h.doing === "review") return h.reviewers.length === 0 ? "Being reviewed" : `Being reviewed for ${h.reviewers.map((r) => LOOKS[r] ?? r).join(" and ")}`;
  if (h.doing === "answer") return h.asks === "hamlet" ? "Waiting for Hamlet to answer" : h.asks === "screen" ? "Waiting for you to look at its screen" : "Waiting for your answer";
  return h.doing === "stopped" ? "Stopped" : GROUPS.find(([doing]) => doing === h.doing)[1];
}
const LOOKS = { architect: "its design", completeness: "missing cases", ux: "how it looks and works", security: "security", contract: "how its parts fit", perf: "speed", "loud-failures": "hidden failures" };

/** The same on a card, where the column says already that it is being built. */
export function step(h) {
  const words = { build: "Writing", room: "Waiting for room to test", test: "Testing", review: "In review", line: "Getting the newest code", next: "Between two steps" }[h.doing];
  return words === undefined ? null : h.tries > 1 ? `${words}, try ${h.tries}` : words;
}

/** Why nothing new starts, or null. */
export function held(state) {
  if (state.crowded) return `No new work starts now: ${state.crowded}.`;
  const names = Object.keys(state.resting);
  return names.length > 0 ? `No new work starts until ${names.map((n) => (n === "claude" ? "Claude" : "Codex")).join(" and ")} has a plan with room.` : null;
}
export { some };
