// A power is on unless a row `power.off.<name>` stands in the settings, and only the owner's own hand on the page writes that row:
// not the orchestrator, not an agent, and not a session, also when it passes on the owner's words. Every use is kept as the
// orchestrator's own act and told to the owner in the next update. What a power may not do is code beside it and no setting, so
// that no power can widen itself or another.
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";

export const POWERS = {
  "edit-protected": { about: "Grant one task one edit to one named file under .claude", perDay: 10 },
  "choose-model": { about: "Choose the model and effort of a task", perDay: 30 },
  "card-answers": { about: "Let a held change go on an answer you gave to a card about related work", perDay: 10 },
  "undo-live": { about: "Take one live change out of the app", perDay: 3 },
  "live-errors": { about: "Read the live app's errors regularly, and undo a change on what they show", perDay: 3 },
  "shelve-items": { about: "Close or park a tracker item that you decided against, each time only on your answer", perDay: 10 },
  "combine-items": { about: "Combine tracker items that ask for the same work into one of them, each time only on your answer", perDay: 60 },
  "close-done": { about: "Close a tracker item as done, each time only on proof: its code is live, you said so, or your answer to a card shows it", perDay: 200 },
  "live-steps": { about: "Run one of a fixed list of live steps, such as a deploy, each time only on your yes", perDay: 30 },
} as const;
export type Power = keyof typeof POWERS;
/** Used only on a yes of the owner's to that very thing, so the owner is told of it as that. */
export const ON_YES: readonly string[] = ["live-steps", "shelve-items", "combine-items"];
const DAY = 86_400_000, key = (power: Power): string => `power.off.${power}`;

export const powerOn = (store: Store, power: Power): boolean => store.setting(key(power)) === null;
const usedToday = (store: Store, power: Power): number => store.one("select count(*) n from events where type = 'power.used' and seq > 0 and at > ? and json_extract(data, '$.power') = ?", store.now() - DAY, power)!.n;

/** Refuses a power that is off, one in any hand but the orchestrator's, and one that is used up for the day. */
export function needPower(store: Store, power: Power, by: string): void {
  if (by !== "orchestrator") throw new Refused(["this is a power of the orchestrator's own. The owner does it on the page"]);
  if (!powerOn(store, power)) throw new Refused([`The owner has switched this off (${power}), and only the owner can switch it on again`]);
  if (usedToday(store, power) >= POWERS[power].perDay) throw new Refused([`this was used ${POWERS[power].perDay} times in a day, which is all it may be. Ask the owner with ask_owner, or wait`]);
}

/** Keeps one use as the orchestrator's own act. The next update tells the owner of it. Call with what it did, in one transaction. */
export const usedPower = (store: Store, power: Power, ref: string, words: string, more: object = {}): void => store.event("power.used", ref, { power, by: "orchestrator", words, ...more });

/** The owner's switch. */
export function switchPower(store: Store, name: string, on: boolean, by: string): string {
  if (by !== "owner") throw new Refused(["only the owner switches a power, with the switch on the page"]);
  if (!Object.hasOwn(POWERS, name)) throw new Refused([`power is one of ${Object.keys(POWERS).join(", ")}`]);
  const power = name as Power, was = powerOn(store, power);
  if (was !== on) store.tx(() => (store.set(key(power), on ? null : by), store.event("power.switched", power, { was: was ? "on" : "off", now: on ? "on" : "off", by })));
  return `${power} is ${on ? "on" : "off"}`;
}

/** Every power as it stands, for the page. */
export const powersNow = (store: Store): object[] => (Object.entries(POWERS) as [Power, { about: string; perDay: number }][]).map(([name, { about, perDay }]) => {
  const last = store.one("select at, ref, json_extract(data, '$.words') words from events where type = 'power.used' and seq > 0 and json_extract(data, '$.power') = ? order by seq desc limit 1", name);
  return { name, on: powerOn(store, name), about, per_day: perDay, used_today: usedToday(store, name), last: last ?? null };
});
