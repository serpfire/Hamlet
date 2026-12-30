// What a rule of the audit is: a name, its definition in plain words, what it reads from the facts, and past cases it must still
// answer as it did. A new question is a new file in rules/. test/audit.test.ts tries the cases of every one.
import { NO_TIME, type Facts, type Landing, type Task } from "./facts.ts";

/** Fewer than this many say too little to go by. */
export const ENOUGH = 20;
/** One of the numbers on top. Without a value it was not measured, and `note` says why. */
export type Figure = Readonly<{ value: number | null; unit: "per 100" | "ms" | "tokens" | "share"; /** How many it was counted over. */ of: number; note: string }>;
/** One thing that costs time, with the tasks that show it, the costliest first. */
export type Loss = Readonly<{ name: string; ms: number; tasks: readonly Readonly<{ id: string; ms: number; why?: string }>[]; check: string }>;
export type Answer = Readonly<{ figure?: Figure; losses?: readonly Loss[]; [more: string]: unknown }>;
export type Rule = Readonly<{ name: string; definition: string; read: (facts: Facts) => Answer; cases: readonly Readonly<{ says: string; facts: Facts; /** The part of the answer that the case is about. */ want: object }>[] }>;

export const task = (some: Partial<Task> = {}): Task => ({ id: "a/t", title: "t", made: 0, live: 60_000, lines: 10, once: true, tokens: 0, setbacks: [], time: NO_TIME, ...some });
export const landing = (some: Partial<Landing> = {}): Landing => ({ sha: "1", at: 0, task: "a/t", made: 0, words: "", listed: false, lines: 0, out: 0, wrote: {}, ...some });
export const facts = (some: Partial<Facts> = {}): Facts => ({ from: 0, to: 100 * 3_600_000, finished: [], all: [], landings: [], tokens: { building: 0, reviewing: 0, orchestrator: 0, other: 0, told: { cached: 0, fresh: 0, written: 0 } }, ...some });

/** The costliest first, and by name where two cost the same, so that the order never depends on how they were read. */
export const costliest = <T extends Readonly<{ id: string; ms: number }>>(list: readonly T[]): T[] => [...list].sort((a, b) => b.ms - a.ms || (a.id < b.id ? -1 : 1));
export const total = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);
