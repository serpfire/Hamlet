// What other open work may change the same files as new work. The plan rules see one swarm at a time, so two swarms could rebuild the
// same file side by side, and the second only heard of it from a clash in the land queue. It is told to the planner, who may have good
// reason to go on: it stops nothing. Work outside Hamlet, such as a pull request nobody took in, is not seen here.
import { withoutLists } from "./marks.ts";
import { pathsIn, pathsOverlap } from "./plan.ts";
import type { Row, Store } from "./store.ts";

export type Plan = Readonly<{ key: string; files: readonly string[]; brief: string }>;
const MOST = 8, FILES = 3;
const list = (json: string): string[] => JSON.parse(json);
/** Work that may touch anything says nothing by its files, so the ones its words name have to do. */
export const touches = (files: readonly string[], brief: string): string[] => [...new Set(files.includes("**") ? pathsIn(withoutLists(brief)) : files)];

/** Work that is planned, being built, or finished and not landed. What is finished is known by what it changed. */
function open(store: Store): Readonly<{ id: string; swarm: string; stands: string; files: readonly string[] }>[] {
  const stands = (t: Row): string => (t.state === "done" ? "finished, not landed yet" : t.state === "open" ? (t.swarm_state === "paused" ? "planned, its swarm is paused" : "planned") : t.state === "failed" ? "stopped" : "being built");
  return store.all(`select t.id, t.swarm, t.state, t.files, t.brief, s.state swarm_state, m.paths from tasks t join swarms s on s.id = t.swarm left join cars c on c.task = t.id left join commits m on m.task = t.id
    where t.state in ('open', 'running', 'waiting', 'checking', 'failed') or (t.state = 'done' and c.state in ('queued', 'held', 'batched', 'ejected')) order by t.rowid`)
    .map((t) => ({ id: t.id, swarm: t.swarm, stands: stands(t), files: t.state === "done" && t.paths ? list(t.paths) : [...new Set([...touches(list(t.files), t.brief), ...(t.paths ? list(t.paths) : [])])] }));
}

/** One line for each piece of open work outside `swarm` that shares files with these tasks, or null when none does. */
export function overlap(store: Store, tasks: readonly Plan[], swarm: string | null): string | null {
  const others = open(store).filter((o) => o.swarm !== swarm);
  const found = tasks.flatMap((t) => {
    const mine = touches(t.files, t.brief);
    return others.flatMap((o) => {
      const both = [...new Set(mine.flatMap((f) => o.files.filter((g) => pathsOverlap(f, g)).map((g) => (g.length > f.length ? g : f))))];
      return both.length === 0 ? [] : [`- ${t.key} and ${o.id} (${o.stands}): ${both.slice(0, FILES).join(", ")}${both.length > FILES ? ` and ${both.length - FILES} more` : ""}`];
    });
  });
  if (found.length === 0) return null;
  return `Other open work may change the same files. Nothing is held back for it: look whether the two fit, and if not, change the plan, or let the later one wait.\n${found.slice(0, MOST).join("\n")}${found.length > MOST ? `\n- and ${found.length - MOST} more` : ""}`;
}
