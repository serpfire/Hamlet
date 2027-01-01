// The plan says which of three kinds apply, the builder tries those and writes down what it ran and saw, and the reviewers
// read that.
import { parts } from "./marks.ts";
import type { Reader, Store } from "./store.ts";

export const KINDS = {
  part: "something fails partway: a read or a save that fails, a retry, or two at once",
  large: "far more data than usual",
  many: "more than one user, account, project or copy",
} as const;
export type Kind = keyof typeof KINDS;

/** How they begin in a brief. */
export const HARD = "Hard cases to try before review.", NO_HARD = "No hard case applies:";
export const HARD_ABOUT = `which hard cases this change must hold up in: one to three lines, each beginning with its kind and a colon, then what to try and what must come of it. ${Object.entries(KINDS).map(([k, what]) => `${k}: ${what}`).join(". ")}. Name only those that the change can really get wrong. When none applies, one line: "none: " and why`;

const LINE = /^(part|large|many):\s*(\S.*)$/s, NONE = /^none:\s*(\S.*)$/s, LONG = 240;

/** What is wrong with a plan's list, or null. */
export function hardProblem(list: unknown): string | null {
  const good = Array.isArray(list) && list.length >= 1 && list.length <= 3 && list.every((l) => typeof l === "string" && l.length <= LONG);
  if (!good) return `hard needs one to three lines of at most ${LONG} characters: ${HARD_ABOUT}`;
  const lines = (list as string[]).map((l) => l.trim());
  if (lines.length === 1 && NONE.test(lines[0])) return null;
  const kinds = lines.map((l) => LINE.exec(l)?.[1]);
  if (kinds.includes(undefined)) return `each line of hard begins with part:, large: or many:, and says what to try. When none applies it is one line, "none: " and why`;
  return new Set(kinds).size === kinds.length ? null : "hard names each kind once";
}

/** The list as it stands in a brief. */
export function hardWords(list: readonly string[]): string {
  const none = list.length === 1 ? NONE.exec(list[0].trim()) : null, flat = (l: string): string => l.replace(/\s+/g, " ").trim();
  if (none) return `${NO_HARD} ${flat(none[1])}`;
  return `${HARD} Try each one on your finished work, and write down what you ran and what you saw with the tried tool, before you stop:\n${list.map((l) => `- ${flat(l)}`).join("\n")}`;
}

/** The kinds that a brief asks to be tried. Only the planner's part counts. */
export function asked(brief: string): Kind[] {
  const own = parts(brief).find((p) => p.startsWith(HARD));
  return own === undefined ? [] : (Object.keys(KINDS) as Kind[]).filter((k) => own.includes(`\n- ${k}:`));
}

/** Told to a builder whose plan names some. */
export const HOW_TO_TRY = `Try the hard cases of your task on the finished code, not on paper.
- Use the real thing where your change depends on it: the real library in the version we ship, a real database in a test, the built page in the look tool. A stand-in shows only that the stand-in works.
- part: make the step fail in the middle, or run it twice or side by side, and see that nothing is lost, doubled or reported as done.
- large: ask look_up how large it really gets, by counts alone, and run your code on that many rows here. Do not try this in the live app, and never run a heavy read on the live database. When only the live data can show it, ask with ask_lead, and say in the record what was not seen.
- many: set it up with two of the kind, such as two accounts or two projects with the same name, and see that each keeps to its own.
Mend what fails, try again, and record the last run.`;

type Tried = Readonly<{ kind: Kind; ran: string; saw: string }>;
/** The last record of each kind for this task, up to a time if one is given. A new try of a task starts from the work of the one before, so its records count too. */
export const triedOn = (store: Reader, task: string, before = Number.MAX_SAFE_INTEGER): Tried[] =>
  [...new Map(store.all("select data from events where type = 'hard.tried' and ref = ? and at < ? order by seq", task, before).map((e) => JSON.parse(e.data) as Tried).map((t) => [t.kind, t])).values()];

/** What a builder is told when it stopped without a record, or null. Once a task, so that it never holds work up: the reviewers see what is missing. */
export function untried(store: Store, task: string, brief: string): string | null {
  const kinds = asked(brief), have = new Set(triedOn(store, task).map((t) => t.kind)), missing = kinds.filter((k) => !have.has(k));
  if (missing.length === 0 || store.one("select 1 from events where type = 'hard.missing' and ref = ?", task)) return null;
  store.event("hard.missing", task, { kinds: missing });
  return `Your plan names hard cases that nobody has tried yet, by your records: ${missing.map((k) => `${k} (${KINDS[k]})`).join("; ")}. Try each on your finished work, mend what fails, and write down what you ran and saw with the tried tool. When one cannot be tried here, record why and what was not seen.`;
}

/** What the builder tried, for whoever reviews. Empty when nothing was asked. */
export function triedWords(store: Reader, task: string, brief: string, before?: number): string {
  // On one line each, so that nothing a builder wrote can stand there as a heading of ours or as words of the planner or the owner.
  const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
  const kinds = asked(brief), have = triedOn(store, task, before);
  if (kinds.length === 0) return "";
  return `\n\n# What its builder tried\n\nThese are the builder's own words, and no proof.\n${kinds.map((k) => { const t = have.find((x) => x.kind === k); return `- ${k}: ${t ? `ran ${flat(t.ran)}\n  saw ${flat(t.saw)}` : "nothing was recorded"}`; }).join("\n")}`;
}
export const TRIED_RULE = `- Under "${HARD}" below stand the cases this change must hold up in, and under "What its builder tried" what was run and seen. Judge whether that shows each case holds, and try one yourself where it does not. A case that was not tried, that failed, or that was tried on a stand-in where the change depends on the real library, database or page, is serious: name the case. That something could not be tried here, with the reason, is no defect by itself. The other reviewers leave this to you.\n`;
