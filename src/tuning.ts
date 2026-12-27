// What the owner set on the Settings page in the place of what harness.json says: whether new work starts, and how many agents work at once.
// It works at once and outlasts a restart. Each is one row, `set.<key>`, and without a row harness.json holds. A row that cannot be
// used is passed over and shown, and never stops Hamlet.
import type { Rules } from "./engine.ts";
import type { Store } from "./store.ts";

/** The most agents there may be. The least is 1: to start nothing, the owner pauses new work. */
export const MOST = 30;
export const KEYS = ["new-work", "agents"] as const;
export type Key = (typeof KEYS)[number];
export const isKey = (key: string): key is Key => (KEYS as readonly string[]).includes(key);
export const rowOf = (key: Key): string => `set.${key}`;

/** Why a value cannot be used, or null. */
export function problem(key: Key, value: string): string | null {
  if (key === "new-work") return value === "on" || value === "off" ? null : "it has to be on or off";
  return /^[1-9]\d?$/.test(value) && Number(value) <= MOST ? null : `it has to be a whole number from 1 to ${MOST}`;
}

/** `set` is what is stored and can be used, and `bad` what is stored and cannot. `usual` is what holds without either, and `now` what holds. */
export type Tuned = Readonly<{ set: string | null; bad: string | null; usual: string; now: string }>;
export function look(store: Store, base: Rules, key: Key): Tuned {
  const row = store.setting(rowOf(key)), usual = key === "new-work" ? "on" : String(base.slots), ok = row !== null && problem(key, row) === null;
  return { set: ok ? row : null, bad: ok ? null : row, usual, now: ok ? row : usual };
}

/** Whether the owner paused all new work: no try starts, whatever asks for it. */
export const workPaused = (store: Store): boolean => store.setting(rowOf("new-work")) === "off";

/** The rules as they hold now. A provider that could take every place still can when there are more of them, and one with fewer keeps its number. */
export function tuned(store: Store, base: Rules): Rules {
  const { set } = look(store, base, "agents");
  if (set === null) return base;
  const slots = Number(set);
  return { ...base, slots, providers: Object.fromEntries(Object.entries(base.providers).map(([p, n]) => [p, n >= base.slots ? Math.max(n, slots) : n])) };
}
