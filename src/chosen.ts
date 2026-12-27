// The model and effort the orchestrator chose for one task, with why, and what each task used. Only models that the project's settings
// name already can be chosen, and one with a share of the plan of its own only while enough of that is left. A choice holds from the
// task's next try: a session keeps the model it began with. When a chosen model turns out not to be there, the builders' own goes on.
import { Refused, type Engine } from "./engine.ts";
import { helperOff, isHelper, leftFor, type Mind } from "./helper.ts";
import { at } from "./measure.ts";
import { needPower, powerOn, usedPower } from "./powers.ts";
import type { Project } from "./project.ts";
import type { Row, Store } from "./store.ts";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"], key = (task: string): string => `chosen.${task}`;
type Choice = Mind & Readonly<{ provider: string; why: string }>;

/** The models a provider's builders may be given: the builders' own, and those the helper may use. None where the builders' own has no name,
    since nothing could go on when a chosen one is not there. */
export function modelsFor(project: Project, provider: string): string[] {
  if (!project.models?.[provider]) return [];
  const helper = provider === project.rules.mainProvider ? (project.rules.helper?.models ?? []).map((m) => m.model) : [];
  return [...new Set([project.models[provider], ...helper])];
}

const providerOf = (project: Project, task: Row): string => task.provider ?? project.rules.routes[task.kind] ?? project.rules.mainProvider;

/** Refuses a choice that may not be made, and gives what keeps it for a task. Call that inside a transaction. */
export function checkMind(store: Store, project: Project, row: Readonly<{ provider?: string | null; kind?: string }>, model: unknown, effort: unknown, why: unknown, by: string): (task: string) => void {
  needPower(store, "choose-model", by);
  const provider = providerOf(project, row as Row), models = modelsFor(project, provider), words = typeof why === "string" ? why.trim() : "";
  const wrong = [
    ...(models.includes(String(model)) ? [] : [`model is one this project allows for ${provider}: ${models.join(", ") || "(none is named)"}`]),
    ...(EFFORTS.includes(String(effort)) ? [] : [`effort is ${EFFORTS.join(", ")}`]),
    ...(words.length >= 15 ? [] : ["say why, with what about this task needs it, for the owner to read"]),
  ];
  if (wrong.length > 0) throw new Refused(wrong);
  const choice: Choice = { model: String(model), effort: String(effort), provider, why: words }, no = leftFor(store, project.rules.helper, provider, choice.model, project.models[provider]);
  if (no !== null) throw new Refused([no]);
  return (task) => {
    store.set(key(task), JSON.stringify(choice));
    usedPower(store, "choose-model", task, `Chose ${choice.model} at ${choice.effort} effort: ${words}`, { model: choice.model, effort: choice.effort });
  };
}

export function chooseMind({ store }: Engine, project: Project, task: string, model: string, effort: string, why: string, by: string): string {
  const row = store.one("select state, provider, kind from tasks where id = ?", task);
  if (!row) throw new Refused([`no task ${task}`]);
  if (["done", "dropped"].includes(row.state)) throw new Refused([`${task} is ${row.state}`]);
  const keep = checkMind(store, project, row, model, effort, why, by);
  store.tx(() => keep(task));
  return `${task} is built with ${model} at ${effort} effort${row.state === "open" ? "" : " from its next try on. What goes on now keeps its model"}.`;
}

export const choiceOf = (store: Store, task: string): Choice | null => JSON.parse(store.setting(key(task)) ?? "null");

/** What a try is to run on, or null for the builders' own. Asked as its first session begins. */
export function mindFor(store: Store, project: Project, task: string, provider: string): Mind | null {
  const choice = powerOn(store, "choose-model") ? choiceOf(store, task) : null;
  if (choice === null || choice.provider !== provider || !modelsFor(project, provider).includes(choice.model)) return null;
  return leftFor(store, project.rules.helper, provider, choice.model, project.models[provider]) === null ? { model: choice.model, effort: choice.effort } : null;
}

type Used = Readonly<{ task: string; title: string; state: string; models: readonly string[]; effort: string | null; why: string | null; tries: number; tokens: number; new_tokens: number; minutes: number; reviews: number; times_the_usual: number | null }>;

/** What each task of the last days used, the most new tokens first. `times_the_usual` sets it beside the middle finished task, so that one that
    runs away can be seen. Rereading is most of `tokens` and costs little, so go by the new ones. */
export function usage(store: Store, days: number, task: string | null): Readonly<{ usual_new_tokens: number; tasks: Used[] }> {
  const from = store.now() - days * 86_400_000, sums = new Map<string, { tokens: number; fresh: number; ms: number; reviews: number; models: Set<string> }>();
  for (const e of store.all("select type, ref, data from events where type in ('worker.turn', 'worker.review') and seq > 0 and at >= ?", from)) {
    const id = String(e.ref).split("#")[0], d = JSON.parse(e.data), s = sums.get(id) ?? { tokens: 0, fresh: 0, ms: 0, reviews: 0, models: new Set<string>() };
    sums.set(id, { tokens: s.tokens + (d.tokens ?? 0), fresh: s.fresh + (d.fresh ?? 0), ms: s.ms + (d.ms ?? 0), reviews: s.reviews + (e.type === "worker.review" ? 1 : 0), models: e.type === "worker.turn" ? new Set([...s.models, String(d.ran ?? d.model)]) : s.models });
  }
  const rows = new Map(store.all("select id, title, state, attempt from tasks").map((t) => [t.id as string, t]));
  const usual = at([...sums].filter(([id]) => rows.get(id)?.state === "done").map(([, s]) => s.fresh), 0.5) ?? 0;
  const tasks = [...sums].filter(([id]) => rows.has(id) && (task === null || id === task)).sort(([, a], [, b]) => b.fresh - a.fresh).map(([id, s]): Used => {
    const t = rows.get(id)!, choice = choiceOf(store, id);
    return { task: id, title: t.title, state: t.state, models: [...s.models], effort: isHelper(store, `${id}#${t.attempt}`) ? "the helper's" : choice?.effort ?? null, why: choice?.why ?? null, tries: t.attempt, tokens: s.tokens, new_tokens: s.fresh, minutes: Math.round(s.ms / 60_000), reviews: s.reviews, times_the_usual: usual > 0 ? Math.round((s.fresh / usual) * 10) / 10 : null };
  });
  return { usual_new_tokens: usual, tasks };
}
