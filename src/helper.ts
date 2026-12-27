// A second mind for work that a builder could not bring through review: after two fixes a problem is still open, so one fresh
// session on the strongest model takes the task over, once. It has a builder's place and rights, and every check and review runs on
// its work as on any other. It uses the owner's plan only while enough of the plan is left, and it can be switched off at any time.
import type { Row, Store } from "./store.ts";

export type HelperRules = Readonly<{
  /** The first that is available is used. `level` names a model's own share of the plan, as the plan's usage page has it. */
  models: readonly Readonly<{ model: string; effort: string; level?: string }>[];
  /** How many reviews must have ended with a problem still open after its fix. */
  after: number;
  perDay: number;
  /** The percentage used at which a share of the plan is left to the builders. */
  stopAt: number;
  /** The same on a plan that could be charged past its limits, or that has not said whether it can. */
  stopAtOpen: number;
}>;
export type Mind = Readonly<{ model: string; effort: string }>;
type Level = Readonly<{ name: string; used: number }>;

const OFF = "helper.off", DAY = 86_400_000;
const spentKey = (store: Store, provider: string, model: string): string => `helper.out.${provider}.${store.plan(provider)}.${model}`;

export const helperOff = (store: Store): boolean => store.setting(OFF) !== null;

export function switchHelper(store: Store, on: boolean, by: string): void {
  if (on === !helperOff(store)) return;
  store.tx(() => (store.set(OFF, on ? null : by), store.event("helper.switched", "helper", { on, by })));
}

const levelsNow = (store: Store, provider: string): Level[] => JSON.parse(store.setting(`level.${provider}.${store.plan(provider)}`) ?? "{}").levels ?? [];

/** Whether the plan in use said, in its newest answer to any session, that it cannot be charged past its limits. */
function closed(store: Store, provider: string): boolean {
  const said = store.all("select value from settings where substr(key, 1, ?) = ?", ...((k: string) => [k.length, k] as const)(`limit.${provider}.${store.plan(provider)}.`)).map((r) => JSON.parse(r.value)).sort((a, b) => b.at - a.at)[0];
  return said?.extra === false;
}

/** The model a helper uses now, or null when too little of the plan is left for any, or nobody can say how much is. */
export function mindNow(store: Store, rules: HelperRules, provider: string): Mind | null {
  const levels = levelsNow(store, provider), own = new Set(rules.models.map((m) => m.level));
  const stopAt = closed(store, provider) ? rules.stopAt : Math.min(rules.stopAt, rules.stopAtOpen);
  // Shares for one model say nothing of the others. All the rest count for every model.
  const shared = levels.filter((l) => !own.has(l.name) && (!l.name.includes("(") || l.name.includes("(all models)")));
  if (shared.length === 0 || shared.some((l) => l.used >= stopAt)) return null;
  const found = rules.models.find(({ model, level }) => {
    const left = level === undefined ? 0 : levels.find((l) => l.name === level)?.used ?? 100;
    return left < stopAt && Number(store.setting(spentKey(store, provider, model)) ?? 0) <= store.now();
  });
  return found === undefined ? null : { model: found.model, effort: found.effort };
}

/** Why a model that is not the builders' own is not to be used now, or null. It stands under the same limits as the helper: too little of the
    plan left, or a model that turned out not to be there. */
export function leftFor(store: Store, rules: HelperRules | null, provider: string, model: string, own: string | undefined): string | null {
  if (model === own) return null;
  const found = rules?.models.find((m) => m.model === model), levels = levelsNow(store, provider);
  if (!rules || !found) return `${model} is not one this project allows`;
  if (Number(store.setting(spentKey(store, provider, model)) ?? 0) > store.now()) return `${model} is not available now`;
  const stopAt = closed(store, provider) ? rules.stopAt : Math.min(rules.stopAt, rules.stopAtOpen), names = new Set(rules.models.map((m) => m.level));
  const shared = levels.filter((l) => !names.has(l.name) && (!l.name.includes("(") || l.name.includes("(all models)")));
  if (shared.length === 0) return "nobody can say how much of the plan is left";
  const used = Math.max(...shared.map((l) => l.used), found.level === undefined ? 0 : levels.find((l) => l.name === found.level)?.used ?? 100);
  return used >= stopAt ? `${used}% of the plan's share for ${model} is used, and from ${stopAt}% on the rest is for the builders' own model` : null;
}

/** A model turned out not to be available. It is asked for again when its limit comes back, or in a day. */
export function noteOut(store: Store, provider: string, model: string, resetsAt: number | null): void {
  store.set(spentKey(store, provider, model), String(resetsAt === null ? store.now() + DAY : Math.max(resetsAt * 1000, store.now() + DAY / 24)));
}

export const isHelper = (store: Store, attempt: string): boolean => store.one("select 1 from events where type = 'helper.called' and ref = ?", attempt) !== undefined;

/** Gives a task's next attempt to a helper, when one may be called. Call inside a transaction, after the review was recorded. */
export function callHelper(store: Store, rules: HelperRules | null, provider: string, task: string, next: string): boolean {
  if (rules === null || helperOff(store)) return false;
  const open = store.one("select count(*) n from events where type = 'review.ended' and ref glob ? and json_extract(data, '$.stuck') is not null", `${task}#*`)!.n;
  const before = store.one("select count(*) n from events where type = 'helper.called' and ref glob ?", `${task}#*`)!.n;
  const today = store.one("select count(*) n from events where type = 'helper.called' and at > ?", store.now() - DAY)!.n;
  if (open < rules.after || before > 0 || today >= rules.perDay) return false;
  const mind = mindNow(store, rules, provider);
  if (mind === null) {
    store.event("helper.paused", task, { extraOff: closed(store, provider), levels: levelsNow(store, provider) });
    return false;
  }
  store.event("helper.called", next, { ...mind, levels: levelsNow(store, provider) });
  return true;
}

/** What a helper's work came to, with the models that did it, so that they can be compared. Call when its attempt ends. */
export function helperEnded(store: Store, attempt: Row, ok: boolean): void {
  if (!isHelper(store, attempt.id)) return;
  const turns = store.all("select data from events where type = 'worker.turn' and ref = ?", attempt.id).map((e) => JSON.parse(e.data));
  const sum = (key: string): number => turns.reduce((n, t) => n + (t[key] ?? 0), 0);
  store.event("helper.ended", attempt.id, { ok, models: [...new Set(turns.map((t) => t.ran ?? t.model))], tokens: sum("tokens"), fresh: sum("fresh"), said: sum("said"), levels: levelsNow(store, attempt.provider) });
}

/** What a helper is told besides the task: what each builder said it did, and why that did not hold. */
export function helperBrief(store: Store, attempt: string): string {
  if (!isHelper(store, attempt)) return "";
  const task = attempt.slice(0, attempt.lastIndexOf("#"));
  const tries = store.all("select id, n, note from attempts where task = ? and id != ? order by n", task, attempt).map((a) => {
    const said = store.one("select json_extract(data, '$.said') said from events where type = 'turn.ended' and ref glob ? and json_extract(data, '$.said') != '' order by seq desc limit 1", `${a.id}:turn:*`)?.said;
    return `## Try ${a.n}\n\n${said ? `Its builder's last words: ${said}\n\n` : ""}Why it ended: ${String(a.note ?? "not recorded").slice(0, 6000)}`;
  });
  return [`# You take over a task that others could not finish

Their fixes left problems open in review. Their work is in your worktree. You have one try, and nobody takes over after you.
- Find out first why the fixes did not hold. Look for one cause behind the open problems, in the code around the change as well as in it, before you edit.
- You may replace their approach with a simpler one that does what the task asks. Do not patch around a problem to quiet a reviewer.
- If a problem is not real, show that with evidence and leave the code as it is.
- Every check and review runs on your work too. You cannot skip, loosen or approve any of them.
- In your last message, say what the cause was and what you did about it.`, ...tries].join("\n\n");
}

/** How the cases went, a line for each, newest first. */
export function helperCases(store: Store): object[] {
  return store.all("select at, ref, data from events where type = 'helper.called' order by seq desc limit 50").map((c) => {
    const end = store.one("select data from events where type = 'helper.ended' and ref = ? order by seq desc limit 1", c.ref), task = c.ref.slice(0, c.ref.lastIndexOf("#"));
    return { attempt: c.ref, at: new Date(c.at).toISOString(), asked: JSON.parse(c.data), ended: end ? JSON.parse(end.data) : null, landed: store.one("select 1 from cars where task = ? and state = 'landed'", task) !== undefined };
  });
}
