// Tasks that change separate parts of one file side by side. So whoever plans may say which part each changes (`apart` in a
// plan), and then neither waits. Both builders are told. A wrong claim is found where every clash is, at the check before
// review or in the land queue, and is counted here.
import type { Apart } from "./plan.ts";
import { BY_TYPE, type Row, type Store } from "./store.ts";

const CLASH = /no longer fits|clashes with/i;

/** What stands in the settings for the tasks of a swarm under this name, by each task's key. */
export const keptFor = (store: Store, name: string, swarm: string): ReadonlyMap<string, string> =>
  new Map(store.all("select key, value from settings where key > ? and key < ?", `${name}.${swarm}/`, `${name}.${swarm}0`).map((r) => [(r.key as string).slice(`${name}.${swarm}/`.length), r.value]));

export const keepApart = (store: Store, task: string, claims: readonly Apart[]): void => {
  store.set(`apart.${task}`, JSON.stringify(claims));
  claims.forEach((c) => store.event("plan.apart", task, c));
};

/** What the plan of a swarm says of files that two of its tasks share, by the key of the task that says it. */
export const apartIn = (store: Store, swarm: string): ReadonlyMap<string, readonly Apart[]> => new Map([...keptFor(store, "apart", swarm)].map(([k, v]) => [k, JSON.parse(v)]));

/** What a builder is told of the tasks that change another part of one of its files, or nothing. A plan can change after it was
    said, so it counts only while both still have the file. */
export function apartWords(store: Store, task: string): string {
  const [swarm, own] = task.split("/"), said = [...apartIn(store, swarm)].flatMap(([by, claims]) => claims.filter((c) => by === own || c.with === own).map((c) => ({ ...c, other: by === own ? c.with : by })));
  if (said.length === 0) return "";
  const files = new Map(store.all("select key, files from tasks where swarm = ? and state != 'dropped'", swarm).map((t) => [t.key as string, JSON.parse(t.files) as string[]]));
  const lines = said.filter((c) => [own, c.other].every((k) => files.get(k)?.includes(c.file))).map((c) => `- ${c.file}, with ${swarm}/${c.other}: ${c.parts}`);
  return lines.length === 0 ? "" : `Another task changes its own part of a file of yours, maybe at the same time:\n${lines.join("\n")}\nKeep to your part, and leave the rest of that file as it is, its order and layout too. If you cannot, ask with ask_lead before you change it.`;
}

/** Whether these words name this path or task, and not only a longer one that holds it. */
const names = (words: string, name: string): boolean => words.split(/[\s,:]+/).some((w) => w === name || w === `${name}.`);

/** Whether this sent one of the two back for a clash over the file. Where the words say whom it clashed with, that has to be the other. */
function overIt(sent: Row, file: string, pair: readonly string[]): boolean {
  const data = JSON.parse(sent.data), task = sent.ref.split("#")[0], other = pair.find((p) => p !== task)!;
  return pair.includes(task) && [data.why, ...(data.failures ?? [])].some((w) => typeof w === "string" && CLASH.test(w) && names(w, file) && (!/clashes with/i.test(w) || names(w, other)));
}

/** How many pairs of tasks were said to change separate parts of a file, and how many of those then clashed over that very file. Work
    that fits together and still breaks is not seen here. */
export function apartFigures(store: Store, days: number): Readonly<{ claimed: number; clashed: number }> {
  const claims = new Map<string, Readonly<{ seq: number; file: string; pair: readonly string[] }>>();
  for (const e of store.all(`select seq, ref, data from events where ${BY_TYPE} and type = 'plan.apart' and at >= ? order by seq`, store.now() - days * 86_400_000)) {
    const { with: beside, file } = JSON.parse(e.data) as Apart, pair = [e.ref as string, `${e.ref.split("/")[0]}/${beside}`].sort(), key = JSON.stringify([pair, file]);
    if (!claims.has(key)) claims.set(key, { seq: e.seq, file, pair });
  }
  if (claims.size === 0) return { claimed: 0, clashed: 0 };
  const all = [...claims.values()], sent = store.all(`select seq, ref, data from events where ${BY_TYPE} and type in ('task.sent-back', 'checks.ended') and seq > ? and (data like '%no longer fits%' or data like '%clashes with%')`, Math.min(...all.map((c) => c.seq)));
  return { claimed: all.length, clashed: all.filter((c) => sent.some((s) => s.seq > c.seq && overIt(s, c.file, c.pair))).length };
}
